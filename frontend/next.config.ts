import type { NextConfig } from "next";

if (!process.env.NEXT_PUBLIC_API_BASE_URL) throw new Error("Set NEXT_PUBLIC_API_BASE_URL. See .env.example.");

const production = process.env.NODE_ENV === "production";
if (production && !process.env.STORAGE_ORIGIN) throw new Error("Set STORAGE_ORIGIN. See .env.example.");

const api = new URL(process.env.NEXT_PUBLIC_API_BASE_URL).origin;
const storage = process.env.STORAGE_ORIGIN && new URL(process.env.STORAGE_ORIGIN).origin;

// Next.js needs inline scripts on prerendered pages. Everything else is limited to this site, the API and photo storage.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${storage}`,
  `connect-src 'self' ${api} ${storage}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const config: NextConfig = {
  reactStrictMode: true,
  // Only the files the server needs, for the Docker image.
  output: "standalone",
  poweredByHeader: false,
  devIndicators: false,
  // The main folder has a lock file too, for its command shortcuts.
  turbopack: { root: import.meta.dirname },
  headers: async () => (production ? [{ source: "/:path*", headers: securityHeaders }] : []),
};

export default config;
