import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@truckbuck/ui/dialog";

import { Kbd } from "@/components/kbd";
import { SHORTCUTS } from "@/hotkeys/hotkeys";

const GROUPS = [
  "Global",
  "Go to",
  "Lists",
  "Lead",
  "Enquiries",
  "Booking desk",
  "Dispatch",
  "Trips",
] as const;

/** `?`: every shortcut, generated from the same table the handlers use. */
export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">Keyboard shortcuts</DialogTitle>
          <DialogDescription className="text-sm">
            Letter keys work when you are not typing in a field.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-2">
          {GROUPS.map((group) => (
            <section key={group} aria-labelledby={`shortcuts-${group}`}>
              <h3
                id={`shortcuts-${group}`}
                className="mb-1 text-xs font-semibold text-muted-foreground"
              >
                {group}
              </h3>
              <dl className="grid gap-1 text-sm">
                {SHORTCUTS.filter((s) => s.group === group).map((shortcut) => (
                  <div key={shortcut.keys} className="flex items-center justify-between gap-2">
                    <dt>{shortcut.label}</dt>
                    <dd>
                      <Kbd keys={shortcut.keys} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
