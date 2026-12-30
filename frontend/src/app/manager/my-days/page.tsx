import type { Metadata } from "next";
import { MyDays } from "@/features/attendance/my-days";

export const metadata: Metadata = { title: "My days" };

export default function Page() {
  return <MyDays />;
}
