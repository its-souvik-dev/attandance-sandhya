import type { Metadata } from "next";
import { Gate } from "@/features/auth/gate";
import { PanelShell } from "@/features/panels/panel-shell";

export const metadata: Metadata = { title: "Admin" };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <Gate allow="admin"><PanelShell panel="admin">{children}</PanelShell></Gate>;
}
