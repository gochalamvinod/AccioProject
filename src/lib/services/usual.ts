import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { dishes, orderItems, orders, restaurants } from "@/db/schema";
import type { SafeUser } from "@/lib/auth";
import { checkDishSafety } from "@/lib/guardrails";
import { sanitizeCatalogText } from "@/lib/sanitize";

export interface UsualPick {
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  price: number;
  orderCount: number;
  isSafe: boolean;
  restaurantOpen: boolean;
}

// G2: Preference memory derived from the user's past non-cancelled orders.
export async function getUserUsuals(user: SafeUser, limit = 3): Promise<UsualPick[]> {
  const db = getDb();
  const pastOrders = await db
    .select({ id: orders.id, restaurantId: orders.restaurantId })
    .from(orders)
    .where(and(eq(orders.userId, user.id), isNull(orders.cancelledAt)))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  if (pastOrders.length === 0) return [];

  const orderIds = pastOrders.map((o) => o.id);
  const restIds = [...new Set(pastOrders.map((o) => o.restaurantId))];
  const orderToRest = new Map(pastOrders.map((o) => [o.id, o.restaurantId]));

  const items = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds));
  if (items.length === 0) return [];

  const counts = new Map<string, { restaurantId: string; dishId: string; count: number }>();
  for (const item of items) {
    const restId = orderToRest.get(item.orderId);
    if (!restId) continue;
    const key = `${restId}::${item.dishId}`;
    const existing = counts.get(key);
    if (existing) existing.count += item.quantity;
    else counts.set(key, { restaurantId: restId, dishId: item.dishId, count: item.quantity });
  }

  const ranked = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit * 2);
  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, ranked.map((r) => r.dishId)));
  const restRows = await db
    .select()
    .from(restaurants)
    .where(inArray(restaurants.id, restIds));

  const dishMap = new Map(dishRows.map((d) => [d.id, d]));
  const restMap = new Map(restRows.map((r) => [r.id, r]));

  const picks: UsualPick[] = [];
  for (const r of ranked) {
    const dish = dishMap.get(r.dishId);
    const rest = restMap.get(r.restaurantId);
    if (!dish || !rest) continue;
    const safety = checkDishSafety(user, dish);
    picks.push({
      restaurantId: rest.id,
      restaurantName: sanitizeCatalogText(rest.name),
      dishId: dish.id,
      dishName: sanitizeCatalogText(dish.name),
      price: dish.price,
      orderCount: r.count,
      isSafe: safety.safe && dish.isAvailable,
      restaurantOpen: rest.isOpen,
    });
    if (picks.length >= limit) break;
  }

  return picks;
}
