"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ActionCell, Cell, DataTable, Row } from "@/components/app/table";
import { Failed, Loading, PageHeader, Status } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { FormError, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { useShifts } from "@/features/people/queries";
import { formatDuration, formatTime, MINUTE, wallTimeToInstant } from "@/lib/time";
import { api, call, messageOf, type Shift } from "@/services/api/client";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const readable = (time: string) => formatTime(wallTimeToInstant("2026-01-01", time));

function daysText(days: number[]) {
  const run = days.every((day, i) => i === 0 || day === days[i - 1]! + 1);
  if (days.length === 7) return "Every day";
  return days.length > 2 && run ? `${DAYS[days[0]! - 1]} to ${DAYS[days.at(-1)! - 1]}` : days.map((day) => DAYS[day - 1]!.slice(0, 3)).join(", ");
}

export function ShiftsPage() {
  const shifts = useShifts();
  const [open, setOpen] = useState<Shift | "new" | null>(null);
  return (
    <>
      <PageHeader title="Shifts" description="Everyone follows the default shift unless you choose another one in their employee record. Attendance opens 2 hours before a shift and closes 6 hours after it."><Button onClick={() => setOpen("new")}><Plus aria-hidden />Create shift</Button></PageHeader>
      <div>
        {shifts.error ? <Failed error={shifts.error} retry={() => shifts.refetch()} />
          : !shifts.data ? <Loading>Loading shifts</Loading>
          : (
            <DataTable label="Shifts" head={["Shift", "Hours", "Days", "Lunch", { label: "Actions", hidden: true }]}>
              {shifts.data.map((shift) => (
                <Row key={shift.id}>
                  <Cell><span className="mr-2 font-medium">{shift.name}</span>{shift.isDefault && <Status tone="text-primary">Default</Status>}</Cell>
                  <Cell className="tabular-nums">{readable(shift.startTime)} to {readable(shift.endTime)}</Cell>
                  <Cell>{daysText(shift.workingDays)}</Cell>
                  <Cell>{formatDuration(shift.plannedLunchMinutes * MINUTE)}</Cell>
                  <ActionCell><Button variant="outline" size="sm" aria-label={`Edit ${shift.name}`} onClick={() => setOpen(shift)}>Edit</Button></ActionCell>
                </Row>
              ))}
            </DataTable>
          )}
      </div>
      {open && <ShiftSheet shift={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

const minutes = (max: number) => z.string().regex(/^\d{1,3}$/, "Enter minutes").transform(Number).refine((n) => n <= max, `At most ${max}`);
const Form = z.object({
  name: z.string().trim().min(2, "Enter a shift name").max(80), startTime: z.string().min(1, "Enter a time"), endTime: z.string().min(1, "Enter a time"),
  workingDays: z.array(z.string()).min(1, "Choose at least one day"), plannedLunchMinutes: minutes(180), lateGraceMinutes: minutes(120), earlyGraceMinutes: minutes(120),
}).refine((v) => v.startTime !== v.endTime, { path: ["endTime"], message: "Must differ from the start" });

function ShiftSheet({ shift, onClose }: { shift: Shift | null; onClose: () => void }) {
  const client = useQueryClient();
  const { control, register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(Form),
    defaultValues: {
      name: shift?.name ?? "", startTime: shift?.startTime ?? "10:00", endTime: shift?.endTime ?? "18:30", workingDays: (shift?.workingDays ?? [1, 2, 3, 4, 5, 6]).map(String),
      plannedLunchMinutes: String(shift?.plannedLunchMinutes ?? 60), lateGraceMinutes: String(shift?.lateGraceMinutes ?? 10), earlyGraceMinutes: String(shift?.earlyGraceMinutes ?? 10),
    },
  });
  const save = useMutation({
    mutationFn: (values: z.output<typeof Form>) => {
      const body = { ...values, workingDays: values.workingDays.map(Number) };
      return call(shift ? api.PATCH("/api/v1/shifts/{id}", { params: { path: { id: shift.id } }, body }) : api.POST("/api/v1/shifts/", { body }));
    },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ["shifts"] }); toast.success(shift ? "Shift saved" : "Shift created"); onClose(); },
  });
  return (
    <Modal title={shift ? `Edit ${shift.name}` : "Create shift"} description="Days already started keep the times they started under." onClose={onClose}>
      <form onSubmit={handleSubmit((values) => save.mutate(values))} noValidate className="mt-5 grid gap-4">
        <TextField label="Shift name" autoFocus error={errors.name?.message} {...register("name")} />
        <div className="grid grid-cols-2 items-start gap-4">
          <TextField label="Starts" type="time" error={errors.startTime?.message} {...register("startTime")} />
          <TextField label="Ends" type="time" hint="Earlier than the start means the next day" error={errors.endTime?.message} {...register("endTime")} />
        </div>
        <Field data-invalid={Boolean(errors.workingDays)}>
          <FieldLabel id="working-days">Working days</FieldLabel>
          <Controller control={control} name="workingDays" render={({ field }) => (
            <ToggleGroup type="multiple" variant="outline" spacing={1} aria-labelledby="working-days" value={field.value} onValueChange={(days) => field.onChange(days.toSorted())} className="grid w-full grid-cols-7">
              {DAYS.map((day, i) => <ToggleGroupItem key={day} value={String(i + 1)} aria-label={day} className="h-11 px-0 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground md:h-9">{day.slice(0, 3)}</ToggleGroupItem>)}
            </ToggleGroup>
          )} />
          {errors.workingDays && <FieldError>{errors.workingDays.message}</FieldError>}
        </Field>
        <div className="grid grid-cols-3 items-start gap-4">
          <TextField label="Lunch, min" inputMode="numeric" error={errors.plannedLunchMinutes?.message} {...register("plannedLunchMinutes")} />
          <TextField label="Late after, min" inputMode="numeric" error={errors.lateGraceMinutes?.message} {...register("lateGraceMinutes")} />
          <TextField label="Early by, min" inputMode="numeric" error={errors.earlyGraceMinutes?.message} {...register("earlyGraceMinutes")} />
        </div>
        <FormError>{save.error && messageOf(save.error)}</FormError>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending}>{shift ? "Save changes" : "Create shift"}</Button></div>
      </form>
    </Modal>
  );
}
