import { McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { registerTwiggyTools, verifyMcpBearerToken } from "@/lib/mcp";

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

describe("Phase 3: MCP server registration & auth", () => {
  it("registers exactly the 8 required MCP tools with input and output schemas", () => {
    const server = new McpServer({ name: "test", version: "1.0.0" });
    registerTwiggyTools(server);

    // Inspect registered tool registry exposed by McpServer v2.
    const registered = (server as unknown as { _registeredTools: Record<string, { inputSchema?: unknown; outputSchema?: unknown }> })._registeredTools;
    const names = Object.keys(registered).sort();
    expect(names).toEqual([...REQUIRED_TOOLS].sort());

    for (const name of REQUIRED_TOOLS) {
      expect(registered[name].inputSchema).toBeDefined();
      expect(registered[name].outputSchema).toBeDefined();
    }
  });

  it("rejects missing bearer token without touching DB", async () => {
    const req = new Request("http://localhost:3000/mcp", { method: "POST" });
    await expect(verifyMcpBearerToken(req, undefined)).resolves.toBeUndefined();
    await expect(verifyMcpBearerToken(req, "")).resolves.toBeUndefined();
  });
});
