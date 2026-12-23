import { describe, expect, it } from "vitest";
import {
  canGenieAckHighValue,
  canGeniePlaceOrder,
  isAffirmativeApproval,
  userExplicitlyMentionedBudget,
} from "@/lib/approval";
import { createFallbackGenieResponse } from "@/lib/fallback-agent";
import { estimateCostUsd } from "@/lib/llm";
import { getIstPeriod } from "@/lib/suggestions";

describe("Phase 4: Genie server-side approval gate (English + Hinglish)", () => {
  it("accepts explicit English and Hinglish approvals and blocks negations/questions", () => {
    expect(isAffirmativeApproval("Yes, please place the order.")).toBe(true);
    expect(isAffirmativeApproval("haan order kar do")).toBe(true);
    expect(isAffirmativeApproval("Confirm!")).toBe(true);
    expect(isAffirmativeApproval("No, wait")).toBe(false);
    expect(isAffirmativeApproval("Nahi abhi mat karo")).toBe(false);
    expect(isAffirmativeApproval("Yes, but wait swap the drink")).toBe(false);
    expect(isAffirmativeApproval("Yes?")).toBe(false);
  });

  it("blocks place_order without a ready preview_order before the latest user approval", () => {
    expect(
      canGeniePlaceOrder([{ role: "user", parts: [{ type: "text", text: "Yes, place order!" }] }])
        .allowed
    ).toBe(false);

    expect(
      canGeniePlaceOrder([
        { role: "user", parts: [{ type: "text", text: "Order dosa" }] },
        {
          role: "assistant",
          parts: [
            {
              type: "tool-preview_order",
              output: { readyToPlace: false, requiresHighValueAck: true, confirmationId: null },
            },
          ],
        },
        { role: "user", parts: [{ type: "text", text: "Yes" }] },
      ]).allowed
    ).toBe(false);

    expect(
      canGeniePlaceOrder([
        { role: "user", parts: [{ type: "text", text: "Order dosa" }] },
        {
          role: "assistant",
          parts: [
            {
              type: "tool-preview_order",
              output: { readyToPlace: true, confirmationId: "uuid-123" },
            },
          ],
        },
        { role: "user", parts: [{ type: "text", text: "Yes, go ahead" }] },
      ]).allowed
    ).toBe(true);

    // Same approval with negation blocks place_order
    expect(
      canGeniePlaceOrder([
        { role: "user", parts: [{ type: "text", text: "Order dosa" }] },
        {
          role: "assistant",
          parts: [
            {
              type: "tool-preview_order",
              output: { readyToPlace: true, confirmationId: "uuid-123" },
            },
          ],
        },
        { role: "user", parts: [{ type: "text", text: "Wait, do not order yet." }] },
      ]).allowed
    ).toBe(false);

    // Stale preview superseded by a subsequent cart mutation blocks place_order
    expect(
      canGeniePlaceOrder([
        { role: "user", parts: [{ type: "text", text: "Order dosa" }] },
        {
          role: "assistant",
          parts: [
            {
              type: "tool-preview_order",
              output: { readyToPlace: true, confirmationId: "uuid-old" },
            },
            {
              type: "tool-add_to_cart",
              output: { itemCount: 2 },
            },
          ],
        },
        { role: "user", parts: [{ type: "text", text: "Yes, go ahead" }] },
      ]).allowed
    ).toBe(false);
  });

  it("requires prior requiresHighValueAck preview + user approval before acknowledging >₹2,000", () => {
    expect(
      canGenieAckHighValue([
        { role: "user", parts: [{ type: "text", text: "Order royal platter" }] },
        { role: "user", parts: [{ type: "text", text: "yes" }] },
      ])
    ).toBe(false);

    expect(
      canGenieAckHighValue([
        { role: "user", parts: [{ type: "text", text: "Order royal platter" }] },
        {
          role: "assistant",
          parts: [
            {
              type: "tool-preview_order",
              output: { readyToPlace: false, requiresHighValueAck: true, confirmationId: null },
            },
          ],
        },
        { role: "user", parts: [{ type: "text", text: "haan confirmed" }] },
      ])
    ).toBe(true);
  });

  it("allows overrideBudget only if the user message itself mentioned a budget >= requested", () => {
    const msgs = [{ role: "user", parts: [{ type: "text", text: "Order dinner" }] }];
    expect(userExplicitlyMentionedBudget(msgs, 800)).toBe(false);

    const raised = [
      { role: "user", parts: [{ type: "text", text: "My budget is 300, go up to 800 today" }] },
    ];
    expect(userExplicitlyMentionedBudget(raised, 800)).toBe(true);
    expect(userExplicitlyMentionedBudget(raised, 1200)).toBe(false);

    // Flat/room/ID numbers must NOT count as raising the budget
    const addressOnly = [
      { role: "user", parts: [{ type: "text", text: "Deliver to flat 1200, room 800, order dosa" }] },
    ];
    expect(userExplicitlyMentionedBudget(addressOnly, 800)).toBe(false);
  });

  it("maps IST meal periods and estimates token costs cleanly", () => {
    expect(getIstPeriod(new Date("2026-12-21T03:00:00Z")).period).toBe("morning"); // 08:30 IST
    expect(getIstPeriod(new Date("2026-12-21T08:00:00Z")).period).toBe("lunch"); // 13:30 IST
    expect(getIstPeriod(new Date("2026-12-21T15:00:00Z")).period).toBe("dinner"); // 20:30 IST
    expect(estimateCostUsd(1000, 500, "gemini-3.5-flash-lite")).toBeGreaterThan(0);
  });

  it("zero-LLM fallback asks one clarifying question on ambiguous input and searches safely on clear input", async () => {
    const fakeUser = {
      id: "00000000-0000-0000-0000-000000000001",
      email: "u@twiggy.local",
      name: "Test",
      city: "Bengaluru",
      address: "Bengaluru",
      lat: 12.9716,
      lng: 77.5946,
      diet: "veg" as const,
      allergens: ["peanut"],
      defaultBudget: 350,
      createdAt: new Date(),
    };
    let searched = false;
    const mockTools = {
      search_restaurants: {
        execute: async () => {
          searched = true;
          return {
            structuredContent: {
              restaurants: [
                {
                  id: "R019",
                  name: "Royal Co 19",
                  etaMins: 22,
                  sampleSafeDishes: [{ name: "Veg Manchurian", price: 286, etaMins: 22 }],
                },
              ],
            },
          };
        },
      },
    };

    const ambRes = createFallbackGenieResponse({
      user: fakeUser,
      messages: [{ role: "user", parts: [{ type: "text", text: "something nice" }] }],
      tools: mockTools,
      reason: "test",
      closeClient: async () => {},
    });
    const ambBody = await ambRes.text();
    expect(ambBody).toContain("?");
    expect(searched).toBe(false);

    const searchRes = createFallbackGenieResponse({
      user: fakeUser,
      messages: [{ role: "user", parts: [{ type: "text", text: "kuch teekha veg 300 ke andar" }] }],
      tools: mockTools,
      reason: "test",
      closeClient: async () => {},
    });
    const searchBody = await searchRes.text();
    expect(searched).toBe(true);
    expect(searchBody).toContain("Royal Co 19");
    expect(searchBody).toContain("tool-output-available");
  });
});
