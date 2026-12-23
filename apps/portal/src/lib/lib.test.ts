import { FunctionsHttpError } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { parseEnv } from "@/env.schema";

import { PortalError } from "./api";
import { fareWithGst, istDate, pickupWhen, safeNext, statusText, timelineStatus } from "./format";
import { createSupabaseApi, type PortalSupabase } from "./supabase-api";

const BASE_ENV = {
  VITE_APP_ENV: "production",
  VITE_SUPABASE_URL: "https://x.supabase.co",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abc",
  VITE_TURNSTILE_SITE_KEY: "0x4AAA",
};

describe("env", () => {
  it("accepts a production setup", () => {
    expect(parseEnv(BASE_ENV).VITE_TERMS_VERSION).toBe("2026-12");
  });
  it("refuses the secret key, the fake backend and a missing bot check in production", () => {
    expect(() => parseEnv({ ...BASE_ENV, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_abc" })).toThrow(
      /SECRET key/,
    );
    expect(() => parseEnv({ ...BASE_ENV, VITE_PORTAL_FAKE: "true" })).toThrow(/VITE_PORTAL_FAKE/);
    expect(() =>
      parseEnv({ ...BASE_ENV, VITE_APP_ENV: "staging", VITE_PORTAL_FAKE: "true" }),
    ).toThrow();
    expect(() => parseEnv({ ...BASE_ENV, VITE_TURNSTILE_SITE_KEY: "" })).toThrow(/bot check/);
    expect(() => parseEnv({ ...BASE_ENV, VITE_SUPPORT_PHONE: "12345" })).toThrow(/\+91/);
  });
});

describe("format", () => {
  it("speaks the customer's language for every console state", () => {
    expect(statusText("requested").label).toBe("Waiting for your agent");
    expect(statusText("pod_verified").label).toBe("Delivered");
    expect(statusText("something_new").label).toBe("something_new");
    expect(timelineStatus("offered")).toBe("requested");
    expect(timelineStatus("accepted")).toBe("accepted");
    expect(timelineStatus("loaded")).toBe("driver_assigned");
    expect(timelineStatus("reached_drop")).toBe("in_transit");
    expect(timelineStatus("closed")).toBe("delivered");
  });
  it("adds GST in whole rupees", () => {
    expect(fareWithGst({ fare_paise: 1_850_000, gst_pct: 5 })).toBe(1_942_500);
    expect(fareWithGst({ fare_paise: null, gst_pct: 5 })).toBeNull();
  });
  it("names the pickup slot in IST", () => {
    expect(pickupWhen({ pickup_window_start: "2027-01-05T06:30:00.000Z" })).toMatch(/afternoon/);
    expect(pickupWhen({ pickup_window_start: null })).toBe("—");
  });
  it("counts days in India, not UTC", () => {
    // 20:00 UTC is already the next day in India.
    expect(istDate(0, new Date("2026-12-22T20:00:00Z"))).toBe("2026-12-23");
  });
  it("only follows same-site redirects", () => {
    expect(safeNext("/bookings/TB-BK-000001")).toBe("/bookings/TB-BK-000001");
    expect(safeNext("//evil.example")).toBe("/book");
    expect(safeNext("https://evil.example")).toBe("/book");
    expect(safeNext(null)).toBe("/book");
  });
});

describe("Supabase data layer", () => {
  function client(overrides: Record<string, unknown>) {
    return overrides as unknown as PortalSupabase;
  }

  it("turns database refusals into messages with their code", async () => {
    const api = createSupabaseApi(
      client({
        rpc: vi.fn().mockResolvedValue({
          data: null,
          error: { message: "Booking not found", hint: "not_found" },
        }),
      }),
    );
    await expect(api.booking("TB-BK-1")).rejects.toMatchObject({
      message: "Booking not found",
      code: "not_found",
    });
  });

  it("drops anything the schema does not know, so internal fields never reach a screen", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        phone_masked: "+9198*****01",
        profile: null,
        company: null,
        next: "sign_up",
        margin_paise: 999,
      },
      error: null,
    });
    const me = await createSupabaseApi(client({ rpc })).me();
    expect(me).not.toHaveProperty("margin_paise");
    expect(rpc).toHaveBeenCalledWith("portal_me", undefined);
  });

  it("asks the function for prices and bookings, and reads its errors", async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        data: null,
        error: new FunctionsHttpError(
          new Response(JSON.stringify({ error: "Too many", code: "too_many_open" }), {
            status: 429,
          }),
        ),
      })
      .mockResolvedValueOnce({ data: { ref: "TB-BK-000777" }, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error("network") });
    const api = createSupabaseApi(client({ functions: { invoke } }));
    const route = { from: "chennai", to: "coimbatore", truck: "truck-22ft" };
    const booking = {
      pickup_date: "2027-01-05",
      pickup_slot: "morning" as const,
      pickup_address: "12 Mill Road",
      drop_address: "4 Depot Street",
      material: "Cotton",
      weight_tonnes: 3,
      payment_option: "after_loading" as const,
    };
    await expect(api.createBooking(route, booking)).rejects.toMatchObject({
      message: "Too many",
      code: "too_many_open",
    });
    await expect(api.createBooking(route, booking)).resolves.toEqual({ ref: "TB-BK-000777" });
    expect(invoke).toHaveBeenLastCalledWith("portal-booking", {
      body: { action: "create", ...route, booking },
    });
    await expect(api.price(route)).rejects.toBeInstanceOf(PortalError);
  });

  it("signs up with both consents at the current terms version", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: {}, error: null });
    await createSupabaseApi(client({ rpc })).signUp({ fullName: "Asha", role: "shipper" });
    expect(rpc).toHaveBeenCalledWith("mobile_complete_sign_up", {
      p_full_name: "Asha",
      p_role: "shipper",
      p_language: "en",
      p_consents: [
        { kind: "terms", granted: true, version: "2026-12" },
        { kind: "privacy", granted: true, version: "2026-12" },
      ],
    });
    // Already signed up (another tab, or the mobile app) is fine.
    rpc.mockResolvedValueOnce({ data: null, error: { message: "already_signed_up" } });
    await expect(
      createSupabaseApi(client({ rpc })).signUp({ fullName: "Asha", role: "shipper" }),
    ).resolves.toBeUndefined();
  });

  it("explains OTP failures in plain words", async () => {
    const auth = {
      signInWithOtp: vi.fn().mockResolvedValue({
        error: { message: "rate", code: "over_sms_send_rate_limit" },
      }),
      verifyOtp: vi.fn().mockResolvedValue({ error: { message: "x", code: "otp_expired" } }),
    };
    const api = createSupabaseApi(client({ auth }));
    await expect(api.sendOtp("+919800000001", "tok")).rejects.toThrow(/Too many codes/);
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      phone: "+919800000001",
      options: { channel: "sms", captchaToken: "tok" },
    });
    await expect(api.verifyOtp("+919800000001", "123456")).rejects.toThrow(/expired or is wrong/);
  });
});
