import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailMapDB } from '../src/main/db/database';
import { calculateDistanceKm, formatDistanceEstimate } from '../src/main/geo/distance';
import {
  mapNafToNicheAndProfile,
  searchCompanies,
  toTitleCase,
} from '../src/main/geo/sirene';
import { computeGeocodeQueryHash, geocodeAddress } from '../src/main/geo/geocoder';

describe('Geo — Distance Haversine & Formatage trajet', () => {
  const IVRY_HOME = { lat: 48.8139, lon: 2.3849 };
  const PARIS_13_CHOISY = { lat: 48.8248, lon: 2.3612 };
  const VITRY_CENTRE = { lat: 48.7924, lon: 2.3921 };

  it('calcule la distance Haversine arrondie à 0.1 km (Ivry -> Paris 13 et Ivry -> Vitry)', () => {
    const distParis13 = calculateDistanceKm(
      IVRY_HOME.lat,
      IVRY_HOME.lon,
      PARIS_13_CHOISY.lat,
      PARIS_13_CHOISY.lon
    );
    expect(distParis13).toBeGreaterThanOrEqual(2.0);
    expect(distParis13).toBeLessThanOrEqual(2.2);
    expect(Number(distParis13.toFixed(1))).toBe(distParis13);

    const distVitry = calculateDistanceKm(
      IVRY_HOME.lat,
      IVRY_HOME.lon,
      VITRY_CENTRE.lat,
      VITRY_CENTRE.lon
    );
    expect(distVitry).toBeGreaterThanOrEqual(2.3);
    expect(distVitry).toBeLessThanOrEqual(2.6);

    expect(calculateDistanceKm(IVRY_HOME.lat, IVRY_HOME.lon, IVRY_HOME.lat, IVRY_HOME.lon)).toBe(
      0
    );
  });

  it('formate proprement les estimations piéton (<1 km), vélo/métro (<5 km) et trajet long (>=5 km)', () => {
    expect(formatDistanceEstimate(0.4)).toBe('0,4 km · 5 min à pied');
    expect(formatDistanceEstimate(1.4)).toBe('1,4 km · ~6 min vélo / 12 min métro');
    expect(formatDistanceEstimate(8.2)).toBe('8,2 km · ~25 min');
  });
});

describe('Geo — Client SIRENE Recherche Entreprises & Mapping NAF', () => {
  it('convertit les noms et communes en Title Case lisible', () => {
    expect(toTitleCase('JEAN-PIERRE LEFÈVRE')).toBe('Jean-Pierre Lefèvre');
    expect(toTitleCase('IVRY-SUR-SEINE')).toBe('Ivry-sur-Seine');
    expect(toTitleCase('CHARENTON-LE-PONT')).toBe('Charenton-le-Pont');
  });

  it('mappe les codes NAF vers artisan_terrain vs bureau_pme', () => {
    // Artisans / Terrain / Commerces
    expect(mapNafToNicheAndProfile('41.20A').suggested_profile).toBe('artisan_terrain');
    expect(mapNafToNicheAndProfile('42.11Z').suggested_profile).toBe('artisan_terrain');
    expect(mapNafToNicheAndProfile('43.22A')).toEqual({
      niche_label: 'Artisan BTP & Travaux',
      suggested_profile: 'artisan_terrain',
    });
    expect(mapNafToNicheAndProfile('45.20A')).toEqual({
      niche_label: 'Garage & Entretien Auto',
      suggested_profile: 'artisan_terrain',
    });
    expect(mapNafToNicheAndProfile('56.10A').suggested_profile).toBe('artisan_terrain');
    expect(mapNafToNicheAndProfile('47.24Z').suggested_profile).toBe('artisan_terrain');
    expect(mapNafToNicheAndProfile('10.71C').suggested_profile).toBe('artisan_terrain');
    expect(mapNafToNicheAndProfile('96.02A').suggested_profile).toBe('artisan_terrain');

    // Bureau / PME / Conseil / Agences
    expect(mapNafToNicheAndProfile('68.31Z')).toEqual({
      niche_label: 'Agence Immobilière',
      suggested_profile: 'bureau_pme',
    });
    expect(mapNafToNicheAndProfile('69.20Z').suggested_profile).toBe('bureau_pme');
    expect(mapNafToNicheAndProfile('70.22Z').suggested_profile).toBe('bureau_pme');
    expect(mapNafToNicheAndProfile('71.11Z')).toEqual({
      niche_label: 'Architecture & Ingénierie',
      suggested_profile: 'bureau_pme',
    });
    expect(mapNafToNicheAndProfile('73.11Z').suggested_profile).toBe('bureau_pme');
    expect(mapNafToNicheAndProfile('74.10Z').suggested_profile).toBe('bureau_pme');
    expect(mapNafToNicheAndProfile('62.01Z').suggested_profile).toBe('bureau_pme');
  });

  it('extrait SIRET, dirigeant personne physique en Title Case, coordonnées et profil depuis SIRENE (100% mocké)', async () => {
    const mockSirenePayload = {
      results: [
        {
          siren: '812345678',
          nom_complet: 'Menuiserie Val-de-Marne SARL',
          activite_principale: '43.32A',
          tranche_effectif_salarie: '02',
          siege: {
            siret: '81234567800015',
            adresse: '42 AVENUE MAURICE THOREZ 94200 IVRY-SUR-SEINE',
            geo_adresse: '42 Avenue Maurice Thorez 94200 Ivry-sur-Seine',
            code_postal: '94200',
            libelle_commune: 'IVRY-SUR-SEINE',
            latitude: '48.8121',
            longitude: '2.3885',
          },
          dirigeants: [
            {
              denomination: 'HOLDING VDM',
              type_dirigeant: 'personne morale',
              qualite: 'Associé',
            },
            {
              prenoms: 'MARC ANTOINE',
              nom: 'LEFÈVRE',
              qualite: 'Gérant',
              type_dirigeant: 'personne physique',
            },
          ],
        },
        {
          siren: '901234567',
          nom_raison_sociale: 'STUDIO ARCHI TOLBIAC',
          activite_principale: '71.11Z',
          siege: {
            siret: '90123456700019',
            adresse: '120 RUE DE TOLBIAC 75013 PARIS',
            code_postal: '75013',
            libelle_commune: 'PARIS',
            latitude: null,
            longitude: null,
          },
          dirigeants: [],
        },
      ],
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSirenePayload,
    } as unknown as Response);

    const results = await searchCompanies('Menuiserie Ivry', fetchMock as unknown as typeof fetch);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toContain('https://recherche-entreprises.api.gouv.fr/search?');
    expect(calledUrl).toContain('q=Menuiserie%20Ivry');
    expect(calledUrl).toContain('per_page=8');

    expect(results).toHaveLength(2);

    expect(results[0]).toEqual({
      siret: '81234567800015',
      siren: '812345678',
      company_name: 'Menuiserie Val-de-Marne SARL',
      contact_name: 'Marc Lefèvre',
      contact_role: 'Gérant',
      address_full: '42 Avenue Maurice Thorez 94200 Ivry-sur-Seine',
      city: 'Ivry-sur-Seine',
      postal_code: '94200',
      latitude: 48.8121,
      longitude: 2.3885,
      naf_code: '43.32A',
      niche_label: 'Artisan BTP & Travaux',
      suggested_profile: 'artisan_terrain',
      employee_range: '3 à 5 salariés',
    });

    expect(results[1]).toMatchObject({
      siret: '90123456700019',
      siren: '901234567',
      company_name: 'STUDIO ARCHI TOLBIAC',
      contact_name: null,
      contact_role: null,
      city: 'Paris',
      postal_code: '75013',
      latitude: null,
      longitude: null,
      naf_code: '71.11Z',
      niche_label: 'Architecture & Ingénierie',
      suggested_profile: 'bureau_pme',
    });
  });

  it('retourne un tableau vide sans appel HTTP si la requête est vide', async () => {
    const fetchMock = vi.fn();
    const res = await searchCompanies('   ', fetchMock as unknown as typeof fetch);
    expect(res).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Geo — Géocodeur BAN & Cache SQLite geocoding_cache', () => {
  let db: MailMapDB;

  beforeEach(() => {
    db = new MailMapDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('géocode via BAN au 1er appel puis sert depuis le cache SQLite sans rappel HTTP au 2e appel', async () => {
    const mockBanPayload = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [2.3885, 48.8121],
          },
          properties: {
            label: '42 Avenue Maurice Thorez 94200 Ivry-sur-Seine',
            type: 'housenumber',
            city: 'Ivry-sur-Seine',
            postcode: '94200',
          },
        },
      ],
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockBanPayload,
    } as unknown as Response);

    const first = await geocodeAddress(
      db,
      '42 Avenue Maurice Thorez, 94200 Ivry-sur-Seine',
      fetchMock as unknown as typeof fetch
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual({
      latitude: 48.8121,
      longitude: 2.3885,
      normalized_address: '42 Avenue Maurice Thorez 94200 Ivry-sur-Seine',
      city: 'Ivry-sur-Seine',
      postal_code: '94200',
      precision: 'exact_street',
      fromCache: false,
    });

    // Vérifie que l'entrée est bien stockée en base SQLite
    const expectedHash = computeGeocodeQueryHash('42 Avenue Maurice Thorez, 94200 Ivry-sur-Seine');
    const cachedInDb = db.getCachedGeocode(expectedHash);
    expect(cachedInDb).not.toBeNull();
    expect(cachedInDb?.precision).toBe('exact_street');

    // 2e appel avec espaces et casse différents -> hash identique -> servi depuis le cache SQLite !
    const second = await geocodeAddress(
      db,
      '  42 AVENUE MAURICE THOREZ, 94200 IVRY-SUR-SEINE  ',
      fetchMock as unknown as typeof fetch
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toEqual({
      latitude: 48.8121,
      longitude: 2.3885,
      normalized_address: '42 Avenue Maurice Thorez 94200 Ivry-sur-Seine',
      city: 'Ivry-sur-Seine',
      postal_code: '94200',
      precision: 'exact_street',
      fromCache: true,
    });
  });

  it('détermine correctement precision = city_center pour municipality / locality', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        features: [
          {
            geometry: { type: 'Point', coordinates: [2.3921, 48.7924] },
            properties: {
              label: 'Vitry-sur-Seine',
              type: 'municipality',
              city: 'Vitry-sur-Seine',
              postcode: '94400',
            },
          },
        ],
      }),
    } as unknown as Response);

    const res = await geocodeAddress(
      db,
      'Vitry-sur-Seine 94400',
      fetchMock as unknown as typeof fetch
    );

    expect(res.precision).toBe('city_center');
    expect(res.latitude).toBe(48.7924);
    expect(res.longitude).toBe(2.3921);
    expect(res.fromCache).toBe(false);
  });

  it('gère proprement une réponse BAN vide sans empoisonner le cache', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ features: [] }),
    } as unknown as Response);

    const res = await geocodeAddress(
      db,
      'Adresse Introuvable XYZ 00000',
      fetchMock as unknown as typeof fetch
    );

    expect(res).toEqual({
      latitude: null,
      longitude: null,
      normalized_address: null,
      city: null,
      postal_code: null,
      precision: 'unknown',
      fromCache: false,
    });
    expect(
      db.getCachedGeocode(computeGeocodeQueryHash('Adresse Introuvable XYZ 00000'))
    ).toBeNull();
  });
});
