import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { addGroupOrderItem, getGroupOrderView } from "@/lib/services/group-orders";

const addItemSchema = z.object({
  participantName: z.string().trim().min(1).max(40),
  dishId: z.string().trim().min(1).max(40),
  quantity: z.number().int().min(1).max(10),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const viewer = await getAuthenticatedUser(req).catch(() => null);
    const group = await getGroupOrderView(code, viewer);
    return NextResponse.json(group);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = addItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid item" }, { status: 400 });
    }

    const group = await addGroupOrderItem(code, parsed.data);
    return NextResponse.json(group);
  } catch (err) {
    return handleRouteError(err);
  }
}
