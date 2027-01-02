"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Loading, Status } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { dayKey, useDay } from "@/features/attendance/api";
import { APPROVAL } from "@/features/attendance/approval";
import { firstOutOfOrder, HALF_DAY_COPY, toEvents, type DayEvents } from "@/features/attendance/day";
import { DayEvidence, DayHistory } from "@/features/attendance/day-parts";
import { toAllTimes } from "@/features/attendance/times";
import { FoodDialog } from "@/features/people/food-dialog";
import { useSignedIn } from "@/features/auth/gate";
import { BillButton } from "@/features/payouts/bill-button";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { formatDate, formatDuration, MINUTE } from "@/lib/time";
import { api, ApiError, call, messageOf, type DayDetail, type ReviewDay } from "@/services/api/client";
import { CorrectionDialog, NoteDialog } from "./dialogs";

export type Action = { kind: "approve" } | { kind: "reject" | "ask"; note: string } | { kind: "correct"; note: string; times: DayEvents };
type DialogKind = "correct" | "reject" | "ask" | "food";

export const isComplete = (day: Pick<ReviewDay, "effective" | "halfDay">) => firstOutOfOrder(toEvents(day.effective), day.halfDay) === null;
export const isApprovable = (day: DayDetail) => (day.approval === "PENDING" || day.approval === "CLARIFICATION") && isComplete(day);

function send(day: DayDetail, action: Action) {
  const params = { path: { id: day.id } };
  const { version } = day;
  switch (action.kind) {
    case "approve": return call(api.POST("/api/v1/attendance/days/{id}/approve", { params, body: { version } }));
    case "reject": return call(api.POST("/api/v1/attendance/days/{id}/reject", { params, body: { version, note: action.note } }));
    case "ask": return call(api.POST("/api/v1/attendance/days/{id}/ask", { params, body: { version, note: action.note } }));
    case "correct": return call(api.POST("/api/v1/attendance/days/{id}/correct", { params, body: { version, note: action.note, times: toAllTimes(action.times) } }));
  }
}

/** Everything needed to decide on one day, wherever it is shown. */
export function useDayDecision(day: DayDetail | undefined, { heading = true, onDone }: { heading?: boolean; onDone?: (updated: DayDetail, action: Action["kind"]) => void } = {}) {
  const client = useQueryClient();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const act = useMutation({
    mutationFn: ({ target, action }: { target: DayDetail; action: Action }) => send(target, action),
    onSuccess: (updated, { action }) => {
      client.setQueryData(dayKey(updated.id), updated);
      setDialog(null);
      toast.success(`${updated.person.fullName}'s day ${{ approve: "approved", reject: "rejected", ask: "sent back with your question", correct: "corrected. The original times are kept" }[action.kind]}`);
      onDone?.(updated, action.kind);
    },
    onError: (error) => { if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey: ["attendance", "day"] }); },
    onSettled: () => Promise.all([...["review", "live", "records", "month"].map((part) => client.invalidateQueries({ queryKey: ["attendance", part] })), client.invalidateQueries({ queryKey: ["employees"] })]),
  });
  const run = (action: Action) => { if (day && !act.isPending) act.mutate({ target: day, action }); };
  const shared = { pending: act.isPending, error: act.error && messageOf(act.error), onClose: () => setDialog(null) };
  const panel = day && (
    <>
      <Detail day={day} heading={heading} pending={act.isPending} failure={act.error && !dialog ? messageOf(act.error) : null} onApprove={() => run({ kind: "approve" })} onOpen={(kind) => { act.reset(); setDialog(kind); }} />
      {dialog === "correct" && (
        <CorrectionDialog title={`Correct ${day.person.fullName}'s times`} description="The original times and photos are kept. Your change and reason go in the history." action="Save correction"
          item={{ workDate: day.workDate, halfDay: day.halfDay, effective: toEvents(day.effective), suggested: day.requested && toEvents(day.requested) }} onSave={(times, note) => run({ kind: "correct", times, note })} {...shared} />
      )}
      {dialog === "food" && <FoodDialog people={[day.person]} day={day} onClose={() => setDialog(null)} />}
      {dialog === "reject" && <NoteDialog kind="reject" title={`Reject ${day.person.fullName}'s day`} description="No hours are approved until the times are corrected." onSave={(note) => run({ kind: "reject", note })} {...shared} />}
      {dialog === "ask" && <NoteDialog kind="ask" title={`Ask ${day.person.fullName} a question`} description="They see it in their panel. You can still decide without a reply." onSave={(note) => run({ kind: "ask", note })} {...shared} />}
    </>
  );
  return { panel, run, reset: act.reset, dialogOpen: dialog !== null };
}

/** One day opened from a table: photos, times, history and the decision. */
export function DaySheet({ id, name, workDate, onClose }: { id: string; name: string; workDate: string; onClose: () => void }) {
  const day = useDay(id);
  const { panel } = useDayDecision(day.data, { heading: false });
  return (
    <Modal wide title={name} description={formatDate(Date.parse(`${workDate}T12:00:00Z`), "UTC")} onClose={onClose}>
      <div className="mt-6">{panel ?? (day.error ? <FormError>{messageOf(day.error)}</FormError> : <Loading>Loading the day</Loading>)}</div>
    </Modal>
  );
}

function Detail({ day, pending, failure, heading, onApprove, onOpen }: { day: DayDetail; heading: boolean; pending: boolean; failure: string | null; onApprove: () => void; onOpen: (dialog: DialogKind) => void }) {
  const mayCorrect = useSignedIn().permissions.includes("attendance.correct");
  const complete = isComplete(day);
  const undecided = day.approval === "PENDING" || day.approval === "CLARIFICATION";
  const status = APPROVAL[day.approval];
  const first = day.person.fullName.split(" ")[0];
  return (
    <div className="grid gap-8 xl:grid-cols-[1fr_17rem] xl:gap-x-8">
      <div className="min-w-0">
        {heading && <header className="mb-6">
          <h2 className="text-2xl font-semibold tracking-tight">{day.person.fullName}</h2>
          <p className="mt-1 text-muted-foreground">{[day.person.jobTitle, formatDate(Date.parse(day.shift.start))].filter(Boolean).join(", ")}</p>
        </header>}
        <DayEvidence day={day} />
      </div>

      <aside className="self-start rounded-xl border bg-card p-5 xl:col-start-2 xl:row-span-2 xl:row-start-1">
        <p className="text-3xl font-medium tracking-tight tabular-nums">{complete ? formatDuration((day.approvedMinutes ?? day.workedMinutes) * MINUTE) : "Incomplete"}</p>
        <p className="mt-2 text-muted-foreground">{day.halfDay ? HALF_DAY_COPY[day.halfDay] : `${formatDuration(day.lunchMinutes * MINUTE)} lunch`}</p>
        <p className="mt-1 flex items-center justify-between gap-2 text-muted-foreground">
          {day.foodCost === null ? "No food cost" : `${formatMoney(day.foodCost)} food`}
          <Button variant="outline" size="sm" disabled={pending} onClick={() => onOpen("food")}>{day.foodCost === null ? "Add food" : "Change"}</Button>
        </p>
        {day.flags.length > 0 && (
          <ul className="mt-4 grid gap-1.5 text-sm text-warning">
            {day.flags.map((flag) => <li key={flag} className="flex items-center gap-2"><CircleAlert className="size-4 shrink-0" aria-hidden />{flag}</li>)}
          </ul>
        )}
        {day.requested && <p className="mt-4 text-sm">{first} asked for different times. {mayCorrect ? "Open Correct times to check them." : "An admin has to check them."}</p>}
        {!undecided && <p className="mt-5"><Status tone={status.tone} className="h-7 px-3 text-sm"><status.icon aria-hidden />{status.label}</Status></p>}
        {day.approval === "APPROVED" && (
          <div className="mt-5 border-t pt-5">
            <p className="mb-2 text-sm text-muted-foreground">{day.bill ? `Payout bill, ${formatMoney(day.bill.total)}` : "No payout bill yet"}</p>
            <BillButton day={day} name={day.person.fullName} wide />
          </div>
        )}
        <div className="mt-6 grid grid-cols-2 gap-2">
          {undecided && <Button className="col-span-2 " disabled={!complete || pending} onClick={onApprove}>Approve</Button>}
          {undecided && !complete && <p className="col-span-2 text-sm text-muted-foreground">{mayCorrect ? "Correct the missing times before approving." : "An admin has to correct the missing times first."}</p>}
          {mayCorrect && day.approval !== "NOT_READY" && <Button variant="outline" className={cn("px-2 whitespace-nowrap", !undecided && "col-span-2")} disabled={pending} onClick={() => onOpen("correct")}>Correct times</Button>}
          {undecided && <Button variant="outline" className={cn("px-2 whitespace-nowrap", !mayCorrect && "col-span-2")} disabled={pending || day.approval === "CLARIFICATION"} onClick={() => onOpen("ask")}>Ask a question</Button>}
          {undecided && <Button variant="destructive" className="col-span-2" disabled={pending} onClick={() => onOpen("reject")}>Reject</Button>}
        </div>
        {day.approval === "CLARIFICATION" && <p className="mt-3 text-sm text-warning">Waiting for {first} to reply.</p>}
        <div className="mt-3"><FormError>{failure}</FormError></div>
      </aside>

      <section aria-labelledby="history" className="min-w-0 border-t border-border pt-6">
        <h3 id="history" className="text-base font-semibold">History</h3>
        <DayHistory day={day} />
      </section>
    </div>
  );
}
