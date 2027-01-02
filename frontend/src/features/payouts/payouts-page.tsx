"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Choices } from "@/components/app/choices";
import { FormError, SearchField, TextField } from "@/components/app/field";
import { Loading, Nothing, PageHeader } from "@/components/app/states";
import { ActionCell, Cell, DataTable, Row } from "@/components/app/table";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { dateHere, formatCalendarDate, formatDuration, MINUTE } from "@/lib/time";
import { useDebounced } from "@/lib/use-debounced";
import { api, call, messageOf } from "@/services/api/client";
import { BillButton } from "./bill-button";
import { BillDialog, Cancelled, DownloadBill } from "./bill-view";

const PAGE = 50;
type Filter = { from: string; to: string; search?: string };
const shortDate = (date: string) => formatCalendarDate(date, { weekday: "short", day: "numeric", month: "short" });
const Person = ({ person }: { person: { fullName: string; employeeCode: string } }) => <><span className="block font-medium">{person.fullName}</span><span className="block text-xs text-muted-foreground tabular-nums">{person.employeeCode}</span></>;

/** Admins see everyone's payouts, managers those of their own teams. */
export function PayoutsPage() {
  const today = dateHere();
  const [created, setCreated] = useState<string | null>(null);
  const [view, setView] = useState<"open" | "made">("open");
  const [text, setText] = useState("");
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const filter = { from, to, search: useDebounced(text.trim()) || undefined };
  return (
    <>
      <PageHeader title="Payouts" description="Create a bill for each approved day of work. The employee sees it at once and can download it." />
      <Choices label="Show" options={{ open: "Days to bill", made: "Bills" }} value={view} onChange={setView} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <SearchField label="Name or employee ID" value={text} onChange={setText} />
        <TextField label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <TextField label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" />
      </div>
      <div className="mt-6">{!from || !to ? null : view === "open" ? <DaysToBill filter={filter} onCreated={setCreated} /> : <Bills filter={filter} />}</div>
      {created && <BillDialog id={created} onClose={() => setCreated(null)} />}
    </>
  );
}

function DaysToBill({ filter, onCreated }: { filter: Filter; onCreated: (id: string) => void }) {
  const days = useInfiniteQuery({
    queryKey: ["attendance", "records", "unbilled", filter], staleTime: 0, placeholderData: keepPreviousData, retry: false, initialPageParam: 0,
    queryFn: ({ pageParam }) => call(api.GET("/api/v1/attendance/records", { params: { query: { ...filter, approval: "APPROVED", unbilled: "true", offset: pageParam, limit: PAGE } } })),
    getNextPageParam: (page, pages) => (pages.length * PAGE < page.totals.days ? pages.length * PAGE : undefined),
  });
  const items = days.data?.pages.flatMap((page) => page.items) ?? [];
  if (days.error) return <FormError>{messageOf(days.error)}</FormError>;
  if (days.isPending) return <Loading>Loading days</Loading>;
  if (items.length === 0) return <Nothing title="No days to bill">Days appear here once they are approved. Days that already have a bill are under Bills.</Nothing>;
  return (
    <>
      <DataTable label="Approved days without a bill" head={["Employee", "Work date", { label: "Approved hours", right: true }, { label: "Food cost", right: true }, { label: "Create bill", hidden: true }]}>
        {items.map((day) => (
          <Row key={day.id}>
            <Cell><Person person={day.person} /></Cell>
            <Cell className="tabular-nums">{shortDate(day.workDate)}</Cell>
            <Cell right>{formatDuration((day.approvedMinutes ?? 0) * MINUTE)}</Cell>
            <Cell right>{day.foodCost === null ? <span className="text-muted-foreground">None</span> : formatMoney(day.foodCost)}</Cell>
            <ActionCell><BillButton day={day} name={day.person.fullName} onCreated={onCreated} /></ActionCell>
          </Row>
        ))}
      </DataTable>
      {days.hasNextPage && <Button variant="outline" className="mt-4" disabled={days.isFetchingNextPage} onClick={() => days.fetchNextPage()}>Show more</Button>}
    </>
  );
}

function Bills({ filter }: { filter: Filter }) {
  const [open, setOpen] = useState<string | null>(null);
  const bills = useInfiniteQuery({
    queryKey: ["payouts", "list", filter], staleTime: 0, placeholderData: keepPreviousData, retry: false, initialPageParam: 0,
    queryFn: ({ pageParam }) => call(api.GET("/api/v1/payouts/", { params: { query: { ...filter, offset: pageParam, limit: PAGE } } })),
    getNextPageParam: (page, pages) => (pages.length * PAGE < page.totals.count ? pages.length * PAGE : undefined),
  });
  const items = bills.data?.pages.flatMap((page) => page.items) ?? [];
  const totals = bills.data?.pages[0]?.totals;
  if (bills.error) return <FormError>{messageOf(bills.error)}</FormError>;
  if (!totals) return <Loading>Loading bills</Loading>;
  if (items.length === 0) return <Nothing title="No bills here">No payout bills for these dates and this search.</Nothing>;
  const paid = totals.count - totals.cancelled;
  return (
    <>
      <p className="mb-4 tabular-nums">{paid} {paid === 1 ? "bill" : "bills"}, {formatMoney(totals.amount)} in total.{totals.cancelled > 0 && ` ${totals.cancelled} cancelled, not counted.`}</p>
      <DataTable label="Payout bills" head={["Bill", "Employee", "Work date", { label: "Total", right: true }, { label: "Work pay", right: true }, { label: "Food cost", right: true }, { label: "Actions", hidden: true }]}>
        {items.map((bill) => (
          <Row key={bill.id} className={cn(bill.cancelled && "text-muted-foreground")}>
            <Cell className="tabular-nums"><span className="block font-medium">{bill.code}</span>{bill.cancelled && <Cancelled />}</Cell>
            <Cell><Person person={bill.person} /></Cell>
            <Cell className="tabular-nums">{shortDate(bill.workDate)}</Cell>
            <Cell right className={cn("font-medium", bill.cancelled && "line-through")}>{formatMoney(bill.total)}</Cell>
            <Cell right>{formatMoney(bill.workPay)}</Cell>
            <Cell right>{bill.foodCost === null ? <span className="text-muted-foreground">None</span> : formatMoney(bill.foodCost)}</Cell>
            <ActionCell><Button size="sm" variant="outline" onClick={() => setOpen(bill.id)}>Open<span className="sr-only"> {bill.code}</span></Button><DownloadBill bill={bill} size="sm" label="PDF" /></ActionCell>
          </Row>
        ))}
      </DataTable>
      {bills.hasNextPage && <Button variant="outline" className="mt-4" disabled={bills.isFetchingNextPage} onClick={() => bills.fetchNextPage()}>Show more</Button>}
      {open && <BillDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
