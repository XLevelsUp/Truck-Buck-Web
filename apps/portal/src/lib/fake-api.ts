/**
 * In-memory portal backend for tests and `VITE_PORTAL_FAKE=true` development.
 * It follows the database's rules closely enough to exercise every screen:
 * one code (123456), sign-up then company, sample prices, free cancellation
 * until a truck is assigned (then the sample slab charge, which must be
 * passed back), one answer to the truck check, trip papers and help; the
 * company's money (invoices, test payments, wallet, refunds) and its team.
 * The truck owner side lives in fake-owner-api.ts.
 */
import {
  type Account,
  type Booking,
  type BookingInput,
  type BookingMoney,
  canBook,
  type Catalogue,
  type HelpTicket,
  type Invite,
  type Invoice,
  type Me,
  type Payment,
  type PaymentOrder,
  type PaymentPurpose,
  type PortalApi,
  PortalError,
  type Price,
  type Refund,
  type Route,
  seesMoney,
  type Team,
  type TeamRole,
  type Trip,
  type TripDocument,
  type VirtualAccount,
} from "./api";
import { createFakeOwnerApi, emptyOwnerState, type FakeOwnerState } from "./fake-owner-api";
import { fareWithGst } from "./format";

export const FAKE_OTP = "123456";

const CATALOGUE: Catalogue = {
  cities: [
    { slug: "chennai", name: "Chennai", state: "Tamil Nadu" },
    { slug: "coimbatore", name: "Coimbatore", state: "Tamil Nadu" },
    { slug: "bengaluru", name: "Bengaluru", state: "Karnataka", aliases: ["Bangalore"] },
    { slug: "delhi", name: "Delhi", state: "Delhi", aliases: ["New Delhi"] },
  ],
  trucks: [
    {
      slug: "truck-22ft",
      name: "Truck 22 ft",
      payload_tonnes: 9,
      length_ft: 22,
      body_type: "closed",
    },
    {
      slug: "mcv-20ft",
      name: "Truck 20 ft",
      payload_tonnes: 7,
      length_ft: 20,
      body_type: "closed",
    },
  ],
};

export const FAKE_CANCEL_REASONS = [
  "The load is not ready",
  "Our plan changed",
  "We found another truck",
  "Other",
];
const FREE_STATES = ["requested", "confirmed", "offered", "accepted"];

const SLOT_HOURS = { morning: 8, afternoon: 12, evening: 16 } as const;

export interface FakeState {
  signedIn: boolean;
  phone: string | null;
  profile: Me["profile"];
  company: Me["company"];
  bookings: Booking[];
  otpSent: { phone: string; captchaToken?: string }[];
  created: { route: Route; booking: BookingInput }[];
  /** Trip, papers and help per booking ref; made when a truck is assigned. */
  trips: Record<string, Trip>;
  /** Papers the customer opened, in order. */
  opened: { ref: string; document: TripDocument }[];
  /** The company's money. Online payment is in test mode unless switched off. */
  money: {
    invoices: Invoice[];
    payments: Payment[];
    refunds: Refund[];
    wallet: number;
    /** Advance paid per booking ref, held until its invoice. */
    advances: Record<string, number>;
    virtualAccount: VirtualAccount | null;
    online: Account["online"];
    orders: Record<string, { order: PaymentOrder; input: PaymentPurpose }>;
  };
  team: Team;
  /** Invitations waiting for the signed-in number. */
  invites: Invite[];
  openedInvoices: string[];
  /** Problems reported about the portal itself. */
  problems: { message: string; page: string | null }[];
  /** Browsers that get this person's alerts. */
  devices: string[];
  /** Set to make the next call to that method fail with this error. */
  failNext: Partial<Record<keyof PortalApi, PortalError>>;
  /** Truck owner: profile, fleet, load board, trips and payments. */
  ownerWorld: FakeOwnerState;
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
    trips: {},
    opened: [],
    money: {
      invoices: [],
      payments: [],
      refunds: [],
      wallet: 0,
      advances: {},
      virtualAccount: null,
      online: { enabled: true, test_mode: true },
      orders: {},
    },
    team: { members: [], invites: [], max_members: 20 },
    invites: [],
    openedInvoices: [],
    problems: [],
    devices: [],
    failNext: {},
    ownerWorld: emptyOwnerState(),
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
      owner: state.ownerWorld.owner
        ? {
            name: state.ownerWorld.owner.name,
            ref: state.ownerWorld.owner.ref,
            status: state.ownerWorld.owner.status,
            city: state.ownerWorld.owner.city,
          }
        : null,
      owner_grant: state.ownerWorld.owner ? null : state.ownerWorld.grant,
      has_invite: state.invites.length > 0,
      next: !state.profile
        ? "sign_up"
        : state.profile.status !== "active"
          ? "blocked"
          : state.company
            ? "ready"
            : state.ownerWorld.owner
              ? "owner"
              : state.invites.length > 0
                ? "invite"
                : state.profile.roles.includes("shipper")
                  ? "company"
                  : "owner_signup",
    };
  }
  function member() {
    if (!me().company) throw new PortalError("Finish signing up first", "not_registered");
  }
  function role(roles: (r: string | undefined) => boolean) {
    member();
    if (!roles(state.company?.role)) {
      throw new PortalError("Your role in this company cannot do this. Ask the owner.", "role");
    }
  }
  function owner() {
    role((r) => r === "owner");
  }
  let receipt = 0;
  /** Records money received and sets it against invoices, oldest due first; the rest goes to the wallet. */
  function receive(
    amount: number,
    mode: string,
    source: string,
    invoiceIds: string[] | null,
    bookingRef: string | null,
  ) {
    const payment: Payment = {
      ref: `TB-RC-${String(++receipt).padStart(6, "0")}`,
      received_on: new Date().toISOString().slice(0, 10),
      mode,
      source,
      amount_paise: amount,
      applied_paise: 0,
      refunded_paise: 0,
      unapplied_paise: amount,
      status: "received",
      booking_ref: bookingRef,
      applied_to: [],
    };
    state.money.payments.unshift(payment);
    if (bookingRef) {
      state.money.advances[bookingRef] = (state.money.advances[bookingRef] ?? 0) + amount;
      return payment;
    }
    payment.unapplied_paise = apply(amount, invoiceIds, payment);
    state.money.wallet += payment.unapplied_paise;
    return payment;
  }
  /** Sets up to `amount` against the invoices; returns what is left. */
  function apply(amount: number, invoiceIds: string[] | null, payment?: Payment) {
    let left = amount;
    const open = state.money.invoices
      .filter(
        (i) =>
          i.kind === "invoice" &&
          i.outstanding_paise > 0 &&
          (!invoiceIds || invoiceIds.includes(i.id)),
      )
      .sort((a, b) => (a.due_on ?? "").localeCompare(b.due_on ?? ""));
    for (const invoice of open) {
      if (left <= 0) break;
      const take = Math.min(left, invoice.outstanding_paise);
      invoice.outstanding_paise -= take;
      invoice.status = invoice.outstanding_paise === 0 ? "paid" : "part_paid";
      left -= take;
      if (payment) {
        payment.applied_paise += take;
        payment.applied_to.push({ number: invoice.number, amount_paise: take });
      }
    }
    return left;
  }
  function bookingMoney(booking: Booking): BookingMoney {
    const total = fareWithGst(booking) ?? 0;
    const afterLoading = (booking.payment_option ?? "after_loading") === "after_loading";
    const invoices = state.money.invoices.filter(
      (i) => i.kind === "invoice" && i.booking_ref === booking.ref,
    );
    const billed = invoices.reduce((sum, i) => sum + i.total_paise, 0);
    const paid = state.money.advances[booking.ref] ?? 0;
    const payable =
      afterLoading &&
      billed === 0 &&
      !["requested", "cancelled", "exception"].includes(booking.status);
    return {
      fare_with_gst_paise: total,
      gst_pct: booking.gst_pct ?? 0,
      payment_option: booking.payment_option ?? "after_loading",
      advance_pct: afterLoading ? 90 : 0,
      advance_due_paise: payable ? Math.max(0, Math.round(total * 0.9) - paid) : 0,
      advance_payable: payable,
      advance_paid_paise: paid,
      advance_held_paise: billed === 0 ? paid : 0,
      billed_paise: billed,
      balance_due_paise: invoices.reduce((sum, i) => sum + i.outstanding_paise, 0),
      invoices: invoices.map((i) => ({
        id: i.id,
        number: i.number,
        date: i.date,
        total_paise: i.total_paise,
        outstanding_paise: i.outstanding_paise,
        due_on: i.due_on,
      })),
      terms_are_sample: true,
    };
  }
  function own(ref: string): Booking {
    member();
    const booking = state.bookings.find((b) => b.ref === ref.toUpperCase());
    if (!booking) throw new PortalError("Booking not found", "not_found");
    return booking;
  }
  function tripOf(booking: Booking): Trip {
    const saved = state.trips[booking.ref];
    const free = FREE_STATES.includes(booking.status);
    const base: Trip = saved ?? {
      ref: booking.ref,
      status: booking.status,
      trip: null,
      lr: null,
      pod: null,
      eway_bill: {
        number: null,
        valid_until: null,
        has_file: false,
        sample: false,
        can_edit: true,
      },
      cancel: {
        allowed: free,
        charge_paise: free ? 0 : null,
        label: free ? "Before a truck owner accepts" : null,
        sample: true,
        reasons: FAKE_CANCEL_REASONS,
      },
      help: [],
    };
    state.trips[booking.ref] = base;
    if (booking.status === "cancelled") {
      base.trip = null;
      base.cancel = { ...base.cancel, allowed: false };
      base.eway_bill = { ...base.eway_bill, can_edit: false };
    }
    base.status = booking.status;
    return base;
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
    const preTax = truck.slug === "truck-22ft" ? 1_850_000 : 2_600_000;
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

  const { verifyOwner, advanceOwnerTrip, payOwner, ...ownerApi } = createFakeOwnerApi(
    state.ownerWorld,
    me,
    tick,
  );

  const api: PortalApi = {
    ...ownerApi,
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
    async addRole(role) {
      await tick();
      guard("addRole");
      if (state.profile && !state.profile.roles.includes(role)) state.profile.roles.push(role);
    },
    async registerCompany({ company, city, gstin }) {
      await tick();
      guard("registerCompany");
      if (state.company) return me();
      if (!state.profile?.roles.includes("shipper"))
        throw new PortalError('Choose "I book trucks" first');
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
      // Whoever registers the company is its first owner, as in the database.
      state.team.members.push({
        id: "member-owner",
        name: state.profile?.full_name ?? "Owner",
        phone_masked: state.phone
          ? `${state.phone.slice(0, 5)}*****${state.phone.slice(-2)}`
          : null,
        role: "owner",
        is_me: true,
        since: new Date().toISOString(),
      });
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
      role(canBook);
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
    async cancelBooking(ref, reason, expectedChargePaise) {
      await tick();
      guard("cancelBooking");
      role(canBook);
      const booking = own(ref);
      const quote = tripOf(booking).cancel;
      if (!quote.allowed) {
        throw new PortalError("The truck is loaded. Call us to cancel.", "cannot_cancel");
      }
      if (reason.trim().length < 3) {
        throw new PortalError("Tell us why you are cancelling", "reason_required");
      }
      const charge = quote.charge_paise ?? 0;
      if (charge > 0 && expectedChargePaise !== charge) {
        throw new PortalError(`The cancellation charge is now ${charge}`, "charge_changed");
      }
      Object.assign(booking, {
        status: "cancelled",
        can_cancel: false,
        cancellation_charge_paise: charge,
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
    async trip(ref) {
      await tick();
      guard("trip");
      return structuredClone(tripOf(own(ref)));
    },
    async shareLink(ref) {
      await tick();
      guard("shareLink");
      if (!tripOf(own(ref)).trip) {
        throw new PortalError("Tracking starts once a truck is assigned", "no_trip");
      }
      return {
        url: `https://truckbuck.in/track/fake-${ref.toLowerCase()}-token`,
        expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      };
    },
    async saveDevice({ endpoint }) {
      await tick();
      guard("saveDevice");
      state.devices = [...new Set([...state.devices, endpoint])];
    },
    async removeDevice(endpoint) {
      await tick();
      state.devices = state.devices.filter((d) => d !== endpoint);
    },
    async hasDevice(endpoint) {
      await tick();
      return state.devices.includes(endpoint);
    },
    async reportProblem(message, page) {
      await tick();
      guard("reportProblem");
      if (message.trim().length < 5) {
        throw new PortalError("Tell us what went wrong in a few words", "message_required");
      }
      state.problems.push({ message: message.trim(), page });
    },
    async openHelp(ref, topic, message) {
      await tick();
      guard("openHelp");
      const trip = tripOf(own(ref));
      if (message.trim().length < 5) {
        throw new PortalError("Tell us what you need in a few words", "message_required");
      }
      if (trip.help.filter((h) => h.status !== "closed").length >= 3) {
        throw new PortalError(
          "You have 3 open requests on this booking. We will answer them first.",
          "too_many_open",
        );
      }
      const now = Date.now();
      const ticket: HelpTicket = {
        ref: `TB-TK-${String(++seq).padStart(6, "0")}`,
        topic,
        status: "open",
        created_at: new Date(now).toISOString(),
        reply_due_at: new Date(now + 30 * 60_000).toISOString(),
        due_at: new Date(now + 4 * 3_600_000).toISOString(),
        replied: false,
      };
      trip.help.unshift(ticket);
      return { ...ticket };
    },
    async saveEwayBill(ref, { number, validUntil, file }) {
      await tick();
      guard("saveEwayBill");
      const trip = tripOf(own(ref));
      if (!trip.eway_bill.can_edit) {
        throw new PortalError("The e-way bill can no longer be changed here", "invalid_state");
      }
      const digits = number.replace(/\s/g, "");
      if (!/^\d{12}$/.test(digits)) {
        throw new PortalError("Enter the 12-digit e-way bill number", "eway_number");
      }
      if (file && !/^(application\/pdf|image\/(jpeg|png|webp))$/.test(file.type)) {
        throw new PortalError("Upload a PDF or a photo", "file_type");
      }
      trip.eway_bill = {
        number: digits,
        valid_until: validUntil || null,
        has_file: trip.eway_bill.has_file || Boolean(file),
        sample: false,
        can_edit: true,
      };
      return structuredClone(trip);
    },
    async documentUrl(ref, document) {
      await tick();
      guard("documentUrl");
      own(ref);
      state.opened.push({ ref, document });
      return `https://files.example.test/${document.kind}`;
    },
    async account() {
      await tick();
      guard("account");
      role(seesMoney);
      const m = state.money;
      const today = new Date().toISOString().slice(0, 10);
      const open = m.invoices.filter((i) => i.kind === "invoice");
      return structuredClone({
        wallet_paise: m.wallet,
        held_for_bookings_paise: Object.entries(m.advances)
          .filter(([ref]) => !m.invoices.some((i) => i.booking_ref === ref))
          .reduce((sum, [, v]) => sum + v, 0),
        refunds_held_paise: m.refunds
          .filter((r) => r.status === "requested" || r.status === "approved")
          .reduce((sum, r) => sum + r.amount_paise, 0),
        outstanding_paise: open.reduce((sum, i) => sum + i.outstanding_paise, 0),
        overdue_paise: open
          .filter((i) => i.outstanding_paise > 0 && (i.due_on ?? today) < today)
          .reduce((sum, i) => sum + i.outstanding_paise, 0),
        invoices: m.invoices,
        payments: m.payments,
        refunds: m.refunds,
        virtual_account: m.virtualAccount,
        online: m.online,
        bank_transfer_possible: m.online.test_mode || m.virtualAccount !== null,
        refund_days: 7,
        terms_are_sample: true,
        role: state.company?.role ?? "owner",
      });
    },
    async bookingMoney(ref) {
      await tick();
      guard("bookingMoney");
      role(seesMoney);
      return bookingMoney(own(ref));
    },
    async virtualAccount() {
      await tick();
      role(seesMoney);
      if (!state.money.virtualAccount && state.money.online.test_mode) {
        state.money.virtualAccount = {
          account_number: "TBSAMPLE00000001",
          ifsc: "SMPL0000001",
          beneficiary: "Truck Buck (sample)",
          is_sample: true,
        };
      }
      return state.money.virtualAccount;
    },
    async createPaymentOrder(input) {
      await tick();
      guard("createPaymentOrder");
      role(seesMoney);
      if (!state.money.online.enabled) {
        throw new PortalError(
          "Online payment is not switched on yet. Pay by bank transfer to your account number on the Payments page.",
          "payments_off",
        );
      }
      let amount = 0;
      if (input.purpose === "invoices") {
        amount = state.money.invoices
          .filter((i) => input.invoiceIds.includes(i.id))
          .reduce((sum, i) => sum + i.outstanding_paise, 0);
      } else {
        const money = bookingMoney(own(input.bookingRef));
        amount = input.purpose === "advance" ? money.advance_due_paise : money.balance_due_paise;
      }
      if (amount <= 0) throw new PortalError("Nothing is due", "nothing_due");
      const order: PaymentOrder = {
        ref: `TB-OP-${String(++seq).padStart(6, "0")}`,
        amount_paise: amount,
        purpose: input.purpose,
        test_mode: state.money.online.test_mode,
        status: "created",
        failure_reason: null,
        receipt: null,
      };
      state.money.orders[order.ref] = { order, input };
      return { ...order };
    },
    async paymentOrder(ref) {
      await tick();
      role(seesMoney);
      const found = state.money.orders[ref];
      if (!found) throw new PortalError("Payment not found", "not_found");
      return { ...found.order };
    },
    async finishTestPayment(ref, outcome) {
      await tick();
      guard("finishTestPayment");
      const found = state.money.orders[ref];
      if (!found || found.order.status !== "created") {
        throw new PortalError("This payment is already finished", "invalid_state");
      }
      if (outcome === "failure") {
        found.order.status = "failed";
        found.order.failure_reason = "Test payment declined";
        return;
      }
      const { input, order } = found;
      const payment = receive(
        order.amount_paise,
        "online",
        "portal",
        input.purpose === "invoices"
          ? input.invoiceIds
          : input.purpose === "balance"
            ? state.money.invoices
                .filter((i) => i.booking_ref === input.bookingRef)
                .map((i) => i.id)
            : null,
        input.purpose === "advance" ? input.bookingRef : null,
      );
      order.status = "paid";
      order.receipt = payment.ref;
    },
    async testBankTransfer(amountPaise) {
      await tick();
      role(seesMoney);
      receive(amountPaise, "imps", "bank", null, null);
    },
    async payFromWallet(invoiceIds) {
      await tick();
      guard("payFromWallet");
      role(seesMoney);
      const left = apply(state.money.wallet, invoiceIds?.length ? invoiceIds : null);
      const applied = state.money.wallet - left;
      if (applied === 0) {
        throw new PortalError("There is no wallet money to use, or nothing is due", "nothing_due");
      }
      state.money.wallet = left;
      return { applied_paise: applied };
    },
    async requestRefund({ amountPaise, holder, accountNumber, ifsc }) {
      await tick();
      guard("requestRefund");
      role(seesMoney);
      const number = accountNumber.replace(/\s/g, "");
      if (!/^\d{9,18}$/.test(number)) {
        throw new PortalError("Enter the bank account number (9 to 18 digits)", "bad_account");
      }
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc.trim().toUpperCase())) {
        throw new PortalError("Enter the 11-character IFSC", "bad_ifsc");
      }
      if (holder.trim().length < 2)
        throw new PortalError("Enter the account holder's name", "bad_holder");
      if (amountPaise <= 0 || amountPaise > state.money.wallet) {
        throw new PortalError(`You can ask for up to ${state.money.wallet}`, "bad_amount");
      }
      state.money.wallet -= amountPaise;
      const due = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      const refund: Refund = {
        ref: `TB-RF-${String(++seq).padStart(6, "0")}`,
        amount_paise: amountPaise,
        status: "requested",
        account_masked: `XXXX${number.slice(-4)}`,
        ifsc: ifsc.trim().toUpperCase(),
        requested_at: new Date().toISOString(),
        due_by: due,
        paid_on: null,
        utr: null,
        reason: null,
      };
      state.money.refunds.unshift(refund);
      return { ref: refund.ref, due_by: due };
    },
    async cancelRefund(ref) {
      await tick();
      role(seesMoney);
      const refund = state.money.refunds.find((r) => r.ref === ref);
      if (!refund) throw new PortalError("Refund not found", "not_found");
      if (refund.status !== "requested") {
        throw new PortalError(
          "This refund is already approved. Call us to stop it.",
          "invalid_state",
        );
      }
      refund.status = "cancelled";
      state.money.wallet += refund.amount_paise;
    },
    async invoiceUrl(invoiceId) {
      await tick();
      guard("invoiceUrl");
      role(seesMoney);
      if (!state.money.invoices.some((i) => i.id === invoiceId)) {
        throw new PortalError("Invoice not found or your role cannot open it");
      }
      state.openedInvoices.push(invoiceId);
      return `https://files.example.test/invoice-${invoiceId}`;
    },
    async team() {
      await tick();
      guard("team");
      owner();
      return structuredClone(state.team);
    },
    async inviteMember(phone, newRole) {
      await tick();
      guard("inviteMember");
      owner();
      const digits = phone.replace(/\D/g, "").replace(/^(91|0)(?=[6-9]\d{9}$)/, "");
      if (!/^[6-9]\d{9}$/.test(digits)) {
        throw new PortalError("Enter a 10-digit Indian mobile number", "bad_phone");
      }
      state.team.invites = state.team.invites.filter(
        (i) => i.phone_masked !== `+91${digits.slice(0, 2)}******${digits.slice(-2)}`,
      );
      state.team.invites.push({
        id: `invite-${++seq}`,
        phone_masked: `+91${digits.slice(0, 2)}******${digits.slice(-2)}`,
        role: newRole,
        expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(),
      });
    },
    async revokeInvite(id) {
      await tick();
      owner();
      state.team.invites = state.team.invites.filter((i) => i.id !== id);
    },
    async setMemberRole(id, newRole: TeamRole | null) {
      await tick();
      guard("setMemberRole");
      owner();
      const target = state.team.members.find((m) => m.id === id);
      if (!target) throw new PortalError("Team member not found", "not_found");
      const owners = state.team.members.filter((m) => m.role === "owner").length;
      if (target.role === "owner" && newRole !== "owner" && owners <= 1) {
        throw new PortalError(
          "The company needs at least one owner. Make someone else owner first.",
          "last_owner",
        );
      }
      if (newRole === null) state.team.members = state.team.members.filter((m) => m.id !== id);
      else target.role = newRole;
    },
    async myInvites() {
      await tick();
      return structuredClone(state.invites);
    },
    async answerInvite(id, accept) {
      await tick();
      guard("answerInvite");
      const invite = state.invites.find((i) => i.id === id);
      if (!invite) throw new PortalError("This invitation is no longer open", "not_found");
      state.invites = state.invites.filter((i) => i.id !== id);
      if (accept) {
        state.company = {
          name: invite.company,
          gstin: null,
          city: invite.city,
          ref: "TB-SH-000901",
          role: invite.role,
        };
      }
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
    const trip = tripOf(booking);
    trip.trip = {
      assigned_at: new Date(Date.now() - 3_600_000).toISOString(),
      reached_pickup_at: null,
      loaded_at: null,
      reached_drop_at: null,
      unloaded_at: null,
      last_location_text: "Near Salem bypass",
      last_update_at: new Date(Date.now() - 10 * 60_000).toISOString(),
      eta: new Date(Date.now() + 6 * 3_600_000).toISOString(),
      delayed: false,
      vehicle_number: "TN 38 AB 1234",
      driver: "Murugan",
      crossings: [
        { plaza: "Sample toll plaza 2", at: new Date(Date.now() - 10 * 60_000).toISOString() },
        { plaza: "Sample toll plaza 1", at: new Date(Date.now() - 130 * 60_000).toISOString() },
      ],
      halting: { minutes: 0, days: 0, charge_paise: 0, sample: true },
    };
    trip.cancel = {
      ...trip.cancel,
      allowed: true,
      charge_paise: 185_000,
      label: "The truck has travelled about 40 km, both ways",
    };
  }

  /** Test helper: the truck is loaded, the LR issued and later the POD collected. */
  function advanceTrip(ref: string, to: "loaded" | "delivered") {
    const booking = state.bookings.find((b) => b.ref === ref);
    const trip = state.trips[ref];
    if (!booking || !trip?.trip) throw new Error(`No trip for ${ref}`);
    const at = new Date().toISOString();
    booking.status = to === "loaded" ? "loaded" : "pod_collected";
    booking.truck_check = null;
    trip.trip = {
      ...trip.trip,
      reached_pickup_at: trip.trip.reached_pickup_at ?? at,
      loaded_at: trip.trip.loaded_at ?? at,
      ...(to === "delivered" ? { reached_drop_at: at, unloaded_at: at, eta: null } : {}),
    };
    trip.lr ??= { number: "TB-LR-000007", issued_at: at, signed: false };
    trip.cancel = { ...trip.cancel, allowed: false, charge_paise: null, label: null };
    if (to === "delivered") {
      trip.pod = {
        status: "collected",
        received_by: "Store keeper",
        received_at: at,
        files: [
          { id: "0b7c6a8e-1d2f-4c3b-9a8e-7f6d5c4b3a21", name: "pod-photo.jpg", mime: "image/jpeg" },
        ],
      };
    }
  }

  /** Test helper: finance issues an invoice for a booking (Rs total, due in `dueInDays`). */
  function issueInvoice(bookingRef: string, totalPaise: number, dueInDays = 7): Invoice {
    const invoice: Invoice = {
      id: `inv-${++seq}`,
      kind: "invoice",
      number: `TB/26-27/${String(seq).padStart(5, "0")}`,
      date: new Date().toISOString().slice(0, 10),
      booking_ref: bookingRef,
      total_paise: totalPaise,
      outstanding_paise: totalPaise,
      due_on: new Date(Date.now() + dueInDays * 86_400_000).toISOString().slice(0, 10),
      status: dueInDays < 0 ? "overdue" : "open",
      original_number: null,
    };
    state.money.invoices.unshift(invoice);
    // An advance held for the booking is set against its invoice.
    const advance = state.money.advances[bookingRef] ?? 0;
    if (advance > 0) {
      const used = Math.min(advance, totalPaise);
      invoice.outstanding_paise -= used;
      invoice.status = invoice.outstanding_paise === 0 ? "paid" : "part_paid";
      state.money.wallet += advance - used;
    }
    return invoice;
  }

  return {
    api,
    state,
    assignTruck,
    advanceTrip,
    issueInvoice,
    verifyOwner,
    advanceOwnerTrip,
    payOwner,
  };
}
