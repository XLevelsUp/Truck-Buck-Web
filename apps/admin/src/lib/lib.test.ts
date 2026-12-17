import { describe, expect, it } from "vitest";

import { createSequenceTracker, matchesKey } from "@/hotkeys/hotkeys";

import { toCsv } from "./csv";
import { OpsError, toOpsError } from "./errors";
import { formatAgo, formatFareRange, formatShortIST } from "./format";
import { classifySearchQuery, isSearchable, isValidVehicleNumber } from "./search-query";

describe("classifySearchQuery", () => {
  it.each([
    ["LD-1042", "ref"],
    ["ld 7", "ref"],
    ["TB-BK-000123", "ref"],
    ["bk123", "ref"],
    ["+91 98765 43210", "phone"],
    ["098765-43210", "phone"],
    ["3210", "phone"],
    ["321", "number"],
    ["MH12AB1234", "vehicle"],
    ["mh 12 ab 1234", "vehicle"],
    ["22BH1234AA", "vehicle"],
    ["Ramesh", "text"],
    ["  ", "empty"],
  ])("%s -> %s", (input, kind) => {
    expect(classifySearchQuery(input)).toBe(kind);
  });

  it("only sends useful queries to the server", () => {
    expect(isSearchable("r")).toBe(false);
    expect(isSearchable("321")).toBe(false);
    expect(isSearchable("3210")).toBe(true);
    expect(isSearchable("MH12AB1234")).toBe(true);
    expect(isSearchable("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidVehicleNumber("DL1CAB1234")).toBe(true);
    expect(isValidVehicleNumber("HELLO")).toBe(false);
  });
});

describe("IST formatting", () => {
  it("formats in IST whatever the machine time zone", () => {
    // 18:30 UTC is midnight IST the next day.
    expect(formatShortIST("2026-12-01T18:30:00Z")).toMatch(/^02 Dec,? 12:00\s?am$/i);
  });

  it("formats relative times", () => {
    const now = new Date("2026-12-02T10:00:00Z");
    expect(formatAgo("2026-12-02T09:59:30Z", now)).toBe("just now");
    expect(formatAgo("2026-12-02T09:15:00Z", now)).toBe("45 min ago");
    expect(formatAgo("2026-11-30T10:00:00Z", now)).toBe("2 d ago");
  });

  it("formats fare ranges with lakh grouping", () => {
    expect(formatFareRange(12_345_600, 15_000_000)).toBe("₹1,23,456 – ₹1,50,000");
    expect(formatFareRange(null, 100)).toBeNull();
  });
});

describe("toOpsError", () => {
  it("maps database refusals to agent-readable errors", () => {
    expect(toOpsError({ code: "42501", message: "permission denied" }).kind).toBe("forbidden");
    const reason = toOpsError({
      code: "P0001",
      message: "A reason is required",
      hint: "reason_required",
    });
    expect(reason.kind).toBe("reason_required");
    expect(reason.message).toBe("A reason is required");
    expect(toOpsError(new TypeError("Failed to fetch")).isRetryable).toBe(true);
    expect(toOpsError({ code: "42501" }).isRetryable).toBe(false);
    expect(toOpsError(new OpsError("invalid", "x"))).toBeInstanceOf(OpsError);
  });
});

describe("hotkeys", () => {
  it("matches mod+k with Ctrl or Cmd", () => {
    expect(matchesKey(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }), "mod+k")).toBe(
      true,
    );
    expect(matchesKey(new KeyboardEvent("keydown", { key: "k", metaKey: true }), "mod+k")).toBe(
      true,
    );
    expect(matchesKey(new KeyboardEvent("keydown", { key: "k" }), "mod+k")).toBe(false);
    expect(matchesKey(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }), "k")).toBe(false);
  });

  it("completes two-key sequences within a second", () => {
    let t = 0;
    const track = createSequenceTracker(() => t);
    expect(track("g", ["g l", "g d"])).toBeNull();
    t = 500;
    expect(track("l", ["g l", "g d"])).toBe("g l");
    expect(track("g", ["g l"])).toBeNull();
    t = 2000;
    expect(track("l", ["g l"])).toBeNull();
  });
});

describe("toCsv", () => {
  it("escapes quotes and commas and neutralises formula injection", () => {
    const csv = toCsv(
      ["Name", "Note"],
      [
        ["Om, Steel", 'Said "yes"'],
        ["=HYPERLINK(1)", "+91 •••••• 0001"],
      ],
    );
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe(
      'Name,Note\r\n"Om, Steel","Said ""yes"""\r\n\'=HYPERLINK(1),\'+91 •••••• 0001\r\n',
    );
  });
});
