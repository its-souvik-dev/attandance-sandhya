import type { Metadata } from "next";
import { RecordsView } from "@/features/attendance/records-view";

export const metadata: Metadata = { title: "Attendance" };

export default function Page() {
  return <RecordsView />;
}
