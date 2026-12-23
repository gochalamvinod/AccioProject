import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { getUserUsuals } from "@/lib/services/usual";

export async function GET(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const usuals = await getUserUsuals(user, 3);
    return NextResponse.json({ usuals });
  } catch (err) {
    return handleRouteError(err);
  }
}
