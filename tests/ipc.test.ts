import { describe, expect, it } from 'vitest';
import { cartoTileUrl } from '../src/main/geo/carto';
import * as v from '../src/main/ipcValidation';

describe('Validation des entrées IPC', () => {
  it('refuse les identifiants non numériques ou non positifs', () => {
    expect(v.id(3)).toBe(3);
    for (const bad of ['3', 0, -1, 1.5, NaN, null, undefined, {}]) {
      expect(() => v.id(bad)).toThrow();
    }
  });

  it('valide les emails et borne les longueurs', () => {
    expect(v.email('  Contact@Exemple.FR ')).toBe('contact@exemple.fr');
    expect(() => v.email('a@b')).toThrow();
    expect(() => v.email('a@exemple.fr\r\nBcc: x@y.fr')).toThrow();
    expect(() => v.str('x'.repeat(11), 'champ', 10)).toThrow();
    expect(() => v.createProspectInput({ company_name: '  ', email: 'a@exemple.fr' })).toThrow();
  });

  it('ne laisse passer que les champs connus d’un prospect', () => {
    expect(v.updateProspectInput({ city: 'Ivry', status: 'won', source: 'demo' })).toEqual({
      city: 'Ivry',
    });
    expect(v.createProspectInput({ company_name: 'A', email: 'a@exemple.fr', id: 9 })).toEqual({
      company_name: 'A',
      email: 'a@exemple.fr',
    });
  });

  it('interdit de dépasser le hard cap 15/10 par les réglages', () => {
    expect(v.settingsPatch({ max_new_per_day: 15, max_followups_per_day: 10 })).toEqual({
      max_new_per_day: 15,
      max_followups_per_day: 10,
    });
    expect(() => v.settingsPatch({ max_new_per_day: 16 })).toThrow();
    expect(() => v.settingsPatch({ max_followups_per_day: 11 })).toThrow();
    expect(() => v.settingsPatch({ dry_run: 'false' })).toThrow();
  });

  it('n’ouvre que des URL http(s)', () => {
    expect(v.httpUrl('https://mail.google.com/')).toBe('https://mail.google.com/');
    for (const bad of ['file:///C:/Windows', 'javascript:alert(1)', 'tel:0102', 'pas une url']) {
      expect(() => v.httpUrl(bad)).toThrow();
    }
  });

  it('valide la clé CARTO et ne l’ajoute qu’aux tuiles attendues', () => {
    expect(v.cartoKey('abc123_DEF-456')).toBe('abc123_DEF-456');
    for (const bad of ['', '   ', 'court', 'abc 123456', 'abc123456\n', 'x'.repeat(501), null, 42]) {
      expect(() => v.cartoKey(bad)).toThrow();
    }
    expect(cartoTileUrl('carto://tiles/12/2074/1409', 'a&b=c#d')).toBe(
      'https://d.basemaps.cartocdn.com/light_all/12/2074/1409@2x.png?key=a%26b%3Dc%23d'
    );
    for (const bad of ['carto://tiles/1/0/0?x=1', 'carto://tiles/../0/0', 'carto://autre/1/0/0']) {
      expect(cartoTileUrl(bad, 'abc123')).toBeNull();
    }
  });

  it('masque les secrets dans les messages d’erreur', () => {
    const out = v.redact('GET ?key=AIzaSECRET Bearer ya29.abc clé monsecret123', ['monsecret123']);
    expect(out).not.toMatch(/AIzaSECRET|ya29\.abc|monsecret123/);
  });
});
