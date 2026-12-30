"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { ActionCell, Cell, DataTable, Row } from "@/components/app/table";
import { Loading, Nothing } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Choices } from "@/components/app/choices";
import { FormError, TextField } from "@/components/app/field";
import { dateHere } from "@/lib/time";
import { api, call, messageOf } from "@/services/api/client";
import { refreshLeave, useHolidays } from "./api";
import { formatDay } from "./format";

const Form = z.object({ date: z.string().min(1, "Choose a date"), name: z.string().trim().min(2, "Enter a name").max(80) });

export function Holidays() {
  const client = useQueryClient();
  const thisYear = Number(dateHere().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const holidays = useHolidays(year);
  const { register, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(Form), defaultValues: { date: "", name: "" } });
  const add = useMutation({
    mutationFn: (body: z.output<typeof Form>) => call(api.POST("/api/v1/holidays/", { body })),
    onSuccess: (added) => { reset(); const at = Number(added.date.slice(0, 4)); if (at === thisYear || at === thisYear + 1) setYear(at); toast.success(`${added.name} added`); },
    onSettled: () => refreshLeave(client),
  });
  const remove = useMutation({ mutationFn: (id: string) => call(api.DELETE("/api/v1/holidays/{id}", { params: { path: { id } } })), onSuccess: () => { toast.success("Holiday removed"); }, onSettled: () => refreshLeave(client) });
  const failure = holidays.error ?? remove.error;
  return (
    <>
      <p className="max-w-xl text-muted-foreground">Nobody is scheduled on a holiday, and approved leave on that date goes back to people&apos;s balances. An overnight shift counts on the date it starts.</p>
      <form onSubmit={handleSubmit((values) => add.mutate(values))} noValidate className="mt-6 grid max-w-2xl items-start gap-4 sm:grid-cols-[11rem_1fr_auto]">
        <TextField label="Date" type="date" min={`${thisYear}-01-01`} max={`${thisYear + 1}-12-31`} error={errors.date?.message} {...register("date")} />
        <TextField label="Name" error={errors.name?.message} {...register("name")} />
        <Button type="submit" disabled={add.isPending} className="sm:mt-6.5 md:mt-7">Add holiday</Button>
      </form>
      <div className="mt-4 max-w-2xl"><FormError>{add.error && messageOf(add.error)}</FormError></div>
      <Choices label="Year" className="mt-6" options={{ [thisYear]: String(thisYear), [thisYear + 1]: String(thisYear + 1) }} value={String(year)} onChange={(value) => setYear(Number(value))} />
      <div className="mt-4 max-w-2xl"><FormError>{failure && messageOf(failure)}</FormError></div>
      {holidays.isPending && <Loading>Loading holidays</Loading>}
      {holidays.data?.length === 0 && <Nothing className="max-w-2xl" title={`No holidays in ${year} yet`} />}
      {holidays.data && holidays.data.length > 0 && (
        <div className="max-w-2xl">
          <DataTable label={`Holidays in ${year}`} head={["Date", "Holiday", { label: "Actions", hidden: true }]}>
            {holidays.data.map((holiday) => (
              <Row key={holiday.id}>
                <Cell className="tabular-nums">{formatDay(holiday.date)}</Cell>
                <Cell className="font-medium">{holiday.name}</Cell>
                <ActionCell><Button variant="outline" size="sm" disabled={remove.isPending} aria-label={`Remove ${holiday.name}`} onClick={() => remove.mutate(holiday.id)}>Remove</Button></ActionCell>
              </Row>
            ))}
          </DataTable>
        </div>
      )}
    </>
  );
}
