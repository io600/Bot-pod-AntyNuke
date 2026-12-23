import { RateLimitError, REST } from '@discordjs/rest';
import { Routes } from 'discord-api-types/v10';
import { czekaj } from './narzedzia.js';

const NAJDLUZSZE_CZEKANIE = 60_000;
const PRZERWY_PO_BLEDZIE = [500, 1000, 2000, 4000];

const ileCzekac = ({ timeToReset, retryAfter, sublimitTimeout }) => Math.max(timeToReset, retryAfter, sublimitTimeout);

export const zaDlugo = (limit) => ileCzekac(limit) > NAJDLUZSZE_CZEKANIE;

export const nieMaGo = (blad) => blad.status === 404;

export const chwilowy = ({ status, code, name }) =>
  status ? status === 429 || status >= 500 : typeof code === 'string' || name === 'AbortError';

export async function wytrwale(praca, { przerwa, zglos, potrzebne = () => true }) {
  for (let zgloszone = false; potrzebne(); zgloszone = true) {
    try {
      return await praca();
    } catch (blad) {
      if (!chwilowy(blad)) throw blad;
      if (!zgloszone) zglos(blad);
      await czekaj(przerwa);
    }
  }
  return null;
}

export class StalyRest extends REST {
  setToken(token) {
    return token ? super.setToken(token) : this;
  }
}

export class Api {
  #rest;
  #t;

  constructor(rest, t) {
    this.#rest = rest;
    this.#t = t;
  }

  async #wyslij(method, fullRoute, opcje, przerwy = PRZERWY_PO_BLEDZIE) {
    try {
      return await this.#rest.request({ method, fullRoute, ...opcje });
    } catch (blad) {
      if (blad instanceof RateLimitError) {
        const ile = Math.round(ileCzekac(blad) / 60_000);
        throw Object.assign(new Error(this.#t('blad.limit', { ile })), { status: 429 });
      }
      if (!chwilowy(blad) || !przerwy.length) throw blad;
    }
    const [przerwa, ...kolejne] = przerwy;
    await czekaj(przerwa);
    return this.#wyslij(method, fullRoute, opcje, kolejne);
  }

  komendy(aplikacja, lista) {
    return this.#wyslij('PUT', Routes.applicationCommands(aplikacja), { body: lista });
  }

  odpowiedz({ id, token }, body) {
    return this.#wyslij('POST', Routes.interactionCallback(id, token), { body, auth: false });
  }

  osoba(serwer, osoba) {
    return this.#wyslij('GET', Routes.guildMember(serwer, osoba));
  }

  osoby(serwer, po) {
    const query = new URLSearchParams({ limit: 1000, after: po });
    return this.#wyslij('GET', Routes.guildMembers(serwer), { query });
  }

  rejestr(serwer, przed) {
    const query = new URLSearchParams({ limit: 100, ...(przed && { before: przed }) });
    return this.#wyslij('GET', Routes.guildAuditLog(serwer), { query });
  }

  zbanuj(serwer, osoba, reason) {
    return this.#wyslij('PUT', Routes.guildBan(serwer, osoba), { body: {}, reason });
  }

  odbanuj(serwer, osoba, reason) {
    return this.#wyslij('DELETE', Routes.guildBan(serwer, osoba), { reason });
  }

  wyrzuc(serwer, osoba, reason) {
    return this.#wyslij('DELETE', Routes.guildMember(serwer, osoba), { reason });
  }

  zmienOsobe(serwer, osoba, body, reason) {
    return this.#wyslij('PATCH', Routes.guildMember(serwer, osoba), { body, reason });
  }

  zabierzRole(serwer, osoba, rola, reason) {
    return this.#wyslij('DELETE', Routes.guildMemberRole(serwer, osoba, rola), { reason });
  }

  role(serwer) {
    return this.#wyslij('GET', Routes.guildRoles(serwer));
  }

  nowaRola(serwer, body, reason) {
    return this.#wyslij('POST', Routes.guildRoles(serwer), { body, reason });
  }

  zmienRole(serwer, rola, body, reason) {
    return this.#wyslij('PATCH', Routes.guildRole(serwer, rola), { body, reason });
  }

  ulozRole(serwer, body, reason) {
    return this.#wyslij('PATCH', Routes.guildRoles(serwer), { body, reason });
  }

  usunRole(serwer, rola, reason) {
    return this.#wyslij('DELETE', Routes.guildRole(serwer, rola), { reason });
  }

  nowyKanal(serwer, body, reason) {
    return this.#wyslij('POST', Routes.guildChannels(serwer), { body, reason });
  }

  zmienKanal(kanal, body, reason) {
    return this.#wyslij('PATCH', Routes.channel(kanal), { body, reason });
  }

  ulozKanaly(serwer, body, reason) {
    return this.#wyslij('PATCH', Routes.guildChannels(serwer), { body, reason });
  }

  ustawDostep(kanal, rola, body, reason) {
    return this.#wyslij('PUT', Routes.channelPermission(kanal, rola), { body, reason });
  }

  usunKanal(kanal, reason) {
    return this.#wyslij('DELETE', Routes.channel(kanal), { reason });
  }

  usunWebhook(webhook, reason) {
    return this.#wyslij('DELETE', Routes.webhook(webhook), { reason });
  }

  prywatny(osoba) {
    return this.#wyslij('POST', Routes.userChannels(), { body: { recipient_id: osoba } });
  }

  napisz(kanal, body) {
    return this.#wyslij('POST', Routes.channelMessages(kanal), { body });
  }

  popraw(kanal, wiadomosc, body) {
    return this.#wyslij('PATCH', Routes.channelMessage(kanal, wiadomosc), { body });
  }
}
