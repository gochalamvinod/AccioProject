import { z } from "zod";
import { MAX_ITEM_QUANTITY } from "./services/cart";

export const spiceLevelSchema = z.enum(["none", "mild", "medium", "hot", "extra_hot"]);

export const searchRestaurantsSchema = z.object({
  city: z.string().trim().min(1).optional(),
  query: z.string().trim().max(80).optional(),
  cuisine: z.string().trim().max(40).optional(),
  vegOnly: z.boolean().optional(),
  jainOnly: z.boolean().optional(),
  spiceLevels: z.array(spiceLevelSchema).optional(),
  maxPrice: z.number().finite().positive().max(100000).optional(),
  minRating: z.number().finite().min(0).max(5).optional(),
  maxEtaMins: z.number().finite().positive().max(180).optional(),
  openOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(30).optional(),
});

export const getMenuSchema = z.object({
  restaurantId: z.string().trim().min(1).max(40),
  query: z.string().trim().max(80).optional(),
  vegOnly: z.boolean().optional(),
  jainOnly: z.boolean().optional(),
  spiceLevels: z.array(spiceLevelSchema).optional(),
  maxPrice: z.number().finite().positive().max(100000).optional(),
  safeOnly: z.boolean().optional(),
});

export const addToCartSchema = z.object({
  restaurantId: z.string().trim().min(1).max(40),
  dishId: z.string().trim().min(1).max(40),
  quantity: z.number().int().min(0).max(MAX_ITEM_QUANTITY),
  mode: z.enum(["add", "set"]).optional(),
  clearIfDifferentRestaurant: z.boolean().optional(),
});

export const previewOrderSchema = z.object({
  overrideBudget: z.number().finite().positive().max(100000).optional(),
  acknowledgedHighValue: z.boolean().optional(),
});

export const placeOrderSchema = z.object({
  confirmationId: z.string().trim().min(1),
  overrideBudget: z.number().finite().positive().max(100000).optional(),
});
