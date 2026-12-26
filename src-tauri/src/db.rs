use rusqlite::{params, Connection, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

fn default_theme() -> String {
    "dark".to_string()
}

pub fn baghdad_now() -> chrono::DateTime<chrono::Utc> {
    // Iraq (Asia/Baghdad) is permanently UTC+3
    chrono::Utc::now() + chrono::Duration::hours(3)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub shop_name: String,
    pub save_dir: String,
    pub wifi_ssid: String,
    pub wifi_password: String,
    pub public_url: String,
    pub bw_single: f64,
    pub bw_double: f64,
    pub color_single: f64,
    pub color_double: f64,
    pub staple_fee: f64,
    pub spiral_fee: f64,
    pub sound_enabled: bool,
    #[serde(default = "default_theme")]
    pub theme: String, // "dark" | "white" | "red" | "yellow"
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            shop_name: "مكتبة ويست للطباعة والاستنساخ".to_string(),
            save_dir: default_save_dir(),
            wifi_ssid: "".to_string(),
            wifi_password: "".to_string(),
            public_url: "".to_string(),
            bw_single: 50.0,
            bw_double: 75.0,
            color_single: 250.0,
            color_double: 400.0,
            staple_fee: 250.0,
            spiral_fee: 1000.0,
            sound_enabled: true,
            theme: default_theme(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrintJob {
    pub id: i64,
    pub order_no: i64,
    pub customer_name: String,
    pub file_name: String,
    pub file_path: String,
    pub file_size: i64,
    pub pages: i64,
    pub color_mode: String, // "bw" | "color"
    pub sides: String,      // "single" | "double"
    pub copies: i64,
    pub binding: String,    // "none" | "staple" | "spiral"
    pub note: String,
    pub total_iqd: f64,
    pub status: String,     // "new" | "ready" | "paid"
    pub created_at: String,
    #[serde(default)]
    pub batch_key: String,
}

#[cfg(target_os = "windows")]
fn default_save_dir() -> String {
    "C:\\WestPrintFiles".to_string()
}

#[cfg(not(target_os = "windows"))]
fn default_save_dir() -> String {
    "WestPrintFiles".to_string()
}

pub fn db_path(app_dir: &Path) -> PathBuf {
    let _ = fs::create_dir_all(app_dir);
    app_dir.join("west_print_hub.sqlite")
}

pub fn open_db(app_dir: &Path) -> Result<Connection> {
    let conn = Connection::open(db_path(app_dir))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "busy_timeout", 5000)?;
    init_schema(&conn)?;
    Ok(conn)
}

fn init_schema(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS print_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_no INTEGER NOT NULL,
            customer_name TEXT NOT NULL DEFAULT '',
            file_name TEXT NOT NULL,
            file_path TEXT NOT NULL,
            file_size INTEGER NOT NULL DEFAULT 0,
            pages INTEGER NOT NULL DEFAULT 1,
            color_mode TEXT NOT NULL DEFAULT 'bw',
            sides TEXT NOT NULL DEFAULT 'single',
            copies INTEGER NOT NULL DEFAULT 1,
            binding TEXT NOT NULL DEFAULT 'none',
            note TEXT NOT NULL DEFAULT '',
            total_iqd REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'new',
            created_at TEXT NOT NULL,
            batch_key TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );",
    )?;
    // Safe migration for existing databases created before batch_key existed
    let _ = conn.execute(
        "ALTER TABLE print_jobs ADD COLUMN batch_key TEXT NOT NULL DEFAULT ''",
        [],
    );
    Ok(())
}

pub fn calc_total(
    s: &Settings,
    pages: i64,
    color_mode: &str,
    sides: &str,
    copies: i64,
    binding: &str,
) -> f64 {
    let p = pages.max(1) as f64;
    let c = copies.max(1) as f64;
    let rate = match (color_mode, sides) {
        ("color", "double") => s.color_double,
        ("color", _) => s.color_single,
        (_, "double") => s.bw_double,
        _ => s.bw_single,
    };
    let sheets = if sides == "double" { (p / 2.0).ceil() } else { p };
    let bind_fee = match binding {
        "staple" => s.staple_fee,
        "spiral" => s.spiral_fee,
        _ => 0.0,
    };
    (sheets * rate + bind_fee) * c
}

pub fn load_settings(conn: &Connection) -> Settings {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = 'app_settings'",
            [],
            |r| r.get(0),
        )
        .ok();
    if let Some(json) = raw {
        if let Ok(s) = serde_json::from_str::<Settings>(&json) {
            return s;
        }
    }
    Settings::default()
}

pub fn save_settings(conn: &Connection, s: &Settings) -> Result<()> {
    let json = serde_json::to_string(s).unwrap_or_else(|_| "{}".to_string());
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![json],
    )?;
    Ok(())
}

pub fn next_order_no_for_batch(conn: &Connection, batch_key: &str) -> i64 {
    let bk = batch_key.trim();
    if !bk.is_empty() {
        let existing: Option<i64> = conn
            .query_row(
                "SELECT order_no FROM print_jobs WHERE batch_key = ?1 ORDER BY id ASC LIMIT 1",
                params![bk],
                |r| r.get(0),
            )
            .ok();
        if let Some(n) = existing {
            return n;
        }
    }

    // Persistent monotonically increasing counter (never stuck on 101 even after deletes/restarts)
    let stored: i64 = conn
        .query_row(
            "SELECT value FROM settings WHERE key = 'last_order_no'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(100);

    let max_db: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(order_no), 100) FROM print_jobs",
            [],
            |r| r.get(0),
        )
        .unwrap_or(100);

    let next = stored.max(max_db).max(100) + 1;
    let _ = conn.execute(
        "INSERT INTO settings (key, value) VALUES ('last_order_no', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![next.to_string()],
    );
    next
}
