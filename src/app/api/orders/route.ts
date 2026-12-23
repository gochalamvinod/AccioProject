import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { placeOrderSchema } from "@/lib/commerce-validation";
import { handleRouteError } from "@/lib/http";
import { listOrders, placeOrder } from "@/lib/services/orders";

export async function GET(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const orders = await listOrders(user);
    return NextResponse.json({ orders });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => null);
    const parsed = placeOrderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid order request", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const order = await placeOrder(user, parsed.data);
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
