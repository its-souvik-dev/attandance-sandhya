"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormError, PasswordField, TextField } from "@/components/app/field";
import { api, call, messageOf } from "@/services/api/client";
import { destinationFor, meQuery, useMe } from "./session";

const Form = z.object({ employeeCode: z.string().trim().min(1, "Enter your employee ID"), password: z.string().min(1, "Enter your password") });

export function LoginForm() {
  const router = useRouter();
  const client = useQueryClient();
  const { data: me } = useMe();
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(Form), defaultValues: { employeeCode: "", password: "" } });
  const signIn = useMutation({
    mutationFn: async (body: z.infer<typeof Form>) => {
      await call(api.POST("/api/v1/auth/login", { body }));
      client.clear();
      return client.fetchQuery(meQuery);
    },
    onSuccess: (person) => router.replace(destinationFor(person)),
  });

  useEffect(() => {
    if (me) router.replace(destinationFor(me));
  }, [me, router]);

  return (
    <form onSubmit={handleSubmit((values) => signIn.mutate(values))} noValidate className="grid gap-5">
      <TextField label="Employee ID" autoComplete="username" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoFocus error={errors.employeeCode?.message} {...register("employeeCode")} />
      <PasswordField label="Password" autoComplete="current-password" error={errors.password?.message} {...register("password")} />
      <FormError>{signIn.error && messageOf(signIn.error)}</FormError>
      <Button type="submit" disabled={signIn.isPending || signIn.isSuccess} className="">{signIn.isPending ? "Signing in" : "Sign in"}</Button>
      <p className="text-sm text-muted-foreground">First time here, or forgot your password? Your admin gives you your employee ID and a default password.</p>
    </form>
  );
}
