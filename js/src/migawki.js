import { GuildMFALevel } from 'discord-api-types/v10';
import { wedlugId } from './narzedzia.js';

const SWIEZY_SLAD = 30_000;
const PAMIEC_USUNIETYCH = 2 * 60 * 60_000;

const POLA_KANALU = [
  'id',
  'type',
  'name',
  'topic',
  'nsfw',
  'rate_limit_per_user',
  'bitrate',
  'user_limit',
  'parent_id',
  'position',
  'permission_overwrites',
  'rtc_region',
  'video_quality_mode',
  'default_auto_archive_duration',
  'default_thread_rate_limit_per_user',
  'default_reaction_emoji',
  'default_sort_order',
  'default_forum_layout',
  'available_tags',
];

const POLA_ROLI = [
  'id',
  'name',
  'permissions',
  'color',
  'colors',
  'hoist',
  'mentionable',
  'position',
  'managed',
  'unicode_emoji',
];

const wybierz = (dane, pola) =>
  Object.fromEntries(pola.filter((pole) => dane[pole] != null).map((pole) => [pole, dane[pole]]));

const zebrane = (lista) => Object.fromEntries(lista.map((element) => [element.id, element]));

function wstawUsuniete(obecne, dawne) {
  const wszystkie = [...obecne];
  dawne.forEach((id, numer) => {
    if (!wszystkie.includes(id)) wszystkie.splice(wszystkie.indexOf(dawne[numer - 1]) + 1, 0, id);
  });
  return wszystkie;
}

export const odNajnizszej = (a, b) => a.position - b.position || wedlugId(b.id, a.id);

class Slady {
  #lista = [];

  dodaj(gdzie, kto, teraz) {
    this.#lista = this.#lista.filter((slad) => teraz - slad.kiedy < SWIEZY_SLAD);
    this.#lista.push({ gdzie, kto, kiedy: teraz });
  }

  swieze(gdzie, teraz) {
    return this.#lista
      .filter((slad) => slad.gdzie === gdzie && teraz - slad.kiedy < SWIEZY_SLAD)
      .map((slad) => slad.kto);
  }
}

export class Stan {
  #odebraneRole = new Slady();
  #osieroconeKanaly = new Slady();
  #zabranyDostep = new Slady();

  constructor(zapisany) {
    this.dolaczyl = '';
    this.od = 0;
    this.nazwa = '';
    this.wlasciciel = '';
    this.wymaga_2fa = false;
    this.role = {};
    this.kanaly = {};
    this.osoby = {};
    this.tworcy = {};
    this.usuniete = { role: {}, kanaly: {} };
    this.kolejnosc = [];
    this.zamienniki = {};
    this.zakonczone = {};
    Object.assign(this, zapisany);
  }

  przyjmij(serwer, teraz) {
    const role = zebrane(serwer.roles.map((rola) => wybierz(rola, POLA_ROLI)));
    const kanaly = zebrane(serwer.channels.map((kanal) => wybierz(kanal, POLA_KANALU)));
    const pierwszyRaz = this.dolaczyl !== serwer.joined_at;

    if (pierwszyRaz) {
      Object.assign(this, new Stan({ dolaczyl: serwer.joined_at, od: Date.parse(serwer.joined_at) }));
    } else {
      for (const id of Object.keys(this.kanaly)) if (!kanaly[id]) this.usunKanal(id, teraz);
      for (const id of Object.keys(this.role)) if (!role[id]) this.usunRole(id, teraz);
    }

    this.role = role;
    this.kanaly = kanaly;
    this.zmien(serwer);
    for (const osoba of serwer.members ?? []) this.zapiszOsobe(osoba, teraz);
    return pierwszyRaz;
  }

  zmien(serwer) {
    this.nazwa = serwer.name;
    this.wlasciciel = serwer.owner_id;
    this.wymaga_2fa = serwer.mfa_level === GuildMFALevel.Elevated;
  }

  zapiszKanal(kanal, teraz) {
    const poprzedni = this.kanaly[kanal.id];
    if (poprzedni?.parent_id && !kanal.parent_id) {
      this.#osieroconeKanaly.dodaj(poprzedni.parent_id, kanal.id, teraz);
    }
    for (const wpis of poprzedni?.permission_overwrites ?? []) {
      if (!kanal.permission_overwrites?.some(({ id }) => id === wpis.id)) {
        this.#zabranyDostep.dodaj(wpis.id, { kanal: kanal.id, wpis }, teraz);
      }
    }
    this.kanaly[kanal.id] = wybierz(kanal, POLA_KANALU);
  }

  usunKanal(id, teraz) {
    const kanal = this.kanaly[id];
    if (!kanal) return;
    const skasowanaKategoria = Object.values(this.usuniete.kanaly)
      .filter((kopia) => kopia.dzieci.includes(id))
      .sort((a, b) => a.kiedy - b.kiedy)
      .at(-1);
    const parent_id = kanal.parent_id ?? skasowanaKategoria?.dane.id;
    const zDostepem = kanal.permission_overwrites ?? [];
    const dostepSkasowanychRol = Object.values(this.usuniete.role)
      .flatMap(({ dostep }) => dostep)
      .filter(({ kanal, wpis }) => kanal === id && !zDostepem.some((inny) => inny.id === wpis.id))
      .map(({ wpis }) => wpis);
    const dane = {
      ...kanal,
      ...(parent_id && { parent_id }),
      permission_overwrites: [...zDostepem, ...dostepSkasowanychRol],
    };
    delete this.kanaly[id];
    const wKategorii = Object.values(this.kanaly).filter((kanal) => kanal.parent_id === id);
    const dzieci = new Set([...wKategorii.map((kanal) => kanal.id), ...this.#osieroconeKanaly.swieze(id, teraz)]);
    this.usuniete.kanaly[id] = { dane, dzieci: [...dzieci], kiedy: teraz };
  }

  zapiszRole(rola) {
    this.role[rola.id] = wybierz(rola, POLA_ROLI);
  }

  usunRole(id, teraz) {
    const dane = this.role[id];
    if (!dane) return;
    const dawne = this.kolejnosc.filter((inna) => this.role[inna] || this.usuniete.role[inna]);
    this.kolejnosc = wstawUsuniete(this.poKolei(), dawne);
    const osoby = new Set(this.#odebraneRole.swieze(id, teraz));
    for (const [osoba, { role }] of Object.entries(this.osoby)) {
      if (!role.includes(id)) continue;
      osoby.add(osoba);
      this.osoby[osoba].role = role.filter((inna) => inna !== id);
    }
    const dostep = this.#zabranyDostep.swieze(id, teraz);
    const skasowaneKanaly = Object.values(this.usuniete.kanaly).map((kopia) => kopia.dane);
    for (const { id: kanal, permission_overwrites } of [...Object.values(this.kanaly), ...skasowaneKanaly]) {
      const wpis = permission_overwrites?.find((wpis) => wpis.id === id);
      if (wpis) dostep.push({ kanal, wpis });
    }
    delete this.role[id];
    this.usuniete.role[id] = { dane, osoby: [...osoby], dostep, kiedy: teraz };
  }

  zapiszOsobe({ user, roles }, teraz) {
    for (const id of this.roleOsoby(user.id)) {
      if (!roles.includes(id)) this.#odebraneRole.dodaj(id, user.id, teraz);
    }
    if (roles.length || user.bot) {
      this.osoby[user.id] = { nazwa: user.username, role: roles, ...(user.bot && { bot: true }) };
    } else {
      delete this.osoby[user.id];
    }
  }

  usunOsobe(id) {
    delete this.osoby[id];
  }

  poKolei() {
    return Object.values(this.role)
      .sort(odNajnizszej)
      .map((rola) => rola.id);
  }

  roleOsoby(id) {
    return this.osoby[id]?.role ?? [];
  }

  najwyzsza(osoba) {
    return this.roleOsoby(osoba)
      .map((id) => this.role[id])
      .filter(Boolean)
      .sort(odNajnizszej)
      .at(-1);
  }

  uprawnienia(serwer, osoba) {
    return [serwer, ...this.roleOsoby(osoba)].reduce((suma, id) => suma | BigInt(this.role[id]?.permissions ?? 0), 0n);
  }

  obecne(id) {
    return this.zamienniki[id] ? this.obecne(this.zamienniki[id]) : id;
  }

  pierwowzor(id) {
    if (Object.values(this.zamienniki).includes(id)) return null;
    for (const rodzaj of ['role', 'kanaly']) {
      const nowe = this[rodzaj][id];
      const kopia = Object.values(this.usuniete[rodzaj]).find(
        ({ dane }) => nowe && dane.name === nowe.name && dane.type === nowe.type && !this.zamienniki[dane.id],
      );
      if (kopia) return kopia.dane.id;
    }
    return null;
  }

  posprzataj(teraz) {
    for (const rodzaj of Object.values(this.usuniete)) {
      for (const [id, { kiedy }] of Object.entries(rodzaj)) {
        if (teraz - kiedy > PAMIEC_USUNIETYCH) delete rodzaj[id];
      }
    }
    const istnieje = (id) => this.kanaly[id] || this.role[id];
    for (const id of Object.keys(this.tworcy)) if (!istnieje(id)) delete this.tworcy[id];
    for (const id of Object.keys(this.zamienniki)) if (!istnieje(this.obecne(id))) delete this.zamienniki[id];
  }
}
