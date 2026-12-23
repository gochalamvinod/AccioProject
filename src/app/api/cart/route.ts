import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { addToCartSchema } from "@/lib/commerce-validation";
import { handleRouteError } from "@/lib/http";
import { addToCart, clearCart, viewCart } from "@/lib/services/cart";

export async function GET(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const cart = await viewCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => null);
    const parsed = addToCartSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid cart item", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const cart = await addToCart(user, parsed.data);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const cart = await clearCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
