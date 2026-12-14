export type Lang = "th" | "en";

/** BCP 47 tag per UI language; Thai uses the Buddhist calendar (พ.ศ.). */
export const LOCALE: Record<Lang, string> = {
  th: "th-TH-u-ca-buddhist",
  en: "en-GB",
};

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** 1024-based sizes, one decimal above KB: "1.4 GB", "96 MB", "0 B". */
export function formatBytes(bytes: number, lang: Lang): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < BYTE_UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = i >= 3 ? 1 : 0;
  const n = new Intl.NumberFormat(LOCALE[lang], {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v);
  return `${n} ${BYTE_UNITS[i]}`;
}

/** Decimal bit rate: "18.4 Mbit/s". */
export function formatBitrate(bps: number, lang: Lang): string {
  const units = ["bit/s", "kbit/s", "Mbit/s", "Gbit/s"] as const;
  let v = Math.max(0, bps);
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  const n = new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 1, minimumFractionDigits: i > 0 ? 1 : 0 }).format(v);
  return `${n} ${units[i]}`;
}

const DURATION_UNITS: Record<Lang, { d: string; h: string; m: string }> = {
  th: { d: "วัน", h: "ชม.", m: "นาที" },
  en: { d: "d", h: "h", m: "m" },
};

/** "3 วัน 4 ชม." / "3d 4h"; `precise` adds minutes. */
export function formatDuration(seconds: number, lang: Lang, precise = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const u = DURATION_UNITS[lang];
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sep = lang === "th" ? " " : "";
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}${sep}${u.d}`);
  if (h > 0 || d > 0) parts.push(`${h}${sep}${u.h}`);
  if (precise || parts.length === 0) parts.push(`${m}${sep}${u.m}`);
  return parts.join(" ");
}

/** Short date-time in the UI locale, e.g. "11 ธ.ค. 2569 07:52". */
export function formatDateTime(iso: string | Date, lang: Lang, timeZone?: string): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(LOCALE[lang], {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function formatPercent(ratio: number, lang: Lang): string {
  return new Intl.NumberFormat(LOCALE[lang], { style: "percent", maximumFractionDigits: 0 }).format(ratio);
}

/** Replaces {name} placeholders; unknown placeholders are left visible. */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : whole,
  );
}

/** 24-hour clock with seconds, e.g. "12:04:02". */
export function formatTime(iso: string | number | Date, lang: Lang): string {
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(LOCALE[lang], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(date);
}
