import { DayBand } from "@/components/day-band/day-band";
import { HourAxis } from "@/components/day-band/hour-axis";
import { domainFor } from "@/components/day-band/scale";
import { Photo } from "@/components/app/photo";
import { formatDate, formatDuration, formatTime, MINUTE } from "@/lib/time";
import type { DayDetail } from "@/services/api/client";
import { HISTORY_COPY } from "./approval";
import { EVENT_ORDER, eventsFor, formalName, HALF_DAY_COPY, segmentsOf, toEvents } from "./day";

export const shiftRange = (shift: { start: string; end: string }) => ({ start: Date.parse(shift.start), end: Date.parse(shift.end) });

const changed = (day: DayDetail) => EVENT_ORDER.some((type) => day.recorded[type] !== day.effective[type]);

/** The four photos with their times, and the day drawn to scale. */
export function DayEvidence({ day }: { day: DayDetail }) {
  const [recorded, effective] = [toEvents(day.recorded), toEvents(day.effective)];
  const shift = shiftRange(day.shift);
  const domain = domainFor(shift, [...Object.values(recorded), ...Object.values(effective)]);
  const corrected = changed(day);
  return (
    <>
      <ol className="grid grid-cols-2 gap-x-3 sm:grid-cols-4 sm:gap-x-4">
        {eventsFor(day.halfDay).map((type) => {
          const [at, before, photo] = [effective[type], recorded[type], day.photos[type]];
          return (
            <li key={type} className="row-span-4 mb-4 grid grid-rows-subgrid sm:mb-0">
              {photo ? <Photo src={photo} alt={`${day.person.fullName}, ${formalName(type, day.halfDay).toLowerCase()}`} className="aspect-4/3 w-full rounded-xl" />
                : <div className="grid aspect-4/3 place-content-center rounded-xl border border-dashed border-input/50 text-sm text-muted-foreground">No photo</div>}
              <p className="mt-2 text-sm text-muted-foreground">{formalName(type, day.halfDay)}</p>
              <p className="text-xl tabular-nums">{at === undefined ? <span className="text-destructive">Missing</span> : formatTime(at)}</p>
              {at !== before && <p className="text-sm text-muted-foreground">{before === undefined ? "Not recorded originally" : `Originally ${formatTime(before)}`}</p>}
            </li>
          );
        })}
      </ol>
      <div className="mt-8">
        <DayBand domain={domain} shift={shift} segments={segmentsOf(effective, day.halfDay)} original={corrected ? segmentsOf(recorded, day.halfDay) : undefined}
          label={`${formatDuration(day.workedMinutes * MINUTE)} worked${day.halfDay ? "" : `, ${formatDuration(day.lunchMinutes * MINUTE)} lunch`}${corrected ? ". Times were corrected; the thin line shows the original." : ""}`} />
        <HourAxis domain={domain} everyHours={2} className="mt-1.5" />
        {day.halfDay && <p className="mt-2 text-sm text-muted-foreground">{HALF_DAY_COPY[day.halfDay]}</p>}
      </div>
    </>
  );
}

export function DayHistory({ day }: { day: DayDetail }) {
  const entries = [
    ...day.attempts.map((a) => ({ at: a.at, text: `${formalName(a.event, day.halfDay)} was attempted, but the photo never arrived`, note: null as string | null })),
    ...day.history.map((h) => ({ at: h.at, text: `${h.who} ${HISTORY_COPY[h.kind]}${h.minutes === null ? "" : `, ${formatDuration(h.minutes * MINUTE)}`}`, note: h.note })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (entries.length === 0) return <p className="mt-2 text-muted-foreground">Nothing has been decided yet.</p>;
  return (
    <ol className="mt-3 grid gap-4">
      {entries.map((entry, i) => (
        <li key={i}>
          <p>{entry.text}</p>
          {entry.note && <p className="mt-0.5 border-l-2 border-border pl-3">{entry.note}</p>}
          <p className="text-sm text-muted-foreground">{formatDate(Date.parse(entry.at))}, {formatTime(Date.parse(entry.at))}</p>
        </li>
      ))}
    </ol>
  );
}
