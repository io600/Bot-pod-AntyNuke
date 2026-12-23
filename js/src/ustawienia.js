import { czytajJson, zapiszJson } from './pliki.js';
import { domyslne } from './teksty.js';

export const KARY = ['kick', 'ban', 'role', 'log', 'brak'];

const NAJWIEKSZY_LIMIT = 50;
const NAJWIECEJ_MINUT = 60;

export function akcjaZFormularza({ limit, minuty, kara }) {
  const liczba = (tekst, max) => {
    const cyfry = String(tekst).trim();
    const wynik = /^\d{1,2}$/.test(cyfry) ? Number(cyfry) : 0;
    return wynik >= 1 && wynik <= max ? wynik : null;
  };
  const akcja = { limit: liczba(limit, NAJWIEKSZY_LIMIT), minuty: liczba(minuty, NAJWIECEJ_MINUT), kara };
  return akcja.limit && akcja.minuty && KARY.includes(kara) ? akcja : null;
}

const wZakresie = (liczba, max) => Number.isInteger(liczba) && liczba >= 1 && liczba <= max;

const poprawnaAkcja = ({ limit, minuty, kara }) =>
  wZakresie(limit, NAJWIEKSZY_LIMIT) && wZakresie(minuty, NAJWIECEJ_MINUT) && KARY.includes(kara);

const toId = (wartosc) => typeof wartosc === 'string' && /^[1-9]\d*$/.test(wartosc);

const toLista = (wartosc) => Array.isArray(wartosc) && wartosc.every(toId);

export function scal(zapisane) {
  const { wlaczone, kanal_logow, whitelist, akcje } = zapisane ?? {};
  const scalone = {
    wlaczone: wlaczone ?? domyslne.wlaczone,
    kanal_logow: kanal_logow ?? null,
    whitelist: { osoby: whitelist?.osoby ?? [], role: whitelist?.role ?? [] },
    akcje: Object.fromEntries(
      Object.entries(domyslne.akcje).map(([klucz, akcja]) => {
        const { limit, minuty, kara } = { ...akcja, ...akcje?.[klucz] };
        return [klucz, { limit, minuty, kara }];
      }),
    ),
  };
  const poprawne =
    typeof scalone.wlaczone === 'boolean' &&
    (scalone.kanal_logow === null || toId(scalone.kanal_logow)) &&
    toLista(scalone.whitelist.osoby) &&
    toLista(scalone.whitelist.role) &&
    Object.values(scalone.akcje).every(poprawnaAkcja);
  if (!poprawne) throw new TypeError('ustawienia');
  return scalone;
}

export const wczytajUstawienia = (plik) => scal(czytajJson(plik));

export const zapiszUstawienia = (plik, ustawienia) => zapiszJson(plik, ustawienia, 2);

export function zamienWUstawieniach(ustawienia, stareId, noweId) {
  const { whitelist, kanal_logow: logi } = ustawienia;
  if (logi !== stareId && !whitelist.role.includes(stareId)) return false;
  if (logi === stareId) ustawienia.kanal_logow = noweId;
  whitelist.role = whitelist.role.map((id) => (id === stareId ? noweId : id));
  return true;
}
