import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getAuthenticatedUser, toSafeUser } from "@/lib/auth";
import { resolveCity } from "@/lib/cities";
import { profileUpdateSchema } from "@/lib/validation";

export async function GET(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ user });
}

export async function PATCH(req: Request) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = profileUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid profile update", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const updates: Partial<typeof users.$inferInsert> = {};
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.diet !== undefined) updates.diet = parsed.data.diet;
  if (parsed.data.allergens !== undefined) {
    updates.allergens = [...new Set(parsed.data.allergens)];
  }
  if (parsed.data.defaultBudget !== undefined) {
    updates.defaultBudget = parsed.data.defaultBudget;
  }
  if (parsed.data.city !== undefined) {
    const city = resolveCity(parsed.data.city)!;
    updates.city = city.name;
    updates.lat = city.lat;
    updates.lng = city.lng;
    if (parsed.data.address === undefined) {
      updates.address = city.defaultAddress;
    }
  }
  if (parsed.data.address !== undefined) {
    updates.address = parsed.data.address;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ user });
  }

  const db = getDb();
  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, user.id))
    .returning();

  return NextResponse.json({ user: toSafeUser(updated) });
}
