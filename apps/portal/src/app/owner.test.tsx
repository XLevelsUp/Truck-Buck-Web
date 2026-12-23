import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeApi, type FakeState } from "@/lib/fake-api";
import { READY, renderPortal } from "@/test/render";

const OWNER: Partial<FakeState> = {
  signedIn: true,
  phone: "+919800000009",
  profile: { full_name: "Ravi", roles: ["transporter"], status: "active" },
};
const LOAD = "TB-BK-000301";
const pdf = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });
const until = "2027-12-31";

/** An owner with a truck and a driver, every paper in; verified when asked. */
async function seededOwner({ verified = false } = {}) {
  const seed = createFakeApi(OWNER);
  const api = seed.api;
  await api.registerOwner({
    name: "Ravi Transport",
    owner_name: "Ravi Kumar",
    pan: "ABCDE1234F",
    city: "Coimbatore",
    truck_types: ["truck-22ft"],
    lanes: [{ from: "Coimbatore", to: "Chennai" }],
  });
  const fleet = await api.addTruck({ vehicle_number: "TN38AB1234", truck_type: "truck-22ft" });
  const truck = fleet.trucks[0]!.id;
  for (const docType of ["rc", "insurance", "permit", "fitness"] as const)
    await api.uploadPaper({
      ownerType: "truck",
      ownerId: truck,
      docType,
      file: pdf(`${docType}.pdf`),
      expiresOn: until,
    });
  const crew = await api.addDriver({ name: "Murugan", phone: "9876543210" });
  await api.uploadPaper({
    ownerType: "driver",
    ownerId: crew.drivers[0]!.id,
    docType: "licence",
    file: pdf("licence.pdf"),
    expiresOn: until,
  });
  if (verified) {
    const owner = await api.owner();
    await api.uploadPaper({
      ownerType: "transporter",
      ownerId: owner.id,
      docType: "pan",
      file: pdf("pan.pdf"),
    });
    await api.uploadPaper({
      ownerType: "transporter",
      ownerId: owner.id,
      docType: "bank_proof",
      file: pdf("cheque.pdf"),
    });
    await api.setBank({
      holder: "Ravi Kumar",
      accountNumber: "123456789012",
      ifsc: "SBIN0001234",
      bankName: "",
    });
    await api.sendForReview();
    seed.verifyOwner();
  }
  return seed;
}

let open: { mockRestore: () => void };
beforeEach(() => {
  open = vi.spyOn(window, "open").mockImplementation(() => null);
});
afterEach(() => open.mockRestore());

describe("truck owner portal", () => {
  it("registers an owner, who can look at loads but not accept them yet", async () => {
    const { user, router, state } = renderPortal("/loads", OWNER);
    await screen.findByRole("heading", { name: "Find loads for your trucks" });
    await user.type(screen.getByLabelText(/Company or trading name/), "Ravi Transport");
    await user.type(screen.getByLabelText(/Owner's name/), "Ravi Kumar");
    await user.type(screen.getByLabelText(/^PAN/), "abcde1234f");
    await user.type(screen.getByLabelText(/^Home city/), "Coimbatore");
    await user.click(await screen.findByRole("checkbox", { name: "Truck 22 ft" }));
    await user.type(screen.getByLabelText("Route 1 from"), "Coimbatore");
    await user.type(screen.getByLabelText(/Referral code/), " RAVI10 ");
    await user.click(screen.getByRole("button", { name: "Register and continue" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/papers"));
    expect(state.ownerWorld.referralCode).toBe("RAVI10");
    expect(
      await screen.findByText("Still needed before we can check your papers:"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send papers for checking" })).toBeDisabled();

    await user.click(screen.getByRole("link", { name: "Find loads" }));
    const load = await screen.findByRole("region", { name: "Load Coimbatore → Chennai" });
    expect(within(load).getByText("Sample rate")).toBeInTheDocument();
    expect(within(load).getByRole("button", { name: "Accept load" })).toBeDisabled();
    // Owners never see the shipper's booking pages.
    expect(screen.queryByRole("link", { name: "Book a truck" })).not.toBeInTheDocument();
  });

  it("checks the PAN before registering", async () => {
    const { user } = renderPortal("/owner/join", OWNER);
    await screen.findByRole("heading", { name: "Find loads for your trucks" });
    await user.type(screen.getByLabelText(/^PAN/), "ABC123");
    await user.click(screen.getByRole("button", { name: "Register and continue" }));
    expect(await screen.findByText(/Enter the 10-character PAN/)).toBeInTheDocument();
    expect(screen.getByText("Pick at least one truck type")).toBeInTheDocument();
  });

  it("collects papers and bank details, then sends them for checking", async () => {
    const seed = await seededOwner();
    const { user } = renderPortal("/papers", seed.state);
    await screen.findByRole("heading", { name: "Papers and bank" });

    await user.click(screen.getByRole("button", { name: "Upload PAN card" }));
    await user.upload(screen.getByLabelText("File for PAN card"), pdf("pan.pdf"));
    await user.click(screen.getByRole("button", { name: "Upload PAN card" }));
    await screen.findByRole("button", { name: "Replace PAN card" });

    await user.click(screen.getByRole("button", { name: "Upload Cancelled cheque or passbook" }));
    await user.upload(
      screen.getByLabelText("File for Cancelled cheque or passbook"),
      pdf("cheque.pdf"),
    );
    await user.click(screen.getByRole("button", { name: "Upload Cancelled cheque or passbook" }));
    await screen.findByRole("button", { name: "Replace Cancelled cheque or passbook" });

    await user.click(screen.getByRole("button", { name: "Add bank account" }));
    await user.type(screen.getByLabelText(/Name on the account/), "Ravi Kumar");
    await user.type(screen.getByLabelText(/^Account number$/), "123456789012");
    await user.type(screen.getByLabelText(/Account number again/), "123456789099");
    await user.type(screen.getByLabelText(/^IFSC/), "sbin0001234");
    await user.click(screen.getByRole("button", { name: "Save bank account" }));
    expect(await screen.findByText("The two account numbers do not match")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Account number again/));
    await user.type(screen.getByLabelText(/Account number again/), "123456789012");
    await user.click(screen.getByRole("button", { name: "Save bank account" }));
    expect(await screen.findByText(/••••9012/)).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Send papers for checking" }));
    expect(await screen.findByText("Papers being checked")).toBeInTheDocument();
    expect(seed.state.ownerWorld.uploads.map((u) => u.docType)).toEqual(
      expect.arrayContaining(["pan", "bank_proof"]),
    );
  });

  it("asks for the valid-until date on truck papers", async () => {
    const seed = await seededOwner();
    const { user } = renderPortal("/fleet", seed.state);
    const truck = await screen.findByRole("region", { name: "Truck TN38AB1234" });
    await user.click(within(truck).getByRole("button", { name: "Upload Pollution (PUC)" }));
    await user.upload(within(truck).getByLabelText("File for Pollution (PUC)"), pdf("puc.pdf"));
    await user.click(within(truck).getByRole("button", { name: "Upload Pollution (PUC)" }));
    expect(await within(truck).findByText("Enter the date it is valid until")).toBeInTheDocument();
  });

  it("takes a verified owner from accepting a load to being paid", async () => {
    const seed = await seededOwner({ verified: true });
    let page = renderPortal("/loads", seed.state);
    const load = await screen.findByRole("region", { name: "Load Coimbatore → Chennai" });
    await page.user.click(within(load).getByRole("button", { name: "Accept load" }));
    expect(within(load).getByText(/Take this load for/)).toHaveTextContent("₹18,500");
    await page.user.click(within(load).getByRole("button", { name: "Yes, take the load" }));

    await waitFor(() => expect(page.router.state.location.pathname).toBe(`/trips/${LOAD}`));
    await screen.findByText("Next: Pick the truck and driver");
    await page.user.click(screen.getByRole("button", { name: "Confirm truck and driver" }));
    expect(await screen.findByText(/TN38AB1234, Murugan/)).toBeInTheDocument();

    // Loaded: the LR is issued and the signed copy is asked for.
    seed.advanceOwnerTrip(LOAD, "loaded");
    cleanup();
    page = renderPortal(`/trips/${LOAD}`, seed.state);
    await screen.findByText("Next: Upload the signed LR");
    await page.user.click(screen.getByRole("button", { name: "Download LR" }));
    await waitFor(() =>
      expect(seed.state.ownerWorld.opened).toContainEqual({
        ref: LOAD,
        document: { kind: "lr_pdf" },
      }),
    );
    await page.user.upload(screen.getByLabelText("Signed LR"), pdf("lr-signed.pdf"));
    await page.user.click(screen.getByRole("button", { name: "Upload signed LR" }));
    expect(await screen.findByText("Signed copy received")).toBeInTheDocument();

    // Unloaded: the POD goes up.
    seed.advanceOwnerTrip(LOAD, "unloaded");
    cleanup();
    page = renderPortal(`/trips/${LOAD}`, seed.state);
    await screen.findByText("Next: Upload the POD");
    await page.user.click(screen.getByRole("button", { name: "Send POD" }));
    expect(await screen.findByText("Attach a photo or PDF of the signed POD")).toBeInTheDocument();
    await page.user.type(screen.getByLabelText(/Received by/), "Selvi");
    await page.user.upload(screen.getByLabelText(/POD photos or PDFs/), pdf("pod.pdf"));
    // A photo from the camera is added to the picked file.
    await page.user.upload(
      screen.getByTestId("camera"),
      new File(["x"], "photo.jpg", { type: "image/jpeg" }),
    );
    expect(await screen.findByText("Ready to send: pod.pdf, photo.jpg")).toBeInTheDocument();
    await page.user.click(screen.getByRole("button", { name: "Send POD" }));
    expect(await screen.findByText(/Received by Selvi/)).toBeInTheDocument();

    // Finance pays the advance: the owner sees it with TDS and the UTR.
    seed.payOwner(LOAD, "SBIN426512345678");
    cleanup();
    page = renderPortal("/earnings", seed.state);
    const payout = await screen.findByRole("region", { name: /^Payment TB-PO-/ });
    expect(within(payout).getByText("UTR SBIN426512345678")).toBeInTheDocument();
    expect(within(payout).getByText(/less TDS/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: LOAD }).length).toBeGreaterThan(0);
  });

  it("tells the owner when someone else took the load first", async () => {
    const seed = await seededOwner({ verified: true });
    seed.state.ownerWorld.takenByOthers.push(LOAD);
    const { user } = renderPortal("/loads", seed.state);
    const load = await screen.findByRole("region", { name: "Load Coimbatore → Chennai" });
    await user.click(within(load).getByRole("button", { name: "Accept load" }));
    await user.click(within(load).getByRole("button", { name: "Yes, take the load" }));
    expect(
      await screen.findByText("Another truck owner took the load Coimbatore → Chennai first."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Load Coimbatore → Chennai" }),
      ).not.toBeInTheDocument(),
    );
    expect(seed.state.ownerWorld.trips[LOAD]).toBeUndefined();
  });

  it("never takes a load at a rate the owner did not see", async () => {
    const seed = await seededOwner({ verified: true });
    const { user } = renderPortal("/loads", seed.state);
    const load = await screen.findByRole("region", { name: "Load Coimbatore → Chennai" });
    seed.state.ownerWorld.board.find((l) => l.ref === LOAD)!.rate_paise = 1_700_000;
    await user.click(within(load).getByRole("button", { name: "Accept load" }));
    await user.click(within(load).getByRole("button", { name: "Yes, take the load" }));
    expect(await screen.findByText(/The rate for this load has changed/)).toBeInTheDocument();
    expect(await screen.findByText("₹17,000")).toBeInTheDocument();
    expect(seed.state.ownerWorld.trips[LOAD]).toBeUndefined();
  });

  it("lets an owner our team set up join with one tap", async () => {
    const { user, router } = renderPortal("/loads", {
      ...OWNER,
      ownerWorld: {
        ...createFakeApi().state.ownerWorld,
        grant: { id: "grant-1", name: "Sri Murugan Roadways" },
      },
    });
    await screen.findByRole("heading", { name: "Your trucks are already with us" });
    await user.click(screen.getByRole("button", { name: "Join Sri Murugan Roadways" }));
    // Already verified by our team: straight to the load board.
    await waitFor(() => expect(router.state.location.pathname).toBe("/loads"));
    expect(await screen.findByRole("heading", { name: "Find loads" })).toBeInTheDocument();
  });

  it("keeps shippers off the owner pages", async () => {
    const { router } = renderPortal("/loads", READY);
    await waitFor(() => expect(router.state.location.pathname).toBe("/book"));
  });
});

describe("one number, both businesses", () => {
  it("lets a customer add their own trucks and switch between the two", async () => {
    const { user, router, state } = renderPortal("/bookings", {
      ...READY,
      profile: { full_name: "Asha Kumar", roles: ["shipper"], status: "active" },
    });
    await user.click(await screen.findByRole("link", { name: /Have your own trucks/ }));
    await user.type(await screen.findByLabelText(/Company or trading name/), "Asha Transport");
    await user.type(screen.getByLabelText(/Owner's name/), "Asha Kumar");
    await user.type(screen.getByLabelText(/^PAN/), "ABCDE1234F");
    await user.type(screen.getByLabelText(/^Home city/), "Coimbatore");
    await user.click(await screen.findByRole("checkbox", { name: "Truck 22 ft" }));
    await user.click(screen.getByRole("button", { name: "Register and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/papers"));
    expect(state.profile?.roles).toEqual(["shipper", "transporter"]);

    // One menu at a time.
    expect(screen.getByRole("link", { name: "Find loads" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "My bookings" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Switch to booking" }));
    await screen.findByRole("heading", { name: "Book a truck" });
    expect(screen.queryByRole("link", { name: "Find loads" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Switch to my trucks" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/papers"));
  });

  it("lets a truck owner start booking trucks", async () => {
    const seed = await seededOwner({ verified: true });
    const { user, router } = renderPortal("/loads", seed.state);
    await user.click(await screen.findByRole("link", { name: /Book trucks too/ }));
    await user.type(await screen.findByLabelText(/Company or trading name/), "Ravi Traders");
    await user.type(screen.getByLabelText(/^City/), "Coimbatore");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    await screen.findByRole("heading", { name: "Book a truck" });
    expect(seed.state.profile?.roles).toEqual(["transporter", "shipper"]);
    await user.click(screen.getByRole("link", { name: "Switch to my trucks" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/loads"));
  });

  it("offers an owner's waiting company invitation", async () => {
    const seed = await seededOwner();
    seed.state.invites = [
      {
        id: "i1",
        company: "Asha Textiles",
        city: "Coimbatore",
        role: "booker",
        invited_by: "Asha",
        expires_at: "2027-12-31T00:00:00Z",
      },
    ];
    const { user, router } = renderPortal("/papers", seed.state);
    await user.click(await screen.findByRole("link", { name: /invited you to book trucks/ }));
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/papers"));
  });
});
