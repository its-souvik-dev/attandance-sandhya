import type { Metadata } from "next";
import { Logo } from "@/components/app/logo";
import { LoginForm } from "@/features/auth/login-form";
import { WallClock } from "@/features/auth/wall-clock";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] md:grid-cols-[1.1fr_1fr] md:grid-rows-1">
      <section className="flex flex-col justify-between bg-navy px-6 py-8 text-white md:p-14">
        <Logo onDark className="mb-10 w-56 md:w-80" />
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
