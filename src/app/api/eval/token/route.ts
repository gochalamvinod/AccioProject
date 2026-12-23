import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createTokenForUser, hashPassword } from "@/lib/auth";
import { resolveCity } from "@/lib/cities";
import { getConfig } from "@/lib/env";
import { evalTokenSchema } from "@/lib/validation";

// Required contract: POST /api/eval/token -> creates fresh user and returns { token }.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = evalTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid eval profile", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const city = resolveCity(parsed.data.city)!;
  const suffix = crypto.randomBytes(6).toString("hex");
  const db = getDb();

  const [created] = await db
    .insert(users)
    .values({
      email: `eval-${suffix}@twiggy.local`,
      name: `Eval User ${suffix}`,
      passwordHash: hashPassword(crypto.randomBytes(24).toString("hex")),
      city: city.name,
      address: city.defaultAddress,
      lat: city.lat,
      lng: city.lng,
      diet: parsed.data.diet,
      allergens: [...new Set(parsed.data.allergens)],
      defaultBudget: parsed.data.budget,
    })
    .returning({ id: users.id });

  const { EVAL_TOKEN_TTL_HOURS } = getConfig();
  const token = await createTokenForUser(created.id, "eval", EVAL_TOKEN_TTL_HOURS);
  return NextResponse.json({ token });
}
