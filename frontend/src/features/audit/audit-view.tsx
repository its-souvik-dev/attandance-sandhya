"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Loading, Nothing, PageHeader } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Choices } from "@/components/app/choices";
import { FormError, SearchField, TextField } from "@/components/app/field";
import { Cell, DataTable, Row as TableRow } from "@/components/app/table";
import { formatCalendarDate, formatTime, dateHere } from "@/lib/time";
import { useDebounced } from "@/lib/use-debounced";
import { api, call, messageOf, type AuditEntry } from "@/services/api/client";
import { actionOf, factsOf } from "./copy";

const GROUPS = { all: "Everything", signin: "Sign-ins", people: "Employees", attendance: "Attendance", payouts: "Payouts", leave: "Leave", settings: "Settings" };

export function AuditView() {
  const [text, setText] = useState("");
  const [group, setGroup] = useState<keyof typeof GROUPS>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const search = useDebounced(text.trim());
  const filter = { search: search || undefined, group: group === "all" ? undefined : group, from: from || undefined, to: to || undefined };
  const log = useInfiniteQuery({
    queryKey: ["audit", filter], staleTime: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => call(api.GET("/api/v1/audit/", { params: { query: { ...filter, before: pageParam } } })),
    initialPageParam: undefined as string | undefined, getNextPageParam: (page) => page.nextBefore ?? undefined,
  });
  const items = log.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <PageHeader title="Audit log" description="Who did what, and when. Nobody can edit or delete these entries, admins included." />
      <div className="flex flex-wrap items-end gap-3">
        <SearchField label="Name or employee ID" value={text} onChange={setText} />
        <TextField label="From" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <TextField label="To" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="w-40" />
      </div>
      <Choices label="Kind of entry" className="mt-3" options={GROUPS} value={group} onChange={setGroup} />
      <div className="mt-6" aria-busy={log.isFetching}>
        <FormError>{log.error && messageOf(log.error)}</FormError>
        {log.isPending && <Loading>Loading the log</Loading>}
        {log.data && items.length === 0 && <Nothing title="Nothing matches">Try other dates or another name.</Nothing>}
        {items.length > 0 && <DataTable label="Audit log" head={["When", "Who", "What", "About", "Details", "IP address"]}>{items.map((entry) => <Row key={entry.id} entry={entry} />)}</DataTable>}
        {log.hasNextPage && <Button variant="outline" className="mt-4" disabled={log.isFetchingNextPage} onClick={() => log.fetchNextPage()}>Show more</Button>}
      </div>
    </>
  );
}

function Row({ entry }: { entry: AuditEntry }) {
  const at = Date.parse(entry.at);
  const facts = factsOf(entry);
  const failed = entry.action === "auth.login_failed";
  return (
    <TableRow>
      <Cell className="tabular-nums"><span className="block">{formatCalendarDate(dateHere(at))}</span><span className="block text-xs text-muted-foreground">{formatTime(at)}</span></Cell>
      <Cell>{entry.actor ? <><span className="block font-medium">{entry.actor.fullName}</span><span className="block text-xs text-muted-foreground">{entry.actor.employeeCode}</span></> : <span className="text-muted-foreground">Not signed in</span>}</Cell>
      <Cell className={failed ? "text-destructive" : undefined}>{actionOf(entry)}</Cell>
      <Cell>{entry.person && entry.person.id !== entry.actor?.id ? <><span className="block">{entry.person.fullName}</span><span className="block text-xs text-muted-foreground">{entry.person.employeeCode}</span></> : null}</Cell>
      <Cell className="min-w-60 whitespace-normal">{facts.map((fact) => <span key={fact} className="block">{fact}</span>)}</Cell>
      <Cell className="text-muted-foreground tabular-nums">{entry.ip}</Cell>
    </TableRow>
  );
}
