import { createContext, type ReactNode, use } from "react";

import type { ConsoleApi } from "./console-api";

const ConsoleApiContext = createContext<ConsoleApi | null>(null);

export function ConsoleApiProvider({ api, children }: { api: ConsoleApi; children: ReactNode }) {
  return <ConsoleApiContext value={api}>{children}</ConsoleApiContext>;
}

/** Use inside query and mutation functions: `useConsoleApi().listLeads(...)`. */
export function useConsoleApi(): ConsoleApi {
  const api = use(ConsoleApiContext);
  if (!api) throw new Error("useConsoleApi() must be used inside <ConsoleApiProvider>.");
  return api;
}
