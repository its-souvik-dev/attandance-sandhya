"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Failed, Loading, Nothing, PageHeader } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/money";
import { formatCalendarDate, formatDuration, MINUTE } from "@/lib/time";
import { api, call } from "@/services/api/client";
import { BillDialog, Cancelled, DownloadBill } from "./bill-view";

const PAGE = 30;

/** What the signed-in person is paid, one bill per approved day. */
export function MyPayouts() {
  const [open, setOpen] = useState<string | null>(null);
  const bills = useInfiniteQuery({
    queryKey: ["payouts", "mine"], staleTime: 0, initialPageParam: 0,
    queryFn: ({ pageParam }) => call(api.GET("/api/v1/payouts/mine", { params: { query: { offset: pageParam, limit: PAGE } } })),
    getNextPageParam: (page, pages) => (pages.length * PAGE < page.total ? pages.length * PAGE : undefined),
  });
  const items = bills.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <PageHeader title="My payouts" description="A bill for each day of work, once your day is approved." />
      {bills.error ? <Failed error={bills.error} retry={() => bills.refetch()} />
        : bills.isPending ? <Loading>Loading your payouts</Loading>
        : items.length === 0 ? <Nothing title="No payout bills yet">When a bill is created for a day you worked, you can see and download it here.</Nothing>
        : (
          <ul className="grid gap-3">
            {items.map((bill) => (
              <li key={bill.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border bg-card p-4">
                <div className="min-w-0">
                  <p className="font-medium">{formatCalendarDate(bill.workDate, { weekday: "long", day: "numeric", month: "long" })}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">{bill.code}, {formatDuration(bill.minutes * MINUTE)}</p>
                </div>
                <p className={cn("ml-auto text-xl font-semibold tabular-nums", bill.cancelled && "text-muted-foreground line-through")}>{formatMoney(bill.total)}</p>
                <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
                  {bill.cancelled && <Cancelled />}
                  <Button size="sm" variant="ghost" onClick={() => setOpen(bill.id)}>View<span className="sr-only"> {bill.code}</span></Button>
                  <DownloadBill bill={bill} size="sm" label="Download" />
                </div>
              </li>
            ))}
          </ul>
        )}
      {bills.hasNextPage && <Button variant="outline" className="mt-4" disabled={bills.isFetchingNextPage} onClick={() => bills.fetchNextPage()}>Show more</Button>}
      {open && <BillDialog id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
