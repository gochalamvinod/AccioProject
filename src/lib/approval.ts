// Server-side Genie approval gate. Never relies on system prompt alone.

const NEGATION_RE =
  /\b(no|nope|nah|wait|hold|stop|cancel|don't|dont|do not|not yet|later|nahi|nahin|mat|ruko|thamba|abhi nahi|swap|change|remove|instead|actually|but|except)\b/i;

const AFFIRMATIVE_RE =
  /\b(yes|yeah|yep|yup|confirm|confirmed|place it|place order|place the order|go ahead|proceed|approve|approved|order now|book it|haan|haanji|ha|kar do|kardo|pakka|theek hai|thik hai|chalega|send it|do it)\b/i;

export function isAffirmativeApproval(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  // Any question or negation blocks approval.
  if (cleaned.includes("?")) return false;
  if (NEGATION_RE.test(cleaned)) return false;
  return AFFIRMATIVE_RE.test(cleaned);
}

export interface InspectablePart {
  type?: string;
  toolName?: string;
  state?: string;
  output?: unknown;
  result?: unknown;
  text?: string;
}

export interface InspectableMessage {
  role: string;
  content?: unknown;
  parts?: InspectablePart[];
}

export function extractUserText(msg: InspectableMessage): string {
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.parts)) {
    return msg.parts
      .filter((p) => p.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join(" ");
  }
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter(
        (p): p is { type: string; text: string } =>
          typeof p === "object" && p !== null && "text" in p && typeof (p as { text?: unknown }).text === "string"
      )
      .map((p) => p.text)
      .join(" ");
  }
  return "";
}

function parseMaybeJson(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (obj.structuredContent && typeof obj.structuredContent === "object") {
      return obj.structuredContent as Record<string, unknown>;
    }
    if (Array.isArray(obj.content)) {
      const firstText = obj.content.find(
        (c): c is { type: string; text: string } =>
          typeof c === "object" && c !== null && "text" in c && typeof (c as { text?: unknown }).text === "string"
      );
      if (firstText) return parseMaybeJson(firstText.text);
    }
    return obj;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

interface ToolEvent {
  toolName: string;
  output: Record<string, unknown> | null;
}

function collectOrderedToolEvents(messages: InspectableMessage[]): ToolEvent[] {
  const events: ToolEvent[] = [];
  for (const msg of messages) {
    if (!Array.isArray(msg.parts)) continue;
    for (const part of msg.parts) {
      const partType = part.type ?? "";
      const toolName =
        part.toolName ?? (partType.startsWith("tool-") ? partType.slice(5) : "");
      if (!toolName) continue;
      events.push({ toolName, output: parseMaybeJson(part.output ?? part.result) });
    }
  }
  return events;
}

function getLatestUserIndex(messages: InspectableMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return i;
  }
  return -1;
}

export function canGeniePlaceOrder(messages: InspectableMessage[]): {
  allowed: boolean;
  reason?: string;
} {
  const lastUserIdx = getLatestUserIndex(messages);
  if (lastUserIdx <= 0) {
    return {
      allowed: false,
      reason: "Blocked: preview the order first, wait for the user to see the preview, and get an explicit 'yes' before placing.",
    };
  }

  const latestUserText = extractUserText(messages[lastUserIdx]);
  if (!isAffirmativeApproval(latestUserText)) {
    return {
      allowed: false,
      reason: "Blocked: the user has not clearly approved placing the order yet. Show the preview and ask for a clear 'yes' (or 'haan order kar do').",
    };
  }

  const priorEvents = collectOrderedToolEvents(messages.slice(0, lastUserIdx));
  // Require the latest cart-mutating or preview event before user's "yes" to be a ready preview_order.
  const latestRelevant = [...priorEvents]
    .reverse()
    .find((e) => e.toolName === "preview_order" || e.toolName === "add_to_cart");
  const hasFreshReadyPreview =
    latestRelevant?.toolName === "preview_order" &&
    latestRelevant.output?.readyToPlace === true &&
    typeof latestRelevant.output?.confirmationId === "string";

  if (!hasFreshReadyPreview) {
    return {
      allowed: false,
      reason: "Blocked: no up-to-date ready preview_order with a confirmationId was shown after the last cart change and before the user's approval.",
    };
  }

  return { allowed: true };
}

export function canGenieAckHighValue(messages: InspectableMessage[]): boolean {
  const lastUserIdx = getLatestUserIndex(messages);
  if (lastUserIdx <= 0) return false;

  const latestUserText = extractUserText(messages[lastUserIdx]);
  if (!isAffirmativeApproval(latestUserText)) return false;

  const priorEvents = collectOrderedToolEvents(messages.slice(0, lastUserIdx));
  const latestRelevant = [...priorEvents]
    .reverse()
    .find((e) => e.toolName === "preview_order" || e.toolName === "add_to_cart");
  return (
    latestRelevant?.toolName === "preview_order" &&
    latestRelevant.output?.requiresHighValueAck === true
  );
}

const NON_BUDGET_PREFIX_RE =
  /\b(?:flat|apt|apartment|house|room|floor|sector|block|road|street|pin|pincode|phone|mobile|ext|year|dish|rest|restaurant|order|code|id)\s*(?:no\.?|#|:)?\s*$/i;

// Allow overrideBudget only if the user explicitly typed a number >= requestedBudget in their messages
// (ignoring numbers that look like flat/room/ID/phone tokens and ignoring untrusted tool outputs).
export function userExplicitlyMentionedBudget(
  messages: InspectableMessage[],
  requestedBudget: number
): boolean {
  if (!Number.isFinite(requestedBudget) || requestedBudget <= 0) return false;
  const userText = messages
    .filter((m) => m.role === "user")
    .map(extractUserText)
    .join(" ");

  for (const match of userText.matchAll(/\b(\d{3,5})\b/g)) {
    const idx = match.index ?? 0;
    const prefix = userText.slice(Math.max(0, idx - 24), idx);
    if (NON_BUDGET_PREFIX_RE.test(prefix)) continue;
    if (Number(match[1]) >= requestedBudget) return true;
  }
  return false;
}
