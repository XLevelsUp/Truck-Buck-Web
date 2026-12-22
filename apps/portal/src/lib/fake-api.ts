/**
 * In-memory portal backend for tests and `VITE_PORTAL_FAKE=true` development.
 * It follows the database's rules closely enough to exercise every screen:
 * one code (123456), sign-up then company, sample prices, free cancellation
 * only while a request waits, one answer to the truck check.
 */
import {
  type Booking,
  type BookingInput,
  type Catalogue,
  type Me,
  type PortalApi,
  PortalError,
  type Price,
  type Route,
} from "./api";

export const FAKE_OTP = "123456";

const CATALOGUE: Catalogue = {
  cities: [
    { slug: "chennai", name: "Chennai", state: "Tamil Nadu" },
    { slug: "coimbatore", name: "Coimbatore", state: "Tamil Nadu" },
    { slug: "bengaluru", name: "Bengaluru", state: "Karnataka" },
  ],
  trucks: [
    { slug: "lcv-14ft", name: "14 ft truck", payload_tonnes: 4, length_ft: 14, body_type: "open" },
    { slug: "mcv-20ft", name: "20 ft truck", payload_tonnes: 7, length_ft: 20, body_type: "open" },
  ],
};

const SLOT_HOURS = { morning: 8, afternoon: 12, evening: 16 } as const;

export interface FakeState {
  signedIn: boolean;
  phone: string | null;
  profile: Me["profile"];
  company: Me["company"];
  bookings: Booking[];
  otpSent: { phone: string; captchaToken?: string }[];
  created: { route: Route; booking: BookingInput }[];
  /** Set to make the next call to that method fail with this error. */
  failNext: Partial<Record<keyof PortalApi, PortalError>>;
}

export function createFakeApi(initial: Partial<FakeState> = {}) {
  const state: FakeState = {
    signedIn: false,
    phone: null,
    profile: null,
    company: null,
    bookings: [],
    otpSent: [],
    created: [],
    failNext: {},
    ...initial,
  };
  const signOutListeners = new Set<() => void>();
  let seq = 100;

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  function guard(method: keyof PortalApi) {
    const error = state.failNext[method];
    if (error) {
      delete state.failNext[method];
      throw error;
    }
  }
  function me(): Me {
    if (!state.signedIn) throw new PortalError("Sign in first", "not_signed_in");
    return {
      phone_masked: state.phone ? `${state.phone.slice(0, 5)}*****${state.phone.slice(-2)}` : null,
      profile: state.profile,
      company: state.company,
      next: !state.profile
        ? "sign_up"
        : state.profile.status !== "active"
          ? "blocked"
          : state.company
            ? "ready"
            : state.profile.roles.includes("shipper")
              ? "company"
              : "truck_owner",
    };
  }
  function member() {
    if (me().next !== "ready") throw new PortalError("Finish signing up first", "not_registered");
  }
  function own(ref: string): Booking {
    member();
    const booking = state.bookings.find((b) => b.ref === ref.toUpperCase());
    if (!booking) throw new PortalError("Booking not found", "not_found");
    return booking;
  }
  function price(route: Route): Price {
    const city = (slug: string) => {
      const found = CATALOGUE.cities.find((c) => c.slug === slug);
      if (!found) throw new PortalError("Choose the cities and the truck", "invalid_route");
      return found;
    };
    const from = city(route.from);
    const to = city(route.to);
    const truck = CATALOGUE.trucks.find((t) => t.slug === route.truck);
    if (!truck || from.slug === to.slug) {
      throw new PortalError("Choose two different cities and a truck", "invalid_route");
    }
    const preTax = truck.slug === "lcv-14ft" ? 1_850_000 : 2_600_000;
    return {
      truck: { slug: truck.slug, name: truck.name },
      from: { slug: from.slug, name: from.name },
      to: { slug: to.slug, name: to.name },
      distance_km: 500,
      basis: "estimate",
      is_sample: true,
      rate_paise: Math.round(preTax * 1.05),
      low_paise: Math.round(preTax * 0.95),
      high_paise: Math.round(preTax * 1.2),
      pre_tax_paise: preTax,
      gst_pct: 5,
      trip_count: 0,
      transit_hours: { min: 10, max: 13 },
      includes: ["Driver", "Fuel", "Tolls"],
      excludes: ["Loading labour", "Waiting beyond 2 hours"],
    };
  }

  const api: PortalApi = {
    async isSignedIn() {
      await tick();
      return state.signedIn;
    },
    onSignOut(listener) {
      signOutListeners.add(listener);
      return () => signOutListeners.delete(listener);
    },
    async sendOtp(phone, captchaToken) {
      await tick();
      guard("sendOtp");
      state.otpSent.push({ phone, ...(captchaToken ? { captchaToken } : {}) });
    },
    async verifyOtp(phone, code) {
      await tick();
      guard("verifyOtp");
      if (code !== FAKE_OTP) {
        throw new PortalError(
          "That code has expired or is wrong. Ask for a new one.",
          "otp_expired",
        );
      }
      state.signedIn = true;
      state.phone = phone;
    },
    signOut() {
      state.signedIn = false;
      signOutListeners.forEach((listener) => listener());
      return Promise.resolve();
    },
    async me() {
      await tick();
      guard("me");
      return me();
    },
    async signUp({ fullName, role }) {
      await tick();
      guard("signUp");
      if (fullName.trim().length < 2) throw new PortalError("Enter your full name", "invalid_name");
      state.profile ??= { full_name: fullName.trim(), roles: [role], status: "active" };
    },
    async registerCompany({ company, city, gstin }) {
      await tick();
      guard("registerCompany");
      if (me().next === "ready") return me();
      if (me().next !== "company") throw new PortalError('Choose "I book trucks" first');
      if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
        throw new PortalError("That GSTIN is not valid", "invalid_gstin");
      }
      state.company = {
        name: company.trim(),
        gstin: gstin || null,
        city: city.trim(),
        ref: "TB-SH-000900",
        role: "owner",
      };
      return me();
    },
    async catalogue() {
      await tick();
      return CATALOGUE;
    },
    async price(route) {
      await tick();
      guard("price");
      member();
      return price(route);
    },
    async createBooking(route, booking) {
      await tick();
      guard("createBooking");
      member();
      const quote = price(route);
      state.created.push({ route, booking });
      const start = new Date(
        `${booking.pickup_date}T${String(SLOT_HOURS[booking.pickup_slot]).padStart(2, "0")}:00:00+05:30`,
      );
      const ref = `TB-BK-${String(++seq).padStart(6, "0")}`;
      state.bookings.unshift({
        ref,
        status: "requested",
        status_changed_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        online: true,
        truck_type: { slug: quote.truck.slug, name: quote.truck.name },
        from: { slug: quote.from.slug, name: quote.from.name },
        to: { slug: quote.to.slug, name: quote.to.name },
        pickup_address: booking.pickup_address,
        drop_address: booking.drop_address,
        pickup_contact_name: booking.contact_name ?? state.profile?.full_name ?? null,
        pickup_contact_phone: booking.contact_phone ?? state.phone,
        drop_contact_name: booking.drop_contact_name ?? null,
        drop_contact_phone: booking.drop_contact_phone ?? null,
        pickup_window_start: start.toISOString(),
        pickup_window_end: new Date(start.getTime() + 4 * 3_600_000).toISOString(),
        material: booking.material,
        weight_tonnes: booking.weight_tonnes,
        instructions: booking.instructions ?? null,
        payment_option: booking.payment_option,
        fare_paise: quote.pre_tax_paise,
        gst_pct: quote.gst_pct,
        price_basis: quote.basis,
        price_is_sample: quote.is_sample,
        cancellation_charge_paise: null,
        agent: { name: "Priya" },
        truck: null,
        truck_check: null,
        can_cancel: true,
      });
      return { ref };
    },
    async bookings() {
      await tick();
      guard("bookings");
      member();
      return [...state.bookings];
    },
    async booking(ref) {
      await tick();
      guard("booking");
      return { ...own(ref) };
    },
    async cancelBooking(ref, reason) {
      await tick();
      const booking = own(ref);
      if (booking.status !== "requested") {
        throw new PortalError(
          "Your agent has confirmed this booking. Call them to cancel.",
          "cannot_cancel",
        );
      }
      if (reason.trim().length < 3) {
        throw new PortalError("Tell us why you are cancelling", "reason_required");
      }
      Object.assign(booking, {
        status: "cancelled",
        can_cancel: false,
        cancellation_charge_paise: 0,
      });
      return { ...booking };
    },
    async answerTruckCheck(ref, ok, note) {
      await tick();
      const booking = own(ref);
      if (!booking.truck_check?.open) {
        throw new PortalError("There is no truck waiting for your answer", "no_truck_check");
      }
      if (!ok && (note ?? "").trim().length < 5) {
        throw new PortalError("Tell us what is wrong with the truck", "reason_required");
      }
      booking.truck_check = {
        ...booking.truck_check,
        answer: ok ? "confirmed" : "change_requested",
        answered_at: new Date().toISOString(),
        open: false,
      };
      return { ...booking };
    },
  };

  /** Test helper: the agent confirms, then a truck is assigned (opens the 30-minute check). */
  function assignTruck(ref: string, minutesLeft = 30) {
    const booking = state.bookings.find((b) => b.ref === ref);
    if (!booking) throw new Error(`No booking ${ref}`);
    Object.assign(booking, {
      status: "assigned",
      can_cancel: false,
      truck: { vehicle_number: "TN 38 AB 1234", driver: "Murugan" },
      truck_check: {
        due_at: new Date(Date.now() + minutesLeft * 60_000).toISOString(),
        answer: null,
        answered_at: null,
        open: minutesLeft > 0,
      },
    });
  }

  return { api, state, assignTruck };
}
