import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { searchRestaurantsSchema } from "@/lib/commerce-validation";
import { handleRouteError } from "@/lib/http";
import { searchRestaurants } from "@/lib/services/restaurants";

function parseBool(value: string | null): boolean | undefined {
  if (value === null) return undefined;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return undefined;
}

function parseNum(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const spiceRaw = searchParams.get("spice");
    const parsed = searchRestaurantsSchema.safeParse({
      city: searchParams.get("city") ?? undefined,
      query: searchParams.get("q") ?? undefined,
      cuisine: searchParams.get("cuisine") ?? undefined,
      vegOnly: parseBool(searchParams.get("vegOnly")),
      jainOnly: parseBool(searchParams.get("jainOnly")),
      spiceLevels: spiceRaw
        ? spiceRaw.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      maxPrice: parseNum(searchParams.get("maxPrice")),
      minRating: parseNum(searchParams.get("minRating")),
      maxEtaMins: parseNum(searchParams.get("maxEta")),
      openOnly: parseBool(searchParams.get("openOnly")),
      limit: parseNum(searchParams.get("limit")),
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid search filters", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const result = await searchRestaurants(user, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
