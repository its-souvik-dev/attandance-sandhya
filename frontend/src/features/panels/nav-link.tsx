"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

export function NavLink({ href, exact = false, className, activeClass, children }: { href: string; exact?: boolean; className?: string; activeClass: string; children: React.ReactNode }) {
  const path = usePathname();
  const active = exact ? path === href : path.startsWith(href);
  return <Link href={href} aria-current={active ? "page" : undefined} className={cn("flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg px-3 text-sm font-medium", className, active && activeClass)}>{children}</Link>;
}
