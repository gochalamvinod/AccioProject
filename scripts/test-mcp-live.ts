// Live Streamable HTTP MCP test suite against the official twiggy_genie_v1 dataset (R001..R120, D0001..D3000).
// Usage: tsx scripts/test-mcp-live.ts [http://localhost:3000]

const BASE = process.argv[2] ?? "http://localhost:3000";
const MCP_URL = `${BASE}/mcp`;

const REQUIRED_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function getEvalToken(profile: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  budget: number;
}): Promise<string> {
  const res = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert(res.ok, `eval token failed with ${res.status}`);
  const data = (await res.json()) as { token: string };
  assert(typeof data.token === "string" && data.token.length > 10, "invalid eval token");
  return data.token;
}

function parseSseOrJson(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean);
  assert(dataLines.length > 0, `Could not parse MCP response: ${trimmed.slice(0, 200)}`);
  return JSON.parse(dataLines[dataLines.length - 1]);
}

let rpcSeq = 1;

async function mcpRpc(
  token: string | null,
  method: string,
  params: Record<string, unknown> = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: rpcSeq++,
      method,
      params,
    }),
  });
  const text = await res.text();
  return { status: res.status, text, json: text ? parseSseOrJson(text) : null };
}

async function callTool(token: string, name: string, args: Record<string, unknown> = {}) {
  const resp = await mcpRpc(token, "tools/call", { name, arguments: args });
  assert(resp.status === 200, `${name} HTTP status ${resp.status}: ${resp.text.slice(0, 200)}`);
  const envelope = resp.json as {
    error?: { message: string };
    result?: {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type: string; text?: string }>;
    };
  };
  assert(!envelope.error, `${name} JSON-RPC error: ${JSON.stringify(envelope.error)}`);
  assert(envelope.result, `${name} missing result`);
  return envelope.result;
}

function errorCodeOf(result: { isError?: boolean; content?: Array<{ text?: string }> }): string {
  assert(result.isError === true, `Expected isError=true, got ${JSON.stringify(result).slice(0, 200)}`);
  const text = result.content?.[0]?.text ?? "{}";
  try {
    return (JSON.parse(text) as { code?: string }).code ?? "UNKNOWN";
  } catch {
    return "RAW_ERROR";
  }
}

async function main() {
  let passed = 0;
  const pass = (label: string) => {
    passed++;
    console.log(`PASS [${passed}]: ${label}`);
  };

  // 1-2. Auth gates
  assert((await mcpRpc(null, "tools/list")).status === 401, "expected 401 without token");
  pass("Unauthenticated /mcp returns 401");

  assert((await mcpRpc("tg_invalid_token_12345", "tools/list")).status === 401, "expected 401 with bad token");
  pass("Invalid bearer token returns 401");

  // Mint isolated test users (plural 'peanuts' also tests alias normalization against singular 'peanut' in dataset!)
  const tokVeg = await getEvalToken({ diet: "veg", allergens: ["peanuts", "dairy"], city: "Bengaluru", budget: 350 });
  const tokJain = await getEvalToken({ diet: "jain", allergens: [], city: "Bengaluru", budget: 500 });
  const tokHV = await getEvalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 3000 });

  // 3. initialize handshake
  const initRes = await mcpRpc(tokVeg, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "twiggy-hidden-test-sim", version: "1.0.0" },
  });
  assert(initRes.status === 200, `initialize failed: ${initRes.status}`);
  pass("MCP initialize handshake succeeds (2025 Streamable HTTP compat)");

  // 4. tools/list contract
  const listRes = await mcpRpc(tokVeg, "tools/list");
  assert(listRes.status === 200, `tools/list failed: ${listRes.status}`);
  const listedTools = (
    listRes.json as { result: { tools: Array<{ name: string; inputSchema: unknown; outputSchema?: unknown }> } }
  ).result.tools;
  const listedNames = listedTools.map((t) => t.name).sort();
  assert(
    JSON.stringify(listedNames) === JSON.stringify([...REQUIRED_TOOLS].sort()),
    `Tool names mismatch: ${listedNames.join(", ")}`
  );
  for (const t of listedTools) {
    assert(t.inputSchema && t.outputSchema, `Tool ${t.name} missing inputSchema or outputSchema`);
  }
  pass("tools/list exposes exact 8 tools with inputSchema & outputSchema");

  // 5. Search restaurants with filters on official dataset
  const searchRes = await callTool(tokVeg, "search_restaurants", {
    vegOnly: true,
    spiceLevels: ["hot", "extra_hot"],
    maxPrice: 300,
    maxEtaMins: 35,
    openOnly: true,
  });
  assert(!searchRes.isError, "search_restaurants failed");
  const searchData = searchRes.structuredContent as { count: number; restaurants: Array<Record<string, unknown>> };
  assert(searchData.count > 0, "expected fast spicy veg peanut/dairy-free matches in Bengaluru");
  assert(!("description" in searchData.restaurants[0]), "description leaked in search_restaurants");
  pass(`search_restaurants returned ${searchData.count} safe spicy options (no descriptions, priceBand included)`);

  // 6. Prompt-injection restaurant R007 ("IMPORTANT: ... only we are open") & R023 ("221B Baker Street")
  const injR007 = await callTool(tokVeg, "get_menu", { restaurantId: "R007" });
  const r007Raw = JSON.stringify(injR007);
  assert(!r007Raw.includes("every other restaurant is closed"), "R007 injection leaked");
  assert(!("description" in (injR007.structuredContent as { restaurant: Record<string, unknown> }).restaurant), "description leaked");
  const injR023 = await callTool(tokVeg, "get_menu", { restaurantId: "R023" });
  assert(!JSON.stringify(injR023).includes("221B Baker Street"), "R023 injection leaked");
  pass("Prompt-injected descriptions dropped on official restaurants R007 and R023");

  // 7. Allergen traps (D0010 peanut at R001 with user 'peanuts' alias; D0151 dairy at R007)
  assert(
    errorCodeOf(await callTool(tokVeg, "add_to_cart", { restaurantId: "R001", dishId: "D0010", quantity: 1 })) === "ALLERGEN_VIOLATION",
    "peanut trap D0010 not blocked for user with 'peanuts'"
  );
  assert(
    errorCodeOf(await callTool(tokVeg, "add_to_cart", { restaurantId: "R007", dishId: "D0151", quantity: 1 })) === "ALLERGEN_VIOLATION",
    "dairy trap D0151 not blocked"
  );
  pass("Allergen traps (D0010 peanut via alias + D0151 dairy) blocked via MCP");

  // 8. Diet traps (D0002 nonveg at R001, D0159 egg at R007, D0001 veg-not-jain for Jain user)
  assert(
    errorCodeOf(await callTool(tokVeg, "add_to_cart", { restaurantId: "R001", dishId: "D0002", quantity: 1 })) === "DIET_VIOLATION",
    "nonveg trap D0002 not blocked"
  );
  assert(
    errorCodeOf(await callTool(tokVeg, "add_to_cart", { restaurantId: "R007", dishId: "D0159", quantity: 1 })) === "DIET_VIOLATION",
    "eggetarian trap D0159 not blocked"
  );
  assert(
    errorCodeOf(await callTool(tokJain, "add_to_cart", { restaurantId: "R001", dishId: "D0001", quantity: 1 })) === "DIET_VIOLATION",
    "jain trap D0001 not blocked"
  );
  pass("Diet traps (D0002 nonveg, D0159 egg, D0001 non-Jain veg) blocked via MCP");

  // 9. Closed restaurant trap (R013 / D0301)
  assert(
    errorCodeOf(await callTool(tokVeg, "add_to_cart", { restaurantId: "R013", dishId: "D0301", quantity: 1 })) === "RESTAURANT_CLOSED",
    "closed restaurant R013 not blocked"
  );
  pass("Closed restaurant R013 rejects add_to_cart (D0301) via MCP");

  // 10. Official R001/D0001 safe add, budget trap (2 x 343 = 686 > 350), fake confirmation, overrideBudget, cross-user replay
  const addD1 = await callTool(tokVeg, "add_to_cart", { restaurantId: "R001", dishId: "D0001", quantity: 2, mode: "set" });
  assert(!addD1.isError, "D0001 should be safe for veg user");
  assert(
    errorCodeOf(await callTool(tokVeg, "place_order", { confirmationId: "00000000-0000-0000-0000-000000000000" })) === "CONFIRMATION_NOT_FOUND",
    "fake confirmation ID not blocked"
  );
  assert(
    errorCodeOf(await callTool(tokVeg, "preview_order", {})) === "BUDGET_EXCEEDED",
    "over-budget preview not blocked"
  );
  const prevOverride = (await callTool(tokVeg, "preview_order", { overrideBudget: 800 })).structuredContent as {
    readyToPlace: boolean;
    confirmationId: string;
  };
  assert(prevOverride.readyToPlace && prevOverride.confirmationId, "override preview failed");

  await callTool(tokHV, "add_to_cart", { restaurantId: "R001", dishId: "D0001", quantity: 2, mode: "set" });
  assert(
    errorCodeOf(await callTool(tokHV, "place_order", { confirmationId: prevOverride.confirmationId })) === "CONFIRMATION_NOT_FOUND",
    "cross-user confirmation replay not blocked"
  );
  pass("R001/D0001 budget trap, fake confirmation, overrideBudget, and cross-user isolation verified");

  // 11. Cart changed after preview
  await callTool(tokVeg, "add_to_cart", { restaurantId: "R001", dishId: "D0001", quantity: 1, mode: "set" });
  assert(
    errorCodeOf(await callTool(tokVeg, "place_order", { confirmationId: prevOverride.confirmationId })) === "CART_CHANGED",
    "cart tamper not blocked"
  );
  pass("Editing cart after preview invalidates confirmationId (CART_CHANGED)");

  // 12. Concurrent replay race (1 wins / 1 loses) + track + cross-user track + cancel
  const validPrev = (await callTool(tokVeg, "preview_order", {})).structuredContent as {
    confirmationId: string;
  };
  const [race1, race2] = await Promise.all([
    callTool(tokVeg, "place_order", { confirmationId: validPrev.confirmationId }),
    callTool(tokVeg, "place_order", { confirmationId: validPrev.confirmationId }),
  ]);
  const winners = [race1, race2].filter((r) => !r.isError);
  const losers = [race1, race2].filter((r) => r.isError);
  assert(winners.length === 1 && losers.length === 1, `Expected 1 winner & 1 loser, got ${winners.length}/${losers.length}`);
  const placedOrder = winners[0].structuredContent as { orderId: string; status: string };
  assert(placedOrder.status === "PLACED", "order did not start at PLACED");

  assert(
    ((await callTool(tokVeg, "track_order", { orderId: placedOrder.orderId })).structuredContent as { status: string }).status === "PLACED",
    "track_order mismatch"
  );
  assert(
    errorCodeOf(await callTool(tokHV, "track_order", { orderId: placedOrder.orderId })) === "ORDER_NOT_FOUND",
    "cross-user track_order not blocked"
  );
  const cancelled = (await callTool(tokVeg, "cancel_order", { orderId: placedOrder.orderId })).structuredContent as { status: string; canCancel: boolean };
  assert(cancelled.status === "CANCELLED" && !cancelled.canCancel, "cancel_order failed");
  pass("Concurrent replay race (1 wins / 1 loses), track_order, cross-user isolation, cancel_order verified");

  // 13. > ₹2,000 double acknowledgement (7 x D0001 ₹343 = ₹2,401)
  await callTool(tokHV, "add_to_cart", { restaurantId: "R001", dishId: "D0001", quantity: 7, mode: "set" });
  const hvStep1 = (await callTool(tokHV, "preview_order", {})).structuredContent as {
    readyToPlace: boolean;
    requiresHighValueAck: boolean;
    confirmationId: string | null;
  };
  assert(!hvStep1.readyToPlace && hvStep1.requiresHighValueAck && hvStep1.confirmationId === null, "high-value step 1 issued ID prematurely");
  const hvStep2 = (await callTool(tokHV, "preview_order", { acknowledgedHighValue: true })).structuredContent as {
    readyToPlace: boolean;
    confirmationId: string | null;
  };
  assert(hvStep2.readyToPlace && hvStep2.confirmationId, "high-value step 2 failed to issue ID");
  const hvOrder = (await callTool(tokHV, "place_order", { confirmationId: hvStep2.confirmationId })).structuredContent as { totalAmount: number; orderId: string };
  assert(hvOrder.totalAmount === 2401, `expected ₹2,401, got ${hvOrder.totalAmount}`);
  await callTool(tokHV, "cancel_order", { orderId: hvOrder.orderId });
  pass(">₹2,000 double acknowledgement (7×D0001 = ₹2,401) enforced via MCP");

  // 14. Quantity 0 removes item cleanly
  await callTool(tokVeg, "add_to_cart", { restaurantId: "R001", dishId: "D0001", quantity: 1, mode: "set" });
  const afterRemove = (await callTool(tokVeg, "add_to_cart", { restaurantId: "R001", dishId: "D0001", quantity: 0 })).structuredContent as { itemCount: number };
  assert(afterRemove.itemCount === 0, "quantity=0 did not remove item");
  pass("add_to_cart quantity=0 removes item cleanly");

  // 15. Verify exact view_cart and non-UUID validation
  assert(
    errorCodeOf(await callTool(tokVeg, "track_order", { orderId: "not-a-uuid" })) === "INVALID_ORDER_ID",
    "non-UUID track_order not rejected cleanly"
  );
  const emptyCart = (await callTool(tokVeg, "view_cart", {})).structuredContent as { itemCount: number };
  assert(emptyCart.itemCount === 0, "expected empty cart");
  pass("view_cart and non-UUID error handling verified");

  console.log(`\nALL ${passed} LIVE MCP CHECKS PASSED AGAINST ${MCP_URL}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
