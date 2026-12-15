import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";

import {
  LANGUAGE,
  previewTemplate,
  sampleValues,
  TEMPLATE_LIMIT,
  templateAdvice,
} from "@/comms/comms-utils";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import type { Language, MessageChannel, Template, TemplateStep } from "@/data/comms-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { Panel, TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatAgo, humanize } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

const LANGUAGES: Language[] = ["en", "hi", "ta"];
const CHANNELS: { key: MessageChannel; label: string }[] = [
  { key: "whatsapp", label: "WhatsApp" },
  { key: "sms", label: "SMS" },
];

/** Which text is being edited: an existing template, or a gap in the grid. */
interface Slot {
  key: string;
  language: Language;
}

export function TemplatesRoute() {
  return (
    <RequirePermission anyOf={["templates.view"]}>
      <TemplatesPage />
    </RequirePermission>
  );
}

/**
 * Message texts per event and language. A text goes draft, submitted (with
 * Meta or the DLT registry), approved; a second person approves. Changing an
 * approved text leaves it in use until the change is approved.
 */
function TemplatesPage() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const canEdit = usePermission("templates.edit");
  const [channel, setChannel] = useState<MessageChannel>("whatsapp");
  const [slot, setSlot] = useState<Slot | null>(null);
  const [newKey, setNewKey] = useState("");
  const [newError, setNewError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: queryKeys.templates(clientAccountId),
    queryFn: () => api.listTemplates(clientAccountId),
  });
  const all = query.data ?? [];
  // Every event shows in both channels, so missing SMS texts are visible too.
  const keys = [...new Set([...all.map((t) => t.key), ...(slot ? [slot.key] : [])])].sort();
  const find = (key: string, language: Language) =>
    all.find((t) => t.key === key && t.language === language && t.channel === channel) ?? null;
  const selected = slot ? find(slot.key, slot.language) : null;

  return (
    <>
      <PageHeader
        title="Message templates"
        description="Texts sent on WhatsApp and SMS. Real WhatsApp messages go only with approved templates."
        actions={
          <Link to="/settings" className="text-sm text-link underline">
            All settings
          </Link>
        }
      />
      <div role="tablist" aria-label="Channel" className="mb-3 flex flex-wrap gap-1">
        {CHANNELS.map((c) => (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={channel === c.key}
            onClick={() => setChannel(c.key)}
            className="rounded-md border px-3 py-1 text-sm focus-ring aria-selected:border-primary aria-selected:bg-primary-soft aria-selected:text-primary-soft-foreground"
          >
            {c.label}
          </button>
        ))}
      </div>
      {query.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(query.error)}
        </p>
      ) : query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_26rem]">
          <div className="overflow-x-auto rounded-lg border bg-surface">
            <table className="w-full text-sm" aria-label="Templates">
              <thead className="bg-surface-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Message</th>
                  {LANGUAGES.map((l) => (
                    <th key={l} className="px-2 py-1.5 font-medium">
                      {LANGUAGE[l]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {keys.map((key) => (
                  <tr key={key} className="border-t">
                    <th scope="row" className="px-2 py-1 text-left font-medium">
                      {humanize(key)}
                    </th>
                    {LANGUAGES.map((l) => {
                      const t = find(key, l);
                      const isOpen = slot?.key === key && slot.language === l;
                      return (
                        <td key={l} className="px-1 py-1">
                          <button
                            type="button"
                            aria-label={`${humanize(key)}, ${LANGUAGE[l]}: ${t ? humanize(t.status) : "missing"}`}
                            aria-current={isOpen ? "true" : undefined}
                            onClick={() => setSlot({ key, language: l })}
                            className={cn(
                              "flex flex-wrap items-center gap-1 rounded-md px-1 py-0.5 focus-ring hover:bg-surface-muted",
                              isOpen && "bg-primary-soft",
                            )}
                          >
                            {t ? (
                              <StatusBadge status={t.status} />
                            ) : (
                              <span className="text-xs text-danger">Missing</span>
                            )}
                            {t?.proposed ? (
                              <span className="text-xs text-muted-foreground">+ change</span>
                            ) : null}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3">
            {slot ? (
              <TemplateEditor
                // A new slot, or a saved change, starts a fresh form.
                key={`${channel}:${slot.key}:${slot.language}:${selected?.updatedAt ?? "new"}`}
                channel={channel}
                slot={slot}
                template={selected}
                canEdit={canEdit}
              />
            ) : (
              <p className="rounded-lg border bg-surface p-3 text-sm text-muted-foreground">
                Choose a message and language to see its text.
              </p>
            )}
            {canEdit ? (
              <Panel title="New message" id="new-template">
                <form
                  className="grid gap-2"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    const key = newKey
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, "_")
                      .replace(/^_+|_+$/g, "");
                    if (!/^[a-z][a-z0-9_]{2,60}$/.test(key))
                      return setNewError("Use 3 or more letters, starting with a letter");
                    setNewError(null);
                    setSlot({ key, language: "en" });
                    setNewKey("");
                  }}
                >
                  <TextField
                    id="new-template-name"
                    label="Name"
                    placeholder="e.g. Payment reminder"
                    hint="For replies agents send from the inbox."
                    error={newError ?? undefined}
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    className="justify-self-start"
                  >
                    Write the text
                  </Button>
                </form>
              </Panel>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}

const ASK: Record<
  "rejected" | "discard" | "disabled" | "enabled",
  { title: string; description: string; confirm: string; suggestions: string[] }
> = {
  rejected: {
    title: "Mark as rejected",
    description: "What Meta or the DLT registry said, so the text can be fixed.",
    confirm: "Mark rejected",
    suggestions: ["Looks like marketing", "Values in the wrong place", "Language mismatch"],
  },
  discard: {
    title: "Drop this change",
    description: "The approved text stays in use.",
    confirm: "Drop change",
    suggestions: ["Not needed any more", "Will be rewritten"],
  },
  disabled: {
    title: "Switch this template off",
    description: "Real messages that need it will wait, with the reason shown, until it is on.",
    confirm: "Switch off",
    suggestions: ["Customers complained", "Wrong information"],
  },
  enabled: {
    title: "Switch this template on",
    description: "Messages can use it again.",
    confirm: "Switch on",
    suggestions: ["Needed again"],
  },
};

function TemplateEditor({
  channel,
  slot,
  template,
  canEdit,
}: {
  channel: MessageChannel;
  slot: Slot;
  template: Template | null;
  canEdit: boolean;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const accountId = membership.clientAccountId;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const proposed = template?.proposed ?? null;
  // What is being worked on: the change if there is one, otherwise the text itself.
  const working = proposed ?? template;
  const [body, setBody] = useState(working?.body ?? "");
  const [name, setName] = useState(working?.providerTemplate ?? "");
  const [ask, setAsk] = useState<keyof typeof ASK | null>(null);
  const [error, setError] = useState<string | null>(null);

  const limit = TEMPLATE_LIMIT[channel];
  const changed = body.trim() !== (working?.body ?? "");
  const status = working?.status ?? null;
  const wroteIt = working?.editedBy === membership.staffId;
  const advice = templateAdvice(body, channel);
  const nameLabel = channel === "sms" ? "DLT template id" : "Meta template name";

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.templatesAll(accountId) });
  const save = useMutation({
    mutationFn: () =>
      api.saveTemplate(accountId, {
        ...slot,
        channel,
        body: body.trim(),
        providerTemplate: name.trim() || null,
      }),
    onSuccess: async () => {
      toast({
        title:
          template?.status === "approved" || template?.status === "disabled"
            ? "Change saved. The approved text stays in use until this is approved."
            : "Draft saved",
        variant: "success",
      });
      await refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const step = useMutation({
    mutationFn: (to: TemplateStep) =>
      api.setTemplateStatus(
        template!.id,
        to,
        to === "approved" ? { providerTemplate: name.trim() } : undefined,
      ),
    onSuccess: async (_d, to) => {
      toast({ title: to === "approved" ? "Approved" : "Marked as submitted", variant: "success" });
      await refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Panel
      title={`${humanize(slot.key)} · ${LANGUAGE[slot.language]}`}
      id="template-editor"
      actions={status ? <StatusBadge status={status} /> : <span className="text-xs">New</span>}
    >
      <div className="grid gap-2 text-sm">
        {proposed ? (
          <div className="rounded-md border p-2">
            <p className="text-xs font-semibold text-muted-foreground">In use now</p>
            <p className="break-words whitespace-pre-wrap">{template?.body}</p>
          </div>
        ) : null}
        {working?.rejectReason ? (
          <p className="text-danger">Rejected: {working.rejectReason}</p>
        ) : null}
        <label htmlFor="template-body" className="font-medium">
          {proposed ? "Proposed text" : "Text"}
        </label>
        <textarea
          id="template-body"
          rows={6}
          value={body}
          readOnly={!canEdit}
          maxLength={limit}
          aria-describedby="template-body-hint"
          onChange={(e) => {
            setBody(e.target.value);
            setError(null);
          }}
          className="w-full rounded-md border border-border-strong bg-surface px-2 py-1.5 text-sm focus-ring"
        />
        <p id="template-body-hint" className="text-xs text-muted-foreground">
          {body.length} of {limit} characters. Values look like {"{{ref}}"}.
        </p>
        {advice.map((a) => (
          <p key={a} className="text-xs text-warning">
            {a}
          </p>
        ))}
        <div>
          <p className="text-xs text-muted-foreground">Preview with example values</p>
          <p
            data-testid="template-preview"
            className="rounded-md border bg-surface-muted p-2 break-words whitespace-pre-wrap"
          >
            {previewTemplate(body, sampleValues(body)) || "—"}
          </p>
        </div>
        <TextField
          id="template-name"
          label={nameLabel}
          hint="Needed to approve. Copy it from their dashboard."
          readOnly={!canEdit}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
        {error ? (
          <p role="alert" className="text-danger">
            {error}
          </p>
        ) : null}
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!changed || body.trim().length < 5}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              {template ? "Save change" : "Save draft"}
            </Button>
            {template && !changed && (status === "draft" || status === "rejected") ? (
              <Button
                size="sm"
                variant="secondary"
                loading={step.isPending}
                onClick={() => step.mutate("submitted")}
              >
                Mark submitted
              </Button>
            ) : null}
            {template && !changed && status === "submitted" ? (
              <>
                {wroteIt ? null : (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!name.trim()}
                    loading={step.isPending}
                    onClick={() => step.mutate("approved")}
                  >
                    Approve
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => setAsk("rejected")}>
                  Rejected
                </Button>
              </>
            ) : null}
            {proposed ? (
              <Button size="sm" variant="ghost" onClick={() => setAsk("discard")}>
                Drop change
              </Button>
            ) : null}
            {template && !proposed && template.status === "approved" ? (
              <Button size="sm" variant="ghost" onClick={() => setAsk("disabled")}>
                Switch off
              </Button>
            ) : null}
            {template && template.status === "disabled" ? (
              <Button size="sm" variant="ghost" onClick={() => setAsk("enabled")}>
                Switch on
              </Button>
            ) : null}
          </div>
        ) : null}
        {canEdit && status === "submitted" && wroteIt ? (
          <p className="text-xs text-muted-foreground">
            You wrote this text, so someone else must approve it.
          </p>
        ) : null}
        {template ? (
          <p className="text-xs text-muted-foreground">Updated {formatAgo(template.updatedAt)}</p>
        ) : null}
      </div>
      {template ? (
        <ReasonDialog
          open={ask !== null}
          onOpenChange={(o) => (o ? undefined : setAsk(null))}
          title={ask ? ASK[ask].title : ""}
          description={ask ? ASK[ask].description : ""}
          confirmLabel={ask ? ASK[ask].confirm : ""}
          suggestions={ask ? ASK[ask].suggestions : []}
          onConfirm={async (reason) => {
            if (!ask) return;
            await api.setTemplateStatus(template.id, ask, { reason });
            toast({ title: "Template updated", variant: "success" });
            await refresh();
          }}
        />
      ) : null}
    </Panel>
  );
}
