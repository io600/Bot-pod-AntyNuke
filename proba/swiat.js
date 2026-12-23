import { ChannelType, OverwriteType, PermissionFlagsBits as P } from 'discord-api-types/v10';
import { odNajnizszej } from './atrapa.js';

const { Role: ROLA, Member: OSOBA } = OverwriteType;
const suma = (...uprawnienia) => String(uprawnienia.reduce((a, b) => a | b, 0n));

export function zbudujSwiat(discord, { rolaBotaNisko = false, wymaga2fa, pozycjeRol, pozycjaKanalow } = {}) {
  const wlasciciel = '100000000000000001';
  const bot = '100000000000000002';
  const serwer = discord.zalozSerwer({
    nazwa: 'Testowy',
    wlasciciel,
    bot,
    vanity: 'testowy',
    funkcje: ['COMMUNITY', 'ROLE_ICONS', 'ENHANCED_ROLE_COLORS'],
    wymaga2fa,
  });

  const role = {};
  const dodajRole = (klucz, dane) => (role[klucz] = discord.dodajRole(dane));
  dodajRole('klient', { name: 'Klient', color: 0x57abff, permissions: suma(P.ViewChannel), mentionable: true });
  dodajRole('stalyKlient', { name: 'Stały klient', color: 0xffd166, hoist: true });
  dodajRole('support', { name: 'Support', permissions: suma(P.ManageMessages, P.ModerateMembers), hoist: true });
  dodajRole('moderator', { name: 'Moderator', permissions: suma(P.KickMembers, P.BanMembers), hoist: true });
  if (rolaBotaNisko) dodajRole('antynuke', { name: 'AntyNuke', permissions: suma(P.Administrator), managed: true });
  dodajRole('tickety', { name: 'Tickety', permissions: suma(P.ManageChannels, P.ManageRoles), managed: true });
  dodajRole('zaufany', {
    name: 'Zaufany',
    color: 0x3be07b,
    colors: { primary_color: 0x3be07b, secondary_color: 0x57abff, tertiary_color: null },
    unicode_emoji: '⭐',
  });
  dodajRole('admin', { name: 'Admin', permissions: suma(P.Administrator), color: 0xff5757, hoist: true });
  if (!rolaBotaNisko) dodajRole('antynuke', { name: 'AntyNuke', permissions: suma(P.Administrator), managed: true });

  const osoby = { wlasciciel, bot };
  discord.dodajOsobe('szef', [], { id: wlasciciel });
  discord.dodajOsobe('antynuke', [role.antynuke], { id: bot, bot: true });
  const dodajOsobe = (klucz, role, opcje) => (osoby[klucz] = discord.dodajOsobe(klucz, role, opcje));
  dodajOsobe('tickety', [role.tickety], { bot: true });
  dodajOsobe('sprawca', [role.admin, role.klient]);
  dodajOsobe('admin', [role.admin]);
  dodajOsobe('moderator', [role.moderator, role.support]);
  dodajOsobe('support', [role.support, role.klient]);
  dodajOsobe('ania', [role.klient, role.stalyKlient]);
  dodajOsobe('bartek', [role.klient]);
  dodajOsobe('celina', [role.klient, role.stalyKlient]);
  dodajOsobe('nowy', []);

  const ukryty = { id: serwer.id, type: ROLA, allow: '0', deny: suma(P.ViewChannel) };
  const widzi = (id, type = ROLA) => ({ id, type, allow: suma(P.ViewChannel, P.SendMessages), deny: '0' });

  const kanaly = {};
  const dodajKanal = (klucz, dane) => (kanaly[klucz] = discord.dodajKanal(dane));
  const kategoria = (klucz, name, dostep = []) =>
    dodajKanal(klucz, { name, type: ChannelType.GuildCategory, permission_overwrites: dostep });
  kategoria('info', 'INFO');
  dodajKanal('regulamin', {
    name: 'regulamin',
    parent_id: kanaly.info,
    topic: 'Przeczytaj, zanim kupisz',
    permission_overwrites: [{ id: serwer.id, type: ROLA, allow: '0', deny: suma(P.SendMessages) }, widzi(role.support)],
  });
  dodajKanal('ogloszenia', {
    name: 'ogloszenia',
    parent_id: kanaly.info,
    type: ChannelType.GuildAnnouncement,
  });
  kategoria('sklep', 'SKLEP');
  dodajKanal('opinie', { name: 'opinie', parent_id: kanaly.sklep, rate_limit_per_user: 30 });
  dodajKanal('oferty', {
    name: 'oferty',
    parent_id: kanaly.sklep,
    type: ChannelType.GuildForum,
    default_thread_rate_limit_per_user: 60,
    default_reaction_emoji: { emoji_id: null, emoji_name: '⭐' },
    available_tags: [{ id: '100000000000000003', name: 'Nowość', moderated: true, emoji_id: null, emoji_name: null }],
  });
  dodajKanal('glosowy', {
    name: 'Pogadanki',
    parent_id: kanaly.sklep,
    type: ChannelType.GuildVoice,
    bitrate: 96_000,
    user_limit: 8,
    rtc_region: null,
  });
  kategoria('zespol', 'ZESPÓŁ', [ukryty, widzi(role.support)]);
  dodajKanal('zespolCzat', {
    name: 'zespol-czat',
    parent_id: kanaly.zespol,
    permission_overwrites: [ukryty, widzi(role.support), widzi(role.moderator)],
  });
  dodajKanal('logi', { name: 'logi', parent_id: kanaly.zespol, permission_overwrites: [ukryty] });
  dodajKanal('ticket', {
    name: 'ticket-bartek',
    permission_overwrites: [ukryty, widzi(osoby.bartek, OSOBA), widzi(role.support)],
  });

  pozycjeRol?.forEach((position, numer) => {
    serwer.role.get(Object.values(role)[numer]).position = position;
  });
  if (pozycjaKanalow !== undefined) for (const kanal of serwer.kanaly.values()) kanal.position = pozycjaKanalow;

  return { serwer, role, osoby, kanaly };
}

export function uklad({ serwer }) {
  const rodzaj = ({ type }) => {
    if (type === ChannelType.GuildCategory) return 'kategorie';
    return [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(type) ? 'głosowe' : 'tekstowe';
  };
  const kanaly = [...serwer.kanaly.values()]
    .sort((a, b) => a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
    .map((kanal) => [`${serwer.kanaly.get(kanal.parent_id)?.name ?? ''} ${rodzaj(kanal)}`, kanal.name]);
  return {
    role: [...serwer.role.values()].sort(odNajnizszej).map(({ name }) => name),
    kanaly: kanaly.sort(([a], [b]) => a.localeCompare(b)),
  };
}

export function obraz({ serwer }) {
  const { role, kanaly, osoby, bany, webhooki, vanity } = serwer;
  const nazwaRoli = (id) => role.get(id)?.name ?? `brak roli ${id}`;
  const nazwaOsoby = (id) => osoby.get(id)?.user.username ?? `brak osoby ${id}`;
  const wedlug = (klucz) => (a, b) => a[klucz].localeCompare(b[klucz]);

  const opisDostepu = ({ id, type, allow, deny }) => ({
    kto: type === ROLA ? nazwaRoli(id) : nazwaOsoby(id),
    allow,
    deny,
  });

  return {
    role: [...role.values()]
      .sort(odNajnizszej)
      .map(({ name, permissions, colors, hoist, mentionable, unicode_emoji }) => ({
        name,
        permissions,
        colors,
        hoist,
        mentionable,
        unicode_emoji,
      })),
    kanaly: [...kanaly.values()]
      .map(({ id: _, guild_id: __, flags: ___, parent_id, permission_overwrites, available_tags, ...kanal }) => ({
        ...Object.fromEntries(Object.entries(kanal).filter(([, wartosc]) => wartosc !== null)),
        kategoria: parent_id && kanaly.get(parent_id).name,
        dostep: permission_overwrites.map(opisDostepu).sort(wedlug('kto')),
        tagi: available_tags?.map(({ id: _, ...tag }) => tag),
      }))
      .sort(wedlug('name')),
    osoby: [...osoby.values()]
      .map(({ user, roles, communication_disabled_until: przerwa }) => ({
        name: user.username,
        role: roles.map(nazwaRoli).sort(),
        przerwa,
      }))
      .sort(wedlug('name')),
    bany: [...bany.keys()].sort(),
    webhooki: [...webhooki.values()].map(({ name }) => name),
    vanity,
  };
}
