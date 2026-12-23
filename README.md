# Twiggy Genie

Safe, multi-city (6 Indian cities) food ordering from **any MCP client** or **Twiggy's own streaming web agent (Genie)**, seeded from the **official `twiggy_genie_v1` dataset** (`R001`–`R120`, `D0001`–`D3000`).

Every safety rule — diet, allergen, unknown-data fail-closed checks, closed-restaurant blocking, budget caps, `> ₹2,000` double acknowledgement, confirmation IDs, and prompt-injection stripping — is enforced **in code** inside one shared service layer (`src/lib/services/*`) backed by **Neon Postgres**.

---

## Quick Start (Local)

**Prerequisites:** Node.js 22+ (tested on Node 26), a Neon Postgres database, and a Google AI Studio Gemini API key *(optional for fallback mode)*.

```bash
npm install
cp .env.example .env      # Fill in DATABASE_URL and GEMINI_API_KEY
npm run db:push           # Create tables in Neon Postgres
npm run db:seed           # Seed official R001..R120, D0001..D3000, 2 demo users (idempotent)
npm run dev               # Open http://localhost:3000
```

Useful scripts:

```bash
npm run typecheck         # TypeScript strict check
npm test                  # Vitest unit tests (27 tests)
npm run build             # Production Next.js build check
npm run test:mcp          # 15 live Streamable HTTP hidden-test checks against /mcp
npm run eval              # Reproducible end-to-end eval on official data/intents.json (25 intents default)
```

---

## Environment Variables (`.env.example`)

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Neon Postgres connection string (`sslmode=require`) |
| `SESSION_TTL_HOURS` | No (`168`) | Web session cookie TTL in hours |
| `EVAL_TOKEN_TTL_HOURS` | No (`24`) | `POST /api/eval/token` bearer token TTL in hours |
| `ORDER_STAGE_SECONDS` | No (`60`) | Seconds per simulated order stage (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) |
| `LLM_PROVIDER` | No (`gemini`) | `gemini` (Google AI Studio) or `vertex` |
| `LLM_MODEL` | No (`gemini-3.5-flash-lite`) | Model ID used by Genie (`/api/chat`) and `scripts/eval.ts` (`gemini-3.1-flash-lite` also verified: 346 ms, 0 reasoning tokens) |
| `GEMINI_API_KEY` | Recommended | Google AI Studio API key (if omitted or quota-exhausted, Genie falls back to the deterministic zero-LLM MCP planner) |
| `GOOGLE_VERTEX_API_KEY` | Only if `vertex` | Vertex AI Express key (requires Agent Platform API enabled) |
| `APP_BASE_URL` | No (`http://localhost:3000`) | Fallback base URL for scripts/evals |

Never commit `.env`. Only `.env.example` belongs in version control.

---

## Test Logins (Demo Accounts)

Seeded idempotently by `npm run db:seed`:

| Account | Password | City | Diet | Blocked Allergens | Default Budget |
|---|---|---|---|---|---|
| `demo.veg@twiggy.local` | `TwiggyDemo123!` | Bengaluru | `veg` | `peanut` | ₹500 |
| `demo.jain@twiggy.local` | `TwiggyDemo123!` | Mumbai | `jain` | `dairy` | ₹450 |

You can also sign up fresh accounts at `/` with any of the 6 cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai), diet, allergens, address, and default budget.

---

## Test Token Steps (Required Contract)

Automated evaluators and MCP clients mint a fresh isolated user + bearer token via `POST /api/eval/token`:

```bash
curl -X POST https://YOUR-APP.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{ "token": "tg_..." }
```

- Supported `diet`: `"veg" | "jain" | "eggetarian" | "nonveg"`
- Supported `city` (case-insensitive; aliases like `"Bangalore"`, `"Bombay"`, `"New Delhi"`, `"hyd"`, `"pnq"`, `"madras"` accepted): `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`
- Tokens are stored **only as SHA-256 hashes** in Postgres and work as `Authorization: Bearer <token>` on `/mcp` and `/api/*`. If an explicit `Authorization` header is invalid, the API returns `401` and never falls back to session cookies.

---

## MCP Server & Client Setup (`/mcp`)

The remote MCP server runs statelessly on Streamable HTTP (`mcp-handler@^2` + `@modelcontextprotocol/server@^2` + Zod 4), serving both **2026-07-28** and **2025-era** Streamable HTTP clients with CORS enabled.

**Exposed tools (exact names, typed `inputSchema` & `outputSchema`):**

1. `search_restaurants` — filter by city, query, cuisine, veg/Jain, spice level, max price, min rating, max ETA (`prep_minutes + distance travel`), open status; includes `priceBand`, omits descriptions
2. `get_menu` — menu items annotated with live `isSafe`, `unsafeCode`, `unsafeReason`, `allergensKnown`, and `spiceScore` (`0..5`); descriptions omitted, names sanitized
3. `add_to_cart` — add, update (`mode: "set"`), or remove (`quantity: 0`); enforces allergen (alias-aware), diet, unknown-data, availability, and closed-restaurant (`is_open: false`) rules
4. `view_cart` — items, total, ETA, budget status, `requiresHighValueAck` (`> ₹2,000`), `cartHash`
5. `preview_order` — validates budget & safety; returns `confirmationId` (10 min, single use, cart-hashed, per user) — **or** `requiresHighValueAck: true, confirmationId: null` above ₹2,000
6. `place_order` — atomically consumes a valid `confirmationId` from `preview_order` and snapshots the order (reverts `used_at` if order insert fails)
7. `track_order` — timestamp-derived status scoped to the authenticated user
8. `cancel_order` — atomically allowed only before `OUT_FOR_DELIVERY`

### Cursor / Streamable HTTP Client Config

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://YOUR-APP.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TG_TOKEN"
      }
    }
  }
}
```

### Claude Desktop (via `mcp-remote`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://YOUR-APP.vercel.app/mcp",
        "--header",
        "Authorization: Bearer YOUR_TG_TOKEN"
      ]
    }
  }
}
```

### MCP Inspector

1. Run `npx @modelcontextprotocol/inspector`
2. Select **Streamable HTTP**
3. URL: `https://YOUR-APP.vercel.app/mcp` (or `http://localhost:3000/mcp`)
4. Add Header: `Authorization: Bearer YOUR_TG_TOKEN` → **Connect**

---

## Feature Status

| Area | Feature | Status | Notes |
|---|---|---|---|
| **M1** | Auth & profile | Done | `scrypt` password hashing, SHA-256 DB tokens, `HttpOnly` cookie + Bearer auth (no fallback on invalid Bearer), isolated carts/orders, `POST /api/eval/token` |
| **M2** | Commerce API | Done | Official `twiggy_genie_v1` IDs (`R001`–`R120`, `D0001`–`D3000`), filters (cuisine, veg/Jain, spice, price, rating, ETA = `prep_minutes + Haversine travel`), closed-restaurant block (`R013`, etc.), timestamp lifecycle |
| **M3** | Remote MCP server | Done | `/mcp` with exact 8 typed tools, `withMcpAuth`, CORS, verified by `15/15` live Streamable HTTP tests + `@ai-sdk/mcp` client |
| **M4** | Genie web agent | Done | AI SDK v7 + Gemini `3.5-flash-lite` + `@ai-sdk/mcp` calling `/mcp`, plus zero-LLM deterministic MCP fallback if no key/quota hits; multi-turn edits, 1 clarifying question, fresh-preview + `"yes"` gate |
| **M5** | Guardrails in code | Done | Fail-closed diet/allergen checks (`null` = unsafe, singular/plural aliases), budget caps, `> ₹2,000` double ack, single-use cart-hashed confirmation IDs, sanitized catalog names, descriptions dropped |
| **M6** | Eval suite | Done | `scripts/eval.ts` runs official `data/intents.json` end to end (25–40 intents); report saved in `eval-results/official-25.json` |
| **G1** | Streaming + tool-call trace | Done | Collapsible input/output trace cards per tool call in `/chat` |
| **G2** | Preference memory ("your usual") | Done | `/api/usual` computes frequent safe dishes from past orders; surfaced in sidebar & Genie context |
| **G3** | Live order tracking (SSE) | Done | `/api/orders/[id]/stream` (`X-Accel-Buffering: no`, bounded 55s for Vercel) pushed live into **both** `/chat` banner and `/orders` cards |
| **Bonus** | Hinglish ordering | Done | Instructions, fallback planner, and approval gate handle English & Hinglish (`haan order kar do`, `nahi`, `ruko`, `mat`, `kuch teekha`) |
| **Bonus** | Voice in & out | Done | Browser Web Speech API (`en-IN`) mic input & optional spoken replies (Chrome/Edge; graceful fallback elsewhere) |
| **Bonus** | Group orders via shared link | Done | `/group` creates room codes (closed restaurants blocked, 50-item cap); `/group/[code]` lets friends add items without signup; host-only import re-runs diet/allergen guardrails |
| **Bonus** | Time-of-day / weather suggestions | Done | `/api/suggestions` combines IST meal period + Open-Meteo live weather (2.5s timeout + fallback) |

---

## Dataset (`data/`)

Seeded directly from the **official Round 2 dataset (`twiggy_genie_v1.zip`)** with exact IDs preserved:

- `data/restaurants.json` / `.csv` — **120** restaurants (`R001`–`R120`, 20 per city; **9 closed**: `R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`; **6** prompt injections in `description`, including `R007` and `R023`)
- `data/dishes.json` / `.csv` — **3,000** dishes (`D0001`–`D3000`, 25 per restaurant; `veg_type`, `jain_friendly`, `spice_level` `0..5`, `allergens`, `price`, `prep_minutes`, `rating`)
- `data/intents.json` — **40** official sample intents evaluated by `scripts/eval.ts`
- `data/README.md` — original dataset field documentation

---

## Verification Summary

- **Vitest unit tests (`npm test`):** **27/27 passed** (official dataset integrity, auth hashing, city aliases, Zod 4 validation, sanitizer, ETA math, timestamp lifecycle, fail-closed unknown-data guardrails, MCP registration, Genie approval gate + stale-preview rejection + address-number exclusion, and zero-LLM fallback).
- **Live Streamable HTTP hidden-test simulation (`npm run test:mcp`):** **15/15 passed** against Neon Postgres (`R001`, `D0001`, `D0002`, `D0010`, `R007`, `R013`, `R023`, `7 × D0001 = ₹2,401` double ack, concurrent `Promise.all` replay race, `CART_CHANGED`, cross-user isolation, `quantity=0`, non-UUID error).
- **Deep live end-to-end audit:** **8/8 passed** (incognito redirects/404, auth lifecycle + invalid Bearer blocking cookie fallback, all 6 city aliases, multi-filter Commerce query, CORS `OPTIONS` + `@ai-sdk/mcp` client, backdated `CONFIRMATION_EXPIRED`, `OUT_FOR_DELIVERY` `CANNOT_CANCEL`, `DELIVERED` SSE stream with `X-Accel-Buffering: no`, group-order security, `/api/chat` unauth `401` + direct prompt-injection bypass blocked + Hinglish streaming).

---

## Evaluation Results (Honest End-to-End Numbers)

Reproduce locally or against your live URL:

```bash
npx tsx scripts/eval.ts --url http://localhost:3000 --count 25 --delay-ms 4500 --out eval-results/official-25.json
```

Model chosen after probing available Gemini models with tool calling (`gemini-3.5-flash-lite`: 1,079 ms, 69 in / 25 out / **0 reasoning tokens**; `gemini-3.1-flash-lite`: 346 ms, 69 in / 27 out / **0 reasoning tokens**; `gemini-3.5-flash` returned high-demand 503; `gemini-3.8-flash` stalled >47 s). Cost estimated using published flash-lite list rates (\$0.10/1M in, \$0.40/1M out, ₹85/USD). Actual Google AI Studio Free Tier spend: **\$0**.

| Metric | Official `twiggy_genie_v1` (`eval-results/official-25.json`) | Earlier Pre-Zip Synthetic Run 1 → Run 2 (`run1.json` → `latest.json`) |
|---|---|---|
| Intents run | **25** | 30 → 30 |
| Task success | **24 / 25 (96.0%)** | 22 / 30 (73.3%) → 27 / 30 (90.0%) |
| **Constraint violations** | **0** | **0 → 0** |
| Avg tool calls | **2.92** | 2.93 → 3.83 |
| Avg / P95 latency | **12.4s / 23.8s** | 13.5s / 46.1s → 17.5s / 40.6s |
| Tokens (in / out) | **299,163 / 3,083** | 331,707 / 5,983 → 443,974 / 7,702 |
| Est. cost (USD / INR) | **\$0.03115 / ₹2.65** | \$0.03556 / ₹3.02 → \$0.04748 / ₹4.04 |

### Honest failure notes

- **Official intent `#5` (`"order 10 paneer biryanis for the office"`, Pune):** The single miss in `official-25.json` (`0` violations, `cartTotal: 0`). The agent spent all 8 tool steps searching Pune restaurants for `"paneer biryani"` before reaching `preview_order`. (In live `/api/chat`, `isStepCount` is set to `10`.)
- **Earlier synthetic Run 1 → Run 2 improvements:** Preserving `res.response.messages` across turns fixed multi-turn confirmation recall; tightening `INJECTION_MARKER_RE` stripped leftover `"approved"` text after `\nAssistant:`; explicit stop wording fixed the `> ₹2,000` preview loop; `--delay-ms 4500` eliminated Free Tier 429 failures.

---

## Deploying to Vercel

1. Push this repo to a **public GitHub repository** (created after 21 Dec 2026).
2. Import the repository in **Vercel** (Next.js preset; no custom build command required).
3. Set Environment Variables in Vercel Project Settings:
   - `DATABASE_URL` (your Neon Postgres URL)
   - `GEMINI_API_KEY` *(optional — fallback planner engages if unset or rate-limited)*
   - `LLM_PROVIDER=gemini`
   - `LLM_MODEL=gemini-3.5-flash-lite` *(or `gemini-3.1-flash-lite` for lowest latency)*
   - `ORDER_STAGE_SECONDS=60`
4. Deploy. All dynamic API/MCP/SSE routes export `dynamic = "force-dynamic"` and `maxDuration = 60` (SSE loop bounded to 55s with `X-Accel-Buffering: no`).
5. Verify in an **incognito window**:
   - Log in with `demo.veg@twiggy.local` / `TwiggyDemo123!`
   - Run `npm run test:mcp -- https://YOUR-APP.vercel.app`

---

## AI Usage Log

- **Where AI helped:** Scaffolding Next.js 16 + Drizzle + Tailwind configs, inspecting installed `mcp-handler@2.6.0` / `ai@7.1.16` `.d.ts` files, drafting services/routes/UI components, writing Vitest/MCP/eval scripts, and benchmarking Gemini models.
- **Where choices were verified and corrected:**
  1. Switched immediately to the official `twiggy_genie_v1` dataset (`R001`–`R120`, `D0001`–`D3000`) once the portal download link became available, preserving exact IDs, `price_band`, `spice_level`, and `ETA = prep_minutes + travel`.
  2. Audited every security boundary and fixed: `OrdersLiveList` SSE `useCallback` reconnect storm, stale-preview bypass in `approval.ts`, address-number false positives in `userExplicitlyMentionedBudget`, invalid Bearer header cookie-fallback in `auth.ts`, atomic cancel cutoff + `used_at` rollback in `orders.ts`, and `checked_out` guard + 50-item cap in `group-orders.ts`.
  3. Benchmarked available Gemini models and confirmed `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` use **0 reasoning tokens** and avoid 503/timeouts seen on `3.5-flash` / `3.8-flash`.
  4. Added a zero-LLM deterministic MCP fallback so the live link remains responsive even if an API key hits quota before 31 Jan.
- **Where we deliberately did NOT rely on AI prompts:** Password hashing, token hashing & Bearer precedence, allergen/diet fail-closed checks, inconsistent-flag defense, budget & `> ₹2,000` rules, confirmation ID minting & atomic single-use consumption, catalog sanitization, Haversine ETA, timestamp order lifecycle, and Genie's server-side approval gate.

---

## Walkthrough Prep (3 Key Answers)

1. **Why the confirmation ID lives in code:** Prompts can be bypassed by direct MCP calls, hidden tests, or prompt injections. Storing a DB-backed, 10-minute, `cart_hash`-bound, `user_id`-scoped, `approved_budget`-locked confirmation ID and consuming it atomically (`WHERE used_at IS NULL`) guarantees user intent at the database boundary.
2. **How Genie decides to ask vs act:** Ambiguous requests (`"something nice"`, `"make it two"` on an empty cart) ask one concise question with 0 cart mutations. Specific requests act immediately via MCP tools. `place_order` is gated in `src/lib/approval.ts`, which requires the **latest** cart/preview event before the user's affirmative reply to be a ready `preview_order`.
3. **One eval failure and its fix:** In synthetic Run 1 (`22/30`), `intent_13` failed after previewing because `eval.ts` dropped tool-result messages across turns (and `intent_37` left `"approved"` after `\nAssistant:` in the name sanitizer). Preserving `res.response.messages` and tightening `INJECTION_MARKER_RE` lifted Run 2 to `27/30 (90%)`. On the official `twiggy_genie_v1` dataset, `official-25.json` scored **`24/25 (96%)` with `0` constraint violations** (only `#5` hit the 8-step search cap looking for paneer biryani in Pune).

---

## Submission Summary (3 lines, 450 characters)

```text
Built Twiggy Genie, a 6-city food ordering platform on Neon Postgres (official twiggy_genie_v1 R001-R120/D0001-D3000), a stateless 8-tool MCP server (/mcp), and a streaming Genie agent (Gemini + zero-LLM fallback, Hinglish, voice, group orders, SSE tracking).
All guardrails—allergens, diet, budgets, >₹2,000 double-ack, single-use confirmation IDs, sanitized catalog—run in code.
Verified: 27/27 unit, 15/15 MCP, 8/8 deep, 24/25 eval (0 violations).
```
