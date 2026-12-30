import type { Metadata } from "next";
import { MyDay } from "@/features/attendance/today-view";

export const metadata: Metadata = { title: "Today" };

export default function Page() {
  return <MyDay daysHref="/employee/days" />;
}
