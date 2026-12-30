import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api, call, type Me, type Panel } from "@/services/api/client";

export const HOME: Record<Panel, string> = { admin: "/admin", manager: "/manager", employee: "/employee" };

export const destinationFor = (me: Me) => (me.mustChangePassword ? "/welcome" : HOME[me.role.panel]);

export const meQuery = { queryKey: ["me"], queryFn: () => call(api.GET("/api/v1/auth/me")), staleTime: 60_000 };
export const useMe = () => useQuery(meQuery);

export function useSignOut() {
  const client = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: () => call(api.POST("/api/v1/auth/logout")),
    // Leave even if the request failed; the next visit asks the server again.
    onSettled: () => {
      client.clear();
      router.replace("/login");
    },
  });
}
