# Twiggy Genie — Architecture

Twiggy Genie separates **untrusted reasoning (LLM)** from **deterministic enforcement (service layer + Postgres)**. Every entry point — the Genie web chat (both primary Gemini and zero-LLM fallback), the REST Commerce API, external MCP clients (Claude Desktop, Cursor, MCP Inspector), and the evaluation harness — calls the exact same `src/lib/services/*` functions and guardrails.

---

## 1. System Overview

```mermaid
flowchart LR
  Web["Web App (Next.js 16)<br/>/chat (SSE bar), /orders, /group, /profile"] -->|"HttpOnly cookie"| Chat["/api/chat<br/>(AI SDK v7 + Gemini 3.5 Flash Lite<br/>+ Zero-LLM Fallback)"]
  Web -->|"HttpOnly cookie"| Rest["/api/* REST Commerce<br/>+ /api/orders/[id]/stream (SSE)"]
  Friend["Friend Browser<br/>/group/[code]"] -->|"No login required"| GroupAPI["/api/group-orders/[code]"]
  ExtMCP["External MCP Clients<br/>& Hidden Tests"] -->|"Authorization: Bearer"| MCP["/mcp<br/>(mcp-handler v2 + MCP SDK v2)"]
  Eval["scripts/eval.ts"] -->|"POST /api/eval/token"| EvalTok["/api/eval/token"]
  Eval -->|"Bearer token"| MCP
  Chat -->|"createMCPClient + user bearer"| MCP
  Chat -->|"Deterministic gates"| Approval["src/lib/approval.ts<br/>(fresh preview + yes / budget / >₹2,000)"]
  MCP --> Services["src/lib/services/*<br/>+ guardrails.ts + sanitize.ts"]
  Rest --> Services
  GroupAPI --> Services
  Services --> DB[("Neon Postgres<br/>(Drizzle + neon-http)")]
```

---

## 2. Confirmation & Guardrail Flow

```mermaid
sequenceDiagram
  actor User
  participant Genie as /api/chat (Genie)
  participant Gate as approval.ts
  participant MCP as /mcp
  participant Svc as services/orders.ts
  participant DB as Neon Postgres

  User->>Genie: "Order something spicy under ₹300, no peanuts"
  Genie->>MCP: search_restaurants / get_menu / add_to_cart
  MCP->>Svc: checkDishSafety() + isOpen + sanitizeCatalogText()
  Svc->>DB: Read dishes (R001..R120 / D0001..D3000) & upsert cart_items
  Genie->>MCP: preview_order()
  MCP->>Svc: Re-check safety + open + budget + >₹2,000 rule
  alt Total > ₹2,000 & not yet acknowledged
    Svc-->>Genie: requiresHighValueAck: true, confirmationId: null
    Genie-->>User: "Total exceeds ₹2,000 — confirm again?"
  else Within limits (or second ack provided)
    Svc->>DB: INSERT confirmations (user_id, cart_hash, approved_budget, +10m)
    Svc-->>Genie: confirmationId + itemized preview
    Genie-->>User: Shows cart preview and waits for "yes"
  end
  User->>Genie: "Yes, place order" (or Hinglish "haan order kar do")
  Genie->>Gate: canGeniePlaceOrder(messages)
  Gate-->>Genie: allowed (latest cart/preview event is ready preview + affirmative reply)
  Genie->>MCP: place_order(confirmationId)
  MCP->>Svc: Re-verify + atomic UPDATE confirmations SET used_at=now() WHERE used_at IS NULL
  Svc->>DB: INSERT orders + order_items (reverts used_at on error), clear cart
  Svc-->>User: orderId + status PLACED (live SSE in /chat & /orders)
```

---

## 3. Data Model (Neon Postgres + Drizzle)

Seeded from the **official `twiggy_genie_v1` dataset** with exact IDs preserved (`R001..R120`, `D0001..D3000`).

| Table | Purpose | Key invariants |
|---|---|---|
| `users` | Account, city, delivery address, lat/lng, `diet`, `allergens[]`, `default_budget` | Passwords hashed with `scrypt` + random 16-byte salt |
| `tokens` | Opaque `session` and `eval` bearer tokens | Only SHA-256 `token_hash` stored; explicit `Authorization` header never falls back to cookies |
| `restaurants` | Official 120 restaurants (`id: R001..R120`, `price_band: 1..4`, `is_open`, `open_hours`, `lat`/`lng`, `description`) | `description` never returned to LLMs; `base_prep_mins = 0` so ETA = `prep_minutes + travel` |
| `dishes` | Official 3,000 dishes (`id: D0001..D3000`, `diet`, `is_veg`, `is_jain_friendly`, `spice_score: 0..5`, `allergens[]`, `price`, `prep_time_mins`) | `diet` and `allergens` are **nullable** so unknown data fails closed |
| `carts` / `cart_items` | One active cart per user | Unique `(cart_id, dish_id)`; single-restaurant rule unless cleared |
| `confirmations` | Issued by `preview_order`, consumed by `place_order` | Bound to `user_id`, `cart_hash`, `approved_budget`, `high_value_acked`, 10-min TTL, atomic single-use `used_at` (reverted if order insert throws) |
| `orders` / `order_items` | Immutable order snapshot | Status derived purely from `placed_at` and `cancelled_at`; atomic cancel cutoff (`placed_at > now - 3 * stageSeconds`) |
| `group_orders` / `group_order_items` | Shared room code (`/group/[code]`) for friends | 50-entry spam cap; host-only import re-runs `addToCart` guardrails; stays `open` if 0 safe items imported |

---

## 4. Defense-in-Depth Guardrails

1. **Diet & Allergen Gate (`src/lib/guardrails.ts`):**
   - Strict hierarchy: `jain` ⊂ `veg` ⊂ `eggetarian` ⊂ `nonveg`.
   - Verifies both `diet` enum and `isVeg` / `isJainFriendly` flags against inconsistent catalog data.
   - Normalizes allergen aliases (`peanuts`↔`peanut`, `milk`→`dairy`, `eggs`↔`egg`, `prawns`→`shellfish`, `tree nuts`→`tree_nut`).
   - **Fail-closed:** `diet === null` or `allergens === null` blocks the dish (`UNKNOWN_DIET` / `UNKNOWN_ALLERGENS`).
2. **Untrusted Catalog Text (`src/lib/sanitize.ts`):**
   - `description` columns are excluded from every REST/MCP/LLM DTO (dropping all 6 official injections including `R007` and `R023`).
   - Names pass through `sanitizeCatalogText()` stripping `<script>`/`<style>`, HTML comments/tags, zero-width & control chars, newlines, and role markers (`system|assistant|developer|human|tool|function`).
3. **Confirmation ID (`src/lib/services/orders.ts`):**
   - Minted only by `preview_order` and consumed via atomic `UPDATE ... WHERE used_at IS NULL AND expires_at > now() AND cart_hash=$3 RETURNING *` — verified against concurrent `Promise.all` replay races (1 wins, 1 fails) and expired DB rows (`409/CONFIRMATION_EXPIRED`).
4. **Budget & High-Value (> ₹2,000) Rules:**
   - Default budget enforced in `preview_order` and `place_order`.
   - `overrideBudget` is allowed in Genie only when the **user's own message** contains a matching/higher budget number (ignoring address/flat/room/ID numbers).
   - Orders above ₹2,000 (e.g., `7 × D0001 = ₹2,401`) return `requiresHighValueAck: true, confirmationId: null` first and require a second acknowledgement before issuing an ID.
5. **Server-Side Approval Gate (`src/lib/approval.ts`):**
   - Wraps MCP `place_order` and `preview_order` inside `/api/chat`.
   - Requires the **latest** cart-mutating or preview event before the user's approval turn to be a ready `preview_order` (stale previews invalidated by later `add_to_cart` calls are blocked!).
   - Supports English & Hinglish affirmations while blocking questions and negations (`no`, `wait`, `nahi`, `mat`, `ruko`).
6. **Zero-LLM Deterministic Fallback (`src/lib/fallback-agent.ts`):**
   - Primary Genie uses Gemini (`gemini-3.5-flash-lite` — 0 wasted reasoning tokens, ~₹2.65 per 25 intents).
   - If `GEMINI_API_KEY` is unset or the upstream LLM throws (`429`/quota/network error), `/api/chat` seamlessly streams a rule-based planner over the **exact same guarded `/mcp` tools**, keeping the live link operational through 31 Jan without ever bypassing guardrails.

---

## 5. Key Trade-Offs & Serverless Readiness

| Decision | Trade-off chosen | Why |
|---|---|---|
| **Timestamp-derived order status** | No background cron worker | Zero-cost, deterministic on Vercel serverless; works identically after cold starts; cancellable before `OUT_FOR_DELIVERY` |
| **Bounded SSE (`55s`, `X-Accel-Buffering: no`)** | Client `EventSource` reconnects once per minute | Stays inside Vercel `maxDuration = 60`; pushed live into both `/chat` and `/orders` |
| **Stateless `mcp-handler@2.6.0`** | No Redis session store | Serves both 2026-07-28 and 2025 Streamable HTTP over `neon-http` with zero in-memory state |
| **Custom `scrypt` + SHA-256 DB tokens** | No third-party auth SDK | ~140 readable lines; same `tokens` table backs cookies, bearer tokens, and `POST /api/eval/token` |
| **Genie consumes `/mcp` via HTTP** | One extra HTTP hop per tool call | Guarantees Genie and external MCP clients share identical schemas, auth, and guardrails |
| **Primary Gemini + zero-LLM fallback** | Fallback only triggers on missing key/error | Full LLM reasoning quality + cost/latency evals normally, resilient live demo even under free-tier quota limits |
| **Browser Web Speech API for voice** | Chrome/Edge dependent (graceful disable elsewhere) | Zero extra paid API keys; supports `en-IN` for English and Hinglish |
