"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, CircleAlert, CircleCheck, Coffee, Clock, Hammer, Moon } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Choices } from "@/components/app/choices";
import { Failed, Loading, Nothing } from "@/components/app/states";
import { DayBand } from "@/components/day-band/day-band";
import { HourAxis } from "@/components/day-band/hour-axis";
import { domainFor, toPercent } from "@/components/day-band/scale";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/app/field";
import { useDay, useServerNow, withClock } from "@/features/attendance/api";
import { progressOf, segmentsOf, toEvents, totalOf, type Progress } from "@/features/attendance/day";
import { DayEvidence, shiftRange } from "@/features/attendance/day-parts";
import { cn } from "@/lib/cn";
import { formatDate, formatDuration, formatTime, MINUTE } from "@/lib/time";
import { api, call, messageOf, type Live } from "@/services/api/client";

type Group = "working" | "lunch" | "waiting" | "finished" | "off";
const GROUPS: Record<Group, { label: string; icon: typeof Clock }> = {
  working: { label: "Working", icon: Hammer },
  lunch: { label: "On lunch", icon: Coffee },
  waiting: { label: "Not started", icon: Clock },
  finished: { label: "Finished", icon: CircleCheck },
  off: { label: "Off today", icon: Moon },
};
const GROUP_OF: Record<Progress, Group> = {
  NOT_STARTED: "waiting", WORKING_MORNING: "working", ON_LUNCH: "lunch", WORKING_AFTERNOON: "working", COMPLETED: "finished",
};

const prepare = (entry: Live["people"][number]) => ({
  id: entry.person.id, name: entry.person.fullName, role: entry.person.jobTitle ?? entry.team ?? "", dayId: entry.dayId, away: entry.away?.name ?? null, halfDay: entry.shift?.halfDay ?? null, events: toEvents(entry.recorded),
  shift: entry.shift && { ...shiftRange(entry.shift), late: entry.shift.lateGraceMinutes * MINUTE, lunch: entry.shift.plannedLunchMinutes * MINUTE },
});
type Member = ReturnType<typeof prepare>;

function concernFor({ shift, events }: Member, now: number) {
  if (!shift) return null;
  const { MORNING_CHECK_IN: started, LUNCH_CHECK_OUT: out, AFTER_LUNCH_CHECK_IN: back } = events;
  if (started === undefined) return now > shift.start + shift.late ? `No check-in, ${formatDuration(now - shift.start)} late` : null;
  if (out !== undefined && back === undefined && now - out > shift.lunch) return `Lunch is ${formatDuration(now - out - shift.lunch)} over`;
  if (started > shift.start + shift.late) return `Started ${formatDuration(started - shift.start)} late`;
  return null;
}

/** Everyone the signed-in person may see, right now. A manager gets their teams, an admin everyone. */
export function LiveView({ empty }: { empty: string }) {
  const { data, error, refetch } = useQuery({ queryKey: ["attendance", "live"], queryFn: async () => withClock(await call(api.GET("/api/v1/attendance/live"))), staleTime: 0, refetchInterval: 30_000 });
  if (!data) return error ? <Failed error={error} retry={() => refetch()} /> : <Loading>Loading today</Loading>;
  if (data.people.length === 0) return <Nothing title="Nobody here yet">{empty}</Nothing>;
  return <TeamView members={data.people.map(prepare)} clockOffset={data.clockOffset} stale={error !== null} />;
}

function TeamView({ members, clockOffset, stale }: { members: Member[]; clockOffset: number; stale: boolean }) {
  const now = useServerNow(clockOffset);
  const [filter, setFilter] = useState<Group | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const rows = members.map((member) => ({ member, group: member.shift ? GROUP_OF[progressOf(member.events, member.halfDay)] : "off" as const, concern: concernFor(member, now) }));
  const concerns = rows.filter((row) => row.concern);
  const shown = rows.filter((row) => !filter || row.group === filter);
  const shifts = members.flatMap((m) => (m.shift ? [m.shift] : []));
  const domain = shifts.length === 0 ? null : domainFor(
    { start: Math.min(...shifts.map((s) => s.start)), end: Math.max(...shifts.map((s) => s.end)) },
    members.flatMap((m) => Object.values(m.events)),
  );
  const count = (group: Group) => rows.filter((row) => row.group === group).length;
  const atWork = count("working");

  const reveal = (id: string) => {
    setFilter(null);
    setOpenId(id);
    requestAnimationFrame(() => document.getElementById(`member-${id}`)?.focus());
  };

  return (
    <div className="grid gap-8">
      <header>
        <p className="text-muted-foreground">{formatDate(now)}</p>
        <h1 className="mt-2 max-w-2xl text-3xl leading-tight font-semibold tracking-tight md:text-4xl">
          {shifts.length === 0 ? "Nobody has a shift today" : `${atWork} of ${shifts.length} working right now`}
        </h1>
        {stale && <p role="alert" className="mt-3 text-warning">Not updating. Check your connection.</p>}
      </header>

      {concerns.length > 0 && (
        <Card role="region" aria-labelledby="attention">
          <CardHeader><CardTitle id="attention">Needs attention</CardTitle></CardHeader>
          <CardContent>
          <ul className="divide-y">
            {concerns.map(({ member, concern }) => (
              <li key={member.id} className="flex min-h-14 items-center gap-4 py-2">
                <CircleAlert className="size-5 shrink-0 text-warning" aria-hidden />
                <span className="flex flex-1 flex-col md:flex-row md:gap-4">
                  <span className="font-medium">{member.name}</span>
                  <span className="text-warning">{concern}</span>
                </span>
                <Button variant="outline" size="sm" onClick={() => reveal(member.id)}>Show day<span className="sr-only"> for {member.name}</span></Button>
              </li>
            ))}
          </ul>
          </CardContent>
        </Card>
      )}

      <section aria-labelledby="live">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="live" className="text-lg font-semibold">Today, live</h2>
          <Choices label="Filter by status" value={filter ?? "all"} onChange={(next) => setFilter(next === "all" ? null : next)}
            options={Object.fromEntries([["all", `Everyone ${members.length}`], ...(Object.keys(GROUPS) as Group[]).filter((g) => count(g) > 0).map((group) => [group, `${GROUPS[group].label} ${count(group)}`])]) as Record<Group | "all", string>} />
        </div>

        <div className="mt-6 hidden grid-cols-[11rem_1fr_11rem] gap-6 md:grid">
          {domain && <HourAxis domain={domain} className="col-start-2" />}
        </div>
        <ul className="mt-3 divide-y divide-border md:mt-0 md:divide-y-0">
          {shown.map(({ member, group, concern }) => {
            const Icon = GROUPS[group].icon;
            const open = openId === member.id;
            const segments = segmentsOf(member.events, member.halfDay, now);
            const worked = formatDuration(totalOf(segments, "work"));
            return (
              <li key={member.id}>
                <button
                  type="button" id={`member-${member.id}`} aria-expanded={open} onClick={() => setOpenId(open ? null : member.id)}
                  className="grid w-full grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 rounded-lg py-3 text-left hover:bg-muted/60 md:grid-cols-[11rem_1fr_11rem] md:py-1.5"
                >
                  <span>
                    <span className="block font-medium">{member.name}</span>
                    <span className="block text-sm text-muted-foreground">{member.role}</span>
                  </span>
                  <span className="relative col-span-2 row-start-2 md:col-span-1 md:row-start-auto">
                    {domain && member.shift && <DayBand size="sm" domain={domain} shift={member.shift} segments={segments} label={`${GROUPS[group].label}, ${worked} worked`} />}
                    {domain && now >= domain.start && now <= domain.end && <span aria-hidden className="absolute -inset-y-3 hidden w-px bg-foreground/35 md:block" style={{ left: `${toPercent(now, domain)}%` }} />}
                  </span>
                  <span className={cn("flex items-center gap-2 text-sm", concern ? "text-warning" : "text-foreground")}>
                    <Icon className="size-4" aria-hidden />
                    <span className="flex-1">{group === "off" ? (member.away ?? GROUPS.off.label) : GROUPS[group].label}</span>
                    <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
                  </span>
                </button>
                {open && <MemberDay member={member} worked={worked} concern={concern} />}
              </li>
            );
          })}
        </ul>
        {domain && now >= domain.start && now <= domain.end && <p className="mt-6 hidden text-sm text-muted-foreground md:block">The vertical line is now, {formatTime(now)}.</p>}
      </section>
    </div>
  );
}

function MemberDay({ member, worked, concern }: { member: Member; worked: string; concern: string | null }) {
  const day = useDay(member.dayId);
  return (
    <div className="mb-4 rounded-xl border bg-muted/40 p-5 md:ml-[12.5rem]">
      <p className="mb-4">{member.shift ? `${worked} worked so far.` : member.away ? `${member.away} today.` : "They have no shift today."}{concern && <span className="text-warning"> {concern}.</span>}</p>
      {member.dayId && (day.data ? <DayEvidence day={day.data} /> : day.error ? <FormError>{messageOf(day.error)}</FormError> : <Loading>Loading photos</Loading>)}
    </div>
  );
}
