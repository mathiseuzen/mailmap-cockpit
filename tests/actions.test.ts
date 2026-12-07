import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as actions from '../src/main/actions';
import { MailMapDB } from '../src/main/db/database';
import { seedDemoData } from '../src/main/db/seed';

describe('Garde-fous des commandes IPC', () => {
  let db: MailMapDB;
  const hook = 'Vos verrières rue Thorez.';
  const initial = (prospect_id: number) => ({
    prospect_id,
    subject: 'Question',
    body_text: `Bonjour,\n${hook}`,
    custom_hook_used: hook,
  });

  beforeEach(() => {
    db = new MailMapDB(':memory:');
  });
  afterEach(() => db.close());

  it('exige une accroche et refuse un second premier mail', () => {
    const p = db.createProspect({ company_name: 'A', email: 'a@exemple.fr' });
    expect(() => actions.scheduleInitial(db, { ...initial(p.id), custom_hook_used: 'court' })).toThrow();
    actions.scheduleInitial(db, initial(p.id));
    expect(() => actions.scheduleInitial(db, initial(p.id))).toThrow();
  });

  it('annule la file de démonstration au passage en mode Réel', () => {
    seedDemoData(db);
    expect(db.listQueuedMessages().length).toBeGreaterThan(0);
    actions.applySettings(db, { dry_run: false });
    expect(db.listQueuedMessages()).toHaveLength(0);
    const demo = db.listProspects().find((p) => p.status === 'draft')!;
    expect(() => actions.scheduleInitial(db, initial(demo.id))).toThrow(/démonstration/);
  });
});
