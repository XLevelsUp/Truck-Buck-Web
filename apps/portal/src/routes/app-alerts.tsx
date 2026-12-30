import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";

import { usePortalApi } from "@/app/api-context";
import { PageTitle } from "@/app/layout";
import { isApple, isInstalled, useInstall } from "@/lib/install";
import { alertsOn, pushSupported, turnAlertsOff, turnAlertsOn } from "@/lib/push";
import { queryKeys } from "@/lib/query-keys";

/** Put Truck Buck on the home screen, and turn alerts on for this phone. */
export function AppAlertsPage() {
  const api = usePortalApi();
  const session = useQuery({ queryKey: queryKeys.session, queryFn: () => api.isSignedIn() });
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: () => api.me(),
    enabled: session.data === true,
  });
  return (
    <>
      <PageTitle title="App and alerts">
        Keep Truck Buck on your phone and hear when something changes.
      </PageTitle>
      <div className="grid gap-8">
        <Install />
        {me.data?.company || me.data?.owner ? (
          <Alerts customer={me.data.company !== null} owner={me.data.owner !== null} />
        ) : (
          <p className="text-muted-foreground">Sign in to turn on alerts.</p>
        )}
      </div>
    </>
  );
}

function Install() {
  const install = useInstall();
  return (
    <section className="grid justify-items-start gap-3">
      <h2 className="text-xl font-bold">Truck Buck on your home screen</h2>
      {isInstalled() ? (
        <p>Truck Buck is on this phone.</p>
      ) : install ? (
        <Button onClick={install}>Install Truck Buck</Button>
      ) : isApple() ? (
        <p>
          In Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
        </p>
      ) : (
        <p>
          Open your browser&apos;s menu and tap <strong>Install app</strong> or{" "}
          <strong>Add to Home screen</strong>.
        </p>
      )}
    </section>
  );
}

function Alerts({ customer, owner }: { customer: boolean; owner: boolean }) {
  const api = usePortalApi();
  const client = useQueryClient();
  const supported = pushSupported();
  const on = useQuery({
    queryKey: queryKeys.alerts,
    queryFn: () => alertsOn(api),
    enabled: supported,
  });
  const change = useMutation({
    mutationFn: () => (on.data ? turnAlertsOff(api) : turnAlertsOn(api)),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.alerts }),
  });
  return (
    <section className="grid justify-items-start gap-3">
      <h2 className="text-xl font-bold">Alerts on this phone</h2>
      <p className="text-muted-foreground">
        {customer
          ? "We tell you when a booking is confirmed or cancelled, when a truck is assigned, at each step of the trip and when an invoice is ready. "
          : null}
        {owner
          ? "We tell you when you are offered a load, your truck is confirmed, a trip is cancelled, your POD is accepted and a payment is sent. "
          : null}
        An alert shows the booking number, never prices or addresses.
      </p>
      {!supported ? (
        <p>
          {isApple() && !isInstalled()
            ? "On an iPhone, add Truck Buck to your home screen first, then open it from there."
            : "Alerts are not available in this browser."}
        </p>
      ) : on.isPending ? (
        <p className="text-muted-foreground">Checking…</p>
      ) : (
        <>
          <p role="status">{on.data ? "Alerts are on." : "Alerts are off."}</p>
          <Button
            variant={on.data ? "secondary" : "primary"}
            loading={change.isPending}
            onClick={() => change.mutate()}
          >
            {on.data ? "Turn off alerts" : "Turn on alerts"}
          </Button>
        </>
      )}
      {change.isError ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {change.error.message}
        </p>
      ) : null}
    </section>
  );
}
