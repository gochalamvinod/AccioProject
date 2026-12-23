import { z } from "zod";

const serverEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(24),
  ORDER_STAGE_SECONDS: z.coerce.number().int().positive().default(60),
});

export function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and configure Neon Postgres.");
  }
  return url;
}

export function getConfig() {
  return serverEnvSchema.parse({
    DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unset",
    SESSION_TTL_HOURS: process.env.SESSION_TTL_HOURS || undefined,
    EVAL_TOKEN_TTL_HOURS: process.env.EVAL_TOKEN_TTL_HOURS || undefined,
    ORDER_STAGE_SECONDS: process.env.ORDER_STAGE_SECONDS || undefined,
  });
}
