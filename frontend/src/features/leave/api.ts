import { useInfiniteQuery, useQuery, type QueryClient } from "@tanstack/react-query";
import { api, call } from "@/services/api/client";

const PAGE = 20;
const nextOffset = (page: { total: number }, pages: unknown[]) => (pages.length * PAGE < page.total ? pages.length * PAGE : undefined);

export const useBalances = (year: number) => useQuery({ queryKey: ["leave", "balances", year], queryFn: () => call(api.GET("/api/v1/leave/balances", { params: { query: { year } } })), select: (d) => d.items, staleTime: 0 });
export const useOwnLeave = () => useInfiniteQuery({
  queryKey: ["leave", "mine"], queryFn: ({ pageParam }) => call(api.GET("/api/v1/leave/requests", { params: { query: { offset: pageParam, limit: PAGE } } })), initialPageParam: 0, getNextPageParam: nextOffset, staleTime: 0,
});
export const useLeaveQueue = (view: "open" | "decided") => useInfiniteQuery({
  queryKey: ["leave", "review", view], queryFn: ({ pageParam }) => call(api.GET("/api/v1/leave/review", { params: { query: { view, offset: pageParam, limit: PAGE } } })), initialPageParam: 0, getNextPageParam: nextOffset, staleTime: 0,
});
export const useHolidays = (year: number) => useQuery({ queryKey: ["leave", "holidays", year], queryFn: () => call(api.GET("/api/v1/holidays/", { params: { query: { year } } })), select: (d) => d.items });
export const useLeaveTypes = () => useQuery({ queryKey: ["leave", "types"], queryFn: () => call(api.GET("/api/v1/leave/types")), select: (d) => d.items });

/** Leave decides who is expected at work, so attendance is read again too. */
export const refreshLeave = (client: QueryClient) => Promise.all([client.invalidateQueries({ queryKey: ["leave"] }), client.invalidateQueries({ queryKey: ["attendance"] })]);
