"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Loading } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { FormError, PasswordField, SelectField, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { useSignedIn } from "@/features/auth/gate";
import { dateHere } from "@/lib/time";
import { api, call, messageOf, type Employee } from "@/services/api/client";
import { Credentials } from "./credentials";
import { generateDefaultPassword } from "./default-password";
import { personalBody, personalDefaults, personalFields, PersonalInputs } from "./personal";
import { ShiftOptions } from "./shift-options";
import { useRoles, useShifts, useTeams } from "./queries";

const Details = z.object({ ...personalFields, joinedOn: z.string().min(1, "Choose a date"), fullName: z.string().trim().min(2, "Enter their full name").max(120), jobTitle: z.string().trim().max(120), roleId: z.string(), teamId: z.string(), shiftId: z.string() });
const Reset = z.object({ defaultPassword: z.string().min(8, "Use at least 8 characters").max(128) });

function useChange<T>(action: (value: T) => Promise<unknown>, onDone?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ["employees"] }), client.invalidateQueries({ queryKey: ["teams"] }), client.invalidateQueries({ queryKey: ["attendance"] })]);
      if (onDone) toast.success("Changes saved");
      onDone?.();
    },
  });
}

export const usePerson = (id: string) => useQuery({ queryKey: ["employees", "one", id], queryFn: () => call(api.GET("/api/v1/employees/{id}", { params: { path: { id } } })), staleTime: 0 });

export function EditEmployee({ id, onClose }: { id: string; onClose: () => void }) {
  const person = usePerson(id);
  // Opens on details that were just read, then stays open: a later refresh must not clear what was typed.
  const [opened, setOpened] = useState<Employee>();
  if (!opened && person.data && !person.isFetching) setOpened(person.data);
  if (opened) return <EditPerson person={opened} onClose={onClose} />;
  return (
    <Modal title="Edit employee" description="Their details, role and sign-in." onClose={onClose}>
      <div className="mt-5">{person.error ? <FormError>{messageOf(person.error)}</FormError> : <Loading>Loading</Loading>}</div>
    </Modal>
  );
}

export function DeleteEmployee({ person, onClose, onDeleted = onClose }: { person: { id: string; fullName: string; employeeCode: string }; onClose: () => void; onDeleted?: () => void }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => call(api.DELETE("/api/v1/employees/{id}", { params: { path: { id: person.id } } })),
    onSuccess: () => {
      toast.success(`${person.fullName} was deleted`);
      onDeleted();
      client.removeQueries({ queryKey: ["employees", "one", person.id] });
      return Promise.all(["employees", "teams", "attendance", "leave"].map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
  });
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="sm:max-w-lg">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>Delete {person.fullName}?</AlertDialogTitle>
          <AlertDialogDescription>This can&apos;t be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="grid list-disc gap-2 pl-5 text-sm">
          <li>{person.employeeCode} is signed out now and can never sign in again. The ID can&apos;t be reused.</li>
          <li>Their phone, email, address, date of birth and emergency contact are erased.</li>
          <li>Their attendance, photos, food cost and leave stay in your records.</li>
        </ul>
        <p className="text-sm text-muted-foreground">To block someone for a while, use Deactivate under Edit instead.</p>
        <FormError>{remove.error && messageOf(remove.error)}</FormError>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep them</AlertDialogCancel>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>Delete for good</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function EditPerson({ person, onClose }: { person: Employee; onClose: () => void }) {
  const me = useSignedIn();
  const own = me.employeeId === person.id;
  const [view, setView] = useState<"details" | "reset" | "deactivate">("details");
  const path = { params: { path: { id: person.id } } };
  const setStatus = useChange((status: "active" | "deactivated") => call(api.POST("/api/v1/employees/{id}/status", { ...path, body: { status } })), onClose);

  if (!me.permissions.includes("employees.manage")) {
    return <Modal title={person.fullName} description={`Employee ID ${person.employeeCode}. An admin changes their role, team and shift.`} onClose={onClose}><TeamForm person={person} onClose={onClose} /></Modal>;
  }
  if (view === "reset") return <ResetPassword person={person} onClose={onClose} onBack={() => setView("details")} />;
  if (view === "deactivate") {
    return (
      <Modal title={`Deactivate ${person.fullName}?`} description="They are signed out at once and can't sign in. Their records stay, and you can reactivate them later." onClose={onClose}>
        <div className="mt-6 grid gap-4">
          <FormError>{setStatus.error && messageOf(setStatus.error)}</FormError>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setView("details")}>Back</Button>
            <Button variant="destructive" disabled={setStatus.isPending} onClick={() => setStatus.mutate("deactivated")}>Deactivate</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={person.fullName} description={`Employee ID ${person.employeeCode}`} onClose={onClose}>
      <DetailsForm person={person} own={own} onClose={onClose} />
      {own ? (
        <p className="mt-6 border-t border-border pt-5 text-sm text-muted-foreground">This is you. Change your password on the Account page.</p>
      ) : (
        <div className="mt-6 grid gap-3 border-t border-border pt-5">
          <FormError>{setStatus.error && messageOf(setStatus.error)}</FormError>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setView("reset")}>Set a new default password</Button>
            {person.status === "active"
              ? <Button variant="destructive" onClick={() => setView("deactivate")}>Deactivate</Button>
              : <Button variant="outline" disabled={setStatus.isPending} onClick={() => setStatus.mutate("active")}>Reactivate</Button>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function DetailsForm({ person, own, onClose }: { person: Employee; own: boolean; onClose: () => void }) {
  const roles = useRoles();
  const teams = useTeams();
  const shifts = useShifts();
  const ready = roles.data && teams.data && shifts.data;
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(Details), defaultValues: { ...personalDefaults(person), joinedOn: person.joinedOn, fullName: person.fullName, jobTitle: person.jobTitle ?? "", roleId: person.role.id, teamId: person.team?.id ?? "", shiftId: person.shift?.id ?? "" },
  });
  const save = useChange((v: z.infer<typeof Details>) => call(api.PATCH("/api/v1/employees/{id}", {
    params: { path: { id: person.id } },
    body: { ...personalBody(v), joinedOn: v.joinedOn, fullName: v.fullName, jobTitle: v.jobTitle || null, teamId: v.teamId || null, shiftId: v.shiftId || null, ...(!own && { roleId: v.roleId }) },
  })), onClose);

  if (!ready) return roles.error || teams.error || shifts.error ? <div className="mt-5"><FormError>{messageOf(roles.error ?? teams.error ?? shifts.error)}</FormError></div> : <p role="status" className="mt-5 text-muted-foreground">Loading</p>;
  return (
    <form onSubmit={handleSubmit((values) => save.mutate(values))} noValidate className="mt-5 grid gap-4">
      <TextField label="Full name" error={errors.fullName?.message} {...register("fullName")} />
      <TextField label="Job title" {...register("jobTitle")} />
      <div className="grid grid-cols-2 items-start gap-4">
        {own ? <TextField label="Role" value={person.role.name} readOnly hint="You can't change your own role" /> : (
          <SelectField label="Role" {...register("roleId")}>{roles.data.filter((role) => role.panel !== "admin" || role.id === person.role.id).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</SelectField>
        )}
        <SelectField label="Team" {...register("teamId")}>
          <option value="">No team</option>
          {teams.data.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
        </SelectField>
      </div>
      <SelectField label="Shift" hint="A change applies from today. A day already started keeps its shift." {...register("shiftId")}><ShiftOptions shifts={shifts.data} /></SelectField>
      <TextField label="Joined on" type="date" max={dateHere()} error={errors.joinedOn?.message} {...register("joinedOn")} />
      <PersonalInputs register={register} errors={errors} />
      <FormError>{save.error && messageOf(save.error)}</FormError>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending}>Save changes</Button></div>
    </form>
  );
}

const TeamDetails = z.object({ ...personalFields, fullName: z.string().trim().min(2, "Enter their full name").max(120), jobTitle: z.string().trim().max(120) });

/** What a manager can change for someone on their team. */
function TeamForm({ person, onClose }: { person: Employee; onClose: () => void }) {
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(TeamDetails), defaultValues: { ...personalDefaults(person), fullName: person.fullName, jobTitle: person.jobTitle ?? "" } });
  const save = useChange((v: z.infer<typeof TeamDetails>) => call(api.PATCH("/api/v1/employees/{id}", { params: { path: { id: person.id } }, body: { ...personalBody(v), fullName: v.fullName, jobTitle: v.jobTitle || null } })), onClose);
  return (
    <form onSubmit={handleSubmit((values) => save.mutate(values))} noValidate className="mt-5 grid gap-4">
      <TextField label="Full name" error={errors.fullName?.message} {...register("fullName")} />
      <TextField label="Job title" error={errors.jobTitle?.message} {...register("jobTitle")} />
      <PersonalInputs register={register} errors={errors} />
      <FormError>{save.error && messageOf(save.error)}</FormError>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending}>Save changes</Button></div>
    </form>
  );
}

function ResetPassword({ person, onClose, onBack }: { person: Employee; onClose: () => void; onBack: () => void }) {
  const { register, handleSubmit, setValue, getValues, formState: { errors } } = useForm({ resolver: zodResolver(Reset), defaultValues: { defaultPassword: "" } });
  const reset = useChange((body: z.infer<typeof Reset>) => call(api.POST("/api/v1/employees/{id}/reset-password", { params: { path: { id: person.id } }, body })));
  if (reset.isSuccess) {
    return (
      <Modal title="New default password set" description={`${person.fullName} has been signed out everywhere.`} onClose={onClose}>
        <Credentials employeeCode={person.employeeCode} password={getValues("defaultPassword")} onDone={onClose} />
      </Modal>
    );
  }
  return (
    <Modal title={`New default password for ${person.fullName}`} description="Their current password stops working and they are signed out everywhere." onClose={onClose}>
      <form onSubmit={handleSubmit((values) => reset.mutate(values))} noValidate autoComplete="off" className="mt-5 grid gap-4">
        <div className="grid grid-cols-[1fr_auto] items-start gap-2">
          <PasswordField label="Default password" autoComplete="new-password" autoFocus error={errors.defaultPassword?.message} {...register("defaultPassword")} />
          <Button variant="outline" className="mt-6.5" onClick={() => setValue("defaultPassword", generateDefaultPassword(), { shouldValidate: true })}>Generate</Button>
        </div>
        <FormError>{reset.error && messageOf(reset.error)}</FormError>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onBack}>Back</Button><Button type="submit" disabled={reset.isPending}>Set password</Button></div>
      </form>
    </Modal>
  );
}
