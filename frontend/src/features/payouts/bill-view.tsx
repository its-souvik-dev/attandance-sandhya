"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FormError, TextAreaField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { Loading, Status } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { useSignedIn } from "@/features/auth/gate";
import { formatMoney } from "@/lib/money";
import { dateHere, formatCalendarDate } from "@/lib/time";
import { api, call, messageOf, type Bill } from "@/services/api/client";
import { downloadBill, factsOf, linesOf } from "./bill-file";

export const Cancelled = () => <Status tone="text-destructive"><Ban aria-hidden />Cancelled</Status>;

/** A cancelled bill pays nobody, so there is no file of it. */
export function DownloadBill({ bill, size, label = "Download PDF" }: { bill: Bill; size?: "sm"; label?: string }) {
  const download = useMutation({ mutationFn: () => downloadBill(bill), onSuccess: (name) => toast.success("Bill downloaded", { description: name }), onError: (error) => toast.error(messageOf(error)) });
  if (bill.cancelled) return null;
  return <Button size={size} variant={size ? "outline" : "default"} disabled={download.isPending} onClick={() => download.mutate()}><Download aria-hidden />{label}<span className="sr-only"> of {bill.code}</span></Button>;
}

/** One bill, for the person it pays or whoever manages it. */
export function BillDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useSignedIn();
  const query = useQuery({ queryKey: ["payouts", "one", id], queryFn: () => call(api.GET("/api/v1/payouts/{id}", { params: { path: { id } } })), staleTime: 0 });
  const [cancelling, setCancelling] = useState(false);
  const { data: bill } = query;
  if (!bill) return <Modal title="Payout bill" description="What was paid, and for which day." onClose={onClose}><div className="mt-5">{query.error ? <FormError>{messageOf(query.error)}</FormError> : <Loading>Loading the bill</Loading>}</div></Modal>;
  if (cancelling) return <CancelBill bill={bill} onBack={() => setCancelling(false)} onClose={onClose} />;
  const mayCancel = !bill.cancelled && me.permissions.includes("payouts.manage") && bill.person.id !== me.employeeId;
  return (
    <Modal title={`Payout bill ${bill.code}`} description={bill.company} onClose={onClose}>
      {bill.cancelled && <div className="mt-5 grid justify-items-start gap-2 rounded-xl bg-destructive/5 p-4 text-sm"><Cancelled /><p>{bill.cancelled.by} cancelled this bill on {formatCalendarDate(dateHere(Date.parse(bill.cancelled.at)))}: {bill.cancelled.reason}</p></div>}
      <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {factsOf(bill).map(([label, value]) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="text-right wrap-anywhere">{value}</dd></div>)}
      </dl>
      <dl className="mt-5 border-y tabular-nums">
        {linesOf(bill).map(([label, amount]) => <div key={label} className="flex justify-between border-b py-3 last:border-b-0"><dt>{label}</dt><dd>{formatMoney(amount)}</dd></div>)}
      </dl>
      <p className="mt-4 flex items-baseline justify-between font-semibold tabular-nums"><span>Total payout</span><span className="text-2xl">{formatMoney(bill.total)}</span></p>
      <p className="mt-4 text-sm text-muted-foreground">Created by {bill.createdBy} on {formatCalendarDate(dateHere(Date.parse(bill.createdAt)))}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        {mayCancel && <Button variant="destructive" className="sm:mr-auto" onClick={() => setCancelling(true)}>Cancel this bill</Button>}
        <Button variant="outline" onClick={onClose}>Close</Button>
        <DownloadBill bill={bill} />
      </div>
    </Modal>
  );
}

function CancelBill({ bill, onBack, onClose }: { bill: Bill; onBack: () => void; onClose: () => void }) {
  const client = useQueryClient();
  const [reason, setReason] = useState("");
  const cancel = useMutation({
    mutationFn: () => call(api.POST("/api/v1/payouts/{id}/cancel", { params: { path: { id: bill.id } }, body: { reason: reason.trim() } })),
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ["payouts"] }), client.invalidateQueries({ queryKey: ["attendance"] })]);
      toast.success(`${bill.code} cancelled`, { description: "You can create a new bill for this day." });
      onClose();
    },
  });
  return (
    <Modal title={`Cancel ${bill.code}?`} description={`${bill.person.fullName} sees that it was cancelled, and your reason. Then you can create a new bill for this day.`} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); cancel.mutate(); }} className="mt-5 grid gap-5">
        <TextAreaField label="Reason" autoFocus required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
        <FormError>{cancel.error && messageOf(cancel.error)}</FormError>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onBack}>Back</Button><Button type="submit" variant="destructive" disabled={!reason.trim() || cancel.isPending}>Cancel bill</Button></div>
      </form>
    </Modal>
  );
}
