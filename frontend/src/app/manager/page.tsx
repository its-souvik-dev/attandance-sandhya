import type { Metadata } from "next";
import { LiveView } from "@/features/team/team-view";

export const metadata: Metadata = { title: "My team" };

export default function Page() {
  return <LiveView empty="An admin assigns teams to managers and people to teams. Ask them to set up yours." />;
}
