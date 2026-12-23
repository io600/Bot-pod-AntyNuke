import { AuditLogEvent, PermissionFlagsBits } from 'discord-api-types/v10';
import { czasZId } from './narzedzia.js';

export const AKCJE = [
  'kasowanie_kanalow',
  'tworzenie_kanalow',
  'kasowanie_rol',
  'tworzenie_rol',
  'bany',
  'kicki',
  'prune',
  'przerwy',
  'dodanie_bota',
  'webhooki',
  'uprawnienia',
  'vanity',
];

const PROSTE = {
  [AuditLogEvent.ChannelDelete]: 'kasowanie_kanalow',
  [AuditLogEvent.ChannelCreate]: 'tworzenie_kanalow',
  [AuditLogEvent.RoleDelete]: 'kasowanie_rol',
  [AuditLogEvent.RoleCreate]: 'tworzenie_rol',
  [AuditLogEvent.MemberBanAdd]: 'bany',
  [AuditLogEvent.MemberKick]: 'kicki',
  [AuditLogEvent.MemberPrune]: 'prune',
  [AuditLogEvent.BotAdd]: 'dodanie_bota',
  [AuditLogEvent.WebhookCreate]: 'webhooki',
};

const LICZONE_BOTOM = ['kasowanie_kanalow', 'kasowanie_rol', 'prune', 'uprawnienia'];

const KASOWANIE = ['kasowanie_kanalow', 'kasowanie_rol'];

const GROZNE_UPRAWNIENIA =
  PermissionFlagsBits.Administrator |
  PermissionFlagsBits.ManageGuild |
  PermissionFlagsBits.ManageRoles |
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.ManageWebhooks |
  PermissionFlagsBits.BanMembers |
  PermissionFlagsBits.KickMembers;

const MINUTA = 60_000;
export const PAMIEC_WPISOW = 60 * MINUTA;
export const PO_KARZE = 10 * MINUTA;

const bity = (uprawnienia) => (/^\d+$/.test(uprawnienia) ? BigInt(uprawnienia) : 0n);

export const grozne = (uprawnienia) => (bity(uprawnienia) & GROZNE_UPRAWNIENIA) !== 0n;

const lista = (wartosc) => (Array.isArray(wartosc) ? wartosc : []);

export const zmiana = (wpis, klucz) => lista(wpis.changes).find((z) => z?.key === klucz);

export const nadaneRole = (wpis) => lista(zmiana(wpis, '$add')?.new_value).flatMap((rola) => rola?.id ?? []);

export function rozpoznaj(wpis, role, roleBezKar) {
  switch (wpis.action_type) {
    case AuditLogEvent.MemberRoleUpdate: {
      const nadane = nadaneRole(wpis);
      if (nadane.some((id) => roleBezKar.includes(id))) return { klucz: 'uprawnienia', odRazu: true };
      return nadane.some((id) => grozne(role[id]?.permissions)) ? { klucz: 'uprawnienia' } : null;
    }
    case AuditLogEvent.RoleUpdate: {
      const { old_value: przed, new_value: po } = zmiana(wpis, 'permissions') ?? {};
      return grozne(bity(po) & ~bity(przed)) ? { klucz: 'uprawnienia' } : null;
    }
    case AuditLogEvent.MemberUpdate:
      return zmiana(wpis, 'communication_disabled_until')?.new_value ? { klucz: 'przerwy' } : null;
    case AuditLogEvent.GuildUpdate:
      return zmiana(wpis, 'vanity_url_code')?.old_value ? { klucz: 'vanity' } : null;
    default: {
      const klucz = PROSTE[wpis.action_type];
      return klucz ? { klucz } : null;
    }
  }
}

function pomijany({ stan, ustawienia }, { id, user_id: sprawca }, ja) {
  const bezKar = [ja, stan.wlasciciel, ...ustawienia.whitelist.osoby];
  return !ustawienia.wlaczone || !sprawca || bezKar.includes(sprawca) || czasZId(id) < stan.od;
}

function maRoleBezKar({ stan, ustawienia, trwa }, wpis) {
  const sprawca = wpis.user_id;
  if (trwa.has(sprawca)) return false;
  const nadaneSobie = wpis.target_id === sprawca ? nadaneRole(wpis) : [];
  return stan.roleOsoby(sprawca).some((id) => ustawienia.whitelist.role.includes(id) && !nadaneSobie.includes(id));
}

export const nieznanySprawca = (serwer, wpis, ja) =>
  !pomijany(serwer, wpis, ja) &&
  !serwer.stan.osoby[wpis.user_id] &&
  Boolean(rozpoznaj(wpis, serwer.stan.role, serwer.ustawienia.whitelist.role));

export function zdecyduj(serwer, wpis, ja) {
  const { stan, ustawienia, historia, trwa, ukarani } = serwer;
  const { user_id: sprawca, target_id: cel } = wpis;
  const kiedy = czasZId(wpis.id);

  const utworzenie = [AuditLogEvent.ChannelCreate, AuditLogEvent.RoleCreate].includes(wpis.action_type);
  if (utworzenie && cel && sprawca) stan.tworcy[cel] = sprawca;

  if (pomijany(serwer, wpis, ja)) return null;

  const rozpoznane = rozpoznaj(wpis, stan.role, ustawienia.whitelist.role);
  if (!rozpoznane || maRoleBezKar(serwer, wpis)) return null;

  const { klucz, odRazu } = rozpoznane;
  const bot = stan.osoby[sprawca]?.bot;
  if (klucz === 'dodanie_bota' && cel === ja) return null;
  if (bot && KASOWANIE.includes(klucz) && stan.tworcy[cel] === sprawca) return null;

  const wpisy = historia.get(sprawca) ?? [];
  wpisy.push({ klucz, kiedy, wpis });
  historia.set(sprawca, wpisy);

  if (trwa.has(sprawca) || (bot && !LICZONE_BOTOM.includes(klucz))) return null;

  const akcja = ustawienia.akcje[klucz];
  if (akcja.kara === 'brak') return null;

  const ile = wpisy.filter((w) => w.klucz === klucz && Math.abs(kiedy - w.kiedy) < akcja.minuty * MINUTA).length;
  const niedawnoUkarany = kiedy - (ukarani.get(sprawca) ?? 0) < PO_KARZE;
  const limit = odRazu || (niedawnoUkarany && akcja.kara !== 'log') ? 1 : akcja.limit;
  return ile >= limit ? { sprawca, klucz, ile, kiedy, akcja } : null;
}
