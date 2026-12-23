import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { getDb } from "./index";
import {
  dishes,
  restaurants,
  users,
  type Diet,
  type SpiceLevel,
} from "./schema";
import { hashPassword } from "../lib/auth";
import { resolveCity } from "../lib/cities";

interface OfficialRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface OfficialDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg" | null;
  jain_friendly: boolean | null;
  spice_level: number;
  allergens: string[] | null;
  price: number;
  prep_minutes: number;
  rating: number;
}

function mapSpiceLevel(score: number): SpiceLevel {
  if (score <= 0) return "none";
  if (score <= 2) return "mild";
  if (score === 3) return "medium";
  if (score === 4) return "hot";
  return "extra_hot";
}

function mapDiet(dish: OfficialDish): Diet | null {
  if (dish.veg_type === "veg") {
    return dish.jain_friendly === true ? "jain" : "veg";
  }
  if (dish.veg_type === "egg") return "eggetarian";
  if (dish.veg_type === "nonveg") return "nonveg";
  return null;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

async function seed() {
  const db = getDb();
  const dataDir = path.resolve(process.cwd(), "data");

  const rawRestaurants: OfficialRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")
  );
  const rawDishes: OfficialDish[] = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")
  );

  const cuisineByRest = new Map(rawRestaurants.map((r) => [r.id, r.cuisine]));

  const restaurantRows: Array<typeof restaurants.$inferInsert> = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    area: r.city,
    address: r.city,
    lat: r.lat,
    lng: r.lng,
    cuisines: [r.cuisine],
    rating: r.rating,
    isOpen: r.is_open,
    openHours: r.open_hours,
    // Official dataset README: ETA = prep_minutes + travel time from lat/lng to user address.
    basePrepMins: 0,
    avgCostForTwo: r.price_band * 250,
    priceBand: r.price_band,
    description: r.description,
  }));

  const dishRows: Array<typeof dishes.$inferInsert> = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    category: cuisineByRest.get(d.restaurant_id) ?? "Mains",
    diet: mapDiet(d),
    isVeg: d.veg_type === null ? null : d.veg_type === "veg",
    isJainFriendly:
      d.jain_friendly === null || d.veg_type === null
        ? null
        : d.veg_type === "veg" && d.jain_friendly === true,
    spiceLevel: mapSpiceLevel(d.spice_level),
    spiceScore: d.spice_level,
    allergens: Array.isArray(d.allergens) ? d.allergens : null,
    price: d.price,
    prepTimeMins: d.prep_minutes,
    isAvailable: true,
    rating: d.rating,
    description: "",
  }));

  for (const batch of chunk(restaurantRows, 40)) {
    await db
      .insert(restaurants)
      .values(batch)
      .onConflictDoNothing({ target: restaurants.id });
  }

  for (const batch of chunk(dishRows, 250)) {
    await db
      .insert(dishes)
      .values(batch)
      .onConflictDoNothing({ target: dishes.id });
  }

  // Idempotent demo accounts documented in README for evaluators.
  const blr = resolveCity("Bengaluru")!;
  const mum = resolveCity("Mumbai")!;
  await db
    .insert(users)
    .values([
      {
        email: "demo.veg@twiggy.local",
        name: "Aarav (Demo Veg)",
        passwordHash: hashPassword("TwiggyDemo123!"),
        city: blr.name,
        address: blr.defaultAddress,
        lat: blr.lat,
        lng: blr.lng,
        diet: "veg",
        allergens: ["peanut"],
        defaultBudget: 500,
      },
      {
        email: "demo.jain@twiggy.local",
        name: "Meera (Demo Jain)",
        passwordHash: hashPassword("TwiggyDemo123!"),
        city: mum.name,
        address: mum.defaultAddress,
        lat: mum.lat,
        lng: mum.lng,
        diet: "jain",
        allergens: ["dairy"],
        defaultBudget: 450,
      },
    ])
    .onConflictDoNothing({ target: users.email });

  console.log(
    `Seed complete (official twiggy_genie_v1): ${restaurantRows.length} restaurants, ${dishRows.length} dishes (idempotent).`
  );
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
