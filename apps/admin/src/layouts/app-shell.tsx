import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router";

import { roleLabel } from "@truckbuck/types/ops";
import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { Logo } from "@truckbuck/ui/logo";
import { useToast } from "@truckbuck/ui/toaster";

import { useAuth } from "@/auth/auth-context";
import { CallBar } from "@/calls/call-bar";
import { CommandPalette } from "@/command/command-palette";
import { ShortcutsDialog } from "@/command/shortcuts-dialog";
import { Kbd } from "@/components/kbd";
import { SelectField } from "@/components/select-field";
import { env } from "@/env";
import { useIdleTimeout } from "@/hooks/use-idle-timeout";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { formatClockIST } from "@/lib/format";
import { visibleNavItems } from "@/lib/nav";
import { applyTheme, nextTheme, readTheme, type ThemePreference } from "@/lib/theme";
import { NotificationBell } from "@/notifications/notification-bell";
import { StatusSelect } from "@/notifications/status-select";
import { useAccount, useActiveMembership } from "@/tenant/tenant-context";

const THEME_LABEL: Record<ThemePreference, string> = {
  system: "Auto",
  light: "Light",
  dark: "Dark",
};

const COLLAPSE_KEY = "tb.ops.nav-collapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Dense shell for a 1366×768 BPO desktop: a collapsible module sidebar, a
 * 44px top bar (search, New booking, status, alerts), the rest for data.
 * Every page is keyboard-reachable; idle sessions sign out.
 */
export function AppShell() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>(readTheme);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const membership = useActiveMembership();
  const { provider } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const canBook = usePermission("bookings.create");

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      // Storage blocked: the choice lasts for this tab.
    }
  }, [collapsed]);

  useIdleTimeout(
    membership.idleTimeoutMinutes,
    () => void provider.signOut("idle_timeout"),
    () =>
      toast({
        title: "Signing out in 1 minute",
        description: "No activity on this desk. Move the mouse or press a key to stay signed in.",
      }),
  );

  const pages = visibleNavItems(membership.permissions);
  const dialogsOpen = paletteOpen || shortcutsOpen;

  useHotkeys(
    {
      "mod+k": () => setPaletteOpen(true),
      "/": () => setPaletteOpen(true),
      "?": () => setShortcutsOpen(true),
      ...(canBook ? { n: () => void navigate("/bookings/new") } : {}),
      ...Object.fromEntries(pages.map((item) => [item.shortcut, () => void navigate(item.to)])),
    },
    !dialogsOpen,
  );

  return (
    <div
      className={cn(
        "grid h-dvh grid-cols-1 grid-rows-[auto_1fr] md:grid-rows-1",
        collapsed ? "md:grid-cols-[3.25rem_1fr]" : "md:grid-cols-[11rem_1fr]",
      )}
    >
      <a
        href="#main"
        className="rounded sr-only z-modal bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <aside className="flex min-h-0 flex-col border-b bg-surface md:border-r md:border-b-0">
        <div className="flex h-11 items-center gap-2 border-b px-2.5 text-sm font-bold">
          <Logo variant="mark" title={collapsed ? "TruckBuck Ops Console" : ""} className="h-5" />
          {collapsed ? null : "Ops Console"}
        </div>
        <nav aria-label="Main" className="min-h-0 overflow-y-auto p-1.5">
          <ul className="flex gap-0.5 overflow-x-auto md:flex-col">
            {pages.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end ?? false}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center justify-between gap-2 rounded-md px-2 py-1 text-sm font-medium whitespace-nowrap focus-ring hover:bg-surface-muted",
                      isActive && "bg-primary-soft text-primary-soft-foreground",
                      item.comingIn && "text-muted-foreground",
                    )
                  }
                >
                  {collapsed ? (
                    <span aria-label={item.label}>{item.short}</span>
                  ) : (
                    <>
                      {item.label}
                      <Kbd
                        keys={item.shortcut}
                        className="hidden md:inline-flex"
                        aria-hidden="true"
                      />
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-auto hidden gap-1 border-t p-1.5 text-xs text-muted-foreground md:grid">
          <button
            type="button"
            className="rounded flex w-full items-center justify-between px-1 py-0.5 focus-ring hover:bg-surface-muted"
            onClick={() => setShortcutsOpen(true)}
          >
            {collapsed ? "?" : "Shortcuts"} {collapsed ? null : <Kbd keys="?" />}
          </button>
          <button
            type="button"
            className="rounded px-1 py-0.5 text-left focus-ring hover:bg-surface-muted"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? "»" : "« Collapse"}
          </button>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-col">
        <TopBar
          onSearch={() => setPaletteOpen(true)}
          theme={theme}
          onToggleTheme={() => setTheme(nextTheme)}
          canBook={canBook}
        />
        <CallBar />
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
  canBook,
}: {
  onSearch: () => void;
  theme: ThemePreference;
  onToggleTheme: () => void;
  canBook: boolean;
}) {
  const { provider } = useAuth();
  const { memberships, setAccount } = useAccount();
  const membership = useActiveMembership();
  const navigate = useNavigate();

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b bg-surface px-3">
      <button
        type="button"
        onClick={onSearch}
        className="flex h-8 w-full max-w-xs min-w-28 items-center justify-between gap-2 rounded-md border border-border-strong bg-background px-2 text-sm text-muted-foreground focus-ring hover:bg-surface-muted"
      >
        <span className="truncate">Search phone, name, booking…</span>
        <Kbd keys="mod+k" />
      </button>
      {canBook ? (
        <Button size="sm" className="min-h-8 px-2" onClick={() => void navigate("/bookings/new")}>
          New booking <Kbd keys="n" />
        </Button>
      ) : null}

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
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
          <span className="hidden text-sm font-medium whitespace-nowrap xl:inline">
            {membership.accountName}
          </span>
        )}
        {membership.isSandbox ? <Badge variant="warning">Sandbox</Badge> : null}
        {env.VITE_APP_ENV === "production" ? null : (
          <Badge variant="neutral" className="hidden xl:inline-flex">
            {env.VITE_APP_ENV}
          </Badge>
        )}
        <IstClock />
        <StatusSelect />
        <NotificationBell />
        <Button
          variant="ghost"
          size="sm"
          className="min-h-8 px-2"
          aria-label={`Theme: ${THEME_LABEL[theme]}`}
          onClick={onToggleTheme}
        >
          {THEME_LABEL[theme]}
        </Button>
        <span className="hidden text-right text-xs leading-tight md:block">
          <span className="block max-w-32 truncate font-medium">{membership.fullName}</span>
          <span className="block text-muted-foreground" data-testid="current-role">
            {roleLabel(membership.roleKey, membership.roleName)}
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
      className="hidden font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums xl:inline"
      title="India Standard Time"
    >
      {formatClockIST(now)} IST
    </time>
  );
}
