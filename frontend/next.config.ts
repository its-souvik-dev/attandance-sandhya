import type { NextConfig } from "next";

if (!process.env.NEXT_PUBLIC_API_BASE_URL) throw new Error("Set NEXT_PUBLIC_API_BASE_URL. See .env.example.");

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  // The main folder has a lock file too, for its command shortcuts.
  turbopack: { root: import.meta.dirname },
};

export default config;
