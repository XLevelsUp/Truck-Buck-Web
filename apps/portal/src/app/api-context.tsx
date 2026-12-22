import { createContext, type ReactNode, useContext } from "react";

import type { PortalApi } from "@/lib/api";

const ApiContext = createContext<PortalApi | null>(null);

export function PortalApiProvider({ api, children }: { api: PortalApi; children: ReactNode }) {
  return <ApiContext value={api}>{children}</ApiContext>;
}

export function usePortalApi(): PortalApi {
  const api = useContext(ApiContext);
  if (!api) throw new Error("usePortalApi needs <PortalApiProvider>");
  return api;
}
