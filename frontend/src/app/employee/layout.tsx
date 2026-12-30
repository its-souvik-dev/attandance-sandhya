import type { Metadata } from "next";
import { CalendarDays, CircleUser, Clock, Palmtree } from "lucide-react";
import { Gate } from "@/features/auth/gate";
import { NavLink } from "@/features/panels/nav-link";

export const metadata: Metadata = { title: "Today" };

const link = "flex-1 justify-center px-1 whitespace-nowrap text-muted-foreground md:flex-none md:px-3";
const active = "bg-track text-foreground";

/** Mostly used on a phone, so navigation sits under the thumb there and moves to the top on wider screens. */
export default function EmployeeLayout({ children }: { children: React.ReactNode }) {
  return (
    <Gate allow="employee">
      <nav aria-label="Employee" className="fixed inset-x-0 bottom-0 z-10 flex gap-1 md:gap-2 border-t border-border bg-background p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:static md:mx-auto md:max-w-5xl md:border-0 md:px-6 md:pt-6">
        <NavLink href="/employee" exact className={link} activeClass={active}><Clock className="size-4" aria-hidden />Today</NavLink>
        <NavLink href="/employee/days" className={link} activeClass={active}><CalendarDays className="size-4" aria-hidden />My days</NavLink>
        <NavLink href="/employee/leave" className={link} activeClass={active}><Palmtree className="size-4" aria-hidden />Leave</NavLink>
        <NavLink href="/employee/account" className={link} activeClass={active}><CircleUser className="size-4" aria-hidden />Account</NavLink>
      </nav>
      <main className="mx-auto w-full max-w-5xl px-5 [--dock:calc(3.8rem+env(safe-area-inset-bottom))] md:[--dock:0px] pt-8 pb-28 md:px-9 md:py-12">{children}</main>
    </Gate>
  );
}
