import type { SafeUser } from "./auth";
import { searchRestaurants } from "./services/restaurants";

export interface WeatherContext {
  tempC: number | null;
  condition: "rainy" | "hot" | "cool" | "pleasant" | "unknown";
  source: "open-meteo" | "fallback";
}

export interface SuggestionResponse {
  timeOfDay: "morning" | "lunch" | "evening" | "dinner" | "late_night";
  istHour: number;
  weather: WeatherContext;
  headline: string;
  promptHint: string;
  picks: Array<{
    restaurantId: string;
    restaurantName: string;
    dishId: string;
    dishName: string;
    price: number;
    etaMins: number;
    spiceLevel: string;
  }>;
}

export function getIstPeriod(date: Date = new Date()): {
  hour: number;
  period: SuggestionResponse["timeOfDay"];
} {
  const istHourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    hour12: false,
  }).format(date);
  const hour = Number(istHourStr) % 24;

  if (hour >= 5 && hour < 11) return { hour, period: "morning" };
  if (hour >= 11 && hour < 16) return { hour, period: "lunch" };
  if (hour >= 16 && hour < 19) return { hour, period: "evening" };
  if (hour >= 19 && hour < 23) return { hour, period: "dinner" };
  return { hour, period: "late_night" };
}

async function fetchWeather(lat: number, lng: number): Promise<WeatherContext> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`;
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return { tempC: null, condition: "unknown", source: "fallback" };
    const data = (await res.json()) as {
      current?: { temperature_2m?: number; precipitation?: number };
    };
    const temp = data.current?.temperature_2m ?? null;
    const rain = data.current?.precipitation ?? 0;

    if (rain > 0.2) return { tempC: temp, condition: "rainy", source: "open-meteo" };
    if (temp !== null && temp >= 31) return { tempC: temp, condition: "hot", source: "open-meteo" };
    if (temp !== null && temp <= 21) return { tempC: temp, condition: "cool", source: "open-meteo" };
    return { tempC: temp, condition: "pleasant", source: "open-meteo" };
  } catch {
    return { tempC: null, condition: "unknown", source: "fallback" };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getContextualSuggestions(user: SafeUser): Promise<SuggestionResponse> {
  const { hour, period } = getIstPeriod();
  const weather = await fetchWeather(user.lat, user.lng);

  let headline = "Quick safe picks for right now";
  let promptHint = `Something tasty under ₹${Math.min(user.defaultBudget, 350)} in 30 minutes`;
  let query: string | undefined;
  let spiceLevels: Array<"none" | "mild" | "medium" | "hot" | "extra_hot"> | undefined;

  if (weather.condition === "rainy") {
    headline = `Rainy in ${user.city} (${weather.tempC ?? "—"}°C) — warm & spicy comfort`;
    promptHint = "Something hot and spicy under ₹300 for the rain";
    spiceLevels = ["hot", "extra_hot"];
  } else if (weather.condition === "hot") {
    headline = `Warm in ${user.city} (${weather.tempC}°C) — light, cooling picks`;
    promptHint = "Something light and mild with a cool drink under ₹300";
    spiceLevels = ["none", "mild"];
  } else if (period === "morning") {
    headline = "Good morning — fast breakfast picks";
    promptHint = "Quick dosa or idli breakfast under ₹250";
    query = "dosa";
  } else if (period === "lunch") {
    headline = "Lunch rush — fast 30-min bowls";
    promptHint = "Spicy lunch bowl under ₹300 arriving in 30 minutes";
    spiceLevels = ["medium", "hot"];
  } else if (period === "evening") {
    headline = "Evening snack time — starters & sips";
    promptHint = "Quick evening snack and filter coffee under ₹250";
    spiceLevels = ["mild", "medium", "hot"];
  } else if (period === "dinner") {
    headline = "Dinner picks curated for your diet";
    promptHint = `Comforting dinner under ₹${Math.min(user.defaultBudget, 400)}`;
  } else {
    headline = "Late-night cravings — still-open kitchens";
    promptHint = "Something quick and spicy from an open kitchen";
    spiceLevels = ["medium", "hot"];
  }

  const found = await searchRestaurants(user, {
    city: user.city,
    query,
    spiceLevels,
    maxPrice: Math.min(user.defaultBudget, 400),
    maxEtaMins: 35,
    openOnly: true,
    limit: 6,
  });

  // Broaden gracefully if weather/time query was too narrow for user's allergies.
  const sourceRestaurants =
    found.restaurants.length > 0
      ? found.restaurants
      : (
          await searchRestaurants(user, {
            city: user.city,
            openOnly: true,
            limit: 4,
          })
        ).restaurants;

  const picks: SuggestionResponse["picks"] = [];
  for (const r of sourceRestaurants) {
    const sample = r.sampleSafeDishes[0];
    if (!sample) continue;
    picks.push({
      restaurantId: r.id,
      restaurantName: r.name,
      dishId: sample.id,
      dishName: sample.name,
      price: sample.price,
      etaMins: sample.etaMins,
      spiceLevel: sample.spiceLevel,
    });
    if (picks.length >= 3) break;
  }

  return {
    timeOfDay: period,
    istHour: hour,
    weather,
    headline,
    promptHint,
    picks,
  };
}
