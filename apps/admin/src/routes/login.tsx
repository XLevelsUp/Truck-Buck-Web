import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Navigate, useLocation } from "react-router";
import { z } from "zod";

import { Button } from "@truckbuck/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@truckbuck/ui/card";
import { Input } from "@truckbuck/ui/input";
import { Label } from "@truckbuck/ui/label";
import { Logo } from "@truckbuck/ui/logo";

import { useAuth } from "@/auth/auth-context";
import { env } from "@/env";

function redirectTarget(state: unknown): string {
  if (typeof state === "object" && state !== null && "from" in state) {
    const { from } = state;
    if (typeof from === "string" && from.startsWith("/") && !from.startsWith("//")) return from;
  }
  return "/";
}

const emailSchema = z.object({ email: z.email("Enter your work email") });
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });
const passwordSchema = z.object({
  email: z.email("Enter your work email"),
  password: z.string().min(8, "At least 8 characters"),
});

/**
 * Staff sign-in. Google Workspace is the default; email code and password
 * appear only when enabled by env (password: development and E2E only).
 * Signing in grants nothing by itself: access comes from a provisioned staff
 * row (see RequireAuth / NoAccessPage).
 */
export function LoginPage() {
  const { state, provider } = useAuth();
  const location = useLocation();
  const target = redirectTarget(location.state);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === "signed_in") return <Navigate to={target} replace />;

  async function run(action: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const sessionError = state.status === "signed_out" ? state.error : undefined;

  return (
    <main className="grid min-h-dvh place-items-center bg-surface-muted p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <Logo title="" className="mb-2 h-16 justify-self-start" />
          <h1 className="text-xl leading-none font-semibold tracking-tight">
            Sign in to Truck Buck Ops Console
          </h1>
          <CardDescription>
            Use your Truck Buck work account. Access is set up by your ops manager.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {error || sessionError ? (
            <p
              role="alert"
              className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground"
            >
              {error ?? sessionError}
            </p>
          ) : null}
          <Button block loading={busy} onClick={() => void run(provider.signInWithGoogle)}>
            Continue with Google
          </Button>
          {env.VITE_AUTH_EMAIL_OTP === "true" ? <EmailCodeForm run={run} busy={busy} /> : null}
          {env.VITE_AUTH_PASSWORD === "true" ? <PasswordForm run={run} busy={busy} /> : null}
        </CardContent>
      </Card>
    </main>
  );
}

type Run = (action: () => Promise<void>) => Promise<void>;

function EmailCodeForm({ run, busy }: { run: Run; busy: boolean }) {
  const { provider } = useAuth();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const emailForm = useForm({ resolver: zodResolver(emailSchema), defaultValues: { email: "" } });
  const codeForm = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: "" } });

  if (sentTo) {
    const verify = codeForm.handleSubmit(({ code }) =>
      run(() => provider.verifyEmailCode(sentTo, code)),
    );
    return (
      <form
        className="grid gap-2 border-t pt-4"
        noValidate
        onSubmit={(event) => void verify(event)}
      >
        <Label htmlFor="otp">Code sent to {sentTo}</Label>
        <Input
          id="otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          aria-invalid={codeForm.formState.errors.code ? true : undefined}
          {...codeForm.register("code")}
        />
        {codeForm.formState.errors.code ? (
          <p className="text-sm text-danger">{codeForm.formState.errors.code.message}</p>
        ) : null}
        <Button type="submit" variant="secondary" disabled={busy}>
          Verify code
        </Button>
      </form>
    );
  }

  const send = emailForm.handleSubmit(({ email }) =>
    run(async () => {
      await provider.sendEmailCode(email);
      setSentTo(email);
    }),
  );
  return (
    <form className="grid gap-2 border-t pt-4" noValidate onSubmit={(event) => void send(event)}>
      <Label htmlFor="otp-email">Or get a code by email</Label>
      <Input
        id="otp-email"
        type="email"
        autoComplete="username"
        aria-invalid={emailForm.formState.errors.email ? true : undefined}
        {...emailForm.register("email")}
      />
      {emailForm.formState.errors.email ? (
        <p className="text-sm text-danger">{emailForm.formState.errors.email.message}</p>
      ) : null}
      <Button type="submit" variant="secondary" disabled={busy}>
        Email me a code
      </Button>
    </form>
  );
}

function PasswordForm({ run, busy }: { run: Run; busy: boolean }) {
  const { provider } = useAuth();
  const form = useForm({
    resolver: zodResolver(passwordSchema),
    defaultValues: { email: "", password: "" },
  });
  const submit = form.handleSubmit(({ email, password }) =>
    run(() => provider.signInWithPassword(email, password)),
  );
  const { errors } = form.formState;
  return (
    <form className="grid gap-2 border-t pt-4" noValidate onSubmit={(event) => void submit(event)}>
      <p className="text-xs text-muted-foreground">
        Development sign-in (not available in production)
      </p>
      <Label htmlFor="email">Email</Label>
      <Input
        id="email"
        type="email"
        autoComplete="username"
        aria-invalid={errors.email ? true : undefined}
        aria-describedby={errors.email ? "email-error" : undefined}
        {...form.register("email")}
      />
      {errors.email ? (
        <p id="email-error" className="text-sm text-danger">
          {errors.email.message}
        </p>
      ) : null}
      <Label htmlFor="password">Password</Label>
      <Input
        id="password"
        type="password"
        autoComplete="current-password"
        aria-invalid={errors.password ? true : undefined}
        aria-describedby={errors.password ? "password-error" : undefined}
        {...form.register("password")}
      />
      {errors.password ? (
        <p id="password-error" className="text-sm text-danger">
          {errors.password.message}
        </p>
      ) : null}
      <Button type="submit" variant="secondary" disabled={busy}>
        Sign in with password
      </Button>
    </form>
  );
}
