import { useEffect, useState } from "react";

/** The current time, refreshed every 30 seconds, so deadlines stay current without a refetch. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
