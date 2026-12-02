import { createContext, type ReactNode, use, useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/auth/auth-context";
import type { Membership } from "@/auth/auth-provider";

const STORAGE_KEY = "tb.ops.account";

interface AccountContextValue {
  /** The active membership (account + role), or null when signed out / not staff. */
  membership: Membership | null;
  memberships: readonly Membership[];
  setAccount: (clientAccountId: string) => void;
}

const AccountContext = createContext<AccountContextValue | null>(null);

function readPreferred(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * The active client account and the user's role in it. Switching account
 * drops every cached query, so data from one account can never render under
 * another. RLS enforces the same boundary in the database.
 */
export function AccountProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const queryClient = useQueryClient();
  const [preferred, setPreferred] = useState(readPreferred);

  const memberships = useMemo(
    () => (state.status === "signed_in" ? state.memberships : []),
    [state],
  );
  const membership =
    memberships.find((m) => m.clientAccountId === preferred) ?? memberships[0] ?? null;

  const setAccount = useCallback(
    (clientAccountId: string) => {
      try {
        localStorage.setItem(STORAGE_KEY, clientAccountId);
      } catch {
        // Private mode: the choice lasts for this tab only.
      }
      setPreferred(clientAccountId);
      queryClient.removeQueries();
    },
    [queryClient],
  );

  const value = useMemo(
    () => ({ membership, memberships, setAccount }),
    [membership, memberships, setAccount],
  );
  return <AccountContext value={value}>{children}</AccountContext>;
}

export function useAccount(): AccountContextValue {
  const context = use(AccountContext);
  if (!context) throw new Error("useAccount() must be used inside <AccountProvider>.");
  return context;
}

/** For screens inside the guarded shell, where a membership always exists. */
export function useActiveMembership(): Membership {
  const { membership } = useAccount();
  if (!membership) throw new Error("No active membership: render inside <RequireAuth>.");
  return membership;
}
