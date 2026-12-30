"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/cn";

type Props<T extends string> = { label: string; options: Record<T, React.ReactNode>; value: T; onChange: (value: T) => void; className?: string };

/** Switches what the screen shows. One of the options is always on. */
export function Choices<T extends string>({ label, options, value, onChange, className }: Props<T>) {
  return (
    <ToggleGroup type="single" aria-label={label} spacing={1} value={value} onValueChange={(next) => next && onChange(next as T)} className={cn("max-w-full flex-wrap rounded-lg bg-muted p-1", className)}>
      {(Object.keys(options) as T[]).map((option) => (
        <ToggleGroupItem key={option} value={option} className="h-9 px-3 text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm md:h-7">{options[option]}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
