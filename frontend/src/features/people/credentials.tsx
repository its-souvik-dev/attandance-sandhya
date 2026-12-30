"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Shown once, straight after the admin sets a default password. The server keeps only a hash. */
export function Credentials({ employeeCode, password, onDone }: { employeeCode: string; password: string; onDone: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = () => navigator.clipboard.writeText(`Employee ID: ${employeeCode}\nDefault password: ${password}`).then(() => setCopied(true), () => setCopied(false));
  return (
    <>
      <dl className="mt-5 grid gap-4 rounded-xl bg-background p-5">
        <div><dt className="text-sm text-muted-foreground">Employee ID</dt><dd className="text-2xl tabular-nums select-all">{employeeCode}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Default password</dt><dd className="text-2xl break-all select-all">{password}</dd></div>
      </dl>
      <p className="mt-4 text-sm text-muted-foreground">Give these to them privately. The password can&apos;t be shown again, and they choose their own when they first sign in.</p>
      <p role="status" className="mt-2 min-h-5 text-sm">{copied === true ? "Copied." : copied === false ? "Copying was blocked. Select the text instead." : ""}</p>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={copy}>Copy both</Button><Button onClick={onDone}>Done</Button></div>
    </>
  );
}
