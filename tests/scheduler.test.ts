import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MailMapDB } from '../src/main/db/database';
import {
  addBusinessDays,
  getEasterSunday,
  getFrenchPublicHolidays,
  isBusinessDay,
  isFrenchHoliday,
  toLocalDateKey,
} from '../src/main/scheduler/holidays';
import {
  MAX_JITTER_SECONDS,
  MIN_JITTER_SECONDS,
  computeCatchUpPlan,
  computeNextSlot,
  randomJitterSeconds,
} from '../src/main/scheduler/smartScheduler';

function createDeterministicRng(seed = 42): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('Jours fériés français & jours ouvrés (holidays.ts)', () => {
  it('calcule exactement le dimanche de Pâques (Meeus/Jones/Butcher)', () => {
    expect(toLocalDateKey(getEasterSunday(2024))).toBe('2024-03-31');
    expect(toLocalDateKey(getEasterSunday(2025))).toBe('2025-04-20');
    expect(toLocalDateKey(getEasterSunday(2026))).toBe('2026-04-05');
    expect(toLocalDateKey(getEasterSunday(2027))).toBe('2027-03-28');
  });

  it('retourne les 11 jours fériés français exacts pour 2026', () => {
    const holidays2026 = getFrenchPublicHolidays(2026);
    expect(holidays2026.size).toBe(11);
    expect(holidays2026.has('2026-01-01')).toBe(true); // Jour de l'an
    expect(holidays2026.has('2026-04-06')).toBe(true); // Lundi de Pâques
    expect(holidays2026.has('2026-05-01')).toBe(true); // Fête du Travail
    expect(holidays2026.has('2026-05-08')).toBe(true); // Victoire 1945
    expect(holidays2026.has('2026-05-14')).toBe(true); // Ascension
    expect(holidays2026.has('2026-05-25')).toBe(true); // Lundi de Pentecôte
    expect(holidays2026.has('2026-07-14')).toBe(true); // Fête nationale
    expect(holidays2026.has('2026-08-15')).toBe(true); // Assomption
    expect(holidays2026.has('2026-11-01')).toBe(true); // Toussaint
    expect(holidays2026.has('2026-11-11')).toBe(true); // Armistice
    expect(holidays2026.has('2026-12-25')).toBe(true); // Noël
  });

  it('exclut samedis, dimanches et jours fériés dans isBusinessDay et addBusinessDays', () => {
    const mayFirst = new Date(2026, 4, 1, 9, 0, 0); // Vendredi 1er mai 2026
    const saturday = new Date(2026, 4, 2, 9, 0, 0);
    const sunday = new Date(2026, 4, 3, 9, 0, 0);
    const monday = new Date(2026, 4, 4, 9, 0, 0);

    expect(isFrenchHoliday(mayFirst)).toBe(true);
    expect(isBusinessDay(mayFirst)).toBe(false);
    expect(isBusinessDay(saturday)).toBe(false);
    expect(isBusinessDay(sunday)).toBe(false);
    expect(isBusinessDay(monday)).toBe(true);

    // Jeudi 30 avril 2026 + 1 jour ouvré -> saute le vendredi 1er mai et le week-end -> Lundi 4 mai 2026
    const thuApril30 = new Date(2026, 3, 30, 10, 30, 0);
    const nextBiz = addBusinessDays(thuApril30, 1);
    expect(toLocalDateKey(nextBiz)).toBe('2026-05-04');
    expect(nextBiz.getHours()).toBe(10);
    expect(nextBiz.getMinutes()).toBe(30);
  });
});

describe('Moteur Horaires Intelligents (smartScheduler.ts)', () => {
  let db: MailMapDB;

  beforeEach(() => {
    db = new MailMapDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('refuse le lundi à 08h00 pour le profil bureau_pme et reporte après 10h00', () => {
    const monday8am = new Date(2026, 4, 4, 8, 0, 0); // Lundi 4 mai 2026 à 08h00
    const rng = createDeterministicRng(7);

    const preview = computeNextSlot({
      db,
      profile: 'bureau_pme',
      niche: 'Agence Immo',
      isFollowup: false,
      now: monday8am,
      rng,
    });

    const scheduled = new Date(preview.scheduled_for);
    expect(toLocalDateKey(scheduled)).toBe('2026-05-04');
    expect(scheduled.getHours() * 60 + scheduled.getMinutes()).toBeGreaterThanOrEqual(13 * 60 + 50);
    expect(preview.shifted_reason).toContain('Lundi avant 10h00 interdit');
  });

  it('refuse le vendredi après 15h30 pour bureau_pme et reporte au lundi ouvré suivant après 10h00', () => {
    const fridayLate = new Date(2026, 4, 15, 15, 45, 0); // Vendredi 15 mai 2026 à 15h45
    const rng = createDeterministicRng(11);

    const preview = computeNextSlot({
      db,
      profile: 'bureau_pme',
      isFollowup: false,
      now: fridayLate,
      rng,
    });

    const scheduled = new Date(preview.scheduled_for);
    expect(toLocalDateKey(scheduled)).toBe('2026-05-18'); // Lundi 18 mai
    expect(scheduled.getHours()).toBeGreaterThanOrEqual(10);
    expect(preview.shifted_reason).toContain('Vendredi après 15h30 interdit');
  });

  it('reporte un envoi demandé le dimanche à 23h00 au prochain jour ouvré selon le profil', () => {
    const sundayNight = new Date(2026, 4, 3, 23, 0, 0); // Dimanche 3 mai 2026 à 23h00
    const rng = createDeterministicRng(19);

    const artisanPreview = computeNextSlot({
      db,
      profile: 'artisan_terrain',
      niche: 'Plomberie',
      isFollowup: false,
      now: sundayNight,
      rng,
    });
    const artisanDate = new Date(artisanPreview.scheduled_for);
    expect(toLocalDateKey(artisanDate)).toBe('2026-05-04'); // Lundi, mais pas le matin
    expect(artisanDate.getHours() * 60 + artisanDate.getMinutes()).toBeGreaterThanOrEqual(
      12 * 60 + 20
    );
    expect(artisanDate.getHours() * 60 + artisanDate.getMinutes()).toBeLessThanOrEqual(
      13 * 60 + 30
    );

    const pmePreview = computeNextSlot({
      db,
      profile: 'bureau_pme',
      niche: 'Cabinet Comptable',
      isFollowup: false,
      now: sundayNight,
      rng,
    });
    const pmeDate = new Date(pmePreview.scheduled_for);
    expect(toLocalDateKey(pmeDate)).toBe('2026-05-04');
    expect(pmeDate.getHours()).toBeGreaterThanOrEqual(10);
  });

  it('saute le 1er mai et le Lundi de Pâques (dimanche de Pâques 23h -> mardi matin)', () => {
    const rng = createDeterministicRng(23);

    // Dimanche de Pâques 5 avril 2026 à 23h00 -> Lundi 6 avril est férié -> Mardi 7 avril matin !
    const easterSundayNight = new Date(2026, 3, 5, 23, 0, 0);
    const afterEaster = computeNextSlot({
      db,
      profile: 'bureau_pme',
      isFollowup: false,
      now: easterSundayNight,
      rng,
    });
    const afterEasterDate = new Date(afterEaster.scheduled_for);
    expect(toLocalDateKey(afterEasterDate)).toBe('2026-04-07'); // Mardi 7 avril
    const minsEaster = afterEasterDate.getHours() * 60 + afterEasterDate.getMinutes();
    expect(minsEaster).toBeGreaterThanOrEqual(8 * 60 + 35);
    expect(minsEaster).toBeLessThanOrEqual(9 * 60 + 35);

    // Vendredi 1er mai 2026 à 07h30 -> férié + week-end -> Lundi 4 mai !
    const mayFirstMorning = new Date(2026, 4, 1, 7, 30, 0);
    const afterMayFirst = computeNextSlot({
      db,
      profile: 'artisan_terrain',
      isFollowup: false,
      now: mayFirstMorning,
      rng,
    });
    expect(toLocalDateKey(new Date(afterMayFirst.scheduled_for))).toBe('2026-05-04');
    expect(afterMayFirst.shifted_reason).toContain('férié');
  });

  it('évite le vendredi soir pour les artisans', () => {
    const preview = computeNextSlot({
      db,
      profile: 'artisan_terrain',
      isFollowup: false,
      now: new Date(2026, 4, 15, 14, 0, 0), // Vendredi
      rng: createDeterministicRng(3),
    });
    expect(toLocalDateKey(new Date(preview.scheduled_for))).toBe('2026-05-18'); // Lundi après-midi, pas vendredi 18h
  });

  it('utilise la fenêtre 15h00–16h30 (après service midi) pour les restaurateurs, boulangeries et brasseries', () => {
    const tuesday10am = new Date(2026, 4, 5, 10, 0, 0); // Mardi 5 mai 2026 à 10h00 (après la fenêtre 07h15–08h15)
    const rng = createDeterministicRng(31);

    const restoSlot = computeNextSlot({
      db,
      profile: 'artisan_terrain',
      niche: 'Brasserie & Restaurant traditionnel',
      isFollowup: false,
      now: tuesday10am,
      rng,
    });
    const restoDate = new Date(restoSlot.scheduled_for);
    const restoMins = restoDate.getHours() * 60 + restoDate.getMinutes();
    expect(restoMins).toBeGreaterThanOrEqual(15 * 60);
    expect(restoMins).toBeLessThanOrEqual(16 * 60 + 30);

    const plumberSlot = computeNextSlot({
      db,
      profile: 'artisan_terrain',
      niche: 'Plombier Chauffagiste',
      isFollowup: false,
      now: tuesday10am,
      rng,
    });
    const plumberDate = new Date(plumberSlot.scheduled_for);
    const plumberMins = plumberDate.getHours() * 60 + plumberDate.getMinutes();
    expect(plumberMins).toBeGreaterThanOrEqual(12 * 60 + 20);
    expect(plumberMins).toBeLessThanOrEqual(13 * 60 + 30);
  });

  it('garantit un jitter humain entre 375s (6m15s) et 885s (14m45s) sans collision < 375s', () => {
    expect(randomJitterSeconds(() => 0)).toBe(MIN_JITTER_SECONDS);
    expect(randomJitterSeconds(() => 0.999999)).toBe(MAX_JITTER_SECONDS);

    const rng = createDeterministicRng(101);
    for (let i = 0; i < 200; i += 1) {
      const val = randomJitterSeconds(rng);
      expect(Number.isInteger(val)).toBe(true);
      expect(val).toBeGreaterThanOrEqual(375);
      expect(val).toBeLessThanOrEqual(885);
    }

    // Planifie 4 artisans mardi matin à partir de 06h30 : tous dans la fenêtre 07h15–08h15
    const tuesday630 = new Date(2026, 4, 5, 6, 30, 0);
    const scheduledTimesMs: number[] = [];

    for (let i = 0; i < 4; i += 1) {
      const p = db.createProspect({
        company_name: `Artisan Jitter ${i}`,
        email: `jitter${i}@example.com`,
        schedule_profile: 'artisan_terrain',
      });
      const slot = computeNextSlot({
        db,
        profile: 'artisan_terrain',
        isFollowup: false,
        now: tuesday630,
        rng: () => 0.25, // Jitter déterministe dans la fenêtre A
      });
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'queued',
        subject: 'Sujet',
        body_text: 'Corps',
        scheduled_for: slot.scheduled_for,
      });
      scheduledTimesMs.push(new Date(slot.scheduled_for).getTime());
    }

    for (let i = 1; i < scheduledTimesMs.length; i += 1) {
      const diffSec = (scheduledTimesMs[i] - scheduledTimesMs[i - 1]) / 1000;
      expect(diffSec).toBeGreaterThanOrEqual(375);
      expect(diffSec).toBeLessThanOrEqual(885);
    }
  });

  it('applique les quotas journaliers stricts (15 nouveaux / 10 relances) et bascule le surplus au lendemain ouvré', () => {
    const tuesday6am = new Date(2026, 4, 5, 6, 0, 0); // Mardi 5 mai 2026

    // 15 nouveaux prospects sur mardi (avec rng bas = 375s pour que les 3 fenêtres aient largement la place temporelle)
    for (let i = 1; i <= 15; i += 1) {
      const p = db.createProspect({
        company_name: `Prospect Quota ${i}`,
        email: `quota-new-${i}@example.com`,
        schedule_profile: 'artisan_terrain',
      });
      const slot = computeNextSlot({
        db,
        profile: 'artisan_terrain',
        isFollowup: false,
        now: tuesday6am,
        rng: () => 0,
      });
      expect(toLocalDateKey(new Date(slot.scheduled_for))).toBe('2026-05-05');
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'queued',
        subject: 'Test',
        body_text: 'Corps',
        scheduled_for: slot.scheduled_for,
      });
    }

    // Le 16e nouveau prospect DOIT basculer au mercredi 6 mai 2026 !
    const overflowNew = computeNextSlot({
      db,
      profile: 'artisan_terrain',
      isFollowup: false,
      now: tuesday6am,
      rng: () => 0,
    });
    expect(toLocalDateKey(new Date(overflowNew.scheduled_for))).toBe('2026-05-06');
    expect(overflowNew.shifted_reason).toContain('Quota journalier atteint');

    // Même test pour le quota strict de 10 relances par jour
    for (let j = 1; j <= 10; j += 1) {
      const p = db.createProspect({
        company_name: `Prospect Relance ${j}`,
        email: `quota-fu-${j}@example.com`,
        schedule_profile: 'artisan_terrain',
      });
      const slot = computeNextSlot({
        db,
        profile: 'artisan_terrain',
        isFollowup: true,
        now: tuesday6am,
        rng: () => 0.1,
      });
      expect(toLocalDateKey(new Date(slot.scheduled_for))).toBe('2026-05-05');
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'followup_1',
        state: 'queued',
        subject: 'Re: Test',
        body_text: 'Relance',
        scheduled_for: slot.scheduled_for,
      });
    }

    const overflowFollowup = computeNextSlot({
      db,
      profile: 'artisan_terrain',
      isFollowup: true,
      now: tuesday6am,
      rng: () => 0.1,
    });
    expect(toLocalDateKey(new Date(overflowFollowup.scheduled_for))).toBe('2026-05-06');
  });

  it('rattrape le jour même (now + 5..10 min + jitter) quand le PC se réveille à 10h15 en jour ouvré', () => {
    const rng = createDeterministicRng(55);
    const tuesday840 = new Date(2026, 4, 5, 8, 40, 0);
    const tuesday1015 = new Date(2026, 4, 5, 10, 15, 0);

    const ids: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const p = db.createProspect({
        company_name: `PME Retard Matin ${i}`,
        email: `catchup-morning-${i}@example.com`,
        schedule_profile: 'bureau_pme',
      });
      const m = db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'queued',
        subject: 'Sujet',
        body_text: 'Corps',
        scheduled_for: new Date(tuesday840.getTime() + i * 480_000).toISOString(),
      });
      ids.push(m.id);
    }

    const notice = computeCatchUpPlan(db, tuesday1015, rng);
    expect(notice).not.toBeNull();
    expect(notice!.count).toBe(3);
    expect(notice!.rescheduledIds).toEqual(ids);

    const updatedTimes = ids.map((id) =>
      new Date(db.getMessageById(id)!.scheduled_for!).getTime()
    );

    // Le 1er mail rattrapé part entre 10h20 (now + 5m) et 10h25 (now + 10m) le jour même
    expect(toLocalDateKey(new Date(updatedTimes[0]))).toBe('2026-05-05');
    const firstDelaySec = (updatedTimes[0] - tuesday1015.getTime()) / 1000;
    expect(firstDelaySec).toBeGreaterThanOrEqual(300);
    expect(firstDelaySec).toBeLessThanOrEqual(600);

    // Les suivants sont espacés du jitter humain (375s à 885s) le même jour avant 11h30
    for (let i = 1; i < updatedTimes.length; i += 1) {
      const gapSec = (updatedTimes[i] - updatedTimes[i - 1]) / 1000;
      expect(gapSec).toBeGreaterThanOrEqual(375);
      expect(gapSec).toBeLessThanOrEqual(885);
      expect(toLocalDateKey(new Date(updatedTimes[i]))).toBe('2026-05-05');
    }
  });

  it('reporte au lendemain ouvré matin quand le PC se réveille à 22h30 (hors plage pro)', () => {
    const rng = createDeterministicRng(77);
    const tuesdayMorning = new Date(2026, 4, 5, 8, 45, 0);
    const tuesday2230 = new Date(2026, 4, 5, 22, 30, 0);

    const ids: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const p = db.createProspect({
        company_name: `PME Nuit ${i}`,
        email: `catchup-night-${i}@example.com`,
        schedule_profile: 'bureau_pme',
      });
      const m = db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'queued',
        subject: 'Sujet',
        body_text: 'Corps',
        scheduled_for: new Date(tuesdayMorning.getTime() + i * 500_000).toISOString(),
      });
      ids.push(m.id);
    }

    const notice = computeCatchUpPlan(db, tuesday2230, rng);
    expect(notice).not.toBeNull();
    expect(notice!.count).toBe(4);
    expect(notice!.summary).toContain('4 mails prévus plus tôt ont été décalés à demain');
    expect(notice!.summary).toContain('(PC éteint)');

    for (const id of ids) {
      const msg = db.getMessageById(id)!;
      const d = new Date(msg.scheduled_for!);
      expect(toLocalDateKey(d)).toBe('2026-05-06'); // Mercredi 6 mai matin
      const mins = d.getHours() * 60 + d.getMinutes();
      expect(mins).toBeGreaterThanOrEqual(8 * 60 + 35);
      expect(mins).toBeLessThanOrEqual(9 * 60 + 35);
    }
  });
});
