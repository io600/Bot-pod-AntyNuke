import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import {
  AuditLogEvent,
  ChannelType,
  GatewayOpcodes,
  GuildMFALevel,
  OverwriteType,
  PermissionFlagsBits,
} from 'discord-api-types/v10';
import { WebSocketServer } from 'ws';

const EPOKA_DISCORDA = 1420070400000;
const POTRZEBNE_INTENCJE = 7;

let numer = 0;
export const nowyId = (kiedy = Date.now()) =>
  String((BigInt(kiedy - EPOKA_DISCORDA) << 22n) + BigInt(++numer % 4_194_304));

class Odmowa extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}

const brak = (code, co) => new Odmowa(404, code, `Unknown ${co}`);
const bezUprawnien = () => new Odmowa(403, 50013, 'Missing Permissions');
const zleDane = (message, code = 50035) => new Odmowa(400, code, message);

const { Administrator } = PermissionFlagsBits;

const TYLKO_Z_2FA = [
  'KickMembers',
  'BanMembers',
  'ManageChannels',
  'ManageGuild',
  'ManageRoles',
  'ManageWebhooks',
].reduce((suma, nazwa) => suma | PermissionFlagsBits[nazwa], 0n);

export const odNajnizszej = (a, b) => a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? 1 : -1);

const KANALY_SPOLECZNOSCI = [ChannelType.GuildAnnouncement, ChannelType.GuildStageVoice];

export class Discord {
  nazwy = new Map();
  zadania = [];
  wiadomosci = [];
  odpowiedzi = [];
  komendy = [];
  bledy = [];
  przeszkody = [];
  #sesje = new Set();
  #licznikZdarzen = 0;

  constructor({
    token = 'zmyslony-token',
    skutkiPrzedKasowaniem = false,
    intencjeWlaczone = true,
    bez2fa = false,
    przeszkody = [],
  } = {}) {
    Object.assign(this, { token, skutkiPrzedKasowaniem, intencjeWlaczone, bez2fa });
    for (const przeszkoda of przeszkody) this.przeszkadzaj(...przeszkoda);
  }

  #nazwij(id, rodzaj, nazwa) {
    this.nazwy.set(id, `${rodzaj} ${nazwa}`);
  }

  podpisz(dane) {
    const ulozone = (_, wartosc) =>
      wartosc && typeof wartosc === 'object' && !Array.isArray(wartosc)
        ? Object.fromEntries(Object.entries(wartosc).sort(([a], [b]) => (a < b ? -1 : 1)))
        : wartosc;
    return JSON.stringify(dane, ulozone).replace(/\d{17,20}/g, (id) => `[${this.nazwy.get(id) ?? 'nieznane'}]`);
  }

  async start() {
    this.http = createServer((zadanie, odpowiedz) => this.#przyjmij(zadanie, odpowiedz));
    this.ws = new WebSocketServer({ server: this.http });
    this.ws.on('connection', (gniazdo) => this.#polacz(gniazdo));
    await new Promise((gotowe) => this.http.listen(0, '127.0.0.1', gotowe));
    this.adres = `http://127.0.0.1:${this.http.address().port}`;
    return this;
  }

  async stop() {
    for (const gniazdo of this.#sesje) gniazdo.terminate();
    this.ws.close();
    this.http.closeAllConnections();
    await new Promise((gotowe) => this.http.close(gotowe));
  }

  zalozSerwer({ id = nowyId(), nazwa, wlasciciel, bot, vanity = null, funkcje = [], wymaga2fa = false }) {
    this.serwer = {
      id,
      nazwa,
      wlasciciel,
      vanity,
      funkcje,
      wymaga2fa,
      dolaczyl: new Date(Date.now() - 86_400_000).toISOString(),
      role: new Map(),
      kanaly: new Map(),
      osoby: new Map(),
      bany: new Map(),
      webhooki: new Map(),
      rejestr: [],
    };
    this.bot = bot;
    this.#nazwij(id, 'serwer', nazwa);
    this.serwer.role.set(id, this.#nowaRola({ id, name: '@everyone', permissions: '0', position: 0 }));
    return this.serwer;
  }

  #nowaRola(dane) {
    return {
      id: nowyId(),
      name: 'new role',
      permissions: '0',
      color: 0,
      colors: { primary_color: dane.color ?? 0, secondary_color: null, tertiary_color: null },
      hoist: false,
      mentionable: false,
      managed: false,
      icon: null,
      unicode_emoji: null,
      flags: 0,
      ...dane,
    };
  }

  #nowyKanal(dane) {
    return {
      id: nowyId(),
      guild_id: this.serwer.id,
      type: ChannelType.GuildText,
      name: 'kanal',
      parent_id: null,
      position: 0,
      permission_overwrites: [],
      flags: 0,
      nsfw: false,
      ...(dane.type === ChannelType.GuildCategory ? {} : { topic: null, rate_limit_per_user: 0 }),
      ...dane,
    };
  }

  dodajRole(dane) {
    const rola = this.#nowaRola({ position: this.serwer.role.size, ...dane });
    this.serwer.role.set(rola.id, rola);
    this.#nazwij(rola.id, 'rola', rola.name);
    return rola.id;
  }

  dodajKanal(dane) {
    const kanal = this.#nowyKanal({ position: this.serwer.kanaly.size, ...dane });
    this.serwer.kanaly.set(kanal.id, kanal);
    this.#nazwij(kanal.id, 'kanal', kanal.name);
    return kanal.id;
  }

  dodajOsobe(username, roles = [], { bot, id = nowyId() } = {}) {
    this.#nazwij(id, 'osoba', username);
    this.#nazwij(`9${id}`, 'pv', username);
    this.serwer.osoby.set(id, {
      user: { id, username, global_name: null, avatar: null, discriminator: '0', ...(bot && { bot: true }) },
      roles,
      joined_at: this.serwer.dolaczyl,
      communication_disabled_until: null,
      flags: 0,
    });
    return id;
  }

  wyslij(t, d) {
    for (const gniazdo of this.#sesje) this.#dispatch(gniazdo, t, d);
  }

  #dispatch(gniazdo, t, d) {
    gniazdo.send(JSON.stringify({ op: GatewayOpcodes.Dispatch, t, s: ++this.#licznikZdarzen, d }));
  }

  opiszSerwer() {
    const { id, nazwa, wlasciciel, dolaczyl, funkcje, wymaga2fa, vanity, role, kanaly, osoby } = this.serwer;
    return {
      id,
      name: nazwa,
      owner_id: wlasciciel,
      joined_at: dolaczyl,
      features: funkcje,
      vanity_url_code: vanity,
      large: false,
      unavailable: false,
      member_count: osoby.size,
      roles: [...role.values()],
      channels: [...kanaly.values()].map(({ guild_id: _, ...kanal }) => kanal),
      members: [osoby.get(this.bot)].filter(Boolean),
      threads: [],
      presences: [],
      voice_states: [],
      stage_instances: [],
      guild_scheduled_events: [],
      soundboard_sounds: [],
      emojis: [],
      stickers: [],
      verification_level: 0,
      default_message_notifications: 0,
      explicit_content_filter: 0,
      mfa_level: wymaga2fa ? GuildMFALevel.Elevated : GuildMFALevel.None,
      premium_tier: 0,
      nsfw_level: 0,
      system_channel_flags: 0,
      preferred_locale: 'pl',
      afk_timeout: 300,
      premium_progress_bar_enabled: false,
    };
  }

  #polacz(gniazdo) {
    gniazdo.on('error', () => {});
    gniazdo.on('close', () => this.#sesje.delete(gniazdo));
    gniazdo.send(JSON.stringify({ op: GatewayOpcodes.Hello, d: { heartbeat_interval: 41_250 } }));
    gniazdo.on('message', (surowe) => {
      const { op, d } = JSON.parse(surowe);
      if (op === GatewayOpcodes.Heartbeat) gniazdo.send(JSON.stringify({ op: GatewayOpcodes.HeartbeatAck }));
      if (op === GatewayOpcodes.Resume) gniazdo.send(JSON.stringify({ op: GatewayOpcodes.InvalidSession, d: false }));
      if (op !== GatewayOpcodes.Identify) return;
      if (d.token.replace(/^Bot /, '') !== this.token) return gniazdo.close(4004, 'Authentication failed.');
      if (d.intents !== POTRZEBNE_INTENCJE) this.bledy.push(`intencje ${d.intents}`);
      if (!this.intencjeWlaczone) return gniazdo.close(4014, 'Disallowed intent(s).');
      this.#sesje.add(gniazdo);
      this.#dispatch(gniazdo, 'READY', {
        v: 10,
        user: {
          ...this.serwer.osoby.get(this.bot).user,
          verified: true,
          email: null,
          flags: 0,
          mfa_enabled: !this.bez2fa,
        },
        guilds: [{ id: this.serwer.id, unavailable: true }],
        session_id: randomUUID(),
        resume_gateway_url: this.adres.replace('http', 'ws'),
        application: { id: this.bot, flags: 0 },
      });
      this.#dispatch(gniazdo, 'GUILD_CREATE', this.opiszSerwer());
    });
  }

  zerwijSesje() {
    for (const gniazdo of this.#sesje) gniazdo.close(4009, 'Session timed out');
  }

  przeszkadzaj(wzor, status, { ile = 1, pomin = 0, za = 1 } = {}) {
    this.przeszkody.push({ wzor, status, ile, pomin, za });
  }

  #przeszkoda(opis) {
    const przeszkoda = this.przeszkody.find(({ wzor, ile }) => ile > 0 && wzor.test(opis));
    if (!przeszkoda || przeszkoda.pomin-- > 0) return null;
    przeszkoda.ile--;
    return przeszkoda;
  }

  async #przyjmij(zadanie, odpowiedz) {
    const { pathname, searchParams } = new URL(zadanie.url, this.adres);
    const sciezka = pathname.replace(/^\/api\/v10/, '');
    let surowe = '';
    for await (const kawalek of zadanie) surowe += kawalek;
    const cialo = surowe ? JSON.parse(surowe) : undefined;
    const naglowek = zadanie.headers['x-audit-log-reason'];
    const powod = naglowek && decodeURIComponent(naglowek);
    const wyslij = (status, tresc) => {
      odpowiedz.writeHead(status, tresc === undefined ? {} : { 'content-type': 'application/json' });
      odpowiedz.end(tresc === undefined ? undefined : JSON.stringify(tresc));
    };
    this.zadania.push({ metoda: zadanie.method, sciezka, cialo, powod, kiedy: Date.now() });
    const przeszkoda = this.#przeszkoda(`${zadanie.method} ${sciezka}`);
    if (przeszkoda?.status === 429) {
      odpowiedz.setHeader('retry-after', String(przeszkoda.za));
      wyslij(429, { message: 'You are being rate limited.', retry_after: przeszkoda.za, global: false });
      return;
    }
    if (przeszkoda?.status === 0) return void zadanie.socket.destroy();
    if (przeszkoda) {
      odpowiedz.writeHead(przeszkoda.status, { 'content-type': 'text/html' });
      odpowiedz.end('<html>Bad Gateway</html>');
      return;
    }
    try {
      const zToken = !sciezka.startsWith('/interactions/');
      if (zToken && zadanie.headers.authorization !== `Bot ${this.token}`)
        throw new Odmowa(401, 0, '401: Unauthorized');
      const wynik = this.#wykonaj(zadanie.method, sciezka, cialo, searchParams, powod);
      wyslij(wynik === undefined ? 204 : 200, wynik);
    } catch (blad) {
      if (!(blad instanceof Odmowa)) {
        this.bledy.push(`${zadanie.method} ${sciezka}: ${blad.stack}`);
        wyslij(500, { code: 0, message: 'Internal Server Error' });
        return;
      }
      wyslij(blad.status, { code: blad.code, message: blad.message });
    }
  }

  #wykonaj(metoda, sciezka, cialo, parametry, powod) {
    const kto = this.bot;
    const czesci = sciezka.split('/').slice(1);
    const [glowne, id, dalej, cel, rodzaj, rola] = czesci;
    const trasa = `${metoda} ${czesci.map((c) => (/^\d+$/.test(c) ? '#' : c)).join('/')}`;

    if (glowne === 'guilds' && id !== this.serwer.id) throw brak(10004, 'Guild');
    if (glowne === 'interactions') return void this.odpowiedzi.push({ id, token: dalej, cialo });

    switch (trasa) {
      case 'GET gateway':
      case 'GET gateway/bot':
        return {
          url: this.adres.replace('http', 'ws'),
          shards: 1,
          session_start_limit: { total: 1000, remaining: 1000, reset_after: 0, max_concurrency: 1 },
        };
      case 'PUT applications/#/commands':
        this.komendy = cialo;
        return cialo.map((komenda) => ({ id: nowyId(), application_id: id, version: nowyId(), ...komenda }));
      case 'GET guilds/#/members/#':
        return this.#osoba(cel);
      case 'GET guilds/#/members': {
        const po = BigInt(parametry.get('after') ?? 0);
        return [...this.serwer.osoby.values()]
          .filter(({ user }) => BigInt(user.id) > po)
          .sort((a, b) => (BigInt(a.user.id) < BigInt(b.user.id) ? -1 : 1))
          .slice(0, Number(parametry.get('limit') ?? 1));
      }
      case 'GET guilds/#/audit-logs': {
        const przed = parametry.has('before') ? BigInt(parametry.get('before')) : null;
        const wpisy = this.serwer.rejestr
          .filter((wpis) => przed === null || BigInt(wpis.id) < przed)
          .reverse()
          .slice(0, Number(parametry.get('limit') ?? 50));
        return { audit_log_entries: wpisy, users: [], webhooks: [], integrations: [], threads: [] };
      }
      case 'PUT guilds/#/bans/#':
        return this.zbanuj(kto, cel, powod);
      case 'DELETE guilds/#/bans/#':
        return this.odbanuj(kto, cel);
      case 'DELETE guilds/#/members/#':
        return this.wyrzuc(kto, cel, powod);
      case 'PATCH guilds/#/members/#':
        return this.zmienOsobe(kto, cel, cialo);
      case 'PUT guilds/#/members/#/roles/#':
        return this.nadajRole(kto, cel, rola);
      case 'DELETE guilds/#/members/#/roles/#':
        return this.zabierzRole(kto, cel, rola);
      case 'GET guilds/#/roles':
        return this.#role();
      case 'POST guilds/#/roles':
        return this.zalozRole(kto, cialo);
      case 'PATCH guilds/#/roles':
        return this.ulozRole(kto, cialo);
      case 'PATCH guilds/#/roles/#':
        return this.zmienRole(kto, cel, cialo);
      case 'DELETE guilds/#/roles/#':
        return this.skasujRole(kto, cel);
      case 'POST guilds/#/channels':
        return this.zalozKanal(kto, cialo);
      case 'PATCH guilds/#/channels':
        return this.ulozKanaly(kto, cialo);
      case 'PATCH channels/#':
        return this.zmienKanal(kto, id, cialo);
      case 'DELETE channels/#':
        return this.skasujKanal(kto, id);
      case 'PUT channels/#/permissions/#':
        return this.ustawDostep(kto, id, cel, cialo);
      case 'DELETE webhooks/#':
        return this.skasujWebhook(kto, id);
      case 'POST users/@me/channels':
        return { id: `9${cialo.recipient_id}`, type: ChannelType.DM };
      case 'POST channels/#/messages':
        return this.#napisz(id, cialo);
      case 'PATCH channels/#/messages/#':
        return this.#popraw(id, cel, cialo);
      default:
        throw brak(0, `route ${trasa} ${rodzaj ?? ''}`);
    }
  }

  #napisz(kanal, cialo) {
    if (!kanal.startsWith('9') || this.serwer.kanaly.has(kanal)) this.#kanal(kanal);
    const wiadomosc = { id: nowyId(), kanal, cialo, zmian: 0 };
    this.wiadomosci.push(wiadomosc);
    this.#nazwij(wiadomosc.id, 'wiadomosc', this.nazwy.get(kanal));
    return { id: wiadomosc.id, channel_id: kanal };
  }

  #popraw(kanal, id, cialo) {
    const wiadomosc = this.wiadomosci.find((w) => w.id === id && w.kanal === kanal);
    if (!wiadomosc) throw brak(10008, 'Message');
    wiadomosc.cialo = cialo;
    wiadomosc.zmian++;
    return { id, channel_id: kanal };
  }

  #osoba(id) {
    return this.serwer.osoby.get(id) ?? this.#rzuc(brak(10007, 'Member'));
  }

  #rola(id) {
    return this.serwer.role.get(id) ?? this.#rzuc(brak(10011, 'Role'));
  }

  #kanal(id) {
    return this.serwer.kanaly.get(id) ?? this.#rzuc(brak(10003, 'Channel'));
  }

  #rzuc(blad) {
    throw blad;
  }

  #role() {
    return [...this.serwer.role.values()].sort(odNajnizszej);
  }

  #najwyzsza(osoba) {
    const jego = [this.serwer.id, ...this.#osoba(osoba).roles];
    return this.#role().findLast(({ id }) => jego.includes(id));
  }

  #uprawnienia(osoba) {
    if (osoba === this.serwer.wlasciciel) return ~0n;
    const role = [this.serwer.id, ...this.#osoba(osoba).roles];
    const suma = role.reduce((bity, id) => bity | BigInt(this.serwer.role.get(id)?.permissions ?? 0), 0n);
    return suma & Administrator ? ~0n : suma;
  }

  #wymagaj(kto, uprawnienie) {
    if (!this.serwer.osoby.has(kto)) throw new Odmowa(403, 50001, 'Missing Access');
    if (!(this.#uprawnienia(kto) & uprawnienie)) throw bezUprawnien();
    if (kto === this.bot && this.bez2fa && this.serwer.wymaga2fa && uprawnienie & TYLKO_Z_2FA) {
      throw new Odmowa(401, 60003, 'Two factor is required for this operation');
    }
  }

  zmienWymog2fa(wymaga2fa) {
    this.serwer.wymaga2fa = wymaga2fa;
    this.wyslij('GUILD_UPDATE', this.opiszSerwer());
  }

  #wymagajWyzszej(kto, rola) {
    if (kto !== this.serwer.wlasciciel && odNajnizszej(this.#najwyzsza(kto), rola) <= 0) throw bezUprawnien();
  }

  #wymagajSlabszego(kto, cel) {
    if (cel === this.serwer.wlasciciel) throw bezUprawnien();
    this.#wymagajWyzszej(kto, this.#najwyzsza(cel));
  }

  zapiszWRejestrze(kto, akcja, cel, zmiany = [], dodatki = {}) {
    const wpis = {
      id: nowyId(),
      user_id: kto,
      target_id: cel,
      action_type: akcja,
      ...(zmiany.length && { changes: zmiany }),
      ...dodatki,
    };
    this.serwer.rejestr.push(wpis);
    this.wyslij('GUILD_AUDIT_LOG_ENTRY_CREATE', { guild_id: this.serwer.id, ...wpis });
    return wpis;
  }

  zbanuj(kto, cel, powod) {
    this.#wymagaj(kto, PermissionFlagsBits.BanMembers);
    const osoba = this.serwer.osoby.get(cel);
    if (osoba) this.#wymagajSlabszego(kto, cel);
    this.serwer.bany.set(cel, { kto, powod });
    if (osoba) this.#wyjdz(cel);
    this.zapiszWRejestrze(kto, AuditLogEvent.MemberBanAdd, cel);
  }

  odbanuj(kto, cel) {
    this.#wymagaj(kto, PermissionFlagsBits.BanMembers);
    if (!this.serwer.bany.delete(cel)) throw brak(10026, 'Ban');
    this.zapiszWRejestrze(kto, AuditLogEvent.MemberBanRemove, cel);
  }

  wyrzuc(kto, cel) {
    this.#wymagaj(kto, PermissionFlagsBits.KickMembers);
    this.#osoba(cel);
    this.#wymagajSlabszego(kto, cel);
    this.#wyjdz(cel);
    this.zapiszWRejestrze(kto, AuditLogEvent.MemberKick, cel);
  }

  wyczysc(kto, cele) {
    this.#wymagaj(kto, PermissionFlagsBits.KickMembers);
    for (const cel of cele) this.#wyjdz(cel);
    const options = { delete_member_days: '7', members_removed: String(cele.length) };
    this.zapiszWRejestrze(kto, AuditLogEvent.MemberPrune, null, [], { options });
  }

  #wyjdz(id) {
    const { user } = this.#osoba(id);
    this.serwer.osoby.delete(id);
    this.wyslij('GUILD_MEMBER_REMOVE', { guild_id: this.serwer.id, user });
  }

  #oglosOsobe(id) {
    this.wyslij('GUILD_MEMBER_UPDATE', { guild_id: this.serwer.id, ...this.#osoba(id) });
  }

  zmienOsobe(kto, cel, { roles, communication_disabled_until: przerwa }) {
    const osoba = this.#osoba(cel);
    if (przerwa !== undefined) {
      this.#wymagaj(kto, PermissionFlagsBits.ModerateMembers);
      const old_value = osoba.communication_disabled_until;
      osoba.communication_disabled_until = przerwa;
      this.#oglosOsobe(cel);
      const zmiana = { key: 'communication_disabled_until', ...(old_value && { old_value }), new_value: przerwa };
      this.zapiszWRejestrze(kto, AuditLogEvent.MemberUpdate, cel, [zmiana]);
    }
    if (roles) {
      this.#wymagaj(kto, PermissionFlagsBits.ManageRoles);
      const dodane = roles.filter((id) => !osoba.roles.includes(id));
      const zabrane = osoba.roles.filter((id) => !roles.includes(id));
      for (const id of [...dodane, ...zabrane]) {
        const rola = this.#rola(id);
        if (rola.managed) throw bezUprawnien();
        this.#wymagajWyzszej(kto, rola);
      }
      osoba.roles = [...roles];
      this.#oglosOsobe(cel);
      this.#zapiszRoleOsoby(kto, cel, dodane, zabrane);
    }
    return osoba;
  }

  #zapiszRoleOsoby(kto, cel, dodane, zabrane) {
    const opisz = (lista) => lista.map((id) => ({ id, name: this.#rola(id).name }));
    const zmiany = [
      ...(dodane.length ? [{ key: '$add', new_value: opisz(dodane) }] : []),
      ...(zabrane.length ? [{ key: '$remove', new_value: opisz(zabrane) }] : []),
    ];
    if (zmiany.length) this.zapiszWRejestrze(kto, AuditLogEvent.MemberRoleUpdate, cel, zmiany);
  }

  nadajRole(kto, cel, rola) {
    this.zmienOsobe(kto, cel, { roles: [...new Set([...this.#osoba(cel).roles, rola])] });
  }

  zabierzRole(kto, cel, rola) {
    this.#rola(rola);
    this.zmienOsobe(kto, cel, { roles: this.#osoba(cel).roles.filter((id) => id !== rola) });
  }

  wejdzBot(kto, username, roles = []) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageGuild);
    const id = this.dodajOsobe(username, roles, { bot: true });
    this.wyslij('GUILD_MEMBER_ADD', { guild_id: this.serwer.id, ...this.#osoba(id) });
    this.zapiszWRejestrze(kto, AuditLogEvent.BotAdd, id);
    return id;
  }

  #oglosRole(typ, rola) {
    this.wyslij(typ, { guild_id: this.serwer.id, role: rola });
  }

  #przesunRole(odPozycji, oIle) {
    for (const rola of this.serwer.role.values()) {
      if (rola.id === this.serwer.id || rola.position < odPozycji) continue;
      rola.position += oIle;
      this.#oglosRole('GUILD_ROLE_UPDATE', rola);
    }
  }

  zalozRole(kto, dane) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageRoles);
    if (dane.permissions && BigInt(dane.permissions) & ~this.#uprawnienia(kto)) throw bezUprawnien();
    if (dane.unicode_emoji && !this.serwer.funkcje.includes('ROLE_ICONS')) {
      throw new Odmowa(403, 50101, 'This server needs more boosts to perform this action');
    }
    if (dane.colors?.secondary_color != null && !this.serwer.funkcje.includes('ENHANCED_ROLE_COLORS')) {
      throw zleDane('Invalid Form Body');
    }
    if (this.skutkiPrzedKasowaniem) this.#przesunRole(1, 1);
    const kolor = dane.colors?.primary_color ?? dane.color ?? 0;
    const rola = this.#nowaRola({ ...dane, color: kolor, position: 1 });
    this.serwer.role.set(rola.id, rola);
    this.#nazwij(rola.id, 'rola', rola.name);
    this.#oglosRole('GUILD_ROLE_CREATE', rola);
    const zmiany = ['name', 'permissions', 'color', 'hoist', 'mentionable'].map((key) => ({
      key,
      new_value: rola[key],
    }));
    this.zapiszWRejestrze(kto, AuditLogEvent.RoleCreate, rola.id, zmiany);
    return rola;
  }

  zmienRole(kto, id, dane) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageRoles);
    const rola = this.#rola(id);
    this.#wymagajWyzszej(kto, rola);
    const zmiany = Object.keys(dane).map((key) => ({ key, old_value: rola[key], new_value: dane[key] }));
    Object.assign(rola, dane);
    this.#oglosRole('GUILD_ROLE_UPDATE', rola);
    this.zapiszWRejestrze(kto, AuditLogEvent.RoleUpdate, id, zmiany);
    return rola;
  }

  ulozRole(kto, lista) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageRoles);
    const szczyt = this.#najwyzsza(kto).position;
    for (const { id, position } of lista) {
      this.#wymagajWyzszej(kto, this.#rola(id));
      if (position < 1 || position >= szczyt) throw bezUprawnien();
    }
    for (const { id, position } of lista) {
      const rola = this.#rola(id);
      if (rola.position === position) continue;
      rola.position = position;
      this.#oglosRole('GUILD_ROLE_UPDATE', rola);
    }
    return this.#role();
  }

  skasujRole(kto, id) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageRoles);
    const rola = this.#rola(id);
    if (rola.managed || id === this.serwer.id) throw zleDane('Invalid Role', 50028);
    this.#wymagajWyzszej(kto, rola);
    const skutki = () => {
      for (const kanal of this.serwer.kanaly.values()) {
        const zostaja = kanal.permission_overwrites.filter((wpis) => wpis.id !== id);
        if (zostaja.length === kanal.permission_overwrites.length) continue;
        kanal.permission_overwrites = zostaja;
        this.wyslij('CHANNEL_UPDATE', kanal);
      }
      for (const [osoba, dane] of this.serwer.osoby) {
        if (!dane.roles.includes(id)) continue;
        dane.roles = dane.roles.filter((inna) => inna !== id);
        if (this.skutkiPrzedKasowaniem) this.#oglosOsobe(osoba);
      }
    };
    if (this.skutkiPrzedKasowaniem) skutki();
    this.serwer.role.delete(id);
    this.wyslij('GUILD_ROLE_DELETE', { guild_id: this.serwer.id, role_id: id });
    if (this.skutkiPrzedKasowaniem) this.#przesunRole(rola.position + 1, -1);
    else skutki();
    const zmiany = ['name', 'permissions', 'color', 'hoist', 'mentionable'].map((key) => ({
      key,
      old_value: rola[key],
    }));
    this.zapiszWRejestrze(kto, AuditLogEvent.RoleDelete, id, zmiany);
  }

  #sprawdzDostep(lista) {
    for (const { id, type } of lista) {
      if (type === OverwriteType.Role) this.#rola(id);
      else if (!this.serwer.osoby.has(id)) throw zleDane('Invalid Form Body');
    }
  }

  zalozKanal(kto, dane) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageChannels);
    if (KANALY_SPOLECZNOSCI.includes(dane.type) && !this.serwer.funkcje.includes('COMMUNITY')) {
      throw zleDane('Invalid Form Body');
    }
    if (dane.parent_id && this.#kanal(dane.parent_id).type !== ChannelType.GuildCategory) {
      throw zleDane('Invalid Form Body');
    }
    this.#sprawdzDostep(dane.permission_overwrites ?? []);
    const available_tags = dane.available_tags?.map((tag) => ({ id: nowyId(), ...tag }));
    const kanal = this.#nowyKanal({ ...dane, ...(available_tags && { available_tags }) });
    this.serwer.kanaly.set(kanal.id, kanal);
    this.#nazwij(kanal.id, 'kanal', kanal.name);
    this.wyslij('CHANNEL_CREATE', kanal);
    const zmiany = ['name', 'type', 'permission_overwrites'].map((key) => ({ key, new_value: kanal[key] }));
    this.zapiszWRejestrze(kto, AuditLogEvent.ChannelCreate, kanal.id, zmiany);
    return kanal;
  }

  zmienKanal(kto, id, dane) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageChannels);
    const kanal = this.#kanal(id);
    if (dane.parent_id && this.#kanal(dane.parent_id).type !== ChannelType.GuildCategory) {
      throw zleDane('Invalid Form Body');
    }
    Object.assign(kanal, dane);
    this.wyslij('CHANNEL_UPDATE', kanal);
    return kanal;
  }

  ulozKanaly(kto, lista) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageChannels);
    const przenoszone = lista.filter((k) => k.parent_id !== undefined && k.parent_id !== this.#kanal(k.id).parent_id);
    if (przenoszone.length > 1) throw zleDane('Only one channel can have a parent_id modified at a time', 40009);
    for (const { id, ...dane } of lista) {
      const kanal = this.#kanal(id);
      if (Object.entries(dane).every(([klucz, wartosc]) => kanal[klucz] === wartosc)) continue;
      Object.assign(kanal, dane);
      this.wyslij('CHANNEL_UPDATE', kanal);
    }
  }

  ustawDostep(kto, id, cel, { type, allow, deny }) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageRoles);
    this.#sprawdzDostep([{ id: cel, type }]);
    const kanal = this.#kanal(id);
    kanal.permission_overwrites = [
      ...kanal.permission_overwrites.filter((wpis) => wpis.id !== cel),
      { id: cel, type, allow, deny },
    ];
    this.wyslij('CHANNEL_UPDATE', kanal);
  }

  skasujKanal(kto, id) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageChannels);
    const kanal = this.#kanal(id);
    const skutki = () => {
      for (const dziecko of this.serwer.kanaly.values()) {
        if (dziecko.parent_id !== id) continue;
        dziecko.parent_id = null;
        this.wyslij('CHANNEL_UPDATE', dziecko);
      }
      for (const [webhook, { channel_id }] of this.serwer.webhooki) {
        if (channel_id === id) this.serwer.webhooki.delete(webhook);
      }
    };
    if (this.skutkiPrzedKasowaniem) skutki();
    this.serwer.kanaly.delete(id);
    this.wyslij('CHANNEL_DELETE', kanal);
    if (!this.skutkiPrzedKasowaniem) skutki();
    const zmiany = ['name', 'type', 'permission_overwrites', 'nsfw', 'flags'].map((key) => ({
      key,
      old_value: kanal[key],
    }));
    this.zapiszWRejestrze(kto, AuditLogEvent.ChannelDelete, id, zmiany);
    return kanal;
  }

  zalozWebhook(kto, channel_id, name) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageWebhooks);
    this.#kanal(channel_id);
    const id = nowyId();
    this.serwer.webhooki.set(id, { id, channel_id, name });
    this.#nazwij(id, 'webhook', name);
    this.zapiszWRejestrze(kto, AuditLogEvent.WebhookCreate, id, [
      { key: 'type', new_value: 1 },
      { key: 'channel_id', new_value: channel_id },
      { key: 'name', new_value: name },
    ]);
    return id;
  }

  skasujWebhook(kto, id) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageWebhooks);
    if (!this.serwer.webhooki.delete(id)) throw brak(10015, 'Webhook');
    this.zapiszWRejestrze(kto, AuditLogEvent.WebhookDelete, id);
  }

  zmienVanity(kto, kod) {
    this.#wymagaj(kto, PermissionFlagsBits.ManageGuild);
    const old_value = this.serwer.vanity;
    this.serwer.vanity = kod;
    this.wyslij('GUILD_UPDATE', this.opiszSerwer());
    this.zapiszWRejestrze(kto, AuditLogEvent.GuildUpdate, this.serwer.id, [
      { key: 'vanity_url_code', old_value, new_value: kod },
    ]);
  }
}
