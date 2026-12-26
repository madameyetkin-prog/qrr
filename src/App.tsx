import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import QRCode from "qrcode";
import {
  Printer,
  QrCode,
  Settings as SettingsIcon,
  FolderOpen,
  Trash2,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Wifi,
  Globe,
  Volume2,
  VolumeX,
  FileText,
  Sparkles,
} from "lucide-react";

type ServerInfo = {
  local_ip: string;
  port: number;
  local_url: string;
};

type Settings = {
  shop_name: string;
  save_dir: string;
  wifi_ssid: string;
  wifi_password: string;
  public_url: string;
  bw_single: number;
  bw_double: number;
  color_single: number;
  color_double: number;
  staple_fee: number;
  spiral_fee: number;
  sound_enabled: boolean;
};

type PrintJob = {
  id: number;
  order_no: number;
  customer_name: string;
  file_name: string;
  file_path: string;
  file_size: number;
  pages: number;
  color_mode: "bw" | "color";
  sides: "single" | "double";
  copies: number;
  binding: "none" | "staple" | "spiral";
  note: string;
  total_iqd: number;
  status: "new" | "ready" | "paid";
  created_at: string;
};

const DEFAULT_SETTINGS: Settings = {
  shop_name: "مكتبة ويست للطباعة والاستنساخ",
  save_dir: "C:\\WestPrintFiles",
  wifi_ssid: "",
  wifi_password: "",
  public_url: "",
  bw_single: 50,
  bw_double: 75,
  color_single: 250,
  color_double: 400,
  staple_fee: 250,
  spiral_fee: 1000,
  sound_enabled: true,
};

function playChime() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {}
}

function fmtSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export default function App() {
  const [tab, setTab] = useState<"jobs" | "qr" | "settings">("jobs");
  const [serverInfo, setServerInfo] = useState<ServerInfo>({
    local_ip: "127.0.0.1",
    port: 5050,
    local_url: "http://127.0.0.1:5050",
  });
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [filter, setFilter] = useState<"all" | "new" | "ready" | "paid">("all");
  const [search, setSearch] = useState("");
  const [qrMode, setQrMode] = useState<"local" | "public">("local");
  const [uploadQrData, setUploadQrData] = useState("");
  const [wifiQrData, setWifiQrData] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const lastMaxId = useRef<number>(0);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const loadJobs = async (enableSound: boolean) => {
    try {
      const list = await invoke<PrintJob[]>("list_jobs");
      if (list.length > 0) {
        const maxId = Math.max(...list.map((j) => j.id));
        if (lastMaxId.current > 0 && maxId > lastMaxId.current && enableSound) {
          playChime();
          showToast("وصل ملف جديد للطباعة!");
        }
        lastMaxId.current = maxId;
      }
      setJobs(list);
    } catch {}
  };

  useEffect(() => {
    invoke<ServerInfo>("get_server_info").then(setServerInfo).catch(() => {});
    invoke<Settings>("get_settings").then(setSettings).catch(() => {});
    loadJobs(false);
  }, []);

  useEffect(() => {
    const t = setInterval(() => loadJobs(settings.sound_enabled), 2000);
    return () => clearInterval(t);
  }, [settings.sound_enabled]);

  const activeUrl =
    qrMode === "public" && settings.public_url.trim()
      ? settings.public_url.trim().replace(/\/+$/, "")
      : serverInfo.local_url;

  useEffect(() => {
    QRCode.toDataURL(activeUrl, { width: 320, margin: 2 })
      .then(setUploadQrData)
      .catch(() => setUploadQrData(""));
  }, [activeUrl]);

  useEffect(() => {
    if (!settings.wifi_ssid.trim()) {
      setWifiQrData("");
      return;
    }
    const esc = (v: string) => v.replace(/([\\;,:"])/g, "\\$1");
    const payload = `WIFI:T:WPA;S:${esc(settings.wifi_ssid.trim())};P:${esc(settings.wifi_password)};;`;
    QRCode.toDataURL(payload, { width: 320, margin: 2 })
      .then(setWifiQrData)
      .catch(() => setWifiQrData(""));
  }, [settings.wifi_ssid, settings.wifi_password]);

  const handleUpdateJob = async (job: PrintJob, patch: Partial<PrintJob>) => {
    const next = { ...job, ...patch };
    try {
      const total = await invoke<number>("update_job", {
        id: next.id,
        pages: Number(next.pages) || 1,
        colorMode: next.color_mode,
        sides: next.sides,
        copies: Number(next.copies) || 1,
        binding: next.binding,
        status: next.status,
      });
      setJobs((prev) =>
        prev.map((j) => (j.id === job.id ? { ...next, total_iqd: total } : j))
      );
    } catch (e) {
      showToast("خطأ بالتحديث: " + String(e));
    }
  };

  const handleDeleteJob = async (id: number) => {
    try {
      await invoke("delete_job", { id });
      setJobs((prev) => prev.filter((j) => j.id !== id));
      showToast("تم حذف الطلب والملف");
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleCleanupPaid = async () => {
    try {
      const removed = await invoke<number>("cleanup_paid_jobs");
      await loadJobs(false);
      showToast(`تم حذف ${removed} ملف مدفوع لتوفير المساحة`);
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleSaveSettings = async () => {
    try {
      await invoke("save_settings", { settings });
      showToast("تم حفظ الإعدادات والأسعار بنجاح");
    } catch (e) {
      showToast("فشل الحفظ: " + String(e));
    }
  };

  const handlePrintPoster = () => {
    const win = window.open("", "_blank", "width=800,height=900");
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/><title>${settings.shop_name}</title>
    <style>body{font-family:'Segoe UI',Tahoma,sans-serif;text-align:center;padding:32px;color:#0f172a}
    h1{font-size:32px;margin:0 0 8px;color:#f25a00}p{font-size:18px;color:#334155;margin:0 0 28px}
    .grid{display:flex;gap:32px;justify-content:center;flex-wrap:wrap}
    .box{border:3px solid #0f172a;border-radius:20px;padding:20px;width:300px}
    .box h2{font-size:20px;margin:0 0 10px}.box img{width:240px;height:240px}.url{font-family:monospace;font-size:13px;color:#475569;margin-top:8px;word-break:break-all}</style></head>
    <body><h1>${settings.shop_name}</h1><p>أرسل ملفاتك للطباعة فوراً من الكاميرا بدون واتساب</p><div class="grid">
    ${wifiQrData ? `<div class="box"><h2>1) الاتصال بالواي فاي</h2><img src="${wifiQrData}"/><div class="url">${settings.wifi_ssid}</div></div>` : ""}
    <div class="box"><h2>${wifiQrData ? "2) إرسال الملف للطباعة" : "امسح الباركود لإرسال الملف"}</h2><img src="${uploadQrData}"/><div class="url">${activeUrl}</div></div>
    </div><script>window.onload=()=>window.print();</script></body></html>`);
    win.document.close();
  };

  const filtered = jobs.filter((j) => {
    if (filter !== "all" && j.status !== filter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      j.file_name.toLowerCase().includes(q) ||
      j.customer_name.toLowerCase().includes(q) ||
      String(j.order_no).includes(q)
    );
  });

  const newCount = jobs.filter((j) => j.status === "new").length;
  const pendingSum = jobs
    .filter((j) => j.status !== "paid")
    .reduce((s, j) => s + j.total_iqd, 0);
  const paidSum = jobs
    .filter((j) => j.status === "paid")
    .reduce((s, j) => s + j.total_iqd, 0);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-emerald-600 text-white px-5 py-2.5 rounded-xl shadow-2xl font-bold text-sm">
          {toast}
        </div>
      )}

      {/* TOP BAR */}
      <header className="bg-slate-900 border-b border-slate-800 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-600 flex items-center justify-center shadow-lg">
            <Printer className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="font-extrabold text-base leading-tight">
              {settings.shop_name}
            </h1>
            <div className="text-xs text-slate-400 font-mono" dir="ltr">
              {serverInfo.local_url}
            </div>
          </div>
        </div>

        <nav className="flex items-center gap-2">
          <button
            onClick={() => setTab("jobs")}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "jobs" ? "bg-orange-600 text-white" : "bg-slate-800 text-slate-300"
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>الطلبات الواردة</span>
            {newCount > 0 && (
              <span className="bg-emerald-500 text-slate-950 text-xs px-2 py-0.5 rounded-full font-black">
                {newCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setTab("qr")}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "qr" ? "bg-orange-600 text-white" : "bg-slate-800 text-slate-300"
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>الباركود (QR)</span>
          </button>
          <button
            onClick={() => setTab("settings")}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "settings" ? "bg-orange-600 text-white" : "bg-slate-800 text-slate-300"
            }`}
          >
            <SettingsIcon className="w-4 h-4" />
            <span>الأسعار والإعدادات</span>
          </button>
        </nav>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              const next = { ...settings, sound_enabled: !settings.sound_enabled };
              setSettings(next);
              invoke("save_settings", { settings: next }).catch(() => {});
            }}
            className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:bg-slate-700"
            title="تنبيه صوتي"
          >
            {settings.sound_enabled ? (
              <Volume2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <VolumeX className="w-4 h-4 text-rose-400" />
            )}
          </button>
          <button
            onClick={() => invoke("open_save_folder").catch(() => {})}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5"
          >
            <FolderOpen className="w-4 h-4 text-amber-400" />
            <span>مجلد الملفات</span>
          </button>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-1 p-5 max-w-7xl w-full mx-auto">
        {tab === "jobs" && (
          <div className="space-y-4">
            {/* KPIs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="text-xs text-slate-400">طلبات جديدة</div>
                <div className="text-2xl font-black text-emerald-400 mt-1">{newCount}</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="text-xs text-slate-400">غير مدفوع حالياً</div>
                <div className="text-2xl font-black text-amber-400 mt-1 tabular-nums">
                  {pendingSum.toLocaleString()} د.ع
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="text-xs text-slate-400">مجموع المدفوع</div>
                <div className="text-2xl font-black text-sky-400 mt-1 tabular-nums">
                  {paidSum.toLocaleString()} د.ع
                </div>
              </div>
            </div>

            {/* FILTER BAR */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {[
                  { id: "all", l: "الكل" },
                  { id: "new", l: "جديد" },
                  { id: "ready", l: "جاهز" },
                  { id: "paid", l: "مدفوع" },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFilter(f.id as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                      filter === f.id
                        ? "bg-sky-600 text-white"
                        : "bg-slate-900 border border-slate-800 text-slate-300"
                    }`}
                  >
                    {f.l}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث برقم الطلب أو الاسم أو الملف..."
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-sm w-64"
                />
                <button
                  onClick={() => loadJobs(false)}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700"
                  title="تحديث"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
                <button
                  onClick={handleCleanupPaid}
                  className="px-3 py-1.5 rounded-xl bg-rose-900/50 border border-rose-700/60 text-rose-200 text-xs font-bold"
                >
                  تنظيف المدفوع
                </button>
              </div>
            </div>

            {/* JOBS LIST */}
            <div className="space-y-3">
              {filtered.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-slate-400">
                  <Sparkles className="w-8 h-8 mx-auto mb-2 text-slate-600" />
                  <div className="font-bold">ماكو طلبات حالياً</div>
                  <div className="text-xs mt-1">
                    افتح تبويب <b>الباركود (QR)</b> حتى الزبائن يدزون ملفاتهم مباشرة بدون واتساب.
                  </div>
                </div>
              ) : (
                filtered.map((j) => (
                  <div
                    key={j.id}
                    className={`bg-slate-900 border rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                      j.status === "new"
                        ? "border-emerald-500/60"
                        : j.status === "ready"
                        ? "border-amber-500/50"
                        : "border-slate-800 opacity-75"
                    }`}
                  >
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="bg-orange-600 text-white font-black text-sm px-2.5 py-0.5 rounded-lg">
                          #{j.order_no}
                        </span>
                        <span className="font-bold text-sm truncate max-w-md" dir="auto">
                          {j.file_name}
                        </span>
                        <span className="text-xs text-slate-400">
                          {fmtSize(j.file_size)}
                        </span>
                        {j.customer_name && (
                          <span className="text-xs bg-slate-800 px-2 py-0.5 rounded-lg text-sky-300">
                            {j.customer_name}
                          </span>
                        )}
                      </div>
                      {j.note && (
                        <div className="text-xs text-amber-300 bg-amber-950/40 inline-block px-2 py-0.5 rounded-lg">
                          ملاحظة: {j.note}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500">{j.created_at}</div>
                    </div>

                    {/* INLINE COST CONTROLS */}
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="text-[11px] text-slate-400 flex items-center gap-1">
                        صفحات
                        <input
                          type="number"
                          min={1}
                          value={j.pages}
                          onChange={(e) =>
                            handleUpdateJob(j, { pages: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="w-16 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-center tabular-nums"
                        />
                      </label>
                      <select
                        value={j.color_mode}
                        onChange={(e) =>
                          handleUpdateJob(j, { color_mode: e.target.value as any })
                        }
                        className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs"
                      >
                        <option value="bw">أسود</option>
                        <option value="color">ملوّن</option>
                      </select>
                      <select
                        value={j.sides}
                        onChange={(e) =>
                          handleUpdateJob(j, { sides: e.target.value as any })
                        }
                        className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs"
                      >
                        <option value="single">وجه</option>
                        <option value="double">وجهين</option>
                      </select>
                      <label className="text-[11px] text-slate-400 flex items-center gap-1">
                        نسخ
                        <input
                          type="number"
                          min={1}
                          value={j.copies}
                          onChange={(e) =>
                            handleUpdateJob(j, { copies: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="w-14 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-center tabular-nums"
                        />
                      </label>
                      <select
                        value={j.binding}
                        onChange={(e) =>
                          handleUpdateJob(j, { binding: e.target.value as any })
                        }
                        className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs"
                      >
                        <option value="none">بدون</option>
                        <option value="staple">كبس</option>
                        <option value="spiral">سبايرول</option>
                      </select>
                    </div>

                    {/* TOTAL & ACTIONS */}
                    <div className="flex items-center gap-2">
                      <div className="text-lg font-black text-sky-400 tabular-nums min-w-[95px] text-center">
                        {j.total_iqd.toLocaleString()} د.ع
                      </div>
                      <button
                        onClick={() => invoke("open_job_file", { path: j.file_path }).catch(() => {})}
                        className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>فتح / طباعة</span>
                      </button>
                      {j.status !== "paid" && (
                        <button
                          onClick={() => handleUpdateJob(j, { status: "paid" })}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>تم الدفع</span>
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteJob(j.id)}
                        className="p-2 rounded-xl bg-slate-800 hover:bg-rose-700 text-slate-300"
                        title="حذف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "qr" && (
          <div className="space-y-5 max-w-4xl mx-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setQrMode("local")}
                  className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 ${
                    qrMode === "local" ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  <Wifi className="w-4 h-4" />
                  <span>بدون نت (شبكة / هوت سبوت)</span>
                </button>
                <button
                  onClick={() => setQrMode("public")}
                  className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 ${
                    qrMode === "public" ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  <Globe className="w-4 h-4" />
                  <span>رابط دائم (Tailscale)</span>
                </button>
              </div>
              <button
                onClick={handlePrintPoster}
                className="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-bold flex items-center gap-2"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة لوحة الكاونتر</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* WIFI QR */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-3">
                <h2 className="font-bold text-lg">1) باركود الاتصال بالواي فاي</h2>
                <p className="text-xs text-slate-400">
                  الزبون يمسحه مرة وحدة ويتصل بشبكة المكتبة تلقائياً بدون كتابة باسورد.
                </p>
                {wifiQrData ? (
                  <img
                    src={wifiQrData}
                    alt="WiFi QR"
                    className="w-56 h-56 mx-auto rounded-2xl bg-white p-2"
                  />
                ) : (
                  <div className="w-56 h-56 mx-auto rounded-2xl border border-dashed border-slate-700 flex items-center justify-center text-xs text-slate-500 p-4">
                    أدخل اسم وباسورد الواي فاي من تبويب «الأسعار والإعدادات» ليظهر الباركود.
                  </div>
                )}
                {settings.wifi_ssid && (
                  <div className="text-sm font-mono text-emerald-400">{settings.wifi_ssid}</div>
                )}
              </div>

              {/* UPLOAD QR */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-3">
                <h2 className="font-bold text-lg">2) باركود إرسال الملف مباشرة</h2>
                <p className="text-xs text-slate-400">
                  {qrMode === "local"
                    ? "يعمل بدون إنترنت بشرط اتصال الزبون بنفس شبكة الواي فاي أو الهوت سبوت."
                    : "يعمل من أي مكان عبر رابط Tailscale الثابت (يتطلب إنترنت على الطرفين)."}
                </p>
                {uploadQrData && (
                  <img
                    src={uploadQrData}
                    alt="Upload QR"
                    className="w-56 h-56 mx-auto rounded-2xl bg-white p-2"
                  />
                )}
                <div className="text-xs font-mono text-sky-400 break-all" dir="ltr">
                  {activeUrl}
                </div>
                {qrMode === "public" && !settings.public_url.trim() && (
                  <div className="text-xs text-amber-400">
                    أضف رابط Tailscale الثابت من تبويب «الأسعار والإعدادات».
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "settings" && (
          <div className="max-w-3xl mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
            <h2 className="font-extrabold text-lg">الإعدادات وأسعار الاستنساخ (د.ع)</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block text-xs text-slate-400">
                اسم المكتبة
                <input
                  value={settings.shop_name}
                  onChange={(e) => setSettings({ ...settings, shop_name: e.target.value })}
                  className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-400">
                مجلد حفظ الملفات المستلمة
                <input
                  value={settings.save_dir}
                  onChange={(e) => setSettings({ ...settings, save_dir: e.target.value })}
                  className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white font-mono"
                  dir="ltr"
                />
              </label>
              <label className="block text-xs text-slate-400">
                اسم الواي فاي / الهوت سبوت (لباركود رقم 1)
                <input
                  value={settings.wifi_ssid}
                  onChange={(e) => setSettings({ ...settings, wifi_ssid: e.target.value })}
                  className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-400">
                باسورد الواي فاي / الهوت سبوت
                <input
                  value={settings.wifi_password}
                  onChange={(e) => setSettings({ ...settings, wifi_password: e.target.value })}
                  className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white font-mono"
                  dir="ltr"
                />
              </label>
              <label className="block text-xs text-slate-400 md:col-span-2">
                الرابط الدائم (اختياري — Tailscale Funnel على منفذ 5050)
                <input
                  value={settings.public_url}
                  onChange={(e) => setSettings({ ...settings, public_url: e.target.value })}
                  placeholder="https://desktop-xxxxx.tailnet.ts.net"
                  className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white font-mono"
                  dir="ltr"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 pt-2 border-t border-slate-800">
              {[
                { k: "bw_single", l: "أسود وأبيض (وجه)" },
                { k: "bw_double", l: "أسود وأبيض (وجهين)" },
                { k: "color_single", l: "ملوّن (وجه)" },
                { k: "color_double", l: "ملوّن (وجهين)" },
                { k: "staple_fee", l: "إضافة كبس" },
                { k: "spiral_fee", l: "إضافة سلك (سبايرول)" },
              ].map((item) => (
                <label key={item.k} className="block text-xs text-slate-400">
                  {item.l}
                  <input
                    type="number"
                    min={0}
                    value={(settings as any)[item.k]}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        [item.k]: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white tabular-nums"
                  />
                </label>
              ))}
            </div>

            <button
              onClick={handleSaveSettings}
              className="w-full py-3 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-extrabold text-sm"
            >
              حفظ الإعدادات والأسعار
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
