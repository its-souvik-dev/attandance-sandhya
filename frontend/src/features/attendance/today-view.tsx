"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { LayoutGroup, motion, MotionConfig } from "motion/react";
import { Loading } from "@/components/app/states";
import { DayBand } from "@/components/day-band/day-band";
import { HourAxis } from "@/components/day-band/hour-axis";
import { domainFor, spread, toPercent, type Range } from "@/components/day-band/scale";
import { Button } from "@/components/ui/button";
import { Photo } from "@/components/app/photo";
import type { CapturedPhoto } from "@/features/camera/camera-dialog";
import { cn } from "@/lib/cn";
import { formatDate, formatDuration, formatTime, formatTimer, MINUTE, toWallTime } from "@/lib/time";
import { useMediaQuery } from "@/lib/use-media-query";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FormError } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { useSignedIn } from "@/features/auth/gate";
import { api, ApiError, call, messageOf, type PastDay } from "@/services/api/client";
import { recordEvent, todayKey, useHistory, useServerNow, useToday, withClock } from "./api";
import { APPROVAL } from "./approval";
import { EVENT_COPY, EVENT_ORDER, eventsFor, formalName, HALF_DAY_COPY, progressOf, segmentsOf, toEvents, totalOf, type DayEvents, type EventType } from "./day";
import { shiftRange } from "./day-parts";

const CameraDialog = dynamic(() => import("@/features/camera/camera-dialog").then((m) => m.CameraDialog), { ssr: false });

const PIN = 44;

type Loaded = NonNullable<ReturnType<typeof useToday>["data"]>;

/** The signed-in person's own working day. `daysHref` is where their earlier days live in their panel. */
export function MyDay({ daysHref }: { daysHref: string }) {
  const { data, error, refetch } = useToday();
  if (data) return <TodayView today={data} daysHref={daysHref} />;
  if (error) return <div className="grid max-w-md gap-4"><FormError>{messageOf(error)}</FormError><Button variant="outline" onClick={() => refetch()}>Try again</Button></div>;
  return <Loading>Loading your day</Loading>;
}

function TodayView({ today, daysHref }: { today: Loaded; daysHref: string }) {
  const me = useSignedIn();
  const client = useQueryClient();
  const now = useServerNow(today.clockOffset);
  const [recording, setRecording] = useState<EventType | null>(null);
  const [notice, setNotice] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const wide = useMediaQuery("(min-width: 768px)");
  const { shift: slot, photos } = today;
  const events = toEvents(today.recorded);
  const opensAt = slot ? Date.parse(slot.opensAt) : null;
  const waiting = opensAt !== null && now < opensAt;

  // The server decides when recording opens, so ask it again at that moment.
  const shouldBeOpen = slot !== null && today.next === null && !waiting && Object.keys(events).length === 0 && now < Date.parse(slot.closesAt);
  useEffect(() => {
    if (shouldBeOpen) void client.invalidateQueries({ queryKey: todayKey });
  }, [shouldBeOpen, client]);

  const accept = useMutation({
    mutationFn: async () => withClock(await call(api.POST("/api/v1/attendance/notice"))),
    onSuccess: (updated) => {
      client.setQueryData(todayKey, updated);
      setNotice(false);
      setRecording(updated.next);
    },
  });

  const record = async (event: EventType, photo: CapturedPhoto) => {
    try {
      client.setQueryData(todayKey, await recordEvent(event, photo));
    } catch (error) {
      if (error instanceof ApiError && error.code === "EVENT_OUT_OF_SEQUENCE") void client.invalidateQueries({ queryKey: todayKey });
      throw error;
    }
    setRecording(null);
    setAnnouncement(`${formalName(event, slot?.halfDay ?? null)} recorded.`);
    if (event === "FINAL_CHECK_OUT") void client.invalidateQueries({ queryKey: ["attendance", "history"] });
  };

  const hour = Number(toWallTime(now).slice(0, 2));
  const greeting = `${hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"}, ${me.fullName.split(" ")[0]}`;

  if (!slot) {
    return (
      <div className="grid gap-10">
        <header>
          <h1 className="text-lg font-medium">{greeting}</h1>
          <p className="text-muted-foreground">{formatDate(now)}</p>
          <p className="mt-10 text-4xl font-light tracking-tight md:text-6xl">{today.away?.kind === "HOLIDAY" ? today.away.name : today.away ? "On leave today" : "No shift today"}</p>
          <p className="mt-3 text-muted-foreground">{today.away?.kind === "HOLIDAY" ? "Today is a holiday, so there is nothing to record." : today.away ? `${today.away.name}. There is nothing to record.` : "If you should be working, ask your admin to check your shift."}</p>
        </header>
        <Earlier href={daysHref} />
      </div>
    );
  }

  const shift = shiftRange(slot);
  const { next } = today;
  const { halfDay } = slot;
  const progress = progressOf(events, halfDay);
  const segments = segmentsOf(events, halfDay, now);
  const worked = totalOf(segments, "work");
  const lunch = totalOf(segments, "lunch");
  const domain = domainFor(shift, segments.flatMap((s) => [s.start, s.end]));
  const status = {
    NOT_STARTED: now < shift.start ? `Your shift starts at ${formatTime(shift.start)}` : `Your shift started at ${formatTime(shift.start)}`,
    WORKING_MORNING: `Working since ${formatTime(events.MORNING_CHECK_IN ?? now)}`,
    ON_LUNCH: `On lunch since ${formatTime(events.LUNCH_CHECK_OUT ?? now)}. ${formatDuration(worked)} worked so far.`,
    WORKING_AFTERNOON: halfDay ? `Working since ${formatTime(events.MORNING_CHECK_IN ?? now)}` : `Back at work since ${formatTime(events.AFTER_LUNCH_CHECK_IN ?? now)}`,
    COMPLETED: halfDay ? `Finished at ${formatTime(events.FINAL_CHECK_OUT ?? now)}` : `Finished at ${formatTime(events.FINAL_CHECK_OUT ?? now)}, with ${formatDuration(lunch)} for lunch`,
  }[progress];

  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}>
      <LayoutGroup>
        <div className="grid gap-10 pb-28 md:pb-0">
          <section className="grid gap-8 md:grid-cols-[1fr_auto] md:items-end">
            <div>
              <h1 className="text-lg font-medium">{greeting}</h1>
              <p className="text-muted-foreground">{formatDate(now)}</p>
              <p className="mt-8 text-[clamp(4rem,19vw,7.5rem)] leading-none font-light tracking-[-0.045em] tabular-nums md:mt-12">
                {progress === "ON_LUNCH" ? formatTimer(lunch) : progress === "COMPLETED" ? formatDuration(worked) : formatTimer(worked)}
              </p>
              <p className="mt-3 text-lg text-muted-foreground">{status}</p>
              {halfDay && <p className="mt-1 text-muted-foreground">{HALF_DAY_COPY[halfDay]}. {halfDay === "FIRST" ? `Work starts at ${formatTime(shift.start)}.` : `Work ends at ${formatTime(shift.end)}.`}</p>}
            </div>
            <div className="fixed inset-x-0 bottom-(--dock,0px) z-10 bg-background/95 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:static md:w-72 md:bg-transparent md:p-0">
              {next ? (
                <Button variant="brand" size="xl" className="w-full md:min-h-20 md:text-xl" onClick={() => (today.noticeAccepted ? setRecording(next) : setNotice(true))}>
                  {EVENT_COPY[next].action}
                </Button>
              ) : progress === "COMPLETED" ? (
                <p className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-lg font-medium text-white md:min-h-20">
                  <Check className="size-5" aria-hidden /> Attendance completed
                </p>
              ) : (
                <p className="grid min-h-14 place-content-center rounded-xl bg-track px-6 text-center md:min-h-20">
                  {waiting ? `You can start from ${formatTime(opensAt)}` : "This day is closed. Ask for a correction in your earlier days."}
                </p>
              )}
            </div>
          </section>

          <section aria-label="Today">
            {wide && <Pins events={events} photos={photos} domain={domain} />}
            <DayBand
              size="lg" domain={domain} shift={shift} segments={segments}
              label={`Shift ${formatTime(shift.start)} to ${formatTime(shift.end)}. ${status}`}
            />
            <HourAxis domain={domain} everyHours={wide ? 1 : 2} className="mt-2" />
            <ol className="mt-8 grid gap-1 md:grid-cols-4 md:gap-6">
              {eventsFor(halfDay).map((type) => {
                const at = events[type];
                const photo = photos[type];
                return (
                  <li key={type} className="flex min-h-16 items-center gap-4 md:block">
                    {!wide && (photo ? (
                      <motion.div layoutId={`photo-${type}`} className="size-12 overflow-hidden rounded-lg">
                        <Photo src={photo} alt={`Your photo for ${EVENT_COPY[type].formal.toLowerCase()}`} className="size-full" />
                      </motion.div>
                    ) : (
                      <span aria-hidden className={cn("size-12 rounded-lg border-2 border-dashed", type === next ? "border-primary" : "border-border")} />
                    ))}
                    <span className={cn("flex-1 md:block", at === undefined && type !== next && "text-muted-foreground", type === next && "font-medium")}>
                      {at === undefined ? EVENT_COPY[type].action : EVENT_COPY[type].done}
                    </span>
                    <span className={cn("tabular-nums md:mt-1 md:block md:text-2xl", at === undefined && "text-muted-foreground")}>
                      {at === undefined ? (type === next ? "Next" : "Later") : formatTime(at)}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          <Earlier href={daysHref} />
        </div>
        <CameraDialog event={recording} now={now} onClose={() => setRecording(null)} onSubmit={record} />
        {notice && (
          <Modal title="Before your first photo" description="Each step of your day is recorded with a photo you take at that moment." onClose={() => setNotice(false)}>
            <ul className="mt-5 grid list-disc gap-2 pl-5">
              <li>The photo and the time show that you were at work.</li>
              <li>You, your manager and your company&apos;s admins can see them. Each time someone else opens your photos, it is logged.</li>
              <li>Photos are deleted after 12 months. The times stay.</li>
              <li>There is no face recognition and no location tracking.</li>
            </ul>
            <div className="mt-4"><FormError>{accept.error && messageOf(accept.error)}</FormError></div>
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setNotice(false)}>Not now</Button>
              <Button disabled={accept.isPending} onClick={() => accept.mutate()}>I understand, open camera</Button>
            </div>
          </Modal>
        )}
        <p role="status" className="sr-only">{announcement}</p>
      </LayoutGroup>
    </MotionConfig>
  );
}

function Earlier({ href }: { href: string }) {
  const { data } = useHistory(5);
  const days = data?.pages[0]?.items ?? [];
  if (days.length === 0) return null;
  const asked = days.filter((day) => day.approval === "CLARIFICATION").length;
  return (
    <section aria-labelledby="earlier" className="border-t border-border pt-8">
      <div className="flex items-center justify-between gap-4">
        <h2 id="earlier" className="text-lg font-medium">Earlier days</h2>
        <Link href={href} className="grid min-h-11 place-items-center rounded-lg px-3 text-sm font-medium text-primary hover:bg-muted">Show all</Link>
      </div>
      {asked > 0 && <p className="mt-2 text-warning">{asked === 1 ? "A reviewer asked you a question." : `Reviewers asked you ${asked} questions.`}</p>}
      <ul className="mt-3 grid gap-4">{days.map((day) => <PastDayRow key={day.id} day={day} />)}</ul>
    </section>
  );
}

export function PastDayRow({ day }: { day: PastDay }) {
  const segments = segmentsOf(toEvents(day.effective), day.halfDay);
  const shift = shiftRange(day.shift);
  const total = formatDuration((day.approvedMinutes ?? day.workedMinutes) * MINUTE);
  const status = APPROVAL[day.approval];
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 md:grid-cols-[14rem_1fr_6rem_10rem]">
      <span>{formatDate(shift.start)}</span>
      <DayBand size="xs" shift={shift} segments={segments} label={`${total} worked`} domain={domainFor(shift, segments.flatMap((s) => [s.start, s.end]))} className="col-span-2 row-start-2 md:col-span-1 md:row-start-auto" />
      <span className="hidden text-right tabular-nums md:block">{total}</span>
      <span className={cn("text-right text-sm", status.tone)}>{status.label}</span>
    </li>
  );
}

/** Photos standing at their recorded times. Close neighbours are nudged apart; the stem marks the true time. */
function Pins({ events, photos, domain }: { events: DayEvents; photos: Partial<Record<EventType, string>>; domain: Range }) {
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    if (track.current) observer.observe(track.current);
    return () => observer.disconnect();
  }, []);

  const placed = EVENT_ORDER.flatMap((type) => {
    const at = events[type];
    const src = photos[type];
    return at !== undefined && src ? [{ type, src, x: (toPercent(at, domain) / 100) * width }] : [];
  });
  const lefts = spread(placed.map((p) => Math.max(0, p.x - PIN / 2)), PIN + 6, width - PIN);
  return (
    <div ref={track} className="relative h-16">
      {width > 0 && placed.map((pin, i) => (
        <div key={pin.type}>
          <span aria-hidden className="absolute bottom-0 h-4 w-px bg-foreground" style={{ left: Math.min(pin.x, width - 1) }} />
          <motion.div layoutId={`photo-${pin.type}`} className="absolute top-0 size-11 overflow-hidden rounded-lg" style={{ left: lefts[i] }}>
            <Photo src={pin.src} alt={`Your photo for ${EVENT_COPY[pin.type].formal.toLowerCase()}`} className="size-full" />
          </motion.div>
        </div>
      ))}
    </div>
  );
}
