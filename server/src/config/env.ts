import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.url(),
  JWT_SECRET: z.string().min(32),
  FRONTEND_ORIGIN: z.url().refine((v) => new URL(v).origin === v, "must be an origin with no path"),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  LOG_LEVEL: z.enum(["silent", "error", "warn", "info", "debug"]).default("info"),
}).refine((env) => env.NODE_ENV !== "production" || !env.JWT_SECRET.startsWith("local-"), {
  message: "the development JWT_SECRET cannot be used in production",
});

export type Config = z.infer<typeof Env> & { secureCookies: boolean };

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(source);
  if (!parsed.success) throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  return { ...parsed.data, secureCookies: parsed.data.NODE_ENV === "production" };
}
