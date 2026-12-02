import { useMutation, useQuery } from "@tanstack/react-query";

import { useToast } from "@truckbuck/ui/toaster";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";

export function useDocumentTypes() {
  const api = useConsoleApi();
  return useQuery({
    queryKey: queryKeys.documentTypes(),
    queryFn: () => api.listDocumentTypes(),
    staleTime: 60 * 60_000,
  });
}

/** Opens a document through the audited 10-minute signed URL. */
export function useOpenDocument() {
  const api = useConsoleApi();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (documentId: string) => api.openDocument(documentId),
    onSuccess: ({ url }) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    onError: (error) =>
      toast({ title: "Could not open", description: errorMessage(error), variant: "danger" }),
  });
}
