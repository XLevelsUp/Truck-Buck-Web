import { type FormEvent, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { Field } from "@truckbuck/ui/field";
import { Input } from "@truckbuck/ui/input";
import { PhoneInput } from "@truckbuck/ui/phone-input";
import { formatIndianMobile } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { PageTitle } from "@/app/layout";
import { Turnstile } from "@/components/turnstile";
import { env } from "@/env";
import { safeNext } from "@/lib/format";

const RESEND_SECONDS = 30;

export function SignInPage() {
  const api = usePortalApi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));

  const [phone, setPhone] = useState<string | null>(null);
  const [national, setNational] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const captcha = useRef<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    setError(null);
    if (!phone) {
      setError("Enter a 10-digit Indian mobile number");
      return;
    }
    if (env.VITE_TURNSTILE_SITE_KEY && !captcha.current) {
      setError("One moment: we are checking you are not a bot. Try again in a few seconds.");
      return;
    }
    setBusy(true);
    try {
      await api.sendOtp(phone, captcha.current ?? undefined);
      setSentTo(phone);
      setCode("");
      setWait(RESEND_SECONDS);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      // A token works once: get a fresh one for a resend.
      captcha.current = null;
      setCaptchaKey((k) => k + 1);
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!sentTo) return;
    setError(null);
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from the SMS");
      return;
    }
    setBusy(true);
    try {
      await api.verifyOtp(sentTo, code);
      await client.invalidateQueries();
      await navigate(next, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle title="Sign in to book">
        Use your mobile number. We send a one-time code by SMS; there is no password.
      </PageTitle>
      <Card variant="raised" padding="lg" className="max-w-md">
        {sentTo ? (
          <form onSubmit={(e) => void verify(e)} noValidate className="grid gap-4">
            <p>
              We sent a code to <strong>{formatIndianMobile(sentTo)}</strong>.{" "}
              <button
                type="button"
                className="text-link underline"
                onClick={() => {
                  setSentTo(null);
                  setError(null);
                }}
              >
                Change number
              </button>
            </p>
            <Field label="6-digit code" error={error}>
              {(control) => (
                <Input
                  {...control}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                />
              )}
            </Field>
            <Button type="submit" variant="cta" loading={busy} block>
              Verify and continue
            </Button>
            <Button
              type="button"
              variant="link"
              disabled={wait > 0 || busy}
              onClick={() => void send()}
            >
              {wait > 0 ? `Send a new code in ${wait} s` : "Send a new code"}
            </Button>
          </form>
        ) : (
          <form onSubmit={(e) => void send(e)} noValidate className="grid gap-4">
            <Field label="Mobile number" hint="We will text a code to this number." error={error}>
              {(control) => (
                <PhoneInput
                  {...control}
                  value={national}
                  onValueChange={({ national: digits, e164 }) => {
                    setNational(digits);
                    setPhone(e164);
                  }}
                />
              )}
            </Field>
            <Button type="submit" variant="cta" loading={busy} block>
              Send code
            </Button>
          </form>
        )}
        {env.VITE_TURNSTILE_SITE_KEY ? (
          <Turnstile
            key={captchaKey}
            siteKey={env.VITE_TURNSTILE_SITE_KEY}
            action="portal_otp"
            onToken={(token) => {
              captcha.current = token;
            }}
          />
        ) : null}
        <p className="text-sm text-muted-foreground">
          By continuing you agree to our{" "}
          <a className="text-link underline" href={`${env.VITE_SITE_URL}/terms`}>
            terms
          </a>{" "}
          and{" "}
          <a className="text-link underline" href={`${env.VITE_SITE_URL}/privacy`}>
            privacy notice
          </a>
          .
        </p>
      </Card>
    </>
  );
}
