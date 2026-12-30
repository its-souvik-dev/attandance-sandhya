"use client";

import { useEffect, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { toast } from "sonner";
import { Failed, Loading, Nothing } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Choices } from "@/components/app/choices";
import { FormError } from "@/components/app/field";
import { useDay } from "@/features/attendance/api";
import { APPROVAL } from "@/features/attendance/approval";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/cn";
import { formatDate, formatDuration, MINUTE } from "@/lib/time";
import { api, call, messageOf, type ReviewDay } from "@/services/api/client";
import { isApprovable, isComplete, useDayDecision } from "./day-decision";

type View = "open" | "decided";
const PAGE = 50;
const isClean = (day: ReviewDay) => day.approval === "PENDING" && day.flags.length === 0;

export function ReviewView() {
  const client = useQueryClient();
  const [view, setView] = useState<View>("open");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState(true);

  const queue = useInfiniteQuery({
    queryKey: ["attendance", "review", view],
    queryFn: ({ pageParam }) => call(api.GET("/api/v1/attendance/review", { params: { query: { view, offset: pageParam, limit: PAGE } } })),
    initialPageParam: 0, staleTime: 0,
    getNextPageParam: (page, pages) => { const loaded = pages.length * PAGE; return loaded < page.total ? loaded : undefined; },
  });
  const items = queue.data?.pages.flatMap((page) => page.items) ?? [];
  const total = queue.data?.pages[0]?.total ?? 0;
  const index = Math.max(0, items.findIndex((item) => item.id === selectedId));
  const item = items[index];
  const day = useDay(item?.id ?? null);
  const clean = view === "open" ? items.filter(isClean) : [];

  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ["attendance", "review"] }), client.invalidateQueries({ queryKey: ["attendance", "live"] })]);
  const { panel, run, reset, dialogOpen } = useDayDecision(day.data, {
    onDone: (_, kind) => {
      if (view === "open" && (kind === "approve" || kind === "reject")) {
        const following = items[index + 1] ?? items[index - 1];
        setSelectedId(following?.id ?? null);
        setDetailOpen(false);
      }
    },
  });
  const approveClean = useMutation({
    mutationFn: () => call(api.POST("/api/v1/attendance/review/approve-clean", { body: { days: clean.map(({ id, version }) => ({ id, version })) } })),
    onSuccess: ({ approved, skipped }) => toast.success(`${approved} approved.${skipped > 0 ? ` ${skipped} changed meanwhile and still need a look.` : ""}`),
    onSettled: refresh,
  });

  const select = (id: string) => { reset(); setSelectedId(id); };

  useEffect(() => {
    if (!shortcuts || dialogOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      const key = event.key.toLowerCase();
      const target = items[Math.min(items.length - 1, Math.max(0, index + (key === "j" ? 1 : -1)))];
      if ((key === "j" || key === "k") && target) select(target.id);
      // A request for other times deserves a deliberate press on the button.
      if (key === "a" && day.data?.approval === "PENDING" && !day.data.requested && isApprovable(day.data)) run({ kind: "approve" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="lg:grid lg:grid-cols-[18rem_1fr] lg:gap-8">
      <section aria-labelledby="queue" className={cn(detailOpen && "hidden lg:block")}>
        <h1 id="queue" className="text-2xl font-semibold tracking-tight">{view === "decided" ? "Decided" : queue.data && total === 0 ? "All reviewed" : queue.data ? `${total} to review` : "Review"}</h1>
        <Choices label="Which days" className="mt-4" options={{ open: "To review", decided: "Decided" }} value={view} onChange={(option) => { reset(); setView(option); setSelectedId(null); setDetailOpen(false); }} />
        {clean.length > 0 && (
          <Button variant="outline" className="mt-4 w-full" disabled={approveClean.isPending} onClick={() => approveClean.mutate()}>Approve {clean.length} clean {clean.length === 1 ? "day" : "days"}</Button>
        )}
        <div className="mt-3"><FormError>{approveClean.error ? messageOf(approveClean.error) : queue.error && messageOf(queue.error)}</FormError></div>
        {queue.isPending && <Loading>Loading days</Loading>}
        {queue.data && items.length === 0 && <Nothing className="mt-4 py-8" title={view === "open" ? "Nothing to review" : "Nothing decided yet"}>{view === "open" ? "New days appear here when people finish work." : "Approved and rejected days appear here."}</Nothing>}
        <ul className="mt-4 grid gap-1">
          {items.map((entry) => <QueueRow key={entry.id} entry={entry} active={entry.id === item?.id} onSelect={() => { select(entry.id); setDetailOpen(true); }} />)}
        </ul>
        {queue.hasNextPage && <Button variant="outline" className="mt-4" disabled={queue.isFetchingNextPage} onClick={() => queue.fetchNextPage()}>Show more</Button>}
        {items.length > 0 && (
          <label className="mt-6 hidden items-center gap-2 text-sm text-muted-foreground lg:flex">
            <Checkbox checked={shortcuts} onCheckedChange={(on) => setShortcuts(on === true)} />
            Keyboard: J next, K previous, A approve
          </label>
        )}
      </section>

      <div className={cn("min-w-0", !detailOpen && "hidden lg:block")}>
        <Button variant="ghost" onClick={() => setDetailOpen(false)} className="mb-3 -ml-2 lg:hidden"><ArrowLeft aria-hidden />Back to queue</Button>
        {item && (panel ? panel
          : day.error ? <Failed error={day.error} retry={() => day.refetch()} /> : <Loading>Loading the day</Loading>)}
      </div>

    </div>
  );
}

function QueueRow({ entry, active, onSelect }: { entry: ReviewDay; active: boolean; onSelect: () => void }) {
  const status = APPROVAL[entry.approval];
  return (
    <li>
      <button type="button" aria-current={active || undefined} onClick={onSelect} className={cn("grid w-full grid-cols-[1fr_auto] gap-x-3 rounded-lg px-3 py-2.5 text-left", active ? "lg:bg-primary/8" : "hover:bg-muted/60")}>
        <span className="font-medium">{entry.person.fullName}</span>
        <span className="text-sm tabular-nums">{isComplete(entry) ? formatDuration((entry.approvedMinutes ?? entry.workedMinutes) * MINUTE) : "Incomplete"}</span>
        <span className="col-span-2 text-sm text-muted-foreground">{formatDate(Date.parse(entry.shift.start))}</span>
        <span className={cn("col-span-2 flex items-center gap-1.5 text-sm", entry.approval !== "PENDING" ? status.tone : entry.flags.length ? "text-warning" : "text-muted-foreground")}>
          {entry.approval === "CLARIFICATION" ? "Waiting for a reply" : entry.approval !== "PENDING" ? <><status.icon className="size-3.5" aria-hidden />{status.label}</>
            : entry.flags.length ? <><CircleAlert className="size-3.5" aria-hidden />{entry.flags[0]}{entry.flags.length > 1 && `, ${entry.flags.length - 1} more`}</> : "Nothing unusual"}
        </span>
      </button>
    </li>
  );
}
