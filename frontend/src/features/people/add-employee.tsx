"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { FormError, PasswordField, SelectField, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { Loading } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { dateHere } from "@/lib/time";
import { api, call, messageOf, type Panel, type Role, type Shift, type Team } from "@/services/api/client";
import { Credentials } from "./credentials";
import { generateDefaultPassword } from "./default-password";
import { personalBody, personalDefaults, personalFields, PersonalInputs } from "./personal";
import { ShiftOptions } from "./shift-options";
import { useMyTeams, useRoles, useShifts, useTeams } from "./queries";

const Form = z.object({
  fullName: z.string().trim().min(2, "Enter their full name").max(120),
  jobTitle: z.string().trim().max(120),
  roleId: z.string(),
  teamId: z.string(),
  shiftId: z.string(),
  joinedOn: z.string().min(1, "Choose a date"),
  ...personalFields,
  defaultPassword: z.string().min(8, "Use at least 8 characters").max(128),
});
const TeamForm = Form.extend({ teamId: z.string().min(1, "Choose a team") });

/** There is only ever one admin, created on the server. */
type Addable = Exclude<Panel, "admin">;
const START: Record<Addable, string> = { manager: "MGR", employee: "EMP" };
const describe = (panel: Addable) => `Their ID is made for them and starts with ${START[panel]}. They sign in with it and the default password you set.`;

/** For admins: managers and employees. */
export function AddPerson({ panel, onClose }: { panel: Addable; onClose: () => void }) {
  const [roles, teams, shifts] = [useRoles(), useTeams(), useShifts()];
  if (roles.data && teams.data && shifts.data) return <AddForm admin={{ panel, roles: roles.data.filter((role) => role.panel !== "admin"), shifts: shifts.data }} teams={teams.data} onClose={onClose} />;
  const error = roles.error ?? teams.error ?? shifts.error;
  return <Modal title={`Add ${panel}`} description={describe(panel)} onClose={onClose}><div className="mt-5">{error ? <FormError>{messageOf(error)}</FormError> : <Loading>Loading</Loading>}</div></Modal>;
}

/** For managers: employees only, on a team they lead. */
export function AddForMyTeam({ onClose }: { onClose: () => void }) {
  const teams = useMyTeams();
  if (teams.data?.length) return <AddForm teams={teams.data} onClose={onClose} />;
  return (
    <Modal title="Add employee" description={teams.data ? "You don't lead a team yet. Ask an admin to give you one, then add people to it here." : describe("employee")} onClose={onClose}>
      <div className="mt-5">{teams.data ? <div className="flex justify-end"><Button onClick={onClose}>Close</Button></div> : teams.error ? <FormError>{messageOf(teams.error)}</FormError> : <Loading>Loading</Loading>}</div>
    </Modal>
  );
}

type FormProps = { admin?: { panel: Addable; roles: Role[]; shifts: Shift[] }; teams: (Pick<Team, "id" | "name"> & Partial<Pick<Team, "manager">>)[]; onClose: () => void };

function AddForm({ admin, teams, onClose }: FormProps) {
  const client = useQueryClient();
  const { register, handleSubmit, setValue, getValues, control, formState: { errors } } = useForm({
    resolver: zodResolver(admin ? Form : TeamForm),
    defaultValues: {
      fullName: "", jobTitle: "", roleId: admin?.roles.find((role) => role.key === admin.panel)?.id ?? "", teamId: !admin && teams.length === 1 ? teams[0]!.id : "",
      shiftId: "", defaultPassword: "", joinedOn: dateHere(), ...personalDefaults(),
    },
  });
  const [leads, setLeads] = useState<string[]>([]);
  const roleId = useWatch({ control, name: "roleId" });
  const role = admin?.roles.find((option) => option.id === roleId);
  const panel = role?.panel === "manager" ? "manager" : "employee";
  const create = useMutation({
    mutationFn: (v: z.infer<typeof Form>) => call(api.POST("/api/v1/employees/", {
      body: {
        fullName: v.fullName, jobTitle: v.jobTitle || null, joinedOn: v.joinedOn, ...personalBody(v), defaultPassword: v.defaultPassword,
        teamId: panel === "employee" ? v.teamId || null : null,
        ...(admin && { roleId: v.roleId, shiftId: v.shiftId || null, managesTeamIds: panel === "manager" ? leads : [] }),
      },
    })),
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: ["employees"] }), client.invalidateQueries({ queryKey: ["teams"] })]),
  });

  if (create.data) {
    return (
      <Modal title={`${create.data.fullName} can sign in`} description="Their account is ready." onClose={onClose}>
        <Credentials employeeCode={create.data.employeeCode} password={getValues("defaultPassword")} onDone={onClose} />
      </Modal>
    );
  }
  const title = `Add ${(role?.name ?? "Employee").toLowerCase()}`;
  return (
    <Modal title={title} description={describe(panel)} onClose={onClose}>
      <form onSubmit={handleSubmit((values) => create.mutate(values))} noValidate autoComplete="off" className="mt-5 grid gap-4">
        <TextField label="Full name" autoFocus error={errors.fullName?.message} {...register("fullName")} />
        <div className="grid grid-cols-2 items-start gap-4">
          <TextField label="Job title" {...register("jobTitle")} />
          {admin && (
            <SelectField label="Role" {...register("roleId")}>
              {admin.roles.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
            </SelectField>
          )}
          {panel === "employee" && (
            <SelectField label="Team" error={errors.teamId?.message} {...register("teamId")}>
              {(admin || teams.length > 1) && <option value="">{admin ? "No team" : "Choose a team"}</option>}
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </SelectField>
          )}
          {admin && <SelectField label="Shift" {...register("shiftId")}><ShiftOptions shifts={admin.shifts} /></SelectField>}
          <TextField label="Joined on" type="date" max={dateHere()} error={errors.joinedOn?.message} {...register("joinedOn")} />
        </div>
        {panel === "manager" && (
          <FieldSet className="gap-2">
            <FieldLegend variant="label">Teams they manage</FieldLegend>
            {teams.map((team) => (
              <label key={team.id} className="flex min-h-9 items-center gap-3 text-sm">
                <Checkbox checked={leads.includes(team.id)} onCheckedChange={(on) => setLeads(on === true ? [...leads, team.id] : leads.filter((id) => id !== team.id))} />
                <span>{team.name}{team.manager && <span className="block text-xs text-muted-foreground">Takes over from {team.manager.fullName}</span>}</span>
              </label>
            ))}
            <FieldDescription>{teams.length === 0 ? "No teams yet. Create one on the Teams page and choose this manager there." : "They see, approve and add people only on these teams."}</FieldDescription>
          </FieldSet>
        )}
        <div className="grid grid-cols-[1fr_auto] items-start gap-2">
          <PasswordField label="Default password" autoComplete="new-password" hint="They must replace it at first sign-in" error={errors.defaultPassword?.message} {...register("defaultPassword")} />
          <Button variant="outline" className="mt-6.5" onClick={() => setValue("defaultPassword", generateDefaultPassword(), { shouldValidate: true })}>Generate</Button>
        </div>
        <PersonalInputs register={register} errors={errors} />
        <FormError>{create.error && messageOf(create.error)}</FormError>
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={create.isPending}>{title}</Button>
        </div>
      </form>
    </Modal>
  );
}
