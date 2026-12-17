// Phone calls for the communication hub (phase 7 F5). The client has not
// chosen a provider (Exotel, Ozonetel, Knowlarity, ...) yet, so only the mock
// exists. A real adapter implements TelephonyProvider and is picked with
// TELEPHONY_PROVIDER; nothing else changes.

export interface TelephonyProvider {
  name: string;
  /** Rings the agent, then the customer, and joins them. */
  connect(call: {
    id: string;
    agent: string;
    customer: string;
  }): Promise<{ ref: string; answered?: boolean } | { error: string }>;
  /** True when the call is over at once; a real provider reports the end to the webhook. */
  hangUp(ref: string | null): Promise<{ ended: boolean } | { error: string }>;
  /** The recording's bytes, fetched with the provider's own credentials. */
  fetchRecording(ref: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
}

/** Rings nobody: every call is answered at once and has no recording. */
const mock: TelephonyProvider = {
  name: "mock",
  connect: () => Promise.resolve({ ref: `mock-${crypto.randomUUID()}`, answered: true }),
  hangUp: () => Promise.resolve({ ended: true }),
  fetchRecording: () => Promise.resolve(null),
};

export function telephonyProvider(): TelephonyProvider {
  const wanted = Deno.env.get("TELEPHONY_PROVIDER") ?? "mock";
  if (wanted !== "mock") throw new Error(`Unknown TELEPHONY_PROVIDER "${wanted}"`);
  return mock;
}
