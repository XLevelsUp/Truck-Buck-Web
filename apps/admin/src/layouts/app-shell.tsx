import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router";

import { can, STAFF_ROLE_LABELS } from "@truckbuck/types/ops";
import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";

import { useAuth } from "@/auth/auth-context";
import { CommandPalette } from "@/command/command-palette";
import { ShortcutsDialog } from "@/command/shortcuts-dialog";
import { Kbd } from "@/components/kbd";
import { SelectField } from "@/components/select-field";
import { env } from "@/env";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { formatClockIST } from "@/lib/format";
import { navItems } from "@/lib/nav";
import { applyTheme, nextTheme, readTheme, type ThemePreference } from "@/lib/theme";
import { useAccount, useActiveMembership } from "@/tenant/tenant-context";

const THEME_LABEL: Record<ThemePreference, string> = {
  system: "Theme: system",
  light: "Theme: light",
  dark: "Theme: dark",
};

/**
 * Dense shell for a 1366×768 BPO desktop: a 12rem sidebar, a 44px top bar,
 * and the rest for data. Search (Ctrl+K) and every page are keyboard-reachable.
 */
export function AppShell() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>(readTheme);
  const membership = useActiveMembership();
  const navigate = useNavigate();

  useEffect(() => applyTheme(theme), [theme]);

  const pages = navItems.filter(
    (item) => !item.capability || can(membership.role, item.capability),
  );
  const dialogsOpen = paletteOpen || shortcutsOpen;

  useHotkeys(
    {
      "mod+k": () => setPaletteOpen(true),
      "/": () => setPaletteOpen(true),
      "?": () => setShortcutsOpen(true),
      ...Object.fromEntries(pages.map((item) => [item.shortcut, () => void navigate(item.to)])),
    },
    !dialogsOpen,
  );

  return (
    <div className="grid h-dvh grid-cols-1 grid-rows-[auto_1fr] md:grid-cols-[12rem_1fr] md:grid-rows-1">
      <a
        href="#main"
        className="rounded sr-only z-modal bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <aside className="flex flex-col border-b bg-surface md:border-r md:border-b-0">
        <div className="flex h-11 items-center gap-2 border-b px-3 text-sm font-bold">
          <span
            aria-hidden="true"
            className="rounded grid size-6 place-items-center bg-primary text-[0.625rem] text-primary-foreground"
          >
            TB
          </span>
          Ops Console
        </div>
        <nav aria-label="Main" className="p-1.5">
          <ul className="flex gap-0.5 overflow-x-auto md:flex-col">
            {pages.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end ?? false}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium whitespace-nowrap focus-ring hover:bg-surface-muted",
                      isActive && "bg-primary-soft text-primary-soft-foreground",
                    )
                  }
                >
                  {item.label}
                  <Kbd keys={item.shortcut} className="hidden md:inline-flex" aria-hidden="true" />
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-auto hidden border-t p-2 text-xs text-muted-foreground md:block">
          <button
            type="button"
            className="rounded flex w-full items-center justify-between px-1 py-0.5 focus-ring hover:bg-surface-muted"
            onClick={() => setShortcutsOpen(true)}
          >
            Shortcuts <Kbd keys="?" />
          </button>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-col">
        <TopBar
          onSearch={() => setPaletteOpen(true)}
          theme={theme}
          onToggleTheme={() => setTheme(nextTheme)}
        />
        <main
          id="main"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto p-3 outline-none md:p-4"
        >
          <Outlet />
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onToggleTheme={() => setTheme(nextTheme)}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}

function TopBar({
  onSearch,
  theme,
  onToggleTheme,
}: {
  onSearch: () => void;
  theme: ThemePreference;
  onToggleTheme: () => void;
}) {
  const { provider } = useAuth();
  const { memberships, setAccount } = useAccount();
  const membership = useActiveMembership();

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b bg-surface px-3">
      <button
        type="button"
        onClick={onSearch}
        className="flex h-8 w-full max-w-sm items-center justify-between gap-2 rounded-md border border-border-strong bg-background px-2 text-sm text-muted-foreground focus-ring hover:bg-surface-muted"
      >
        Search phone, LD-number, name…
        <Kbd keys="mod+k" />
      </button>

      <div className="ml-auto flex items-center gap-2">
        {memberships.length > 1 ? (
          <>
            <label htmlFor="account" className="sr-only">
              Account
            </label>
            <SelectField
              id="account"
              value={membership.clientAccountId}
              onChange={(event) => setAccount(event.target.value)}
            >
              {memberships.map((m) => (
                <option key={m.clientAccountId} value={m.clientAccountId}>
                  {m.accountName}
                </option>
              ))}
            </SelectField>
          </>
        ) : (
          <span className="hidden text-sm font-medium md:inline">{membership.accountName}</span>
        )}
        {membership.isSandbox ? <Badge variant="warning">Sandbox</Badge> : null}
        {env.VITE_APP_ENV === "production" ? null : (
          <Badge variant="neutral" className="hidden md:inline-flex">
            {env.VITE_APP_ENV}
          </Badge>
        )}
        <IstClock />
        <Button variant="ghost" size="sm" className="min-h-8 px-2" onClick={onToggleTheme}>
          {THEME_LABEL[theme]}
        </Button>
        <span className="hidden text-right text-xs leading-tight md:block">
          <span className="block font-medium">{membership.fullName}</span>
          <span className="block text-muted-foreground" data-testid="current-role">
            {STAFF_ROLE_LABELS[membership.role]}
          </span>
        </span>
        <Button
          variant="secondary"
          size="sm"
          className="min-h-8 px-2"
          onClick={() => void provider.signOut()}
        >
          Sign out
        </Button>
      </div>
    </header>
  );
}

/** IST wall clock: agents talk to customers in IST whatever the PC's time zone. */
function IstClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time
      dateTime={now.toISOString()}
      className="hidden font-mono text-xs text-muted-foreground tabular-nums md:inline"
      title="India Standard Time"
    >
      {formatClockIST(now)} IST
    </time>
  );
}
