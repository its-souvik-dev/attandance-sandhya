import type { Segment } from "@/features/attendance/day";
import { cn } from "@/lib/cn";
import { toPercent, type Range } from "./scale";

const HEIGHT = { lg: "h-14 rounded-xl", md: "h-9 rounded-lg", sm: "h-5 rounded-md", xs: "h-2.5 rounded-sm" };

type Props = {
  domain: Range;
  shift: Range;
  segments: readonly Segment[];
  /** Original times, drawn beneath when a correction changed them. */
  original?: readonly Segment[];
  size?: keyof typeof HEIGHT;
  /** The same information in words. Required: the band is a picture. */
  label: string;
  className?: string;
};

/** A working day drawn to scale: worked time is solid, lunch is a gap, the rest of the shift is hollow. */
export function DayBand({ domain, shift, segments, original, size = "md", label, className }: Props) {
  const box = (range: Range) => {
    const left = toPercent(range.start, domain);
    return { left: `${left}%`, width: `${toPercent(range.end, domain) - left}%` };
  };
  return (
    <div role="img" aria-label={label} className={cn("w-full", className)}>
      <div className={cn("relative overflow-hidden", HEIGHT[size])}>
        <div className="absolute inset-y-0 rounded-[inherit] bg-track" style={box(shift)} />
        {segments.map((segment) => (
          <div
            key={segment.start}
            data-kind={segment.kind}
            className={cn("absolute inset-y-0", segment.kind === "work" ? "bg-primary" : "band-lunch")}
            style={box(segment)}
          >
            {segment.live && size !== "xs" && (
              <span className={cn("absolute inset-y-0 right-0 bg-brand", size === "lg" ? "w-1.5" : "w-1")} />
            )}
          </div>
        ))}
      </div>
      {original && (
        <div className="relative mt-1 h-1.5">
          {original.filter((s) => s.kind === "work").map((segment) => (
            <div key={segment.start} className="absolute inset-y-0 rounded-full bg-muted-foreground/50" style={box(segment)} />
          ))}
        </div>
      )}
    </div>
  );
}
