import { isDeepStrictEqual } from 'node:util';
import { AuditLogEvent, ChannelType, OverwriteType } from 'discord-api-types/v10';
import { nieMaGo } from './api.js';
import { odNajnizszej } from './migawki.js';
import { czasZId, kod, rownolegle, trescBledu, wedlugId } from './narzedzia.js';
import { grozne, nadaneRole, zmiana } from './wykrywanie.js';

const PROBY_UKLADANIA = 2;

const PROSTSZE_TYPY = {
  [ChannelType.GuildAnnouncement]: ChannelType.GuildText,
  [ChannelType.GuildForum]: ChannelType.GuildText,
  [ChannelType.GuildMedia]: ChannelType.GuildText,
  [ChannelType.GuildStageVoice]: ChannelType.GuildVoice,
};

const GLOSOWE = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];

export const nowyWynik = () => ({
  usuniete: { kanaly: 0, role: 0, webhooki: 0, boty: 0 },
  odtworzone: { kanaly: 0, role: 0, role_osobom: 0 },
  zdjete: { bany: 0, przerwy: 0, uprawnienia: 0 },
  wyrzuceni: 0,
  vanity: null,
  bledy: [],
});

export function wersjeRoli({
  name,
  permissions,
  colors,
  color = 0,
  hoist = false,
  mentionable = false,
  unicode_emoji,
}) {
  const podstawy = { name, permissions, hoist, mentionable };
  return [
    { ...podstawy, colors: colors ?? { primary_color: color }, ...(unicode_emoji && { unicode_emoji }) },
    { ...podstawy, color: colors?.primary_color ?? color },
  ];
}

export function cialoKanalu(dane, stan, serwer) {
  const { id: _, parent_id, permission_overwrites = [], available_tags, ...reszta } = dane;
  const kategoria = parent_id && stan.obecne(parent_id);
  const uprawnienia = permission_overwrites
    .map((wpis) => ({ ...wpis, id: stan.obecne(wpis.id) }))
    .filter((wpis) => wpis.type !== OverwriteType.Role || wpis.id === serwer || stan.role[wpis.id]);
  return {
    ...reszta,
    ...(stan.kanaly[kategoria] && { parent_id: kategoria }),
    permission_overwrites: uprawnienia,
    ...(available_tags && { available_tags: available_tags.map(({ id: _, ...tag }) => tag) }),
  };
}

export function wersjeKanalu(cialo) {
  const { name, parent_id, position, permission_overwrites } = cialo;
  const type = PROSTSZE_TYPY[cialo.type] ?? cialo.type;
  const tylkoRole = permission_overwrites.filter((wpis) => wpis.type === OverwriteType.Role);
  const wersje = [
    cialo,
    { ...cialo, permission_overwrites: tylkoRole },
    { ...cialo, type },
    { ...cialo, type, permission_overwrites: tylkoRole },
    { name, type, ...(parent_id && { parent_id }), position, permission_overwrites: tylkoRole },
  ];
  return wersje.filter((wersja, numer) => wersje.findIndex((inna) => isDeepStrictEqual(inna, wersja)) === numer);
}

async function pierwszaPrzyjeta(wersje, praca) {
  for (const wersja of wersje.slice(0, -1)) {
    try {
      return await praca(wersja);
    } catch (blad) {
      if (![400, 403].includes(blad.status)) throw blad;
    }
  }
  return praca(wersje.at(-1));
}

export function kolejnoscRol(stan, pomijane) {
  const dawne = new Set(stan.kolejnosc.map((id) => stan.obecne(id)));
  const nowsze = stan.poKolei().filter((id) => !dawne.has(id));
  return [...nowsze, ...dawne].filter((id) => stan.role[id] && !pomijane.includes(id));
}

export function pozycjeRol(stan, kolejnosc, szczyt, odtworzone) {
  const ruchome = kolejnosc.filter((id) => stan.role[id].position < szczyt);
  if (ruchome.length < szczyt) return ruchome.map((id, numer) => ({ id, position: numer + 1 }));

  let poziom = 0;
  const najciasniej = ruchome.map((id, numer) => {
    if (!numer || wedlugId(id, ruchome[numer - 1]) > 0) poziom++;
    return { id, position: poziom };
  });
  if (poziom < szczyt) return najciasniej;

  let position = szczyt - 1;
  return ruchome.reverse().flatMap((id) => {
    if (odtworzone.includes(id)) return [{ id, position }];
    ({ position } = stan.role[id]);
    return [];
  });
}

export const roleNaMiejscu = (stan, kolejnosc) =>
  kolejnosc.every((id, numer) => !numer || odNajnizszej(stan.role[kolejnosc[numer - 1]], stan.role[id]) < 0);

export function kolejnoscKanalow(stan, odtworzone) {
  const istniejace = odtworzone.filter(({ id }) => stan.kanaly[id]);
  const kategorie = new Set(istniejace.map(({ id }) => stan.kanaly[id].parent_id));
  const przedAtakiem = new Map(istniejace.map((kanal) => [kanal.id, kanal]));
  const ostatnie = new Map();
  return Object.values(stan.kanaly)
    .filter((kanal) => kategorie.has(kanal.parent_id))
    .map((kanal) => ({ ...kanal, dawneId: kanal.id, ...przedAtakiem.get(kanal.id) }))
    .sort((a, b) => a.position - b.position || wedlugId(a.dawneId, b.dawneId))
    .map(({ id, type, parent_id, position }) => {
      const grupa = `${parent_id} ${type === ChannelType.GuildCategory} ${GLOSOWE.includes(type)}`;
      const wolna = Math.max(position, (ostatnie.get(grupa) ?? -1) + 1);
      ostatnie.set(grupa, wolna);
      return { id, position: wolna };
    });
}

const cele = (wpisy, klucz) => [
  ...new Set(wpisy.filter((w) => w.klucz === klucz && w.wpis.target_id).map((w) => w.wpis.target_id)),
];

const zAkcja = (wpisy, akcja) => wpisy.map((w) => w.wpis).filter((wpis) => wpis.action_type === akcja);

function uprawnieniaPrzedAtakiem(wpisy) {
  const przed = new Map();
  for (const wpis of zAkcja(wpisy, AuditLogEvent.RoleUpdate)) {
    if (!przed.has(wpis.target_id)) przed.set(wpis.target_id, zmiana(wpis, 'permissions').old_value ?? '0');
  }
  return przed;
}

const kategorieNajpierw = (a, b) =>
  Number(b.dane.type === ChannelType.GuildCategory) - Number(a.dane.type === ChannelType.GuildCategory) ||
  a.dane.position - b.dane.position;

export async function usunBoty({ api, serwer, powod }, wpisy, wynik, nieudane) {
  for (const w of wpisy.filter((w) => w.klucz === 'dodanie_bota' && !w.zalatwione)) {
    const bot = w.wpis.target_id;
    try {
      await api.zbanuj(serwer, bot, powod);
      w.zalatwione = true;
      wynik.usuniete.boty++;
    } catch (blad) {
      nieudane?.('bot', `<@${bot}>`, trescBledu(blad));
    }
  }
}

export async function napraw(kontekst, wpisy, wynik) {
  const { api, stan, ustawienia, serwer, ja, winny, powod, t, zamien } = kontekst;

  const nieudane = (klucz, nazwa, tresc) => wynik.bledy.push(`${t(`naprawa.${klucz}`, { nazwa })}: ${tresc}`);

  const proba = (pominBrak) => async (klucz, nazwa, praca) => {
    try {
      await praca();
      return true;
    } catch (blad) {
      if (!pominBrak || !nieMaGo(blad)) nieudane(klucz, nazwa, trescBledu(blad));
      return false;
    }
  };
  const odtworz = proba(false);
  const cofnij = proba(true);

  const osoba = (id) => stan.osoby[id]?.nazwa ?? `<@${id}>`;

  const sprzatanie = [
    ...zAkcja(wpisy, AuditLogEvent.WebhookCreate).map((wpis) => [
      'webhook',
      'webhooki',
      zmiana(wpis, 'name')?.new_value ?? wpis.target_id,
      () => api.usunWebhook(wpis.target_id, powod),
    ]),
    ...cele(wpisy, 'tworzenie_kanalow')
      .filter((id) => stan.kanaly[id])
      .map((id) => [
        'kanal',
        'kanaly',
        stan.kanaly[id].name,
        async () => {
          await api.usunKanal(id, powod);
          stan.usunKanal(id, Date.now());
        },
      ]),
    ...cele(wpisy, 'tworzenie_rol')
      .filter((id) => stan.role[id])
      .map((id) => [
        'rola',
        'role',
        stan.role[id].name,
        async () => {
          await api.usunRole(serwer, id, powod);
          stan.usunRole(id, Date.now());
        },
      ]),
  ];

  const usunPoSprawcy = () =>
    rownolegle(sprzatanie, async ([klucz, licznik, nazwa, praca]) => {
      if (await cofnij(klucz, kod(nazwa), praca)) wynik.usuniete[licznik]++;
    });

  const jegoWlasne = new Set([...cele(wpisy, 'tworzenie_kanalow'), ...cele(wpisy, 'tworzenie_rol')]);
  const skasowane = (klucz) => cele(wpisy, klucz).filter((id) => !jegoWlasne.has(id));

  const dawneUprawnienia = uprawnieniaPrzedAtakiem(wpisy);
  const nadane = zAkcja(wpisy, AuditLogEvent.MemberRoleUpdate).flatMap((wpis) =>
    nadaneRole(wpis).map((rola) => ({ komu: wpis.target_id, rola })),
  );
  const doZabrania = nadane.filter(
    ({ rola }) => ustawienia.whitelist.role.includes(rola) || grozne(stan.role[rola]?.permissions),
  );

  const cofnijUprawnienia = async () => {
    for (const [id, permissions] of dawneUprawnienia) {
      if (!stan.role[id]) continue;
      const praca = () => api.zmienRole(serwer, id, { permissions }, powod);
      if (await cofnij('uprawnienia', kod(stan.role[id].name), praca)) wynik.zdjete.uprawnienia++;
    }
    for (const { komu, rola } of doZabrania) {
      const praca = () => api.zabierzRole(serwer, komu, rola, powod);
      if (await cofnij('uprawnienia', osoba(komu), praca)) wynik.zdjete.uprawnienia++;
    }
  };

  const ulozRole = async (odtworzone) => {
    const kolejnosc = () => kolejnoscRol(stan, [serwer, stan.najwyzsza(ja)?.id]);
    const naMiejscu = () => roleNaMiejscu(stan, kolejnosc());
    const zapamietaj = (role) => {
      for (const rola of role) if (stan.role[rola.id]) stan.zapiszRole(rola);
    };
    zapamietaj(await api.role(serwer));
    for (let proba = 0; proba < PROBY_UKLADANIA && !naMiejscu(); proba++) {
      const pozycje = pozycjeRol(stan, kolejnosc(), stan.najwyzsza(ja)?.position ?? 0, odtworzone);
      if (pozycje.length) zapamietaj(await api.ulozRole(serwer, pozycje, powod));
    }
    if (!naMiejscu()) throw new Error(t('naprawa.uloz_recznie'));
  };

  const odtworzRole = async () => {
    const wszystkie = skasowane('kasowanie_rol').map((id) => [id, stan.usuniete.role[id]]);
    const kopie = wszystkie.filter(([id, kopia]) => {
      if (!kopia && !stan.zamienniki[id]) nieudane('rola', kod(id), t('naprawa.brak_kopii'));
      if (kopia?.dane.managed) nieudane('rola', kod(kopia.dane.name), t('naprawa.integracja'));
      return kopia && !kopia.dane.managed;
    });
    kopie.sort(([, a], [, b]) => odNajnizszej(b.dane, a.dane));

    const doOddania = new Map();
    const dostepy = [];
    for (const [stareId, { dane, osoby, dostep }] of kopie) {
      if (!stan.role[stan.obecne(stareId)]) {
        const wersje = wersjeRoli({ ...dane, permissions: dawneUprawnienia.get(stareId) ?? dane.permissions });
        const praca = async () => {
          const nowa = await pierwszaPrzyjeta(wersje, (cialo) => api.nowaRola(serwer, cialo, powod));
          stan.zapiszRole(nowa);
          zamien(stareId, nowa.id);
        };
        if (!(await odtworz('rola', kod(dane.name), praca))) continue;
        wynik.odtworzone.role++;
      }
      const nowaRola = stan.obecne(stareId);
      dostepy.push(...dostep.map(({ kanal, wpis }) => ({ kanal, wpis: { ...wpis, id: nowaRola } })));
      for (const id of osoby) {
        if (winny(id) || nadane.some(({ komu, rola }) => komu === id && rola === stareId)) continue;
        doOddania.set(id, [...(doOddania.get(id) ?? []), nowaRola]);
      }
    }

    if (kopie.length) {
      const odtworzone = kopie.map(([stareId]) => stan.obecne(stareId));
      await odtworz('kolejnosc_rol', '', () => ulozRole(odtworzone));
    }
    return { doOddania, dostepy };
  };

  const odtworzKanaly = async () => {
    const kopie = skasowane('kasowanie_kanalow').flatMap((id) => {
      const kopia = stan.usuniete.kanaly[id];
      if (!kopia && !stan.zamienniki[id]) nieudane('kanal', kod(id), t('naprawa.brak_kopii'));
      return kopia ? [{ id, ...kopia }] : [];
    });

    const odtworzone = [];
    for (const { id: stareId, dane, dzieci } of kopie.sort(kategorieNajpierw)) {
      if (!stan.kanaly[stan.obecne(stareId)]) {
        const wersje = wersjeKanalu(cialoKanalu(dane, stan, serwer));
        const praca = async () => {
          const nowy = await pierwszaPrzyjeta(wersje, (cialo) => api.nowyKanal(serwer, cialo, powod));
          stan.zapiszKanal(nowy, Date.now());
          zamien(stareId, nowy.id);
        };
        if (!(await odtworz('kanal', kod(dane.name), praca))) continue;
        wynik.odtworzone.kanaly++;
      }
      const nowyKanal = stan.obecne(stareId);
      odtworzone.push({ id: nowyKanal, dawneId: stareId, position: dane.position });

      const osierocone = dzieci.map((id) => stan.kanaly[id]).filter((kanal) => kanal && !kanal.parent_id);
      for (const { id, name, position } of osierocone) {
        const cialo = { parent_id: nowyKanal, position };
        await cofnij('kategoria', kod(name), async () => {
          stan.zapiszKanal(await api.zmienKanal(id, cialo, powod), Date.now());
        });
      }
    }

    const kolejnosc = kolejnoscKanalow(stan, odtworzone);
    if (kolejnosc.length) {
      await odtworz('kolejnosc_kanalow', '', () => api.ulozKanaly(serwer, kolejnosc, powod));
    }
  };

  const oddajDostep = (dostepy) =>
    rownolegle(dostepy, async ({ kanal: dawnyKanal, wpis: { id: rola, ...cialo } }) => {
      const kanal = stan.kanaly[stan.obecne(dawnyKanal)];
      if (!kanal || kanal.permission_overwrites?.some((wpis) => wpis.id === rola)) return;
      await cofnij('kanal', kod(kanal.name), () => api.ustawDostep(kanal.id, rola, cialo, powod));
    });

  const zdejmijKary = async () => {
    await rownolegle(cele(wpisy, 'bany'), async (id) => {
      if (await cofnij('ban', `<@${id}>`, () => api.odbanuj(serwer, id, powod))) wynik.zdjete.bany++;
    });
    const przerwy = wpisy.filter((w) => w.klucz === 'przerwy');
    await rownolegle(cele(wpisy, 'przerwy'), async (id) => {
      const { wpis, kiedy } = przerwy.find((w) => w.wpis.target_id === id);
      const poprzednia = zmiana(wpis, 'communication_disabled_until').old_value;
      const trwala = poprzednia && Date.parse(poprzednia) > kiedy;
      const cialo = { communication_disabled_until: trwala ? poprzednia : null };
      if (await cofnij('przerwa', osoba(id), () => api.zmienOsobe(serwer, id, cialo, powod))) wynik.zdjete.przerwy++;
    });
  };

  const oddajRole = (doOddania) =>
    rownolegle(doOddania, async ([id, nowe]) => {
      const praca = () => api.zmienOsobe(serwer, id, { roles: [...new Set([...stan.roleOsoby(id), ...nowe])] }, powod);
      if (await cofnij('osoba', osoba(id), praca)) wynik.odtworzone.role_osobom++;
    });

  for (const { klucz, wpis } of wpisy) {
    if (klucz === 'kicki') wynik.wyrzuceni++;
    if (klucz === 'prune') wynik.wyrzuceni += Number(wpis.options?.members_removed ?? 0);
    if (klucz === 'vanity') wynik.vanity ??= zmiana(wpis, 'vanity_url_code').old_value;
  }

  await usunBoty(kontekst, wpisy, wynik, nieudane);
  await usunPoSprawcy();
  await cofnijUprawnienia();
  const { doOddania, dostepy } = await odtworzRole();
  await odtworzKanaly();
  await oddajDostep(dostepy);
  await zdejmijKary();
  await oddajRole(doOddania);

  for (const id of skasowane('kasowanie_rol')) delete stan.usuniete.role[id];
  for (const id of skasowane('kasowanie_kanalow')) delete stan.usuniete.kanaly[id];
}

export const wOknie = (wpisy, kiedy, minuty) =>
  wpisy.filter((w) => kiedy - czasZId(w.wpis.id) < Math.max(minuty, 15) * 60_000);
