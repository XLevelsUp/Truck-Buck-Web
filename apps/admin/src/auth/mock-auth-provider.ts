import type { AuthProvider, AuthState, Membership } from "./auth-provider";

/**
 * In-memory auth for unit tests. Accepts any password; the memberships are
 * whatever the test passes in. Makes no network calls.
 */
export class MockAuthProvider implements AuthProvider {
  private state: AuthState = { status: "signed_out" };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly memberships: readonly Membership[]) {}

  getState = (): AuthState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  signInWithGoogle = (): Promise<void> => this.signInAs("google.user@truckbuck.test");
  sendEmailCode = (): Promise<void> => Promise.resolve();
  verifyEmailCode = (email: string): Promise<void> => this.signInAs(email);
  signInWithPassword = (email: string): Promise<void> => this.signInAs(email);

  signOut = (): Promise<void> => {
    this.set({ status: "signed_out" });
    return Promise.resolve();
  };

  refresh = (): Promise<void> => Promise.resolve();

  private signInAs(email: string): Promise<void> {
    this.set({
      status: "signed_in",
      user: { id: "user-mock", email },
      memberships: this.memberships,
    });
    return Promise.resolve();
  }

  private set(next: AuthState): void {
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
