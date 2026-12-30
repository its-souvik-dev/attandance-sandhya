"use client";

import { createContext, use, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ApiError, messageOf, type Me, type Panel } from "@/services/api/client";
import { setTimeZone } from "@/lib/time";
import { destinationFor, useMe } from "./session";

const MeContext = createContext<Me | null>(null);

export function useSignedIn() {
  const me = use(MeContext);
  if (!me) throw new Error("useSignedIn needs a Gate");
  return me;
}

/**
 * Sends people to the panel that is theirs. This is for convenience: the API checks
 * every request itself, so nothing is protected by this component alone.
 */
export function Gate({ allow, children }: { allow: Panel | "first-password"; children: React.ReactNode }) {
  const { data: me, error, refetch } = useMe();
  const router = useRouter();
  const path = usePathname();
  const signedOut = error instanceof ApiError && error.status === 401;
  const allowed = me && (allow === "first-password" ? me.mustChangePassword : !me.mustChangePassword && me.role.panel === allow);
  const target = signedOut ? "/login" : me && !allowed ? destinationFor(me) : null;

  useEffect(() => {
    if (target && target !== path) router.replace(target);
  }, [target, path, router]);

  if (me) setTimeZone(me.timeZone);
  if (me && allowed && !signedOut) return <MeContext value={me}>{children}</MeContext>;
  if (error && !signedOut) {
    return (
      <main className="grid min-h-dvh place-content-center justify-items-start gap-4 p-6">
        <h1 className="text-2xl font-medium">Couldn&apos;t open your panel</h1>
        <p className="text-muted-foreground">{messageOf(error)}</p>
        <Button onClick={() => refetch()}>Try again</Button>
      </main>
    );
  }
  return <p role="status" className="grid min-h-dvh place-content-center text-muted-foreground">Opening your panel</p>;
}
