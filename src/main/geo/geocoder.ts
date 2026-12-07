import { createHash } from 'node:crypto';
import type { GeocodePrecision, GeocodeResult } from '../../shared/types';
import type { MailMapDB } from '../db/database';

const BAN_SEARCH_ENDPOINT = 'https://api-adresse.data.gouv.fr/search/';

interface BanFeatureProperties {
  label?: string | null;
  type?: string | null;
  city?: string | null;
  postcode?: string | null;
}

interface BanFeature {
  geometry?: {
    type?: string;
    coordinates?: [number, number];
  } | null;
  properties?: BanFeatureProperties | null;
}

interface BanSearchResponse {
  features?: BanFeature[];
}

export function computeGeocodeQueryHash(rawQuery: string): string {
  const normalized = rawQuery.trim().toLowerCase();
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function mapBanTypeToPrecision(banType: string | null | undefined): GeocodePrecision {
  if (banType === 'housenumber' || banType === 'street') {
    return 'exact_street';
  }
  if (banType === 'municipality' || banType === 'locality') {
    return 'city_center';
  }
  return 'unknown';
}

/**
 * Géocode une adresse postale via la Base Adresse Nationale (BAN) avec cache SQLite permanent.
 */
export async function geocodeAddress(
  db: MailMapDB,
  rawQuery: string,
  fetchImpl: typeof fetch = fetch
): Promise<GeocodeResult> {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return {
      latitude: null,
      longitude: null,
      normalized_address: null,
      city: null,
      postal_code: null,
      precision: 'unknown',
      fromCache: false,
    };
  }

  const queryHash = computeGeocodeQueryHash(rawQuery);
  const cached = db.getCachedGeocode(queryHash);

  if (
    cached &&
    cached.latitude !== null &&
    cached.longitude !== null &&
    Number.isFinite(cached.latitude) &&
    Number.isFinite(cached.longitude)
  ) {
    return {
      latitude: cached.latitude,
      longitude: cached.longitude,
      normalized_address: cached.normalized_address,
      city: cached.city,
      postal_code: cached.postal_code,
      precision: cached.precision,
      fromCache: true,
    };
  }

  const url = `${BAN_SEARCH_ENDPOINT}?q=${encodeURIComponent(trimmed)}&limit=1`;
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Erreur API Base Adresse Nationale (${response.status})`);
  }

  const payload = (await response.json()) as BanSearchResponse;
  const feature = Array.isArray(payload.features) ? payload.features[0] : undefined;
  const coords = feature?.geometry?.coordinates;

  if (
    !feature ||
    !Array.isArray(coords) ||
    coords.length < 2 ||
    !Number.isFinite(coords[0]) ||
    !Number.isFinite(coords[1])
  ) {
    return {
      latitude: null,
      longitude: null,
      normalized_address: null,
      city: null,
      postal_code: null,
      precision: 'unknown',
      fromCache: false,
    };
  }

  const [longitude, latitude] = coords;
  const props = feature.properties ?? {};
  const precision = mapBanTypeToPrecision(props.type);
  const normalizedAddress = props.label?.trim() || null;
  const city = props.city?.trim() || null;
  const postalCode = props.postcode?.trim() || null;

  db.saveCachedGeocode({
    query_hash: queryHash,
    raw_query: trimmed,
    latitude,
    longitude,
    normalized_address: normalizedAddress,
    city,
    postal_code: postalCode,
    precision,
  });

  return {
    latitude,
    longitude,
    normalized_address: normalizedAddress,
    city,
    postal_code: postalCode,
    precision,
    fromCache: false,
  };
}
