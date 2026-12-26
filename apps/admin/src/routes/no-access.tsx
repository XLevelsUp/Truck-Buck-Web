import { Button } from "@truckbuck/ui/button";

import { useAuth } from "@/auth/auth-context";

/** Signed in, but not provisioned (or deactivated) staff. RLS shows them nothing. */
export function NoAccessPage({ email }: { email: string }) {
  const { provider } = useAuth();
  return (
    <main className="grid min-h-dvh place-items-center bg-surface-muted p-4">
      <div className="grid max-w-md gap-3 rounded-xl border bg-surface p-6">
        <h1 className="text-xl font-bold">No access yet</h1>
        <p className="text-sm text-muted-foreground">
          You are signed in as <strong className="text-foreground">{email}</strong>, but this
          account is not set up as active staff in the Ops Console. Ask your ops manager to add this
          exact email, then try again.
        </p>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => void provider.refresh()}>
            Try again
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void provider.signOut()}>
            Sign out
          </Button>
        </div>
      </div>
    </main>
  );
}
