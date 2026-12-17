import { type ReactNode, useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { ReasonSchema } from "@truckbuck/types/ops";
import { Button } from "@truckbuck/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@truckbuck/ui/dialog";

const FormSchema = z.object({ reason: ReasonSchema });
type FormValues = z.infer<typeof FormSchema>;

interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Resolves when the change is saved; a rejection keeps the dialog open. */
  onConfirm: (reason: string) => Promise<void>;
  /** Quick picks that fill the field (agents type less). */
  suggestions?: readonly string[];
}

/**
 * Asks for the reason the audit log stores with an override (status change
 * out of policy, contact reveal, role change). The database refuses the
 * change without one; this dialog collects it first.
 */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  suggestions = [],
}: ReasonDialogProps) {
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(FormSchema), defaultValues: { reason: "" } });

  useEffect(() => {
    if (open) reset({ reason: "" });
  }, [open, reset]);

  const submit = handleSubmit(async ({ reason }) => {
    try {
      await onConfirm(reason);
      onOpenChange(false);
    } catch (error) {
      setError("reason", { message: error instanceof Error ? error.message : "Could not save." });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">{title}</DialogTitle>
          <DialogDescription className="text-sm">{description}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" noValidate onSubmit={(event) => void submit(event)}>
          <div className="grid gap-1">
            <label htmlFor="reason" className="text-sm font-medium">
              Reason (saved in the audit log)
            </label>
            <textarea
              id="reason"
              rows={3}
              // The dialog exists to collect this: focus it straight away.
              // eslint-disable-next-line jsx-a11y/no-autofocus -- the reason field is the dialog's only purpose
              autoFocus
              aria-invalid={errors.reason ? true : undefined}
              aria-describedby={errors.reason ? "reason-error" : undefined}
              className="w-full rounded-md border border-border-strong bg-surface px-2 py-1.5 text-sm focus-ring aria-invalid:border-danger"
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void submit();
              }}
              {...register("reason")}
            />
            {errors.reason ? (
              <p id="reason-error" className="text-sm text-danger" role="alert">
                {errors.reason.message}
              </p>
            ) : null}
          </div>
          {suggestions.length > 0 ? (
            <div className="flex flex-wrap gap-1" aria-label="Common reasons">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="rounded-full border border-border px-2 py-0.5 text-xs focus-ring hover:bg-surface-muted"
                  onClick={() => setValue("reason", suggestion, { shouldValidate: true })}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={isSubmitting}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
