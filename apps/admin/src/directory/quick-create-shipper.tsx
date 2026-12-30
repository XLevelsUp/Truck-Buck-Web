import { type FormEvent, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";

import { Button } from "@truckbuck/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@truckbuck/ui/dialog";
import { useToast } from "@truckbuck/ui/toaster";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { CityTextField } from "@/directory/city-text-field";
import { errorMessage, normalisePhone } from "@/directory/directory-utils";
import { TextField } from "@/directory/form-bits";
import { useActiveMembership } from "@/tenant/tenant-context";

/**
 * Three fields, for a shipper on the phone: name, mobile, city. The database
 * returns the existing shipper when the number is already on file, so a
 * repeat caller never becomes a duplicate.
 */
export function QuickCreateShipperDialog({
  open,
  onOpenChange,
  initialPhone = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialPhone?: string;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(initialPhone);
  const [city, setCity] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Reset when (re)opened, during render rather than in an effect.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setName("");
      setPhone(initialPhone);
      setCity("");
      setErrors({});
    }
  }

  const create = useMutation({
    mutationFn: (input: { name: string; phone: string; city: string }) =>
      api.quickCreateShipper(membership.clientAccountId, input),
    onSuccess: async ({ shipperId, existing }) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.recordsAll(membership.clientAccountId, "shippers"),
      });
      toast({
        title: existing ? "Already on file: opened the shipper" : "Shipper created",
        variant: existing ? "default" : "success",
      });
      onOpenChange(false);
      void navigate(`/shippers/${shipperId}`);
    },
    onError: (error) => setErrors({ form: errorMessage(error) }),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    const mobile = normalisePhone(phone);
    if (name.trim().length < 2) next.name = "Enter the company or person's name";
    if (!mobile) next.phone = "Enter a 10-digit mobile number";
    if (city.trim().length < 2) next.city = "Enter the city";
    setErrors(next);
    if (Object.keys(next).length === 0 && mobile) {
      create.mutate({ name: name.trim(), phone: mobile, city: city.trim() });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">New shipper</DialogTitle>
          <DialogDescription className="text-sm">
            Name, mobile and city are enough to start. Add GSTIN and addresses later.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" noValidate onSubmit={submit}>
          <TextField
            id="qc-name"
            label="Name"
            autoComplete="off"
            // The dialog opens for this: type straight away.
            // eslint-disable-next-line jsx-a11y/no-autofocus -- first field of a quick-create dialog
            autoFocus={!initialPhone}
            value={name}
            error={errors.name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextField
            id="qc-phone"
            label="Mobile"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            error={errors.phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <CityTextField
            id="qc-city"
            label="City"
            autoComplete="off"
            value={city}
            error={errors.city}
            onChange={(e) => setCity(e.target.value)}
          />
          {errors.form ? (
            <p role="alert" className="text-sm text-danger">
              {errors.form}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={create.isPending}>
              Create shipper
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
