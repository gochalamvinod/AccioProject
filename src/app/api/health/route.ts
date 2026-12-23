import { count } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { dishes, restaurants } from "@/db/schema";

export async function GET() {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { ok: false, error: "DATABASE_URL is not configured yet" },
      { status: 503 }
    );
  }

  try {
    const db = getDb();
    const [restCount] = await db.select({ count: count() }).from(restaurants);
    const [dishCount] = await db.select({ count: count() }).from(dishes);
    return NextResponse.json({
      ok: true,
      restaurants: restCount?.count ?? 0,
      dishes: dishCount?.count ?? 0,
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Database connection failed" }, { status: 500 });
  }
}
