import { cn } from "@/lib/cn";

/** Attendance photos are private, short-lived links, so they bypass Next's image optimizer and its cache. */
export function Photo({ src, alt, className }: { src: string; alt: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" decoding="async" className={cn("bg-track object-cover", className)} />;
}
