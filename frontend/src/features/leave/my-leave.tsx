"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loading, Nothing, Status } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Choices } from "@/components/app/choices";
import { FormError } from "@/components/app/field";
import { Modal } from "@/components/app/modal";
import { cn } from "@/lib/cn";
import { dateHere } from "@/lib/time";
import { api, call, messageOf, type LeaveBalance, type LeaveRequest } from "@/services/api/client";
import { refreshLeave, useBalances, useHolidays, useOwnLeave } from "./api";
import { formatDay, formatDays, formatPeriod, LEAVE_STATUS } from "./format";
import { RequestForm } from "./request-form";

/** The signed-in person's own leave: what is left, what they asked for, and the holidays. */
export function MyLeave({ heading }: { heading?: string }) {
  // Under a page that has its own title this is a section of it.
  const Heading = heading ? "h2" : "h1";
  const today = dateHere();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [asking, setAsking] = useState(false);
  const [withdrawing, setWithdrawing] = useState<LeaveRequest | null>(null);
  const [balances, holidays, requests] = [useBalances(year), useHolidays(year), useOwnLeave()];
  const items = requests.data?.pages.flatMap((page) => page.items) ?? [];
  const failure = balances.error ?? requests.error ?? holidays.error;

  return (
    <div className="grid gap-10">
      <section aria-labelledby="left">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Heading id="left" className="text-2xl font-semibold tracking-tight">{heading ?? "Leave"}</Heading>
          <Button onClick={() => setAsking(true)}>Request leave</Button>
        </div>
        <Choices label="Year" className="mt-4" options={{ [thisYear]: String(thisYear), [thisYear + 1]: String(thisYear + 1) }} value={String(year)} onChange={(value) => setYear(Number(value))} />
        <div className="mt-4"><FormError>{failure && messageOf(failure)}</FormError></div>
        {balances.isPending && <Loading>Loading your leave</Loading>}
        <ul className="grid gap-6">{balances.data?.map((balance) => <Balance key={balance.type.id} balance={balance} />)}</ul>
      </section>

      <section aria-labelledby="requests">
        <h2 id="requests" className="text-lg font-medium">Your requests</h2>
        {requests.data && items.length === 0 && <Nothing className="mt-3 py-8" title="No requests yet">Leave you ask for appears here.</Nothing>}
        <ul className="mt-3 grid gap-3 empty:hidden">
          {items.map((item) => (
            <li key={item.id} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-1 rounded-xl border bg-card p-4">
              <div>
                <p className="font-medium">{formatPeriod(item)}</p>
                <p className="text-sm text-muted-foreground">{item.type.name}, {formatDays(item.days).toLowerCase()}</p>
                <p className="mt-1.5 text-sm">
                  <Status tone={LEAVE_STATUS[item.status].tone}>{LEAVE_STATUS[item.status].label}</Status>{item.decidedBy && (item.status !== "CANCELLED" || item.decisionNote) && ` by ${item.decidedBy}`}
                </p>
                {item.decisionNote && <p className="mt-1 border-l-2 border-border pl-3">{item.decisionNote}</p>}
              </div>
              {(item.status === "PENDING" || (item.status === "APPROVED" && item.startsOn > today)) && <Button variant="outline" onClick={() => setWithdrawing(item)}>Withdraw</Button>}
            </li>
          ))}
        </ul>
        {requests.hasNextPage && <Button variant="outline" className="mt-4" disabled={requests.isFetchingNextPage} onClick={() => requests.fetchNextPage()}>Show more</Button>}
      </section>

      <section aria-labelledby="holidays">
        <h2 id="holidays" className="text-lg font-medium">Holidays in {year}</h2>
        {holidays.data?.length === 0 && <p className="mt-2 text-muted-foreground">Your admin hasn&apos;t added holidays for {year} yet.</p>}
        <ul className="mt-3 grid gap-2">
          {holidays.data?.map((holiday) => <li key={holiday.id} className={cn("grid grid-cols-[11rem_1fr] gap-4", holiday.date < today && "text-muted-foreground")}><span className="tabular-nums">{formatDay(holiday.date)}</span><span>{holiday.name}</span></li>)}
        </ul>
      </section>

      {asking && balances.data && <RequestForm types={balances.data.filter((b) => b.active).map((b) => b.type)} today={today} onClose={() => setAsking(false)} />}
      {withdrawing && <Withdraw request={withdrawing} onClose={() => setWithdrawing(null)} />}
    </div>
  );
}

/** The allowance as a band: solid is taken, hatched is waiting, the rest is still yours. */
function Balance({ balance: { type, yearlyDays, used, pending, remaining } }: { balance: LeaveBalance }) {
  const share = (days: number) => `${Math.min(100, (days / (yearlyDays || 1)) * 100)}%`;
  const spent = [used > 0 && `${formatDays(used).toLowerCase()} approved`, pending > 0 && `${formatDays(pending).toLowerCase()} waiting`].filter(Boolean).join(", ");
  return (
    <li className="grid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-2">
      <span className="font-medium">{type.name}{!type.paid && !/unpaid/i.test(type.name) && <span className="ml-2 text-sm font-normal text-muted-foreground">Unpaid</span>}</span>
      <span className="tabular-nums">{remaining === null ? "No yearly limit" : `${Math.max(0, remaining)} of ${yearlyDays} days left`}</span>
      {yearlyDays !== null && (
        <span aria-hidden className="col-span-2 flex h-3 overflow-hidden rounded-full bg-track">
          <span className="bg-primary" style={{ width: share(used) }} />
          <span className="band-lunch" style={{ width: share(pending) }} />
        </span>
      )}
      {spent && <span className="col-span-2 text-sm text-muted-foreground">{spent[0]!.toUpperCase() + spent.slice(1)}</span>}
    </li>
  );
}

function Withdraw({ request, onClose }: { request: LeaveRequest; onClose: () => void }) {
  const client = useQueryClient();
  const withdraw = useMutation({
    mutationFn: () => call(api.POST("/api/v1/leave/requests/{id}/cancel", { params: { path: { id: request.id } }, body: { version: request.version } })),
    onSuccess: onClose, onSettled: () => refreshLeave(client),
  });
  return (
    <Modal title="Withdraw this leave?" description={`${request.type.name}, ${formatPeriod(request)}. The days go back to your balance.`} onClose={onClose}>
      <div className="mt-4"><FormError>{withdraw.error && messageOf(withdraw.error)}</FormError></div>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Keep it</Button>
        <Button variant="destructive" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw</Button>
      </div>
    </Modal>
  );
}
