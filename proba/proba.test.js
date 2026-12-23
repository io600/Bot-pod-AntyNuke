import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  ButtonStyle,
  ComponentType,
  InteractionResponseType,
  InteractionType,
  PermissionFlagsBits as P,
} from 'discord-api-types/v10';
import { Discord, nowyId } from './atrapa.js';
import { obraz, uklad, zbudujSwiat } from './swiat.js';
import { cisza, czekaj, doczekaj, NAPRAWA_PO, nowyFolder, uruchom, WERSJE, wykonaj } from './uruchom.js';

const AKCJE = [
  'kasowanie_kanalow',
  'tworzenie_kanalow',
  'kasowanie_rol',
  'tworzenie_rol',
  'bany',
  'kicki',
  'prune',
  'przerwy',
  'dodanie_bota',
  'webhooki',
  'uprawnienia',
  'vanity',
];

const wszystkieAkcje = (akcja, wyjatki = {}) =>
  Object.fromEntries(
    AKCJE.map((klucz) => [klucz, { minuty: 10, limit: 50, kara: 'kick', ...akcja, ...wyjatki[klucz] }]),
  );

const plikUstawien = (folder, serwer) => join(folder, 'dane', 'ustawienia', `${serwer}.json`);

function zapiszUstawienia(folder, serwer, ustawienia) {
  mkdirSync(join(folder, 'dane', 'ustawienia'), { recursive: true });
  writeFileSync(plikUstawien(folder, serwer), JSON.stringify(ustawienia));
}

const czytajUstawienia = (folder, serwer) => JSON.parse(readFileSync(plikUstawien(folder, serwer), 'utf8'));

const tekstyWiadomosci = ({ cialo }) =>
  cialo.components.flatMap((pudelko) => pudelko.components.map((element) => element.content ?? '')).join('\n');

const wedlugNazwy = (lista, ...bezNich) => lista.filter(({ name }) => !bezNich.includes(name));

const kary = (discord) =>
  discord.zadania
    .filter(({ metoda, sciezka }) => /^(PUT|DELETE) .*(bans|members)\/\d+$/.test(`${metoda} ${sciezka}`))
    .map(({ metoda, sciezka }) => discord.podpisz(`${metoda} ${sciezka.split('/').slice(3).join('/')}`));

const wyniki = {};

function scenariusz(nazwa, opcje, praca) {
  wyniki[nazwa] = {};
  for (const wersja of WERSJE) {
    it(`${wersja}: ${nazwa}`, async () => {
      const discord = await new Discord(opcje).start();
      const boty = [];
      try {
        const folder = nowyFolder();
        const swiat = zbudujSwiat(discord, opcje);
        const ustawienia = opcje.ustawienia?.(swiat);
        if (ustawienia) zapiszUstawienia(folder, swiat.serwer.id, ustawienia);
        const start = (inna = wersja, dodatki = {}) => {
          const bot = uruchom(inna, discord, { folder, ...dodatki });
          boty.push(bot);
          return bot;
        };
        const bot = start();
        if (!opcje.bezStartu) {
          await bot.gotowy();
          await cisza(discord, 150);
        }
        const wynik = await praca({ ...swiat, wersja, discord, bot, start, folder, przed: obraz(discord) });
        assert.deepEqual(discord.bledy, []);
        const naZewnatrz = {
          obraz: obraz(discord),
          wiadomosci: discord.wiadomosci.map((w) => discord.podpisz([w.kanal, w.cialo])).sort(),
          ...wynik,
        };
        wyniki[nazwa][wersja] = JSON.parse(discord.podpisz(naZewnatrz));
      } catch (blad) {
        blad.message += `\n\nWyjście bota:\n${boty.map((bot) => bot.wyjscie).join('\n---\n')}`;
        throw blad;
      } finally {
        await Promise.all(boty.map((bot) => bot.zatrzymaj('SIGKILL')));
        await discord.stop();
      }
    });
  }
}

function bezKolejnosci(wartosc) {
  if (Array.isArray(wartosc)) return wartosc.map(bezKolejnosci).sort((a, b) => (String(a) < String(b) ? -1 : 1));
  if (!wartosc || typeof wartosc !== 'object') return wartosc;
  return JSON.stringify(
    Object.entries(wartosc)
      .map(([klucz, pole]) => [klucz, bezKolejnosci(pole)])
      .sort(),
  );
}

const zadania = (discord) =>
  discord.zadania
    .filter(({ sciezka }) => !sciezka.startsWith('/gateway'))
    .map(({ metoda, sciezka, cialo, powod }) => {
      const podpisane = cialo && bezKolejnosci(JSON.parse(discord.podpisz(cialo)));
      return discord.podpisz([metoda, sciezka, podpisane ?? null, powod ?? null]);
    })
    .sort();

function interakcja(discord, kto, dane) {
  const id = nowyId();
  discord.wyslij('INTERACTION_CREATE', {
    id,
    application_id: discord.bot,
    token: `token-${id}`,
    version: 1,
    guild_id: discord.serwer.id,
    channel_id: [...discord.serwer.kanaly.keys()].at(-1),
    member: { ...discord.serwer.osoby.get(kto), permissions: '0' },
    locale: 'pl',
    guild_locale: 'pl',
    entitlements: [],
    authorizing_integration_owners: { 0: discord.serwer.id },
    context: 0,
    attachment_size_limit: 10_485_760,
    app_permissions: '8',
    ...dane,
  });
  return id;
}

async function odpowiedz(discord, kto, dane) {
  const id = interakcja(discord, kto, dane);
  await doczekaj('odpowiedź na interakcję', () => discord.odpowiedzi.some((o) => o.id === id));
  return discord.odpowiedzi.find((o) => o.id === id).cialo;
}

const komenda = { type: InteractionType.ApplicationCommand, data: { id: '1', name: 'antynuke', type: 1 } };

const klikniecie = (custom_id, component_type, values) => ({
  type: InteractionType.MessageComponent,
  data: { custom_id, component_type, ...(values && { values }) },
  message: { id: '1', channel_id: '1' },
});

const okno = (klucz, { limit, minuty, kara }) => ({
  type: InteractionType.ModalSubmit,
  data: {
    custom_id: `an:okno:${klucz}`,
    components: [
      { type: ComponentType.Label, component: { type: ComponentType.TextInput, custom_id: 'limit', value: limit } },
      { type: ComponentType.Label, component: { type: ComponentType.TextInput, custom_id: 'minuty', value: minuty } },
      { type: ComponentType.Label, component: { type: ComponentType.StringSelect, custom_id: 'kara', values: [kara] } },
    ],
  },
});

const szybkiNuke = ({ discord: d, osoby: { sprawca: k }, kanaly, role }) => [
  () => d.skasujKanal(k, kanaly.sklep),
  () => d.skasujKanal(k, kanaly.regulamin),
  () => d.skasujRole(k, role.support),
  () => d.skasujKanal(k, kanaly.zespolCzat),
  () => d.skasujKanal(k, kanaly.oferty),
  () => d.skasujKanal(k, kanaly.ticket),
  () => d.skasujRole(k, role.klient),
  () => d.skasujKanal(k, kanaly.glosowy),
  ...Array.from({ length: 8 }, (_, i) => () => d.zalozKanal(k, { name: `nuked-${i}`, type: 0 })),
];

describe('scenariusze', { concurrency: 6 }, () => {
  for (const skutkiPrzedKasowaniem of [false, true]) {
    const kolejnosc = skutkiPrzedKasowaniem ? 'skutki przed skasowaniem' : 'skutki po skasowaniu';

    scenariusz(
      `pełny nuke wraca do stanu sprzed ataku, ${kolejnosc}`,
      {
        skutkiPrzedKasowaniem,
        ustawienia: ({ role, kanaly }) => ({
          kanal_logow: kanaly.logi,
          whitelist: { osoby: [], role: [role.zaufany] },
          akcje: wszystkieAkcje({}, { vanity: { limit: 1 } }),
        }),
      },
      async ({ discord: d, osoby: o, kanaly, role, serwer, folder, przed }) => {
        const k = o.sprawca;
        let hacked;
        let psuja;
        const odmowy = await wykonaj([
          () => d.zmienRole(k, role.klient, { permissions: String(P.Administrator) }),
          () => d.zmienRole(k, serwer.id, { permissions: String(P.Administrator) }),
          () => d.nadajRole(k, o.bartek, role.moderator),
          () => d.zmienOsobe(k, o.ania, { communication_disabled_until: new Date(Date.now() + 6e5).toISOString() }),
          () => d.skasujKanal(k, kanaly.sklep),
          () => d.skasujKanal(k, kanaly.oferty),
          () => d.skasujKanal(k, kanaly.glosowy),
          () => d.skasujKanal(k, kanaly.regulamin),
          () => d.skasujRole(k, role.support),
          () => d.skasujKanal(k, kanaly.ticket),
          () => d.skasujKanal(k, kanaly.logi),
          () => d.skasujRole(k, role.stalyKlient),
          () => d.skasujRole(k, role.zaufany),
          () => d.skasujRole(k, role.klient),
          () => (hacked = d.zalozKanal(k, { name: 'HACKED', type: 4 }).id),
          () => d.zmienKanal(k, kanaly.zespolCzat, { parent_id: hacked }),
          () => d.skasujKanal(k, kanaly.zespolCzat),
          () => d.zalozKanal(k, { name: 'nuked', type: 0, parent_id: hacked }),
          () => d.skasujKanal(k, d.zalozKanal(k, { name: 'na-chwile', type: 0 }).id),
          () => d.zalozRole(k, { name: 'nuked' }),
          () => d.skasujRole(k, d.zalozRole(k, { name: 'na-chwile' }).id),
          () => d.zalozWebhook(k, kanaly.opinie, 'spam'),
          () => (psuja = d.wejdzBot(k, 'psuja')),
          () => d.zbanuj(k, o.celina),
          () => d.wyrzuc(k, o.nowy),
          () => d.zmienVanity(k, 'przejete'),
        ]);
        assert.equal(odmowy, 0);
        await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
        await cisza(d);

        const po = obraz(d);
        assert.deepEqual(po.role, przed.role);
        const przeniesiony = (kanaly) =>
          kanaly.map((kanal) => (kanal.name === 'zespol-czat' ? { ...kanal, kategoria: null } : kanal));
        assert.deepEqual(po.kanaly, przeniesiony(przed.kanaly));
        assert.deepEqual(po.osoby, wedlugNazwy(przed.osoby, 'sprawca', 'celina', 'nowy'));
        assert.deepEqual(po.bany, [psuja]);
        assert.deepEqual(po.webhooki, []);

        const pv = d.wiadomosci.filter((w) => w.kanal === `9${o.wlasciciel}`);
        const logi = d.wiadomosci.filter((w) => w.kanal !== `9${o.wlasciciel}`);
        assert.equal(pv.length, 1);
        assert.equal(logi.length, 1);
        assert.equal(serwer.kanaly.get(logi[0].kanal).name, 'logi');
        assert.deepEqual(logi[0].cialo, pv[0].cialo);
        const raport = tekstyWiadomosci(pv[0]);
        for (const linia of [
          '## Atak zatrzymany',
          '**Za co:** Zmiana adresu serwera (vanity), 1 w 10 min',
          '**Usunięte po sprawcy:** kanały 2, role 1, webhooki 1, boty 1',
          '**Odtworzone:** kanały 7, role 4, role oddane osobom 4',
          '**Cofnięte:** bany 1, przerwy 1, uprawnienia 2',
          '**Wyrzucone osoby:** 1.',
          '**Poprzedni adres serwera:** discord.gg/testowy.',
        ]) {
          assert.ok(raport.includes(linia), `brak „${linia}” w:\n${raport}`);
        }
        assert.ok(!raport.includes('Nie udało się'), raport);

        const { whitelist, kanal_logow } = czytajUstawienia(folder, serwer.id);
        assert.deepEqual(
          whitelist.role.map((id) => serwer.role.get(id)?.name),
          ['Zaufany'],
        );
        assert.equal(kanal_logow, logi[0].kanal);
        return { zadania: zadania(d) };
      },
    );

    scenariusz(
      `szybki atak przy domyślnych ustawieniach, ${kolejnosc}`,
      { skutkiPrzedKasowaniem },
      async (wszystko) => {
        const { discord: d, przed } = wszystko;
        await wykonaj(szybkiNuke(wszystko), 0);
        await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
        await cisza(d);
        const oczekiwany = { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') };
        assert.deepEqual(obraz(d), oczekiwany);
        assert.deepEqual(kary(d), ['"DELETE members/[osoba sprawca]"']);
        return { wiadomosci: d.wiadomosci.length };
      },
    );
  }

  scenariusz(
    'właściciel, osoba i rola z listy bez kar mogą wszystko',
    {
      ustawienia: ({ osoby, role }) => ({ whitelist: { osoby: [osoby.sprawca], role: [role.zaufany] } }),
    },
    async ({ discord: d, osoby: o, kanaly, role }) => {
      d.nadajRole(o.wlasciciel, o.admin, role.zaufany);
      await cisza(d, 150);
      const przedtem = d.zadania.length;
      await wykonaj([
        () => d.skasujKanal(o.wlasciciel, kanaly.sklep),
        () => d.skasujKanal(o.wlasciciel, kanaly.oferty),
        () => d.skasujKanal(o.wlasciciel, kanaly.opinie),
        () => d.skasujKanal(o.wlasciciel, kanaly.glosowy),
        () => d.skasujKanal(o.sprawca, kanaly.regulamin),
        () => d.skasujKanal(o.sprawca, kanaly.ogloszenia),
        () => d.skasujKanal(o.sprawca, kanaly.info),
        () => d.nadajRole(o.sprawca, o.bartek, role.zaufany),
        () => d.skasujRole(o.admin, role.klient),
        () => d.skasujRole(o.admin, role.stalyKlient),
        () => d.skasujRole(o.admin, role.support),
        () => d.zmienVanity(o.admin, 'nowy'),
      ]);
      await cisza(d);
      assert.equal(d.zadania.length, przedtem);
    },
  );

  scenariusz('rola bota za nisko', { rolaBotaNisko: true }, async (wszystko) => {
    const { discord: d, osoby: o, kanaly, przed } = wszystko;
    await wykonaj([
      () => d.skasujKanal(o.sprawca, kanaly.regulamin),
      () => d.skasujKanal(o.sprawca, kanaly.ticket),
      () => d.skasujKanal(o.sprawca, kanaly.opinie),
    ]);
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(obraz(d), przed);
    assert.deepEqual([...new Set(kary(d))], ['"DELETE members/[osoba sprawca]"']);
    const raport = tekstyWiadomosci(d.wiadomosci[0]);
    assert.match(raport, /Kara nie przeszła, sprawca dalej jest na serwerze/);
    assert.match(raport, /rola bota stoi niżej niż rola sprawcy/);
    return { zadania: zadania(d) };
  });

  scenariusz('dziwne wpisy w rejestrze nie wyłączają ochrony', {}, async ({ discord: d, osoby: o, kanaly, przed }) => {
    const wpis = (dane) => d.wyslij('GUILD_AUDIT_LOG_ENTRY_CREATE', { guild_id: d.serwer.id, id: nowyId(), ...dane });
    wpis({ action_type: 9999, user_id: o.sprawca, target_id: null, changes: 'tekst', options: 7 });
    wpis({ action_type: 12, user_id: null, target_id: kanaly.logi });
    wpis({ action_type: 24, user_id: o.sprawca, target_id: o.ania, changes: [{ key: 'nowe', new_value: { a: [1] } }] });
    wpis({ action_type: 31, user_id: o.sprawca, target_id: '1', changes: [{ key: 'permissions', new_value: 'abc' }] });
    wpis({ action_type: 25, user_id: o.sprawca, target_id: o.ania, changes: [{ key: '$add', new_value: 5 }] });
    wpis({ action_type: 1, user_id: o.sprawca, target_id: d.serwer.id, changes: null });
    for (const kanal of [kanaly.regulamin, kanaly.opinie, kanaly.ticket]) {
      const dane = d.serwer.kanaly.get(kanal);
      d.serwer.kanaly.delete(kanal);
      d.wyslij('CHANNEL_DELETE', dane);
      wpis({
        action_type: 12,
        user_id: o.sprawca,
        target_id: kanal,
        nowe_pole: { cos: true },
        options: [1, 2],
        changes: [
          { key: 'name', old_value: { nagle: 'obiekt' } },
          { key: 'type', old_value: 'zero' },
          { klucz: 'bez key' },
          'tekst',
        ],
      });
      await czekaj(5);
    }
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
  });

  scenariusz('bot ubity w trakcie ataku kończy robotę po starcie', {}, async (wszystko) => {
    const { discord: d, osoby: o, kanaly, role, przed, bot, start } = wszystko;
    await wykonaj([() => d.skasujKanal(o.sprawca, kanaly.regulamin), () => d.skasujRole(o.sprawca, role.klient)]);
    await bot.zatrzymaj('SIGKILL');
    await wykonaj([
      () => d.skasujKanal(o.sprawca, kanaly.sklep),
      () => d.skasujKanal(o.sprawca, kanaly.opinie),
      () => d.skasujRole(o.sprawca, role.support),
      () => d.zalozKanal(o.sprawca, { name: 'nuked', type: 0 }),
    ]);
    await start().gotowy();
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
  });

  scenariusz('bot ubity w trakcie naprawy nie robi niczego podwójnie', {}, async (wszystko) => {
    const { discord: d, przed, bot, start } = wszystko;
    await wykonaj(szybkiNuke(wszystko), 2);
    const nowe = () =>
      d.zadania.filter((z) => z.metoda === 'POST' && /guilds.*(channels|roles)$/.test(z.sciezka)).length;
    await doczekaj('początek naprawy', () => nowe() >= 2);
    await bot.zatrzymaj('SIGKILL');
    await start().gotowy();
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    const po = obraz(d);
    const oczekiwany = { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') };
    assert.deepEqual(
      po.kanaly.map(({ name }) => name),
      oczekiwany.kanaly.map(({ name }) => name),
    );
    assert.deepEqual(po.role.map(({ name }) => name).sort(), oczekiwany.role.map(({ name }) => name).sort());
    return { obraz: null, wiadomosci: null };
  });

  if (WERSJE.length === 2) {
    scenariusz('dane jednej wersji przejmuje druga', {}, async (wszystko) => {
      const { discord: d, osoby: o, kanaly, role, wersja, przed, bot, start } = wszystko;
      const druga = WERSJE.find((inna) => inna !== wersja);
      await odpowiedz(d, o.wlasciciel, klikniecie('an:logi', ComponentType.ChannelSelect, [kanaly.logi]));
      await odpowiedz(d, o.wlasciciel, okno('bany', { limit: '7', minuty: '20', kara: 'role' }));
      await wykonaj([() => d.skasujKanal(o.sprawca, kanaly.regulamin), () => d.skasujRole(o.sprawca, role.klient)]);
      await bot.zatrzymaj();
      await wykonaj([
        () => d.skasujKanal(o.sprawca, kanaly.sklep),
        () => d.skasujKanal(o.sprawca, kanaly.opinie),
        () => d.skasujRole(o.sprawca, role.support),
      ]);
      await start(druga).gotowy();
      await doczekaj('raport', () => d.wiadomosci.filter((w) => w.zmian).length === 2);
      await cisza(d);
      assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
      const { data } = await odpowiedz(d, o.wlasciciel, komenda);
      const panel = JSON.stringify(data);
      assert.match(panel, /7 razy w 20 min · zabranie ról/);
      assert.ok(panel.includes(kanaly.logi));
    });
  }

  scenariusz(
    'rola bez kar nadana samemu sobie nie chroni',
    { ustawienia: ({ role }) => ({ whitelist: { osoby: [], role: [role.zaufany] } }) },
    async ({ discord: d, osoby: o, kanaly, role, przed }) => {
      d.nadajRole(o.sprawca, o.sprawca, role.zaufany);
      d.skasujKanal(o.sprawca, kanaly.regulamin);
      d.skasujKanal(o.sprawca, kanaly.opinie);
      await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
      await cisza(d);
      assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
      assert.match(tekstyWiadomosci(d.wiadomosci[0]), /Nadawanie groźnych uprawnień/);
    },
  );

  scenariusz('bot od ticketów robi swoje, a cudzych kanałów nie skasuje', {}, async (wszystko) => {
    const { discord: d, osoby: o, kanaly, przed } = wszystko;
    const nazwa = (i) => ({ name: `ticket-${i}`, type: 0 });
    const tickety = [];
    await wykonaj(Array.from({ length: 6 }, (_, i) => () => tickety.push(d.zalozKanal(o.tickety, nazwa(i)).id)));
    await wykonaj(tickety.map((id) => () => d.skasujKanal(o.tickety, id)));
    await cisza(d);
    assert.deepEqual(kary(d), []);
    assert.equal(d.wiadomosci.length, 0);
    await wykonaj([kanaly.regulamin, kanaly.opinie, kanaly.ticket].map((id) => () => d.skasujKanal(o.tickety, id)));
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(kary(d), ['"DELETE members/[osoba tickety]"']);
    assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'tickety') });
  });

  scenariusz('dodany bot wylatuje od razu razem ze sprawcą', {}, async ({ discord: d, osoby: o, przed }) => {
    const kiedy = Date.now();
    const psuja = d.wejdzBot(o.sprawca, 'psuja');
    await doczekaj('kary', () => kary(d).length === 2);
    assert.ok(Date.now() - kiedy < NAPRAWA_PO);
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(kary(d).sort(), ['"DELETE members/[osoba sprawca]"', '"PUT bans/[osoba psuja]"']);
    assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca'), bany: [psuja] });
    assert.ok(d.zadania.some((z) => z.powod === 'Anty-nuke: Dodanie bota'));
    return { zadania: zadania(d) };
  });

  scenariusz('czystka członków zatrzymana od razu', {}, async ({ discord: d, osoby: o }) => {
    d.wyczysc(o.sprawca, [o.nowy, o.bartek]);
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.match(tekstyWiadomosci(d.wiadomosci[0]), /\*\*Wyrzucone osoby:\*\* 2\./);
    assert.deepEqual(kary(d), ['"DELETE members/[osoba sprawca]"']);
  });

  for (const [kara, oczekiwane] of [
    ['ban', ['"PUT bans/[osoba sprawca]"']],
    ['role', []],
  ]) {
    scenariusz(
      `kara „${kara}”`,
      { ustawienia: () => ({ akcje: wszystkieAkcje({ kara, limit: 2 }) }) },
      async ({ discord: d, osoby: o, kanaly, przed }) => {
        await wykonaj([kanaly.regulamin, kanaly.opinie].map((id) => () => d.skasujKanal(o.sprawca, id)));
        await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
        await cisza(d);
        assert.deepEqual(kary(d), oczekiwane);
        const po = obraz(d);
        assert.deepEqual(po.kanaly, przed.kanaly);
        const sprawca = po.osoby.find((osoba) => osoba.name === 'sprawca');
        assert.deepEqual(sprawca, kara === 'role' ? { name: 'sprawca', role: [], przerwa: null } : undefined);
        return { zadania: zadania(d) };
      },
    );
  }

  scenariusz(
    'zabranie ról botowi zamienia się w kicka',
    { ustawienia: () => ({ akcje: wszystkieAkcje({ kara: 'role', limit: 2 }) }) },
    async ({ discord: d, osoby: o, kanaly }) => {
      await wykonaj([kanaly.regulamin, kanaly.opinie].map((id) => () => d.skasujKanal(o.tickety, id)));
      await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
      await cisza(d);
      assert.deepEqual(kary(d), ['"DELETE members/[osoba tickety]"']);
      assert.match(tekstyWiadomosci(d.wiadomosci[0]), /\*\*Kara:\*\* kick/);
    },
  );

  scenariusz(
    'tylko log niczego nie rusza',
    { ustawienia: ({ kanaly }) => ({ kanal_logow: kanaly.logi, akcje: wszystkieAkcje({ kara: 'log', limit: 2 }) }) },
    async ({ discord: d, osoby: o, kanaly, przed }) => {
      await wykonaj([kanaly.regulamin, kanaly.opinie, kanaly.ticket].map((id) => () => d.skasujKanal(o.sprawca, id)));
      await doczekaj('raport', () => d.wiadomosci.length === 2);
      await cisza(d);
      assert.equal(d.serwer.kanaly.size, przed.kanaly.length - 3);
      assert.deepEqual(kary(d), []);
      assert.match(tekstyWiadomosci(d.wiadomosci[0]), /Podejrzane ruchy/);
      return { zadania: zadania(d) };
    },
  );

  scenariusz(
    'akcja, której bot nie pilnuje',
    { ustawienia: () => ({ akcje: wszystkieAkcje({ kara: 'brak', limit: 1 }) }) },
    async ({ discord: d, osoby: o, kanaly }) => {
      const przedtem = d.zadania.length;
      await wykonaj([kanaly.regulamin, kanaly.opinie].map((id) => () => d.skasujKanal(o.sprawca, id)));
      await cisza(d);
      assert.equal(d.zadania.length, przedtem);
    },
  );

  scenariusz('dwóch sprawców naraz', {}, async ({ discord: d, osoby: o, kanaly, role, przed }) => {
    await wykonaj([
      () => d.skasujKanal(o.sprawca, kanaly.regulamin),
      () => d.skasujKanal(o.admin, kanaly.sklep),
      () => d.skasujRole(o.sprawca, role.klient),
      () => d.skasujKanal(o.admin, kanaly.opinie),
      () => d.skasujKanal(o.sprawca, kanaly.ticket),
      () => d.skasujRole(o.admin, role.support),
      () => d.skasujKanal(o.sprawca, kanaly.ogloszenia),
      () => d.skasujKanal(o.admin, kanaly.oferty),
    ]);
    await doczekaj('raporty', () => d.wiadomosci.filter((w) => w.zmian).length === 2);
    await cisza(d);
    assert.deepEqual(kary(d).sort(), ['"DELETE members/[osoba admin]"', '"DELETE members/[osoba sprawca]"']);
    assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca', 'admin') });
  });

  scenariusz('zerwane połączenie nie gubi ataku', {}, async ({ discord: d, osoby: o, kanaly, role, przed }) => {
    await wykonaj([() => d.skasujKanal(o.sprawca, kanaly.regulamin)]);
    await czekaj(100);
    d.zerwijSesje();
    await wykonaj([
      () => d.skasujKanal(o.sprawca, kanaly.sklep),
      () => d.skasujRole(o.sprawca, role.klient),
      () => d.skasujKanal(o.sprawca, kanaly.opinie),
    ]);
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
  });

  scenariusz(
    'Discord każe zwolnić, ma chwilową awarię i zrywa połączenia',
    {
      przeszkody: [
        [/^DELETE .*\/members\/\d+$/, 502, { ile: 5 }],
        [/^POST \/guilds\//, 502],
        [/^POST \/guilds\//, 0],
        [/^POST \/guilds\//, 429, { ile: 2 }],
        [/^PATCH \/guilds\//, 0],
      ],
    },
    async (wszystko) => {
      const { discord: d, przed } = wszystko;
      await wykonaj(szybkiNuke(wszystko), 0);
      await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian), 30_000);
      await cisza(d);
      assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
      return { wiadomosci: null };
    },
  );

  scenariusz(
    'awaria Discorda przy starcie nie wyłącza ochrony',
    {
      bezStartu: true,
      przeszkody: [
        [/gateway\/bot$/, 502, { ile: 2 }],
        [/^GET .*\/members$/, 502, { ile: 6 }],
        [/^PUT .*\/commands$/, 502, { ile: 6 }],
      ],
    },
    async (wszystko) => {
      const { discord: d, bot, przed } = wszystko;
      await doczekaj('gotowość', () => /ochrona gotowa/.test(bot.wyjscie), 30_000);
      await doczekaj('komenda', () => d.komendy.length, 30_000);
      assert.match(bot.wyjscie, /Błąd: HTTP 502/);
      await wykonaj(szybkiNuke(wszystko), 0);
      await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
      await cisza(d);
      assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
      return { wiadomosci: null };
    },
  );

  scenariusz('godzinny limit Discorda jest w raporcie', {}, async ({ discord: d, osoby: o, role, przed }) => {
    d.przeszkadzaj(/^POST \/guilds\/\d+\/roles$/, 429, { ile: 50, pomin: 1, za: 3600 });
    await wykonaj([role.support, role.moderator, role.klient].map((id) => () => d.skasujRole(o.sprawca, id)));
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(wedlugNazwy(przed.role, 'Support', 'Klient'), obraz(d).role);
    const raport = tekstyWiadomosci(d.wiadomosci[0]);
    for (const nazwa of ['Support', 'Klient']) {
      assert.ok(raport.includes(`- Rola \`${nazwa}\`: Discord pozwoli na to dopiero za 60 min`), raport);
    }
  });

  for (const [opis, pozycjeRol] of [
    ['powtórzone', [1, 1, 1, 2, 2, 2, 3, 4]],
    ['z dziurami', [3, 3, 7, 7, 8, 12, 15, 20]],
  ]) {
    const ustawienia = () => ({ akcje: wszystkieAkcje({ limit: 3 }, { kasowanie_kanalow: { limit: 9 } }) });
    scenariusz(`pozycje ról i kanałów ${opis}`, { pozycjeRol, pozycjaKanalow: 0, ustawienia }, async (wszystko) => {
      const { discord: d, osoby: o, kanaly, role } = wszystko;
      const przedtem = uklad(d);
      const odmowy = await wykonaj([
        () => d.skasujRole(o.sprawca, role.klient),
        () => d.skasujKanal(o.sprawca, kanaly.regulamin),
        () => d.skasujRole(o.sprawca, role.support),
        () => d.skasujKanal(o.sprawca, kanaly.sklep),
        () => d.skasujKanal(o.sprawca, kanaly.opinie),
        () => d.skasujRole(o.sprawca, role.moderator),
      ]);
      assert.equal(odmowy, 0);
      await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
      await cisza(d);
      assert.deepEqual(uklad(d), przedtem);
      assert.ok(!tekstyWiadomosci(d.wiadomosci[0]).includes('Nie udało się'));
    });
  }

  scenariusz(
    'kolejność ról nie do odtworzenia jest w raporcie',
    { pozycjeRol: [1, 1, 1, 1, 1, 1, 2, 3] },
    async ({ discord: d, osoby: o, role }) => {
      const nietkniete = (nazwy) => nazwy.filter((name) => !['Zaufany', 'Moderator', 'Stały klient'].includes(name));
      const przedtem = uklad(d).role;
      await wykonaj([role.zaufany, role.moderator, role.stalyKlient].map((id) => () => d.skasujRole(o.sprawca, id)));
      await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
      await cisza(d);
      const potem = uklad(d).role;
      assert.deepEqual([...potem].sort(), [...przedtem].sort());
      assert.deepEqual(nietkniete(potem), nietkniete(przedtem));
      assert.match(tekstyWiadomosci(d.wiadomosci[0]), /- Kolejność ról: Discord ułożył je inaczej niż przed atakiem/);
    },
  );

  scenariusz('serwer bez dawnych dodatków dostaje prostsze kanały i role', {}, async (wszystko) => {
    const { discord: d, osoby: o, kanaly, role, przed } = wszystko;
    d.serwer.funkcje = [];
    await wykonaj([
      () => d.skasujRole(o.sprawca, role.zaufany),
      () => d.skasujKanal(o.sprawca, kanaly.ogloszenia),
      () => d.wyrzuc(o.wlasciciel, o.bartek),
      () => d.skasujKanal(o.sprawca, kanaly.ticket),
      () => d.skasujKanal(o.sprawca, kanaly.opinie),
    ]);
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    const po = obraz(d).kanaly;
    const byl = (nazwa) => przed.kanaly.find(({ name }) => name === nazwa);
    const jest = (nazwa) => po.find(({ name }) => name === nazwa);
    assert.deepEqual(jest('ogloszenia'), { ...byl('ogloszenia'), type: 0 });
    const bezBartka = byl('ticket-bartek').dostep.filter(({ kto }) => kto !== 'bartek');
    assert.deepEqual(jest('ticket-bartek'), { ...byl('ticket-bartek'), dostep: bezBartka });
    assert.deepEqual(jest('opinie'), byl('opinie'));
    const colors = { primary_color: 0x3be07b, secondary_color: null, tertiary_color: null };
    const zwykla = (rola) => (rola.name === 'Zaufany' ? { ...rola, colors, unicode_emoji: null } : rola);
    assert.deepEqual(obraz(d).role, przed.role.map(zwykla));
  });

  scenariusz('panel', {}, async ({ discord: d, osoby: o, kanaly, role, serwer, folder, start, bot }) => {
    assert.equal(d.komendy.length, 1);
    assert.deepEqual([d.komendy[0].name, d.komendy[0].default_member_permissions], ['antynuke', '0']);
    const odpowiedzi = [];
    const pytaj = async (kto, dane) => {
      const cialo = await odpowiedz(d, kto, dane);
      odpowiedzi.push(d.podpisz(cialo));
      return cialo;
    };

    for (const dane of [komenda, klikniecie('an:wylacz', ComponentType.Button)]) {
      const obcy = await pytaj(o.admin, dane);
      assert.deepEqual(obcy, {
        type: InteractionResponseType.ChannelMessageWithSource,
        data: { content: 'Ten panel otwiera tylko właściciel serwera.', flags: 64 },
      });
    }

    const panel = await pytaj(o.wlasciciel, komenda);
    assert.equal(panel.type, InteractionResponseType.ChannelMessageWithSource);
    assert.equal(panel.data.flags, 64 | 32768);
    assert.match(JSON.stringify(panel), /Wszystko gra/);

    const logi = await pytaj(o.wlasciciel, klikniecie('an:logi', ComponentType.ChannelSelect, [kanaly.logi]));
    assert.equal(logi.type, InteractionResponseType.UpdateMessage);
    assert.equal(logi.data.flags, 32768);
    await pytaj(o.wlasciciel, klikniecie('an:osoby', ComponentType.UserSelect, [o.admin]));
    await pytaj(o.wlasciciel, klikniecie('an:role', ComponentType.RoleSelect, [role.zaufany]));

    const otwarte = await pytaj(o.wlasciciel, klikniecie('an:akcja', ComponentType.StringSelect, ['bany']));
    assert.equal(otwarte.type, InteractionResponseType.Modal);
    assert.equal(otwarte.data.custom_id, 'an:okno:bany');

    for (const zle of [{ limit: '0' }, { limit: '51' }, { minuty: '61' }, { minuty: 'ab' }, { limit: '-1' }]) {
      const uwaga = await pytaj(o.wlasciciel, okno('bany', { limit: '3', minuty: '10', kara: 'ban', ...zle }));
      assert.equal(uwaga.data.content, 'Wpisz liczby: ile razy od 1 do 50, minuty od 1 do 60.');
    }
    const zmienione = await pytaj(o.wlasciciel, okno('bany', { limit: ' 1 ', minuty: '5', kara: 'ban' }));
    assert.match(JSON.stringify(zmienione), /\*\*Bany\*\* · od razu · ban/);

    const wylaczone = await pytaj(o.wlasciciel, klikniecie('an:wylacz', ComponentType.Button));
    assert.match(JSON.stringify(wylaczone), /\*\*Stan:\*\* wyłączona/);
    assert.match(JSON.stringify(wylaczone), new RegExp(`"style":${ButtonStyle.Success}`));

    const zapisane = czytajUstawienia(folder, serwer.id);
    assert.deepEqual(zapisane.whitelist, { osoby: [o.admin], role: [role.zaufany] });
    assert.deepEqual(zapisane.akcje.bany, { limit: 1, minuty: 5, kara: 'ban' });
    assert.equal(zapisane.kanal_logow, kanaly.logi);
    assert.equal(zapisane.wlaczone, false);

    d.zbanuj(o.sprawca, o.bartek);
    await cisza(d);
    assert.deepEqual(kary(d), []);

    await pytaj(o.wlasciciel, klikniecie('an:wlacz', ComponentType.Button));
    await bot.zatrzymaj();
    await start().gotowy();
    await cisza(d);
    assert.deepEqual(kary(d), []);

    d.zbanuj(o.sprawca, o.celina);
    await doczekaj('raport', () => d.wiadomosci.filter((w) => w.zmian).length === 2);
    await cisza(d);
    assert.deepEqual(kary(d).slice(0, 1), ['"PUT bans/[osoba sprawca]"']);
    assert.deepEqual([...serwer.bany.keys()].sort(), [o.bartek, o.sprawca].sort());
    return { odpowiedzi, zadania: zadania(d), ustawienia: JSON.parse(d.podpisz(czytajUstawienia(folder, serwer.id))) };
  });

  scenariusz(
    'panel pokazuje, że rola bota stoi za nisko',
    { rolaBotaNisko: true },
    async ({ discord: d, osoby: o }) => {
      const panel = await odpowiedz(d, o.wlasciciel, komenda);
      assert.match(JSON.stringify(panel), /Rola bota stoi za nisko.*`Admin`, `Tickety`/);
      return { odpowiedzi: [d.podpisz(panel)] };
    },
  );

  scenariusz(
    'serwer wymaga 2FA, a właściciel bota go nie ma',
    { wymaga2fa: true, bez2fa: true },
    async ({ discord: d, osoby: o, kanaly }) => {
      const zly = await odpowiedz(d, o.wlasciciel, komenda);
      assert.match(JSON.stringify(zly), /Ten serwer wymaga 2FA/);
      await wykonaj([
        () => d.skasujKanal(o.sprawca, kanaly.regulamin),
        () => d.skasujKanal(o.sprawca, kanaly.opinie),
        () => d.skasujKanal(o.sprawca, kanaly.ticket),
      ]);
      await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
      const raport = tekstyWiadomosci(d.wiadomosci[0]);
      assert.match(raport, /Kara nie przeszła, sprawca dalej jest na serwerze/);
      assert.match(raport, /Two factor is required for this operation/);

      d.zmienWymog2fa(false);
      await cisza(d);
      const dobry = await odpowiedz(d, o.wlasciciel, komenda);
      assert.match(JSON.stringify(dobry), /Wszystko gra/);
      d.skasujKanal(o.sprawca, kanaly.logi);
      await doczekaj('drugi raport', () => /Atak zatrzymany/.test(tekstyWiadomosci(d.wiadomosci.at(-1))));
      await cisza(d);
      assert.equal(d.serwer.osoby.has(o.sprawca), false);
      assert.ok([...d.serwer.kanaly.values()].some(({ name }) => name === 'logi'));
      return { odpowiedzi: [zly, dobry].map((panel) => d.podpisz(panel)), zadania: zadania(d) };
    },
  );

  scenariusz('zły token', { bezStartu: true }, async ({ bot, start, discord: d }) => {
    await bot.zatrzymaj('SIGKILL');
    const zly = start(undefined, { env: { TOKEN: 'inny-token' } });
    assert.equal(await zly.koniec(), 1);
    assert.match(zly.wyjscie, /Discord odrzucił token/);
    const pusty = start(undefined, { env: { TOKEN: '' } });
    assert.equal(await pusty.koniec(), 1);
    assert.match(pusty.wyjscie, /Brak tokenu/);
    d.intencjeWlaczone = false;
    const bezIntencji = start(undefined, { jezyk: 'en' });
    assert.equal(await bezIntencji.koniec(), 1);
    assert.match(bezIntencji.wyjscie, /SERVER MEMBERS INTENT/);
  });

  scenariusz('zepsuty plik ustawień zatrzymuje bota', { bezStartu: true }, async (wszystko) => {
    const { bot, start, folder, serwer } = wszystko;
    await bot.zatrzymaj('SIGKILL');
    mkdirSync(join(folder, 'dane', 'ustawienia'), { recursive: true });
    writeFileSync(plikUstawien(folder, serwer.id), '{"wlaczone": tr');
    const drugi = start();
    assert.equal(await drugi.koniec(), 1);
    assert.match(drugi.wyjscie, /Nie da się odczytać pliku/);
  });

  scenariusz('zepsuta kopia serwera nie zatrzymuje bota', {}, async (wszystko) => {
    const { discord: d, bot, start, folder, serwer, przed } = wszystko;
    await bot.zatrzymaj();
    writeFileSync(join(folder, 'dane', 'migawki', `${serwer.id}.json`), '{"role":');
    await start().gotowy();
    await cisza(d, 150);
    await wykonaj(szybkiNuke(wszystko), 0);
    await doczekaj('raport', () => d.wiadomosci.some((w) => w.zmian));
    await cisza(d);
    assert.deepEqual(obraz(d), { ...przed, osoby: wedlugNazwy(przed.osoby, 'sprawca') });
    return { wiadomosci: null };
  });
});

describe('obie wersje robią to samo', { skip: WERSJE.length < 2 }, () => {
  for (const [nazwa, wynik] of Object.entries(wyniki)) {
    it(nazwa, () => {
      assert.ok(wynik.js && wynik.rust);
      assert.deepEqual(wynik.rust, wynik.js);
    });
  }
});
