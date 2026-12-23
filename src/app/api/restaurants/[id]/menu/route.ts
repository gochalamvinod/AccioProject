import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getMenuSchema } from "@/lib/commerce-validation";
import { handleRouteError } from "@/lib/http";
import { getMenu } from "@/lib/services/restaurants";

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

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const spiceRaw = searchParams.get("spice");

    const parsed = getMenuSchema.safeParse({
      restaurantId: id,
      query: searchParams.get("q") ?? undefined,
      vegOnly: parseBool(searchParams.get("vegOnly")),
      jainOnly: parseBool(searchParams.get("jainOnly")),
      spiceLevels: spiceRaw
        ? spiceRaw.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      maxPrice: parseNum(searchParams.get("maxPrice")),
      safeOnly: parseBool(searchParams.get("safeOnly")),
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid menu filters", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const result = await getMenu(user, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
