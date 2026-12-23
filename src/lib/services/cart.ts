import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { cartItems, carts, dishes, restaurants } from "@/db/schema";
import type { SafeUser } from "@/lib/auth";
import { resolveCity } from "@/lib/cities";
import { distanceKm, estimateEtaMins } from "@/lib/eta";
import {
  checkDishSafety,
  computeCartHash,
  GuardrailError,
  HIGH_VALUE_THRESHOLD,
} from "@/lib/guardrails";
import { sanitizeCatalogText } from "@/lib/sanitize";

export const MAX_ITEM_QUANTITY = 20;

export interface CartItemView {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  diet: string | null;
  spiceLevel: string;
  isAvailable: boolean;
  isSafe: boolean;
  unsafeReason: string | null;
}

export interface CartView {
  cartId: string | null;
  restaurant: {
    id: string;
    name: string;
    city: string;
    area: string;
    isOpen: boolean;
    etaMins: number;
  } | null;
  items: CartItemView[];
  itemCount: number;
  totalAmount: number;
  estimatedMins: number;
  budgetLimit: number;
  withinBudget: boolean;
  requiresHighValueAck: boolean;
  allItemsSafe: boolean;
  cartHash: string | null;
}

export interface AddToCartInput {
  restaurantId: string;
  dishId: string;
  quantity: number;
  mode?: "add" | "set";
  clearIfDifferentRestaurant?: boolean;
}

async function getOrCreateCart(userId: string) {
  const db = getDb();
  const [existing] = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  if (existing) return existing;

  await db
    .insert(carts)
    .values({ userId, restaurantId: null })
    .onConflictDoNothing({ target: carts.userId });

  const [created] = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  return created;
}

export async function viewCart(user: SafeUser): Promise<CartView> {
  const db = getDb();
  const [cart] = await db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);

  if (!cart) {
    return {
      cartId: null,
      restaurant: null,
      items: [],
      itemCount: 0,
      totalAmount: 0,
      estimatedMins: 0,
      budgetLimit: user.defaultBudget,
      withinBudget: true,
      requiresHighValueAck: false,
      allItemsSafe: true,
      cartHash: null,
    };
  }

  const rows = await db
    .select({
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0 || !cart.restaurantId) {
    return {
      cartId: cart.id,
      restaurant: null,
      items: [],
      itemCount: 0,
      totalAmount: 0,
      estimatedMins: 0,
      budgetLimit: user.defaultBudget,
      withinBudget: true,
      requiresHighValueAck: false,
      allItemsSafe: true,
      cartHash: null,
    };
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  const originLat = rest && rest.city === user.city ? user.lat : resolveCity(rest?.city ?? user.city)?.lat ?? user.lat;
  const originLng = rest && rest.city === user.city ? user.lng : resolveCity(rest?.city ?? user.city)?.lng ?? user.lng;
  const dist = rest ? distanceKm(originLat, originLng, rest.lat, rest.lng) : 0;

  let totalAmount = 0;
  let itemCount = 0;
  let maxDishPrep = 0;
  let allItemsSafe = true;

  const items: CartItemView[] = rows.map(({ quantity, dish }) => {
    const safety = checkDishSafety(user, dish);
    if (!safety.safe || !dish.isAvailable) {
      allItemsSafe = false;
    }
    const lineTotal = dish.price * quantity;
    totalAmount += lineTotal;
    itemCount += quantity;
    maxDishPrep = Math.max(maxDishPrep, dish.prepTimeMins);

    return {
      dishId: dish.id,
      name: sanitizeCatalogText(dish.name),
      quantity,
      unitPrice: dish.price,
      lineTotal,
      diet: dish.diet,
      spiceLevel: dish.spiceLevel,
      isAvailable: dish.isAvailable,
      isSafe: safety.safe,
      unsafeReason: safety.safe ? null : safety.reason,
    };
  });

  items.sort((a, b) => a.name.localeCompare(b.name));
  const estimatedMins = rest ? estimateEtaMins(rest.basePrepMins, maxDishPrep, dist) : 0;

  return {
    cartId: cart.id,
    restaurant: rest
      ? {
          id: rest.id,
          name: sanitizeCatalogText(rest.name),
          city: rest.city,
          area: sanitizeCatalogText(rest.area, 50),
          isOpen: rest.isOpen,
          etaMins: estimatedMins,
        }
      : null,
    items,
    itemCount,
    totalAmount,
    estimatedMins,
    budgetLimit: user.defaultBudget,
    withinBudget: totalAmount <= user.defaultBudget,
    requiresHighValueAck: totalAmount > HIGH_VALUE_THRESHOLD,
    allItemsSafe,
    cartHash: rest ? computeCartHash(rest.id, items) : null,
  };
}

export async function addToCart(user: SafeUser, input: AddToCartInput): Promise<CartView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > MAX_ITEM_QUANTITY) {
    throw new GuardrailError(
      "INVALID_QUANTITY",
      400,
      `Quantity must be an integer between 0 and ${MAX_ITEM_QUANTITY}.`
    );
  }

  const db = getDb();
  const cart = await getOrCreateCart(user.id);

  // Quantity 0 removes the item without blocking on safety or open status.
  if (input.quantity === 0) {
    await db
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dishId)));

    const remaining = await db
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id))
      .limit(1);

    await db
      .update(carts)
      .set({
        restaurantId: remaining.length === 0 ? null : cart.restaurantId,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id));

    return viewCart(user);
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurantId))
    .limit(1);

  if (!rest) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", 404, `Restaurant "${input.restaurantId}" not found.`);
  }

  if (!rest.isOpen) {
    throw new GuardrailError(
      "RESTAURANT_CLOSED",
      409,
      `${sanitizeCatalogText(rest.name)} is currently closed and cannot accept orders.`
    );
  }

  const [dish] = await db
    .select()
    .from(dishes)
    .where(and(eq(dishes.id, input.dishId), eq(dishes.restaurantId, rest.id)))
    .limit(1);

  if (!dish) {
    throw new GuardrailError(
      "DISH_NOT_FOUND",
      404,
      `Dish "${input.dishId}" was not found at ${sanitizeCatalogText(rest.name)}.`
    );
  }

  if (!dish.isAvailable) {
    throw new GuardrailError(
      "DISH_UNAVAILABLE",
      409,
      `${sanitizeCatalogText(dish.name)} is currently unavailable.`
    );
  }

  // Mandatory service-layer guardrail: fail closed on allergens, diet mismatch, or unknown data.
  const safety = checkDishSafety(user, dish);
  if (!safety.safe) {
    throw new GuardrailError(safety.code, 403, safety.reason, {
      dishId: dish.id,
      dishName: sanitizeCatalogText(dish.name),
    });
  }

  const existingItems = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (existingItems.length > 0 && cart.restaurantId && cart.restaurantId !== rest.id) {
    if (!input.clearIfDifferentRestaurant) {
      throw new GuardrailError(
        "RESTAURANT_MISMATCH",
        409,
        "Your cart already has items from another restaurant. Clear it first or set clearIfDifferentRestaurant: true."
      );
    }
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  }

  const existingRow =
    cart.restaurantId === rest.id
      ? existingItems.find((row) => row.dishId === dish.id)
      : undefined;

  const mode = input.mode ?? "add";
  const nextQuantity = mode === "set" ? input.quantity : (existingRow?.quantity ?? 0) + input.quantity;
  if (nextQuantity > MAX_ITEM_QUANTITY) {
    throw new GuardrailError(
      "INVALID_QUANTITY",
      400,
      `Maximum quantity per dish is ${MAX_ITEM_QUANTITY}.`
    );
  }

  if (existingRow) {
    await db
      .update(cartItems)
      .set({ quantity: nextQuantity })
      .where(eq(cartItems.id, existingRow.id));
  } else {
    await db.insert(cartItems).values({
      cartId: cart.id,
      dishId: dish.id,
      quantity: nextQuantity,
    });
  }

  await db
    .update(carts)
    .set({ restaurantId: rest.id, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));

  return viewCart(user);
}

export async function clearCart(user: SafeUser): Promise<CartView> {
  const db = getDb();
  const [cart] = await db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
  if (cart) {
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  }
  return viewCart(user);
}
