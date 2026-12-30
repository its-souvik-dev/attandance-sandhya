import type { Metadata } from "next";
import { Gate } from "@/features/auth/gate";
import { PanelShell } from "@/features/panels/panel-shell";

export const metadata: Metadata = { title: "Manager" };

export default function ManagerLayout({ children }: { children: React.ReactNode }) {
  return <Gate allow="manager"><PanelShell panel="manager">{children}</PanelShell></Gate>;
}
