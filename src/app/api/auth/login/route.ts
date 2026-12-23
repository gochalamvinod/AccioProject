import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  attachSessionCookie,
  createTokenForUser,
  isHttpsRequest,
  toSafeUser,
  verifyPassword,
} from "@/lib/auth";
import { getConfig } from "@/lib/env";
import { loginSchema } from "@/lib/validation";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email or password format" }, { status: 400 });
  }

  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, parsed.data.email))
    .limit(1);

  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
  }

  const { SESSION_TTL_HOURS } = getConfig();
  const token = await createTokenForUser(user.id, "session", SESSION_TTL_HOURS);
  const res = NextResponse.json({ user: toSafeUser(user) });
  attachSessionCookie(res, token, SESSION_TTL_HOURS, isHttpsRequest(req));
  return res;
}
