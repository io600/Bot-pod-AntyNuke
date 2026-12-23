import { join } from 'node:path';
import { Stan } from './migawki.js';
import { czasZId, wedlugId } from './narzedzia.js';
import { czytajJson, zapiszJson } from './pliki.js';
import { wczytajUstawienia, zamienWUstawieniach, zapiszUstawienia } from './ustawienia.js';
import { PAMIEC_WPISOW, PO_KARZE } from './wykrywanie.js';

const PRZERWA_ZAPISU = 60_000;

function czytajMigawke(plik) {
  try {
    return czytajJson(plik);
  } catch {
    return null;
  }
}

export class Serwer {
  #zglos;
  #plikStanu;
  #plikUstawien;
  #zapis = null;
  #kolejka = Promise.resolve();

  widziane = new Set();
  historia = new Map();
  trwa = new Set();
  ukarani = new Map();
  raporty = new Map();

  constructor(id, folder, zglos) {
    this.id = id;
    this.#zglos = zglos;
    this.#plikStanu = join(folder, 'migawki', `${id}.json`);
    this.#plikUstawien = join(folder, 'ustawienia', `${id}.json`);
    this.ustawienia = wczytajUstawienia(this.#plikUstawien);
    this.stan = new Stan(czytajMigawke(this.#plikStanu));
    this.zakonczonePrzedStartem = { ...this.stan.zakonczone };
  }

  zapisz() {
    clearTimeout(this.#zapis);
    this.#zapis = null;
    this.#naDysk(() => zapiszJson(this.#plikStanu, this.stan));
  }

  zapiszPozniej() {
    this.#zapis ??= setTimeout(() => this.zapisz(), PRZERWA_ZAPISU);
  }

  zapiszUstawienia() {
    this.#naDysk(() => zapiszUstawienia(this.#plikUstawien, this.ustawienia));
  }

  #naDysk(praca) {
    try {
      praca();
    } catch (blad) {
      this.#zglos(blad);
    }
  }

  zamien(stareId, noweId) {
    this.stan.zamienniki[stareId] = noweId;
    if (zamienWUstawieniach(this.ustawienia, stareId, noweId)) this.zapiszUstawienia();
    this.zapisz();
  }

  poKolei(praca) {
    const wynik = this.#kolejka.then(praca);
    this.#kolejka = wynik.catch(() => {});
    return wynik;
  }

  wyjmij(sprawca, klucz) {
    const wpisy = this.historia.get(sprawca) ?? [];
    const pasuje = (w) => !klucz || w.klucz === klucz;
    this.historia.set(
      sprawca,
      wpisy.filter((w) => !pasuje(w)),
    );
    return wpisy.filter(pasuje);
  }

  zakoncz(sprawca, wpisy) {
    const poKolei = wpisy.map((w) => w.wpis.id).sort(wedlugId);
    if (poKolei.length) this.stan.zakonczone[sprawca] = poKolei.at(-1);
  }

  posprzataj(teraz) {
    for (const id of this.widziane) if (teraz - czasZId(id) > PAMIEC_WPISOW) this.widziane.delete(id);
    for (const [sprawca, wpisy] of this.historia) {
      const swieze = wpisy.filter((w) => teraz - w.kiedy < PAMIEC_WPISOW);
      if (swieze.length) this.historia.set(sprawca, swieze);
      else this.historia.delete(sprawca);
    }
    for (const [sprawca, kiedy] of this.ukarani) if (teraz - kiedy > PO_KARZE) this.ukarani.delete(sprawca);
    for (const [sprawca, { kiedy }] of this.raporty) if (teraz - kiedy > PO_KARZE) this.raporty.delete(sprawca);
    for (const [sprawca, id] of Object.entries(this.stan.zakonczone)) {
      if (teraz - czasZId(id) > PAMIEC_WPISOW) delete this.stan.zakonczone[sprawca];
    }
    this.stan.posprzataj(teraz);
  }
}
