"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, TextAreaField, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { EVENT_ORDER, eventsFor, firstOutOfOrder, formalName, segmentsOf, totalOf, type DayEvents, type EventType, type HalfDay } from "@/features/attendance/day";
import { formatDuration, toWallTime, resolveShiftTimes } from "@/lib/time";

export type Correctable = { workDate: string; halfDay: HalfDay; effective: DayEvents; suggested?: DayEvents | null };

type CorrectionProps = { title: string; description: string; action: string; item: Correctable; pending: boolean; error: string | null; onClose: () => void; onSave: (times: DayEvents, reason: string) => void };

export function CorrectionDialog({ title, description, action, item, pending, error, onClose, onSave }: CorrectionProps) {
  const [values, setValues] = useState<Record<EventType, string>>(() =>
    Object.fromEntries(EVENT_ORDER.map((type) => {
      const at = item.suggested?.[type] ?? item.effective[type];
      return [type, at === undefined ? "" : toWallTime(at)];
    })) as Record<EventType, string>);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);

  const order = eventsFor(item.halfDay);
  const filled = order.every((type) => values[type] !== "");
  const instants = filled ? resolveShiftTimes(item.workDate, order.map((type) => values[type])) : [];
  const times: DayEvents = Object.fromEntries(order.flatMap((type, i) => (filled ? [[type, instants[i]]] : [])));
  const span = filled ? instants.at(-1)! - instants[0]! : 0;
  const timeError = !filled ? item.halfDay ? "Enter both times." : "Enter all four times." : firstOutOfOrder(times, item.halfDay) || span > 20 * 3_600_000 ? "Each time must be later than the one before it." : null;
  const unchanged = order.every((type) => times[type] !== undefined && item.effective[type] !== undefined && toWallTime(times[type]!) === toWallTime(item.effective[type]!));

  const save = () => {
    setTried(true);
    if (timeError || unchanged || !reason.trim()) return;
    // Untouched events keep their exact recorded instant, seconds included.
    const merged = Object.fromEntries(order.map((type) => {
      const current = item.effective[type];
      return [type, current !== undefined && toWallTime(current) === values[type] ? current : times[type]];
    }));
    onSave(merged, reason.trim());
  };

  return (
    <Modal title={title} description={description} onClose={onClose}>
      <div className="mt-5 grid grid-cols-2 gap-4">
        {order.map((type) => (
          <TextField key={type} label={formalName(type, item.halfDay)} type="time" value={values[type]} onChange={(e) => setValues({ ...values, [type]: e.target.value })} />
        ))}
      </div>
      <p aria-live="polite" className="mt-4 text-sm">
        {timeError ? <span className="text-destructive">{timeError}</span> : unchanged ? (tried ? <span className="text-destructive">Change at least one time.</span> : "No changes yet.") : `New total: ${formatDuration(totalOf(segmentsOf(times, item.halfDay), "work"))}`}
      </p>
      <TextAreaField label="Reason" className="mt-5" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} error={tried && !reason.trim() ? "Give a reason for the correction." : undefined} />
      <div className="mt-4"><FormError>{error}</FormError></div>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={pending}>{action}</Button>
      </div>
    </Modal>
  );
}

const NOTES = {
  reject: { label: "Reason", missing: "Give a reason.", action: "Reject", variant: "destructive" },
  ask: { label: "Question", missing: "Write your question.", action: "Send question", variant: "default" },
  revoke: { label: "Reason", missing: "Give a reason.", action: "Withdraw approval", variant: "destructive" },
  reply: { label: "Your reply", missing: "Write your reply.", action: "Send reply", variant: "default" },
} as const;

type NoteProps = { kind: keyof typeof NOTES; title: string; description: string; pending: boolean; error: string | null; onClose: () => void; onSave: (note: string) => void };

export function NoteDialog({ kind, title, description, pending, error, onClose, onSave }: NoteProps) {
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const copy = NOTES[kind];
  return (
    <Modal title={title} description={description} onClose={onClose}>
      <TextAreaField label={copy.label} className="mt-5" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} error={tried && !note.trim() ? copy.missing : undefined} />
      <div className="mt-4"><FormError>{error}</FormError></div>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant={copy.variant} disabled={pending} onClick={() => { setTried(true); if (note.trim()) onSave(note.trim()); }}>{copy.action}</Button>
      </div>
    </Modal>
  );
}
