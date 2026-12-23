import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { trackOrder } from "@/lib/services/orders";
import { handleRouteError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// G3: Live order tracking over SSE (bounded to 55s so Vercel serverless exits cleanly; client reconnects).
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await context.params;
    // Validate ownership before opening the stream.
    const initial = await trackOrder(user, id);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: unknown) => {
          controller.enqueue(encoder.encode(`event: status\ndata: ${JSON.stringify(payload)}\n\n`));
        };

        try {
          send(initial);
          if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
            controller.close();
            return;
          }

          const started = Date.now();
          while (!req.signal.aborted && Date.now() - started < 55_000) {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            if (req.signal.aborted) break;
            const latest = await trackOrder(user, id);
            send(latest);
            if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
              break;
            }
          }
        } catch {
          // Stream aborted or order vanished; close cleanly.
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed.
          }
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
