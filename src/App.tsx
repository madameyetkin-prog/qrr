import { useEffect, useMemo, useRef, useState } from "react";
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
  X,
  Download,
  PackageOpen,
  ZoomIn,
  Wallet,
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
  batch_key?: string;
};

type OrderGroup = {
  key: string;
  orderLabel: string;
  primaryOrderNo: number;
  batchKey: string;
  customerName: string;
  createdAt: string;
  jobs: PrintJob[];
  imageJobs: PrintJob[];
  totalSize: number;
  totalIqd: number;
  allPaid: boolean;
  firstFilePath: string;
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
    modalBg: string;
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
    modalBg: "bg-slate-950 border-slate-700 text-slate-100",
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
    modalBg: "bg-slate-50 border-slate-300 text-slate-900",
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
    modalBg: "bg-red-950 border-red-700 text-white",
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
    modalBg: "bg-yellow-50 border-yellow-400 text-slate-900",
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

function groupJobsIntoOrders(jobs: PrintJob[]): OrderGroup[] {
  const map = new Map<string, PrintJob[]>();
  for (const j of jobs) {
    const day = (j.created_at || "").slice(0, 10);
    const minute = (j.created_at || "").slice(0, 16); // YYYY-MM-DD HH:MM
    const statusBucket = j.status === "paid" ? "paid" : "active";
    let key: string;
    if (j.batch_key && j.batch_key.trim().length > 0) {
      key = `b:${j.batch_key.trim()}:${statusBucket}`;
    } else if (j.customer_name && j.customer_name.trim().length > 0) {
      // Legacy fallback: group old uploads from the same customer in the same minute
      key = `c:${j.customer_name.trim().toLowerCase()}:${minute}:${statusBucket}`;
    } else {
      key = `o:${day}:${j.order_no}:${statusBucket}`;
    }
    const arr = map.get(key);
    if (arr) {
      arr.push(j);
    } else {
      map.set(key, [j]);
    }
  }

  const groups: OrderGroup[] = [];
  for (const [key, list] of map.entries()) {
    const sorted = [...list].sort((a, b) => a.id - b.id);
    const minOrder = Math.min(...sorted.map((x) => x.order_no));
    const maxOrder = Math.max(...sorted.map((x) => x.order_no));
    const orderLabel = minOrder === maxOrder ? `#${minOrder}` : `#${minOrder}–${maxOrder}`;
    const newest = sorted[sorted.length - 1];
    const imageJobs = sorted.filter((x) => isImageFile(x.file_name));
    const totalSize = sorted.reduce((s, x) => s + (x.file_size || 0), 0);
    const totalIqd = sorted.reduce((s, x) => s + (x.total_iqd || 0), 0);
    const allPaid = sorted.every((x) => x.status === "paid");
    const cust = sorted.find((x) => x.customer_name.trim())?.customer_name.trim() || "زبون";
    const batchKey = sorted.find((x) => x.batch_key)?.batch_key || "";

    groups.push({
      key,
      orderLabel,
      primaryOrderNo: minOrder,
      batchKey,
      customerName: cust,
      createdAt: newest.created_at,
      jobs: sorted,
      imageJobs,
      totalSize,
      totalIqd,
      allPaid,
      firstFilePath: sorted[0].file_path,
    });
  }

  // Sort groups newest first by latest job ID
  groups.sort(
    (a, b) =>
      Math.max(...b.jobs.map((x) => x.id)) - Math.max(...a.jobs.map((x) => x.id))
  );
  return groups;
}

const thumbCache = new Map<string, string>();

function ImageThumb({
  path,
  alt,
  onZoom,
  className = "w-full h-40 object-cover rounded-xl cursor-zoom-in bg-black/5",
}: {
  path: string;
  alt: string;
  onZoom?: (src: string) => void;
  className?: string;
}) {
  const [src, setSrc] = useState<string>(thumbCache.get(path) || "");

  useEffect(() => {
    if (thumbCache.has(path)) {
      setSrc(thumbCache.get(path)!);
      return;
    }
    let alive = true;
    invoke<string>("read_image_data_url", { path })
      .then((url) => {
        thumbCache.set(path, url);
        if (alive) setSrc(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [path]);

  if (!src) {
    return (
      <div className={`${className} flex items-center justify-center text-xs opacity-60`}>
        جاري التحميل...
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        if (onZoom) onZoom(src);
      }}
    />
  );
}

export default function App() {
  const [tab, setTab] = useState<"jobs" | "all_files" | "money" | "qr" | "settings">("jobs");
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
  const [openGroupKey, setOpenGroupKey] = useState<string | null>(null);
  const [modalSelectedIds, setModalSelectedIds] = useState<number[]>([]);
  const [mergingPdf, setMergingPdf] = useState(false);
  const [zoomSrc, setZoomSrc] = useState<string | null>(null);
  const lastMaxId = useRef<number>(0);

  const themeId: ThemeId = THEMES[settings.theme] ? settings.theme : "dark";
  const th = THEMES[themeId];

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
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
          showToast("وصل طلب جديد للطباعة!");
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

  useEffect(() => {
    QRCode.toDataURL(serverInfo.local_url, { width: 320, margin: 2 })
      .then(setLocalQrData)
      .catch(() => setLocalQrData(""));
  }, [serverInfo.local_url]);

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

  const allGroups = useMemo(() => groupJobsIntoOrders(jobs), [jobs]);
  const incomingGroups = useMemo(() => {
    return allGroups.filter((g) => {
      if (g.allPaid) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        g.customerName.toLowerCase().includes(q) ||
        g.orderLabel.toLowerCase().includes(q) ||
        g.jobs.some((j) => j.file_name.toLowerCase().includes(q))
      );
    });
  }, [allGroups, search]);

  const allTabGroups = useMemo(() => {
    return allGroups.filter((g) => {
      if (allFilter === "paid" && !g.allPaid) return false;
      if (allFilter === "pending" && g.allPaid) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        g.customerName.toLowerCase().includes(q) ||
        g.orderLabel.toLowerCase().includes(q) ||
        g.jobs.some((j) => j.file_name.toLowerCase().includes(q))
      );
    });
  }, [allGroups, allFilter, search]);

  const activeGroup = useMemo(
    () => allGroups.find((g) => g.key === openGroupKey) || null,
    [allGroups, openGroupKey]
  );

  const incomingOrderCount = allGroups.filter((g) => !g.allPaid).length;
  const printedOrderCount = allGroups.filter((g) => g.allPaid).length;
  const totalRevenue = jobs.reduce((s, j) => s + j.total_iqd, 0);
  const pendingRevenue = jobs.filter((j) => j.status !== "paid").reduce((s, j) => s + j.total_iqd, 0);
  const paidRevenue = jobs.filter((j) => j.status === "paid").reduce((s, j) => s + j.total_iqd, 0);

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
    } catch (e) {
      showToast("خطأ بالتحديث: " + String(e));
    }
  };

  const handleMarkGroupStatus = async (group: OrderGroup, status: "paid" | "new") => {
    try {
      const ids = group.jobs.map((j) => j.id);
      await invoke("mark_jobs_status", { ids, status });
      setJobs((prev) =>
        prev.map((j) => (ids.includes(j.id) ? { ...j, status } : j))
      );
      if (status === "paid") {
        setOpenGroupKey(null);
        showToast(`تم نقل الطلب ${group.orderLabel} إلى تبويب «كل الملفات»`);
      } else {
        setOpenGroupKey(null);
        showToast(`تم إرجاع الطلب ${group.orderLabel} إلى الطلبات الواردة`);
      }
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleDeleteJob = async (id: number) => {
    try {
      await invoke("delete_job", { id });
      setJobs((prev) => prev.filter((j) => j.id !== id));
      setModalSelectedIds((prev) => prev.filter((x) => x !== id));
      showToast("تم حذف الملف");
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleDeleteGroup = async (group: OrderGroup) => {
    try {
      const ids = group.jobs.map((j) => j.id);
      await invoke("delete_jobs", { ids });
      setJobs((prev) => prev.filter((j) => !ids.includes(j.id)));
      setOpenGroupKey(null);
      showToast(`تم حذف الطلب ${group.orderLabel} بالكامل`);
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

  const handleSaveCopy = async (job: PrintJob) => {
    try {
      const dest = await invoke<string>("save_file_copy_to_downloads", {
        filePath: job.file_path,
        fileName: job.file_name,
      });
      showToast(`تم حفظ نسخة في Downloads: ${dest.split(/[/\\]/).pop()}`);
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleMergeGroupImagesToPdf = async (
    group: OrderGroup,
    onlySelectedIds?: number[]
  ) => {
    const chosen =
      onlySelectedIds && onlySelectedIds.length > 0
        ? group.imageJobs.filter((j) => onlySelectedIds.includes(j.id))
        : group.imageJobs;

    if (chosen.length === 0) {
      showToast("لا توجد صور محددة للتحويل إلى PDF");
      return;
    }

    setMergingPdf(true);
    try {
      const dataUrls: string[] = [];
      for (const job of chosen) {
        const cached = thumbCache.get(job.file_path);
        const url =
          cached || (await invoke<string>("read_image_data_url", { path: job.file_path }));
        thumbCache.set(job.file_path, url);
        dataUrls.push(url);
      }
      const pdfBytes = await buildPdfFromImageDataUrls(dataUrls);
      const safeCust = group.customerName.replace(/[\\/:*?"<>|]/g, "_");
      const fileName = `${safeCust}_${chosen.length}_صور.pdf`;
      const created = await invoke<PrintJob>("save_merged_pdf", {
        fileName,
        pdfBytes: Array.from(pdfBytes),
        customerName: group.customerName,
        pages: chosen.length,
        batchKey: group.batchKey || null,
        existingOrderNo: group.primaryOrderNo,
      });
      setModalSelectedIds([]);
      await loadJobs(false);
      showToast(`تم تحويل ${chosen.length} صورة إلى ملف PDF واحد وفتحه للطباعة`);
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
    <body><h1>${settings.shop_name}</h1><p>امسح الباركود وأرسل ملفاتك أو صورك للطباعة</p><div class="grid">
    ${wifiQrData ? `<div class="box"><h2>واي فاي المكتبة</h2><img src="${wifiQrData}"/><div class="url">${settings.wifi_ssid}</div></div>` : ""}
    <div class="box"><h2>إرسال (نفس الشبكة / بدون نت)</h2><img src="${localQrData}"/><div class="url">${serverInfo.local_url}</div></div>
    ${publicQrData ? `<div class="box"><h2>إرسال (من أي مكان)</h2><img src="${publicQrData}"/><div class="url">${cleanPublicUrl}</div></div>` : ""}
    </div><script>window.onload=()=>window.print();</script></body></html>`);
    win.document.close();
  };

  const renderOrderBox = (g: OrderGroup) => {
    const nonImgCount = g.jobs.length - g.imageJobs.length;
    return (
      <div
        key={g.key}
        className={`border-2 rounded-2xl p-5 lg:p-6 transition-all cursor-pointer hover:border-orange-500 ${th.card} ${
          g.allPaid ? "opacity-90 border-emerald-500/40" : "border-orange-500/70"
        }`}
        onClick={() => {
          setModalSelectedIds([]);
          setOpenGroupKey(g.key);
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex-1 min-w-[260px] space-y-2.5">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="bg-orange-600 text-white font-black text-lg px-3.5 py-1 rounded-xl shadow-sm">
                {g.orderLabel}
              </span>
              <span className="font-extrabold text-xl">
                {g.customerName}
              </span>
              <span className={`text-sm font-extrabold px-3 py-1 rounded-xl ${th.badge}`}>
                {g.jobs.length === 1
                  ? "ملف واحد"
                  : `${g.jobs.length} ملفات`}
                {g.imageJobs.length > 0 && nonImgCount > 0
                  ? ` (${g.imageJobs.length} صور + ${nonImgCount} ملف)`
                  : g.imageJobs.length > 1
                  ? ` (${g.imageJobs.length} صور)`
                  : ""}
              </span>
              {g.allPaid && (
                <span className="bg-emerald-600 text-white text-xs font-bold px-2.5 py-1 rounded-lg">
                  تمت الطباعة
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 flex-wrap text-sm">
              <span className={`font-medium ${th.textMuted}`} dir="ltr">
                {fmtSize(g.totalSize)}
              </span>
              <span className={`inline-flex items-center gap-1.5 font-medium ${th.textSoft}`}>
                <Clock className="w-4 h-4 text-orange-500" />
                <span>{fmtBaghdadTime(g.createdAt)}</span>
              </span>
            </div>

            {/* MINI THUMBNAIL STRIP */}
            {g.imageJobs.length > 0 && (
              <div className="flex items-center gap-2 pt-1 flex-wrap">
                {g.imageJobs.slice(0, 6).map((imgJob) => (
                  <ImageThumb
                    key={imgJob.id}
                    path={imgJob.file_path}
                    alt={imgJob.file_name}
                    className="w-16 h-16 object-cover rounded-xl border border-black/15"
                  />
                ))}
                {g.imageJobs.length > 6 && (
                  <div className={`w-16 h-16 rounded-xl flex items-center justify-center font-black text-sm ${th.cardSub}`}>
                    +{g.imageJobs.length - 6}
                  </div>
                )}
              </div>
            )}
          </div>


        </div>

        {/* BIG ACTIONS BAR */}
        <div
          className={`mt-5 pt-4 border-t ${th.border} flex flex-wrap items-center gap-2.5`}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              setModalSelectedIds([]);
              setOpenGroupKey(g.key);
            }}
            className="px-5 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm lg:text-base font-extrabold flex items-center gap-2 shadow-sm"
          >
            <PackageOpen className="w-5 h-5" />
            <span>فتح الصندوق وعرض الكل ({g.jobs.length})</span>
          </button>

          {g.imageJobs.length >= 2 && (
            <button
              disabled={mergingPdf}
              onClick={() => handleMergeGroupImagesToPdf(g)}
              className="px-5 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm lg:text-base font-extrabold flex items-center gap-2 shadow-sm"
            >
              <FileImage className="w-5 h-5" />
              <span>
                {mergingPdf ? "جاري التحويل..." : `تحويل الصور إلى PDF (${g.imageJobs.length})`}
              </span>
            </button>
          )}

          {g.jobs.length === 1 && (
            <>
              <button
                onClick={() => invoke("open_job_file", { path: g.firstFilePath }).catch(() => {})}
                className="px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold flex items-center gap-2"
              >
                <ExternalLink className="w-4 h-4" />
                <span>فتح</span>
              </button>
              <button
                onClick={() => invoke("open_job_file_with", { path: g.firstFilePath }).catch(() => {})}
                className="px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold flex items-center gap-2"
              >
                <AppWindow className="w-4 h-4" />
                <span>فتح بـ (Word / Excel)</span>
              </button>
            </>
          )}

          <button
            onClick={() => invoke("open_order_folder", { filePath: g.firstFilePath }).catch(() => {})}
            className={`px-4 py-3 rounded-xl text-sm font-bold flex items-center gap-2 ${th.navInactive}`}
          >
            <FolderOpen className="w-4 h-4 text-amber-500" />
            <span>فتح المجلد</span>
          </button>

          {!g.allPaid ? (
            <button
              onClick={() => handleMarkGroupStatus(g, "paid")}
              className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm lg:text-base font-extrabold flex items-center gap-2 shadow-sm"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span>تم الطباعة</span>
            </button>
          ) : (
            <button
              onClick={() => handleMarkGroupStatus(g, "new")}
              className="px-4 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold flex items-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إرجاع للواردة</span>
            </button>
          )}

          <button
            onClick={() => handleDeleteGroup(g)}
            className="p-3 rounded-xl bg-rose-600/15 hover:bg-rose-600 text-rose-500 hover:text-white border border-rose-500/30 transition-colors"
            title="حذف الطلب بالكامل"
          >
            <Trash2 className="w-5 h-5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className={`min-h-screen flex flex-col transition-colors ${th.page}`}>
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] bg-emerald-600 text-white px-6 py-3 rounded-xl shadow-2xl font-bold text-sm">
          {toast}
        </div>
      )}

      {/* FULL IMAGE ZOOM LIGHTBOX */}
      {zoomSrc && (
        <div
          className="fixed inset-0 z-[110] bg-black/90 flex items-center justify-center p-4"
          onClick={() => setZoomSrc(null)}
        >
          <button
            onClick={() => setZoomSrc(null)}
            className="absolute top-4 left-4 p-2 rounded-full bg-white/15 hover:bg-white/30 text-white"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={zoomSrc}
            alt="Preview"
            className="max-w-full max-h-[90vh] object-contain rounded-xl shadow-2xl"
          />
        </div>
      )}

      {/* ORDER BOX DETAILS MODAL */}
      {activeGroup && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 lg:p-6"
          onClick={() => setOpenGroupKey(null)}
        >
          <div
            className={`w-full max-w-6xl max-h-[92vh] rounded-3xl border-2 flex flex-col overflow-hidden shadow-2xl ${th.modalBg}`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* MODAL HEADER */}
            <div className={`p-5 border-b flex flex-wrap items-center justify-between gap-3 ${th.header}`}>
              <div className="space-y-1">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="bg-orange-600 text-white font-black text-lg px-3.5 py-1 rounded-xl">
                    {activeGroup.orderLabel}
                  </span>
                  <h2 className="font-extrabold text-2xl">{activeGroup.customerName}</h2>
                  <span className={`text-sm font-bold px-3 py-1 rounded-xl ${th.badge}`}>
                    {activeGroup.jobs.length} ملف/صورة • {fmtSize(activeGroup.totalSize)}
                  </span>
                </div>
                <div className={`text-xs flex items-center gap-2 ${th.textMuted}`}>
                  <Clock className="w-3.5 h-3.5 text-orange-500" />
                  <span>{fmtBaghdadTime(activeGroup.createdAt)}</span>
                </div>
              </div>

              <div className="flex items-center gap-3">

                <button
                  onClick={() => setOpenGroupKey(null)}
                  className={`p-2.5 rounded-xl ${th.navInactive}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* MODAL TOOLBAR */}
            <div className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2.5 ${th.border}`}>
              <div className="flex flex-wrap items-center gap-2">
                {activeGroup.imageJobs.length > 0 && (
                  <>
                    <button
                      onClick={() => {
                        const imgIds = activeGroup.imageJobs.map((j) => j.id);
                        const allSel = imgIds.every((id) => modalSelectedIds.includes(id));
                        setModalSelectedIds(allSel ? [] : imgIds);
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold ${th.navInactive}`}
                    >
                      {activeGroup.imageJobs.every((j) => modalSelectedIds.includes(j.id))
                        ? "إلغاء تحديد الصور"
                        : `تحديد كل الصور (${activeGroup.imageJobs.length})`}
                    </button>
                    <button
                      disabled={mergingPdf}
                      onClick={() =>
                        handleMergeGroupImagesToPdf(
                          activeGroup,
                          modalSelectedIds.length > 0 ? modalSelectedIds : undefined
                        )
                      }
                      className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm font-extrabold flex items-center gap-2"
                    >
                      <FileImage className="w-4 h-4" />
                      <span>
                        {mergingPdf
                          ? "جاري التحويل..."
                          : `تحويل إلى PDF (${
                              modalSelectedIds.filter((id) =>
                                activeGroup.imageJobs.some((j) => j.id === id)
                              ).length || activeGroup.imageJobs.length
                            } صورة)`}
                      </span>
                    </button>
                  </>
                )}

                <button
                  onClick={() =>
                    invoke("open_order_folder", {
                      filePath: activeGroup.firstFilePath,
                    }).catch(() => {})
                  }
                  className={`px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 ${th.navInactive}`}
                >
                  <FolderOpen className="w-4 h-4 text-amber-500" />
                  <span>فتح مجلد الطلب</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!activeGroup.allPaid ? (
                  <button
                    onClick={() => handleMarkGroupStatus(activeGroup, "paid")}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-extrabold flex items-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تم الطباعة للطلب كامل</span>
                  </button>
                ) : (
                  <button
                    onClick={() => handleMarkGroupStatus(activeGroup, "new")}
                    className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold flex items-center gap-2"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>إرجاع للواردة</span>
                  </button>
                )}
                <button
                  onClick={() => handleDeleteGroup(activeGroup)}
                  className="px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>حذف الطلب</span>
                </button>
              </div>
            </div>

            {/* MODAL BODY */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* IMAGES GRID */}
              {activeGroup.imageJobs.length > 0 && (
                <div>
                  <h3 className="font-extrabold text-base mb-3 flex items-center gap-2">
                    <FileImage className="w-5 h-5 text-purple-500" />
                    <span>الصور ({activeGroup.imageJobs.length})</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {activeGroup.imageJobs.map((j) => {
                      const isSel = modalSelectedIds.includes(j.id);
                      return (
                        <div
                          key={j.id}
                          className={`border-2 rounded-2xl p-3 space-y-2.5 ${th.card} ${
                            isSel ? "border-purple-500 ring-2 ring-purple-500/30" : ""
                          }`}
                        >
                          <div className="relative">
                            <ImageThumb
                              path={j.file_path}
                              alt={j.file_name}
                              onZoom={(src) => setZoomSrc(src)}
                              className="w-full h-44 object-cover rounded-xl cursor-zoom-in bg-black/10"
                            />
                            <label className="absolute top-2 right-2 bg-black/60 backdrop-blur px-2 py-1 rounded-lg flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isSel}
                                onChange={() =>
                                  setModalSelectedIds((prev) =>
                                    prev.includes(j.id)
                                      ? prev.filter((x) => x !== j.id)
                                      : [...prev, j.id]
                                  )
                                }
                                className="w-4 h-4 accent-purple-500"
                              />
                              <span className="text-[11px] font-bold text-white">تحديد</span>
                            </label>
                            <button
                              onClick={() => {
                                const cached = thumbCache.get(j.file_path);
                                if (cached) setZoomSrc(cached);
                              }}
                              className="absolute bottom-2 left-2 p-1.5 rounded-lg bg-black/60 text-white hover:bg-black/80"
                              title="تكبير الصورة"
                            >
                              <ZoomIn className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="text-xs font-bold break-all" dir="auto">
                            {j.file_name}
                          </div>
                          <div className={`text-xs ${th.textMuted}`} dir="ltr">
                            {fmtSize(j.file_size)}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <button
                              onClick={() =>
                                invoke("open_job_file", { path: j.file_path }).catch(() => {})
                              }
                              className="flex-1 px-2.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold"
                            >
                              فتح
                            </button>
                            <button
                              onClick={() =>
                                invoke("open_job_file_with", { path: j.file_path }).catch(() => {})
                              }
                              className="flex-1 px-2.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
                            >
                              فتح بـ...
                            </button>
                            <button
                              onClick={() => handleSaveCopy(j)}
                              className={`p-2 rounded-lg ${th.navInactive}`}
                              title="حفظ نسخة في Downloads"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteJob(j.id)}
                              className="p-2 rounded-lg bg-rose-600/15 hover:bg-rose-600 text-rose-500 hover:text-white"
                              title="حذف الصورة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* NON-IMAGE FILES (PDF, WORD, EXCEL, PPTX) */}
              {activeGroup.jobs.filter((j) => !isImageFile(j.file_name)).length > 0 && (
                <div>
                  <h3 className="font-extrabold text-base mb-3 flex items-center gap-2">
                    <FileText className="w-5 h-5 text-sky-500" />
                    <span>
                      الملفات ({activeGroup.jobs.filter((j) => !isImageFile(j.file_name)).length})
                    </span>
                  </h3>
                  <div className="space-y-3">
                    {activeGroup.jobs
                      .filter((j) => !isImageFile(j.file_name))
                      .map((j) => (
                        <div
                          key={j.id}
                          className={`border rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${th.card}`}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="font-extrabold text-base break-all" dir="auto">
                              {j.file_name}
                            </div>
                            <div className={`text-xs flex items-center gap-3 flex-wrap ${th.textMuted}`}>
                              <span dir="ltr">{fmtSize(j.file_size)}</span>
                              {j.note && <span className="text-purple-500 font-bold">{j.note}</span>}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              onClick={() =>
                                invoke("open_job_file", { path: j.file_path }).catch(() => {})
                              }
                              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold"
                            >
                              فتح
                            </button>
                            <button
                              onClick={() =>
                                invoke("open_job_file_with", { path: j.file_path }).catch(() => {})
                              }
                              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
                            >
                              فتح بـ (Word/Excel)
                            </button>
                            <button
                              onClick={() => handleSaveCopy(j)}
                              className={`p-2 rounded-xl ${th.navInactive}`}
                              title="حفظ نسخة في Downloads"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteJob(j.id)}
                              className="p-2 rounded-xl bg-rose-600/15 hover:bg-rose-600 text-rose-500 hover:text-white"
                              title="حذف الملف"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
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
            {incomingOrderCount > 0 && (
              <span className="bg-emerald-500 text-slate-950 text-xs px-2 py-0.5 rounded-full font-black">
                {incomingOrderCount}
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
            <span>كل الملفات ({allGroups.length})</span>
          </button>

          <button
            onClick={() => setTab("money")}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 ${
              tab === "money" ? "bg-emerald-600 text-white" : th.navInactive
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>المبالغ</span>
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
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>طلبات بانتظار الطباعة</div>
                <div className="text-3xl font-black text-emerald-500 mt-1">
                  {incomingOrderCount}
                </div>
              </div>
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>طلبات تمت طباعتها</div>
                <div className="text-3xl font-black text-orange-500 mt-1">
                  {printedOrderCount}
                </div>
              </div>
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>إجمالي الطلبات</div>
                <div className="text-3xl font-black text-sky-500 mt-1">
                  {allGroups.length}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-extrabold text-lg">
                الطلبات الواردة (كل ملفات الزبون تطلع بصندوق واحد)
              </h2>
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

            <div className="space-y-4">
              {incomingGroups.length === 0 ? (
                <div className={`border rounded-2xl p-14 text-center ${th.card}`}>
                  <Sparkles className="w-10 h-10 mx-auto mb-3 text-orange-500" />
                  <div className="font-extrabold text-lg">ماكو طلبات بانتظار الطباعة</div>
                  <div className={`text-sm mt-1 ${th.textMuted}`}>
                    كل الطلبات السابقة محفوظة بتبويب <b>كل الملفات</b> مع توقيت بغداد.
                  </div>
                </div>
              ) : (
                incomingGroups.map((g) => renderOrderBox(g))
              )}
            </div>
          </div>
        )}

        {tab === "all_files" && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: "all", l: `الكل (${allGroups.length})` },
                  { id: "paid", l: `تمت الطباعة (${printedOrderCount})` },
                  { id: "pending", l: `بانتظار الطباعة (${incomingOrderCount})` },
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
                  placeholder="بحث بكل الطلبات..."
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

            <div className="space-y-4">
              {allTabGroups.length === 0 ? (
                <div className={`border rounded-2xl p-14 text-center ${th.card}`}>
                  <FolderArchive className="w-10 h-10 mx-auto mb-3 text-slate-500" />
                  <div className="font-extrabold text-lg">لا توجد طلبات في هذا القسم</div>
                </div>
              ) : (
                allTabGroups.map((g) => renderOrderBox(g))
              )}
            </div>
          </div>
        )}

        {tab === "money" && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>مجموع المبالغ الكلي</div>
                <div className={`text-3xl font-black mt-1 tabular-nums ${th.total}`}>
                  {totalRevenue.toLocaleString()} د.ع
                </div>
              </div>
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>المطبوع / المدفوع</div>
                <div className="text-3xl font-black text-emerald-500 mt-1 tabular-nums">
                  {paidRevenue.toLocaleString()} د.ع
                </div>
              </div>
              <div className={`border rounded-2xl p-5 ${th.card}`}>
                <div className={`text-sm font-bold ${th.textMuted}`}>بانتظار الدفع</div>
                <div className="text-3xl font-black text-amber-500 mt-1 tabular-nums">
                  {pendingRevenue.toLocaleString()} د.ع
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-extrabold text-lg">
                المبالغ والحسابات (تبويب خاص بصاحب المكتبة فقط)
              </h2>
              <div className="flex items-center gap-2">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث برقم الطلب أو الاسم..."
                  className={`border rounded-xl px-4 py-2 text-sm w-64 ${th.input}`}
                />
                <button
                  onClick={() => setTab("settings")}
                  className={`px-4 py-2 rounded-xl text-sm font-bold ${th.navInactive}`}
                >
                  تعديل أسعار الصفحة
                </button>
              </div>
            </div>

            <div className="space-y-4">
              {allGroups.length === 0 ? (
                <div className={`border rounded-2xl p-14 text-center ${th.card}`}>
                  <Wallet className="w-10 h-10 mx-auto mb-3 text-slate-500" />
                  <div className="font-extrabold text-lg">لا توجد حسابات بعد</div>
                </div>
              ) : (
                allGroups
                  .filter((g) => {
                    if (!search.trim()) return true;
                    const q = search.trim().toLowerCase();
                    return (
                      g.customerName.toLowerCase().includes(q) ||
                      g.orderLabel.toLowerCase().includes(q) ||
                      g.jobs.some((j) => j.file_name.toLowerCase().includes(q))
                    );
                  })
                  .map((g) => (
                    <div key={g.key} className={`border-2 rounded-2xl p-5 space-y-4 ${th.card}`}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="bg-orange-600 text-white font-black text-base px-3 py-1 rounded-xl">
                            {g.orderLabel}
                          </span>
                          <span className="font-extrabold text-lg">{g.customerName}</span>
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-lg ${th.badge}`}>
                            {g.jobs.length} ملف/صورة
                          </span>
                          {g.allPaid && (
                            <span className="bg-emerald-600 text-white text-xs font-bold px-2.5 py-1 rounded-lg">
                              تمت الطباعة
                            </span>
                          )}
                        </div>
                        <div className={`text-2xl font-black tabular-nums ${th.total}`}>
                          {g.totalIqd.toLocaleString()} د.ع
                        </div>
                      </div>

                      <div className={`border-t pt-3 space-y-2.5 ${th.border}`}>
                        {g.jobs.map((j) => (
                          <div
                            key={j.id}
                            className={`rounded-xl p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${th.cardSub}`}
                          >
                            <div className="text-sm font-bold break-all flex-1" dir="auto">
                              {j.file_name}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="text-xs font-bold flex items-center gap-1">
                                صفحات
                                <input
                                  type="number"
                                  min={1}
                                  value={j.pages}
                                  onChange={(e) =>
                                    handleUpdateJob(j, {
                                      pages: Math.max(1, Number(e.target.value) || 1),
                                    })
                                  }
                                  className={`w-16 border rounded-lg px-2 py-1 text-xs text-center font-bold ${th.input}`}
                                />
                              </label>
                              <select
                                value={j.color_mode}
                                onChange={(e) =>
                                  handleUpdateJob(j, { color_mode: e.target.value as any })
                                }
                                className={`border rounded-lg px-2 py-1 text-xs font-bold ${th.input}`}
                              >
                                <option value="bw">أسود</option>
                                <option value="color">ملوّن</option>
                              </select>
                              <select
                                value={j.sides}
                                onChange={(e) =>
                                  handleUpdateJob(j, { sides: e.target.value as any })
                                }
                                className={`border rounded-lg px-2 py-1 text-xs font-bold ${th.input}`}
                              >
                                <option value="single">وجه</option>
                                <option value="double">وجهين</option>
                              </select>
                              <label className="text-xs font-bold flex items-center gap-1">
                                نسخ
                                <input
                                  type="number"
                                  min={1}
                                  value={j.copies}
                                  onChange={(e) =>
                                    handleUpdateJob(j, {
                                      copies: Math.max(1, Number(e.target.value) || 1),
                                    })
                                  }
                                  className={`w-14 border rounded-lg px-2 py-1 text-xs text-center font-bold ${th.input}`}
                                />
                              </label>
                              <select
                                value={j.binding}
                                onChange={(e) =>
                                  handleUpdateJob(j, { binding: e.target.value as any })
                                }
                                className={`border rounded-lg px-2 py-1 text-xs font-bold ${th.input}`}
                              >
                                <option value="none">بدون</option>
                                <option value="staple">كبس</option>
                                <option value="spiral">سبايرول</option>
                              </select>
                              <span className={`font-black text-sm min-w-[80px] text-center tabular-nums ${th.total}`}>
                                {j.total_iqd.toLocaleString()} د.ع
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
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
