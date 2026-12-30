"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Download, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Loading, Nothing, PageHeader } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { FormError, SearchField, SelectField, TextField } from "@/components/app/field";
import { Cell, DataTable, Row } from "@/components/app/table";
import { useSignedIn } from "@/features/auth/gate";
import { FoodDialog } from "@/features/people/food-dialog";
import { DaySheet } from "@/features/review/day-decision";
import { formatMoney } from "@/lib/money";
import { dateHere, formatCalendarDate, formatDuration, MINUTE } from "@/lib/time";
import { useDebounced } from "@/lib/use-debounced";
import { api, call, messageOf, type AttendanceRecord } from "@/services/api/client";
import { ExportDialog } from "./export-dialog";
import { DayCells, DAY_COLUMNS } from "./day-cells";

const PAGE = 50;
const STATUS = { ALL: "Any status", PENDING: "Waiting for review", CLARIFICATION: "Waiting for a reply", APPROVED: "Approved", REJECTED: "Rejected", NOT_READY: "In progress" };

export function RecordsView() {
  const me = useSignedIn();
  const maySetFood = me.permissions.includes("attendance.approve");
  const today = dateHere();
  const [text, setText] = useState("");
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<keyof typeof STATUS>("ALL");
  const [open, setOpen] = useState<"food" | "export" | { kind: "day" | "food"; day: AttendanceRecord } | null>(null);
  const search = useDebounced(text.trim());
  const filter = { from, to, search: search || undefined, approval: status === "ALL" ? undefined : status };
  const records = useInfiniteQuery({
    queryKey: ["attendance", "records", filter], enabled: Boolean(from && to), staleTime: 0, placeholderData: keepPreviousData, retry: false,
    queryFn: ({ pageParam }) => call(api.GET("/api/v1/attendance/records", { params: { query: { ...filter, offset: pageParam, limit: PAGE } } })),
    initialPageParam: 0, getNextPageParam: (page, pages) => (pages.length * PAGE < page.totals.days ? pages.length * PAGE : undefined),
  });
  const items = records.data?.pages.flatMap((page) => page.items) ?? [];
  const totals = records.data?.pages[0]?.totals;

  return (
    <>
      <PageHeader title="Attendance" description="Every recorded day, with its four photos behind each row.">
        {maySetFood && <Button variant="outline" onClick={() => setOpen("food")}><UtensilsCrossed aria-hidden />Add food cost</Button>}
        {me.permissions.includes("reports.export") && <Button onClick={() => setOpen("export")}><Download aria-hidden />Export</Button>}
      </PageHeader>
      <div className="flex flex-wrap items-end gap-3">
        <SearchField label="Name or employee ID" value={text} onChange={setText} />
        <TextField label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <TextField label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" />
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value as keyof typeof STATUS)} className="w-52">
          {Object.entries(STATUS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectField>
      </div>
      <div className="mt-6" aria-busy={records.isFetching}>
        <FormError>{records.error && messageOf(records.error)}</FormError>
        {records.isPending && from && to && <Loading>Loading attendance</Loading>}
        {totals && !records.error && (
          <p className="mb-4 tabular-nums">{totals.days} {totals.days === 1 ? "day" : "days"}, {totals.approved} approved. {formatDuration(totals.approvedMinutes * MINUTE)} approved. {formatMoney(totals.foodCost)} food.</p>
        )}
        {records.data && !records.error && items.length === 0 && <Nothing title="No attendance here">Nothing was recorded for these dates and filters.</Nothing>}
        {items.length > 0 && !records.error && (
          <DataTable label="Attendance" head={["Employee", "Date", ...DAY_COLUMNS]}>
            {items.map((day) => (
              <Row key={day.id}>
                <Cell>
                  {day.person.deleted ? <><span className="block font-medium">{day.person.fullName}</span><span className="block text-xs text-muted-foreground tabular-nums">{day.person.employeeCode}, deleted</span></>
                    : <Link href={`/${me.role.panel}/employees/${day.person.id}`} className="block py-0.5 underline-offset-4 hover:underline"><span className="block font-medium">{day.person.fullName}</span><span className="block text-xs text-muted-foreground tabular-nums">{day.person.employeeCode}</span></Link>}
                </Cell>
                <Cell className="tabular-nums">{formatCalendarDate(day.workDate, { weekday: "short", day: "numeric", month: "short" })}</Cell>
                <DayCells day={day} name={day.person.fullName} onOpen={() => setOpen({ kind: "day", day })} onFood={() => setOpen({ kind: "food", day })} />
              </Row>
            ))}
          </DataTable>
        )}
        {records.hasNextPage && <Button variant="outline" className="mt-4" disabled={records.isFetchingNextPage} onClick={() => records.fetchNextPage()}>Show more</Button>}
      </div>
      {open === "food" && <FoodDialog onClose={() => setOpen(null)} />}
      {open === "export" && <ExportDialog from={from || today} to={to || today} onClose={() => setOpen(null)} />}
      {open !== null && typeof open === "object" && (open.kind === "food" ? <FoodDialog people={[open.day.person]} day={open.day} onClose={() => setOpen(null)} />
        : <DaySheet id={open.day.id} name={open.day.person.fullName} workDate={open.day.workDate} onClose={() => setOpen(null)} />)}
    </>
  );
}
