import { QueryClient } from "@tanstack/react-query";

import { toOpsError } from "@/lib/errors";

const MAX_RETRIES = 2;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Ops data changes often but not second-to-second; realtime arrives in a later phase.
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        // Retry only what can succeed on retry (network, 5xx) — never a refusal.
        retry: (failureCount, error) => failureCount < MAX_RETRIES && toOpsError(error).isRetryable,
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10_000),
      },
      mutations: {
        // Writes are not idempotent: the agent retries deliberately.
        retry: false,
      },
    },
  });
}
