use crate::db;
use rusqlite::params;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::thread;

pub const SERVER_PORT: u16 = 5050;

pub fn detect_local_ip() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip().to_string();
                if ip != "0.0.0.0" && !ip.starts_with("127.") {
                    return ip;
                }
            }
        }
        if socket.connect("192.168.1.1:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip().to_string();
                if ip != "0.0.0.0" && !ip.starts_with("127.") {
                    return ip;
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

pub fn start_server(app_dir: PathBuf) {
    thread::spawn(move || {
        let listener = match TcpListener::bind(("0.0.0.0", SERVER_PORT)) {
            Ok(l) => l,
            Err(e) => {
                eprintln!("WEST Print Hub server failed to bind port {}: {}", SERVER_PORT, e);
                return;
            }
        };
        for stream in listener.incoming().flatten() {
            let dir = app_dir.clone();
            thread::spawn(move || {
                handle_client(stream, dir);
            });
        }
    });
}

fn read_http_headers(stream: &mut TcpStream) -> Option<(String, String, HashMap<String, String>, Vec<u8>)> {
    let mut buf = Vec::with_capacity(8192);
    let mut chunk = [0u8; 8192];
    let header_end;

    loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = find_bytes(&buf, b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > 128 * 1024 {
            return None;
        }
    }

    let header_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = header_str.lines();
    let req_line = lines.next()?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next()?.to_string();
    let full_path = parts.next()?.to_string();

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let leftover = buf[header_end..].to_vec();
    Some((method, full_path, headers, leftover))
}

fn stream_body_to_file(
    stream: &mut TcpStream,
    leftover: &[u8],
    content_length: u64,
    dest: &PathBuf,
) -> std::io::Result<u64> {
    let mut file = File::create(dest)?;
    let mut written: u64 = 0;

    if !leftover.is_empty() {
        let take = (leftover.len() as u64).min(content_length) as usize;
        file.write_all(&leftover[..take])?;
        written += take as u64;
    }

    let mut chunk = [0u8; 64 * 1024];
    while written < content_length {
        let to_read = ((content_length - written) as usize).min(chunk.len());
        let n = stream.read(&mut chunk[..to_read])?;
        if n == 0 {
            break;
        }
        file.write_all(&chunk[..n])?;
        written += n as u64;
    }
    file.flush()?;
    Ok(written)
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn send_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nConnection: close\r\n\r\n",
        status,
        content_type,
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn url_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                let hex = &input[i + 1..i + 3];
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                } else {
                    out.push(bytes[i]);
                    i += 1;
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn parse_query(q: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(url_decode(k), url_decode(v));
        } else {
            map.insert(url_decode(pair), String::new());
        }
    }
    map
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "file.bin".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn detect_pdf_pages_file(path: &PathBuf, file_name: &str, file_size: u64) -> i64 {
    if !file_name.to_ascii_lowercase().ends_with(".pdf") {
        return 1;
    }
    if file_size > 150 * 1024 * 1024 {
        return 1;
    }
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(_) => return 1,
    };
    let needle = b"/Type";
    let mut count: i64 = 0;
    let mut i = 0;
    while i + needle.len() < bytes.len() {
        if &bytes[i..i + needle.len()] == needle {
            let mut j = i + needle.len();
            while j < bytes.len() && matches!(bytes[j], b' ' | b'\t' | b'\r' | b'\n') {
                j += 1;
            }
            if j + 5 <= bytes.len() && &bytes[j..j + 5] == b"/Page" {
                let next = if j + 5 < bytes.len() { bytes[j + 5] } else { b' ' };
                let is_pages = next == b's' || next.is_ascii_alphanumeric();
                if !is_pages {
                    count += 1;
                }
            }
            i = j;
        } else {
            i += 1;
        }
    }
    count.max(1)
}

fn handle_client(mut stream: TcpStream, app_dir: PathBuf) {
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(600)));
    let (method, full_path, headers, leftover) = match read_http_headers(&mut stream) {
        Some(req) => req,
        None => return,
    };

    if method == "OPTIONS" {
        send_response(&mut stream, "204 No Content", "text/plain", b"");
        return;
    }

    let (path, query_str) = match full_path.split_once('?') {
        Some((p, q)) => (p, q),
        None => (full_path.as_str(), ""),
    };

    if method == "GET" && (path == "/" || path == "/upload") {
        send_response(&mut stream, "200 OK", "text/html; charset=utf-8", UPLOAD_HTML.as_bytes());
        return;
    }

    if method == "GET" && path == "/api/rates" {
        let s = db::open_db(&app_dir)
            .map(|c| db::load_settings(&c))
            .unwrap_or_default();
        let json = serde_json::json!({
            "shop_name": s.shop_name,
        })
        .to_string();
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", json.as_bytes());
        return;
    }

    if method == "POST" && path == "/api/upload" {
        let q = parse_query(query_str);
        let content_length: u64 = headers
            .get("content-length")
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);

        if content_length == 0 {
            let err = serde_json::json!({"ok": false, "error": "الملف فارغ"}).to_string();
            send_response(&mut stream, "400 Bad Request", "application/json; charset=utf-8", err.as_bytes());
            return;
        }

        let raw_name = q.get("name").cloned().unwrap_or_else(|| "file.pdf".to_string());
        let file_name = sanitize_filename(&raw_name);
        let customer_name = q
            .get("customer")
            .cloned()
            .unwrap_or_default()
            .trim()
            .chars()
            .take(60)
            .collect::<String>();
        let batch_key = q
            .get("batch")
            .cloned()
            .unwrap_or_default()
            .trim()
            .chars()
            .take(64)
            .collect::<String>();
        let color_mode = if q.get("color").map(|s| s == "color").unwrap_or(false) { "color" } else { "bw" };
        let sides = if q.get("sides").map(|s| s == "double").unwrap_or(false) { "double" } else { "single" };
        let copies = q.get("copies").and_then(|s| s.parse::<i64>().ok()).unwrap_or(1).clamp(1, 5000);
        let binding = match q.get("binding").map(|s| s.as_str()) {
            Some("staple") => "staple",
            Some("spiral") => "spiral",
            _ => "none",
        };
        let note = q
            .get("note")
            .cloned()
            .unwrap_or_default()
            .trim()
            .chars()
            .take(200)
            .collect::<String>();

        let conn = match db::open_db(&app_dir) {
            Ok(c) => c,
            Err(e) => {
                let err = serde_json::json!({"ok": false, "error": e.to_string()}).to_string();
                send_response(&mut stream, "500 Internal Server Error", "application/json; charset=utf-8", err.as_bytes());
                return;
            }
        };

        let settings = db::load_settings(&conn);
        let order_no = db::next_order_no_for_batch(&conn, &batch_key);
        let now_iq = db::baghdad_now();
        let today = now_iq.format("%Y-%m-%d").to_string();
        let now_str = now_iq.format("%Y-%m-%d %H:%M:%S").to_string();

        // Dedicated folder per order so all files from the same customer stay neatly together
        let order_folder = PathBuf::from(&settings.save_dir)
            .join(&today)
            .join(format!("Order_{}", order_no));
        let _ = fs::create_dir_all(&order_folder);

        // Ensure unique filename inside the order folder if customer sends duplicate names
        let mut full_file_path = order_folder.join(&file_name);
        if full_file_path.exists() {
            let stamp = now_iq.timestamp_millis() % 100000;
            full_file_path = order_folder.join(format!("{}_{}", stamp, file_name));
        }

        let file_size = match stream_body_to_file(&mut stream, &leftover, content_length, &full_file_path) {
            Ok(sz) if sz > 0 => sz,
            Ok(_) => {
                let _ = fs::remove_file(&full_file_path);
                let err = serde_json::json!({"ok": false, "error": "تعذّر استقبال بيانات الملف"}).to_string();
                send_response(&mut stream, "400 Bad Request", "application/json; charset=utf-8", err.as_bytes());
                return;
            }
            Err(e) => {
                let _ = fs::remove_file(&full_file_path);
                let err = serde_json::json!({"ok": false, "error": format!("تعذّر حفظ الملف: {}", e)}).to_string();
                send_response(&mut stream, "500 Internal Server Error", "application/json; charset=utf-8", err.as_bytes());
                return;
            }
        };

        let pages = detect_pdf_pages_file(&full_file_path, &file_name, file_size);
        let total_iqd = db::calc_total(&settings, pages, color_mode, sides, copies, binding);
        let file_path_str = full_file_path.to_string_lossy().to_string();

        let res = conn.execute(
            "INSERT INTO print_jobs (order_no, customer_name, file_name, file_path, file_size, pages, color_mode, sides, copies, binding, note, total_iqd, status, created_at, batch_key)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'new', ?13, ?14)",
            params![order_no, customer_name, file_name, file_path_str, file_size as i64, pages, color_mode, sides, copies, binding, note, total_iqd, now_str, batch_key],
        );

        match res {
            Ok(_) => {
                let ok = serde_json::json!({
                    "ok": true,
                    "order_no": order_no,
                    "file_name": file_name
                })
                .to_string();
                send_response(&mut stream, "200 OK", "application/json; charset=utf-8", ok.as_bytes());
            }
            Err(e) => {
                let err = serde_json::json!({"ok": false, "error": e.to_string()}).to_string();
                send_response(&mut stream, "500 Internal Server Error", "application/json; charset=utf-8", err.as_bytes());
            }
        }
        return;
    }

    send_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"Not Found");
}

const UPLOAD_HTML: &str = r#"<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<title>إرسال ملف للطباعة</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    background: #ffffff;
    color: #111827;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, Arial, sans-serif;
    padding: 24px 16px 40px;
    display: flex;
    align-items: flex-start;
    justify-content: center;
  }
  .wrap { width: 100%; max-width: 440px; }
  .hdr { text-align: center; margin-bottom: 24px; }
  h1 { margin: 0; font-size: 24px; font-weight: 800; color: #111827; }
  .sub { margin-top: 6px; font-size: 14px; color: #6b7280; }
  .card {
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 16px;
    padding: 22px;
    box-shadow: 0 4px 24px rgba(17, 24, 39, 0.06);
  }
  label.lbl { display: block; font-size: 14px; font-weight: 700; color: #1f2937; margin-bottom: 8px; }
  input[type=text] {
    width: 100%; padding: 13px 14px; border-radius: 12px; border: 1.5px solid #d1d5db;
    background: #ffffff; color: #111827; font-size: 16px; outline: none; margin-bottom: 18px;
  }
  input[type=text]:focus { border-color: #111827; }
  .drop {
    display: block; border: 2px dashed #9ca3af; background: #f9fafb; border-radius: 14px;
    padding: 28px 16px; text-align: center; cursor: pointer;
  }
  .drop:hover, .drop.active { border-color: #111827; background: #f3f4f6; }
  .drop input { display: none; }
  .drop .t1 { display: block; font-size: 16px; font-weight: 700; color: #111827; margin-bottom: 6px; }
  .drop .t2 { font-size: 12.5px; color: #6b7280; }
  .file-summary {
    display: none; margin-top: 10px; font-size: 13px; font-weight: 700; color: #111827; text-align: center;
  }
  .file-list { margin-top: 8px; display: none; flex-direction: column; gap: 6px; max-height: 220px; overflow-y: auto; }
  .file-item {
    background: #f3f4f6; border: 1px solid #e5e7eb; border-radius: 10px; padding: 9px 12px;
    font-size: 13px; color: #111827; display: flex; justify-content: space-between; align-items: center; gap: 8px; word-break: break-all;
  }
  .file-size { font-size: 12px; color: #4b5563; white-space: nowrap; direction: ltr; }
  .btn {
    width: 100%; margin-top: 20px; padding: 15px; border: 0; border-radius: 12px;
    background: #111827; color: #ffffff; font-size: 16px; font-weight: 700; cursor: pointer;
  }
  .btn:hover { background: #1f2937; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .prog-wrap {
    display: none; margin-top: 18px; padding: 14px; border: 1px solid #e5e7eb;
    border-radius: 12px; background: #f9fafb;
  }
  .prog-top {
    display: flex; justify-content: space-between; align-items: center;
    font-size: 13.5px; font-weight: 700; color: #111827; margin-bottom: 8px;
  }
  .prog-bar { width: 100%; height: 12px; background: #e5e7eb; border-radius: 999px; overflow: hidden; }
  .prog-fill { height: 100%; width: 0%; background: #16a34a; border-radius: 999px; transition: width 0.12s linear; }
  .prog-sub { margin-top: 7px; font-size: 12px; color: #4b5563; text-align: center; direction: ltr; }
  .result {
    display: none; margin-top: 18px; background: #f0fdf4; border: 1.5px solid #16a34a;
    border-radius: 14px; padding: 20px; text-align: center;
  }
  .result .ok-title { font-size: 16px; font-weight: 700; color: #166534; }
  .result .no { font-size: 40px; font-weight: 900; color: #15803d; margin: 6px 0; direction: ltr; }
  .result .ok-sub { font-size: 13.5px; color: #166534; }
  .err {
    display: none; margin-top: 14px; background: #fef2f2; border: 1px solid #dc2626;
    color: #991b1b; padding: 12px; border-radius: 12px; font-size: 13.5px; text-align: center;
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <h1 id="shopName">مكتبة ويست للطباعة</h1>
    <div class="sub">اكتب اسمك واختر الملفات أو الصور للإرسال</div>
  </div>

  <div class="card">
    <label class="lbl" for="custName">الاسم</label>
    <input id="custName" type="text" placeholder="اكتب اسمك هنا" autocomplete="name" />

    <label class="lbl">الملفات أو الصور</label>
    <label class="drop" id="dropBox">
      <input id="fileInput" type="file" multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.bmp,.gif,.txt,image/*" />
      <span class="t1">اضغط هنا لاختيار ملفات أو صور</span>
      <span class="t2">بدون حد لعدد الصور أو حجم الملف</span>
    </label>

    <div id="fileSummary" class="file-summary"></div>
    <div id="fileList" class="file-list"></div>

    <button id="sendBtn" class="btn" onclick="sendFiles()">إرسال للطباعة</button>

    <div id="progWrap" class="prog-wrap">
      <div class="prog-top">
        <span id="progLabel">جاري تحميل الملف...</span>
        <span id="progPct" dir="ltr">0%</span>
      </div>
      <div class="prog-bar"><div id="progFill" class="prog-fill"></div></div>
      <div id="progSub" class="prog-sub">0.00 / 0.00 MB</div>
    </div>

    <div id="errBox" class="err"></div>
    <div id="resBox" class="result"></div>
  </div>
</div>

<script>
const fi = document.getElementById('fileInput');
const fileList = document.getElementById('fileList');
const fileSummary = document.getElementById('fileSummary');
const dropBox = document.getElementById('dropBox');

function fmtMB(bytes) {
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

function renderFiles() {
  fileList.innerHTML = '';
  if (!fi.files.length) {
    fileList.style.display = 'none';
    fileSummary.style.display = 'none';
    return;
  }
  const files = Array.from(fi.files);
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  fileSummary.textContent = 'تم اختيار ' + files.length + ' ملف/صورة (' + fmtMB(totalBytes) + ')';
  fileSummary.style.display = 'block';
  fileList.style.display = 'flex';
  files.forEach(f => {
    const row = document.createElement('div');
    row.className = 'file-item';
    const name = document.createElement('span');
    name.textContent = f.name;
    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = fmtMB(f.size);
    row.appendChild(name);
    row.appendChild(size);
    fileList.appendChild(row);
  });
}

fi.addEventListener('change', renderFiles);
dropBox.addEventListener('dragover', e => { e.preventDefault(); dropBox.classList.add('active'); });
dropBox.addEventListener('dragleave', () => dropBox.classList.remove('active'));
dropBox.addEventListener('drop', e => {
  e.preventDefault();
  dropBox.classList.remove('active');
  if (e.dataTransfer && e.dataTransfer.files.length) {
    fi.files = e.dataTransfer.files;
    renderFiles();
  }
});

fetch('/api/rates').then(r => r.json()).then(d => {
  if (d.shop_name) document.getElementById('shopName').textContent = d.shop_name;
}).catch(() => {});

function uploadOne(file, cust, batch, index, totalCount, baseLoaded, grandTotal) {
  return new Promise((resolve, reject) => {
    const qs = new URLSearchParams({ name: file.name, customer: cust, batch: batch });
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload?' + qs.toString(), true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    xhr.upload.onprogress = function(e) {
      if (!e.lengthComputable) return;
      const doneNow = baseLoaded + e.loaded;
      const pct = Math.min(100, Math.round((doneNow / Math.max(1, grandTotal)) * 100));
      document.getElementById('progLabel').textContent =
        totalCount > 1 ? ('جاري تحميل ' + (index + 1) + ' من ' + totalCount + '...') : 'جاري تحميل الملف...';
      document.getElementById('progPct').textContent = pct + '%';
      document.getElementById('progFill').style.width = pct + '%';
      document.getElementById('progSub').textContent = fmtMB(doneNow) + ' / ' + fmtMB(grandTotal);
    };

    xhr.onload = function() {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && data.ok) {
        resolve(data);
      } else {
        reject(new Error(data.error || 'فشل إرسال الملف'));
      }
    };

    xhr.onerror = function() {
      reject(new Error('انقطع الاتصال، حاول مرة ثانية'));
    };

    xhr.send(file);
  });
}

async function sendFiles() {
  const errBox = document.getElementById('errBox');
  const resBox = document.getElementById('resBox');
  const progWrap = document.getElementById('progWrap');
  const btn = document.getElementById('sendBtn');
  errBox.style.display = 'none';
  resBox.style.display = 'none';

  const cust = document.getElementById('custName').value.trim();
  if (!fi.files.length) {
    errBox.textContent = 'اختر ملف أو صورة أولاً';
    errBox.style.display = 'block';
    return;
  }

  const files = Array.from(fi.files);
  const grandTotal = files.reduce((s, f) => s + f.size, 0);
  const batch = Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);

  btn.disabled = true;
  btn.textContent = 'جاري الإرسال...';
  progWrap.style.display = 'block';
  document.getElementById('progPct').textContent = '0%';
  document.getElementById('progFill').style.width = '0%';
  document.getElementById('progSub').textContent = '0.00 / ' + fmtMB(grandTotal);

  let orderNo = null;
  let baseLoaded = 0;
  try {
    for (let i = 0; i < files.length; i++) {
      const data = await uploadOne(files[i], cust, batch, i, files.length, baseLoaded, grandTotal);
      baseLoaded += files[i].size;
      if (orderNo === null) orderNo = data.order_no;
    }
    document.getElementById('progLabel').textContent = 'اكتمل التحميل';
    document.getElementById('progPct').textContent = '100%';
    document.getElementById('progFill').style.width = '100%';
    document.getElementById('progSub').textContent = fmtMB(grandTotal) + ' / ' + fmtMB(grandTotal);

    const countText = files.length > 1 ? (' (' + files.length + ' ملف/صورة بطلب واحد)') : '';
    resBox.innerHTML =
      '<div class="ok-title">وصل طلبك بنجاح' + countText + '</div>' +
      '<div class="no">#' + orderNo + '</div>' +
      '<div class="ok-sub">اذكر رقم الطلب لصاحب المكتبة</div>';
    resBox.style.display = 'block';
    fi.value = '';
    renderFiles();
  } catch (e) {
    errBox.textContent = e.message || 'حدث خطأ أثناء الإرسال';
    errBox.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = 'إرسال للطباعة';
  }
}
</script>
</body>
</html>
"#;
