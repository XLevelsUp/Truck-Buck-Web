import { createContext, type ReactNode, use, useMemo, useSyncExternalStore } from "react";

import type { AuthProvider, AuthState } from "./auth-provider";

interface AuthContextValue {
  provider: AuthProvider;
  state: AuthState;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthContextProvider({
  provider,
  children,
}: {
  provider: AuthProvider;
  children: ReactNode;
}) {
  const state = useSyncExternalStore(provider.subscribe, provider.getState);
  const value = useMemo(() => ({ provider, state }), [provider, state]);
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const context = use(AuthContext);
  if (!context) throw new Error("useAuth() must be used inside <AuthContextProvider>.");
  return context;
}
