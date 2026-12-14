import { describe, expect, it } from "vitest";
import { formatBitrate, formatBytes, formatDateTime, formatDuration, interpolate } from "./format.ts";

describe("format", () => {
  it("formats bytes with 1024 steps", () => {
    expect(formatBytes(0, "en")).toBe("0 B");
    expect(formatBytes(96 * 1024 ** 2, "en")).toBe("96 MB");
    expect(formatBytes(1.4 * 1024 ** 3, "en")).toBe("1.4 GB");
    expect(formatBytes(-1, "en")).toBe("—");
  });

  it("formats bit rates", () => {
    expect(formatBitrate(18.4e6, "en")).toBe("18.4 Mbit/s");
    expect(formatBitrate(0, "en")).toBe("0 bit/s");
  });

  it("formats durations per language", () => {
    const s = 3 * 86400 + 4 * 3600 + 12 * 60;
    expect(formatDuration(s, "th")).toBe("3 วัน 4 ชม.");
    expect(formatDuration(s, "en", true)).toBe("3d 4h 12m");
    expect(formatDuration(59, "en")).toBe("0m");
  });

  it("uses the Buddhist era in Thai", () => {
    const out = formatDateTime("2026-12-11T00:52:00Z", "th", "Asia/Bangkok");
    expect(out).toContain("2569");
    expect(out).toContain("07:52");
  });

  it("interpolates known keys only", () => {
    expect(interpolate("ยังไม่ apply {n} รายการ", { n: 2 })).toBe("ยังไม่ apply 2 รายการ");
    expect(interpolate("{a} {b}", { a: 1 })).toBe("1 {b}");
    expect(interpolate("{constructor}", {})).toBe("{constructor}");
  });
});
