import { useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "./query-keys";

/** Every screen that shows money, refreshed after a payment. */
export function useRefreshMoney() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: queryKeys.account });
    void client.invalidateQueries({ queryKey: ["booking-money"] });
  };
}
