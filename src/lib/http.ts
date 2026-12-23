import { NextResponse } from "next/server";
import { GuardrailError } from "./guardrails";

export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof GuardrailError) {
    return NextResponse.json(
      { error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) },
      { status: err.status }
    );
  }
  console.error("Unhandled route error:", err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
