import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { createGroupOrder, listHostGroupOrders } from "@/lib/services/group-orders";

const createSchema = z.object({
  restaurantId: z.string().trim().min(1).max(40),
  title: z.string().trim().min(2).max(60),
});

export async function GET(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const groups = await listHostGroupOrders(user);
    return NextResponse.json({ groups });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid group order input" }, { status: 400 });
    }

    const group = await createGroupOrder(user, parsed.data);
    return NextResponse.json(group, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
