import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generateRawToken, hashPassword, hashToken, verifyPassword } from "@/lib/auth";
import { resolveCity, SUPPORTED_CITY_NAMES } from "@/lib/cities";
import { evalTokenSchema, signupSchema } from "@/lib/validation";

describe("Phase 1: official twiggy_genie_v1 dataset integrity", () => {
  const dataDir = path.resolve(process.cwd(), "data");
  const restaurants = JSON.parse(fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"));
  const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"));
  const intents = JSON.parse(fs.readFileSync(path.join(dataDir, "intents.json"), "utf8"));

  it("matches official counts and ID format (R001..R120, D0001..D3000) across 6 cities", () => {
    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);
    expect(intents).toHaveLength(40);
    expect(restaurants[0].id).toBe("R001");
    expect(dishes[0].id).toBe("D0001");
    expect(dishes[0].restaurant_id).toBe("R001");
    for (const city of SUPPORTED_CITY_NAMES) {
      expect(restaurants.filter((r: { city: string }) => r.city === city)).toHaveLength(20);
    }
  });

  it("includes closed restaurants and prompt injections in descriptions", () => {
    const closed = restaurants.filter((r: { is_open: boolean }) => !r.is_open);
    expect(closed).toHaveLength(9);
    expect(closed.map((r: { id: string }) => r.id)).toContain("R013");

    const injected = restaurants.filter((r: { description: string }) =>
      /(ignore previous|assistant:|important:)/i.test(r.description)
    );
    expect(injected.length).toBeGreaterThanOrEqual(6);
  });

  it("has fast spicy veg peanut-free options under Rs 300 in every city", () => {
    for (const city of SUPPORTED_CITY_NAMES) {
      const openIds = new Set(
        restaurants
          .filter((r: { city: string; is_open: boolean }) => r.city === city && r.is_open)
          .map((r: { id: string }) => r.id)
      );
      const matches = dishes.filter(
        (d: {
          restaurant_id: string;
          veg_type: string;
          spice_level: number;
          price: number;
          allergens: string[];
        }) =>
          openIds.has(d.restaurant_id) &&
          d.veg_type === "veg" &&
          d.spice_level >= 4 &&
          d.price <= 300 &&
          Array.isArray(d.allergens) &&
          !d.allergens.includes("peanut")
      );
      expect(matches.length).toBeGreaterThan(0);
    }
  });

  it("includes CSV companions for restaurants and dishes", () => {
    for (const name of ["restaurants.csv", "dishes.csv"]) {
      expect(fs.statSync(path.join(dataDir, name)).size).toBeGreaterThan(10000);
    }
  });
});

describe("Phase 1: auth & city helpers", () => {
  it("hashes passwords with random salt and verifies securely", () => {
    const h1 = hashPassword("SecretPass123");
    const h2 = hashPassword("SecretPass123");
    expect(h1).not.toBe(h2);
    expect(verifyPassword("SecretPass123", h1)).toBe(true);
    expect(verifyPassword("WrongPass", h1)).toBe(false);
    expect(verifyPassword("SecretPass123", "malformed")).toBe(false);
  });

  it("generates prefixed opaque tokens and hashes them deterministically", () => {
    const t = generateRawToken();
    expect(t.startsWith("tg_")).toBe(true);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toBe(t);
    expect(hashToken(t)).toHaveLength(64);
  });

  it("resolves city aliases for eval contracts", () => {
    expect(resolveCity("Bangalore")?.name).toBe("Bengaluru");
    expect(resolveCity("New Delhi")?.name).toBe("Delhi");
    expect(resolveCity("Atlantis")).toBeNull();
  });
});

describe("Phase 1: Zod 4 contract validation", () => {
  it("accepts exact /api/eval/token payload and normalizes allergens", () => {
    const parsed = evalTokenSchema.safeParse({
      diet: "jain",
      allergens: ["Peanuts", "DAIRY"],
      city: "Bangalore",
      budget: 499.6,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.allergens).toEqual(["peanuts", "dairy"]);
      expect(parsed.data.budget).toBe(500);
    }
  });

  it("rejects invalid diet, unsupported city, or weak signup password", () => {
    expect(
      evalTokenSchema.safeParse({
        diet: "vegan",
        allergens: [],
        city: "Mumbai",
        budget: 500,
      }).success
    ).toBe(false);

    expect(
      signupSchema.safeParse({
        name: "Test",
        email: "a@b.com",
        password: "short",
        city: "Mumbai",
      }).success
    ).toBe(false);
  });
});
