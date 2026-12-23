import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import {
  canGenieAckHighValue,
  canGeniePlaceOrder,
  extractUserText,
  isAffirmativeApproval,
  type InspectableMessage,
} from "./approval";
import type { SafeUser } from "./auth";

type ToolFn = { execute?: (args: unknown, opts: unknown) => Promise<unknown> };
type GuardedToolMap = Record<string, ToolFn>;

const CUISINE_KEYWORDS: Array<[RegExp, string]> = [
  [/south\s*indian|dosa|idli|vada|upma|sambar/i, "South Indian"],
  [/north\s*indian|paneer|dal|naan|roti|curry/i, "North Indian"],
  [/chinese|noodle|manchurian|fried\s*rice|schezwan/i, "Chinese"],
  [/biryani/i, "Biryani"],
  [/street\s*food|chaat|dabeli|pani\s*puri|samosa/i, "Street Food"],
  [/healthy|salad|bowl/i, "Healthy"],
  [/dessert|sweet|gulab|rasmalai|brownie|cake|ice\s*cream/i, "Desserts"],
  [/seafood|prawn|fish|crab/i, "Seafood"],
];

function parseToolPayload(output: unknown): Record<string, unknown> | null {
  if (!output || typeof output !== "object") return null;
  const obj = output as Record<string, unknown>;
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    return obj.structuredContent as Record<string, unknown>;
  }
  if (Array.isArray(obj.content)) {
    const first = obj.content.find(
      (c): c is { text: string } =>
        typeof c === "object" && c !== null && typeof (c as { text?: unknown }).text === "string"
    );
    if (first) {
      try {
        return JSON.parse(first.text) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return obj;
}

function findLatestPreview(messages: InspectableMessage[]): {
  confirmationId: string | null;
  requiresHighValueAck: boolean;
} {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i].parts;
    if (!Array.isArray(parts)) continue;
    for (let j = parts.length - 1; j >= 0; j--) {
      const p = parts[j];
      if (p.toolName === "preview_order" || p.type === "tool-preview_order") {
        const data = parseToolPayload(p.output ?? p.result);
        if (data) {
          return {
            confirmationId: typeof data.confirmationId === "string" ? data.confirmationId : null,
            requiresHighValueAck: data.requiresHighValueAck === true,
          };
        }
      }
      if (p.toolName === "add_to_cart" || p.type === "tool-add_to_cart") {
        return { confirmationId: null, requiresHighValueAck: false };
      }
    }
  }
  return { confirmationId: null, requiresHighValueAck: false };
}

function isAmbiguous(text: string): boolean {
  const clean = text.trim().toLowerCase();
  return /^(hi|hello|hey|lunch\??|dinner\??|breakfast\??|i'?m hungry\.?|i am hungry\.?|order (dinner|lunch|food)\.?|something (nice|good|quick)\.?|kuch khila do\.?)$/.test(
    clean
  );
}

// Zero-LLM deterministic fallback agent that calls the exact same guarded /mcp tools.
// Used only when no LLM key is configured or the upstream LLM returns quota/unavailable errors.
export function createFallbackGenieResponse(params: {
  user: SafeUser;
  messages: InspectableMessage[];
  tools: GuardedToolMap;
  reason: string;
  closeClient: () => Promise<void>;
}): Response {
  const { user, messages, tools, reason, closeClient } = params;
  const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
  const text = lastUserMsg ? extractUserText(lastUserMsg).trim() : "";
  const isHinglish = /\b(kuch|teekha|ke andar|kar do|kardo|haan|nahi|ruko|chahiye|bhej)\b/i.test(text);

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      let seq = 1;
      const runTool = async (name: string, input: Record<string, unknown>) => {
        const fn = tools[name]?.execute;
        if (!fn) return null;
        const toolCallId = `fallback-${seq++}`;
        writer.write({ type: "tool-input-available", toolCallId, toolName: name, input });
        const output = await fn(input, {});
        writer.write({ type: "tool-output-available", toolCallId, output });
        return parseToolPayload(output);
      };

      let reply = "";
      try {
        const priorMessages = messages.slice(0, -1);
        const latestPreview = findLatestPreview(priorMessages);

        // 1. User confirms after preview_order (normal or >₹2,000 second ack)
        if (isAffirmativeApproval(text) && latestPreview.requiresHighValueAck && canGenieAckHighValue(messages)) {
          const acked = await runTool("preview_order", { acknowledgedHighValue: true });
          if (acked?.confirmationId) {
            reply = isHinglish
              ? `₹2,000 se upar ka order confirmed (second check done). Final summary ready hai — total ₹${(acked.cart as { totalAmount?: number })?.totalAmount}. Order place kar doon? ("yes" / "haan order kar do")`
              : `Second confirmation received for order over ₹2,000. Total is ₹${(acked.cart as { totalAmount?: number })?.totalAmount}. Reply "yes" one final time to place the order.`;
          } else {
            reply = String(acked?.message ?? "Could not issue confirmation ID. Please review your cart.");
          }
        } else if (isAffirmativeApproval(text) && latestPreview.confirmationId && canGeniePlaceOrder(messages).allowed) {
          const placed = await runTool("place_order", { confirmationId: latestPreview.confirmationId });
          if (placed?.orderId) {
            reply = isHinglish
              ? `Order place ho gaya! Order ID: ${placed.orderId}, Total: ₹${placed.totalAmount}, Status: ${placed.status}, ETA: ~${placed.estimatedMins} mins.`
              : `Order placed! Order ID: ${placed.orderId} · Total: ₹${placed.totalAmount} · Status: ${placed.status} · ETA: ~${placed.estimatedMins} mins.`;
          } else {
            reply = String(placed?.message ?? "Could not place the order right now.");
          }
        } else if (isAmbiguous(text)) {
          reply = isHinglish
            ? "Aaj kya khane ka mood hai — cuisine, spice level, ya budget bata dijiye?"
            : "What cuisine, spice level, or budget are you in the mood for today?";
        } else if (/\b(show|view|check|see)\b.*\bcart\b|\bmy cart\b/i.test(text)) {
          const cart = await runTool("view_cart", {});
          const count = Number(cart?.itemCount ?? 0);
          reply =
            count === 0
              ? "Your cart is currently empty."
              : `Cart has ${count} item(s), total ₹${cart?.totalAmount} (budget ₹${cart?.budgetLimit}), ETA ~${cart?.estimatedMins} mins.`;
        } else if (/\b(preview|checkout|bill)\b/i.test(text)) {
          const prev = await runTool("preview_order", {});
          if (prev?.requiresHighValueAck) {
            reply = String(prev.message);
          } else if (prev?.readyToPlace) {
            const cart = prev.cart as { totalAmount?: number; estimatedMins?: number } | undefined;
            reply = isHinglish
              ? `Preview ready: total ₹${cart?.totalAmount}, ETA ~${cart?.estimatedMins} mins. Order kar doon? Reply "haan order kar do".`
              : `Preview ready: total ₹${cart?.totalAmount}, ETA ~${cart?.estimatedMins} mins. Reply "yes" to place this order.`;
          } else {
            reply = String(prev?.message ?? "Could not preview your order.");
          }
        } else if (/\b(make it two|do kar do|quantity 2)\b/i.test(text)) {
          const cart = await runTool("view_cart", {});
          const items = (cart?.items as Array<{ dishId: string; name: string }>) ?? [];
          const restId = (cart?.restaurant as { id?: string } | null)?.id;
          if (!restId || items.length === 0) {
            reply = "Your cart is empty — which dish would you like two of?";
          } else {
            const updated = await runTool("add_to_cart", {
              restaurantId: restId,
              dishId: items[0].dishId,
              quantity: 2,
              mode: "set",
            });
            reply = updated?.itemCount
              ? `Updated ${items[0].name} to quantity 2. Total: ₹${updated.totalAmount}.`
              : String(updated?.message ?? "Could not update quantity.");
          }
        } else {
          // Search restaurants with deterministic filters parsed from user text
          const priceMatch = text.match(/\b(?:under|below|max|within|₹|rs\.?)\s*(\d{2,5})\b|(\d{2,5})\s*(?:ke andar|rupees?)/i);
          const maxPrice = priceMatch ? Number(priceMatch[1] ?? priceMatch[2]) : undefined;
          const etaMatch = text.match(/\b(?:in|within|under)\s*(\d{2,3})\s*(?:min|mins|minutes?)\b/i);
          const maxEtaMins = etaMatch ? Number(etaMatch[1]) : undefined;
          const spicy = /\b(spicy|teekha|hot|mirchi)\b/i.test(text);
          const vegOnly = /\b(veg|vegetarian|jain)\b/i.test(text);
          const jainOnly = /\bjain\b/i.test(text);
          const cuisine = CUISINE_KEYWORDS.find(([re]) => re.test(text))?.[1];

          const searchArgs: Record<string, unknown> = {
            city: user.city,
            openOnly: true,
            limit: 4,
            ...(cuisine ? { cuisine } : {}),
            ...(vegOnly ? { vegOnly: true } : {}),
            ...(jainOnly ? { jainOnly: true } : {}),
            ...(spicy ? { spiceLevels: ["hot", "extra_hot"] } : {}),
            ...(maxPrice ? { maxPrice } : {}),
            ...(maxEtaMins ? { maxEtaMins } : {}),
          };
          const found = await runTool("search_restaurants", searchArgs);
          const restaurants = (found?.restaurants as Array<{
            id: string;
            name: string;
            etaMins: number;
            sampleSafeDishes: Array<{ name: string; price: number; etaMins: number }>;
          }>) ?? [];

          if (restaurants.length === 0) {
            reply = isHinglish
              ? "Is filter me koi safe option nahi mila. Price ya ETA thoda badha kar try karein?"
              : "No open safe restaurants matched those exact filters. Try relaxing the price, cuisine, or ETA slightly.";
          } else {
            const lines = restaurants.slice(0, 3).map((r) => {
              const dish = r.sampleSafeDishes[0];
              return dish
                ? `• ${r.name} (${r.id}): ${dish.name} — ₹${dish.price}, ~${dish.etaMins}m`
                : `• ${r.name} (${r.id}): ~${r.etaMins}m`;
            });
            reply = `${
              isHinglish
                ? "Ye safe options mile:"
                : "Here are safe open matches for your profile:"
            }\n${lines.join("\n")}\n\nTell me which dish to add to your cart.`;
          }
        }
      } finally {
        await closeClient().catch(() => {});
      }

      const fullText = `${reply}\n\n_(Fallback mode: ${reason} — still calling live /mcp tools with full code guardrails.)_`;
      const textId = "fallback-text-1";
      writer.write({ type: "text-start", id: textId });
      writer.write({ type: "text-delta", id: textId, delta: fullText });
      writer.write({ type: "text-end", id: textId });
    },
  });

  return createUIMessageStreamResponse({ stream });
}
