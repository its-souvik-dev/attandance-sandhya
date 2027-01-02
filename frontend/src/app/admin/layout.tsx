import type { Metadata } from "next";
import { Gate } from "@/features/auth/gate";
import { PanelShell } from "@/features/panels/panel-shell";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = { title: { default: `Admin | ${COMPANY}`, template: `%s | ${COMPANY}` } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <Gate allow="admin"><PanelShell panel="admin">{children}</PanelShell></Gate>;
}
