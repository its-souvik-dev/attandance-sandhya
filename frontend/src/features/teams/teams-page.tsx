"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { toast } from "sonner";
import { ActionCell, Cell, DataTable, Row } from "@/components/app/table";
import { Failed, Loading, Nothing, PageHeader } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { FormError, SelectField, TextField } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { useTeams } from "@/features/people/queries";
import { api, call, messageOf, type Team } from "@/services/api/client";

export function TeamsPage() {
  const teams = useTeams();
  const [open, setOpen] = useState<Team | "new" | null>(null);
  return (
    <>
      <PageHeader title="Teams" description="A manager sees only the people on the teams assigned to them."><Button onClick={() => setOpen("new")}><Plus aria-hidden />Create team</Button></PageHeader>
      <div>
        {teams.error ? <Failed error={teams.error} retry={() => teams.refetch()} />
          : !teams.data ? <Loading>Loading teams</Loading>
          : teams.data.length === 0 ? <Nothing title="No teams yet">Create one, then add people to it from their employee record.</Nothing>
          : (
            <DataTable label="Teams" head={["Team", "Manager", { label: "People", right: true }, { label: "Actions", hidden: true }]}>
              {teams.data.map((team) => (
                <Row key={team.id}>
                  <Cell className="font-medium">{team.name}</Cell>
                  <Cell>{team.manager?.fullName ?? <span className="text-warning">No manager</span>}</Cell>
                  <Cell right>{team.memberCount}</Cell>
                  <ActionCell><Button variant="outline" size="sm" aria-label={`Edit ${team.name}`} onClick={() => setOpen(team)}>Edit</Button></ActionCell>
                </Row>
              ))}
            </DataTable>
          )}
      </div>
      {open && <TeamSheet team={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </>
  );
}

const Form = z.object({ name: z.string().trim().min(2, "Enter a team name").max(80), managerId: z.string() });

function TeamSheet({ team, onClose }: { team: Team | null; onClose: () => void }) {
  const client = useQueryClient();
  const managers = useQuery({
    queryKey: ["employees", "managers"], select: (d) => d.items,
    queryFn: () => call(api.GET("/api/v1/employees/", { params: { query: { panel: "manager", status: "active", limit: 100 } } })),
  });
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(Form), defaultValues: { name: team?.name ?? "", managerId: team?.manager?.id ?? "" } });
  const save = useMutation({
    mutationFn: ({ name, managerId }: z.infer<typeof Form>) => {
      const body = { name, managerId: managerId || null };
      return call(team ? api.PATCH("/api/v1/teams/{id}", { params: { path: { id: team.id } }, body }) : api.POST("/api/v1/teams/", { body }));
    },
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ["teams"] }), client.invalidateQueries({ queryKey: ["employees"] })]);
      toast.success(team ? "Team saved" : "Team created");
      onClose();
    },
  });
  return (
    <Modal title={team ? `Edit ${team.name}` : "Create team"} description="Add people to the team from their employee record." onClose={onClose}>
      {!managers.data ? <div className="mt-5">{managers.error ? <FormError>{messageOf(managers.error)}</FormError> : <Loading>Loading</Loading>}</div> : (
        <form onSubmit={handleSubmit((values) => save.mutate(values))} noValidate className="mt-5 grid gap-4">
          <TextField label="Team name" autoFocus error={errors.name?.message} {...register("name")} />
          <SelectField label="Manager" hint={managers.data.length === 0 ? "Add a manager on the Employees page first" : undefined} {...register("managerId")}>
            <option value="">No manager</option>
            {managers.data.map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}
          </SelectField>
          <FormError>{save.error && messageOf(save.error)}</FormError>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending}>{team ? "Save changes" : "Create team"}</Button></div>
        </form>
      )}
    </Modal>
  );
}
