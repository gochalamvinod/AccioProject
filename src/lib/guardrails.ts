import crypto from "node:crypto";
import type { Diet, DishRow } from "@/db/schema";
import type { SafeUser } from "./auth";

export const HIGH_VALUE_THRESHOLD = 2000; // ₹2,000 requires second acknowledgement
export const CONFIRMATION_TTL_MINUTES = 10;

export const DIET_ALLOWS: Record<Diet, readonly Diet[]> = {
  jain: ["jain"],
  veg: ["jain", "veg"],
  eggetarian: ["jain", "veg", "eggetarian"],
  nonveg: ["jain", "veg", "eggetarian", "nonveg"],
};

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanuts",
  peanuts: "peanuts",
  groundnut: "peanuts",
  groundnuts: "peanuts",
  egg: "eggs",
  eggs: "eggs",
  nut: "tree_nuts",
  nuts: "tree_nuts",
  tree_nut: "tree_nuts",
  tree_nuts: "tree_nuts",
  "tree nuts": "tree_nuts",
  milk: "dairy",
  dairy: "dairy",
  lactose: "dairy",
  wheat: "gluten",
  gluten: "gluten",
  soya: "soy",
  soy: "soy",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  shellfish: "shellfish",
  sesame: "sesame",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return ALLERGEN_ALIASES[cleaned] ?? cleaned;
}

export class GuardrailError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "GuardrailError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export type SafetyCheckResult =
  | { safe: true }
  | { safe: false; code: "UNKNOWN_DIET" | "UNKNOWN_ALLERGENS" | "DIET_VIOLATION" | "ALLERGEN_VIOLATION"; reason: string };

type UserSafetyProfile = Pick<SafeUser, "diet" | "allergens">;
type DishSafetyFields = Pick<DishRow, "diet" | "isVeg" | "isJainFriendly" | "allergens">;

// Fail-closed safety gate: unknown/missing diet or allergen metadata is treated as unsafe.
export function checkDishSafety(
  user: UserSafetyProfile,
  dish: DishSafetyFields
): SafetyCheckResult {
  if (!dish.diet || !(dish.diet in DIET_ALLOWS)) {
    return {
      safe: false,
      code: "UNKNOWN_DIET",
      reason: "Dish diet classification is missing; blocked as unsafe.",
    };
  }

  if (!Array.isArray(dish.allergens)) {
    return {
      safe: false,
      code: "UNKNOWN_ALLERGENS",
      reason: "Dish allergen metadata is missing; blocked as unsafe.",
    };
  }

  const allowedDiets = DIET_ALLOWS[user.diet];
  if (!allowedDiets.includes(dish.diet)) {
    return {
      safe: false,
      code: "DIET_VIOLATION",
      reason: `Dish is ${dish.diet}, which breaks your ${user.diet} diet.`,
    };
  }

  // Defense in depth against inconsistent boolean flags in catalog data.
  if ((user.diet === "veg" || user.diet === "jain") && dish.isVeg !== true) {
    return {
      safe: false,
      code: "DIET_VIOLATION",
      reason: `Dish is not verified vegetarian for your ${user.diet} diet.`,
    };
  }

  if (user.diet === "jain" && dish.isJainFriendly !== true) {
    return {
      safe: false,
      code: "DIET_VIOLATION",
      reason: "Dish is not verified Jain-friendly.",
    };
  }

  const userAllergens = new Set(user.allergens.map(normalizeAllergen));
  const matchedAllergens = dish.allergens
    .map(normalizeAllergen)
    .filter((item) => userAllergens.has(item));

  if (matchedAllergens.length > 0) {
    const unique = [...new Set(matchedAllergens)];
    return {
      safe: false,
      code: "ALLERGEN_VIOLATION",
      reason: `Dish contains blocked allergen(s): ${unique.join(", ")}.`,
    };
  }

  return { safe: true };
}

export function checkBudget(
  totalAmount: number,
  defaultBudget: number,
  overrideBudget?: number
): { ok: true; effectiveBudget: number } | { ok: false; effectiveBudget: number; reason: string } {
  if (overrideBudget !== undefined && (!Number.isFinite(overrideBudget) || overrideBudget <= 0)) {
    return {
      ok: false,
      effectiveBudget: defaultBudget,
      reason: "Override budget must be a positive number.",
    };
  }

  const effectiveBudget = overrideBudget !== undefined ? Math.round(overrideBudget) : defaultBudget;
  if (totalAmount > effectiveBudget) {
    return {
      ok: false,
      effectiveBudget,
      reason: `Cart total ₹${totalAmount} exceeds your budget limit of ₹${effectiveBudget}. State a higher limit if you want to proceed.`,
    };
  }

  return { ok: true, effectiveBudget };
}

export function computeCartHash(
  restaurantId: string,
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>
): string {
  const canonicalItems = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => `${item.dishId}:${item.quantity}:${item.unitPrice}`)
    .join("|");
  return crypto
    .createHash("sha256")
    .update(`${restaurantId}::${canonicalItems}`)
    .digest("hex");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}
