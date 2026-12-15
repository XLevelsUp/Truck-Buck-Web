import { type RefObject, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { Kbd } from "@/components/kbd";
import { SelectField } from "@/components/select-field";
import type { Conversation, Language, Reply } from "@/data/comms-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { TextField } from "@/directory/form-bits";
import { humanize } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

import { LANGUAGE, previewTemplate, usableTemplates } from "./comms-utils";

const FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const MAX_BYTES = 16 * 1024 * 1024;

/** One tap fills the box; the agent can still edit before sending. */
const QUICK_REPLIES: Record<Language, readonly string[]> = {
  en: [
    "Thank you. We are checking and will reply shortly.",
    "Please share the pickup place, drop place and date.",
    "Our team will call you in a few minutes.",
  ],
  hi: [
    "धन्यवाद। हम जाँच करके जल्द जवाब देंगे।",
    "कृपया पिकअप, ड्रॉप की जगह और तारीख बताएँ।",
    "हमारी टीम कुछ ही मिनटों में आपको कॉल करेगी।",
  ],
  ta: [
    "நன்றி. சரிபார்த்து விரைவில் பதில் தருகிறோம்.",
    "ஏற்றும் இடம், இறக்கும் இடம் மற்றும் தேதியை அனுப்பவும்.",
    "எங்கள் குழு சில நிமிடங்களில் உங்களை அழைக்கும்.",
  ],
};

/**
 * Writes a reply: free text and / or a file while the 24-hour window is open,
 * or a template at any time. Mount it with key={conversation.id} so a draft
 * never follows the agent to another customer.
 */
export function ReplyBox({
  conversation,
  windowOpen,
  template,
  onTemplateChange,
  textRef,
}: {
  conversation: Conversation;
  windowOpen: boolean;
  /** Writing a template rather than free text. */
  template: boolean;
  onTemplateChange: (on: boolean) => void;
  textRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const accountId = membership.clientAccountId;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [key, setKey] = useState("");
  const [language, setLanguage] = useState<Language>(conversation.language);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const withTemplate = template || !windowOpen;

  const templates = useQuery({
    queryKey: queryKeys.inboxTemplates(accountId),
    queryFn: () => api.listInboxTemplates(accountId),
    enabled: withTemplate,
    staleTime: 5 * 60_000,
  });
  const usable = usableTemplates(templates.data ?? [], membership.isSandbox);
  const keys = [...new Set(usable.map((t) => t.key))];
  const versions = usable.filter((t) => t.key === key);
  const chosen = versions.find((t) => t.language === language) ?? versions[0] ?? null;

  const known = useQuery({
    queryKey: queryKeys.templateValues(accountId, conversation.id, key, conversation.bookingId),
    queryFn: () => api.templateValues(conversation.id, key),
    enabled: withTemplate && key !== "",
  });
  const values: Record<string, string> = Object.fromEntries(
    (chosen?.variables ?? []).map((v) => [v, typed[v] ?? known.data?.[v] ?? ""]),
  );

  const send = useMutation({
    mutationFn: async (reply: Reply) => {
      const queued = await api.sendReply(accountId, conversation.id, reply);
      if (queued.status !== "queued") return { status: queued.status, error: queued.error };
      // Queued already: if sending now fails, the sender picks it up within a minute.
      const status = (await api.sendMessageNow(queued.id).catch(() => null)) ?? "queued";
      return { status, error: null };
    },
    onSuccess: async ({ status, error: held }) => {
      setText("");
      setFile(null);
      setTyped({});
      setKey("");
      if (fileRef.current) fileRef.current.value = "";
      onTemplateChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.inboxAll(accountId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.messagesAll(accountId) }),
      ]);
      if (status === "sent") toast({ title: "Sent", variant: "success" });
      else if (status === "queued") toast({ title: "Queued: it goes out within a minute" });
      else
        toast({
          title: "Not sent yet",
          description: held ?? "See the reason on the message.",
          variant: "danger",
        });
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function submit() {
    if (send.isPending) return;
    setError(null);
    if (withTemplate) {
      if (!chosen) return setError("Choose a template");
      const missing = chosen.variables.find((v) => !values[v]?.trim());
      if (missing) return setError(`Fill in "${missing.replaceAll("_", " ")}"`);
      return send.mutate({ templateKey: chosen.key, language: chosen.language, values });
    }
    if (!text.trim() && !file) return setError("Write a message");
    send.mutate({ text: text.trim() || null, file });
  }

  function pickFile(next: File | null) {
    const problem = !next
      ? null
      : !FILE_TYPES.includes(next.type)
        ? "Attach a JPG, PNG or PDF"
        : next.size > MAX_BYTES
          ? "The file is over 16 MB"
          : null;
    setError(problem);
    setFile(problem ? null : next);
    if (problem && fileRef.current) fileRef.current.value = "";
  }

  return (
    <form
      aria-label="Reply"
      className="grid gap-2 border-t p-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {withTemplate ? (
        <>
          {!windowOpen ? (
            <p className="text-sm text-muted-foreground">
              More than 24 hours since their last message, so WhatsApp only allows a template.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SelectField
              aria-label="Template"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setTyped({});
                setError(null);
              }}
            >
              <option value="">Choose a template</option>
              {keys.map((k) => (
                <option key={k} value={k}>
                  {humanize(k)}
                </option>
              ))}
            </SelectField>
            {versions.length > 0 ? (
              <SelectField
                aria-label="Template language"
                value={chosen?.language ?? language}
                onChange={(e) => setLanguage(e.target.value as Language)}
              >
                {versions.map((t) => (
                  <option key={t.language} value={t.language}>
                    {LANGUAGE[t.language]}
                  </option>
                ))}
              </SelectField>
            ) : null}
          </div>
          {templates.isError ? (
            <p className="text-sm text-danger">{errorMessage(templates.error)}</p>
          ) : templates.isSuccess && keys.length === 0 ? (
            <p className="text-sm text-muted-foreground">No approved templates yet.</p>
          ) : null}
          {chosen ? (
            <div className="max-h-56 overflow-y-auto">
              <div className="grid grid-cols-2 gap-2">
                {chosen.variables.map((v) => (
                  <TextField
                    key={v}
                    id={`value-${v}`}
                    label={humanize(v)}
                    value={values[v] ?? ""}
                    onChange={(e) => {
                      const { value } = e.target;
                      setTyped((t) => ({ ...t, [v]: value }));
                    }}
                  />
                ))}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Preview</p>
              <p
                data-testid="template-preview"
                className="rounded-md border bg-surface-muted p-2 text-sm whitespace-pre-wrap"
              >
                {previewTemplate(chosen.body, values)}
              </p>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Quick replies">
            {QUICK_REPLIES[conversation.language].map((q) => (
              <button
                key={q}
                type="button"
                title={q}
                className="max-w-48 truncate rounded-full border border-border px-2 py-0.5 text-xs focus-ring hover:bg-surface-muted"
                onClick={() => {
                  setText(q);
                  textRef.current?.focus();
                }}
              >
                {q}
              </button>
            ))}
          </div>
          <textarea
            ref={textRef}
            aria-label="Your reply"
            rows={3}
            maxLength={4096}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") e.currentTarget.blur();
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                submit();
              }
            }}
            className="w-full resize-none rounded-md border border-border-strong bg-surface px-2 py-1.5 text-sm focus-ring"
          />
        </>
      )}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" loading={send.isPending}>
          Send <Kbd keys="mod+Enter" className="ml-1" />
        </Button>
        {windowOpen ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setError(null);
              onTemplateChange(!template);
            }}
          >
            {template ? "Write freely" : "Use a template"}
          </Button>
        ) : null}
        {withTemplate ? null : (
          <input
            ref={fileRef}
            type="file"
            aria-label="Attach a photo or PDF"
            accept={FILE_TYPES.join(",")}
            className="max-w-64 text-xs"
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
          />
        )}
      </div>
    </form>
  );
}
