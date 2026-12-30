import type { Metadata } from "next";
import { AdminLeave } from "@/features/leave/panels";

export const metadata: Metadata = { title: "Leave" };

export default function Page() {
  return <AdminLeave />;
}
