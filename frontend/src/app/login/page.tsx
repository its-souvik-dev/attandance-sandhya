import type { Metadata } from "next";
import { LoginForm } from "@/features/auth/login-form";
import { WallClock } from "@/features/auth/wall-clock";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] md:grid-cols-[1.1fr_1fr] md:grid-rows-1">
      <section className="flex flex-col justify-between bg-primary px-6 py-8 text-white md:p-14">
        <p className="mb-8 text-lg font-medium">Attendance</p>
        <WallClock />
      </section>
      <section className="grid content-center px-6 py-10 md:px-14">
        <div className="w-full max-w-sm">
          <h1 className="mb-8 text-2xl font-semibold tracking-tight">Sign in</h1>
          <LoginForm />
        </div>
      </section>
    </main>
  );
}
