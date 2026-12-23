import { kod } from './narzedzia.js';
import { kreska, tekst, wiadomosc } from './wyglad.js';

const NAJWIECEJ_BLEDOW = 8;

export function trescRaportu({ sprawca, nazwa, klucz, ile, minuty, kara, wynik, gotowy }, t, podpis) {
  const tylkoLog = kara.kara === 'log';
  const tytul = tylkoLog ? 'podejrzane' : kara.ok ? 'zatrzymany' : 'trwa';

  const opisKary = () => {
    if (!kara.ok) return t('raport.kara_nie', { powod: kara.zaNisko ? t('raport.za_nisko') : kara.tresc });
    return t(kara.nieobecny ? 'raport.kara_nieobecny' : 'raport.kara', { kara: t(`kara.${kara.kara}`) });
  };

  const licznik = (klucz, grupa) => {
    const lista = Object.entries(grupa)
      .filter(([, ile]) => ile)
      .map(([nazwa, ile]) => t(`raport.${nazwa}`, { ile }));
    return lista.length ? [t(`raport.${klucz}`, { lista: lista.join(', ') })] : [];
  };

  const skutki = () => {
    if (tylkoLog) return [t('raport.tylko_log')];
    if (!gotowy) return [t('raport.naprawiam')];
    const linie = [
      ...licznik('usuniete', wynik.usuniete),
      ...licznik('odtworzone', wynik.odtworzone),
      ...licznik('zdjete', wynik.zdjete),
      ...(wynik.wyrzuceni ? [t('raport.wyrzuceni', { ile: wynik.wyrzuceni })] : []),
      ...(wynik.vanity ? [t('raport.vanity', { kod: wynik.vanity })] : []),
    ];
    return linie.length ? linie : [t('raport.nic')];
  };

  const bledy = gotowy ? wynik.bledy : [];
  const listaBledow = [
    ...bledy.slice(0, NAJWIECEJ_BLEDOW),
    ...(bledy.length > NAJWIECEJ_BLEDOW ? [t('raport.wiecej', { ile: bledy.length - NAJWIECEJ_BLEDOW })] : []),
  ];

  const naglowek = [
    `## ${t(`raport.${tytul}`)}`,
    t('raport.sprawca', { nazwa: nazwa ? kod(nazwa) : '', id: sprawca }),
    t('raport.za_co', { akcja: t(`akcja.${klucz}`), ile, minuty }),
    opisKary(),
  ];

  const elementy = [tekst(naglowek.join('\n')), kreska(), tekst(skutki().join('\n'))];
  if (listaBledow.length) {
    const linie = [`### ${t('raport.bledy')}`, ...listaBledow.map((blad) => `- ${blad}`)];
    elementy.push(kreska(), tekst(linie.join('\n')));
  }
  return wiadomosc(elementy, podpis);
}

export class Raporty {
  #api;
  #t;
  #podpis;
  #zglos;

  constructor({ api, t, podpis, zglos }) {
    this.#api = api;
    this.#t = t;
    this.#podpis = podpis;
    this.#zglos = zglos;
  }

  async wyslij(serwer, raport) {
    const tresc = trescRaportu(raport, this.#t, this.#podpis);
    const { kanal_logow: logi } = serwer.ustawienia;
    await Promise.all([
      serwer.stan.kanaly[logi] && this.#dostarcz(raport, 'logi', logi, tresc),
      this.#prywatnie(raport, serwer.stan.wlasciciel, tresc),
    ]);
  }

  async #prywatnie(raport, wlasciciel, tresc) {
    try {
      const kanal = raport.wyslane.pv?.kanal ?? (await this.#api.prywatny(wlasciciel)).id;
      await this.#dostarcz(raport, 'pv', kanal, tresc);
    } catch (blad) {
      this.#zglos(blad);
    }
  }

  async #dostarcz({ wyslane }, miejsce, kanal, tresc) {
    const poprzednia = wyslane[miejsce];
    if (poprzednia?.kanal === kanal) {
      try {
        await this.#api.popraw(kanal, poprzednia.id, tresc);
        return;
      } catch (blad) {
        this.#zglos(blad);
      }
    }
    try {
      const { id } = await this.#api.napisz(kanal, tresc);
      wyslane[miejsce] = { kanal, id };
    } catch (blad) {
      this.#zglos(blad);
    }
  }
}
