import type { Shift } from "@/services/api/client";

export function ShiftOptions({ shifts }: { shifts: Shift[] }) {
  return (
    <>
      <option value="">Default ({shifts.find((shift) => shift.isDefault)?.name})</option>
      {shifts.filter((shift) => !shift.isDefault).map((shift) => <option key={shift.id} value={shift.id}>{shift.name}</option>)}
    </>
  );
}
