import { HTTPError } from '@discordjs/rest';

const EPOKA_DISCORDA = 1420070400000n;

export const czasZId = (id) => Number((BigInt(id) >> 22n) + EPOKA_DISCORDA);

export const wedlugId = (a, b) => Number(BigInt(a) - BigInt(b));

export const czekaj = (ms) => new Promise((gotowe) => setTimeout(gotowe, ms));

export const trescBledu = (blad) =>
  blad instanceof HTTPError
    ? `HTTP ${blad.status}`
    : (blad.rawError?.message ?? (blad.message || blad.code || blad.name));

export const kod = (tekst) => `\`${String(tekst).replaceAll('`', "'")}\``;

export async function rownolegle(lista, praca, ile = 5) {
  const kolejka = [...lista];
  const pracownik = async () => {
    while (kolejka.length) await praca(kolejka.shift());
  };
  await Promise.all(Array.from({ length: Math.min(ile, kolejka.length) }, pracownik));
}
