import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { QueryProvider } from "@/providers/query-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = { title: { default: "Attendance", template: "%s | Attendance" }, robots: { index: false } };
export const viewport: Viewport = { themeColor: "#ffffff", viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body><QueryProvider><TooltipProvider>{children}</TooltipProvider></QueryProvider><Toaster position="top-center" /></body>
    </html>
  );
}
