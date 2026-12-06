import { describe, expect, it } from "vitest";
import { ago, num, pct } from "./format";

describe("format", () => {
  it("pct treats input as a fraction", () => {
    expect(pct(0.954, 1)).toBe("95.4%");
    expect(pct(null)).toBe("—");
  });
  it("num rounds and handles missing", () => {
    expect(num(undefined)).toBe("—");
    expect(num(2.345, 1)).toBe("2.3");
  });
  it("ago is relative to now", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    expect(ago("2026-01-01T11:59:30Z", now)).toBe("30s ago");
    expect(ago(null, now)).toBe("never");
  });
});
