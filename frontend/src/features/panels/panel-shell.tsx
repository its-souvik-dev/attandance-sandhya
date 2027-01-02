"use client";

import { Banknote, CalendarClock, ChevronsUpDown, CircleUser, ClipboardCheck, Clock, LogOut, Network, Palmtree, ScrollText, Sun, Table2, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoMark } from "@/components/app/logo";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from "@/components/ui/sidebar";
import { useSignedIn } from "@/features/auth/gate";
import { useSignOut } from "@/features/auth/session";
import { COMPANY } from "@/lib/company";

type Item = { href: string; label: string; icon: typeof Sun };
type Group = { label: string; items: Item[] };

const ADMIN: Group[] = [
  { label: "Every day", items: [
    { href: "/admin", label: "Today", icon: Sun }, { href: "/admin/review", label: "Review", icon: ClipboardCheck }, { href: "/admin/attendance", label: "Attendance", icon: Table2 }, { href: "/admin/payouts", label: "Payouts", icon: Banknote }, { href: "/admin/leave", label: "Leave", icon: Palmtree },
  ] },
  { label: "Company", items: [
    { href: "/admin/employees", label: "Employees", icon: Users }, { href: "/admin/teams", label: "Teams", icon: Network }, { href: "/admin/shifts", label: "Shifts", icon: CalendarClock }, { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  ] },
];
const MANAGER: Group[] = [
  { label: "My team", items: [
    { href: "/manager", label: "Today", icon: Sun }, { href: "/manager/review", label: "Review", icon: ClipboardCheck }, { href: "/manager/attendance", label: "Attendance", icon: Table2 }, { href: "/manager/payouts", label: "Payouts", icon: Banknote },
    { href: "/manager/employees", label: "Employees", icon: Users }, { href: "/manager/leave", label: "Leave", icon: Palmtree },
  ] },
  { label: "Me", items: [{ href: "/manager/my-day", label: "My day", icon: Clock }, { href: "/manager/my-payouts", label: "My payouts", icon: Banknote }] },
];
const PANELS = { admin: { title: "Admin", groups: ADMIN }, manager: { title: "Manager", groups: MANAGER } };

/** The frame around the admin and manager panels: a sidebar that becomes a drawer on a phone. */
export function PanelShell({ panel, children }: { panel: keyof typeof PANELS; children: React.ReactNode }) {
  const { title, groups } = PANELS[panel];
  const path = usePathname();
  const isActive = (href: string) => (href === `/${panel}` ? path === href : path === href || path.startsWith(`${href}/`));
  const items = groups.flatMap((group) => group.items);
  const here = items.find((item) => isActive(item.href))?.label ?? (path.endsWith("/account") ? "Account" : title);
  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <div className="flex items-center gap-2.5 p-1.5">
            <LogoMark className="w-9 shrink-0 group-data-[collapsible=icon]:-m-1.5 group-data-[collapsible=icon]:w-8" />
            <span className="grid leading-tight group-data-[collapsible=icon]:hidden"><span className="font-semibold whitespace-nowrap">{COMPANY}</span><span className="text-xs text-muted-foreground">{title}</span></span>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <nav aria-label={title}>
            {groups.map((group) => (
              <SidebarGroup key={group.label}>
                <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                <SidebarGroupContent><SidebarMenu>{group.items.map((item) => <NavItem key={item.href} item={item} active={isActive(item.href)} />)}</SidebarMenu></SidebarGroupContent>
              </SidebarGroup>
            ))}
          </nav>
        </SidebarContent>
        <SidebarFooter><Me panel={panel} /></SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background px-3 md:px-6">
          <SidebarTrigger className="md:-ml-2" />
          <p className="text-sm font-medium">{here}</p>
        </header>
        <div className="mx-auto w-full max-w-7xl p-4 pb-12 md:p-8">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function NavItem({ item: { href, label, icon: Icon }, active }: { item: Item; active: boolean }) {
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={label}>
        <Link href={href} aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)}><Icon aria-hidden /><span>{label}</span></Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

function Me({ panel }: { panel: string }) {
  const me = useSignedIn();
  const signOut = useSignOut();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" aria-label={`${me.fullName}, your account`}>
              <Avatar className="size-8"><AvatarFallback className="bg-primary/10 text-primary">{initials(me.fullName)}</AvatarFallback></Avatar>
              <span className="grid flex-1 leading-tight"><span className="truncate font-medium">{me.fullName}</span><span className="truncate text-xs text-muted-foreground">{me.employeeCode}</span></span>
              <ChevronsUpDown aria-hidden className="ml-auto text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-56">
            <DropdownMenuLabel>{me.role.name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="min-h-10 md:min-h-8"><Link href={`/${panel}/account`} onClick={() => setOpenMobile(false)}><CircleUser aria-hidden />Account</Link></DropdownMenuItem>
            <DropdownMenuItem className="min-h-10 md:min-h-8" disabled={signOut.isPending} onSelect={() => signOut.mutate()}><LogOut aria-hidden />Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
