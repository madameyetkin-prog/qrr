use crate::db;
use chrono::Local;
use rusqlite::params;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::thread;

pub const SERVER_PORT: u16 = 5050;
const MAX_UPLOAD_BYTES: usize = 80 * 1024 * 1024; // 80 MB

pub fn detect_local_ip() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        // Doesn't send packets, just picks the active local interface IPv4
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip().to_string();
                if ip != "0.0.0.0" && !ip.starts_with("127.") {
                    return ip;
                }
            }
        }
        // Offline fallback: connect to private LAN broadcast hint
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

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, HashMap<String, String>, Vec<u8>)> {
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
        if buf.len() > 64 * 1024 {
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
    let mut content_length: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if key == "content-length" {
                content_length = val.parse::<usize>().unwrap_or(0);
            }
            headers.insert(key, val);
        }
    }

    if content_length > MAX_UPLOAD_BYTES {
        return Some((method, full_path, headers, Vec::new()));
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_length {
        let to_read = (content_length - body.len()).min(chunk.len());
        let n = stream.read(&mut chunk[..to_read]).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(content_length);

    Some((method, full_path, headers, body))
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

/// Lightweight PDF page counter (counts `/Type /Page` objects excluding `/Type /Pages`).
fn detect_pdf_pages(bytes: &[u8], file_name: &str) -> i64 {
    if !file_name.to_ascii_lowercase().ends_with(".pdf") {
        return 1;
    }
    let data = bytes;
    let needle = b"/Type";
    let mut count: i64 = 0;
    let mut i = 0;
    while i + needle.len() < data.len() {
        if &data[i..i + needle.len()] == needle {
            let mut j = i + needle.len();
            while j < data.len() && (data[j] == b' ' || data[j] == b'\t' || data[j] == b'\r' || data[j] == b'\n') {
                j += 1;
            }
            if j + 5 <= data.len() && &data[j..j + 5] == b"/Page" {
                let next = if j + 5 < data.len() { data[j + 5] } else { b' ' };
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
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(60)));
    let (method, full_path, _headers, body) = match read_http_request(&mut stream) {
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
            "bw_single": s.bw_single,
            "bw_double": s.bw_double,
            "color_single": s.color_single,
            "color_double": s.color_double,
            "staple_fee": s.staple_fee,
            "spiral_fee": s.spiral_fee,
        })
        .to_string();
        send_response(&mut stream, "200 OK", "application/json; charset=utf-8", json.as_bytes());
        return;
    }

    if method == "POST" && path == "/api/upload" {
        let q = parse_query(query_str);
        if body.is_empty() {
            let err = serde_json::json!({"ok": false, "error": "الملف فارغ أو تجاوز الحد المسموح (80 MB)"}).to_string();
            send_response(&mut stream, "400 Bad Request", "application/json; charset=utf-8", err.as_bytes());
            return;
        }

        let raw_name = q.get("name").cloned().unwrap_or_else(|| "file.pdf".to_string());
        let file_name = sanitize_filename(&raw_name);
        let customer_name = q.get("customer").cloned().unwrap_or_default().trim().chars().take(60).collect::<String>();
        let color_mode = if q.get("color").map(|s| s == "color").unwrap_or(false) { "color" } else { "bw" };
        let sides = if q.get("sides").map(|s| s == "double").unwrap_or(false) { "double" } else { "single" };
        let copies = q.get("copies").and_then(|s| s.parse::<i64>().ok()).unwrap_or(1).clamp(1, 500);
        let binding = match q.get("binding").map(|s| s.as_str()) {
            Some("staple") => "staple",
            Some("spiral") => "spiral",
            _ => "none",
        };
        let note = q.get("note").cloned().unwrap_or_default().trim().chars().take(200).collect::<String>();

        let conn = match db::open_db(&app_dir) {
            Ok(c) => c,
            Err(e) => {
                let err = serde_json::json!({"ok": false, "error": e.to_string()}).to_string();
                send_response(&mut stream, "500 Internal Server Error", "application/json; charset=utf-8", err.as_bytes());
                return;
            }
        };

        let settings = db::load_settings(&conn);
        let order_no = db::next_order_no(&conn);
        let today = Local::now().format("%Y-%m-%d").to_string();
        let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();

        let save_root = PathBuf::from(&settings.save_dir).join(&today);
        let _ = fs::create_dir_all(&save_root);
        let stored_name = format!("Order_{}_{}", order_no, file_name);
        let full_file_path = save_root.join(&stored_name);

        if let Err(e) = fs::write(&full_file_path, &body) {
            let err = serde_json::json!({"ok": false, "error": format!("تعذّر حفظ الملف: {}", e)}).to_string();
            send_response(&mut stream, "500 Internal Server Error", "application/json; charset=utf-8", err.as_bytes());
            return;
        }

        let pages = detect_pdf_pages(&body, &file_name);
        let total_iqd = db::calc_total(&settings, pages, color_mode, sides, copies, binding);
        let file_path_str = full_file_path.to_string_lossy().to_string();
        let file_size = body.len() as i64;

        let res = conn.execute(
            "INSERT INTO print_jobs (order_no, customer_name, file_name, file_path, file_size, pages, color_mode, sides, copies, binding, note, total_iqd, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'new', ?13)",
            params![order_no, customer_name, file_name, file_path_str, file_size, pages, color_mode, sides, copies, binding, note, total_iqd, now_str],
        );

        match res {
            Ok(_) => {
                let ok = serde_json::json!({
                    "ok": true,
                    "order_no": order_no,
                    "file_name": file_name,
                    "pages": pages,
                    "total_iqd": total_iqd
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
  body { margin:0; font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; background:#0f172a; color:#f1f5f9; padding:16px; }
  .wrap { max-width:460px; margin:0 auto; }
  .hdr { text-align:center; padding:14px 10px 18px; }
  .logo { width:56px; height:56px; border-radius:16px; background:#f25a00; display:inline-flex; align-items:center; justify-content:center; font-size:28px; margin-bottom:8px; box-shadow:0 8px 20px rgba(242,90,0,.35); }
  h1 { margin:0; font-size:20px; color:#fff; }
  .sub { font-size:13px; color:#94a3b8; margin-top:4px; }
  .card { background:#1e293b; border:1px solid #334155; border-radius:18px; padding:18px; box-shadow:0 10px 28px rgba(0,0,0,.35); }
  .drop { display:block; border:2px dashed #f25a00; background:rgba(242,90,0,.08); border-radius:14px; padding:26px 14px; text-align:center; cursor:pointer; margin-bottom:14px; }
  .drop input { display:none; }
  .drop b { display:block; font-size:16px; color:#fff; margin-bottom:4px; }
  .drop span { font-size:12px; color:#cbd5e1; }
  .files { font-size:13px; color:#38bdf8; margin-bottom:12px; text-align:center; font-weight:700; word-break:break-all; }
  label.lbl { display:block; font-size:12px; color:#94a3b8; margin:10px 0 5px; font-weight:600; }
  input[type=text], input[type=number], select, textarea {
    width:100%; padding:11px 12px; border-radius:11px; border:1px solid #475569;
    background:#0f172a; color:#fff; font-size:14px; outline:none;
  }
  .row { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
  .btn { width:100%; padding:14px; border:0; border-radius:12px; background:#f25a00; color:#fff; font-size:16px; font-weight:800; margin-top:16px; cursor:pointer; }
  .btn:disabled { opacity:.5; cursor:not-allowed; }
  .result { display:none; background:#064e3b; border:1.5px solid #10b981; border-radius:14px; padding:16px; margin-top:16px; text-align:center; }
  .result .no { font-size:32px; font-weight:900; color:#6ee7b7; margin:4px 0; }
  .err { display:none; background:#450a0a; border:1px solid #ef4444; color:#fecaca; padding:12px; border-radius:12px; margin-top:12px; font-size:13px; text-align:center; }
  .rates { display:flex; flex-wrap:wrap; gap:6px; justify-content:center; margin-top:10px; font-size:11px; color:#cbd5e1; }
  .chip { background:#0f172a; border:1px solid #334155; padding:4px 8px; border-radius:999px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <div class="logo">🖨️</div>
    <h1 id="shopName">مكتبة ويست للطباعة</h1>
    <div class="sub">اختر ملفك وأرسله مباشرة للحاسبة بدون واتساب</div>
    <div class="rates" id="ratesBox"></div>
  </div>

  <div class="card">
    <label class="drop">
      <input id="fileInput" type="file" multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.txt" />
      <b>📂 اضغط لاختيار الملف أو الصورة</b>
      <span>PDF • Word • PowerPoint • صور (حتى 80 MB)</span>
    </label>
    <div id="filesText" class="files"></div>

    <label class="lbl">اسمك (اختياري)</label>
    <input id="custName" type="text" placeholder="مثال: أحمد" />

    <div class="row">
      <div>
        <label class="lbl">لون الطباعة</label>
        <select id="colorMode">
          <option value="bw">أسود وأبيض</option>
          <option value="color">ملوّن</option>
        </select>
      </div>
      <div>
        <label class="lbl">الوجه</label>
        <select id="sides">
          <option value="single">وجه واحد</option>
          <option value="double">وجهين</option>
        </select>
      </div>
    </div>

    <div class="row">
      <div>
        <label class="lbl">عدد النسخ</label>
        <input id="copies" type="number" min="1" max="500" value="1" />
      </div>
      <div>
        <label class="lbl">التجليد / الإضافات</label>
        <select id="binding">
          <option value="none">بدون</option>
          <option value="staple">كبس</option>
          <option value="spiral">سلك (سبايرول)</option>
        </select>
      </div>
    </div>

    <label class="lbl">ملاحظة لأبو المكتبة (اختياري)</label>
    <textarea id="note" rows="2" placeholder="مثال: اطبع فقط من صفحة 1 إلى 5"></textarea>

    <button id="sendBtn" class="btn" onclick="sendFiles()">🚀 إرسال للطباعة الآن</button>

    <div id="errBox" class="err"></div>
    <div id="resBox" class="result"></div>
  </div>
</div>

<script>
const fi = document.getElementById('fileInput');
const filesText = document.getElementById('filesText');
fi.addEventListener('change', () => {
  if (!fi.files.length) { filesText.textContent = ''; return; }
  const arr = Array.from(fi.files).map(f => f.name + ' (' + (f.size/1024/1024).toFixed(2) + ' MB)');
  filesText.textContent = 'تم اختيار: ' + arr.join('، ');
});

fetch('/api/rates').then(r => r.json()).then(d => {
  if (d.shop_name) document.getElementById('shopName').textContent = d.shop_name;
  document.getElementById('ratesBox').innerHTML =
    '<span class="chip">أسود: ' + d.bw_single + ' د.ع</span>' +
    '<span class="chip">أسود وجهين: ' + d.bw_double + ' د.ع</span>' +
    '<span class="chip">ملوّن: ' + d.color_single + ' د.ع</span>' +
    '<span class="chip">ملوّن وجهين: ' + d.color_double + ' د.ع</span>';
}).catch(() => {});

async function sendFiles() {
  const errBox = document.getElementById('errBox');
  const resBox = document.getElementById('resBox');
  const btn = document.getElementById('sendBtn');
  errBox.style.display = 'none';
  resBox.style.display = 'none';

  if (!fi.files.length) {
    errBox.textContent = 'اختر ملف واحد على الأقل أولاً';
    errBox.style.display = 'block';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'جاري الإرسال... ⏳';

  const cust = document.getElementById('custName').value.trim();
  const color = document.getElementById('colorMode').value;
  const sides = document.getElementById('sides').value;
  const copies = document.getElementById('copies').value || '1';
  const binding = document.getElementById('binding').value;
  const note = document.getElementById('note').value.trim();

  const orders = [];
  try {
    for (const file of fi.files) {
      const qs = new URLSearchParams({
        name: file.name, customer: cust, color, sides, copies, binding, note
      });
      const res = await fetch('/api/upload?' + qs.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'فشل الإرسال');
      orders.push(data);
    }
    const nums = orders.map(o => '#' + o.order_no).join(' ، ');
    const sum = orders.reduce((s, o) => s + Number(o.total_iqd || 0), 0);
    const pages = orders.reduce((s, o) => s + Number(o.pages || 1), 0);
    resBox.innerHTML = '<div>✅ وصلت ملفاتك لأبو المكتبة!</div><div class="no">' + nums + '</div><div style="font-size:13px;color:#d1fae5">عدد الصفحات التقديري: ' + pages + ' • السعر التقديري: ' + sum.toLocaleString() + ' د.ع</div>';
    resBox.style.display = 'block';
    fi.value = '';
    filesText.textContent = '';
  } catch (e) {
    errBox.textContent = e.message || 'حدث خطأ أثناء الإرسال';
    errBox.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = '🚀 إرسال للطباعة الآن';
  }
}
</script>
</body>
</html>
"#;
