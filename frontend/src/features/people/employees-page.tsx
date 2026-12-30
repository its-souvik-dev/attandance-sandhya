"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Plus, Trash2, UtensilsCrossed, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Choices } from "@/components/app/choices";
import { SearchField } from "@/components/app/field";
import { Failed, Loading, Nothing, PageHeader, Status } from "@/components/app/states";
import { ActionCell, Cell, DataTable, Row } from "@/components/app/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useSignedIn } from "@/features/auth/gate";
import { formatMoney } from "@/lib/money";
import { dateHere, formatCalendarDate } from "@/lib/time";
import { useDebounced } from "@/lib/use-debounced";
import { api, call, type ListedEmployee, type Panel } from "@/services/api/client";
import { AddForMyTeam, AddPerson } from "./add-employee";
import { DeleteEmployee, EditEmployee } from "./edit-employee";
import { FoodDialog } from "./food-dialog";

const FILTERS: Record<Panel | "all", string> = { all: "Everyone", employee: "Employees", manager: "Managers", admin: "Admins" };
type Open = { kind: "add"; panel: "manager" | "employee" } | { kind: "edit" | "delete"; person: ListedEmployee } | { kind: "food"; people: ListedEmployee[] };

/** Admins see the whole company here; managers see their own teams, and the server decides which. */
export function EmployeesPage() {
  const me = useSignedIn();
  const mayManage = me.permissions.includes("employees.manage");
  const mayAdd = mayManage || me.permissions.includes("employees.create.team");
  const maySetFood = me.permissions.includes("attendance.approve");
  const base = `/${me.role.panel}/employees`;
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<keyof typeof FILTERS>("all");
  const [open, setOpen] = useState<Open | null>(null);
  // Kept as people, not only ids, so a search doesn't lose who was ticked before it.
  const [chosen, setChosen] = useState<ReadonlyMap<string, ListedEmployee>>(new Map());
  const search = useDebounced(text.trim());
  const panel = filter === "all" ? undefined : filter;

  const people = useInfiniteQuery({
    queryKey: ["employees", "list", { search, panel }],
    queryFn: ({ pageParam }) => call(api.GET("/api/v1/employees/", { params: { query: { search: search || undefined, panel, cursor: pageParam, limit: 50 } } })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData, staleTime: 0,
  });
  const items = people.data?.pages.flatMap((page) => page.items) ?? [];
  const close = () => setOpen(null);
  const shown = items.filter((person) => chosen.has(person.id)).length;
  const tick = (which: ListedEmployee[], on: boolean) => setChosen((before) => {
    const next = new Map(before);
    for (const person of which) if (on) next.set(person.id, person); else next.delete(person.id);
    return next;
  });

  return (
    <>
      <PageHeader title="Employees" description={`Days and food cost are for ${formatCalendarDate(dateHere(), { month: "long", year: "numeric" })}.`}>
        {maySetFood && <Button variant="outline" onClick={() => setOpen({ kind: "food", people: [] })}><UtensilsCrossed aria-hidden />Add food cost</Button>}
        {mayManage && <Button variant="outline" onClick={() => setOpen({ kind: "add", panel: "manager" })}><Plus aria-hidden />Add manager</Button>}
        {mayAdd && <Button onClick={() => setOpen({ kind: "add", panel: "employee" })}><Plus aria-hidden />Add employee</Button>}
      </PageHeader>
      <div className="flex flex-wrap items-center gap-3">
        <SearchField label="Name, employee ID or phone" value={text} onChange={setText} />
        {mayManage && <Choices label="Filter by role" options={FILTERS} value={filter} onChange={setFilter} />}
      </div>
      {chosen.size > 0 && (
        <div role="group" aria-label="Chosen people" className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 p-2 pl-4">
          <p role="status" className="mr-auto text-sm font-medium">{chosen.size} selected</p>
          <Button onClick={() => setOpen({ kind: "food", people: [...chosen.values()] })}><UtensilsCrossed aria-hidden />Add food cost</Button>
          <Button variant="ghost" onClick={() => setChosen(new Map())}><X aria-hidden />Clear</Button>
        </div>
      )}

      <div className="mt-4" aria-busy={people.isFetching}>
        {people.error ? <Failed error={people.error} retry={() => people.refetch()} />
          : people.isPending ? <Loading rows={6}>Loading employees</Loading>
          : items.length === 0 ? (search || panel ? <Nothing title="Nobody matches">Try a different name or ID.</Nothing> : <Nothing title="Nobody is on your teams yet">{mayAdd ? "Add your first employee with the button above." : "An admin adds people to teams."}</Nothing>)
          : (
            <DataTable label="Employees" head={[
              ...(maySetFood ? [{ label: "Select", cell: <Checkbox aria-label="Select everyone shown" checked={shown === items.length ? true : shown > 0 ? "indeterminate" : false} onCheckedChange={(on) => tick(items, on === true)} /> }] : []),
              "Employee", "Role", "Team", "Phone", { label: "Days", right: true }, { label: "Food cost", right: true }, "Account", { label: "Actions", hidden: true },
            ]}>
              {items.map((person) => (
                <Row key={person.id} data-state={chosen.has(person.id) ? "selected" : undefined}>
                  {maySetFood && <Cell><Checkbox aria-label={`Select ${person.fullName}`} checked={chosen.has(person.id)} onCheckedChange={(on) => tick([person], on === true)} /></Cell>}
                  <Cell>
                    <Link href={`${base}/${person.id}`} className="block py-0.5 underline-offset-4 hover:underline">
                      <span className="block font-medium">{person.fullName}</span>
                      <span className="block text-xs text-muted-foreground tabular-nums">{person.employeeCode}</span>
                    </Link>
                  </Cell>
                  <Cell><span className="block">{person.role.name}</span><span className="block text-xs text-muted-foreground">{person.jobTitle}</span></Cell>
                  <Cell>{person.team?.name ?? <span className="text-muted-foreground">None</span>}</Cell>
                  <Cell className="tabular-nums">{person.phone ?? <span className="text-muted-foreground">Not added</span>}</Cell>
                  <Cell right><span className="block">{person.daysWorked}</span>{person.daysWaiting > 0 && <span className="block text-xs text-warning">{person.daysWaiting} to review</span>}</Cell>
                  <Cell right>{formatMoney(person.foodCost)}</Cell>
                  <Cell>
                    {person.status === "deactivated" ? <Status tone="text-destructive">Deactivated</Status> : person.mustChangePassword ? <Status tone="text-warning">Default password</Status> : <Status tone="text-primary">Active</Status>}
                  </Cell>
                  <ActionCell>
                    <Button variant="outline" size="sm" onClick={() => setOpen({ kind: "edit", person })} aria-label={`Edit ${person.fullName}`}>Edit</Button>
                    {mayManage && person.id !== me.employeeId && <Button variant="destructive" size="icon-sm" title={`Delete ${person.fullName}`} onClick={() => setOpen({ kind: "delete", person })} aria-label={`Delete ${person.fullName}`}><Trash2 aria-hidden /></Button>}
                  </ActionCell>
                </Row>
              ))}
            </DataTable>
          )}
        {people.hasNextPage && <Button variant="outline" className="mt-4" onClick={() => people.fetchNextPage()} disabled={people.isFetchingNextPage}>Show more</Button>}
      </div>

      {open !== null && (
        open.kind === "add" ? (mayManage ? <AddPerson panel={open.panel} onClose={close} /> : <AddForMyTeam onClose={close} />)
        : open.kind === "food" ? <FoodDialog people={open.people} onClose={close} onSaved={() => setChosen(new Map())} />
        : open.kind === "edit" ? <EditEmployee id={open.person.id} onClose={close} />
        : <DeleteEmployee person={open.person} onClose={close} onDeleted={() => { tick([open.person], false); close(); }} />
      )}
    </>
  );
}
