import crypto from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { getDb } from "@/db";
import { tokens, users, type UserRow } from "@/db/schema";

export const SESSION_COOKIE_NAME = "twiggy_session";

export type SafeUser = Omit<UserRow, "passwordHash">;

export function toSafeUser(user: UserRow): SafeUser {
  const { passwordHash: _ignored, ...safe } = user;
  return safe;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, hexHash] = storedHash.split(":");
  if (!salt || !hexHash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateRawToken(): string {
  return `tg_${crypto.randomBytes(32).toString("base64url")}`;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function createTokenForUser(
  userId: string,
  kind: "session" | "eval",
  ttlHours: number
): Promise<string> {
  const rawToken = generateRawToken();
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
  const db = getDb();
  await db.insert(tokens).values({
    userId,
    tokenHash: hashToken(rawToken),
    kind,
    expiresAt,
  });
  return rawToken;
}

export async function deleteToken(rawToken: string): Promise<void> {
  const db = getDb();
  await db.delete(tokens).where(eq(tokens.tokenHash, hashToken(rawToken)));
}

export async function getUserById(userId: string): Promise<SafeUser | null> {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return user ? toSafeUser(user) : null;
}

export async function getUserFromToken(rawToken: string): Promise<SafeUser | null> {
  if (!rawToken.trim()) return null;
  const db = getDb();
  const [row] = await db
    .select({ user: users })
    .from(tokens)
    .innerJoin(users, eq(tokens.userId, users.id))
    .where(and(eq(tokens.tokenHash, hashToken(rawToken)), gt(tokens.expiresAt, new Date())))
    .limit(1);

  return row ? toSafeUser(row.user) : null;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const [scheme, value] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== "bearer" || !value) return null;
  return value;
}

export async function getBearerUser(req: Request): Promise<SafeUser | null> {
  const raw = extractBearerToken(req);
  if (!raw) return null;
  return getUserFromToken(raw);
}

export async function getSessionUser(): Promise<SafeUser | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;
  return getUserFromToken(raw);
}

export async function getAuthenticatedUser(req: Request): Promise<SafeUser | null> {
  // Never fall back to session cookies when an explicit Authorization header is supplied.
  if (req.headers.get("authorization")?.trim()) {
    return getBearerUser(req);
  }
  return getSessionUser();
}

export function isHttpsRequest(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0].trim() === "https";
  return req.url.startsWith("https://");
}

export function attachSessionCookie(
  res: NextResponse,
  rawToken: string,
  ttlHours: number,
  secure: boolean
): void {
  res.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: ttlHours * 60 * 60,
  });
}

export function clearSessionCookie(res: NextResponse, secure: boolean): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
  });
}
