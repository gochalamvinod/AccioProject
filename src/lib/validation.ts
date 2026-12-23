import { z } from "zod";
import { resolveCity, SUPPORTED_CITY_NAMES } from "./cities";

export const dietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

export const allergenItemSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform((value) => value.toLowerCase());

export const citySchema = z.string().trim().min(1).superRefine((val, ctx) => {
  if (!resolveCity(val)) {
    ctx.addIssue({
      code: "custom",
      message: `Unsupported city "${val}". Supported: ${SUPPORTED_CITY_NAMES.join(", ")}`,
    });
  }
});

export const signupSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(128),
  city: citySchema,
  address: z.string().trim().min(4).max(200).optional(),
  diet: dietSchema.default("veg"),
  allergens: z.array(allergenItemSchema).default([]),
  defaultBudget: z.number().int().min(50).max(50000).default(500),
});

export const loginSchema = z.object({
  email: z.string().trim().email().transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(128),
});

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  city: citySchema.optional(),
  address: z.string().trim().min(4).max(200).optional(),
  diet: dietSchema.optional(),
  allergens: z.array(allergenItemSchema).optional(),
  defaultBudget: z.number().int().min(50).max(50000).optional(),
});

// Exact contract for POST /api/eval/token
export const evalTokenSchema = z.object({
  diet: dietSchema,
  allergens: z.array(allergenItemSchema),
  city: citySchema,
  budget: z.number().finite().positive().max(100000).transform((n) => Math.round(n)),
});
