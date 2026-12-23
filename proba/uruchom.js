import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const plik = (sciezka) => fileURLToPath(new URL(`../${sciezka}`, import.meta.url));

const PROGRAM_RUST = process.env.ANTYNUKE_RUST ?? plik('rust/target/release/antynuke');

const POLECENIA = {
  js: [process.execPath, plik('js/src/index.js')],
  rust: [PROGRAM_RUST],
};

export const WERSJE = process.env.WERSJE?.split(',') ?? (existsSync(PROGRAM_RUST) ? ['js', 'rust'] : ['js']);

export const NAPRAWA_PO = 400;

export const czekaj = (ms) => new Promise((gotowe) => setTimeout(gotowe, ms));

const foldery = [];
process.once('exit', () => foldery.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

export function nowyFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'antynuke-'));
  foldery.push(folder);
  return folder;
}

export async function doczekaj(co, warunek, limit = 15_000) {
  const koniec = Date.now() + limit;
  while (!warunek()) {
    if (Date.now() > koniec) throw new Error(`Nie doczekano: ${co}`);
    await czekaj(20);
  }
}

export function uruchom(wersja, discord, { folder = nowyFolder(), jezyk = 'pl', env = {} } = {}) {
  const [program, ...argumenty] = POLECENIA[wersja];
  const proces = spawn(program, argumenty, {
    cwd: folder,
    env: {
      PATH: process.env.PATH,
      TOKEN: discord.token,
      DISCORD_API: discord.adres,
      JEZYK: jezyk,
      PRZERWA_MS: String(NAPRAWA_PO),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const bot = { wersja, folder, wyjscie: '', kod: null };
  for (const strumien of [proces.stdout, proces.stderr]) {
    strumien.setEncoding('utf8').on('data', (tekst) => (bot.wyjscie += tekst));
  }
  const koniec = new Promise((gotowe) => proces.once('exit', (kod, sygnal) => gotowe((bot.kod = kod ?? sygnal))));

  bot.koniec = () => koniec;
  bot.gotowy = () =>
    doczekaj('gotowość', () => /ochrona gotowa|protection ready/.test(bot.wyjscie) || bot.kod !== null);
  bot.zatrzymaj = (sygnal = 'SIGTERM') => {
    proces.kill(sygnal);
    return koniec;
  };
  return bot;
}

export async function cisza(discord, ms = NAPRAWA_PO * 2.5) {
  const liczba = () => discord.zadania.length;
  for (let poprzednio = -1; poprzednio !== liczba();) {
    poprzednio = liczba();
    await czekaj(ms);
  }
}

export async function wykonaj(kroki, przerwa = 4) {
  let odmowy = 0;
  for (const krok of kroki) {
    try {
      krok();
    } catch (blad) {
      if (![403, 404].includes(blad.status)) throw blad;
      odmowy++;
    }
    await czekaj(przerwa);
  }
  return odmowy;
}
