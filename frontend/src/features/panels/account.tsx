"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useSignedIn } from "@/features/auth/gate";
import { PasswordForm } from "@/features/auth/password-form";
import { useSignOut } from "@/features/auth/session";

export function Account() {
  const me = useSignedIn();
  const signOut = useSignOut();
  return (
    <div className="grid max-w-xl gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{me.fullName}</h1>
        <p className="mt-1 text-muted-foreground">{[me.jobTitle, me.role.name].filter(Boolean).join(", ")}</p>
        <p className="mt-1 text-muted-foreground">Employee ID {me.employeeCode}</p>
      </header>
      <Card>
        <CardHeader><CardTitle>Change password</CardTitle></CardHeader>
        <CardContent><PasswordForm /></CardContent>
      </Card>
      <section>
        <Button variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>Sign out</Button>
      </section>
    </div>
  );
}
