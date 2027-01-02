"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Choices } from "@/components/app/choices";
import { FormError, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import { dateHere, formatCalendarDate } from "@/lib/time";
import { api, call, messageOf } from "@/services/api/client";

export type FoodPerson = { id: string; fullName: string };
/** One recorded day, when the dialog is opened from it. */
export type FoodDay = { workDate: string; foodCost: number | null };
const Form = z.object({ date: z.string().min(1, "Choose a date"), amount: z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, "Enter an amount, such as 120").refine((v) => Number(v) <= 100_000, "At most 1,00,000") });

const listed = (people: FoodPerson[]) => (people.length <= 3 ? people.map((p) => p.fullName).join(", ") : `${people.slice(0, 2).map((p) => p.fullName).join(", ")} and ${people.length - 2} more`);
const count = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Adds food cost to a day, for the people chosen or everyone who worked it. No day gets one otherwise. */
export function FoodDialog({ people = [], day, onClose, onSaved }: { people?: FoodPerson[]; day?: FoodDay; onClose: () => void; onSaved?: () => void }) {
  const client = useQueryClient();
  const [who, setWho] = useState<"chosen" | "everyone">(people.length > 0 ? "chosen" : "everyone");
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(Form), defaultValues: { date: day?.workDate ?? dateHere(), amount: day?.foodCost?.toString() ?? "" } });
  const chosen = who === "chosen";
  const save = useMutation({
    mutationFn: ({ date, amount }: { date: string; amount: number }) => call(api.PUT("/api/v1/attendance/food", { body: { date, amount, ...(chosen && { employeeIds: people.map((p) => p.id) }) } })),
    onSuccess: async ({ days, skipped, billed }, { date, amount }) => {
      await Promise.all([client.invalidateQueries({ queryKey: ["attendance"] }), client.invalidateQueries({ queryKey: ["employees"] })]);
      const whom = days === 1 && people.length === 1 && chosen ? people[0]!.fullName : count(days);
      toast.success(`${amount === 0 ? "Food cost removed" : `${formatMoney(amount)} food added`} for ${whom} on ${formatCalendarDate(date)}`, skipped + billed > 0 ? { description: [
        skipped > 0 && `${count(skipped)} had no attendance that day, so nothing was added for them.`, billed > 0 && `${count(billed)} already ${billed === 1 ? "has" : "have"} a payout bill for that day, so nothing changed for them.`,
      ].filter(Boolean).join(" ") } : undefined);
      onSaved?.();
      onClose();
    },
  });
  return (
    <Modal title={day?.foodCost ? "Change food cost" : "Add food cost"} description={day ? `${people[0]!.fullName}, ${formatCalendarDate(day.workDate)}` : "For one day, for people who have attendance on it."} onClose={onClose}>
      {!day && people.length > 0 && <Choices label="Who this is for" className="mt-5" options={{ chosen: people.length === 1 ? people[0]!.fullName : count(people.length), everyone: "Everyone" }} value={who} onChange={setWho} />}
      <form onSubmit={handleSubmit((values) => save.mutate({ date: values.date, amount: Number(values.amount) }))} noValidate className="mt-5 grid gap-5">
        {!day && chosen && people.length > 1 && <p className="text-sm text-muted-foreground">{listed(people)}</p>}
        <div className="grid items-start gap-4 min-[26rem]:grid-cols-2">
          {!day && <TextField label="Date" type="date" max={dateHere()} error={errors.date?.message} {...register("date")} />}
          <TextField label={day || (chosen && people.length === 1) ? "Amount, ₹" : "Amount for each person, ₹"} inputMode="decimal" autoFocus hint={day ? undefined : "Replaces an amount already there. 0 removes it."} error={errors.amount?.message} {...register("amount")} />
        </div>
        <FormError>{save.error && messageOf(save.error)}</FormError>
        <div className="flex flex-wrap justify-end gap-2">
          {day?.foodCost && <Button variant="destructive" className="sm:mr-auto" disabled={save.isPending} onClick={() => save.mutate({ date: day.workDate, amount: 0 })}>Remove</Button>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={save.isPending}>Save food cost</Button>
        </div>
      </form>
    </Modal>
  );
}
