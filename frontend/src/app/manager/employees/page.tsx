import type { Metadata } from "next";
import { EmployeesPage } from "@/features/people/employees-page";

export const metadata: Metadata = { title: "Employees" };

export default function Page() {
  return <EmployeesPage />;
}
