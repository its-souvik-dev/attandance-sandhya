import type { Metadata } from "next";
import { Gate } from "@/features/auth/gate";
import { PanelShell } from "@/features/panels/panel-shell";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = { title: { default: `Manager | ${COMPANY}`, template: `%s | ${COMPANY}` } };

export default function ManagerLayout({ children }: { children: React.ReactNode }) {
  return <Gate allow="manager"><PanelShell panel="manager">{children}</PanelShell></Gate>;
}
