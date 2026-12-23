import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function czytajJson(plik) {
  let tekst;
  try {
    tekst = readFileSync(plik, 'utf8');
  } catch (blad) {
    if (blad.code === 'ENOENT') return null;
    throw blad;
  }
  return JSON.parse(tekst);
}

export function zapiszJson(plik, dane, wciecie = 0) {
  mkdirSync(dirname(plik), { recursive: true });
  const tymczasowy = `${plik}.tmp`;
  writeFileSync(tymczasowy, JSON.stringify(dane, null, wciecie));
  renameSync(tymczasowy, plik);
}
