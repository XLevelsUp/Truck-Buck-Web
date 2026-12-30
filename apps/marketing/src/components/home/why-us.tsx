import { BadgeCheck, Building2, Clock } from "lucide-react";
import type { ReactNode } from "react";

import { MissingFact, type NfcRef } from "@/components/missing-fact";
import { getContent } from "@/content";
import { company, isGstRegistered } from "@/content/company";
import type { Locale } from "@/i18n/locales";
import { fill } from "@/lib/format";

const isProduction = process.env.NODE_ENV === "production";

/**
 * A broker call against a Truck Buck booking, on the page's one dark band.
 * Confirmed claims only (company.ts): each point appears once its switch is
 * on, and the layout holds from two points to five. In development the
 * missing ones show what they wait for.
 */
export function WhyUs({ locale = "en" }: { locale?: Locale }) {
  const { compare: c, trust } = getContent(locale).home;
  const { claims, supportHours } = company;
  const rows = [
    { key: "price", confirmed: true, missing: "fare range" },
    {
      key: "verification",
      confirmed: claims.vettedTransporters,
      missing: "vetting claim (NFC-5)",
    },
    {
      key: "tracking",
      confirmed: claims.tripStatusUpdates,
      missing: "trip updates claim (NFC-11)",
    },
    { key: "pod", confirmed: claims.podEveryTrip, missing: "POD claim (NFC-11)" },
    {
      key: "invoice",
      confirmed: claims.gstInvoice && isGstRegistered(),
      missing: "GST invoice claim (NFC-11)",
    },
  ] as const;
  const facts: { key: string; icon: ReactNode; text: string | null; missing: NfcRef }[] = [
    {
      key: "gst",
      icon: <Building2 />,
      text: isGstRegistered() ? trust.gst : null,
      missing: "GSTIN (NFC-4)",
    },
    {
      key: "kyc",
      icon: <BadgeCheck />,
      text: claims.kycVerifiedDrivers ? trust.kyc : null,
      missing: "driver KYC claim (NFC-11)",
    },
    {
      key: "support",
      icon: <Clock />,
      text: supportHours ? fill(trust.support, { hours: supportHours }) : null,
      missing: "support hours (NFC-12)",
    },
  ];
  const shownRows = rows.filter((row) => row.confirmed || !isProduction);
  const shownFacts = facts.filter((fact) => fact.text || !isProduction);

  return (
    <section
      aria-labelledby="compare-title"
      className="bg-surface-brand py-16 text-surface-brand-foreground md:py-24"
    >
      <div className="mx-auto grid max-w-(--container-content) grid-cols-1 gap-10 page-gutter lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-16">
        <h2 id="compare-title" className="text-4xl font-extrabold text-balance">
          {c.title}
        </h2>
        <div className="grid grid-cols-1 gap-8">
          <table className="w-full table-fixed text-left">
            <caption className="sr-only">{c.caption}</caption>
            <thead className="text-lg">
              <tr>
                <th
                  scope="col"
                  className="w-[36%] pr-4 font-medium text-surface-brand-foreground/70 md:w-[42%]"
                >
                  {c.broker}
                </th>
                <th scope="col" className="font-bold text-accent">
                  {c.truckbuck}
                </th>
              </tr>
            </thead>
            {shownRows.map((row) => {
              const copy = c.rows[row.key];
              return (
                <tbody key={row.key}>
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={2}
                      className="pt-6 pb-2 text-sm font-medium text-surface-brand-foreground/70"
                    >
                      <span className="block border-t border-surface-brand-foreground/25 pt-6">
                        {copy.label}
                      </span>
                    </th>
                  </tr>
                  <tr className="sm:text-xl align-top text-lg leading-tight wrap-break-word md:text-3xl">
                    <td className="pr-4 pb-2 text-surface-brand-foreground/70">{copy.broker}</td>
                    <td className="pb-2 font-bold">
                      {row.confirmed ? copy.truckbuck : <MissingFact what={row.missing} />}
                    </td>
                  </tr>
                </tbody>
              );
            })}
          </table>
          {shownFacts.length > 0 ? (
            <ul className="flex flex-wrap gap-x-8 gap-y-3 border-t border-surface-brand-foreground/25 pt-6">
              {shownFacts.map((fact) => (
                <li
                  key={fact.key}
                  className="flex items-center gap-2 font-semibold [&_svg]:size-5 [&_svg]:text-accent"
                >
                  {fact.text ? (
                    <>
                      <span aria-hidden="true">{fact.icon}</span>
                      {fact.text}
                    </>
                  ) : (
                    <MissingFact what={fact.missing} />
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </section>
  );
}
