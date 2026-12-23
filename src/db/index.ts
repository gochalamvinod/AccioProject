import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { getDatabaseUrl } from "@/lib/env";
import * as schema from "./schema";

type Database = NeonHttpDatabase<typeof schema>;

let cachedDb: Database | null = null;

// Lazy init so `next build` can import routes before DATABASE_URL is configured.
export function getDb(): Database {
  if (!cachedDb) {
    const sql = neon(getDatabaseUrl());
    cachedDb = drizzle(sql, { schema });
  }
  return cachedDb;
}
