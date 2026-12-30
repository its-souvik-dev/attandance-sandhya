import { useQuery } from "@tanstack/react-query";
import { api, call } from "@/services/api/client";

export const useRoles = () => useQuery({ queryKey: ["roles"], queryFn: () => call(api.GET("/api/v1/roles/")), select: (d) => d.items, staleTime: 5 * 60_000 });
export const useShifts = () => useQuery({ queryKey: ["shifts"], queryFn: () => call(api.GET("/api/v1/shifts/")), select: (d) => d.items });
/** Only the teams the signed-in manager leads. */
export const useMyTeams = () => useQuery({ queryKey: ["teams", "mine"], queryFn: () => call(api.GET("/api/v1/manager/team")), select: (d) => d.teams });
export const useTeams = () => useQuery({ queryKey: ["teams"], queryFn: () => call(api.GET("/api/v1/teams/")), select: (d) => d.items });
