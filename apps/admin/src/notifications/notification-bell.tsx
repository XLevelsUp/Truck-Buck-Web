import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

import { Button } from "@truckbuck/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@truckbuck/ui/sheet";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { formatAgo, formatFullIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

/**
 * Bell with the unread count and a side panel. Updates live through Supabase
 * Realtime (only the recipient's own rows are delivered: RLS applies).
 */
export function NotificationBell() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const key = queryKeys.notifications(membership.clientAccountId);

  const notifications = useQuery({
    queryKey: key,
    queryFn: () => api.listNotifications(membership.clientAccountId),
    refetchInterval: 120_000,
  });

  useEffect(
    () =>
      api.subscribeNotifications(membership.staffId, () => {
        void queryClient.invalidateQueries({ queryKey: key });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key is derived from the account id
    [api, membership.staffId, membership.clientAccountId, queryClient],
  );

  const markRead = useMutation({
    mutationFn: api.markNotificationsRead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const items = notifications.data ?? [];
  const unread = items.filter((n) => !n.readAt);

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="relative min-h-8 px-2"
        aria-label={unread.length > 0 ? `Notifications, ${unread.length} unread` : "Notifications"}
        onClick={() => setOpen(true)}
      >
        Alerts
        {unread.length > 0 ? (
          <span className="rounded-full bg-danger px-1.5 text-xs leading-5 font-bold text-danger-foreground">
            {unread.length > 9 ? "9+" : unread.length}
          </span>
        ) : null}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full max-w-sm gap-2 p-4">
          <SheetHeader>
            <SheetTitle>Notifications</SheetTitle>
            <SheetDescription>Assignments, SLA breaches and mentions.</SheetDescription>
          </SheetHeader>
          {unread.length > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              className="min-h-8 self-start"
              loading={markRead.isPending}
              onClick={() => markRead.mutate(unread.map((n) => n.id))}
            >
              Mark all read
            </Button>
          ) : null}
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <ul className="grid gap-1 overflow-y-auto" aria-label="Notifications">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="w-full rounded-md border px-2 py-1.5 text-left text-sm focus-ring hover:bg-surface-muted data-[unread=true]:border-primary"
                    data-unread={!item.readAt}
                    onClick={() => {
                      if (!item.readAt) markRead.mutate([item.id]);
                      setOpen(false);
                      if (item.link) void navigate(item.link);
                    }}
                  >
                    <span className="block font-medium">{item.title}</span>
                    {item.body ? (
                      <span className="block text-xs text-muted-foreground">{item.body}</span>
                    ) : null}
                    <time
                      dateTime={item.createdAt}
                      title={`${formatFullIST(item.createdAt)} IST`}
                      className="block text-xs text-muted-foreground"
                    >
                      {formatAgo(item.createdAt)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
