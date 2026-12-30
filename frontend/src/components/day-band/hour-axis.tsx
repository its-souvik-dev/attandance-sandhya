import { formatHour } from "@/lib/time";
import { hourTicks, toPercent, type Range } from "./scale";

export function HourAxis({ domain, everyHours = 1, className }: { domain: Range; everyHours?: number; className?: string }) {
  return (
    <div aria-hidden className={className}>
      <div className="relative h-5 text-xs text-muted-foreground tabular-nums">
        {hourTicks(domain, everyHours).map((at) => {
          const left = toPercent(at, domain);
          const shift = left < 3 ? "0" : left > 97 ? "-100%" : "-50%";
          return (
            <span key={at} className="absolute" style={{ left: `${left}%`, transform: `translateX(${shift})` }}>
              {formatHour(at)}
            </span>
          );
        })}
      </div>
    </div>
  );
}
