import type {
  CatchUpNotification,
  SchedulePreview,
  ScheduleProfile,
} from '../../shared/types';
import type { MailMapDB } from '../db/database';
import { isBusinessDay, isFrenchHoliday, toLocalDateKey } from './holidays';

export const MIN_JITTER_SECONDS = 375; // 6 min 15 s
export const MAX_JITTER_SECONDS = 885; // 14 min 45 s

const MIN_GAP_MS = MIN_JITTER_SECONDS * 1000;
const MAX_LOOKAHEAD_DAYS = 730;

const RESTAURATEUR_KEYWORDS = [
  'restaurat',
  'restaurant',
  'brasserie',
  'boulanger',
  'cafe',
  'traiteur',
] as const;

const FRENCH_WEEKDAYS = [
  'dimanche',
  'lundi',
  'mardi',
  'mercredi',
  'jeudi',
  'vendredi',
  'samedi',
] as const;

interface TimeWindowSpec {
  startHour: number;
  startMinute: number;
  endHour: number;
  endMinute: number;
  label: string;
}

interface ConcreteWindow {
  startMs: number;
  endMs: number;
  label: string;
}

export interface ComputeNextSlotParams {
  db: MailMapDB;
  profile: ScheduleProfile;
  niche?: string | null;
  isFollowup: boolean;
  now?: Date;
  manualIso?: string | null;
  rng?: () => number;
  excludeMessageIds?: ReadonlySet<number>;
  minDayOffset?: number;
}

function normalizeText(input?: string | null): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function isRestaurateurNiche(niche?: string | null): boolean {
  const normalized = normalizeText(niche);
  if (!normalized) return false;
  return RESTAURATEUR_KEYWORDS.some((kw) => normalized.includes(kw));
}

/**
 * Retourne un délai aléatoire uniforme entier entre 375s (6m15s) et 885s (14m45s).
 */
export function randomJitterSeconds(rng: () => number = Math.random): number {
  const raw = rng();
  const clamped = Math.max(0, Math.min(0.999999999, Number.isFinite(raw) ? raw : 0.5));
  return (
    MIN_JITTER_SECONDS +
    Math.floor(clamped * (MAX_JITTER_SECONDS - MIN_JITTER_SECONDS + 1))
  );
}

function capitalize(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function formatHourMinuteFR(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}h${mm}`;
}

function formatDayMonthFR(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

function getDayOffsetKey(base: Date, offsetDays: number): string {
  return toLocalDateKey(
    new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays, 0, 0, 0, 0)
  );
}

export function formatHumanScheduleLabel(targetDate: Date, nowDate: Date): string {
  const targetKey = toLocalDateKey(targetDate);
  const todayKey = toLocalDateKey(nowDate);
  const tomorrowKey = getDayOffsetKey(nowDate, 1);
  const hm = formatHourMinuteFR(targetDate);

  if (targetKey === todayKey) {
    return `Aujourd'hui à ${hm}`;
  }
  if (targetKey === tomorrowKey) {
    return `Demain à ${hm}`;
  }
  const weekday = capitalize(FRENCH_WEEKDAYS[targetDate.getDay()]);
  return `${weekday} ${formatDayMonthFR(targetDate)} à ${hm}`;
}

function materializeWindow(dayDate: Date, spec: TimeWindowSpec): ConcreteWindow {
  const start = new Date(
    dayDate.getFullYear(),
    dayDate.getMonth(),
    dayDate.getDate(),
    spec.startHour,
    spec.startMinute,
    0,
    0
  );
  const end = new Date(
    dayDate.getFullYear(),
    dayDate.getMonth(),
    dayDate.getDate(),
    spec.endHour,
    spec.endMinute,
    0,
    0
  );
  return {
    startMs: start.getTime(),
    endMs: end.getTime(),
    label: spec.label,
  };
}

/**
 * Fenêtres optimales d'envoi programmé selon le profil métier et la niche.
 */
function getOptimalWindowsForDay(
  dayDate: Date,
  profile: ScheduleProfile,
  niche?: string | null
): ConcreteWindow[] {
  if (!isBusinessDay(dayDate)) {
    return [];
  }

  if (profile === 'artisan_terrain') {
    const isResto = isRestaurateurNiche(niche);
    const specs: TimeWindowSpec[] = [
      {
        startHour: 7,
        startMinute: 15,
        endHour: 8,
        endMinute: 15,
        label: 'Avant chantier (07h15–08h15)',
      },
      isResto
        ? {
            startHour: 15,
            startMinute: 0,
            endHour: 16,
            endMinute: 30,
            label: 'Après service midi (15h00–16h30)',
          }
        : {
            startHour: 12,
            startMinute: 20,
            endHour: 13,
            endMinute: 30,
            label: 'Pause déjeuner (12h20–13h30)',
          },
      {
        startHour: 18,
        startMinute: 0,
        endHour: 19,
        endMinute: 0,
        label: 'Fin de journée (18h00–19h00)',
      },
    ];
    // Mar/mer/jeu privilégiés : on écarte le lundi matin et le vendredi soir.
    const dow = dayDate.getDay();
    return specs
      .filter((_, i) => !(dow === 1 && i === 0) && !(dow === 5 && i === 2))
      .map((s) => materializeWindow(dayDate, s));
  }

  // bureau_pme : le lundi, la fenêtre de 08h35 tombe avant 10h00, donc interdite.
  const specs: TimeWindowSpec[] = [
    { startHour: 8, startMinute: 35, endHour: 9, endMinute: 35, label: 'Fenêtre Or (08h35–09h35)' },
    { startHour: 13, startMinute: 50, endHour: 14, endMinute: 40, label: 'Fenêtre Argent (13h50–14h40)' },
  ];
  return specs
    .slice(dayDate.getDay() === 1 ? 1 : 0)
    .map((s) => materializeWindow(dayDate, s));
}

/**
 * Plages horaires professionnelles autorisées pour le rattrapage le jour même (PC allumé en retard).
 */
function getAuthorizedCatchUpWindowsForDay(
  dayDate: Date,
  profile: ScheduleProfile,
  niche?: string | null
): ConcreteWindow[] {
  if (!isBusinessDay(dayDate)) {
    return [];
  }

  const dow = dayDate.getDay();

  if (profile === 'artisan_terrain') {
    if (isRestaurateurNiche(niche)) {
      return [
        materializeWindow(dayDate, {
          startHour: 7,
          startMinute: 15,
          endHour: 11,
          endMinute: 15,
          label: 'Rattrapage matin restaurateur',
        }),
        materializeWindow(dayDate, {
          startHour: 15,
          startMinute: 0,
          endHour: 19,
          endMinute: 0,
          label: 'Rattrapage après-midi restaurateur',
        }),
      ];
    }
    return [
      materializeWindow(dayDate, {
        startHour: 7,
        startMinute: 15,
        endHour: 19,
        endMinute: 0,
        label: 'Rattrapage journée artisan',
      }),
    ];
  }

  // bureau_pme : jamais lundi < 10h00, jamais vendredi > 15h30, jamais le soir
  if (dow === 1) {
    return [
      materializeWindow(dayDate, {
        startHour: 10,
        startMinute: 0,
        endHour: 11,
        endMinute: 30,
        label: 'Rattrapage lundi matin PME',
      }),
      materializeWindow(dayDate, {
        startHour: 13,
        startMinute: 50,
        endHour: 17,
        endMinute: 0,
        label: 'Rattrapage après-midi PME',
      }),
    ];
  }

  if (dow === 5) {
    return [
      materializeWindow(dayDate, {
        startHour: 8,
        startMinute: 35,
        endHour: 11,
        endMinute: 30,
        label: 'Rattrapage vendredi matin PME',
      }),
      materializeWindow(dayDate, {
        startHour: 13,
        startMinute: 50,
        endHour: 15,
        endMinute: 30,
        label: 'Rattrapage vendredi après-midi PME',
      }),
    ];
  }

  return [
    materializeWindow(dayDate, {
      startHour: 8,
      startMinute: 35,
      endHour: 11,
      endMinute: 30,
      label: 'Rattrapage matin PME',
    }),
    materializeWindow(dayDate, {
      startHour: 13,
      startMinute: 50,
      endHour: 17,
      endMinute: 0,
      label: 'Rattrapage après-midi PME',
    }),
  ];
}

function collectQueueSnapshot(
  db: MailMapDB,
  excludeIds?: ReadonlySet<number>
): {
  existingScheduledMs: number[];
  newCountByLocalDate: Map<string, number>;
  followupCountByLocalDate: Map<string, number>;
} {
  const queued = db.listQueuedMessages();
  const existingScheduledMs: number[] = [];
  const newCountByLocalDate = new Map<string, number>();
  const followupCountByLocalDate = new Map<string, number>();

  for (const msg of queued) {
    if (excludeIds?.has(msg.id)) continue;
    if (!msg.scheduled_for) continue;
    const d = new Date(msg.scheduled_for);
    const ms = d.getTime();
    if (Number.isNaN(ms)) continue;

    existingScheduledMs.push(ms);
    const key = toLocalDateKey(d);

    if (msg.sequence_step === 'initial') {
      newCountByLocalDate.set(key, (newCountByLocalDate.get(key) ?? 0) + 1);
    } else if (
      msg.sequence_step === 'followup_1' ||
      msg.sequence_step === 'followup_2'
    ) {
      followupCountByLocalDate.set(key, (followupCountByLocalDate.get(key) ?? 0) + 1);
    }
  }

  existingScheduledMs.sort((a, b) => a - b);
  return { existingScheduledMs, newCountByLocalDate, followupCountByLocalDate };
}

/** Avance le candidat jusqu'à être à au moins 375 s de tout envoi déjà programmé. */
function skipConflicts(
  candidateMs: number,
  existingMs: readonly number[],
  rng: () => number
): number {
  let conflict: number | undefined;
  while ((conflict = existingMs.find((ms) => Math.abs(candidateMs - ms) < MIN_GAP_MS)) !== undefined) {
    candidateMs = Math.floor(conflict / 1000) * 1000 + randomJitterSeconds(rng) * 1000;
  }
  return candidateMs;
}

/** Vrai si l'instant tombe dans une plage professionnelle acceptable pour ce profil. */
export function isWithinSendingHours(
  date: Date,
  profile: ScheduleProfile,
  niche?: string | null
): boolean {
  const ms = date.getTime();
  return getAuthorizedCatchUpWindowsForDay(date, profile, niche).some(
    (w) => ms >= w.startMs && ms < w.endMs
  );
}

function findSlotInWindow(
  win: ConcreteWindow,
  nowMs: number,
  existingScheduledMs: readonly number[],
  rng: () => number
): Date | null {
  const earliestAllowedMs = Math.max(
    win.startMs,
    Math.ceil((nowMs + 60_000) / 1000) * 1000
  );
  if (earliestAllowedMs > win.endMs) {
    return null;
  }

  const anchorsInOrBefore = existingScheduledMs.filter(
    (ms) => ms >= win.startMs - MIN_GAP_MS && ms <= win.endMs
  );

  let candidateMs: number;
  if (anchorsInOrBefore.length > 0) {
    const latestAnchorMs = anchorsInOrBefore[anchorsInOrBefore.length - 1];
    const jitterMs = randomJitterSeconds(rng) * 1000;
    candidateMs = Math.floor(latestAnchorMs / 1000) * 1000 + jitterMs;

    if (candidateMs < earliestAllowedMs) {
      const spanSec = Math.min(
        180,
        Math.max(0, Math.floor((win.endMs - earliestAllowedMs) / 1000))
      );
      const offsetSec = Math.floor(rng() * (spanSec + 1));
      candidateMs = earliestAllowedMs + offsetSec * 1000;
    }
  } else {
    const maxInitialSec = Math.min(
      240,
      Math.max(0, Math.floor((win.endMs - earliestAllowedMs) / 1000))
    );
    const minInitialSec = Math.min(15, maxInitialSec);
    const offsetSec =
      minInitialSec + Math.floor(rng() * (maxInitialSec - minInitialSec + 1));
    candidateMs = earliestAllowedMs + offsetSec * 1000;
  }

  candidateMs = Math.floor(candidateMs / 1000) * 1000;

  candidateMs = skipConflicts(candidateMs, existingScheduledMs, rng);

  if (candidateMs < earliestAllowedMs || candidateMs > win.endMs) {
    return null;
  }

  return new Date(candidateMs);
}

/**
 * Calcule le prochain créneau d'envoi optimal respectant les profils métiers, jours fériés,
 * quotas journaliers stricts (15 nouveaux / 10 relances par défaut) et jitter humain (6m15s–14m45s).
 */
export function computeNextSlot(params: ComputeNextSlotParams): SchedulePreview {
  const {
    db,
    profile,
    niche = null,
    isFollowup,
    now = new Date(),
    manualIso = null,
    rng = Math.random,
    excludeMessageIds,
    minDayOffset = 0,
  } = params;

  const nowMs = now.getTime();
  const todayKey = toLocalDateKey(now);
  const settings = db.getSettings();
  const quotas = db.getQuotaStatus(now);

  const snapshot = collectQueueSnapshot(db, excludeMessageIds);
  const countMap = isFollowup
    ? snapshot.followupCountByLocalDate
    : snapshot.newCountByLocalDate;
  const alreadySent24h = isFollowup ? quotas.sentFollowups24h : quotas.sentNew24h;
  const maxDailyQuota = Math.max(
    1,
    isFollowup ? settings.max_followups_per_day : settings.max_new_per_day
  );

  // 1. Horaire manuel explicite et futur
  if (manualIso) {
    const manualDate = new Date(manualIso);
    if (!Number.isNaN(manualDate.getTime()) && manualDate.getTime() > nowMs) {
      const manualKey = toLocalDateKey(manualDate);
      const alreadyOnDay =
        (manualKey === todayKey ? alreadySent24h : 0) +
        (countMap.get(manualKey) ?? 0);
      return {
        scheduled_for: manualDate.toISOString(),
        human_label: formatHumanScheduleLabel(manualDate, now),
        slot_index_in_day: alreadyOnDay + 1,
        window_label: 'Horaire manuel',
        shifted_reason: null,
      };
    }
  }

  // 2. Détection de la raison initiale d'éventuel décalage
  let shiftedReason: string | null = null;
  const nowDow = now.getDay();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (isFrenchHoliday(now)) {
    shiftedReason = 'Jour férié français reporté au prochain jour ouvré';
  } else if (nowDow === 0 || nowDow === 6) {
    shiftedReason = 'Week-end reporté au prochain jour ouvré';
  } else if (profile === 'bureau_pme' && nowDow === 1 && nowMinutes < 10 * 60) {
    shiftedReason = 'Lundi avant 10h00 interdit (profil PME/Bureau)';
  } else if (
    profile === 'bureau_pme' &&
    nowDow === 5 &&
    nowMinutes >= 15 * 60 + 30
  ) {
    shiftedReason = 'Vendredi après 15h30 interdit (profil PME/Bureau)';
  }

  // 3. Recherche jour par jour sur les jours ouvrés autorisés
  const startOffset = Math.max(0, Math.trunc(minDayOffset));
  if (startOffset > 0 && !shiftedReason) {
    shiftedReason = 'Quota journalier atteint, reporté au prochain jour ouvré';
  }
  for (let dayOffset = startOffset; dayOffset <= MAX_LOOKAHEAD_DAYS; dayOffset += 1) {
    const dayDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + dayOffset,
      0,
      0,
      0,
      0
    );

    if (!isBusinessDay(dayDate)) {
      if (!shiftedReason) {
        shiftedReason = isFrenchHoliday(dayDate)
          ? 'Jour férié français reporté au prochain jour ouvré'
          : 'Week-end reporté au prochain jour ouvré';
      }
      continue;
    }

    const dayKey = toLocalDateKey(dayDate);
    const scheduledOnDay = countMap.get(dayKey) ?? 0;
    const usedOnDay =
      (dayKey === todayKey ? alreadySent24h : 0) + scheduledOnDay;

    if (usedOnDay >= maxDailyQuota) {
      if (!shiftedReason) {
        shiftedReason = 'Quota journalier atteint, reporté au prochain jour ouvré';
      }
      continue;
    }

    const windows = getOptimalWindowsForDay(dayDate, profile, niche);
    for (const win of windows) {
      const slotDate = findSlotInWindow(
        win,
        nowMs,
        snapshot.existingScheduledMs,
        rng
      );
      if (slotDate) {
        if (dayOffset > 0 && !shiftedReason) {
          shiftedReason =
            'Créneaux du jour terminés ou complets, reporté au prochain jour ouvré';
        }
        return {
          scheduled_for: slotDate.toISOString(),
          human_label: formatHumanScheduleLabel(slotDate, now),
          slot_index_in_day: usedOnDay + 1,
          window_label: win.label,
          shifted_reason: shiftedReason,
        };
      }
    }

    if (dayOffset === 0 && !shiftedReason) {
      shiftedReason =
        'Créneaux du jour terminés ou complets, reporté au prochain jour ouvré';
    }
  }

  // Jamais de créneau de repli arbitraire : il violerait les règles horaires et les quotas.
  throw new Error('Aucun créneau disponible : file saturée.');
}

function buildCatchUpSummary(
  count: number,
  newDates: readonly Date[],
  now: Date
): string {
  const sorted = [...newDates].sort((a, b) => a.getTime() - b.getTime());
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  const todayKey = toLocalDateKey(now);
  const tomorrowKey = getDayOffsetKey(now, 1);
  const firstKey = toLocalDateKey(first);

  let dayPhrase: string;
  if (firstKey === todayKey) {
    dayPhrase = "aujourd'hui";
  } else if (firstKey === tomorrowKey) {
    dayPhrase = 'à demain';
  } else {
    dayPhrase = `à ${FRENCH_WEEKDAYS[first.getDay()]} ${formatDayMonthFR(first)}`;
  }

  const firstHM = formatHourMinuteFR(first);
  const lastHM = formatHourMinuteFR(last);
  const timePhrase =
    toLocalDateKey(last) !== firstKey
      ? `(à partir de ${firstHM})`
      : firstHM === lastHM
        ? `à ${firstHM}`
        : `entre ${firstHM} et ${lastHM}`;

  if (count === 1) {
    return `1 mail prévu plus tôt a été décalé ${dayPhrase} ${timePhrase} (PC éteint)`;
  }
  return `${count} mails prévus plus tôt ont été décalés ${dayPhrase} ${timePhrase} (PC éteint)`;
}

/**
 * Rattrape les messages restés en file (`state = 'queued'`) dont `scheduled_for < now - 15 min`
 * lorsque le PC était éteint ou en veille.
 */
export function computeCatchUpPlan(
  db: MailMapDB,
  now: Date = new Date(),
  rng: () => number = Math.random
): CatchUpNotification | null {
  const nowMs = now.getTime();
  const staleCutoffMs = nowMs - 15 * 60_000;

  const staleMessages = db
    .listQueuedMessages()
    .filter((m) => {
      if (m.state !== 'queued' || !m.scheduled_for) return false;
      const ms = new Date(m.scheduled_for).getTime();
      return !Number.isNaN(ms) && ms < staleCutoffMs;
    });

  if (staleMessages.length === 0) {
    return null;
  }

  const settings = db.getSettings();
  const quotas = db.getQuotaStatus(now);
  const todayKey = toLocalDateKey(now);
  const rescheduledIds: number[] = [];
  const rescheduledDates: Date[] = [];
  let cursorMs = 0; // prochain départ possible dans le rattrapage du jour

  db.raw.exec('BEGIN');
  try {
    // Nettoie d'abord les anciens horaires dépassés pour ne pas fausser le calcul des quotas du jour
    for (const stale of staleMessages) {
      db.updateMessage(stale.id, { scheduled_for: null });
    }

    for (const stale of staleMessages) {
      const isFollowup =
        stale.sequence_step === 'followup_1' ||
        stale.sequence_step === 'followup_2';
      const maxDailyQuota = Math.max(
        1,
        isFollowup ? settings.max_followups_per_day : settings.max_new_per_day
      );
      const alreadySent24h = isFollowup
        ? quotas.sentFollowups24h
        : quotas.sentNew24h;

      const snapshot = collectQueueSnapshot(db);
      const countMap = isFollowup
        ? snapshot.followupCountByLocalDate
        : snapshot.newCountByLocalDate;
      const usedToday = alreadySent24h + (countMap.get(todayKey) ?? 0);

      let chosenDate: Date | null = null;

      // Si `now` est actuellement dans une fenêtre autorisée du jour et le quota du jour n'est pas atteint :
      // ré-étale à partir de `now + 5..10 min` (+ jitter 6m15s–14m45s entre chaque envoi)
      if (usedToday < maxDailyQuota) {
        const activeWin = getAuthorizedCatchUpWindowsForDay(
          now,
          stale.schedule_profile,
          stale.niche
        ).find((w) => nowMs >= w.startMs && nowMs < w.endMs);

        if (activeWin) {
          const initialDelaySec = 300 + Math.floor(rng() * 301); // 5 à 10 minutes
          const candidateMs = skipConflicts(
            cursorMs || Math.floor(nowMs / 1000) * 1000 + initialDelaySec * 1000,
            snapshot.existingScheduledMs,
            rng
          );
          if (candidateMs <= activeWin.endMs) {
            chosenDate = new Date(candidateMs);
            cursorMs = candidateMs + randomJitterSeconds(rng) * 1000;
          }
        }
      }

      // Sinon (PC allumé à 22h30, dimanche, férié, lundi < 10h PME, ou fenêtre/quota du jour saturé) :
      // reporte proprement au prochain créneau optimal (ex. lendemain ouvré) !
      if (!chosenDate) {
        const preview = computeNextSlot({
          db,
          profile: stale.schedule_profile,
          niche: stale.niche,
          isFollowup,
          now,
          rng,
          minDayOffset: 1,
        });
        chosenDate = new Date(preview.scheduled_for);
      }

      db.updateMessage(stale.id, {
        scheduled_for: chosenDate.toISOString(),
      });
      rescheduledIds.push(stale.id);
      rescheduledDates.push(chosenDate);
    }

    db.raw.exec('COMMIT');
  } catch (err) {
    db.raw.exec('ROLLBACK');
    throw err;
  }

  return {
    count: rescheduledIds.length,
    summary: buildCatchUpSummary(rescheduledIds.length, rescheduledDates, now),
    rescheduledIds,
    timestamp: now.toISOString(),
  };
}
