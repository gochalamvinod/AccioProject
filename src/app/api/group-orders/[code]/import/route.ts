import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { importGroupOrderToHostCart } from "@/lib/services/group-orders";

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { code } = await context.params;
    const result = await importGroupOrderToHostCart(user, code);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
