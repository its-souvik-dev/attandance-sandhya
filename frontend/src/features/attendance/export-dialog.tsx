"use client";

import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Choices } from "@/components/app/choices";
import { FormError, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { useSignedIn } from "@/features/auth/gate";
import { dateHere } from "@/lib/time";
import { api, call, messageOf } from "@/services/api/client";

const WHO = { all: "Everyone", employee: "Employees", manager: "Managers" };

function save(file: Blob, name: string) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Downloads attendance as an Excel file: one person's report, or everyone this person may see. */
export function ExportDialog({ person, from: first, to: last, onClose }: { person?: { id: string; fullName: string; employeeCode: string }; from: string; to: string; onClose: () => void }) {
  const me = useSignedIn();
  const mayChooseGroup = !person && me.permissions.includes("attendance.read.all");
  const today = dateHere();
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(last > today ? today : last);
  const [who, setWho] = useState<keyof typeof WHO>("all");
  const download = useMutation({
    mutationFn: async () => {
      const request = api.GET("/api/v1/attendance/export", { params: { query: { from, to, panel: who === "all" ? undefined : who, employeeId: person?.id } }, parseAs: "blob" });
      const file = await call(request);
      const name = /filename="([^"]+)"/.exec((await request).response.headers.get("content-disposition") ?? "")?.[1] ?? "attendance.xlsx";
      return { file: file as Blob, name };
    },
    onSuccess: ({ file, name }) => {
      save(file, name);
      toast.success("Attendance exported", { description: name });
      onClose();
    },
  });
  return (
    <Modal title={person ? `Export ${person.fullName}'s attendance` : "Export attendance"} description={person ? `An Excel report with their name, employee ID ${person.employeeCode}, totals and every day.` : "An Excel file with totals for each person and every day behind them."} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); download.mutate(); }} className="mt-5 grid gap-5">
        {mayChooseGroup && <Choices label="Whose attendance" options={WHO} value={who} onChange={setWho} />}
        <div className="grid grid-cols-2 gap-4">
          <TextField label="From" type="date" required value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} />
          <TextField label="To" type="date" required value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        </div>
        <FormError>{download.error && messageOf(download.error)}</FormError>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={download.isPending}><Download aria-hidden />{download.isPending ? "Preparing file" : "Download Excel file"}</Button>
        </div>
      </form>
    </Modal>
  );
}
