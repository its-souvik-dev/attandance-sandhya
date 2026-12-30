"use client";

import { useState } from "react";
import { Choices } from "@/components/app/choices";
import { Holidays } from "./holidays";
import { LeaveReview } from "./leave-review";
import { LeaveTypes } from "./leave-types";
import { MyLeave } from "./my-leave";

const ADMIN = { requests: "Requests", holidays: "Holidays", types: "Leave types" };

export function AdminLeave() {
  const [tab, setTab] = useState<keyof typeof ADMIN>("requests");
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Leave</h1>
      <Choices label="Section" className="mt-4 mb-6" options={ADMIN} value={tab} onChange={setTab} />
      {{ requests: <LeaveReview />, holidays: <Holidays />, types: <LeaveTypes /> }[tab]}
    </>
  );
}

export function ManagerLeave() {
  return (
    <div className="grid gap-14">
      <section aria-labelledby="team-leave">
        <h1 id="team-leave" className="mb-4 text-2xl font-semibold tracking-tight">Team leave</h1>
        <LeaveReview />
      </section>
      <div className="border-t border-border pt-10"><MyLeave heading="My leave" /></div>
    </div>
  );
}
