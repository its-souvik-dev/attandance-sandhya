"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Loading, Nothing, Status } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Choices } from "@/components/app/choices";
import { FormError } from "@/components/app/field";
import { NoteDialog } from "@/features/review/dialogs";
import { api, call, messageOf, type LeaveToReview } from "@/services/api/client";
import { refreshLeave, useLeaveQueue } from "./api";
import { formatDay, formatDays, formatPeriod, LEAVE_STATUS } from "./format";

type Action = { item: LeaveToReview; kind: "approve" } | { item: LeaveToReview; kind: "reject" | "revoke"; note: string };

function send({ item: { id, version }, ...action }: Action) {
  const params = { path: { id } };
  if (action.kind === "approve") return call(api.POST("/api/v1/leave/requests/{id}/approve", { params, body: { version } }));
  const body = { version, note: action.note };
  return call(action.kind === "reject" ? api.POST("/api/v1/leave/requests/{id}/reject", { params, body }) : api.POST("/api/v1/leave/requests/{id}/revoke", { params, body }));
}

export function LeaveReview() {
  const client = useQueryClient();
  const [view, setView] = useState<"open" | "decided">("open");
  const [dialog, setDialog] = useState<{ item: LeaveToReview; kind: "reject" | "revoke" } | null>(null);
  const queue = useLeaveQueue(view);
  const items = queue.data?.pages.flatMap((page) => page.items) ?? [];
  const act = useMutation({ mutationFn: send, onSuccess: (_, { kind }) => { setDialog(null); toast.success({ approve: "Leave approved", reject: "Leave rejected", revoke: "Approval withdrawn" }[kind]); }, onSettled: () => refreshLeave(client) });
  const failure = queue.error ?? (dialog ? null : act.error);
  return (
    <>
      <Choices label="Which requests" options={{ open: "To decide", decided: "Decided" }} value={view} onChange={(next) => { act.reset(); setView(next); }} />
      <div className="mt-4"><FormError>{failure && messageOf(failure)}</FormError></div>
      {queue.isPending && <Loading>Loading requests</Loading>}
      {queue.data && items.length === 0 && <Nothing title={view === "open" ? "No requests are waiting" : "Nothing decided yet"}>{view === "open" ? "New ones appear here." : "Requests you or others decided appear here."}</Nothing>}
      <ul className="grid gap-3 empty:hidden">
        {items.map((item) => <Row key={item.id} item={item} busy={act.isPending} onApprove={() => act.mutate({ item, kind: "approve" })} onDialog={(kind) => { act.reset(); setDialog({ item, kind }); }} />)}
      </ul>
      {queue.hasNextPage && <Button variant="outline" className="mt-4" disabled={queue.isFetchingNextPage} onClick={() => queue.fetchNextPage()}>Show more</Button>}
      {dialog && (
        <NoteDialog kind={dialog.kind} title={dialog.kind === "reject" ? `Reject ${dialog.item.person.fullName}'s leave` : `Withdraw approval for ${dialog.item.person.fullName}`}
          description={`${formatPeriod(dialog.item)}. They see your reason${dialog.kind === "revoke" ? ", and the days go back to their balance" : ""}.`}
          pending={act.isPending} error={act.error && messageOf(act.error)} onClose={() => setDialog(null)} onSave={(note) => act.mutate({ ...dialog, note })} />
      )}
    </>
  );
}

function Row({ item, busy, onApprove, onDialog }: { item: LeaveToReview; busy: boolean; onApprove: () => void; onDialog: (kind: "reject" | "revoke") => void }) {
  const pending = item.status === "PENDING";
  const active = pending || item.status === "APPROVED";
  return (
    <li className="grid gap-4 rounded-xl border bg-card p-5 md:grid-cols-[1fr_auto] md:items-start md:gap-8">
      <div>
        <p className="font-medium">{item.person.fullName}</p>
        <p className="text-lg">{formatPeriod(item)}</p>
        <p className="text-muted-foreground">{item.type.name}, {formatDays(item.days).toLowerCase()}{pending && item.remaining !== null && `. ${Math.max(0, item.remaining)} left in ${item.startsOn.slice(0, 4)} if approved`}</p>
        {item.note && <p className="mt-2 border-l-2 border-border pl-3">{item.note}</p>}
        {active && item.alsoAway.length > 0 && <Warning>Also away from this team: {item.alsoAway.join(", ")}</Warning>}
        {active && item.worked.length > 0 && <Warning>Attendance was recorded on {item.worked.map(formatDay).join(", ")}</Warning>}
        {!pending && <p className="mt-2 text-sm"><Status tone={LEAVE_STATUS[item.status].tone}>{LEAVE_STATUS[item.status].label}</Status>{item.decidedBy && (item.status !== "CANCELLED" || item.decisionNote) && ` by ${item.decidedBy}`}{item.decisionNote && `: ${item.decisionNote}`}</p>}
      </div>
      <div className="flex gap-2">
        {pending && <><Button disabled={busy} onClick={onApprove}>Approve</Button><Button variant="destructive" disabled={busy} onClick={() => onDialog("reject")}>Reject</Button></>}
        {item.status === "APPROVED" && <Button variant="destructive" disabled={busy} onClick={() => onDialog("revoke")}>Withdraw approval</Button>}
      </div>
    </li>
  );
}

const Warning = ({ children }: { children: React.ReactNode }) => <p className="mt-2 flex items-start gap-2 text-sm text-warning"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{children}</span></p>;
