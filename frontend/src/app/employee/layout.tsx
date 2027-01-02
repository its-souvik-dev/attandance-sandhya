import type { Metadata } from "next";
import { Banknote, CalendarDays, CircleUser, Clock, Palmtree } from "lucide-react";
import { Logo } from "@/components/app/logo";
import { Gate } from "@/features/auth/gate";
import { NavLink } from "@/features/panels/nav-link";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = { title: { default: `Today | ${COMPANY}`, template: `%s | ${COMPANY}` } };

/** Five fit across a small phone with the icon above the word. */
const link = "flex-1 flex-col justify-center gap-1 px-1 text-xs whitespace-nowrap md:flex-row md:gap-2.5 md:text-sm text-muted-foreground md:flex-none md:px-3";
const active = "bg-track text-foreground";

/** Mostly used on a phone, so navigation sits under the thumb there and moves to the top on wider screens. */
export default function EmployeeLayout({ children }: { children: React.ReactNode }) {
  return (
    <Gate allow="employee">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 pt-5 md:px-9 md:pt-6">
        <Logo className="w-36 md:w-44" />
        <nav aria-label="Employee" className="fixed inset-x-0 bottom-0 z-10 flex gap-1 md:gap-2 border-t border-border bg-background p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:static md:border-0 md:p-0">
          <NavLink href="/employee" exact className={link} activeClass={active}><Clock className="size-4" aria-hidden />Today</NavLink>
          <NavLink href="/employee/days" className={link} activeClass={active}><CalendarDays className="size-4" aria-hidden />My days</NavLink>
          <NavLink href="/employee/payouts" className={link} activeClass={active}><Banknote className="size-4" aria-hidden />Payouts</NavLink>
          <NavLink href="/employee/leave" className={link} activeClass={active}><Palmtree className="size-4" aria-hidden />Leave</NavLink>
          <NavLink href="/employee/account" className={link} activeClass={active}><CircleUser className="size-4" aria-hidden />Account</NavLink>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl px-5 [--dock:calc(3.8rem+env(safe-area-inset-bottom))] md:[--dock:0px] pt-7 pb-28 md:px-9 md:py-12">{children}</main>
    </Gate>
  );
}
