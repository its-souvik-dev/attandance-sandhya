"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ReceiptIndianRupee } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FormError, TextAreaField, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { useSignedIn } from "@/features/auth/gate";
import { formatMoney } from "@/lib/money";
import { formatCalendarDate, formatDuration, MINUTE } from "@/lib/time";
import { api, call, messageOf, type AttendanceRecord } from "@/services/api/client";
import { BillDialog } from "./bill-view";

type Day = Pick<AttendanceRecord, "id" | "workDate" | "approval" | "approvedMinutes" | "foodCost" | "bill">;

/**
 * Creates the day's payout bill, or opens the one it has. Only an approved day can have one.
 * A list that drops the day once it is billed passes onCreated and shows the new bill itself.
 */
export function BillButton({ day, name, wide = false, onCreated }: { day: Day; name: string; wide?: boolean; onCreated?: (id: string) => void }) {
  const mayManage = useSignedIn().permissions.includes("payouts.manage");
  const [open, setOpen] = useState<"create" | { bill: string } | null>(null);
  const close = () => setOpen(null);
  const { bill } = day;
  if (!bill && day.approval !== "APPROVED") return <span className="text-muted-foreground">{day.approval === "REJECTED" ? "None" : "After approval"}</span>;
  return (
    <>
      {bill ? <Button variant={wide ? "outline" : "ghost"} size={wide ? "default" : "sm"} className={wide ? "w-full" : "-ml-2.5 tabular-nums"} onClick={() => setOpen({ bill: bill.id })}>{wide ? `Open ${bill.code}` : bill.code}<span className="sr-only">, payout bill for {name}, {day.workDate}</span></Button>
        : mayManage ? <Button variant="outline" size={wide ? "default" : "sm"} className={wide ? "w-full" : "-ml-0.5"} onClick={() => setOpen("create")}>{wide && <ReceiptIndianRupee aria-hidden />}Create bill<span className="sr-only"> for {name}, {day.workDate}</span></Button>
        : <span className="text-muted-foreground">None</span>}
      {open === "create" && <CreateBill day={day} name={name} onClose={close} onCreated={onCreated ?? ((id) => setOpen({ bill: id }))} />}
      {open !== null && open !== "create" && <BillDialog id={open.bill} onClose={close} />}
    </>
  );
}

const Form = z.object({
  workPay: z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, "Enter an amount, such as 600").refine((v) => Number(v) > 0, "Enter an amount above 0").refine((v) => Number(v) <= 100_000, "At most 1,00,000"),
  note: z.string().trim().max(300, "Use at most 300 characters"),
});

function CreateBill({ day, name, onClose, onCreated }: { day: Day; name: string; onClose: () => void; onCreated: (id: string) => void }) {
  const client = useQueryClient();
  const { register, handleSubmit, control, formState: { errors } } = useForm({ resolver: zodResolver(Form), defaultValues: { workPay: "", note: "" } });
  const typed = Number(useWatch({ control, name: "workPay" }));
  const total = (Number.isFinite(typed) ? typed : 0) + (day.foodCost ?? 0);
  const create = useMutation({
    mutationFn: ({ workPay, note }: z.infer<typeof Form>) => call(api.POST("/api/v1/payouts/", { body: { dayId: day.id, workPay: Number(workPay), note: note || null } })),
    onSuccess: async (bill) => {
      client.setQueryData(["payouts", "one", bill.id], bill);
      toast.success(`${bill.code} created for ${name}`, { description: "They can see and download it now." });
      onCreated(bill.id);
      await Promise.all([client.invalidateQueries({ queryKey: ["payouts"] }), client.invalidateQueries({ queryKey: ["attendance"] })]);
    },
  });
  return (
    <Modal title="Create payout bill" description={`${name}, ${formatCalendarDate(day.workDate)}. ${formatDuration((day.approvedMinutes ?? 0) * MINUTE)} approved.`} onClose={onClose}>
      <form onSubmit={handleSubmit((values) => create.mutate(values))} noValidate className="mt-5 grid gap-5">
        <TextField label="Work pay, ₹" inputMode="decimal" autoFocus autoComplete="off" error={errors.workPay?.message} {...register("workPay")} />
        <TextAreaField label="Work done" hint="Optional. Printed on the bill." maxLength={300} error={errors.note?.message} {...register("note")} />
        <dl className="grid gap-2 rounded-xl bg-muted/60 p-4 text-sm tabular-nums">
          <div className="flex justify-between"><dt>Food cost for this day</dt><dd>{day.foodCost === null ? "None" : formatMoney(day.foodCost)}</dd></div>
          <div className="flex justify-between text-base font-semibold"><dt>Total payout</dt><dd>{formatMoney(Math.round(total * 100) / 100)}</dd></div>
        </dl>
        <p className="text-sm text-muted-foreground">Check it first: a bill can&apos;t be edited, only cancelled and made again.</p>
        <FormError>{create.error && messageOf(create.error)}</FormError>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={create.isPending}>Create bill</Button></div>
      </form>
    </Modal>
  );
}
