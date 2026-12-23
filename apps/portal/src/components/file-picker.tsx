import { useRef, useState } from "react";

import { Button } from "@truckbuck/ui/button";
import type { FieldControlProps } from "@truckbuck/ui/field";

import { UPLOAD_TYPES } from "@/lib/owner-format";
import { shrinkPhoto } from "@/lib/photo";

/** Pick a file, or take a photo of the paper. Large photos are made smaller first. */
export function FilePicker({
  control,
  multiple = false,
  onFiles,
}: {
  control: FieldControlProps;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  async function take(list: FileList | null, add: boolean) {
    const picked = Array.from(list ?? []);
    // The camera was closed without a photo: keep what was there.
    if (add && picked.length === 0) return;
    setBusy(true);
    // Nothing old can be sent while the new photo is being made ready.
    onFiles([]);
    const ready = await Promise.all(picked.map(shrinkPhoto));
    const next = add && multiple ? [...files, ...ready] : ready;
    setFiles(next);
    onFiles(next);
    setBusy(false);
  }

  return (
    <div className="grid justify-items-start gap-2">
      <input
        {...control}
        type="file"
        multiple={multiple}
        accept={UPLOAD_TYPES.join(",")}
        className="max-w-full text-sm"
        disabled={busy}
        onChange={(e) => void take(e.target.files, false)}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid="camera"
        onChange={(e) => {
          void take(e.target.files, true);
          // The same photo name can come twice from a phone camera.
          e.target.value = "";
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() => camera.current?.click()}
      >
        Take a photo
      </Button>
      <p role="status" className="text-sm break-all text-muted-foreground">
        {busy
          ? "Getting the photo ready…"
          : files.length > 0
            ? `Ready to send: ${files.map((f) => f.name).join(", ")}`
            : null}
      </p>
    </div>
  );
}
