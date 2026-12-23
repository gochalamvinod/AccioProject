import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import {
  cartItems,
  carts,
  confirmations,
  orderItems,
  orders,
  restaurants,
} from "@/db/schema";
import type { SafeUser } from "@/lib/auth";
import { getConfig } from "@/lib/env";
import {
  checkBudget,
  CONFIRMATION_TTL_MINUTES,
  GuardrailError,
  HIGH_VALUE_THRESHOLD,
  isValidUuid,
} from "@/lib/guardrails";
import { sanitizeCatalogText } from "@/lib/sanitize";
import { deriveOrderStatus, ORDER_STAGES } from "@/lib/status";
import { viewCart, type CartView } from "./cart";

function assertOrderableCart(cart: CartView) {
  if (!cart.cartId || !cart.restaurant || cart.items.length === 0 || !cart.cartHash) {
    throw new GuardrailError("EMPTY_CART", 400, "Your cart is empty.");
  }
  if (!cart.restaurant.isOpen) {
    throw new GuardrailError(
      "RESTAURANT_CLOSED",
      409,
      `${cart.restaurant.name} is currently closed and cannot accept orders.`
    );
  }
  const unsafe = cart.items.find((i) => !i.isSafe || !i.isAvailable);
  if (unsafe) {
    throw new GuardrailError(
      "UNSAFE_CART_ITEM",
      403,
      `${unsafe.name} cannot be ordered: ${unsafe.unsafeReason ?? "dish is currently unavailable."}`
    );
  }
}

export interface PreviewOrderInput {
  overrideBudget?: number;
  acknowledgedHighValue?: boolean;
}

export async function previewOrder(user: SafeUser, input: PreviewOrderInput = {}) {
  const cart = await viewCart(user);
  assertOrderableCart(cart);

  const budgetCheck = checkBudget(cart.totalAmount, user.defaultBudget, input.overrideBudget);
  if (!budgetCheck.ok) {
    throw new GuardrailError("BUDGET_EXCEEDED", 403, budgetCheck.reason, {
      totalAmount: cart.totalAmount,
      budgetLimit: budgetCheck.effectiveBudget,
    });
  }

  // Over ₹2,000 requires a second explicit acknowledgement before issuing a confirmation ID.
  if (cart.totalAmount > HIGH_VALUE_THRESHOLD && input.acknowledgedHighValue !== true) {
    return {
      readyToPlace: false,
      requiresHighValueAck: true,
      confirmationId: null,
      expiresAt: null,
      message: `Order total ₹${cart.totalAmount} exceeds ₹${HIGH_VALUE_THRESHOLD}. Ask the user for a second confirmation, then call preview_order again with acknowledgedHighValue: true.`,
      effectiveBudget: budgetCheck.effectiveBudget,
      cart,
    };
  }

  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MINUTES * 60 * 1000);
  const db = getDb();
  const [confirmation] = await db
    .insert(confirmations)
    .values({
      userId: user.id,
      cartHash: cart.cartHash!,
      totalAmount: cart.totalAmount,
      approvedBudget: budgetCheck.effectiveBudget,
      highValueAcked: cart.totalAmount > HIGH_VALUE_THRESHOLD && input.acknowledgedHighValue === true,
      expiresAt,
    })
    .returning();

  return {
    readyToPlace: true,
    requiresHighValueAck: false,
    confirmationId: confirmation.id,
    expiresAt: confirmation.expiresAt.toISOString(),
    message: `Cart preview ready. Confirmation ID expires in ${CONFIRMATION_TTL_MINUTES} minutes and can be used once.`,
    effectiveBudget: budgetCheck.effectiveBudget,
    cart,
  };
}

export interface PlaceOrderInput {
  confirmationId: string;
  overrideBudget?: number;
}

export async function placeOrder(user: SafeUser, input: PlaceOrderInput) {
  if (!input.confirmationId || !isValidUuid(input.confirmationId)) {
    throw new GuardrailError(
      "INVALID_CONFIRMATION",
      400,
      "A valid confirmationId from preview_order is required."
    );
  }

  const cart = await viewCart(user);
  assertOrderableCart(cart);

  const db = getDb();
  // Read confirmation scoped to user.id first so pre-checks do not burn valid tokens on errors.
  const [existing] = await db
    .select()
    .from(confirmations)
    .where(and(eq(confirmations.id, input.confirmationId), eq(confirmations.userId, user.id)))
    .limit(1);

  if (!existing) {
    throw new GuardrailError(
      "CONFIRMATION_NOT_FOUND",
      403,
      "Confirmation ID not found for this user. Call preview_order first."
    );
  }
  if (existing.usedAt) {
    throw new GuardrailError(
      "CONFIRMATION_USED",
      409,
      "This confirmation ID has already been used. Call preview_order for a new one."
    );
  }
  if (existing.expiresAt.getTime() <= Date.now()) {
    throw new GuardrailError(
      "CONFIRMATION_EXPIRED",
      409,
      "This confirmation ID has expired. Call preview_order again."
    );
  }
  if (existing.cartHash !== cart.cartHash) {
    throw new GuardrailError(
      "CART_CHANGED",
      409,
      "Your cart changed after preview_order. Call preview_order again."
    );
  }
  if (cart.totalAmount > HIGH_VALUE_THRESHOLD && !existing.highValueAcked) {
    throw new GuardrailError(
      "HIGH_VALUE_ACK_REQUIRED",
      403,
      `Order exceeds ₹${HIGH_VALUE_THRESHOLD} and requires a second acknowledgement before placing.`
    );
  }

  const budgetCheck = checkBudget(
    cart.totalAmount,
    existing.approvedBudget,
    input.overrideBudget
  );
  if (!budgetCheck.ok) {
    throw new GuardrailError("BUDGET_EXCEEDED", 403, budgetCheck.reason);
  }

  // Atomic single-use consume prevents concurrent replay attacks.
  const [consumed] = await db
    .update(confirmations)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(confirmations.id, input.confirmationId),
        eq(confirmations.userId, user.id),
        isNull(confirmations.usedAt),
        gt(confirmations.expiresAt, new Date()),
        eq(confirmations.cartHash, cart.cartHash!)
      )
    )
    .returning();

  if (!consumed) {
    throw new GuardrailError(
      "CONFIRMATION_USED",
      409,
      "Confirmation ID could not be consumed (already used, expired, or cart changed)."
    );
  }

  let order: typeof orders.$inferSelect;
  try {
    const [insertedOrder] = await db
      .insert(orders)
      .values({
        userId: user.id,
        restaurantId: cart.restaurant!.id,
        deliveryAddress: user.address,
        deliveryCity: user.city,
        totalAmount: cart.totalAmount,
        estimatedMins: cart.estimatedMins,
      })
      .returning();
    order = insertedOrder;

    await db.insert(orderItems).values(
      cart.items.map((item) => ({
        orderId: order.id,
        dishId: item.dishId,
        dishName: item.name,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
      }))
    );
  } catch (err) {
    // Release confirmation ID if persisting the order fails on a transient DB error.
    await db
      .update(confirmations)
      .set({ usedAt: null })
      .where(and(eq(confirmations.id, input.confirmationId), eq(confirmations.userId, user.id)))
      .catch(() => {});
    throw err;
  }

  // Clear user's cart after order snapshot is stored.
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.cartId!));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: new Date() })
    .where(eq(carts.id, cart.cartId!));

  const { ORDER_STAGE_SECONDS } = getConfig();
  const lifecycle = deriveOrderStatus(order.placedAt, order.cancelledAt, new Date(), ORDER_STAGE_SECONDS);

  return {
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: cart.restaurant!.name,
    deliveryAddress: order.deliveryAddress,
    deliveryCity: order.deliveryCity,
    totalAmount: order.totalAmount,
    estimatedMins: order.estimatedMins,
    placedAt: order.placedAt.toISOString(),
    ...lifecycle,
    items: cart.items.map((i) => ({
      dishId: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.lineTotal,
    })),
  };
}

export async function listOrders(user: SafeUser) {
  const db = getDb();
  const userOrders = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(30);

  if (userOrders.length === 0) return [];

  const restIds = [...new Set(userOrders.map((o) => o.restaurantId))];
  const orderIds = userOrders.map((o) => o.id);

  const restRows = await db
    .select({ id: restaurants.id, name: restaurants.name })
    .from(restaurants)
    .where(inArray(restaurants.id, restIds));
  const restNames = new Map(restRows.map((r) => [r.id, sanitizeCatalogText(r.name)]));

  const itemRows = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds));
  const itemsByOrder = new Map<string, typeof itemRows>();
  for (const item of itemRows) {
    const list = itemsByOrder.get(item.orderId);
    if (list) list.push(item);
    else itemsByOrder.set(item.orderId, [item]);
  }

  const { ORDER_STAGE_SECONDS } = getConfig();
  const now = new Date();

  return userOrders.map((order) => ({
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: restNames.get(order.restaurantId) ?? order.restaurantId,
    deliveryAddress: order.deliveryAddress,
    deliveryCity: order.deliveryCity,
    totalAmount: order.totalAmount,
    estimatedMins: order.estimatedMins,
    placedAt: order.placedAt.toISOString(),
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    ...deriveOrderStatus(order.placedAt, order.cancelledAt, now, ORDER_STAGE_SECONDS),
    items: (itemsByOrder.get(order.id) ?? []).map((i) => ({
      dishId: i.dishId,
      name: sanitizeCatalogText(i.dishName),
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.unitPrice * i.quantity,
    })),
  }));
}

export async function trackOrder(user: SafeUser, orderId: string) {
  if (!isValidUuid(orderId)) {
    throw new GuardrailError("INVALID_ORDER_ID", 400, "Order ID must be a valid UUID.");
  }

  const db = getDb();
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new GuardrailError("ORDER_NOT_FOUND", 404, "Order not found for this user.");
  }

  const [rest] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  const { ORDER_STAGE_SECONDS } = getConfig();
  const lifecycle = deriveOrderStatus(order.placedAt, order.cancelledAt, new Date(), ORDER_STAGE_SECONDS);

  return {
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: rest ? sanitizeCatalogText(rest.name) : order.restaurantId,
    deliveryAddress: order.deliveryAddress,
    deliveryCity: order.deliveryCity,
    totalAmount: order.totalAmount,
    estimatedMins: order.estimatedMins,
    placedAt: order.placedAt.toISOString(),
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    stages: [...ORDER_STAGES],
    ...lifecycle,
    items: items.map((i) => ({
      dishId: i.dishId,
      name: sanitizeCatalogText(i.dishName),
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.unitPrice * i.quantity,
    })),
  };
}

export async function cancelOrder(user: SafeUser, orderId: string) {
  if (!isValidUuid(orderId)) {
    throw new GuardrailError("INVALID_ORDER_ID", 400, "Order ID must be a valid UUID.");
  }

  const db = getDb();
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new GuardrailError("ORDER_NOT_FOUND", 404, "Order not found for this user.");
  }

  const { ORDER_STAGE_SECONDS } = getConfig();
  const current = deriveOrderStatus(order.placedAt, order.cancelledAt, new Date(), ORDER_STAGE_SECONDS);

  if (current.status === "CANCELLED") {
    throw new GuardrailError("ALREADY_CANCELLED", 409, "Order is already cancelled.");
  }
  if (!current.canCancel) {
    throw new GuardrailError(
      "CANNOT_CANCEL",
      409,
      `Order is already ${current.status} and can no longer be cancelled.`
    );
  }

  // Enforce stage cutoff atomically so a concurrent tick into OUT_FOR_DELIVERY cannot be cancelled.
  const cancellableSince = new Date(Date.now() - 3 * Math.max(1, ORDER_STAGE_SECONDS) * 1000);
  const [updated] = await db
    .update(orders)
    .set({ cancelledAt: new Date() })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.userId, user.id),
        isNull(orders.cancelledAt),
        gt(orders.placedAt, cancellableSince)
      )
    )
    .returning();

  if (!updated) {
    throw new GuardrailError(
      "CANNOT_CANCEL",
      409,
      "Order can no longer be cancelled (already cancelled or out for delivery)."
    );
  }

  return trackOrder(user, updated.id);
}
