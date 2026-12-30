"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormError, SelectField, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { api, call, messageOf, type LeaveBalance } from "@/services/api/client";
import { refreshLeave } from "./api";
import { formatDays } from "./format";

const Form = z.object({
  typeId: z.string().min(1), startsOn: z.string().min(1, "Choose a date"), endsOn: z.string().min(1, "Choose a date"), part: z.enum(["FULL", "FIRST", "SECOND"]), note: z.string().trim().max(500),
}).refine((v) => !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn, { path: ["endsOn"], message: "Can't be before the first day" });

export function RequestForm({ types, today, onClose }: { types: LeaveBalance["type"][]; today: string; onClose: () => void }) {
  const client = useQueryClient();
  const { register, handleSubmit, control, setValue, getValues, formState: { errors } } = useForm({
    resolver: zodResolver(Form), defaultValues: { typeId: types[0]?.id ?? "", startsOn: today, endsOn: today, part: "FULL" as const, note: "" },
  });
  const [startsOn, endsOn, part] = useWatch({ control, name: ["startsOn", "endsOn", "part"] });
  const single = startsOn === endsOn;
  const halfDay = single && part !== "FULL" ? part : null;
  const cost = useQuery({
    queryKey: ["leave", "measure", startsOn, endsOn, halfDay], enabled: Boolean(startsOn && endsOn && endsOn >= startsOn), retry: false,
    queryFn: () => call(api.GET("/api/v1/leave/measure", { params: { query: { startsOn, endsOn, ...(halfDay && { halfDay }) } } })),
  });
  const send = useMutation({
    mutationFn: ({ typeId, note }: z.output<typeof Form>) => call(api.POST("/api/v1/leave/requests", { body: { typeId, startsOn, endsOn, halfDay, note: note || null } })),
    onSuccess: async () => { await refreshLeave(client); onClose(); },
  });
  const first = register("startsOn", { onChange: () => { if (getValues("endsOn") < getValues("startsOn")) setValue("endsOn", getValues("startsOn")); } });

  return (
    <Modal title="Request leave" description="Your manager or an admin decides. You can withdraw it until it starts." onClose={onClose}>
      <form onSubmit={handleSubmit((values) => send.mutate(values))} noValidate className="mt-5 grid gap-4">
        <SelectField label="Type" error={errors.typeId?.message} {...register("typeId")}>{types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</SelectField>
        <div className="grid items-start gap-4 min-[26rem]:grid-cols-2">
          <TextField label="First day" type="date" error={errors.startsOn?.message} {...first} />
          <TextField label="Last day" type="date" min={startsOn} error={errors.endsOn?.message} {...register("endsOn")} />
        </div>
        {single && (
          <SelectField label="How much of the day" hint={halfDay ? "You record two photos that day: when you start and when you finish." : undefined} {...register("part")}>
            <option value="FULL">Full day</option><option value="FIRST">First half</option><option value="SECOND">Second half</option>
          </SelectField>
        )}
        <TextField label="Note, optional" maxLength={500} hint="Seen by the people who decide" {...register("note")} />
        <div aria-live="polite" className="text-sm">
          {cost.data && (cost.data.days === 0 ? <p>You have no shift on these dates, so no leave is needed.</p> : <p>This uses {formatDays(cost.data.days).toLowerCase()} of leave. Days off are not counted.</p>)}
          {cost.data && cost.data.holidays.length > 0 && <p className="text-muted-foreground">Holidays not counted: {cost.data.holidays.map((h) => h.name).join(", ")}.</p>}
          {cost.error && <p className="text-destructive">{messageOf(cost.error)}</p>}
        </div>
        <FormError>{send.error && messageOf(send.error)}</FormError>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={send.isPending || cost.data?.days === 0 || cost.isError}>Send request</Button></div>
      </form>
    </Modal>
  );
}
