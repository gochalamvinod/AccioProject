import crypto from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  dishes,
  groupOrderItems,
  groupOrders,
  restaurants,
} from "@/db/schema";
import type { SafeUser } from "@/lib/auth";
import { checkDishSafety, GuardrailError } from "@/lib/guardrails";
import { sanitizeCatalogText } from "@/lib/sanitize";
import { addToCart } from "./cart";

function generateRoomCode(): string {
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

export async function createGroupOrder(
  user: SafeUser,
  input: { restaurantId: string; title: string }
) {
  const db = getDb();
  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurantId))
    .limit(1);

  if (!rest) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", 404, "Restaurant not found.");
  }
  if (!rest.isOpen) {
    throw new GuardrailError(
      "RESTAURANT_CLOSED",
      409,
      `${sanitizeCatalogText(rest.name)} is closed and cannot start a group order.`
    );
  }

  const code = generateRoomCode();
  const [created] = await db
    .insert(groupOrders)
    .values({
      code,
      hostUserId: user.id,
      restaurantId: rest.id,
      title: sanitizeCatalogText(input.title, 60) || "Team Lunch",
      status: "open",
    })
    .returning();

  return getGroupOrderView(created.code, user);
}

export async function listHostGroupOrders(user: SafeUser) {
  const db = getDb();
  const rows = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.hostUserId, user.id))
    .orderBy(desc(groupOrders.createdAt))
    .limit(10);

  if (rows.length === 0) return [];
  const restRows = await db
    .select({ id: restaurants.id, name: restaurants.name })
    .from(restaurants)
    .where(inArray(restaurants.id, rows.map((r) => r.restaurantId)));
  const restMap = new Map(restRows.map((r) => [r.id, sanitizeCatalogText(r.name)]));

  return rows.map((r) => ({
    code: r.code,
    title: r.title,
    restaurantId: r.restaurantId,
    restaurantName: restMap.get(r.restaurantId) ?? r.restaurantId,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getGroupOrderView(code: string, viewer: SafeUser | null = null) {
  const db = getDb();
  const [room] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, code.trim().toUpperCase()))
    .limit(1);

  if (!room) {
    throw new GuardrailError("GROUP_NOT_FOUND", 404, "Group order link not found.");
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, room.restaurantId))
    .limit(1);

  const restDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, room.restaurantId));
  const dishMap = new Map(restDishes.map((d) => [d.id, d]));

  const items = await db
    .select()
    .from(groupOrderItems)
    .where(eq(groupOrderItems.groupOrderId, room.id))
    .orderBy(groupOrderItems.createdAt);

  const entries = items.map((item) => {
    const dish = dishMap.get(item.dishId);
    const unitPrice = dish?.price ?? 0;
    const hostSafety = viewer && dish ? checkDishSafety(viewer, dish) : null;
    return {
      id: item.id,
      participantName: sanitizeCatalogText(item.participantName, 40),
      dishId: item.dishId,
      dishName: dish ? sanitizeCatalogText(dish.name) : item.dishId,
      quantity: item.quantity,
      unitPrice,
      lineTotal: unitPrice * item.quantity,
      safeForViewer: hostSafety ? hostSafety.safe : true,
      unsafeReason: hostSafety && !hostSafety.safe ? hostSafety.reason : null,
    };
  });

  const totalAmount = entries.reduce((sum, e) => sum + e.lineTotal, 0);

  return {
    code: room.code,
    title: room.title,
    status: room.status,
    isHost: viewer?.id === room.hostUserId,
    restaurant: rest
      ? {
          id: rest.id,
          name: sanitizeCatalogText(rest.name),
          city: rest.city,
          area: sanitizeCatalogText(rest.area, 50),
          isOpen: rest.isOpen,
        }
      : null,
    entries,
    totalAmount,
    menu: restDishes
      .filter((d) => d.isAvailable)
      .sort((a, b) => a.price - b.price)
      .map((d) => ({
        id: d.id,
        name: sanitizeCatalogText(d.name),
        price: d.price,
        diet: d.diet,
        spiceLevel: d.spiceLevel,
        allergensKnown: Array.isArray(d.allergens),
      })),
  };
}

export async function addGroupOrderItem(
  code: string,
  input: { participantName: string; dishId: string; quantity: number }
) {
  const db = getDb();
  const [room] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, code.trim().toUpperCase()))
    .limit(1);

  if (!room) {
    throw new GuardrailError("GROUP_NOT_FOUND", 404, "Group order link not found.");
  }
  if (room.status !== "open") {
    throw new GuardrailError("GROUP_CLOSED", 409, "This group order is already closed.");
  }

  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, room.restaurantId))
    .limit(1);
  if (!rest || !rest.isOpen) {
    throw new GuardrailError("RESTAURANT_CLOSED", 409, "This restaurant is currently closed.");
  }

  const [dish] = await db
    .select()
    .from(dishes)
    .where(and(eq(dishes.id, input.dishId), eq(dishes.restaurantId, room.restaurantId)))
    .limit(1);
  if (!dish || !dish.isAvailable) {
    throw new GuardrailError("DISH_NOT_FOUND", 404, "Dish not available at this restaurant.");
  }

  const existingItems = await db
    .select({ id: groupOrderItems.id })
    .from(groupOrderItems)
    .where(eq(groupOrderItems.groupOrderId, room.id));
  if (existingItems.length >= 50) {
    throw new GuardrailError(
      "GROUP_ITEM_LIMIT",
      409,
      "This group order has reached the maximum of 50 entries."
    );
  }

  await db.insert(groupOrderItems).values({
    groupOrderId: room.id,
    participantName: sanitizeCatalogText(input.participantName, 40) || "Friend",
    dishId: dish.id,
    quantity: input.quantity,
  });

  return getGroupOrderView(room.code, null);
}

// Host imports group items into their personal cart through standard addToCart guardrails.
export async function importGroupOrderToHostCart(user: SafeUser, code: string) {
  const db = getDb();
  const [room] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, code.trim().toUpperCase()))
    .limit(1);

  if (!room) {
    throw new GuardrailError("GROUP_NOT_FOUND", 404, "Group order link not found.");
  }
  if (room.hostUserId !== user.id) {
    throw new GuardrailError("FORBIDDEN", 403, "Only the host can import this group order.");
  }

  const items = await db
    .select()
    .from(groupOrderItems)
    .where(eq(groupOrderItems.groupOrderId, room.id));
  if (items.length === 0) {
    throw new GuardrailError("EMPTY_GROUP", 400, "No items have been added yet.");
  }

  const qtyByDish = new Map<string, number>();
  for (const item of items) {
    qtyByDish.set(item.dishId, (qtyByDish.get(item.dishId) ?? 0) + item.quantity);
  }

  const added: string[] = [];
  const skipped: Array<{ dishId: string; reason: string }> = [];
  let clearedOnce = false;

  for (const [dishId, qty] of qtyByDish.entries()) {
    try {
      await addToCart(user, {
        restaurantId: room.restaurantId,
        dishId,
        quantity: Math.min(qty, 20),
        mode: "set",
        clearIfDifferentRestaurant: !clearedOnce,
      });
      clearedOnce = true;
      added.push(dishId);
    } catch (err) {
      skipped.push({
        dishId,
        reason: err instanceof GuardrailError ? err.message : "Could not add item safely.",
      });
    }
  }

  if (added.length > 0) {
    await db
      .update(groupOrders)
      .set({ status: "checked_out" })
      .where(eq(groupOrders.id, room.id));
  }

  return { addedCount: added.length, skipped };
}
