"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loading, Nothing, Status } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/app/field";
import { Cell, DataTable, Row } from "@/components/app/table";
import { DayCells, DAY_COLUMNS } from "@/features/attendance/day-cells";
import { useSignedIn } from "@/features/auth/gate";
import { DaySheet } from "@/features/review/day-decision";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { initials } from "@/features/panels/panel-shell";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { dateHere, formatCalendarDate, formatDuration, MINUTE } from "@/lib/time";
import { api, call, messageOf, type Employee, type PersonMonth } from "@/services/api/client";
import { ExportDialog } from "@/features/attendance/export-dialog";
import { FoodDialog } from "./food-dialog";
import { DeleteEmployee, EditEmployee, usePerson } from "./edit-employee";

const KIND: Record<PersonMonth["days"][number]["kind"], { label: string; tone: string }> = {
  WORKED: { label: "Worked", tone: "" }, ABSENT: { label: "Absent", tone: "text-destructive" }, LEAVE: { label: "On leave", tone: "text-primary" }, HOLIDAY: { label: "Holiday", tone: "text-primary" },
  OFF: { label: "Day off", tone: "text-muted-foreground" }, EXPECTED: { label: "Not started yet", tone: "text-muted-foreground" }, UPCOMING: { label: "", tone: "text-muted-foreground" },
};

/** Everything about one person: who they are, and what happened on each date of a month. */
export function PersonPage({ id }: { id: string }) {
  const me = useSignedIn();
  const router = useRouter();
  const base = `/${me.role.panel}/employees`;
  const mayManage = me.permissions.includes("employees.manage");
  const [open, setOpen] = useState<"edit" | "delete" | null>(null);
  const person = usePerson(id);
  const back = <Link href={base} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary"><ArrowLeft className="size-4" aria-hidden />All employees</Link>;
  if (!person.data) return <>{back}<div className="mt-4 max-w-md">{person.error ? <FormError>{messageOf(person.error)}</FormError> : <Loading>Loading their record</Loading>}</div></>;
  const { data } = person;
  return (
    <>
      {back}
      <header className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar className="size-14"><AvatarFallback className="bg-primary/10 text-lg text-primary">{initials(data.fullName)}</AvatarFallback></Avatar>
          <div>
          <h1 className="text-2xl font-semibold tracking-tight">{data.fullName}</h1>
          <p className="mt-1 text-muted-foreground">{[data.employeeCode, data.role.name, data.jobTitle].filter(Boolean).join(", ")}</p>
          {data.status === "deactivated" && <Status tone="text-destructive" className="mt-1.5">Deactivated, can&apos;t sign in</Status>}
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setOpen("edit")}><Pencil className="size-4" aria-hidden />Edit</Button>
          {mayManage && data.id !== me.employeeId && <Button variant="destructive" onClick={() => setOpen("delete")}><Trash2 className="size-4" aria-hidden />Delete</Button>}
        </div>
      </header>
      <Details person={data} />
      {data.role.panel === "admin" ? <Nothing className="mt-6" title="No attendance">Admins have no shift, so they don&apos;t record attendance.</Nothing> : <Month person={data} />}
      {open === "edit" && <EditEmployee id={id} onClose={() => setOpen(null)} />}
      {open === "delete" && <DeleteEmployee person={data} onClose={() => setOpen(null)} onDeleted={() => router.replace(base)} />}
    </>
  );
}

function Details({ person }: { person: Employee }) {
  const emergency = [person.emergencyName, person.emergencyPhone].filter(Boolean).join(", ");
  const rows: [string, string | null][] = [
    ["Phone", person.phone], ["Email", person.email], ["Date of birth", person.dateOfBirth && formatCalendarDate(person.dateOfBirth)], ["Address", person.address], ["Emergency contact", emergency || null],
    ["Team", person.team?.name ?? "None"], ["Shift", person.shift?.name ?? "Default shift"], ["Joined on", formatCalendarDate(person.joinedOn)],
  ];
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-10 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className={cn("mt-0.5 text-base wrap-anywhere", !value && "text-muted-foreground")}>{value ?? "Not added"}</dd></div>)}
        </dl>
      </CardContent>
    </Card>
  );
}

const move = (month: string, by: number) => {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, index! - 1 + by, 1)).toISOString().slice(0, 7);
};

function Month({ person }: { person: Employee }) {
  const current = dateHere().slice(0, 7);
  const [month, setMonth] = useState(current);
  const mayExport = useSignedIn().permissions.includes("reports.export");
  const [open, setOpen] = useState<"export" | { kind: "day" | "food"; day: NonNullable<PersonMonth["days"][number]["day"]> } | null>(null);
  const query = useQuery({ queryKey: ["attendance", "month", person.id, month], queryFn: () => call(api.GET("/api/v1/attendance/people/{id}", { params: { path: { id: person.id }, query: { month } } })), staleTime: 0 });
  const title = formatCalendarDate(`${month}-01`, { month: "long", year: "numeric" });
  // Newest first, and nothing to say about dates still to come.
  const days = query.data?.days.filter((d) => d.kind !== "UPCOMING").reverse() ?? [];
  const totals = query.data?.totals;
  return (
    <section aria-labelledby="month" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 id="month" className="text-lg font-semibold">Attendance in {title}</h2>
        <div className="flex flex-wrap gap-1">
          {mayExport && <Button className="mr-2" onClick={() => setOpen("export")}><Download aria-hidden />Export report</Button>}
          <Button variant="outline" size="icon" aria-label="Previous month" disabled={month <= person.joinedOn.slice(0, 7)} onClick={() => setMonth(move(month, -1))}><ChevronLeft className="size-4" aria-hidden /></Button>
          <Button variant="outline" size="icon" aria-label="Next month" disabled={month >= current} onClick={() => setMonth(move(month, 1))}><ChevronRight className="size-4" aria-hidden /></Button>
        </div>
      </div>
      <div className="mt-4"><FormError>{query.error && messageOf(query.error)}</FormError></div>
      {query.isPending && <Loading>Loading {title}</Loading>}
      {totals && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {([["Worked", totals.worked, ""], ["Absent", totals.absent, totals.absent > 0 ? "text-destructive" : ""], ["On leave", totals.leave, ""], ["To review", totals.waiting, totals.waiting > 0 ? "text-warning" : ""],
            ["Approved hours", formatDuration(totals.approvedMinutes * MINUTE), ""], ["Food cost", formatMoney(totals.foodCost), ""]] as const).map(([label, value, tone]) => (
            <div key={label} className="rounded-xl border bg-card px-4 py-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className={cn("mt-0.5 text-xl font-medium tabular-nums", tone)}>{value}</dd></div>
          ))}
        </dl>
      )}
      {query.data && days.length === 0 && <Nothing className="mt-4" title="Nothing to show for this month" />}
      {days.length > 0 && (
        <div className="mt-4">
          <DataTable label={`Attendance in ${title}`} head={["Date", ...DAY_COLUMNS]}>
            {days.map((entry) => (
              <Row key={entry.date}>
                <Cell className="tabular-nums">{formatCalendarDate(entry.date, { weekday: "short", day: "numeric", month: "short" })}</Cell>
                {entry.day ? <DayCells day={entry.day} name={person.fullName} onOpen={() => setOpen({ kind: "day", day: entry.day! })} onFood={() => setOpen({ kind: "food", day: entry.day! })} />
                  : <Cell colSpan={DAY_COLUMNS.length} className={KIND[entry.kind].tone}>{KIND[entry.kind].label}{entry.label && `, ${entry.label}`}</Cell>}
              </Row>
            ))}
          </DataTable>
        </div>
      )}
      {open === "export" && <ExportDialog person={person} from={`${month}-01`} to={`${move(month, 1)}-01` > dateHere() ? dateHere() : new Date(Date.parse(`${move(month, 1)}-01`) - 86_400_000).toISOString().slice(0, 10)} onClose={() => setOpen(null)} />}
      {open !== null && open !== "export" && (open.kind === "food" ? <FoodDialog people={[person]} day={open.day} onClose={() => setOpen(null)} />
        : <DaySheet id={open.day.id} name={person.fullName} workDate={open.day.workDate} onClose={() => setOpen(null)} />)}
    </section>
  );
}
