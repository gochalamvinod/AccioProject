export const CITIES = [
  {
    name: "Bengaluru",
    aliases: ["bengaluru", "bangalore", "blr"],
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: "100 Feet Road, Indiranagar, Bengaluru",
  },
  {
    name: "Mumbai",
    aliases: ["mumbai", "bombay", "bom"],
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: "Linking Road, Bandra West, Mumbai",
  },
  {
    name: "Delhi",
    aliases: ["delhi", "new delhi", "ncr", "del"],
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: "Connaught Place, Block B, New Delhi",
  },
  {
    name: "Hyderabad",
    aliases: ["hyderabad", "hyd"],
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: "Road No. 36, Jubilee Hills, Hyderabad",
  },
  {
    name: "Pune",
    aliases: ["pune", "pnq"],
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: "FC Road, Shivajinagar, Pune",
  },
  {
    name: "Chennai",
    aliases: ["chennai", "madras", "maa"],
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: "Khader Nawaz Khan Road, Nungambakkam, Chennai",
  },
] as const;

export type CityInfo = (typeof CITIES)[number];

export function resolveCity(input: string): CityInfo | null {
  const normalized = input.trim().toLowerCase();
  if (!normalized) return null;
  for (const city of CITIES) {
    if (
      city.name.toLowerCase() === normalized ||
      city.aliases.some((alias) => alias === normalized)
    ) {
      return city;
    }
  }
  return null;
}

export const SUPPORTED_CITY_NAMES = CITIES.map((c) => c.name);
