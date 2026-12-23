import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const CUDZYSLOWY = ['"', "'", '`'];

function znajdzEnv(folder) {
  const plik = join(folder, '.env');
  if (statSync(plik, { throwIfNoEntry: false })?.isFile()) return plik;
  const wyzej = dirname(folder);
  return wyzej === folder ? null : znajdzEnv(wyzej);
}

function wartosc(surowa) {
  const [znak] = surowa;
  const koniec = CUDZYSLOWY.includes(znak) ? surowa.indexOf(znak, 1) : -1;
  if (koniec < 0) return surowa.split('#')[0].trimEnd();
  const tresc = surowa.slice(1, koniec);
  return znak === '"' ? tresc.replaceAll('\\n', '\n') : tresc;
}

export function czytajEnv(tekst) {
  const wynik = {};
  for (const linia of tekst.replace(/^\uFEFF/, '').split('\n')) {
    const [, klucz, surowa] = linia.trim().match(/^([^#=][^=]*)=(.*)$/) ?? [];
    const nazwa = klucz?.replace(/^export /, '').trim();
    if (nazwa) wynik[nazwa] = wartosc(surowa.trim());
  }
  return wynik;
}

export function wczytajKonfig() {
  const plik = znajdzEnv(process.cwd());
  const zPliku = plik ? czytajEnv(readFileSync(plik, 'utf8')) : {};
  const { TOKEN, JEZYK, PODPIS, DANE, DISCORD_API, PRZERWA_MS } = { ...zPliku, ...process.env };
  return {
    token: TOKEN?.trim() ?? '',
    jezyk: JEZYK?.trim().toLowerCase() === 'en' ? 'en' : 'pl',
    podpis: PODPIS ?? 'by [AquaCode](https://discord.gg/aquacode)',
    dane: resolve(plik ? dirname(plik) : process.cwd(), DANE || 'dane'),
    api: DISCORD_API || 'https://discord.com',
    przerwa: Number(PRZERWA_MS) || 8000,
  };
}
