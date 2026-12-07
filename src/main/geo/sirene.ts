import type { CompanySearchResult, ScheduleProfile } from '../../shared/types';

const SIRENE_SEARCH_ENDPOINT = 'https://recherche-entreprises.api.gouv.fr/search';

interface SireneEtablissementRaw {
  siret?: string | null;
  adresse?: string | null;
  geo_adresse?: string | null;
  numero_voie?: string | null;
  type_voie?: string | null;
  libelle_voie?: string | null;
  code_postal?: string | null;
  libelle_commune?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
  activite_principale?: string | null;
  tranche_effectif_salarie?: string | null;
}

interface SireneDirigeantRaw {
  nom?: string | null;
  prenoms?: string | null;
  prenom?: string | null;
  qualite?: string | null;
  fonction?: string | null;
  type_dirigeant?: string | null;
  denomination?: string | null;
}

interface SireneCompanyRaw {
  siren?: string | null;
  nom_complet?: string | null;
  nom_raison_sociale?: string | null;
  activite_principale?: string | null;
  tranche_effectif_salarie?: string | null;
  siege?: SireneEtablissementRaw | null;
  matching_etablissements?: SireneEtablissementRaw[] | null;
  dirigeants?: SireneDirigeantRaw[] | null;
}

interface SireneApiResponse {
  results?: SireneCompanyRaw[];
}

const EMPLOYEE_TRANCHE_LABELS: Record<string, string> = {
  '00': '0 salarié',
  '01': '1 à 2 salariés',
  '02': '3 à 5 salariés',
  '03': '6 à 9 salariés',
  '11': '10 à 19 salariés',
  '12': '20 à 49 salariés',
  '21': '50 à 99 salariés',
  '22': '100 à 199 salariés',
  '31': '200 à 249 salariés',
  '32': '250 à 499 salariés',
  '41': '500 à 999 salariés',
  '42': '1 000 à 1 999 salariés',
  '51': '2 000 à 4 999 salariés',
  '52': '5 000 à 9 999 salariés',
  '53': '10 000 salariés et plus',
};

/**
 * Convertit une chaîne (ex: "JEAN-PIERRE LEFÈVRE" ou "IVRY-SUR-SEINE") en Title Case ("Jean-Pierre Lefèvre", "Ivry-sur-Seine").
 */
export function toTitleCase(input: string): string {
  const cleaned = input.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  const titled = cleaned
    .toLowerCase()
    .replace(/(^|[\s\-’'])(\p{L})/gu, (_match, sep: string, letter: string) => {
      return `${sep}${letter.toUpperCase()}`;
    });

  return titled.replace(
    /-(Sur|Sous|Le|La|Les|De|Du|Des|En|Aux|Lès)-(?=\p{L})/gu,
    (match) => match.toLowerCase()
  );
}

function parseCoordinate(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value).trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function formatEmployeeRange(code: string | null | undefined): string | null {
  if (!code) return null;
  const trimmed = code.trim().toUpperCase();
  if (!trimmed || trimmed === 'NN') return null;
  return EMPLOYEE_TRANCHE_LABELS[trimmed] ?? trimmed;
}

function extractPrimaryLeader(
  dirigeants: SireneDirigeantRaw[] | null | undefined
): { contact_name: string | null; contact_role: string | null } {
  if (!Array.isArray(dirigeants) || dirigeants.length === 0) {
    return { contact_name: null, contact_role: null };
  }

  for (const dir of dirigeants) {
    if (!dir) continue;
    const typeDir = dir.type_dirigeant?.trim().toLowerCase();
    const isPhysicalPerson = typeDir
      ? typeDir === 'personne physique'
      : Boolean((dir.prenom || dir.prenoms || dir.nom) && !dir.denomination);

    if (!isPhysicalPerson) continue;

    const rawFirstNames = (dir.prenom ?? dir.prenoms ?? '').split(',')[0]?.trim() ?? '';
    // Si plusieurs prénoms d'état civil sont séparés par des espaces, on garde le prénom usuel (1er)
    // tout en préservant les prénoms composés avec trait d'union (ex: JEAN-PIERRE).
    const primaryFirstName = rawFirstNames.split(/\s+/)[0] ?? '';
    const rawLastName = (dir.nom ?? '').trim();

    const fullName = [toTitleCase(primaryFirstName), toTitleCase(rawLastName)]
      .filter(Boolean)
      .join(' ')
      .trim();

    if (!fullName) continue;

    const rawRole = (dir.qualite ?? dir.fonction ?? '').trim();
    return {
      contact_name: fullName,
      contact_role: rawRole ? rawRole : null,
    };
  }

  return { contact_name: null, contact_role: null };
}

/**
 * Mappe un code NAF/APE (ex: "43.22A", "45.20A", "68.31Z", "62.01Z") vers
 * un libellé de niche lisible en français et un profil horaire d'envoi.
 */
export function mapNafToNicheAndProfile(nafCode: string | null | undefined): {
  niche_label: string;
  suggested_profile: ScheduleProfile;
} {
  if (!nafCode || !nafCode.trim()) {
    return { niche_label: 'Entreprise locale', suggested_profile: 'bureau_pme' };
  }

  const normalized = nafCode.trim().toUpperCase();
  const compactDigits = normalized.replace(/[^0-9]/g, '');
  const division = compactDigits.slice(0, 2);
  const group3 = compactDigits.slice(0, 3);

  // Sous-classes spécifiques prioritaires
  if (group3 === '107') {
    return { niche_label: 'Boulangerie & Pâtisserie', suggested_profile: 'artisan_terrain' };
  }
  if (group3 === '452') {
    return { niche_label: 'Garage & Entretien Auto', suggested_profile: 'artisan_terrain' };
  }

  switch (division) {
    // --- Profil Artisan / Terrain / Commerces ---
    case '41':
      return { niche_label: 'Construction & Bâtiment', suggested_profile: 'artisan_terrain' };
    case '42':
      return { niche_label: 'Génie Civil & Travaux Publics', suggested_profile: 'artisan_terrain' };
    case '43':
      return { niche_label: 'Artisan BTP & Travaux', suggested_profile: 'artisan_terrain' };
    case '45':
      return { niche_label: 'Commerce & Réparation Auto', suggested_profile: 'artisan_terrain' };
    case '47':
      return { niche_label: 'Boulangerie & Commerce', suggested_profile: 'artisan_terrain' };
    case '49':
    case '53':
      return { niche_label: 'Transport & Livraison', suggested_profile: 'artisan_terrain' };
    case '55':
      return { niche_label: 'Hôtellerie & Hébergement', suggested_profile: 'artisan_terrain' };
    case '56':
      return { niche_label: 'Restauration & Brasserie', suggested_profile: 'artisan_terrain' };
    case '95':
    case '96':
      return { niche_label: 'Coiffure & Services de proximité', suggested_profile: 'artisan_terrain' };

    // --- Profil Bureau / PME / Agences ---
    case '62':
    case '63':
      return { niche_label: 'Informatique & Logiciels', suggested_profile: 'bureau_pme' };
    case '64':
    case '65':
    case '66':
      return { niche_label: 'Finance & Assurance', suggested_profile: 'bureau_pme' };
    case '68':
      return { niche_label: 'Agence Immobilière', suggested_profile: 'bureau_pme' };
    case '69':
      return { niche_label: 'Cabinet Comptable & Juridique', suggested_profile: 'bureau_pme' };
    case '70':
      return { niche_label: 'Conseil & Gestion PME', suggested_profile: 'bureau_pme' };
    case '71':
      return { niche_label: 'Architecture & Ingénierie', suggested_profile: 'bureau_pme' };
    case '72':
      return { niche_label: 'Études & Recherche', suggested_profile: 'bureau_pme' };
    case '73':
      return { niche_label: 'Agence Communication & Marketing', suggested_profile: 'bureau_pme' };
    case '74':
      return { niche_label: 'Design & Conseil Spécialisé', suggested_profile: 'bureau_pme' };
    case '78':
    case '79':
    case '82':
      return { niche_label: 'Agence & Services B2B', suggested_profile: 'bureau_pme' };
    case '81':
      return { niche_label: 'Services Propreté & Entretien', suggested_profile: 'bureau_pme' };
    default:
      return { niche_label: 'PME & Services', suggested_profile: 'bureau_pme' };
  }
}

function buildFallbackAddress(etab: SireneEtablissementRaw): string | null {
  const street = [etab.numero_voie, etab.type_voie, etab.libelle_voie]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(' ');
  const locality = [etab.code_postal, etab.libelle_commune]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(' ');
  const combined = [street, locality].filter(Boolean).join(', ').trim();
  return combined || null;
}

/**
 * Recherche d'entreprises françaises via l'API officielle Annuaire des Entreprises (INSEE SIRENE).
 */
export async function searchCompanies(
  query: string,
  fetchImpl: typeof fetch = fetch
): Promise<CompanySearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const url = `${SIRENE_SEARCH_ENDPOINT}?q=${encodeURIComponent(trimmed)}&per_page=8`;
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Erreur API Recherche Entreprises (${response.status})`);
  }

  const payload = (await response.json()) as SireneApiResponse;
  const rawResults = Array.isArray(payload.results) ? payload.results : [];

  return rawResults.map((item): CompanySearchResult => {
    const siege: SireneEtablissementRaw =
      item.siege ?? item.matching_etablissements?.[0] ?? {};

    const rawSiret = String(
      siege.siret ?? item.matching_etablissements?.[0]?.siret ?? item.siren ?? ''
    ).trim();
    const rawSiren = String(item.siren ?? rawSiret.slice(0, 9)).trim();

    const companyName = (
      item.nom_complet ||
      item.nom_raison_sociale ||
      'Entreprise sans dénomination'
    ).trim();

    const { contact_name, contact_role } = extractPrimaryLeader(item.dirigeants);

    const addressFull =
      siege.geo_adresse?.trim() ||
      siege.adresse?.trim() ||
      buildFallbackAddress(siege);

    const city = siege.libelle_commune ? toTitleCase(siege.libelle_commune) : null;
    const postalCode = siege.code_postal ? String(siege.code_postal).trim() : null;

    const latitude = parseCoordinate(siege.latitude);
    const longitude = parseCoordinate(siege.longitude);

    const nafCode = (item.activite_principale || siege.activite_principale || '').trim() || null;
    const { niche_label, suggested_profile } = mapNafToNicheAndProfile(nafCode);

    const employeeRange = formatEmployeeRange(
      item.tranche_effectif_salarie ?? siege.tranche_effectif_salarie
    );

    return {
      siret: rawSiret,
      siren: rawSiren,
      company_name: companyName,
      contact_name,
      contact_role,
      address_full: addressFull,
      city,
      postal_code: postalCode,
      latitude,
      longitude,
      naf_code: nafCode,
      niche_label,
      suggested_profile,
      employee_range: employeeRange,
    };
  });
}
