/** One place for every cache key, so writes refresh the right screens. */
export const queryKeys = {
  session: ["session"] as const,
  me: ["me"] as const,
  catalogue: ["catalogue"] as const,
  price: (from: string, to: string, truck: string) => ["price", from, to, truck] as const,
  bookings: ["bookings"] as const,
  booking: (ref: string) => ["booking", ref] as const,
  trip: (ref: string) => ["trip", ref] as const,
  account: ["account"] as const,
  bookingMoney: (ref: string) => ["booking-money", ref] as const,
  paymentOrder: (ref: string) => ["payment-order", ref] as const,
  team: ["team"] as const,
  invites: ["invites"] as const,
};
