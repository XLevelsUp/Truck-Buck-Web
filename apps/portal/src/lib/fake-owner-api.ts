/**
 * The truck owner half of the in-memory backend. It keeps the database's
 * rules that the screens depend on: loads are visible before verification but
 * only a verified owner accepts; the first acceptance wins; the rate must be
 * the one shown; a free truck of the type is needed; papers with a validity
 * need their date; the signed LR comes after loading and the POD after
 * unloading.
 */
import type {
  DocType,
  Fleet,
  FleetTruck,
  Load,
  LoadBoard,
  LoadFilters,
  Me,
  Owner,
  OwnerApi,
  OwnerMoney,
  OwnerPaper,
  OwnerTrip,
  OwnerTripDocument,
  OwnerTripRow,
  PaperOwner,
} from "./api";
import { PortalError } from "./api";

export interface FakeOwnerState {
  /** The registered owner business, or null before sign-up. */
  owner: Owner | null;
  /** Access the team gave this number, waiting to be joined. */
  grant: { id: string; name: string } | null;
  /** As typed at sign-up. */
  referralCode: string | null;
  fleet: Fleet;
  board: Load[];
  invitations: Load[];
  trips: Record<string, OwnerTrip>;
  money: OwnerMoney;
  /** Papers uploaded, in order. */
  uploads: { ownerType: PaperOwner; ownerId: string; docType: DocType; name: string }[];
  /** Loads another owner accepts first: accepting them is refused. */
  takenByOthers: string[];
  opened: { ref: string; document: OwnerTripDocument }[];
}

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

/** Sample loads for local development. Rates are samples until real lane rates arrive. */
export const FAKE_LOADS: Load[] = [
  {
    ref: "TB-BK-000301",
    from_city: "Coimbatore",
    to_city: "Chennai",
    truck_type: "truck-22ft",
    truck_type_name: "Truck 22 ft",
    pickup_from: day(1),
    pickup_to: null,
    material: "Cotton yarn",
    weight_tonnes: 3.5,
    rate_paise: 1_850_000,
    sample: true,
    match: "near_you",
    invitation: null,
  },
  {
    ref: "TB-BK-000302",
    from_city: "Coimbatore",
    to_city: "Bengaluru",
    truck_type: "truck-22ft",
    truck_type_name: "Truck 22 ft",
    pickup_from: day(2),
    pickup_to: null,
    material: "Machine parts",
    weight_tonnes: 2,
    rate_paise: 1_600_000,
    sample: true,
    match: "your_lane",
    invitation: null,
  },
];

export function emptyOwnerState(): FakeOwnerState {
  return {
    owner: null,
    grant: null,
    referralCode: null,
    fleet: { trucks: [], drivers: [] },
    board: FAKE_LOADS.map((l) => ({ ...l })),
    invitations: [],
    trips: {},
    money: { due_paise: 0, paid_30_days_paise: 0, payables: [], payouts: [] },
    uploads: [],
    takenByOthers: [],
    opened: [],
  };
}

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const NEEDS_EXPIRY: DocType[] = ["rc", "insurance", "permit", "fitness", "licence"];
const LIVE = ["pending", "approved"];
const RUNNING = [
  "accepted",
  "assigned",
  "reached_pickup",
  "loaded",
  "in_transit",
  "reached_drop",
  "unloaded",
];

const fail = (message: string, code: string) => new PortalError(message, code);

export function createFakeOwnerApi(
  world: FakeOwnerState,
  me: () => Me,
  tick: () => Promise<unknown>,
): OwnerApi & {
  verifyOwner: () => void;
  advanceOwnerTrip: (ref: string, to: "loaded" | "unloaded") => void;
  payOwner: (ref: string, utr: string) => void;
} {
  let seq = 500;
  const id = () => `00000000-0000-4000-a000-${String(++seq).padStart(12, "0")}`;

  function ownerOnly(): Owner {
    if (!me().owner || !world.owner) {
      throw fail("Finish signing up first", "not_registered");
    }
    return world.owner;
  }

  function paperLive(p: OwnerPaper) {
    return p !== null && LIVE.includes(p.status);
  }

  /** The checklist before "send for review", as the database works it out. */
  function refresh(owner: Owner) {
    const missing: Owner["missing"] = [];
    if (!paperLive(owner.papers.pan)) missing.push("pan");
    if (!owner.bank || !["pending_approval", "active"].includes(owner.bank.status))
      missing.push("bank");
    if (!paperLive(owner.papers.bank_proof)) missing.push("bank_proof");
    const truckOk = world.fleet.trucks.some(
      (t) =>
        t.status !== "inactive" &&
        (["rc", "insurance", "permit", "fitness"] as const).every((k) => paperLive(t.papers[k])),
    );
    if (!truckOk) missing.push("truck");
    const driverOk = world.fleet.drivers.some(
      (d) => d.status === "active" && paperLive(d.papers.licence),
    );
    if (!driverOk) missing.push("driver");
    owner.missing = missing;
    owner.can_send = owner.status === "documents_pending" && missing.length === 0;
    owner.verified = owner.status === "active";
    return { ...owner, missing: [...missing] };
  }

  const fleet = (): Fleet => structuredClone(world.fleet);

  function readyTruck(type: string): FleetTruck | undefined {
    return world.fleet.trucks.find(
      (t) => t.truck_type === type && t.status === "available" && t.ready_today,
    );
  }

  function toDo(trip: OwnerTrip): OwnerTrip["to_do"] {
    if (trip.status === "accepted") return "assign";
    if (
      ["loaded", "in_transit", "reached_drop", "unloaded"].includes(trip.status) &&
      trip.lr &&
      !trip.lr.signed
    )
      return "signed_lr";
    if (trip.status === "unloaded") return "pod";
    if (trip.status === "pod_collected" && trip.pods[0]?.status === "rejected") return "pod";
    return null;
  }

  function save(trip: OwnerTrip): OwnerTrip {
    trip.to_do = toDo(trip);
    trip.assignable =
      trip.status === "accepted"
        ? {
            trucks: world.fleet.trucks
              .filter((t) => t.truck_type === trip.truck_type && t.status !== "inactive")
              .map((t) => ({
                id: t.id,
                vehicle_number: t.vehicle_number,
                ok: t.status === "available" && t.ready_today,
                reason:
                  t.status !== "available"
                    ? `Not free (${t.status.replace("_", " ")})`
                    : t.ready_today
                      ? null
                      : "Papers not valid on the pickup date",
              })),
            drivers: world.fleet.drivers
              .filter((d) => d.status !== "inactive")
              .map((d) => ({
                id: d.id,
                name: d.name,
                phone_masked: d.phone_masked,
                ok: d.status === "active" && d.licence_expiry !== null,
                reason:
                  d.status !== "active"
                    ? "Not active"
                    : d.licence_expiry
                      ? null
                      : "Licence not checked or not valid on the pickup date",
              })),
          }
        : null;
    world.trips[trip.ref] = trip;
    return structuredClone(trip);
  }

  function trip(ref: string): OwnerTrip {
    ownerOnly();
    const found = world.trips[ref];
    if (!found) throw fail("Trip not found", "not_found");
    return found;
  }

  const row = (t: OwnerTrip): OwnerTripRow => ({
    ref: t.ref,
    status: t.status,
    from_city: t.from_city,
    to_city: t.to_city,
    truck_type: t.truck_type,
    pickup_from: t.pickup_from,
    pickup_to: t.pickup_to,
    rate_paise: t.rate_paise,
    vehicle_number: t.vehicle_number,
    driver: t.driver,
    accepted_at: t.accepted_at,
    to_do: t.to_do,
  });

  function board(filters: LoadFilters = {}): LoadBoard {
    const owner = ownerOnly();
    const like = (value: string | null, prefix?: string) =>
      !prefix || (value ?? "").toLowerCase().startsWith(prefix.trim().toLowerCase());
    return structuredClone({
      invitations: world.invitations,
      loads: world.board.filter(
        (l) =>
          like(l.from_city, filters.from) &&
          like(l.to_city, filters.to) &&
          (!filters.truck_type || l.truck_type === filters.truck_type) &&
          (!filters.date || (l.pickup_from ?? "").slice(0, 10) === filters.date),
      ),
      verified: owner.status === "active",
      status: owner.status,
      truck_types: owner.truck_types,
    });
  }

  const blankPaper = (expiresOn?: string, number?: string): OwnerPaper => ({
    id: id(),
    status: "pending",
    expires_on: expiresOn ?? null,
    number: number ?? null,
    uploaded_at: new Date().toISOString(),
    reason: null,
  });

  return {
    async registerOwner(input) {
      await tick();
      const current = me();
      if (!current.profile) throw fail("Sign in with your mobile number first", "not_signed_up");
      if (!current.profile.roles.includes("transporter"))
        throw fail('Choose "I own trucks" first', "not_signed_up");
      if (world.owner) return me();
      if (input.name.trim().length < 2)
        throw fail("Enter your company or trading name", "invalid_name");
      if (input.owner_name.trim().length < 2)
        throw fail("Enter the owner's name", "invalid_owner_name");
      if (input.city.trim().length < 2) throw fail("Enter your home city", "invalid_city");
      const pan = input.pan.replace(/\s/g, "").toUpperCase();
      if (!PAN.test(pan)) throw fail("That PAN is not valid", "invalid_pan");
      world.referralCode = input.referral_code?.trim() || null;
      world.owner = refresh({
        id: id(),
        ref: "TB-TR-000501",
        name: input.name.trim(),
        owner_name: input.owner_name.trim(),
        pan_masked: `${pan.slice(0, 2)}••••${pan.slice(-4)}`,
        gstin: null,
        city: input.city.trim(),
        truck_types: [...input.truck_types],
        lanes: input.lanes.map((l) => ({ from: l.from, to: l.to || "*" })),
        status: "documents_pending",
        status_reason: null,
        papers: { pan: null, aadhaar: null, gst: null, bank_proof: null },
        bank: null,
        missing: [],
        can_send: false,
        verified: false,
      });
      return me();
    },
    async joinOwner(grantId) {
      await tick();
      if (!world.grant || world.grant.id !== grantId) throw fail("Access not found", "not_found");
      world.owner = refresh({
        id: id(),
        ref: "TB-TR-000177",
        name: world.grant.name,
        owner_name: null,
        pan_masked: null,
        gstin: null,
        city: "Coimbatore",
        truck_types: ["truck-22ft"],
        lanes: [],
        status: "active",
        status_reason: null,
        papers: { pan: null, aadhaar: null, gst: null, bank_proof: null },
        bank: null,
        missing: [],
        can_send: false,
        verified: true,
      });
      world.grant = null;
      return me();
    },
    async owner() {
      await tick();
      return structuredClone(refresh(ownerOnly()));
    },
    async updateOwner(input) {
      await tick();
      const owner = ownerOnly();
      if (
        (input.name !== undefined || input.pan !== undefined) &&
        owner.status !== "documents_pending"
      )
        throw fail("Call us to change your name or PAN", "locked");
      if (input.city !== undefined) {
        if (input.city.trim().length < 2) throw fail("Enter your home city", "invalid_city");
        owner.city = input.city.trim();
      }
      if (input.name !== undefined) owner.name = input.name.trim();
      if (input.owner_name !== undefined) owner.owner_name = input.owner_name.trim();
      if (input.truck_types) owner.truck_types = [...input.truck_types];
      if (input.lanes) owner.lanes = input.lanes.map((l) => ({ from: l.from, to: l.to || "*" }));
      return structuredClone(refresh(owner));
    },
    async fleet() {
      await tick();
      ownerOnly();
      return fleet();
    },
    async addTruck({ vehicle_number, truck_type, capacity_tonnes }) {
      await tick();
      ownerOnly();
      const number = vehicle_number.replace(/[\s-]/g, "").toUpperCase();
      if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(number))
        throw fail(
          "Enter the vehicle number as on the RC, for example TN 38 AB 1234",
          "invalid_vehicle_number",
        );
      if (!truck_type) throw fail("Pick the truck type", "invalid_truck_type");
      if (world.fleet.trucks.some((t) => t.vehicle_number === number))
        throw fail("This truck is already with us. Call us if it is yours.", "truck_taken");
      world.fleet.trucks.push({
        id: id(),
        vehicle_number: number,
        truck_type,
        truck_type_name: truck_type === "truck-22ft" ? "Truck 22 ft" : "Truck 20 ft",
        capacity_tonnes: capacity_tonnes ?? null,
        status: "available",
        ready_today: false,
        papers: { rc: null, insurance: null, permit: null, fitness: null, puc: null },
      });
      return fleet();
    },
    async setTruckStatus(truckId, status) {
      await tick();
      ownerOnly();
      const truck = world.fleet.trucks.find((t) => t.id === truckId);
      if (!truck) throw fail("Truck not found", "not_found");
      if (truck.status === "on_trip") throw fail("This truck is on a trip", "on_trip");
      truck.status = status;
      return fleet();
    },
    async addDriver({ name, phone, licence_number }) {
      await tick();
      ownerOnly();
      const digits = phone.replace(/\D/g, "").slice(-10);
      if (name.trim().length < 2) throw fail("Enter the driver's name", "invalid_name");
      if (!/^[6-9]\d{9}$/.test(digits))
        throw fail("Enter a 10-digit mobile number", "invalid_phone");
      world.fleet.drivers.push({
        id: id(),
        name: name.trim(),
        phone_masked: `+91 ******${digits.slice(-4)}`,
        licence_number: licence_number?.replace(/\s/g, "").toUpperCase() || null,
        licence_expiry: null,
        status: "active",
        papers: { licence: null, aadhaar: null },
      });
      return fleet();
    },
    async setDriverActive(driverId, active) {
      await tick();
      ownerOnly();
      const driver = world.fleet.drivers.find((d) => d.id === driverId);
      if (!driver) throw fail("Driver not found", "not_found");
      driver.status = active ? "active" : "inactive";
      return fleet();
    },
    async uploadPaper({ ownerType, ownerId, docType, file, expiresOn, number }) {
      await tick();
      const owner = ownerOnly();
      if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw fail("Upload a PDF or a photo", "file_type");
      if (NEEDS_EXPIRY.includes(docType) && !expiresOn)
        throw fail("Enter the date this paper is valid until", "expiry_required");
      const paper = blankPaper(expiresOn, number);
      if (ownerType === "transporter") {
        owner.papers[docType as keyof Owner["papers"]] = paper;
      } else if (ownerType === "truck") {
        const truck = world.fleet.trucks.find((t) => t.id === ownerId);
        if (!truck) throw fail("Not found", "not_found");
        truck.papers[docType as keyof FleetTruck["papers"]] = paper;
      } else {
        const driver = world.fleet.drivers.find((d) => d.id === ownerId);
        if (!driver) throw fail("Not found", "not_found");
        driver.papers[docType as "licence" | "aadhaar"] = paper;
      }
      world.uploads.push({ ownerType, ownerId, docType, name: file.name });
      refresh(owner);
    },
    async setBank({ holder, accountNumber, ifsc, bankName }) {
      await tick();
      const owner = ownerOnly();
      const digits = accountNumber.replace(/\s/g, "");
      if (holder.trim().length < 2) throw fail("Enter the account holder's name", "invalid_holder");
      if (!/^\d{9,18}$/.test(digits))
        throw fail("Enter the account number (9 to 18 digits)", "invalid_account");
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc.toUpperCase()))
        throw fail("Enter the 11-character IFSC", "invalid_ifsc");
      owner.bank = {
        holder_name: holder.trim(),
        account_masked: `••••${digits.slice(-4)}`,
        ifsc: ifsc.toUpperCase(),
        bank_name: bankName || null,
        status: "pending_approval",
        reason: null,
      };
      return structuredClone(refresh(owner));
    },
    async sendForReview() {
      await tick();
      const owner = ownerOnly();
      refresh(owner);
      if (owner.status !== "documents_pending")
        throw fail("Your papers are already with us", "invalid_state");
      if (owner.missing.length) throw fail("Add the missing papers first", "missing");
      owner.status = "under_review";
      return structuredClone(refresh(owner));
    },
    async loads(filters) {
      await tick();
      return board(filters);
    },
    async acceptLoad(ref, ratePaise) {
      await tick();
      const owner = ownerOnly();
      if (world.takenByOthers.includes(ref)) {
        world.board = world.board.filter((l) => l.ref !== ref);
        throw fail("Another truck owner took this load", "already_taken");
      }
      if (owner.status !== "active")
        throw fail(
          "We are still checking your papers. You can accept loads once you are verified.",
          "not_verified",
        );
      const load =
        world.invitations.find((l) => l.ref === ref) ?? world.board.find((l) => l.ref === ref);
      if (!load) throw fail("This load is no longer on the board", "not_open");
      if (!readyTruck(load.truck_type))
        throw fail(
          `You need a free ${load.truck_type} truck with valid papers on the pickup date`,
          "no_truck",
        );
      const rate = load.invitation?.rate_paise ?? load.rate_paise;
      if (rate !== ratePaise) throw fail(`The rate is now ${rate}`, "rate_changed");
      world.board = world.board.filter((l) => l.ref !== ref);
      world.invitations = world.invitations.filter((l) => l.ref !== ref);
      return save({
        ref,
        status: "accepted",
        from_city: load.from_city,
        to_city: load.to_city,
        truck_type: load.truck_type,
        pickup_from: load.pickup_from,
        pickup_to: load.pickup_to,
        rate_paise: rate,
        vehicle_number: null,
        driver: null,
        accepted_at: new Date().toISOString(),
        to_do: null,
        pickup_address: "12 Mill Road, Peelamedu",
        pickup_contact: "Ravi",
        drop_address: "Gate 3, Port Road",
        material: load.material,
        weight_tonnes: load.weight_tonnes,
        packages: null,
        instructions: null,
        milestones: {
          assigned: null,
          reached_pickup: null,
          loaded: null,
          reached_drop: null,
          unloaded: null,
        },
        eta: null,
        last_location: null,
        lr: null,
        pods: [],
        assignable: null,
        money: [],
      });
    },
    async declineLoad(ref, reason) {
      await tick();
      ownerOnly();
      if (!world.invitations.some((l) => l.ref === ref))
        throw fail("Invitation not found", "not_found");
      if (reason.trim().length < 2) throw fail("Tell us why", "reason_required");
      world.invitations = world.invitations.filter((l) => l.ref !== ref);
      return board();
    },
    async ownerTrips() {
      await tick();
      ownerOnly();
      return Object.values(world.trips)
        .sort((a, b) => Number(RUNNING.includes(b.status)) - Number(RUNNING.includes(a.status)))
        .map(row);
    },
    async ownerTrip(ref) {
      await tick();
      return structuredClone(trip(ref));
    },
    async assignTrip(ref, truckId, driverId) {
      await tick();
      const t = trip(ref);
      if (t.status !== "accepted")
        throw fail("The truck is already picked for this trip", "invalid_state");
      const truck = world.fleet.trucks.find(
        (k) => k.id === truckId && k.truck_type === t.truck_type,
      );
      if (!truck) throw fail(`Pick a ${t.truck_type} truck of yours`, "invalid_truck");
      if (truck.status !== "available") throw fail("This truck is not free", "invalid_truck");
      const driver = world.fleet.drivers.find((d) => d.id === driverId && d.status === "active");
      if (!driver) throw fail("Pick an active driver of yours", "invalid_driver");
      truck.status = "on_trip";
      t.status = "assigned";
      t.vehicle_number = truck.vehicle_number;
      t.driver = driver.name;
      t.milestones.assigned = new Date().toISOString();
      return save(t);
    },
    async uploadSignedLr(ref, file) {
      await tick();
      const t = trip(ref);
      if (!t.lr) throw fail("The LR is issued when the truck is loaded", "no_lr");
      if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw fail("Upload a PDF or a photo", "file_type");
      t.lr = { ...t.lr, signed: true, signed_at: new Date().toISOString() };
      return save(t);
    },
    async submitPod(ref, { receivedBy, files }) {
      await tick();
      const t = trip(ref);
      if (!["unloaded", "pod_collected"].includes(t.status))
        throw fail("The POD is added once the load is unloaded", "invalid_state");
      if (files.length === 0 || files.length > 10)
        throw fail("Attach 1 to 10 POD photos or PDFs", "files_required");
      if (receivedBy.trim().length < 2) throw fail("Who received the load?", "required_field");
      t.pods.unshift({
        status: "pending",
        received_by: receivedBy.trim(),
        at: new Date().toISOString(),
        reason: null,
        files: files.map((f) => ({ id: id(), name: f.name })),
      });
      t.status = "pod_collected";
      return save(t);
    },
    async ownerDocumentUrl(ref, document) {
      await tick();
      trip(ref);
      world.opened.push({ ref, document });
      return `https://files.test/${ref}/${document.kind}`;
    },
    async ownerMoney() {
      await tick();
      ownerOnly();
      return structuredClone(world.money);
    },

    /** Test helper: the verification desk approves every paper. */
    verifyOwner() {
      const owner = world.owner;
      if (!owner) throw new Error("No owner");
      owner.status = "active";
      for (const t of world.fleet.trucks) t.ready_today = true;
      for (const d of world.fleet.drivers) d.licence_expiry ??= day(300).slice(0, 10);
      refresh(owner);
    },
    /** Test helper: the trip moves on; loading issues the LR. */
    advanceOwnerTrip(ref, to) {
      const t = world.trips[ref];
      if (!t) throw new Error(`No trip ${ref}`);
      const at = new Date().toISOString();
      t.status = to;
      t.milestones.reached_pickup ??= at;
      t.milestones.loaded ??= at;
      t.lr ??= { number: "TB-LR-000031", issued_at: at, signed: false, signed_at: null };
      if (to === "unloaded") {
        t.milestones.reached_drop ??= at;
        t.milestones.unloaded = at;
      }
      save(t);
    },
    /** Test helper: finance pays the advance for a trip, with TDS and a UTR. */
    payOwner(ref, utr) {
      const t = world.trips[ref];
      if (!t?.rate_paise) throw new Error(`No trip ${ref}`);
      const advance = Math.round(t.rate_paise * 0.7);
      const balance = t.rate_paise - advance;
      const tds = Math.round(advance * 0.01);
      const payoutRef = `TB-PO-${String(++seq).padStart(6, "0")}`;
      const paidOn = new Date().toISOString().slice(0, 10);
      const payables = [
        { kind: "advance", amount: advance, status: "paid", payout: payoutRef },
        { kind: "balance", amount: balance, status: "open", payout: null },
      ];
      t.money = payables.map((p) => ({
        kind: p.kind,
        amount_paise: p.amount,
        deductions_paise: 0,
        deduction_reason: null,
        due_on: paidOn,
        status: p.status,
      }));
      world.money.payables.unshift(
        ...payables.map((p) => ({
          trip_ref: ref,
          kind: p.kind,
          amount_paise: p.amount,
          deductions_paise: 0,
          deduction_reason: null,
          due_on: paidOn,
          status: p.status,
          payout_ref: p.payout,
        })),
      );
      world.money.payouts.unshift({
        ref: payoutRef,
        gross_paise: advance,
        tds_paise: tds,
        amount_paise: advance - tds,
        status: "paid",
        utr,
        paid_on: paidOn,
        account_masked: world.owner?.bank?.account_masked ?? "••••9012",
        trips: [ref],
      });
      world.money.due_paise += balance;
      world.money.paid_30_days_paise += advance - tds;
    },
  };
}
