import { lazy, type ReactNode, Suspense, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";

import { Toaster } from "@truckbuck/ui/toaster";
import { TooltipProvider } from "@truckbuck/ui/tooltip";

import { AuthContextProvider } from "@/auth/auth-context";
import type { AuthProvider } from "@/auth/auth-provider";
import { SupabaseAuthProvider } from "@/auth/supabase-auth-provider";
import type { ConsoleApi } from "@/data/console-api";
import { ConsoleApiProvider } from "@/data/console-api-context";
import { createSupabaseConsoleApi } from "@/data/supabase-console-api";
import { HotkeysProvider } from "@/hotkeys/use-hotkeys";
import { getOpsSupabase } from "@/lib/supabase";
import { AccountProvider } from "@/tenant/tenant-context";

import { createQueryClient } from "./query-client";

// Devtools are loaded only in dev; `import.meta.env.DEV` is a build-time
// constant, so production bundles do not contain them at all.
const ReactQueryDevtools = import.meta.env.DEV
  ? lazy(() =>
      import("@tanstack/react-query-devtools").then((m) => ({ default: m.ReactQueryDevtools })),
    )
  : () => null;

interface AppProvidersProps {
  children: ReactNode;
  /** Injectable for tests. Default: Supabase Auth. */
  authProvider?: AuthProvider;
  /** Injectable for tests. Default: Supabase (RLS-enforced). */
  api?: ConsoleApi;
}

export function AppProviders({ children, authProvider, api }: AppProvidersProps) {
  const [queryClient] = useState(createQueryClient);
  const [auth] = useState<AuthProvider>(
    () => authProvider ?? new SupabaseAuthProvider(getOpsSupabase()),
  );
  const [consoleApi] = useState<ConsoleApi>(
    () => api ?? createSupabaseConsoleApi(getOpsSupabase()),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContextProvider provider={auth}>
        <AccountProvider>
          <ConsoleApiProvider api={consoleApi}>
            <TooltipProvider delayDuration={300}>
              <HotkeysProvider>
                <Toaster>{children}</Toaster>
              </HotkeysProvider>
            </TooltipProvider>
          </ConsoleApiProvider>
        </AccountProvider>
      </AuthContextProvider>
      <Suspense>
        <ReactQueryDevtools buttonPosition="bottom-left" />
      </Suspense>
    </QueryClientProvider>
  );
}
