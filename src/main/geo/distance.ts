const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Calcule la distance orthodromique (Haversine) en kilomètres, arrondie à 0,1 km.
 */
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lon1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lon2)
  ) {
    return 0;
  }

  if (lat1 === lat2 && lon1 === lon2) {
    return 0;
  }

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  const rawKm = EARTH_RADIUS_KM * c;

  return Math.round(rawKm * 10) / 10;
}

/**
 * Formate une distance en français lisible avec estimation du temps de trajet urbain.
 * Exemples :
 * - < 1 km  : "0,4 km · 5 min à pied"
 * - < 5 km  : "1,4 km · ~6 min vélo / 12 min métro"
 * - >= 5 km : "8,2 km · ~25 min"
 */
export function formatDistanceEstimate(distanceKm: number): string {
  const safeKm = Number.isFinite(distanceKm)
    ? Math.max(0, Math.round(distanceKm * 10) / 10)
    : 0;
  const kmFormatted = safeKm.toFixed(1).replace('.', ',');

  if (safeKm < 1) {
    const walkMinutes = Math.max(1, Math.round((safeKm / 4.8) * 60));
    return `${kmFormatted} km · ${walkMinutes} min à pied`;
  }

  if (safeKm < 5) {
    const bikeMinutes = Math.max(3, Math.round((safeKm / 14) * 60));
    const metroMinutes = Math.max(6, Math.round(safeKm * 5 + 5));
    return `${kmFormatted} km · ~${bikeMinutes} min vélo / ${metroMinutes} min métro`;
  }

  const transitMinutes = Math.max(15, Math.round(safeKm * 3));
  return `${kmFormatted} km · ~${transitMinutes} min`;
}
