import { GatewayDispatchEvents as Zdarzenie } from 'discord-api-types/v10';
import { wytrwale } from './api.js';
import { ukaraj } from './kara.js';
import { czasZId, czekaj, trescBledu } from './narzedzia.js';
import { napraw, nowyWynik, usunBoty, wOknie } from './naprawa.js';
import { komenda, odpowiedzPanelu } from './panel.js';
import { Raporty } from './raport.js';
import { Serwer } from './serwer.js';
import { nieznanySprawca, PO_KARZE, zdecyduj } from './wykrywanie.js';

const NADRABIANIE = 15 * 60_000;
const STRONA_REJESTRU = 100;
const STRONA_OSOB = 1000;
const NAJWIECEJ_STRON = 5;
const SPRZATANIE = 60_000;

export class Bot {
  #api;
  #t;
  #konfig;
  #raporty;
  #zglos;
  #serwery = new Map();
  #ja = '';
  #bez2fa = false;

  constructor({ api, t, konfig, zglos }) {
    this.#api = api;
    this.#t = t;
    this.#konfig = konfig;
    this.#zglos = zglos;
    this.#raporty = new Raporty({ api, t, podpis: konfig.podpis, zglos });
    setInterval(() => this.#posprzataj(), SPRZATANIE).unref();
  }

  async odbierz(typ, dane) {
    try {
      await this.#obsluz(typ, dane);
    } catch (blad) {
      this.#zglos(blad);
    }
  }

  zakoncz() {
    for (const serwer of this.#serwery.values()) serwer.zapisz();
  }

  #obsluz(typ, d) {
    if (typ === Zdarzenie.Ready) return this.#start(d);
    if (typ === Zdarzenie.GuildCreate) return d.unavailable ? null : this.#nowySerwer(d);
    if (typ === Zdarzenie.InteractionCreate) return this.#interakcja(d);

    const serwer = this.#serwery.get(d?.guild_id ?? d?.id);
    if (!serwer) return null;
    const { stan } = serwer;
    const teraz = Date.now();

    switch (typ) {
      case Zdarzenie.GuildAuditLogEntryCreate:
        return this.#wpis(serwer, d);
      case Zdarzenie.GuildDelete:
        if (!d.unavailable) {
          serwer.zapisz();
          this.#serwery.delete(d.id);
        }
        return null;
      case Zdarzenie.GuildUpdate:
        stan.zmien(d);
        break;
      case Zdarzenie.ChannelCreate:
      case Zdarzenie.ChannelUpdate:
        stan.zapiszKanal(d, teraz);
        break;
      case Zdarzenie.ChannelDelete:
        stan.usunKanal(d.id, teraz);
        break;
      case Zdarzenie.GuildRoleCreate:
      case Zdarzenie.GuildRoleUpdate:
        stan.zapiszRole(d.role);
        break;
      case Zdarzenie.GuildRoleDelete:
        stan.usunRole(d.role_id, teraz);
        break;
      case Zdarzenie.GuildMemberAdd:
      case Zdarzenie.GuildMemberUpdate:
        stan.zapiszOsobe(d, teraz);
        break;
      case Zdarzenie.GuildMemberRemove:
        stan.usunOsobe(d.user.id);
        break;
      default:
        return null;
    }
    return serwer.zapiszPozniej();
  }

  async #start({ user, application }) {
    this.#ja = user.id;
    this.#bez2fa = user.mfa_enabled === false;
    console.log(this.#t('konsola.start', { nazwa: user.username }));
    await this.#wytrwale(() => this.#api.komendy(application.id, [komenda(this.#t)]));
  }

  #wytrwale(praca, potrzebne) {
    return wytrwale(praca, { przerwa: this.#konfig.przerwa, zglos: this.#zglos, potrzebne });
  }

  async #nowySerwer(d) {
    const serwer = this.#serwery.get(d.id) ?? this.#otworz(d.id);
    this.#serwery.set(d.id, serwer);
    const pierwszyRaz = serwer.stan.przyjmij(d, Date.now());
    const wyniki = await Promise.all([this.#wczytajOsoby(serwer), pierwszyRaz || this.#nadrob(serwer)]);
    serwer.zapisz();
    if (!wyniki.every(Boolean)) return;
    const { nazwa, kanaly, role } = serwer.stan;
    console.log(
      this.#t('konsola.serwer', {
        serwer: nazwa,
        kanaly: Object.keys(kanaly).length,
        role: Object.keys(role).length,
      }),
    );
  }

  #otworz(id) {
    try {
      return new Serwer(id, this.#konfig.dane, this.#zglos);
    } catch {
      console.error(this.#t('konsola.zly_plik', { plik: `${this.#konfig.dane}/ustawienia/${id}.json` }));
      process.exit(1);
    }
  }

  async #dlaSerwera(serwer, praca) {
    try {
      return await this.#wytrwale(praca, () => this.#serwery.get(serwer.id) === serwer);
    } catch (blad) {
      this.#zglos(blad);
      return null;
    }
  }

  async #wczytajOsoby(serwer) {
    let po = '0';
    for (;;) {
      const strona = await this.#dlaSerwera(serwer, () => this.#api.osoby(serwer.id, po));
      if (!strona) return false;
      for (const osoba of strona) serwer.stan.zapiszOsobe(osoba, Date.now());
      if (strona.length < STRONA_OSOB) return true;
      po = strona.at(-1).user.id;
    }
  }

  async #nadrob(serwer) {
    const od = Date.now() - NADRABIANIE;
    const zalegle = [];
    for (let numer = 0; numer < NAJWIECEJ_STRON; numer++) {
      const rejestr = await this.#dlaSerwera(serwer, () => this.#api.rejestr(serwer.id, zalegle.at(-1)?.id));
      if (!rejestr) return false;
      const strona = rejestr.audit_log_entries;
      zalegle.push(...strona);
      if (strona.length < STRONA_REJESTRU || czasZId(strona.at(-1).id) < od) break;
    }
    for (const { user_id, target_id } of zalegle) {
      const stareId = user_id === this.#ja && serwer.stan.pierwowzor(target_id);
      if (stareId) serwer.zamien(stareId, target_id);
    }
    const pominDo = (sprawca) => BigInt(serwer.zakonczonePrzedStartem[sprawca] ?? 0);
    for (const wpis of zalegle.reverse()) {
      if (czasZId(wpis.id) >= od && BigInt(wpis.id) > pominDo(wpis.user_id)) await this.#wpis(serwer, wpis);
    }
    return true;
  }

  async #wpis(serwer, wpis) {
    if (serwer.widziane.has(wpis.id)) return;
    serwer.widziane.add(wpis.id);
    if (nieznanySprawca(serwer, wpis, this.#ja)) {
      await this.#api
        .osoba(serwer.id, wpis.user_id)
        .then((osoba) => serwer.stan.zapiszOsobe(osoba, Date.now()))
        .catch(() => {});
    }
    const decyzja = zdecyduj(serwer, wpis, this.#ja);
    if (decyzja) this.#incydent(serwer, decyzja).catch((blad) => this.#zglos(blad));
  }

  async #incydent(serwer, decyzja) {
    const { sprawca, klucz, ile, kiedy, akcja } = decyzja;
    const { stan, ustawienia, trwa, ukarani, raporty } = serwer;
    const t = this.#t;
    const nowyRaport = {
      sprawca,
      nazwa: stan.osoby[sprawca]?.nazwa,
      klucz,
      ile,
      minuty: akcja.minuty,
      kiedy,
      wynik: nowyWynik(),
      wyslane: {},
    };
    console.log(t('konsola.incydent', { serwer: stan.nazwa, akcja: t(`akcja.${klucz}`), sprawca }));

    if (akcja.kara === 'log') {
      serwer.zakoncz(sprawca, serwer.wyjmij(sprawca, klucz));
      await this.#raporty.wyslij(serwer, { ...nowyRaport, kara: { ok: true, kara: 'log' } });
      return;
    }

    const poprzedni = raporty.get(sprawca);
    const raport = poprzedni && kiedy - poprzedni.kiedy < PO_KARZE ? poprzedni : nowyRaport;

    trwa.add(sprawca);
    ukarani.set(sprawca, kiedy);
    raporty.set(sprawca, raport);

    const kontekst = {
      api: this.#api,
      stan,
      ustawienia,
      serwer: serwer.id,
      ja: this.#ja,
      sprawca,
      winny: (id) => ukarani.has(id),
      powod: t('powod', { akcja: t(`akcja.${klucz}`) }),
      t,
      zamien: (stareId, noweId) => serwer.zamien(stareId, noweId),
    };

    try {
      const [kara] = await Promise.all([
        ukaraj(kontekst, akcja.kara),
        usunBoty(kontekst, serwer.historia.get(sprawca), raport.wynik),
      ]);
      if (!raport.kara?.ok || !kara.nieobecny) raport.kara = kara;
      await Promise.all([!raport.gotowy && this.#raporty.wyslij(serwer, raport), czekaj(this.#konfig.przerwa)]);
      if (!raport.kara.ok) raport.kara = await ukaraj(kontekst, akcja.kara);
      await serwer.poKolei(async () => {
        const wpisy = serwer.wyjmij(sprawca);
        await napraw(kontekst, wOknie(wpisy, kiedy, akcja.minuty), raport.wynik);
        serwer.zakoncz(sprawca, wpisy);
      });
    } catch (blad) {
      raport.wynik.bledy.push(trescBledu(blad));
    }

    serwer.zapisz();
    raport.gotowy = true;
    await this.#raporty.wyslij(serwer, raport).finally(() => trwa.delete(sprawca));
    console.log(t('konsola.koniec', { serwer: stan.nazwa }));

    const kolejny = serwer.historia.get(sprawca)?.at(-1);
    if (kolejny) await this.#incydent(serwer, { ...decyzja, kiedy: kolejny.kiedy });
  }

  async #interakcja(d) {
    const nasza = d.data?.name === 'antynuke' || d.data?.custom_id?.startsWith('an:');
    if (!nasza) return;
    const serwer = this.#serwery.get(d.guild_id);
    const bot = { ja: this.#ja, bez2fa: this.#bez2fa };
    await this.#api.odpowiedz(d, odpowiedzPanelu(serwer, d, bot, this.#t, this.#konfig.podpis));
  }

  #posprzataj() {
    for (const serwer of this.#serwery.values()) serwer.posprzataj(Date.now());
  }
}
