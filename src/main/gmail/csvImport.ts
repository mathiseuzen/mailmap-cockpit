import path from 'node:path';
import type { MailMapDB } from '../db/database';
import type { CsvImportRow, CsvParseResult, ProspectStatus } from '../../shared/types';
import { isValidEmailSyntax } from '../security/deliverability';

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeHeaderKey(header: string): string {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function detectCsvSeparator(rawText: string): string {
  const clean = stripBom(rawText);
  const counts: Record<string, number> = { ';': 0, ',': 0, '\t': 0 };
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (counts[';'] > 0 || counts[','] > 0 || counts['\t'] > 0) {
        break;
      }
      continue;
    }
    if (!inQuotes && (ch === ';' || ch === ',' || ch === '\t')) {
      counts[ch] += 1;
    }
  }

  if (counts['\t'] > counts[';'] && counts['\t'] > counts[',']) return '\t';
  if (counts[';'] >= counts[','] && counts[';'] > 0) return ';';
  return ',';
}

export function parseRfc4180Matrix(text: string, separator: string): string[][] {
  const clean = stripBom(text);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    if (ch === separator) {
      currentRow.push(currentCell.trim());
      currentCell = '';
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentCell.trim());
      currentCell = '';
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      continue;
    }

    currentCell += ch;
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

const COLUMN_ALIASES = {
  company: new Set([
    'entreprise',
    'company',
    'company_name',
    'societe',
    'nom_entreprise',
    'raison_sociale',
    'enseigne',
    'etablissement',
    'organisation',
    'organization',
  ]),
  contact: new Set([
    'nom',
    'contact',
    'contact_name',
    'dirigeant',
    'gerant',
    'interlocuteur',
    'nom_contact',
    'prenom_nom',
    'full_name',
    'name',
  ]),
  firstName: new Set(['prenom', 'first_name', 'firstname']),
  lastName: new Set(['nom_famille', 'last_name', 'lastname']),
  email: new Set([
    'email',
    'mail',
    'e_mail',
    'courriel',
    'adresse_mail',
    'adresse_email',
    'email_address',
  ]),
  city: new Set(['ville', 'city', 'commune', 'localite']),
  address: new Set([
    'adresse',
    'address',
    'address_full',
    'rue',
    'adresse_complete',
    'adresse_postale',
    'street',
  ]),
  postalCode: new Set(['cp', 'code_postal', 'postal_code', 'zip', 'zipcode', 'zip_code']),
  niche: new Set(['niche', 'secteur', 'metier', 'activite', 'categorie', 'category', 'industry']),
  phone: new Set(['telephone', 'tel', 'phone', 'mobile', 'portable', 'numero', 'num_tel']),
  website: new Set(['site', 'website', 'site_web', 'site_internet', 'url', 'web']),
  status: new Set(['statut', 'status', 'etat', 'stage']),
  notes: new Set([
    'notes',
    'note',
    'commentaire',
    'commentaires',
    'remarque',
    'remarques',
    'comments',
  ]),
} as const;

function mapRawStatus(raw: string | null): ProspectStatus {
  if (!raw) return 'draft';
  const norm = normalizeHeaderKey(raw);
  if (!norm) return 'draft';

  if (['scheduled', 'programme', 'planifie'].includes(norm)) return 'scheduled';
  if (['sent', 'envoye', 'contacte'].includes(norm)) return 'sent';
  if (['followup_due', 'a_relancer', 'relance'].includes(norm)) return 'followup_due';
  if (['followed_up_1', 'relance_1'].includes(norm)) return 'followed_up_1';
  if (['followed_up_2', 'relance_2'].includes(norm)) return 'followed_up_2';
  if (['replied', 'repondu', 'reponse'].includes(norm)) return 'replied';
  if (['meeting', 'rdv', 'rendez_vous', 'appel'].includes(norm)) return 'meeting';
  if (['won', 'gagne', 'client', 'signe'].includes(norm)) return 'won';
  if (['rejected', 'refuse', 'pas_interesse', 'perdu', 'non'].includes(norm)) return 'rejected';
  if (['bounced', 'bounce', 'erreur', 'introuvable', 'invalide'].includes(norm)) return 'bounced';
  if (['archived', 'archive'].includes(norm)) return 'archived';
  return 'draft';
}

function nullableCell(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function fallbackCompanyFromEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const base = domain ? domain.split('.')[0] ?? local : local;
  return (
    base
      .split(/[._-]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ') || email
  );
}

export function parseCsvContent(content: string, filePath: string, db: MailMapDB): CsvParseResult {
  const separator = detectCsvSeparator(content);
  const matrix = parseRfc4180Matrix(content, separator);
  const fileName = path.basename(filePath || 'import.csv');

  if (matrix.length === 0) {
    return {
      filePath,
      fileName,
      separator,
      headers: [],
      rows: [],
      totalRows: 0,
    };
  }

  const headers = matrix[0];
  const normalizedHeaders = headers.map(normalizeHeaderKey);

  const findIndex = (aliases: ReadonlySet<string>): number =>
    normalizedHeaders.findIndex((h) => aliases.has(h));

  const idxCompany = findIndex(COLUMN_ALIASES.company);
  const idxContact = findIndex(COLUMN_ALIASES.contact);
  const idxFirstName = findIndex(COLUMN_ALIASES.firstName);
  const idxLastName = findIndex(COLUMN_ALIASES.lastName);
  const idxEmail = findIndex(COLUMN_ALIASES.email);
  const idxCity = findIndex(COLUMN_ALIASES.city);
  const idxAddress = findIndex(COLUMN_ALIASES.address);
  const idxPostalCode = findIndex(COLUMN_ALIASES.postalCode);
  const idxNiche = findIndex(COLUMN_ALIASES.niche);
  const idxPhone = findIndex(COLUMN_ALIASES.phone);
  const idxWebsite = findIndex(COLUMN_ALIASES.website);
  const idxStatus = findIndex(COLUMN_ALIASES.status);
  const idxNotes = findIndex(COLUMN_ALIASES.notes);

  const dataRows = matrix.slice(1);
  const parsedRows: CsvImportRow[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const cells = dataRows[i];
    const getCell = (idx: number): string | null => (idx >= 0 ? nullableCell(cells[idx]) : null);

    let rawEmail = getCell(idxEmail);
    if (!rawEmail) {
      const autoDetected = cells.find((c) => c.includes('@') && isValidEmailSyntax(c.trim()));
      rawEmail = autoDetected ? autoDetected.trim() : null;
    }
    if (!rawEmail) continue;

    const cleanEmail = rawEmail.trim().toLowerCase();
    if (!cleanEmail.includes('@')) continue;

    let contactName = getCell(idxContact);
    if (!contactName && (idxFirstName >= 0 || idxLastName >= 0)) {
      const combined = [getCell(idxFirstName), getCell(idxLastName)].filter(Boolean).join(' ');
      contactName = combined.length > 0 ? combined : null;
    }

    const companyName =
      getCell(idxCompany) ?? contactName ?? fallbackCompanyFromEmail(cleanEmail);

    const duplicateInDb = db.getProspectByEmail(cleanEmail) !== null;

    parsedRows.push({
      rowIndex: i + 1,
      company_name: companyName,
      contact_name: idxCompany >= 0 ? contactName : null,
      email: cleanEmail,
      city: getCell(idxCity),
      address_full: getCell(idxAddress),
      postal_code: getCell(idxPostalCode),
      niche: getCell(idxNiche),
      phone: getCell(idxPhone),
      website: getCell(idxWebsite),
      status: mapRawStatus(getCell(idxStatus)),
      notes: getCell(idxNotes),
      duplicateInDb,
    });
  }

  return {
    filePath,
    fileName,
    separator,
    headers,
    rows: parsedRows,
    totalRows: dataRows.length,
  };
}

export function commitCsvRows(
  db: MailMapDB,
  rows: CsvImportRow[],
  offerId: number | null = null
): { importedCount: number; skippedDuplicates: number } {
  let importedCount = 0;
  let skippedDuplicates = 0;

  for (const row of rows) {
    const cleanEmail = (row.email ?? '').trim().toLowerCase();
    if (!cleanEmail || !isValidEmailSyntax(cleanEmail)) {
      continue;
    }

    if (db.getProspectByEmail(cleanEmail)) {
      skippedDuplicates += 1;
      continue;
    }

    const created = db.createProspect({
      company_name: row.company_name.trim() || fallbackCompanyFromEmail(cleanEmail),
      contact_name: row.contact_name,
      email: cleanEmail,
      city: row.city,
      address_full: row.address_full,
      postal_code: row.postal_code,
      niche: row.niche,
      phone: row.phone,
      website: row.website,
      offer_id: offerId ?? null,
      notes: row.notes,
      source: 'sheet_csv_import',
    });

    if (row.status && row.status !== 'draft') {
      db.setProspectStatus(created.id, row.status);
    }

    importedCount += 1;
  }

  return { importedCount, skippedDuplicates };
}
