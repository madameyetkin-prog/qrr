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
  Clock,
  FolderArchive,
  RotateCcw,
  AppWindow,
  FileImage,
} from "lucide-react";
import { buildPdfFromImageDataUrls } from "./pdfMerge";

type ThemeId = "dark" | "white" | "red" | "yellow";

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
  theme: ThemeId;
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
  theme: "dark",
};

const THEMES: Record<
  ThemeId,
  {
    label: string;
    swatch: string;
    page: string;
    header: string;
    card: string;
    cardSub: string;
    input: string;
    textMuted: string;
    textSoft: string;
    navInactive: string;
    border: string;
    total: string;
    badge: string;
  }
> = {
  dark: {
    label: "أسود",
    swatch: "bg-slate-950 border-slate-500",
    page: "bg-slate-950 text-slate-100",
    header: "bg-slate-900 border-b border-slate-800",
    card: "bg-slate-900 border-slate-700/80 text-slate-100",
    cardSub: "bg-slate-800/80 text-slate-200",
    input: "bg-slate-950 border-slate-700 text-white",
    textMuted: "text-slate-400",
    textSoft: "text-slate-300",
    navInactive: "bg-slate-800 text-slate-200 hover:bg-slate-700",
    border: "border-slate-800",
    total: "text-sky-400",
    badge: "bg-slate-800 text-sky-300",
  },
  white: {
    label: "أبيض",
    swatch: "bg-white border-slate-400",
    page: "bg-slate-100 text-slate-900",
    header: "bg-white border-b border-slate-200 shadow-sm",
    card: "bg-white border-slate-200 text-slate-900 shadow-sm",
    cardSub: "bg-slate-100 text-slate-700",
    input: "bg-white border-slate-300 text-slate-900",
    textMuted: "text-slate-500",
    textSoft: "text-slate-700",
    navInactive: "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200",
    border: "border-slate-200",
    total: "text-blue-700",
    badge: "bg-slate-100 text-blue-700 border border-slate-200",
  },
  red: {
    label: "أحمر",
    swatch: "bg-red-700 border-red-300",
    page: "bg-red-950 text-white",
    header: "bg-red-900 border-b border-red-800",
    card: "bg-red-900/90 border-red-700 text-white",
    cardSub: "bg-red-950/70 text-red-100",
    input: "bg-red-950 border-red-700 text-white placeholder-red-300/60",
    textMuted: "text-red-200/80",
    textSoft: "text-red-100",
    navInactive: "bg-red-800/80 text-red-50 hover:bg-red-700",
    border: "border-red-800",
    total: "text-yellow-300",
    badge: "bg-red-950 text-red-100 border border-red-700",
  },
  yellow: {
    label: "أصفر",
    swatch: "bg-yellow-400 border-yellow-700",
    page: "bg-yellow-100 text-slate-900",
    header: "bg-yellow-300 border-b border-yellow-500/60",
    card: "bg-white border-yellow-400 text-slate-900 shadow-sm",
    cardSub: "bg-yellow-50 text-slate-800 border border-yellow-200",
    input: "bg-yellow-50 border-yellow-500/70 text-slate-900",
    textMuted: "text-slate-600",
    textSoft: "text-slate-800",
    navInactive: "bg-yellow-200 text-slate-900 hover:bg-yellow-400/70 border border-yellow-400",
    border: "border-yellow-300",
    total: "text-amber-800",
    badge: "bg-yellow-100 text-amber-900 border border-yellow-300",
  },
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

function isImageFile(name: string) {
  return /\.(jpe?g|png|webp|bmp|gif)$/i.test(name);
}

/** Formats DB Baghdad timestamp ("YYYY-MM-DD HH:MM:SS") to readable Iraqi 12h format */
function fmtBaghdadTime(raw: string) {
  if (!raw) return "";
  const parts = raw.split(" ");
  if (parts.length < 2) return raw;
  const datePart = parts[0];
  const [hhStr, mmStr] = parts[1].split(":");
  const hh = parseInt(hhStr || "0", 10);
  const mm = mmStr || "00";
  const period = hh >= 12 ? "م" : "ص";
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  const [y, m, d] = datePart.split("-");
  return `${d}/${m}/${y}  •  ${h12}:${mm} ${period} (توقيت بغداد)`;
}

export default function App() {
  const [tab, setTab] = useState<"jobs" | "all_files" | "qr" | "settings">("jobs");
  const [serverInfo, setServerInfo] = useState<ServerInfo>({
    local_ip: "127.0.0.1",
    port: 5050,
    local_url: "http://127.0.0.1:5050",
  });
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [allFilter, setAllFilter] = useState<"all" | "paid" | "pending">("all");
  const [search, setSearch] = useState("");
  const [localQrData, setLocalQrData] = useState("");
  const [publicQrData, setPublicQrData] = useState("");
  const [wifiQrData, setWifiQrData] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [baghdadClock, setBaghdadClock] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [mergingPdf, setMergingPdf] = useState(false);
  const lastMaxId = useRef<number>(0);

  const themeId: ThemeId = THEMES[settings.theme] ? settings.theme : "dark";
  const th = THEMES[themeId];

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  useEffect(() => {
    const tick = () => {
      try {
        const s = new Intl.DateTimeFormat("ar-IQ", {
          timeZone: "Asia/Baghdad",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        }).format(new Date());
        setBaghdadClock(s);
      } catch {}
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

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
    invoke<Settings>("get_settings")
      .then((s) => setSettings({ ...DEFAULT_SETTINGS, ...s, theme: s.theme || "dark" }))
      .catch(() => {});
    loadJobs(false);
  }, []);

  useEffect(() => {
    const t = setInterval(() => loadJobs(settings.sound_enabled), 2000);
    return () => clearInterval(t);
  }, [settings.sound_enabled]);

  // Auto-generate local QR
  useEffect(() => {
    QRCode.toDataURL(serverInfo.local_url, { width: 320, margin: 2 })
      .then(setLocalQrData)
      .catch(() => setLocalQrData(""));
  }, [serverInfo.local_url]);

  // Auto-generate permanent URL QR whenever public_url is set
  const cleanPublicUrl = settings.public_url.trim().replace(/\/+$/, "");
  useEffect(() => {
    if (!cleanPublicUrl) {
      setPublicQrData("");
      return;
    }
    QRCode.toDataURL(cleanPublicUrl, { width: 320, margin: 2 })
      .then(setPublicQrData)
      .catch(() => setPublicQrData(""));
  }, [cleanPublicUrl]);

  // Auto-generate Wi-Fi QR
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

  const handleSetTheme = (nextTheme: ThemeId) => {
    const next = { ...settings, theme: nextTheme };
    setSettings(next);
    invoke("save_settings", { settings: next }).catch(() => {});
  };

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
      if (patch.status === "paid") {
        showToast(`تم نقل الطلب #${job.order_no} إلى تبويب «كل الملفات»`);
      } else if (patch.status === "new") {
        showToast(`تم إرجاع الطلب #${job.order_no} إلى الطلبات الواردة`);
      }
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
      showToast(`تم حذف ${removed} ملف مطبوع لتوفير المساحة`);
    } catch (e) {
      showToast(String(e));
    }
  };

  const toggleSelectImage = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleMergeImagesToPdf = async (list: PrintJob[]) => {
    const imageJobs = list.filter((j) => isImageFile(j.file_name));
    const chosen =
      selectedIds.length > 0
        ? imageJobs.filter((j) => selectedIds.includes(j.id))
        : imageJobs;

    if (chosen.length === 0) {
      showToast("حدد صورة وحدة على الأقل للتحويل إلى PDF");
      return;
    }

    // Order oldest->newest so photo 1 comes first
    const ordered = [...chosen].sort((a, b) => a.id - b.id);
    setMergingPdf(true);
    try {
      const dataUrls: string[] = [];
      for (const job of ordered) {
        const url = await invoke<string>("read_image_data_url", { path: job.file_path });
        dataUrls.push(url);
      }
      const pdfBytes = await buildPdfFromImageDataUrls(dataUrls);
      const custName = ordered.find((j) => j.customer_name)?.customer_name || "";
      const fileName = `صور_مدمجة_${ordered.length}.pdf`;
      const created = await invoke<PrintJob>("save_merged_pdf", {
        fileName,
        pdfBytes: Array.from(pdfBytes),
        customerName: custName,
        pages: ordered.length,
      });
      setSelectedIds([]);
      await loadJobs(false);
      showToast(`تم تحويل ${ordered.length} صورة إلى ملف PDF واحد (#${created.order_no})`);
      invoke("open_job_file", { path: created.file_path }).catch(() => {});
    } catch (e) {
      showToast("فشل التحويل إلى PDF: " + String(e));
    } finally {
      setMergingPdf(false);
    }
  };

  const handleSaveSettings = async () => {
    try {
      const next = { ...settings, public_url: settings.public_url.trim().replace(/\/+$/, "") };
      await invoke("save_settings", { settings: next });
      setSettings(next);
      showToast(
        next.public_url
          ? "تم الحفظ وتوليد باركود الرابط الدائم تلقائياً"
          : "تم حفظ الإعدادات والأسعار بنجاح"
      );
    } catch (e) {
      showToast("فشل الحفظ: " + String(e));
    }
  };

  const handlePrintPoster = () => {
    const win = window.open("", "_blank", "width=950,height=900");
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/><title>${settings.shop_name}</title>
    <style>body{font-family:'Segoe UI',Tahoma,sans-serif;text-align:center;padding:32px;color:#0f172a}
    h1{font-size:32px;margin:0 0 8px;color:#ea580c}p{font-size:18px;color:#334155;margin:0 0 28px}
    .grid{display:flex;gap:24px;justify-content:center;flex-wrap:wrap}
    .box{border:3px solid #0f172a;border-radius:20px;padding:20px;width:270px}
    .box h2{font-size:18px;margin:0 0 10px}.box img{width:220px;height:220px}.url{font-family:monospace;font-size:12px;color:#475569;margin-top:8px;word-break:break-all}</style></head>
    <body><h1>${settings.shop_name}</h1><p>امسح الباركود وأرسل ملفك للطباعة</p><div class="grid">
    ${wifiQrData ? `<div class="box"><h2>واي فاي المكتبة</h2><img src="${wifiQrData}"/><div class="url">${settings.wifi_ssid}</div></div>` : ""}
    <div class="box"><h2>إرسال (نفس الشبكة / بدون نت)</h2><img src="${localQrData}"/><div class="url">${serverInfo.local_url}</div></div>
    ${publicQrData ? `<div class="box"><h2>إرسال (من أي مكان)</h2><img src="${publicQrData}"/><div class="url">${cleanPublicUrl}</div></div>` : ""}
    </div><script>window.onload=()=>window.print();</script></body></html>`);
    win.document.close();
  };

  const incomingJobs = jobs.filter((j) => {
    if (j.status === "paid") return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      j.file_name.toLowerCase().includes(q) ||
      j.customer_name.toLowerCase().includes(q) ||
      String(j.order_no).includes(q)
    );
  });

  const allTabJobs = jobs.filter((j) => {
    if (allFilter === "paid" && j.status !== "paid") return false;
    if (allFilter === "pending" && j.status === "paid") return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      j.file_name.toLowerCase().includes(q) ||
      j.customer_name.toLowerCase().includes(q) ||
      String(j.order_no).includes(q)
    );
  });

  const incomingCount = jobs.filter((j) => j.status !== "paid").length;
  const printedCount = jobs.filter((j) => j.status === "paid").length;
  const pendingSum = jobs
    .filter((j) => j.status !== "paid")
    .reduce((s, j) => s + j.total_iqd, 0);
  const paidSum = jobs
    .filter((j) => j.status === "paid")
    .reduce((s, j) => s + j.total_iqd, 0);

  const renderJobCard = (j: PrintJob, showPrintedActions: boolean) => (
    <div
      key={j.id}
      className={`border-2 rounded-2xl p-5 lg:p-6 transition-all ${th.card} ${
        selectedIds.includes(j.id)
          ? "border-purple-500 ring-2 ring-purple-500/40"
          : j.status === "paid"
          ? "opacity-90 border-emerald-500/40"
          : "border-orange-500/70"
      }`}
    >
      {/* HEADER ROW */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex-1 min-w-[260px] space-y-2.5">
          <div className="flex items-center gap-3 flex-wrap">
            {isImageFile(j.file_name) && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={selectedIds.includes(j.id)}
                  onChange={() => toggleSelectImage(j.id)}
                  className="w-5 h-5 accent-orange-600 cursor-pointer"
                  title="تحديد الصورة للتحويل إلى PDF"
                />
              </label>
            )}
            <span className="bg-orange-600 text-white font-black text-lg px-3.5 py-1 rounded-xl shadow-sm">
              #{j.order_no}
            </span>
            <span className="font-extrabold text-lg lg:text-xl break-all" dir="auto">
              {j.file_name}
            </span>
            {j.status === "paid" && (
              <span className="bg-emerald-600 text-white text-xs font-bold px-2.5 py-1 rounded-lg">
                تمت الطباعة
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 flex-wrap text-sm">
            {j.customer_name && (
              <span className={`font-bold px-3 py-1 rounded-lg ${th.badge}`}>
                الزبون: {j.customer_name}
              </span>
            )}
            <span className={`font-medium ${th.textMuted}`} dir="ltr">
              {fmtSize(j.file_size)}
            </span>
            <span className={`inline-flex items-center gap-1.5 font-medium ${th.textSoft}`}>
              <Clock className="w-4 h-4 text-orange-500" />
              <span>{fmtBaghdadTime(j.created_at)}</span>
            </span>
          </div>
        </div>

        {/* TOTAL COST */}
        <div className={`text-2xl lg:text-3xl font-black tabular-nums ${th.total}`}>
          {j.total_iqd.toLocaleString()} د.ع
        </div>
      </div>

      {/* CONTROLS & BIG ACTION BUTTONS */}
      <div
        className={`mt-5 pt-4 border-t ${th.border} flex flex-col xl:flex-row xl:items-center justify-between gap-4`}
      >
        {/* INLINE PRICING CONTROLS (OWNER ONLY) */}
        <div className="flex flex-wrap items-center gap-2.5">
          <label className={`text-xs font-bold flex items-center gap-1.5 ${th.textSoft}`}>
            صفحات
            <input
              type="number"
              min={1}
              value={j.pages}
              onChange={(e) =>
                handleUpdateJob(j, { pages: Math.max(1, Number(e.target.value) || 1) })
              }
              className={`w-20 border rounded-xl px-2.5 py-2 text-sm text-center font-bold tabular-nums ${th.input}`}
            />
          </label>
          <select
            value={j.color_mode}
            onChange={(e) => handleUpdateJob(j, { color_mode: e.target.value as any })}
            className={`border rounded-xl px-3 py-2 text-sm font-bold ${th.input}`}
          >
            <option value="bw">أسود</option>
            <option value="color">ملوّن</option>
          </select>
          <select
            value={j.sides}
            onChange={(e) => handleUpdateJob(j, { sides: e.target.value as any })}
            className={`border rounded-xl px-3 py-2 text-sm font-bold ${th.input}`}
          >
            <option value="single">وجه</option>
            <option value="double">وجهين</option>
          </select>
          <label className={`text-xs font-bold flex items-center gap-1.5 ${th.textSoft}`}>
            نسخ
            <input
              type="number"
              min={1}
              value={j.copies}
              onChange={(e) =>
                handleUpdateJob(j, { copies: Math.max(1, Number(e.target.value) || 1) })
              }
              className={`w-16 border rounded-xl px-2.5 py-2 text-sm text-center font-bold tabular-nums ${th.input}`}
            />
          </label>
          <select
            value={j.binding}
            onChange={(e) => handleUpdateJob(j, { binding: e.target.value as any })}
            className={`border rounded-xl px-3 py-2 text-sm font-bold ${th.input}`}
          >
            <option value="none">بدون</option>
            <option value="staple">كبس</option>
            <option value="spiral">سبايرول</option>
          </select>
        </div>

        {/* BIGGER OPEN & PRINT ACTION BUTTONS */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => invoke("open_job_file", { path: j.file_path }).catch(() => {})}
            className="px-5 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm lg:text-base font-extrabold flex items-center gap-2 shadow-sm"
            title="فتح الملف بالتطبيق الافتراضي (Word / Excel / PDF)"
          >
            <ExternalLink className="w-5 h-5" />
            <span>فتح الملف</span>
          </button>

          <button
            onClick={() => invoke("open_job_file_with", { path: j.file_path }).catch(() => {})}
            className="px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm lg:text-base font-extrabold flex items-center gap-2 shadow-sm"
            title="اختر أي برنامج طباعة: Word أو Excel أو غيره"
          >
            <AppWindow className="w-5 h-5" />
            <span>فتح بـ (Word / Excel / ...)</span>
          </button>

          {!showPrintedActions || j.status !== "paid" ? (
            <button
              onClick={() => handleUpdateJob(j, { status: "paid" })}
              className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm lg:text-base font-extrabold flex items-center gap-2 shadow-sm"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span>تم الطباعة</span>
            </button>
          ) : (
            <button
              onClick={() => handleUpdateJob(j, { status: "new" })}
              className="px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold flex items-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إرجاع للواردة</span>
            </button>
          )}

          <button
            onClick={() => handleDeleteJob(j.id)}
            className="p-3 rounded-xl bg-rose-600/15 hover:bg-rose-600 text-rose-500 hover:text-white border border-rose-500/30 transition-colors"
            title="حذف الملف نهائياً"
          >
            <Trash2 className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className={`min-h-screen flex flex-col transition-colors ${th.page}`}>
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-emerald-600 text-white px-6 py-3 rounded-xl shadow-2xl font-bold text-sm">
          {toast}
        </div>
      )}

      {/* TOP BAR */}
      <header className={`${th.header} px-5 py-3.5 flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-orange-600 flex items-center justify-center shadow-lg">
            <Printer className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="font-extrabold text-base lg:text-lg leading-tight">
              {settings.shop_name}
            </h1>
            <div className={`text-xs flex items-center gap-2 ${th.textMuted}`}>
              <span className="font-mono" dir="ltr">
                {serverInfo.local_url}
              </span>
              {baghdadClock && <span>• بغداد: {baghdadClock}</span>}
            </div>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setTab("jobs")}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "jobs" ? "bg-orange-600 text-white" : th.navInactive
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>الطلبات الواردة</span>
            {incomingCount > 0 && (
              <span className="bg-emerald-500 text-slate-950 text-xs px-2 py-0.5 rounded-full font-black">
                {incomingCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setTab("all_files")}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "all_files" ? "bg-orange-600 text-white" : th.navInactive
            }`}
          >
            <FolderArchive className="w-4 h-4" />
            <span>كل الملفات ({jobs.length})</span>
          </button>

          <button
            onClick={() => setTab("qr")}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "qr" ? "bg-orange-600 text-white" : th.navInactive
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>الباركود (QR)</span>
          </button>

          <button
            onClick={() => setTab("settings")}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "settings" ? "bg-orange-600 text-white" : th.navInactive
            }`}
          >
            <SettingsIcon className="w-4 h-4" />
            <span>الإعدادات والأسعار</span>
          </button>
        </nav>

        <div className="flex items-center gap-2">
          {/* Quick theme swatches */}
          <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-black/10 border border-black/10">
            {(["dark", "white", "red", "yellow"] as ThemeId[]).map((id) => (
              <button
                key={id}
                onClick={() => handleSetTheme(id)}
                title={`لون الخلفية: ${THEMES[id].label}`}
                className={`w-6 h-6 rounded-full border-2 transition-transform ${THEMES[id].swatch} ${
                  themeId === id ? "scale-110 ring-2 ring-orange-500" : "opacity-80 hover:opacity-100"
                }`}
              />
            ))}
          </div>

          <button
            onClick={() => {
              const next = { ...settings, sound_enabled: !settings.sound_enabled };
              setSettings(next);
              invoke("save_settings", { settings: next }).catch(() => {});
            }}
            className={`p-2.5 rounded-xl ${th.navInactive}`}
            title="تنبيه صوتي"
          >
            {settings.sound_enabled ? (
              <Volume2 className="w-4 h-4 text-emerald-500" />
            ) : (
              <VolumeX className="w-4 h-4 text-rose-500" />
            )}
          </button>

          <button
            onClick={() => invoke("open_save_folder").catch(() => {})}
            className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 ${th.navInactive}`}
          >
            <FolderOpen className="w-4 h-4 text-amber-500" />
            <span>مجلد الملفات</span>
          </button>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-1 p-5 lg:p-6 max-w-7xl w-full mx-auto">
        {tab === "jobs" && (
          <div className="space-y-5">
            {/* KPIs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>بانتظار الطباعة</div>
                <div className="text-3xl font-black text-emerald-500 mt-1">{incomingCount}</div>
              </div>
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>تمت طباعتها</div>
                <div className="text-3xl font-black text-orange-500 mt-1">{printedCount}</div>
              </div>
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>مجموع المبالغ</div>
                <div className={`text-3xl font-black mt-1 tabular-nums ${th.total}`}>
                  {(pendingSum + paidSum).toLocaleString()} د.ع
                </div>
              </div>
            </div>

            {/* SEARCH BAR */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-extrabold text-lg">الطلبات الواردة (تختفي من هنا بعد الضغط على «تم الطباعة»)</h2>
              <div className="flex items-center gap-2">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث برقم الطلب أو الاسم أو الملف..."
                  className={`border rounded-xl px-4 py-2 text-sm w-72 ${th.input}`}
                />
                <button
                  onClick={() => loadJobs(false)}
                  className={`p-2.5 rounded-xl ${th.navInactive}`}
                  title="تحديث"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* IMAGES TO PDF BAR */}
            {incomingJobs.some((j) => isImageFile(j.file_name)) && (
              <div className={`border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 ${th.card}`}>
                <div className="flex items-center gap-2 font-bold text-sm">
                  <FileImage className="w-5 h-5 text-purple-500" />
                  <span>
                    توجد {incomingJobs.filter((j) => isImageFile(j.file_name)).length} صورة — تكدر تجمعهن كلهن بملف PDF واحد وتطبعهن مرة وحدة.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => {
                      const imgIds = incomingJobs
                        .filter((j) => isImageFile(j.file_name))
                        .map((j) => j.id);
                      const allSel = imgIds.every((id) => selectedIds.includes(id));
                      setSelectedIds(allSel ? [] : imgIds);
                    }}
                    className={`px-4 py-2 rounded-xl text-sm font-bold ${th.navInactive}`}
                  >
                    {incomingJobs
                      .filter((j) => isImageFile(j.file_name))
                      .every((j) => selectedIds.includes(j.id))
                      ? "إلغاء التحديد"
                      : "تحديد كل الصور"}
                  </button>
                  <button
                    disabled={mergingPdf}
                    onClick={() => handleMergeImagesToPdf(incomingJobs)}
                    className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm font-extrabold flex items-center gap-2 shadow-sm"
                  >
                    <FileImage className="w-4 h-4" />
                    <span>
                      {mergingPdf
                        ? "جاري التحويل..."
                        : `تحويل إلى PDF (${
                            selectedIds.filter((id) => incomingJobs.some((j) => j.id === id)).length ||
                            incomingJobs.filter((j) => isImageFile(j.file_name)).length
                          } صورة)`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* INCOMING JOBS LIST */}
            <div className="space-y-4">
              {incomingJobs.length === 0 ? (
                <div className={`border rounded-2xl p-14 text-center ${th.card}`}>
                  <Sparkles className="w-10 h-10 mx-auto mb-3 text-orange-500" />
                  <div className="font-extrabold text-lg">ماكو طلبات بانتظار الطباعة</div>
                  <div className={`text-sm mt-1 ${th.textMuted}`}>
                    كل الملفات السابقة تلقاها محفوظة بتبويب <b>كل الملفات</b> مع توقيت بغداد.
                  </div>
                </div>
              ) : (
                incomingJobs.map((j) => renderJobCard(j, false))
              )}
            </div>
          </div>
        )}

        {tab === "all_files" && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: "all", l: `الكل (${jobs.length})` },
                  { id: "paid", l: `تمت الطباعة (${printedCount})` },
                  { id: "pending", l: `بانتظار الطباعة (${incomingCount})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setAllFilter(f.id as any)}
                    className={`px-4 py-2 rounded-xl text-sm font-bold ${
                      allFilter === f.id ? "bg-sky-600 text-white" : th.navInactive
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
                  placeholder="بحث بكل الملفات..."
                  className={`border rounded-xl px-4 py-2 text-sm w-64 ${th.input}`}
                />
                <button
                  onClick={handleCleanupPaid}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold"
                >
                  حذف المطبوعة لتوفير المساحة
                </button>
              </div>
            </div>

            {allTabJobs.some((j) => isImageFile(j.file_name)) && (
              <div className={`border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 ${th.card}`}>
                <div className="flex items-center gap-2 font-bold text-sm">
                  <FileImage className="w-5 h-5 text-purple-500" />
                  <span>
                    توجد {allTabJobs.filter((j) => isImageFile(j.file_name)).length} صورة بهذا القسم.
                  </span>
                </div>
                <button
                  disabled={mergingPdf}
                  onClick={() => handleMergeImagesToPdf(allTabJobs)}
                  className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm font-extrabold flex items-center gap-2 shadow-sm"
                >
                  <FileImage className="w-4 h-4" />
                  <span>
                    {mergingPdf
                      ? "جاري التحويل..."
                      : `تحويل إلى PDF (${
                          selectedIds.filter((id) => allTabJobs.some((j) => j.id === id)).length ||
                          allTabJobs.filter((j) => isImageFile(j.file_name)).length
                        } صورة)`}
                  </span>
                </button>
              </div>
            )}

            <div className="space-y-4">
              {allTabJobs.length === 0 ? (
                <div className={`border rounded-2xl p-14 text-center ${th.card}`}>
                  <FolderArchive className="w-10 h-10 mx-auto mb-3 text-slate-500" />
                  <div className="font-extrabold text-lg">لا توجد ملفات في هذا القسم</div>
                </div>
              ) : (
                allTabJobs.map((j) => renderJobCard(j, true))
              )}
            </div>
          </div>
        )}

        {tab === "qr" && (
          <div className="space-y-5 max-w-6xl mx-auto">
            <div className={`flex flex-wrap items-center justify-between gap-3 border rounded-2xl p-4 ${th.card}`}>
              <div className="font-bold text-sm">
                كل الباركودات تتولّد تلقائياً — ومن تحفظ الرابط الدائم يظهر باركوده هنا مباشرة.
              </div>
              <button
                onClick={handlePrintPoster}
                className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-extrabold flex items-center gap-2"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة لوحة الكاونتر</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {/* WIFI QR */}
              <div className={`border rounded-2xl p-6 text-center space-y-3 ${th.card}`}>
                <div className="inline-flex items-center gap-1.5 text-emerald-500 font-bold text-sm">
                  <Wifi className="w-4 h-4" />
                  <span>باركود الواي فاي</span>
                </div>
                <p className={`text-xs ${th.textMuted}`}>
                  الزبون يمسحه مرة وحدة ويتصل بشبكة المكتبة تلقائياً.
                </p>
                {wifiQrData ? (
                  <img
                    src={wifiQrData}
                    alt="WiFi QR"
                    className="w-56 h-56 mx-auto rounded-2xl bg-white p-2 border"
                  />
                ) : (
                  <div className={`w-56 h-56 mx-auto rounded-2xl border-2 border-dashed flex items-center justify-center text-xs p-4 ${th.textMuted}`}>
                    أدخل اسم وباسورد الواي فاي من «الإعدادات والأسعار» ليظهر الباركود.
                  </div>
                )}
                {settings.wifi_ssid && (
                  <div className="text-sm font-mono font-bold text-emerald-500">
                    {settings.wifi_ssid}
                  </div>
                )}
              </div>

              {/* LOCAL QR */}
              <div className={`border rounded-2xl p-6 text-center space-y-3 ${th.card}`}>
                <div className="inline-flex items-center gap-1.5 text-sky-500 font-bold text-sm">
                  <Wifi className="w-4 h-4" />
                  <span>باركود بدون نت (نفس الشبكة)</span>
                </div>
                <p className={`text-xs ${th.textMuted}`}>
                  يشتغل بدون إنترنت داخل المكتبة على نفس الواي فاي أو الهوت سبوت.
                </p>
                {localQrData && (
                  <img
                    src={localQrData}
                    alt="Local Upload QR"
                    className="w-56 h-56 mx-auto rounded-2xl bg-white p-2 border"
                  />
                )}
                <div className="text-xs font-mono font-bold break-all" dir="ltr">
                  {serverInfo.local_url}
                </div>
              </div>

              {/* AUTO PUBLIC URL QR */}
              <div className={`border rounded-2xl p-6 text-center space-y-3 ${th.card}`}>
                <div className="inline-flex items-center gap-1.5 text-orange-500 font-bold text-sm">
                  <Globe className="w-4 h-4" />
                  <span>باركود الرابط الدائم (تلقائي)</span>
                </div>
                <p className={`text-xs ${th.textMuted}`}>
                  يشتغل من أي مكان (4G أو غير واي فاي) عبر رابط Tailscale الثابت.
                </p>
                {publicQrData ? (
                  <img
                    src={publicQrData}
                    alt="Public Upload QR"
                    className="w-56 h-56 mx-auto rounded-2xl bg-white p-2 border"
                  />
                ) : (
                  <div className={`w-56 h-56 mx-auto rounded-2xl border-2 border-dashed flex items-center justify-center text-xs p-4 ${th.textMuted}`}>
                    بس تلصق الرابط الدائم بالإعدادات راح يتولّد باركوده هنا تلقائياً.
                  </div>
                )}
                {cleanPublicUrl && (
                  <div className="text-xs font-mono font-bold break-all text-orange-500" dir="ltr">
                    {cleanPublicUrl}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "settings" && (
          <div className={`max-w-3xl mx-auto border rounded-2xl p-6 space-y-6 ${th.card}`}>
            <h2 className="font-extrabold text-xl">الإعدادات وألوان البرنامج والأسعار</h2>

            {/* THEME PICKER */}
            <div className={`p-4 rounded-2xl space-y-3 ${th.cardSub}`}>
              <div className="text-sm font-extrabold">لون خلفية التطبيق</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {(["dark", "white", "red", "yellow"] as ThemeId[]).map((id) => (
                  <button
                    key={id}
                    onClick={() => handleSetTheme(id)}
                    className={`p-3 rounded-xl border-2 font-bold text-sm flex items-center justify-center gap-2 transition-all ${
                      themeId === id
                        ? "border-orange-500 ring-2 ring-orange-500/40 scale-[1.02]"
                        : "border-transparent opacity-85 hover:opacity-100"
                    } ${
                      id === "dark"
                        ? "bg-slate-950 text-white"
                        : id === "white"
                        ? "bg-white text-slate-900 border-slate-300"
                        : id === "red"
                        ? "bg-red-800 text-white"
                        : "bg-yellow-300 text-slate-900"
                    }`}
                  >
                    <span>{THEMES[id].label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className={`block text-xs font-bold ${th.textMuted}`}>
                اسم المكتبة
                <input
                  value={settings.shop_name}
                  onChange={(e) => setSettings({ ...settings, shop_name: e.target.value })}
                  className={`mt-1 w-full border rounded-xl px-3 py-2.5 text-sm ${th.input}`}
                />
              </label>
              <label className={`block text-xs font-bold ${th.textMuted}`}>
                مجلد حفظ الملفات المستلمة
                <input
                  value={settings.save_dir}
                  onChange={(e) => setSettings({ ...settings, save_dir: e.target.value })}
                  className={`mt-1 w-full border rounded-xl px-3 py-2.5 text-sm font-mono ${th.input}`}
                  dir="ltr"
                />
              </label>
              <label className={`block text-xs font-bold ${th.textMuted}`}>
                اسم الواي فاي / الهوت سبوت
                <input
                  value={settings.wifi_ssid}
                  onChange={(e) => setSettings({ ...settings, wifi_ssid: e.target.value })}
                  className={`mt-1 w-full border rounded-xl px-3 py-2.5 text-sm ${th.input}`}
                />
              </label>
              <label className={`block text-xs font-bold ${th.textMuted}`}>
                باسورد الواي فاي / الهوت سبوت
                <input
                  value={settings.wifi_password}
                  onChange={(e) => setSettings({ ...settings, wifi_password: e.target.value })}
                  className={`mt-1 w-full border rounded-xl px-3 py-2.5 text-sm font-mono ${th.input}`}
                  dir="ltr"
                />
              </label>
              <label className={`block text-xs font-bold md:col-span-2 ${th.textMuted}`}>
                الرابط الدائم (من تلصقه هنا يتولّد باركوده تلقائياً بتبويب الباركود)
                <input
                  value={settings.public_url}
                  onChange={(e) => setSettings({ ...settings, public_url: e.target.value })}
                  placeholder="https://desktop-xxxxx.tailnet.ts.net"
                  className={`mt-1 w-full border rounded-xl px-3 py-2.5 text-sm font-mono ${th.input}`}
                  dir="ltr"
                />
              </label>
            </div>

            <div className={`grid grid-cols-2 md:grid-cols-3 gap-4 pt-4 border-t ${th.border}`}>
              {[
                { k: "bw_single", l: "أسود وأبيض (وجه)" },
                { k: "bw_double", l: "أسود وأبيض (وجهين)" },
                { k: "color_single", l: "ملوّن (وجه)" },
                { k: "color_double", l: "ملوّن (وجهين)" },
                { k: "staple_fee", l: "إضافة كبس" },
                { k: "spiral_fee", l: "إضافة سلك (سبايرول)" },
              ].map((item) => (
                <label key={item.k} className={`block text-xs font-bold ${th.textMuted}`}>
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
                    className={`mt-1 w-full border rounded-xl px-3 py-2.5 text-sm tabular-nums ${th.input}`}
                  />
                </label>
              ))}
            </div>

            <button
              onClick={handleSaveSettings}
              className="w-full py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-extrabold text-base shadow-sm"
            >
              حفظ الإعدادات والأسعار
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
