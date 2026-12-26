mod db;
mod lan_server;

use db::{PrintJob, Settings};
use rusqlite::params;
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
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
            "SELECT id, order_no, customer_name, file_name, file_path, file_size, pages, color_mode, sides, copies, binding, note, total_iqd, status, created_at
             FROM print_jobs ORDER BY id DESC LIMIT 300",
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
            delete_job,
            cleanup_paid_jobs,
            open_job_file,
            open_save_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running West Print Hub");
}
