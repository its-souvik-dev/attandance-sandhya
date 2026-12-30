import type { Metadata } from "next";
import { PersonPage } from "@/features/people/person-page";

export const metadata: Metadata = { title: "Employee" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <PersonPage id={(await params).id} />;
}
