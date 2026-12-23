import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  attachSessionCookie,
  createTokenForUser,
  hashPassword,
  isHttpsRequest,
  toSafeUser,
} from "@/lib/auth";
import { resolveCity } from "@/lib/cities";
import { getConfig } from "@/lib/env";
import { signupSchema } from "@/lib/validation";

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code === "23505" || record.cause?.code === "23505";
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid signup data", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const city = resolveCity(parsed.data.city)!;
  const db = getDb();

  try {
    const [created] = await db
      .insert(users)
      .values({
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash: hashPassword(parsed.data.password),
        city: city.name,
        address: parsed.data.address ?? city.defaultAddress,
        lat: city.lat,
        lng: city.lng,
        diet: parsed.data.diet,
        allergens: [...new Set(parsed.data.allergens)],
        defaultBudget: parsed.data.defaultBudget,
      })
      .returning();

    const { SESSION_TTL_HOURS } = getConfig();
    const token = await createTokenForUser(created.id, "session", SESSION_TTL_HOURS);
    const res = NextResponse.json({ user: toSafeUser(created) }, { status: 201 });
    attachSessionCookie(res, token, SESSION_TTL_HOURS, isHttpsRequest(req));
    return res;
  } catch (err) {
    if (isUniqueViolation(err)) {
      return NextResponse.json({ error: "An account with that email already exists" }, { status: 409 });
    }
    return NextResponse.json({ error: "Failed to create account" }, { status: 500 });
  }
}
