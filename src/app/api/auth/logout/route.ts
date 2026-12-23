import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  clearSessionCookie,
  deleteToken,
  isHttpsRequest,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";

export async function POST(req: Request) {
  const store = await cookies();
  const rawToken = store.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    await deleteToken(rawToken);
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res, isHttpsRequest(req));
  return res;
}
