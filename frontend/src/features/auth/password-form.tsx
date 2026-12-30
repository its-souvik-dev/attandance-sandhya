"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormError, PasswordField } from "@/components/app/field";
import { api, call, messageOf } from "@/services/api/client";
import { useSignedIn } from "./gate";

const Form = z.object({
  currentPassword: z.string().min(1, "Enter your current password"),
  newPassword: z.string().min(10, "Use at least 10 characters").max(128),
  repeat: z.string(),
}).refine((v) => v.newPassword === v.repeat, { path: ["repeat"], message: "The two passwords don't match" });

export function PasswordForm({ first = false, onChanged }: { first?: boolean; onChanged?: () => void }) {
  const me = useSignedIn();
  const client = useQueryClient();
  const { register, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(Form), defaultValues: { currentPassword: "", newPassword: "", repeat: "" } });
  const change = useMutation({
    mutationFn: ({ currentPassword, newPassword }: z.infer<typeof Form>) => call(api.POST("/api/v1/auth/password", { body: { currentPassword, newPassword } })),
    onSuccess: async () => {
      reset();
      onChanged?.();
      await client.invalidateQueries({ queryKey: ["me"] });
    },
  });
  return (
    <form onSubmit={handleSubmit((values) => change.mutate(values))} noValidate className="grid max-w-md gap-5">
      <input type="text" name="username" autoComplete="username" value={me.employeeCode} readOnly hidden />
      <PasswordField label={first ? "Default password from your admin" : "Current password"} autoComplete="current-password" error={errors.currentPassword?.message} {...register("currentPassword")} />
      <PasswordField label="New password" autoComplete="new-password" hint="At least 10 characters, without your employee ID" error={errors.newPassword?.message} {...register("newPassword")} />
      <PasswordField label="New password again" autoComplete="new-password" error={errors.repeat?.message} {...register("repeat")} />
      <FormError>{change.error && messageOf(change.error)}</FormError>
      {change.isSuccess && !first && <p role="status" className="text-sm text-primary">Password changed. Other devices have been signed out.</p>}
      <Button type="submit" disabled={change.isPending} className="">{first ? "Save and open my panel" : "Change password"}</Button>
    </form>
  );
}
