import type { Metadata } from "next";
import { LiveView } from "@/features/team/team-view";

export const metadata: Metadata = { title: "Today" };

export default function Page() {
  return <LiveView empty="People appear here once you add employees or managers." />;
}
