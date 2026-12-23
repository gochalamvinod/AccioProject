import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { cancelOrder } from "@/lib/services/orders";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await context.params;
    const order = await cancelOrder(user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleRouteError(err);
  }
}
