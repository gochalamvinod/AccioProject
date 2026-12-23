import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { previewOrderSchema } from "@/lib/commerce-validation";
import { handleRouteError } from "@/lib/http";
import { previewOrder } from "@/lib/services/orders";

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const parsed = previewOrderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid preview options", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const preview = await previewOrder(user, parsed.data);
    return NextResponse.json(preview);
  } catch (err) {
    return handleRouteError(err);
  }
}
