import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Status } from "@/components/app/states";
import { ActionCell, Cell } from "@/components/app/table";
import { useSignedIn } from "@/features/auth/gate";
import { BillButton } from "@/features/payouts/bill-button";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { formatDuration, formatTime, MINUTE } from "@/lib/time";
import type { AttendanceRecord } from "@/services/api/client";
import { APPROVAL } from "./approval";
import { EVENT_ORDER, eventsFor } from "./day";

/** Two times in, two times out, in the order they happen. */
export const DAY_COLUMNS = ["In", "Lunch out", "Lunch in", "Out", { label: "Hours", right: true }, { label: "Food", right: true }, "Status", "Payout", { label: "Open", hidden: true }];

export function DayCells({ day, name, onOpen, onFood }: { day: Omit<AttendanceRecord, "person">; name: string; onOpen: () => void; onFood: () => void }) {
  const mayApprove = useSignedIn().permissions.includes("attendance.approve");
  const status = APPROVAL[day.approval];
  const waiting = day.approval === "PENDING" || day.approval === "CLARIFICATION";
  return (
    <>
      {EVENT_ORDER.map((type) => {
        const at = day.effective[type];
        const needed = eventsFor(day.halfDay).includes(type);
        return <Cell key={type} className={cn("tabular-nums", !at && (needed && day.approval !== "NOT_READY" ? "text-destructive" : "text-muted-foreground"))}>{at ? formatTime(Date.parse(at)) : !needed ? "Half day" : day.approval === "NOT_READY" ? "Not yet" : "Missing"}</Cell>;
      })}
      <Cell right>{formatDuration((day.approvedMinutes ?? day.workedMinutes) * MINUTE)}</Cell>
      <Cell right>
        {mayApprove ? (
          <Button variant="ghost" size="sm" className="-mr-2.5 tabular-nums" aria-label={day.foodCost === null ? `Add food cost for ${name}, ${day.workDate}` : `Food cost for ${name}, ${day.workDate}, ${formatMoney(day.foodCost)}. Change`} onClick={onFood}>
            {day.foodCost === null ? <><Plus aria-hidden />Add</> : <>{formatMoney(day.foodCost)}<Pencil aria-hidden className="size-3.5 text-muted-foreground" /></>}
          </Button>
        ) : day.foodCost === null ? <span className="text-muted-foreground">None</span> : formatMoney(day.foodCost)}
      </Cell>
      <Cell>
        <Status tone={status.tone}><status.icon aria-hidden />{day.approval === "CLARIFICATION" ? "Waiting for a reply" : status.label}</Status>
        {day.flags.length > 0 && <span className="mt-1 block text-xs text-warning">{day.flags.map((flag) => <span key={flag} className="block">{flag}</span>)}</span>}
      </Cell>
      <Cell><BillButton day={day} name={name} /></Cell>
      <ActionCell><Button size="sm" variant={waiting && mayApprove ? "default" : "outline"} onClick={onOpen}>{waiting && mayApprove ? "Check photos" : "Open"}<span className="sr-only"> for {name}, {day.workDate}</span></Button></ActionCell>
    </>
  );
}
