const EARTH_RADIUS_KM = 6371;
const MIN_PER_KM = 3; // ~20 km/h urban traffic
const PICKUP_BUFFER_MINS = 5;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 10) / 10;
}

export function estimateTravelMins(distKm: number): number {
  return Math.max(6, Math.ceil(distKm * MIN_PER_KM + PICKUP_BUFFER_MINS));
}

export function estimateEtaMins(
  basePrepMins: number,
  dishPrepMins: number,
  distKm: number
): number {
  return Math.max(basePrepMins, dishPrepMins) + estimateTravelMins(distKm);
}
