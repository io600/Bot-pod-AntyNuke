import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { mozeUkarac, wybierzKare } from '../src/kara.js';
import { czytajEnv } from '../src/konfig.js';
import { Stan } from '../src/migawki.js';
import { kolejnoscKanalow, kolejnoscRol, pozycjeRol, roleNaMiejscu, wersjeKanalu, wersjeRoli } from '../src/naprawa.js';
import { czasZId } from '../src/narzedzia.js';
import { domyslne, tlumacz } from '../src/teksty.js';
import { akcjaZFormularza, scal } from '../src/ustawienia.js';
import { AKCJE, rozpoznaj, zdecyduj } from '../src/wykrywanie.js';

const przypadki = JSON.parse(readFileSync(new URL('../../wspolne/przypadki.json', import.meta.url), 'utf8'));

const MINUTA = 60_000;
const START = Date.UTC(2026, 0, 1);

const zMinuty = (minuta, numer) => String((BigInt(START + minuta * MINUTA - 1420070400000) << 22n) + BigInt(numer));

const zbierzRole = (lista) =>
  Object.fromEntries(
    lista.map(([id, position, permissions = '0', managed = false]) => [
      id,
      { id, name: `rola ${id}`, position, permissions, managed },
    ]),
  );

const zbierzKanaly = (lista) =>
  Object.fromEntries(
    lista.map(([id, type, parent_id, position]) => [
      id,
      { id, name: `kanal ${id}`, type, position, permission_overwrites: [], ...(parent_id && { parent_id }) },
    ]),
  );

const zbierzOsoby = (osoby) =>
  Object.fromEntries(Object.entries(osoby).map(([id, role]) => [id, { nazwa: `osoba ${id}`, role }]));

const jakoJson = (dane) => JSON.parse(JSON.stringify(dane));

function grupa(klucz, sprawdz) {
  describe(klucz, () => {
    przypadki[klucz].forEach((przypadek, numer) => {
      it(przypadek.nazwa ?? String(numer + 1), () => sprawdz(przypadek));
    });
  });
}

grupa('env', ({ tekst, wynik }) => assert.deepEqual(czytajEnv(tekst), wynik));

grupa('formularz', ({ pola: [limit, minuty, kara], wynik }) => {
  assert.deepEqual(akcjaZFormularza({ limit, minuty, kara }), wynik);
});

grupa('ustawienia', ({ zapisane, zmiany }) => {
  if (!zmiany) return assert.throws(() => scal(zapisane), TypeError);
  const oczekiwane = { ...domyslne, ...zmiany, akcje: { ...domyslne.akcje, ...zmiany.akcje } };
  return assert.deepEqual(scal(zapisane), oczekiwane);
});

grupa('rozpoznaj', ({ wpis, wynik, od_razu = false }) => {
  const role = zbierzRole([
    ['1', 1],
    ['2', 2, '8'],
    ['3', 3],
  ]);
  const rozpoznane = rozpoznaj({ id: '1', ...wpis }, role, ['3']);
  assert.equal(rozpoznane?.klucz ?? null, wynik);
  assert.equal(rozpoznane?.odRazu ?? false, od_razu);
});

grupa('decyzje', ({ ustawienia, ukarani = {}, trwa = [], od = 0, wpisy, wynik }) => {
  const role = zbierzRole([
    ['101', 1, '8'],
    ['102', 2],
  ]);
  const osoby = zbierzOsoby({ 4: ['102'], 5: ['101'], 10: ['101'], 11: ['101'] });
  osoby[5].bot = true;
  const serwer = {
    stan: new Stan({ wlasciciel: '1', od: START + od * MINUTA, role, osoby }),
    ustawienia: scal({ whitelist: { osoby: ['3'], role: ['102'] }, ...ustawienia }),
    historia: new Map(),
    trwa: new Set(trwa),
    ukarani: new Map(Object.entries(ukarani).map(([id, minuta]) => [id, START + minuta * MINUTA])),
  };
  const decyzje = wpisy.map(([minuta, action_type, user_id, target_id = null, changes = []], numer) => {
    const id = zMinuty(minuta, numer);
    const decyzja = zdecyduj(serwer, { id, action_type, user_id, target_id, changes }, '2');
    if (decyzja) assert.deepEqual([decyzja.sprawca, decyzja.kiedy], [user_id, czasZId(id)]);
    return decyzja && [decyzja.klucz, decyzja.ile];
  });
  assert.deepEqual(decyzje, wynik);
});

grupa('kary', ({ role, ja, sprawca, bot, wybrana, wynik, za_nisko = false }) => {
  const osoby = zbierzOsoby({ 1: ja, 2: sprawca });
  if (bot) osoby[2].bot = true;
  const stan = new Stan({ role: zbierzRole(role), osoby });
  const { kara, zostaja } = wybierzKare(stan, '1', '2', wybrana);
  assert.deepEqual([kara, zostaja], wynik);
  assert.equal(mozeUkarac(stan, '1', '2'), !za_nisko);
});

grupa('kolejnosc_rol', ({ role, kolejnosc, zamienniki, odtworzone, wynik }) => {
  const stan = new Stan({ role: zbierzRole(role), kolejnosc, zamienniki });
  const nowa = kolejnoscRol(stan, ['9']);
  const pozycje = pozycjeRol(stan, nowa, stan.role[9].position, odtworzone);
  assert.deepEqual(nowa, wynik.kolejnosc);
  assert.equal(roleNaMiejscu(stan, nowa), wynik.na_miejscu);
  assert.deepEqual(
    pozycje.map(({ id, position }) => [id, position]),
    wynik.pozycje,
  );
});

grupa('kolejnosc_kanalow', ({ kanaly, odtworzone, wynik }) => {
  const stan = new Stan({ kanaly: zbierzKanaly(kanaly) });
  const lista = odtworzone.map(([id, dawneId, position]) => ({ id, dawneId, position }));
  assert.deepEqual(
    kolejnoscKanalow(stan, lista).map(({ id, position }) => [id, position]),
    wynik,
  );
});

grupa('wersje_kanalu', ({ kanal: { id: _, ...cialo }, wynik }) => assert.deepEqual(wersjeKanalu(cialo), wynik));

grupa('wersje_roli', ({ rola, wynik }) => assert.deepEqual(wersjeRoli(rola), wynik));

grupa('stan', ({ role = [], kanaly = [], osoby = {}, kroki, ...oczekiwane }) => {
  const stan = new Stan({ role: zbierzRole(role), kanaly: zbierzKanaly(kanaly), osoby: zbierzOsoby(osoby) });
  const czynnosci = {
    zapisz_kanal: (kanal) => stan.zapiszKanal(kanal, START),
    usun_kanal: (id) => stan.usunKanal(id, START),
    zapisz_role: (rola) => stan.zapiszRole(rola),
    usun_role: (id) => stan.usunRole(id, START),
    zapisz_osobe: (osoba) => stan.zapiszOsobe(osoba, START),
  };
  for (const [czynnosc, dane] of kroki) czynnosci[czynnosc](dane);

  const { usuniete } = jakoJson(stan);
  const zKopii = (kopie, pole) => Object.fromEntries(Object.entries(kopie).map(([id, kopia]) => [id, pole(kopia)]));
  const wynik = {
    kolejnosc: stan.kolejnosc,
    osoby_roli: zKopii(usuniete.role, (kopia) => kopia.osoby.sort()),
    dzieci: zKopii(usuniete.kanaly, (kopia) => kopia.dzieci.sort()),
    kategorie: zKopii(usuniete.kanaly, (kopia) => kopia.dane.parent_id ?? null),
  };
  for (const [pole, wartosc] of Object.entries(oczekiwane)) {
    if (pole !== 'nazwa') assert.deepEqual(wynik[pole], wartosc);
  }
});

grupa('czas', ({ id, ms }) => assert.equal(czasZId(id), ms));

describe('teksty', () => {
  const slowniki = ['pl', 'en'].map((jezyk) =>
    JSON.parse(readFileSync(new URL(`../../wspolne/${jezyk}.json`, import.meta.url), 'utf8')),
  );

  it('oba języki mają te same klucze i pola', () => {
    const pola = (slownik) =>
      Object.entries(slownik).map(([klucz, tekst]) => [klucz, [...tekst.matchAll(/\{\w+\}/g)].map(String).sort()]);
    const [pl, en] = slowniki.map(pola);
    assert.deepEqual(en, pl);
  });

  it('każda akcja ma nazwę i ustawienia', () => {
    assert.deepEqual(Object.keys(domyslne.akcje), AKCJE);
    for (const klucz of AKCJE) assert.ok(tlumacz('pl')(`akcja.${klucz}`));
  });
});
