"use client";

import { Logo } from "@/components/app/logo";
import { PasswordForm } from "@/features/auth/password-form";
import { Gate, useSignedIn } from "@/features/auth/gate";
import { useSignOut } from "@/features/auth/session";

function Welcome() {
  const me = useSignedIn();
  const signOut = useSignOut();
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center gap-6 px-6 py-10">
      <Logo className="mb-4 w-48" />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {me.fullName.split(" ")[0]}</h1>
        <p className="mt-2 text-muted-foreground">Choose your own password before you start. After this, only you will know it.</p>
      </div>
      <PasswordForm first />
      <button type="button" onClick={() => signOut.mutate()} className="min-h-11 justify-self-start text-sm font-medium text-primary">Sign out</button>
    </main>
  );
}

export default function WelcomePage() {
  return <Gate allow="first-password"><Welcome /></Gate>;
}
