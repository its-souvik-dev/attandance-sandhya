"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Loading } from "@/components/app/states";
import { DayBand } from "@/components/day-band/day-band";
import { domainFor } from "@/components/day-band/scale";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/app/field";
import { CorrectionDialog, NoteDialog } from "@/features/review/dialogs";
import { cn } from "@/lib/cn";
import { formatDate, formatDuration, MINUTE } from "@/lib/time";
import { api, ApiError, call, messageOf, type DayDetail, type PastDay } from "@/services/api/client";
import { dayKey, useDay, useHistory } from "./api";
import { APPROVAL } from "./approval";
import { segmentsOf, toEvents, type DayEvents } from "./day";
import { DayEvidence, DayHistory, shiftRange } from "./day-parts";
import { toAllTimes } from "./times";

export function MyDays() {
  const history = useHistory(20);
  const [openId, setOpenId] = useState<string | null>(null);
  const days = history.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">My days</h1>
      <div className="mt-6">
        {history.error ? <div className="grid max-w-md gap-4"><FormError>{messageOf(history.error)}</FormError><Button variant="outline" onClick={() => history.refetch()}>Try again</Button></div>
          : history.isPending ? <Loading>Loading your days</Loading>
          : days.length === 0 ? <p className="text-muted-foreground">Finished days appear here, with what your reviewer decided.</p>
          : (
            <ul className="divide-y divide-border border-y border-border">
              {days.map((day) => <DayRow key={day.id} day={day} open={openId === day.id} onToggle={() => setOpenId(openId === day.id ? null : day.id)} />)}
            </ul>
          )}
        {history.hasNextPage && <Button variant="outline" className="mt-4" onClick={() => history.fetchNextPage()} disabled={history.isFetchingNextPage}>Show more</Button>}
      </div>
    </>
  );
}

function DayRow({ day, open, onToggle }: { day: PastDay; open: boolean; onToggle: () => void }) {
  const shift = shiftRange(day.shift);
  const segments = segmentsOf(toEvents(day.effective), day.halfDay);
  const total = formatDuration((day.approvedMinutes ?? day.workedMinutes) * MINUTE);
  const status = APPROVAL[day.approval];
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle} className="grid min-h-16 w-full grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 py-3 text-left hover:bg-muted/60 md:grid-cols-[13rem_1fr_6rem_11rem] md:px-3">
        <span className="font-medium">{formatDate(shift.start)}</span>
        <DayBand size="xs" shift={shift} segments={segments} label={`${total} worked`} domain={domainFor(shift, segments.flatMap((s) => [s.start, s.end]))} className="col-span-2 row-start-2 md:col-span-1 md:row-start-auto" />
        <span className="hidden text-right tabular-nums md:block">{total}</span>
        <span className={cn("flex items-center justify-end gap-2 text-sm", status.tone)}>
          <status.icon className="size-4" aria-hidden />{status.label}
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open && <OwnDay id={day.id} />}
    </li>
  );
}

function OwnDay({ id }: { id: string }) {
  const { data: day, error } = useDay(id);
  if (!day) return <div className="pb-5">{error ? <FormError>{messageOf(error)}</FormError> : <Loading>Loading</Loading>}</div>;
  return <OwnDayBody day={day} />;
}

function OwnDayBody({ day }: { day: DayDetail }) {
  const client = useQueryClient();
  const [dialog, setDialog] = useState<"reply" | "correct" | null>(null);
  const params = { path: { id: day.id } };
  const act = useMutation({
    mutationFn: (input: { note: string; times?: DayEvents }) => call(input.times
      ? api.POST("/api/v1/attendance/days/{id}/request-correction", { params, body: { version: day.version, note: input.note, times: toAllTimes(input.times) } })
      : api.POST("/api/v1/attendance/days/{id}/reply", { params, body: { version: day.version, note: input.note } })),
    onSuccess: (updated) => { client.setQueryData(dayKey(day.id), updated); setDialog(null); },
    onError: (error) => { if (error instanceof ApiError && error.code === "CHANGED") void client.invalidateQueries({ queryKey: dayKey(day.id) }); },
    onSettled: () => client.invalidateQueries({ queryKey: ["attendance", "history"] }),
  });
  const openDialog = (kind: "reply" | "correct") => { act.reset(); setDialog(kind); };
  const shared = { pending: act.isPending, error: act.error && messageOf(act.error), onClose: () => setDialog(null) };
  return (
    <div className="grid gap-8 pt-2 pb-8 md:px-3">
      <div><DayEvidence day={day} /></div>
      {day.flags.length > 0 && <p className="text-warning">{day.flags.join(". ")}.</p>}
      <section aria-label="History"><h2 className="font-medium">History</h2><DayHistory day={day} /></section>
      {day.approval !== "APPROVED" && (
        <div className="flex flex-wrap gap-2">
          {day.approval === "CLARIFICATION" && <Button onClick={() => openDialog("reply")}>Reply</Button>}
          <Button variant="outline" onClick={() => openDialog("correct")}>Ask for a correction</Button>
        </div>
      )}
      {dialog === "reply" && <NoteDialog kind="reply" title="Reply to your reviewer" description={day.history.findLast((h) => h.kind === "ASKED")?.note ?? ""} onSave={(note) => act.mutate({ note })} {...shared} />}
      {dialog === "correct" && (
        <CorrectionDialog title="Ask for a correction" description="Enter the times as they really were. An admin checks them; your recorded times and photos are kept." action="Send request"
          item={{ workDate: day.workDate, halfDay: day.halfDay, effective: toEvents(day.effective), suggested: day.requested && toEvents(day.requested) }} onSave={(times, note) => act.mutate({ note, times })} {...shared} />
      )}
    </div>
  );
}
