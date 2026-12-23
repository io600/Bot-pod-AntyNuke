import { readFileSync } from 'node:fs';

const czytaj = (nazwa) => JSON.parse(readFileSync(new URL(`../../wspolne/${nazwa}.json`, import.meta.url), 'utf8'));

export const domyslne = czytaj('domyslne');

export function tlumacz(jezyk) {
  const slownik = czytaj(jezyk);
  return (klucz, dane = {}) => slownik[klucz].replace(/\{(\w+)\}/g, (_, nazwa) => String(dane[nazwa] ?? ''));
}
