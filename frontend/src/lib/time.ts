/** Display helpers. Instants are epoch milliseconds; the zone is the organization's, whatever the device is set to. */
let zone = "Asia/Kolkata";
/** Called once the server has said who is signed in, before anything shows a time. */
export const setTimeZone = (timeZone: string) => { zone = timeZone; };
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

const formats = new Map<string, Intl.DateTimeFormat>();

function clock(name: string, locale: string, options: Intl.DateTimeFormatOptions, at: number, timeZone: string) {
  const key = `${name} ${timeZone}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    formats.set(key, format);
  }
  // Some engines separate AM and PM with a narrow no-break space, others with a plain one.
  return format.format(at).replace(/\s/g, "\u00a0");
}

/** 1:30 PM, for reading. */
export const formatTime = (at: number, timeZone = zone) =>
  clock("time", "en-US", { hour: "numeric", minute: "2-digit" }, at, timeZone);

/** 1 PM, for axes. */
export const formatHour = (at: number, timeZone = zone) => clock("hour", "en-US", { hour: "numeric" }, at, timeZone);

/** 13:30, the value format of time inputs. */
export const toWallTime = (at: number, timeZone = zone) =>
  clock("wall", "en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, at, timeZone);

export function formatDate(at: number, timeZone = zone) {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone }).format(at);
}

/** The calendar date where the organization is, as YYYY-MM-DD. */
export const dateHere = (at = Date.now(), timeZone = zone) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** 8 h 00 m. Whole minutes, rounded down, as the server counts them. */
export function formatDuration(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / MINUTE));
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min` : `${hours} h ${String(minutes % 60).padStart(2, "0")} m`;
}

/** 3:12:40, for the running timer. */
export function formatTimer(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

export function zoneOffset(at: number, timeZone = zone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - at;
}

/** Turns a wall-clock time on a date in the organization's zone into an instant. */
export function wallTimeToInstant(date: string, time: string, timeZone = zone) {
  const asUtc = Date.parse(`${date}T${time}:00Z`);
  const firstGuess = asUtc - zoneOffset(asUtc, timeZone);
  return asUtc - zoneOffset(firstGuess, timeZone);
}

/**
 * Resolves ordered wall times on one shift. A time earlier than the one before it
 * belongs to the next calendar day, which is how overnight shifts read.
 */
export function resolveShiftTimes(date: string, times: readonly string[], timeZone = zone) {
  let previous = -Infinity;
  let dayShift = 0;
  return times.map((time) => {
    const at = () => {
      const shifted = new Date(Date.parse(`${date}T00:00:00Z`) + dayShift * 24 * HOUR).toISOString().slice(0, 10);
      return wallTimeToInstant(shifted, time, timeZone);
    };
    let instant = at();
    if (instant < previous) {
      dayShift += 1;
      instant = at();
    }
    previous = instant;
    return instant;
  });
}

/** "30 Dec 2026" for a calendar date, which has no time zone of its own. */
export const formatCalendarDate = (date: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(Date.parse(`${date}T00:00:00Z`)).replaceAll(",", "").replace("Sept", "Sep");
