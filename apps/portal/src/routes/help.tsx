/**
 * Step-by-step guides. Open to everyone: signed-out visitors see both, a
 * customer sees the booking guide, a truck owner the owner guide. Names in
 * bold are the names on screen, so change them here when a button changes.
 */
import { type FormEvent, type ReactNode, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router";

import { Accordion, AccordionItem } from "@truckbuck/ui/accordion";
import { Button } from "@truckbuck/ui/button";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants } from "@truckbuck/ui/input";

import { usePortalApi } from "@/app/api-context";
import { PageTitle } from "@/app/layout";
import { queryKeys } from "@/lib/query-keys";

interface Guide {
  title: string;
  steps: ReactNode[];
}

const B = ({ children }: { children: ReactNode }) => (
  <strong className="font-semibold text-foreground">{children}</strong>
);

const SHIPPER: Guide[] = [
  {
    title: "Book a truck",
    steps: [
      <>
        Open <B>Book a truck</B>. Pick the two cities and the truck to see a price.
      </>,
      <>Choose the pickup date and time, and fill in both addresses.</>,
      <>Say what you are sending, its weight and how you will pay.</>,
      <>
        Press <B>Request booking</B>. An agent checks it and confirms. You will find it in{" "}
        <B>My bookings</B>.
      </>,
    ],
  },
  {
    title: "Check the truck and follow the trip",
    steps: [
      <>
        Open the booking from <B>My bookings</B>. Once a truck is assigned you see its number and
        the driver.
      </>,
      <>
        If we ask you to check the truck, press <B>This truck is fine</B> or <B>Ask for a change</B>
        .
      </>,
      <>
        The page shows each step of the trip, the last known place and the expected arrival. Toll
        crossings show too when they are available.
      </>,
      <>
        Press <B>Share tracking link</B> to let someone else follow the trip. They do not need to
        sign in, and they do not see the price.
      </>,
    ],
  },
  {
    title: "E-way bill, lorry receipt and proof of delivery",
    steps: [
      <>
        On the booking, press <B>Add e-way bill</B>. Type the 12-digit number, and add a copy if you
        have one.
      </>,
      <>The lorry receipt (LR) appears on the same page once your goods are loaded.</>,
      <>
        The proof of delivery appears there after your goods are delivered and we have checked it.
      </>,
    ],
  },
  {
    title: "Payments and refunds",
    steps: [
      <>
        Open <B>Payments</B> for your invoices, what is due and what you have paid. Bookers do not
        see this page.
      </>,
      <>
        If you have money in your wallet, press <B>Use wallet for dues</B> to pay from it.
      </>,
      <>
        To get wallet money back, press <B>Ask for a refund</B>. The request stays in the list with
        its status.
      </>,
    ],
  },
  {
    title: "Cancel a booking",
    steps: [
      <>
        Open the booking and press <B>Cancel this booking</B>. Before we accept it, the button says{" "}
        <B>Cancel this request</B>.
      </>,
      <>
        You see the charge, if there is one, before you confirm. It is free until a truck owner
        accepts. After that it depends on how far the truck has travelled and how long it has
        waited.
      </>,
      <>Once the goods are loaded you cannot cancel here. Call us instead.</>,
    ],
  },
  {
    title: "Add people from your company",
    steps: [
      <>
        The account owner opens <B>Team</B>, types a mobile number, picks a role and presses{" "}
        <B>Send invitation</B>.
      </>,
      <>We do not message them, so tell them yourself. They sign in with that number and accept.</>,
    ],
  },
];

const OWNER: Guide[] = [
  {
    title: "Register and send your papers",
    steps: [
      <>
        Sign in with your mobile number and choose truck owner. Fill in your name, city and routes.
      </>,
      <>
        In <B>Trucks and drivers</B>, press <B>Add a truck</B> and <B>Add a driver</B>.
      </>,
      <>
        In <B>Papers and bank</B>, upload each paper on the list and press <B>Add bank account</B>.
        Clear photos or PDFs up to 10 MB work.
      </>,
      <>
        Send your papers for checking. You can look at loads while you wait, but not accept them.
      </>,
    ],
  },
  {
    title: "Find and accept a load",
    steps: [
      <>
        Open <B>Find loads</B>. It shows loads for your truck types, near your city or on your
        routes. Loads offered to you by our team come first.
      </>,
      <>
        Press <B>Accept load</B>, check the rate and press <B>Yes, take the load</B>. The first
        owner to accept gets it.
      </>,
      <>
        If an offered load does not suit you, press <B>Say no</B> and tell us why.
      </>,
    ],
  },
  {
    title: "Run the trip",
    steps: [
      <>
        Open the load in <B>My trips</B>, pick the truck and driver, and press{" "}
        <B>Confirm truck and driver</B>.
      </>,
      <>
        After loading, press <B>Download LR</B>. Get it signed, then press <B>Upload signed LR</B>.
      </>,
      <>
        After unloading, add photos of the signed proof of delivery, say who received the goods,
        note any shortage or damage, and press <B>Send POD</B>.
      </>,
    ],
  },
  {
    title: "Get paid",
    steps: [
      <>
        <B>Payments</B> shows what is due to you and every payment sent, with its UTR number and any
        TDS taken.
      </>,
      <>
        Money goes only to the bank account we have checked. A new account is checked before it is
        used.
      </>,
    ],
  },
];

function Guides({ heading, guides }: { heading: string; guides: Guide[] }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-xl font-bold">{heading}</h2>
      <Accordion>
        {guides.map((guide) => (
          <AccordionItem key={guide.title} title={guide.title}>
            <ol className="grid list-decimal gap-2 pl-5">
              {guide.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}

function ReportProblem() {
  const api = usePortalApi();
  const state = useLocation().state as { from?: unknown } | null;
  const page = typeof state?.from === "string" ? state.from : null;
  const [message, setMessage] = useState("");
  const send = useMutation({
    mutationFn: () => api.reportProblem(message, page),
    onSuccess: () => setMessage(""),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send.mutate();
  };
  return (
    <section className="grid gap-3">
      <h2 className="text-xl font-bold">Report a problem</h2>
      <p className="text-muted-foreground">
        Tell us if a page is broken or confusing. For a question about a booking, use the help on
        that booking.
      </p>
      <form onSubmit={submit} className="grid grid-cols-1 gap-3">
        <Field label="What went wrong?" error={send.error?.message}>
          {(control) => (
            <textarea
              {...control}
              className={`${fieldControlVariants()} min-h-28 py-2`}
              required
              minLength={5}
              maxLength={1000}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (!send.isIdle) send.reset();
              }}
            />
          )}
        </Field>
        <Button type="submit" className="justify-self-start" loading={send.isPending}>
          Send report
        </Button>
        {send.isSuccess ? <p role="status">Thank you, we have your report.</p> : null}
      </form>
    </section>
  );
}

export function HelpPage() {
  const api = usePortalApi();
  const session = useQuery({ queryKey: queryKeys.session, queryFn: () => api.isSignedIn() });
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: () => api.me(),
    enabled: session.data === true,
  });
  // Someone with both businesses, or neither yet, sees both guides.
  const books = me.data?.company != null;
  const owns = me.data?.owner != null;
  return (
    <>
      <PageTitle title="Help">How to do the common things, step by step.</PageTitle>
      <div className="grid gap-8">
        {books || !owns ? <Guides heading="Booking trucks" guides={SHIPPER} /> : null}
        {owns || !books ? <Guides heading="Truck owners" guides={OWNER} /> : null}
        {books || owns ? <ReportProblem /> : null}
      </div>
    </>
  );
}
