const holidayCache = new Map<number, ReadonlySet<string>>();

function addCalendarDaysLocal(base: Date, days: number): Date {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + days,
    base.getHours(),
    base.getMinutes(),
    base.getSeconds(),
    base.getMilliseconds()
  );
}

/**
 * Algorithme exact de Meeus / Jones / Butcher pour le dimanche de Pâques (calendrier grégorien).
 */
export function getEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = mars, 4 = avril
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

/**
 * Formate une Date en clé locale `YYYY-MM-DD` (heure locale du poste).
 */
export function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Retourne l'ensemble des 11 jours fériés légaux français au format `YYYY-MM-DD`.
 */
export function getFrenchPublicHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) {
    return new Set(cached);
  }

  const easterSunday = getEasterSunday(year);
  const easterMonday = addCalendarDaysLocal(easterSunday, 1);
  const ascensionThursday = addCalendarDaysLocal(easterSunday, 39);
  const whitMonday = addCalendarDaysLocal(easterSunday, 50);

  const holidays = new Set<string>([
    `${year}-01-01`, // Jour de l'an
    toLocalDateKey(easterMonday), // Lundi de Pâques
    `${year}-05-01`, // Fête du Travail
    `${year}-05-08`, // Victoire 1945
    toLocalDateKey(ascensionThursday), // Ascension
    toLocalDateKey(whitMonday), // Lundi de Pentecôte
    `${year}-07-14`, // Fête nationale
    `${year}-08-15`, // Assomption
    `${year}-11-01`, // Toussaint
    `${year}-11-11`, // Armistice 1918
    `${year}-12-25`, // Noël
  ]);

  holidayCache.set(year, holidays);
  return new Set(holidays);
}

export function isFrenchHoliday(date: Date): boolean {
  return getFrenchPublicHolidays(date.getFullYear()).has(toLocalDateKey(date));
}

export function isBusinessDay(date: Date): boolean {
  const dayOfWeek = date.getDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return false;
  }
  return !isFrenchHoliday(date);
}

/**
 * Ajoute (ou retire si négatif) `businessDays` jours ouvrés français en conservant l'heure locale.
 */
export function addBusinessDays(date: Date, businessDays: number): Date {
  const cursor = new Date(date.getTime());
  if (businessDays === 0) {
    return cursor;
  }

  const step = businessDays > 0 ? 1 : -1;
  let remaining = Math.abs(Math.trunc(businessDays));

  while (remaining > 0) {
    cursor.setDate(cursor.getDate() + step);
    if (isBusinessDay(cursor)) {
      remaining -= 1;
    }
  }

  return cursor;
}
