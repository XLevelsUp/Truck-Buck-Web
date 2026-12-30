import type { Metadata } from "next";

import { contactMetadata, ContactPage } from "@/components/pages/contact-page";

export const metadata: Metadata = contactMetadata("en");

export default function Page() {
  return <ContactPage locale="en" />;
}
