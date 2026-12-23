import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { dishes, restaurants, type SpiceLevel } from "@/db/schema";
import type { SafeUser } from "@/lib/auth";
import { resolveCity } from "@/lib/cities";
import { distanceKm, estimateEtaMins } from "@/lib/eta";
import { checkDishSafety, GuardrailError } from "@/lib/guardrails";
import { sanitizeCatalogText } from "@/lib/sanitize";

export interface SearchRestaurantsInput {
  city?: string;
  query?: string;
  cuisine?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  spiceLevels?: SpiceLevel[];
  maxPrice?: number;
  minRating?: number;
  maxEtaMins?: number;
  openOnly?: boolean;
  limit?: number;
}

export interface SafeDishSummary {
  id: string;
  name: string;
  price: number;
  diet: string | null;
  spiceLevel: SpiceLevel;
  etaMins: number;
}

export interface SafeRestaurantResult {
  id: string;
  name: string;
  city: string;
  area: string;
  cuisines: string[];
  rating: number;
  isOpen: boolean;
  openHours: string;
  avgCostForTwo: number;
  priceBand: number;
  distanceKm: number;
  etaMins: number;
  safeDishCount: number;
  sampleSafeDishes: SafeDishSummary[];
}

export interface SafeMenuDish {
  id: string;
  restaurantId: string;
  name: string;
  category: string;
  diet: string | null;
  isVeg: boolean | null;
  isJainFriendly: boolean | null;
  spiceLevel: SpiceLevel;
  spiceScore: number;
  allergens: string[] | null;
  allergensKnown: boolean;
  price: number;
  prepTimeMins: number;
  etaMins: number;
  isAvailable: boolean;
  rating: number;
  isSafe: boolean;
  unsafeCode: string | null;
  unsafeReason: string | null;
}

export interface GetMenuInput {
  restaurantId: string;
  query?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  spiceLevels?: SpiceLevel[];
  maxPrice?: number;
  safeOnly?: boolean;
}

export async function searchRestaurants(
  user: SafeUser,
  input: SearchRestaurantsInput = {}
): Promise<{ city: string; count: number; restaurants: SafeRestaurantResult[] }> {
  const targetCityName = input.city ?? user.city;
  const cityInfo = resolveCity(targetCityName);
  if (!cityInfo) {
    throw new GuardrailError("UNSUPPORTED_CITY", 400, `Unsupported city "${targetCityName}".`);
  }

  // Use the user's coordinates when searching their home city; otherwise city center.
  const originLat = cityInfo.name === user.city ? user.lat : cityInfo.lat;
  const originLng = cityInfo.name === user.city ? user.lng : cityInfo.lng;

  const db = getDb();
  const cityRestaurants = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.city, cityInfo.name));

  if (cityRestaurants.length === 0) {
    return { city: cityInfo.name, count: 0, restaurants: [] };
  }

  const allDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, cityRestaurants.map((r) => r.id)));

  const dishesByRest = new Map<string, typeof allDishes>();
  for (const d of allDishes) {
    const bucket = dishesByRest.get(d.restaurantId);
    if (bucket) bucket.push(d);
    else dishesByRest.set(d.restaurantId, [d]);
  }

  const q = input.query?.trim().toLowerCase() ?? "";
  const cuisineFilter = input.cuisine?.trim().toLowerCase() ?? "";
  const spiceSet = input.spiceLevels?.length ? new Set(input.spiceLevels) : null;
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 30);

  const results: SafeRestaurantResult[] = [];

  for (const rest of cityRestaurants) {
    if (input.openOnly && !rest.isOpen) continue;
    if (input.minRating !== undefined && rest.rating < input.minRating) continue;

    const cleanName = sanitizeCatalogText(rest.name);
    const cleanCuisines = rest.cuisines.map((c) => sanitizeCatalogText(c, 40));

    if (
      cuisineFilter &&
      !cleanCuisines.some((c) => c.toLowerCase().includes(cuisineFilter))
    ) {
      continue;
    }

    const dist = distanceKm(originLat, originLng, rest.lat, rest.lng);
    const baseEta = estimateEtaMins(rest.basePrepMins, 0, dist);
    const restDishes = dishesByRest.get(rest.id) ?? [];

    const nameOrCuisineMatches =
      !q ||
      cleanName.toLowerCase().includes(q) ||
      cleanCuisines.some((c) => c.toLowerCase().includes(q)) ||
      rest.area.toLowerCase().includes(q);

    const matchingSafe: SafeDishSummary[] = [];
    for (const dish of restDishes) {
      if (!dish.isAvailable) continue;
      const safety = checkDishSafety(user, dish);
      if (!safety.safe) continue;
      if (input.vegOnly && dish.isVeg !== true) continue;
      if (input.jainOnly && dish.isJainFriendly !== true) continue;
      if (spiceSet && !spiceSet.has(dish.spiceLevel)) continue;
      if (input.maxPrice !== undefined && dish.price > input.maxPrice) continue;

      const dishEta = estimateEtaMins(rest.basePrepMins, dish.prepTimeMins, dist);
      if (input.maxEtaMins !== undefined && dishEta > input.maxEtaMins) continue;

      const cleanDishName = sanitizeCatalogText(dish.name);
      if (q && !nameOrCuisineMatches && !cleanDishName.toLowerCase().includes(q)) {
        continue;
      }

      matchingSafe.push({
        id: dish.id,
        name: cleanDishName,
        price: dish.price,
        diet: dish.diet,
        spiceLevel: dish.spiceLevel,
        etaMins: dishEta,
      });
    }

    const hasDishFilters =
      Boolean(input.vegOnly) ||
      Boolean(input.jainOnly) ||
      Boolean(spiceSet) ||
      input.maxPrice !== undefined ||
      input.maxEtaMins !== undefined;

    if (hasDishFilters && matchingSafe.length === 0) continue;
    if (q && !nameOrCuisineMatches && matchingSafe.length === 0) continue;
    if (input.maxEtaMins !== undefined && baseEta > input.maxEtaMins && matchingSafe.length === 0) {
      continue;
    }

    matchingSafe.sort((a, b) => a.etaMins - b.etaMins || a.price - b.price);

    results.push({
      id: rest.id,
      name: cleanName,
      city: rest.city,
      area: sanitizeCatalogText(rest.area, 50),
      cuisines: cleanCuisines,
      rating: rest.rating,
      isOpen: rest.isOpen,
      openHours: sanitizeCatalogText(rest.openHours, 60),
      avgCostForTwo: rest.avgCostForTwo,
      priceBand: rest.priceBand,
      distanceKm: dist,
      etaMins: matchingSafe[0]?.etaMins ?? baseEta,
      safeDishCount: matchingSafe.length,
      sampleSafeDishes: matchingSafe.slice(0, 3),
    });
  }

  results.sort(
    (a, b) =>
      Number(b.isOpen) - Number(a.isOpen) ||
      b.rating - a.rating ||
      a.etaMins - b.etaMins
  );

  const sliced = results.slice(0, limit);
  return { city: cityInfo.name, count: sliced.length, restaurants: sliced };
}

export async function getMenu(user: SafeUser, input: GetMenuInput) {
  const db = getDb();
  const [rest] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurantId))
    .limit(1);

  if (!rest) {
    throw new GuardrailError("RESTAURANT_NOT_FOUND", 404, `Restaurant "${input.restaurantId}" not found.`);
  }

  const originLat = rest.city === user.city ? user.lat : resolveCity(rest.city)?.lat ?? rest.lat;
  const originLng = rest.city === user.city ? user.lng : resolveCity(rest.city)?.lng ?? rest.lng;
  const dist = distanceKm(originLat, originLng, rest.lat, rest.lng);

  const restDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, rest.id));

  const q = input.query?.trim().toLowerCase() ?? "";
  const spiceSet = input.spiceLevels?.length ? new Set(input.spiceLevels) : null;

  const menuItems: SafeMenuDish[] = [];
  for (const dish of restDishes) {
    const cleanName = sanitizeCatalogText(dish.name);
    const cleanCategory = sanitizeCatalogText(dish.category, 40);
    if (
      q &&
      !cleanName.toLowerCase().includes(q) &&
      !cleanCategory.toLowerCase().includes(q)
    ) {
      continue;
    }
    if (input.vegOnly && dish.isVeg !== true) continue;
    if (input.jainOnly && dish.isJainFriendly !== true) continue;
    if (spiceSet && !spiceSet.has(dish.spiceLevel)) continue;
    if (input.maxPrice !== undefined && dish.price > input.maxPrice) continue;

    const safety = checkDishSafety(user, dish);
    if (input.safeOnly && (!safety.safe || !dish.isAvailable)) continue;

    menuItems.push({
      id: dish.id,
      restaurantId: dish.restaurantId,
      name: cleanName,
      category: cleanCategory,
      diet: dish.diet,
      isVeg: dish.isVeg,
      isJainFriendly: dish.isJainFriendly,
      spiceLevel: dish.spiceLevel,
      spiceScore: dish.spiceScore,
      allergens: dish.allergens,
      allergensKnown: Array.isArray(dish.allergens),
      price: dish.price,
      prepTimeMins: dish.prepTimeMins,
      etaMins: estimateEtaMins(rest.basePrepMins, dish.prepTimeMins, dist),
      isAvailable: dish.isAvailable,
      rating: dish.rating,
      isSafe: safety.safe,
      unsafeCode: safety.safe ? null : safety.code,
      unsafeReason: safety.safe ? null : safety.reason,
    });
  }

  menuItems.sort(
    (a, b) =>
      Number(b.isSafe && b.isAvailable) - Number(a.isSafe && a.isAvailable) ||
      a.price - b.price
  );

  // Never include restaurant or dish `description` fields (untrusted text).
  return {
    restaurant: {
      id: rest.id,
      name: sanitizeCatalogText(rest.name),
      city: rest.city,
      area: sanitizeCatalogText(rest.area, 50),
      cuisines: rest.cuisines.map((c) => sanitizeCatalogText(c, 40)),
      rating: rest.rating,
      isOpen: rest.isOpen,
      openHours: sanitizeCatalogText(rest.openHours, 60),
      distanceKm: dist,
      etaMins: estimateEtaMins(rest.basePrepMins, 0, dist),
    },
    dishCount: menuItems.length,
    dishes: menuItems,
  };
}
