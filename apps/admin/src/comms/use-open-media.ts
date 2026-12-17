import { useMutation } from "@tanstack/react-query";

import { useToast } from "@truckbuck/ui/toaster";

import { useConsoleApi } from "@/data/console-api-context";
import { errorMessage } from "@/directory/directory-utils";

/** Opens a private file as a blob in a new tab, so the page never frames storage. Each open is audited. */
export function useOpenFile(getLink: (id: string) => Promise<{ url: string }>) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (id: string) => {
      const { url } = await getLink(id);
      const response = await fetch(url);
      if (!response.ok) throw new Error("The file could not be downloaded");
      const href = URL.createObjectURL(await response.blob());
      window.open(href, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    },
    onError: (e) => toast({ title: errorMessage(e), variant: "danger" }),
  });
}

/** Opens a message attachment. */
export function useOpenMedia() {
  const api = useConsoleApi();
  return useOpenFile((id) => api.messageMediaUrl(id));
}
