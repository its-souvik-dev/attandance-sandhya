import type { Metadata } from "next";
import { MyDay } from "@/features/attendance/today-view";

export const metadata: Metadata = { title: "My day" };

export default function Page() {
  return <MyDay daysHref="/manager/my-days" />;
}
