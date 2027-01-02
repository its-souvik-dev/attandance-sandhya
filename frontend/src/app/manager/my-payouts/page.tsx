import type { Metadata } from "next";
import { MyPayouts } from "@/features/payouts/my-payouts";

export const metadata: Metadata = { title: "My payouts" };

export default function Page() {
  return <MyPayouts />;
}
