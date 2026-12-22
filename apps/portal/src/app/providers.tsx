import { type ReactNode, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { PortalApi } from "@/lib/api";

import { PortalApiProvider } from "./api-context";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 },
      mutations: { retry: false },
    },
  });
}

export function AppProviders({ api, children }: { api: PortalApi; children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <PortalApiProvider api={api}>{children}</PortalApiProvider>
    </QueryClientProvider>
  );
}
