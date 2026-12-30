"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { ActionCell, Cell, DataTable, Row } from "@/components/app/table";
import { Loading, Status } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { FormError, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { api, call, messageOf, type LeaveType } from "@/services/api/client";
import { refreshLeave, useLeaveTypes } from "./api";

export function LeaveTypes() {
  const types = useLeaveTypes();
  const [open, setOpen] = useState<LeaveType | "new" | null>(null);
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-xl text-muted-foreground">Everyone gets the same yearly allowance, from 1 January to 31 December. Unused days don&apos;t carry over.</p>
        <Button variant="outline" onClick={() => setOpen("new")}>Add leave type</Button>
      </div>
      <div className="mt-4"><FormError>{types.error && messageOf(types.error)}</FormError></div>
      {types.isPending && <Loading>Loading leave types</Loading>}
      {types.data && (
        <DataTable label="Leave types" head={["Leave type", "Allowance", "Pay", "Requests", { label: "Actions", hidden: true }]}>
          {types.data.map((type) => (
            <Row key={type.id}>
              <Cell className="font-medium">{type.name}</Cell>
              <Cell className="tabular-nums">{type.yearlyDays === null ? "No yearly limit" : `${type.yearlyDays} days a year`}</Cell>
              <Cell>{type.paid ? "Paid" : "Unpaid"}</Cell>
              <Cell>{type.active ? <Status tone="text-primary">Offered</Status> : <Status tone="text-muted-foreground">Not offered</Status>}</Cell>
              <ActionCell><Button variant="outline" size="sm" aria-label={`Edit ${type.name}`} onClick={() => setOpen(type)}>Edit</Button></ActionCell>
            </Row>
          ))}
        </DataTable>
      )}
      {open && <TypeSheet type={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

const Form = z.object({
  name: z.string().trim().min(2, "Enter a name").max(60), paid: z.boolean(), active: z.boolean(),
  yearlyDays: z.string().trim().regex(/^(\d{1,3}(\.[05])?)?$/, "Use whole or half days").transform((v) => (v === "" ? null : Number(v))).refine((n) => n === null || n <= 366, "At most 366"),
});

function TypeSheet({ type, onClose }: { type: LeaveType | null; onClose: () => void }) {
  const client = useQueryClient();
  const { control, register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(Form), defaultValues: { name: type?.name ?? "", paid: type?.paid ?? true, active: type?.active ?? true, yearlyDays: type?.yearlyDays?.toString() ?? "" },
  });
  const save = useMutation({
    mutationFn: (body: z.output<typeof Form>) => call(type ? api.PATCH("/api/v1/leave/types/{id}", { params: { path: { id: type.id } }, body }) : api.POST("/api/v1/leave/types", { body })),
    onSuccess: async () => { await refreshLeave(client); toast.success(type ? "Leave type saved" : "Leave type added"); onClose(); },
  });
  return (
    <Modal title={type ? `Edit ${type.name}` : "Add leave type"} description="Leave already requested keeps its days." onClose={onClose}>
      <form onSubmit={handleSubmit((values) => save.mutate(values))} noValidate className="mt-5 grid gap-4">
        <TextField label="Name" autoFocus error={errors.name?.message} {...register("name")} />
        <TextField label="Days per year" inputMode="decimal" hint="Leave empty for no limit" error={errors.yearlyDays?.message} {...register("yearlyDays")} />
        {([["paid", "Paid leave"], ["active", "People can request it"]] as const).map(([name, text]) => (
          <Controller key={name} control={control} name={name} render={({ field }) => (
            <label className="flex min-h-9 items-center gap-3 text-sm"><Checkbox checked={field.value} onCheckedChange={(on) => field.onChange(on === true)} />{text}</label>
          )} />
        ))}
        <FormError>{save.error && messageOf(save.error)}</FormError>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending}>{type ? "Save changes" : "Add leave type"}</Button></div>
      </form>
    </Modal>
  );
}
