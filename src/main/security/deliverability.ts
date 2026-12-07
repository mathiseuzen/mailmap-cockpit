import dns from 'node:dns';
import type { MailMapDB } from '../db/database';
import type {
  DeliverabilityCheck,
  DeliverabilityWarning,
  MxCheckResult,
} from '../../shared/types';

export interface MxLookupOptions {
  resolveMx?: typeof dns.promises.resolveMx;
  timeoutMs?: number;
}

const LOCAL_PART_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const TLD_REGEX = /^[a-zA-Z]{2,63}$/;

export function isValidEmailSyntax(email: string): boolean {
  if (typeof email !== 'string') return false;
  const clean = email.trim();
  if (clean.length < 5 || clean.length > 254) return false;
  if (/\s/.test(clean)) return false;

  const parts = clean.split('@');
  if (parts.length !== 2) return false;

  const [local, domain] = parts;
  if (!local || local.length > 64) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!LOCAL_PART_REGEX.test(local)) return false;

  if (!domain || domain.length > 253 || !domain.includes('.')) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;

  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!DOMAIN_LABEL_REGEX.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  if (!TLD_REGEX.test(tld)) return false;

  return true;
}

export function isDefinitiveNoMxError(errorMsg: string | null): boolean {
  if (!errorMsg) return true;
  const upper = errorMsg.toUpperCase();
  return (
    upper.includes('ENOTFOUND') ||
    upper.includes('ENODATA') ||
    upper.includes('EBADNAME') ||
    upper.includes('NXDOMAIN') ||
    upper.includes('NO_MX_RECORDS')
  );
}

export async function checkEmailMx(
  email: string,
  options?: MxLookupOptions
): Promise<MxCheckResult> {
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!isValidEmailSyntax(cleanEmail)) {
    return {
      email: cleanEmail,
      syntaxValid: false,
      mxValid: false,
      mxRecords: [],
      error: 'Syntaxe email invalide',
    };
  }

  const domain = cleanEmail.split('@')[1];
  const resolveMxFn = options?.resolveMx ?? dns.promises.resolveMx;
  const timeoutMs = options?.timeoutMs ?? 4000;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error(`DNS_TIMEOUT (${timeoutMs}ms)`);
        (timeoutErr as NodeJS.ErrnoException).code = 'ETIMEOUT';
        reject(timeoutErr);
      }, timeoutMs);
    });

    const records = await Promise.race([resolveMxFn(domain), timeoutPromise]);
    const validExchanges = (Array.isArray(records) ? records : [])
      .filter((r) => r && typeof r.exchange === 'string' && r.exchange.trim() !== '' && r.exchange.trim() !== '.')
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      .map((r) => r.exchange.trim());

    if (validExchanges.length === 0) {
      return {
        email: cleanEmail,
        syntaxValid: true,
        mxValid: false,
        mxRecords: [],
        error: 'NO_MX_RECORDS: Aucun serveur mail actif sur ce domaine',
      };
    }

    return {
      email: cleanEmail,
      syntaxValid: true,
      mxValid: true,
      mxRecords: validExchanges,
      error: null,
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    const msg = err instanceof Error ? err.message : String(err);
    const fullError = code && !msg.includes(code) ? `${code}: ${msg}` : msg;
    return {
      email: cleanEmail,
      syntaxValid: true,
      mxValid: false,
      mxRecords: [],
      error: fullError,
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function countExternalLinks(text: string): number {
  if (!text) return 0;
  const matches = text.match(/(?:https?:\/\/(?:www\.)?|(?<![:/a-zA-Z0-9.@])www\.)[^\s<>"')]+/gi);
  return matches ? matches.length : 0;
}

export async function checkDeliverability(
  db: MailMapDB,
  params: {
    email: string;
    body_text: string;
    custom_hook_used: string;
    is_first_email: boolean;
  },
  options?: MxLookupOptions
): Promise<DeliverabilityCheck> {
  const warnings: DeliverabilityWarning[] = [];
  const syntaxValid = isValidEmailSyntax(params.email);
  let valid = true;
  let mxValid: boolean | null = null;
  let mxRecords: string[] = [];

  if (!syntaxValid) {
    valid = false;
    mxValid = false;
    warnings.push({
      level: 'error',
      code: 'INVALID_EMAIL_SYNTAX',
      message: "L'adresse email du destinataire n'est pas syntaxiquement valide.",
    });
  } else {
    const mxResult = await checkEmailMx(params.email, options);
    mxRecords = mxResult.mxRecords;
    if (mxResult.mxValid) {
      mxValid = true;
    } else if (isDefinitiveNoMxError(mxResult.error)) {
      mxValid = false;
      valid = false;
      warnings.push({
        level: 'error',
        code: 'INVALID_EMAIL_MX',
        message: `Aucun enregistrement DNS MX valide pour ce domaine (${mxResult.error ?? 'domaine inactif'}).`,
      });
    } else {
      // Erreur réseau / timeout DNS : on ne bloque jamais l'utilisateur
      mxValid = null;
      warnings.push({
        level: 'warning',
        code: 'MX_LOOKUP_UNAVAILABLE',
        message: `Vérification DNS MX temporairement indisponible (${mxResult.error}) — envoi non bloqué.`,
      });
    }
  }

  const hookTrimmed = (params.custom_hook_used ?? '').trim();
  const hasCustomHook = hookTrimmed.length >= 8;
  if (params.is_first_email && !hasCustomHook) {
    valid = false;
    warnings.push({
      level: 'error',
      code: 'CUSTOM_HOOK_REQUIRED',
      message:
        "Une accroche personnalisée d'au moins 8 caractères est obligatoire au 1er mail pour garantir l'unicité anti-spam.",
    });
  }

  const linkCount = countExternalLinks(params.body_text ?? '');
  if (params.is_first_email && linkCount > 1) {
    warnings.push({
      level: 'warning',
      code: 'TOO_MANY_LINKS_FIRST_EMAIL',
      message: `Ce 1er mail contient ${linkCount} liens externes. Évitez d'inclure plus d'un lien au premier contact pour ne pas déclencher les filtres anti-phishing.`,
    });
  }

  const quota = db.getQuotaStatus();
  if (params.is_first_email && quota.sentNew24h >= quota.maxNewPerDay) {
    warnings.push({
      level: 'warning',
      code: 'DAILY_NEW_QUOTA_REACHED',
      message: `Le quota journalier de nouveaux prospects sur 24h est déjà atteint (${quota.sentNew24h}/${quota.maxNewPerDay}). L'envoi sera décalé au prochain jour ouvré disponible.`,
    });
  } else if (!params.is_first_email && quota.sentFollowups24h >= quota.maxFollowupsPerDay) {
    warnings.push({
      level: 'warning',
      code: 'DAILY_FOLLOWUP_QUOTA_REACHED',
      message: `Le quota journalier de relances sur 24h est déjà atteint (${quota.sentFollowups24h}/${quota.maxFollowupsPerDay}). La relance sera décalée au prochain créneau disponible.`,
    });
  }

  return {
    valid,
    syntaxValid,
    mxValid,
    mxRecords,
    linkCount,
    hasCustomHook,
    warnings,
  };
}
