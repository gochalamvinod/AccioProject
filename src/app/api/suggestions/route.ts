import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { getContextualSuggestions } from "@/lib/suggestions";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const suggestions = await getContextualSuggestions(user);
    return NextResponse.json(suggestions);
  } catch (err) {
    return handleRouteError(err);
  }
}
