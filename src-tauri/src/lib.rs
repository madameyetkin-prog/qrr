mod db;
mod lan_server;

use db::{PrintJob, Settings};
use rusqlite::params;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{Manager, State};

struct AppState {
    app_dir: PathBuf,
    db_lock: Mutex<()>,
}

#[derive(Serialize)]
struct ServerInfo {
    local_ip: String,
    port: u16,
    local_url: String,
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() { input[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

fn guess_mime(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else {
        "image/jpeg"
    }
}

#[tauri::command]
fn get_server_info() -> ServerInfo {
    let ip = lan_server::detect_local_ip();
    ServerInfo {
        local_url: format!("http://{}:{}", ip, lan_server::SERVER_PORT),
        local_ip: ip,
        port: lan_server::SERVER_PORT,
    }
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Result<Settings, String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    Ok(db::load_settings(&conn))
}

#[tauri::command]
fn save_settings(state: State<AppState>, settings: Settings) -> Result<(), String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    db::save_settings(&conn, &settings).map_err(|e| e.to_string())?;
    let _ = fs::create_dir_all(&settings.save_dir);
    Ok(())
}

#[tauri::command]
fn list_jobs(state: State<AppState>) -> Result<Vec<PrintJob>, String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, order_no, customer_name, file_name, file_path, file_size, pages, color_mode, sides, copies, binding, note, total_iqd, status, created_at, COALESCE(batch_key, '')
             FROM print_jobs ORDER BY id DESC LIMIT 2000",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(PrintJob {
                id: r.get(0)?,
                order_no: r.get(1)?,
                customer_name: r.get(2)?,
                file_name: r.get(3)?,
                file_path: r.get(4)?,
                file_size: r.get(5)?,
                pages: r.get(6)?,
                color_mode: r.get(7)?,
                sides: r.get(8)?,
                copies: r.get(9)?,
                binding: r.get(10)?,
                note: r.get(11)?,
                total_iqd: r.get(12)?,
                status: r.get(13)?,
                created_at: r.get(14)?,
                batch_key: r.get(15)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

#[tauri::command]
fn update_job(
    state: State<AppState>,
    id: i64,
    pages: i64,
    color_mode: String,
    sides: String,
    copies: i64,
    binding: String,
    status: String,
) -> Result<f64, String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    let s = db::load_settings(&conn);
    let total = db::calc_total(&s, pages, &color_mode, &sides, copies, &binding);
    conn.execute(
        "UPDATE print_jobs SET pages=?1, color_mode=?2, sides=?3, copies=?4, binding=?5, total_iqd=?6, status=?7 WHERE id=?8",
        params![pages.max(1), color_mode, sides, copies.max(1), binding, total, status, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(total)
}

#[tauri::command]
fn mark_jobs_status(state: State<AppState>, ids: Vec<i64>, status: String) -> Result<(), String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    for id in ids {
        conn.execute(
            "UPDATE print_jobs SET status=?1 WHERE id=?2",
            params![status, id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn delete_job(state: State<AppState>, id: i64) -> Result<(), String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    let path: Option<String> = conn
        .query_row("SELECT file_path FROM print_jobs WHERE id=?1", params![id], |r| r.get(0))
        .ok();
    if let Some(p) = path {
        let _ = fs::remove_file(p);
    }
    conn.execute("DELETE FROM print_jobs WHERE id=?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn delete_jobs(state: State<AppState>, ids: Vec<i64>) -> Result<(), String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    for id in ids {
        let path: Option<String> = conn
            .query_row("SELECT file_path FROM print_jobs WHERE id=?1", params![id], |r| r.get(0))
            .ok();
        if let Some(p) = path {
            let _ = fs::remove_file(p);
        }
        conn.execute("DELETE FROM print_jobs WHERE id=?1", params![id])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn cleanup_paid_jobs(state: State<AppState>) -> Result<i64, String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT file_path FROM print_jobs WHERE status='paid'")
        .map_err(|e| e.to_string())?;
    let paths: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    for p in paths {
        let _ = fs::remove_file(p);
    }
    let count = conn
        .execute("DELETE FROM print_jobs WHERE status='paid'", [])
        .map_err(|e| e.to_string())?;
    Ok(count as i64)
}

#[tauri::command]
fn open_job_file(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_job_file_with(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32.exe")
            .args(["shell32.dll,OpenAs_RunDLL", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_order_folder(file_path: String) -> Result<(), String> {
    let parent = Path::new(&file_path)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or(file_path);
    open_job_file(parent)
}

#[tauri::command]
fn save_file_copy_to_downloads(
    state: State<AppState>,
    file_path: String,
    file_name: String,
) -> Result<String, String> {
    let dl_dir = {
        #[cfg(target_os = "windows")]
        {
            if let Ok(profile) = std::env::var("USERPROFILE") {
                PathBuf::from(profile).join("Downloads")
            } else {
                let _g = state.db_lock.lock().unwrap();
                let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
                PathBuf::from(db::load_settings(&conn).save_dir)
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            if let Ok(home) = std::env::var("HOME") {
                PathBuf::from(home).join("Downloads")
            } else {
                PathBuf::from(".")
            }
        }
    };
    let _ = fs::create_dir_all(&dl_dir);
    let mut dest = dl_dir.join(&file_name);
    if dest.exists() {
        let stamp = db::baghdad_now().timestamp() % 100000;
        dest = dl_dir.join(format!("{}_{}", stamp, file_name));
    }
    fs::copy(&file_path, &dest).map_err(|e| format!("تعذّر حفظ النسخة: {}", e))?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
fn read_image_data_url(path: String) -> Result<String, String> {
    let bytes = fs::read(&path).map_err(|e| format!("تعذّر قراءة الصورة: {}", e))?;
    let mime = guess_mime(&path);
    Ok(format!("data:{};base64,{}", mime, encode_base64(&bytes)))
}

#[tauri::command]
fn save_merged_pdf(
    state: State<AppState>,
    file_name: String,
    pdf_bytes: Vec<u8>,
    customer_name: String,
    pages: i64,
    batch_key: Option<String>,
    existing_order_no: Option<i64>,
) -> Result<PrintJob, String> {
    let _g = state.db_lock.lock().unwrap();
    let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
    let settings = db::load_settings(&conn);
    let bk = batch_key.unwrap_or_default();
    let order_no = match existing_order_no {
        Some(n) if n > 0 => n,
        _ => db::next_order_no_for_batch(&conn, &bk),
    };
    let now_iq = db::baghdad_now();
    let today = now_iq.format("%Y-%m-%d").to_string();
    let now_str = now_iq.format("%Y-%m-%d %H:%M:%S").to_string();

    let order_folder = PathBuf::from(&settings.save_dir)
        .join(&today)
        .join(format!("Order_{}", order_no));
    let _ = fs::create_dir_all(&order_folder);

    let clean_name = if file_name.trim().is_empty() {
        format!("صور_مدمجة_{}.pdf", order_no)
    } else {
        file_name.trim().to_string()
    };
    let mut full_path = order_folder.join(&clean_name);
    if full_path.exists() {
        let stamp = now_iq.timestamp() % 10000;
        full_path = order_folder.join(format!("{}_{}", stamp, clean_name));
    }

    fs::write(&full_path, &pdf_bytes).map_err(|e| format!("تعذّر حفظ ملف PDF: {}", e))?;

    let safe_pages = pages.max(1);
    let total_iqd = db::calc_total(&settings, safe_pages, "bw", "single", 1, "none");
    let file_path_str = full_path.to_string_lossy().to_string();
    let file_size = pdf_bytes.len() as i64;
    let note = format!("تم دمج {} صورة بملف PDF واحد", safe_pages);

    conn.execute(
        "INSERT INTO print_jobs (order_no, customer_name, file_name, file_path, file_size, pages, color_mode, sides, copies, binding, note, total_iqd, status, created_at, batch_key)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'bw', 'single', 1, 'none', ?7, ?8, 'new', ?9, ?10)",
        params![order_no, customer_name, clean_name, file_path_str, file_size, safe_pages, note, total_iqd, now_str, bk],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    Ok(PrintJob {
        id,
        order_no,
        customer_name,
        file_name: clean_name,
        file_path: file_path_str,
        file_size,
        pages: safe_pages,
        color_mode: "bw".to_string(),
        sides: "single".to_string(),
        copies: 1,
        binding: "none".to_string(),
        note,
        total_iqd,
        status: "new".to_string(),
        created_at: now_str,
        batch_key: bk,
    })
}

#[tauri::command]
fn open_save_folder(state: State<AppState>) -> Result<(), String> {
    let s = {
        let _g = state.db_lock.lock().unwrap();
        let conn = db::open_db(&state.app_dir).map_err(|e| e.to_string())?;
        db::load_settings(&conn)
    };
    let _ = fs::create_dir_all(&s.save_dir);
    open_job_file(s.save_dir)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let _ = fs::create_dir_all(&app_dir);
            if let Ok(conn) = db::open_db(&app_dir) {
                let s = db::load_settings(&conn);
                let _ = fs::create_dir_all(&s.save_dir);
            }
            lan_server::start_server(app_dir.clone());
            app.manage(AppState {
                app_dir,
                db_lock: Mutex::new(()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_server_info,
            get_settings,
            save_settings,
            list_jobs,
            update_job,
            mark_jobs_status,
            delete_job,
            delete_jobs,
            cleanup_paid_jobs,
            open_job_file,
            open_job_file_with,
            open_order_folder,
            save_file_copy_to_downloads,
            read_image_data_url,
            save_merged_pdf,
            open_save_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running West Print Hub");
}
