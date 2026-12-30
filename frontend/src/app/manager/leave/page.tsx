import type { Metadata } from "next";
import { ManagerLeave } from "@/features/leave/panels";

export const metadata: Metadata = { title: "Leave" };

export default function Page() {
  return <ManagerLeave />;
}
