import {
  ApplicationCommandType,
  ApplicationIntegrationType,
  ButtonStyle,
  ChannelType,
  ComponentType,
  InteractionContextType,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
  SelectMenuDefaultValueType,
  TextInputStyle,
} from 'discord-api-types/v10';
import { odNajnizszej } from './migawki.js';
import { czasZId, kod } from './narzedzia.js';
import { akcjaZFormularza, KARY } from './ustawienia.js';
import { kreska, przycisk, rzad, tekst, wiadomosc } from './wyglad.js';
import { AKCJE, grozne } from './wykrywanie.js';

const NAJWIECEJ_WYBRANYCH = 25;
const NAJWIECEJ_ROL_W_OPISIE = 5;

export const komenda = (t) => ({
  name: 'antynuke',
  description: t('komenda'),
  type: ApplicationCommandType.ChatInput,
  default_member_permissions: '0',
  contexts: [InteractionContextType.Guild],
  integration_types: [ApplicationIntegrationType.GuildInstall],
});

const prog = ({ limit, minuty }, t) => (limit === 1 ? t('prog.od_razu') : t('prog.razy', { limit, minuty }));

export function gotowosc({ id, stan }, { ja, bez2fa }, t) {
  const mojaRola = stan.najwyzsza(ja);
  const nadBotem = Object.values(stan.role)
    .filter((rola) => rola.id !== id && grozne(rola.permissions))
    .filter((rola) => !mojaRola || odNajnizszej(rola, mojaRola) > 0)
    .sort((a, b) => odNajnizszej(b, a));
  const uwagi = [];
  if (!(stan.uprawnienia(id, ja) & PermissionFlagsBits.Administrator)) uwagi.push(t('panel.brak_admina'));
  if (nadBotem.length) {
    const nazwy = nadBotem.slice(0, NAJWIECEJ_ROL_W_OPISIE).map((rola) => kod(rola.name));
    uwagi.push(t('panel.za_nisko', { role: nazwy.join(', ') }));
  }
  if (stan.wymaga_2fa && bez2fa) uwagi.push(t('panel.brak_2fa'));
  return uwagi.length ? uwagi.map((uwaga) => `- ${uwaga}`) : [t('panel.gotowe')];
}

export function trescPanelu(serwer, bot, t, podpis) {
  const { stan, ustawienia } = serwer;
  const { wlaczone, akcje } = ustawienia;
  const logi = stan.kanaly[ustawienia.kanal_logow] ? ustawienia.kanal_logow : null;
  const osoby = ustawienia.whitelist.osoby.slice(0, NAJWIECEJ_WYBRANYCH);
  const role = ustawienia.whitelist.role.filter((id) => stan.role[id]).slice(0, NAJWIECEJ_WYBRANYCH);

  const wartosci = (lista, type) => (lista.length ? { default_values: lista.map((id) => ({ id, type })) } : {});

  const wybor = (type, nazwa, reszta) => [
    tekst(`-# ${t(`panel.lista_${nazwa}`)}`),
    rzad({
      type,
      custom_id: `an:${nazwa}`,
      placeholder: t(`panel.wybierz_${nazwa}`),
      min_values: 0,
      max_values: NAJWIECEJ_WYBRANYCH,
      ...reszta,
    }),
  ];

  const stanOchrony = [
    `## ${t('panel.tytul')}`,
    t('panel.stan', { stan: t(wlaczone ? 'panel.wlaczona' : 'panel.wylaczona') }),
    t('panel.logi', { kanal: logi ? `<#${logi}>` : t('panel.logi_brak') }),
    t('panel.osoby', { lista: osoby.map((id) => `<@${id}>`).join(' ') || t('panel.nikt') }),
    t('panel.role', { lista: role.map((id) => `<@&${id}>`).join(' ') || t('panel.zadna') }),
  ];

  const opisAkcji = AKCJE.map((klucz) => {
    const akcja = t(`akcja.${klucz}`);
    const { kara } = akcje[klucz];
    if (kara === 'brak') return t('panel.wiersz_brak', { akcja });
    return t('panel.wiersz', { akcja, prog: prog(akcje[klucz], t), kara: t(`kara.${kara}`) });
  });

  const opcjeAkcji = AKCJE.map((klucz) => {
    const kara = t(`kara.${akcje[klucz].kara}`);
    return {
      label: t(`akcja.${klucz}`),
      value: klucz,
      description: akcje[klucz].kara === 'brak' ? kara : `${prog(akcje[klucz], t)}, ${kara}`,
    };
  });

  const elementy = [
    tekst(stanOchrony.join('\n')),
    kreska(),
    tekst([`### ${t('panel.akcje')}`, ...opisAkcji].join('\n')),
    kreska(),
    tekst([`### ${t('panel.gotowosc')}`, ...gotowosc(serwer, bot, t)].join('\n')),
    kreska(),
    rzad({
      type: ComponentType.StringSelect,
      custom_id: 'an:akcja',
      placeholder: t('panel.wybierz_akcje'),
      options: opcjeAkcji,
    }),
    ...wybor(ComponentType.ChannelSelect, 'logi', {
      max_values: 1,
      channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
      ...wartosci(logi ? [logi] : [], SelectMenuDefaultValueType.Channel),
    }),
    ...wybor(ComponentType.UserSelect, 'osoby', wartosci(osoby, SelectMenuDefaultValueType.User)),
    ...wybor(ComponentType.RoleSelect, 'role', wartosci(role, SelectMenuDefaultValueType.Role)),
    rzad(
      wlaczone
        ? przycisk('an:wylacz', t('panel.wylacz'), ButtonStyle.Danger)
        : przycisk('an:wlacz', t('panel.wlacz'), ButtonStyle.Success),
      przycisk('an:odswiez', t('panel.odswiez')),
    ),
  ];
  return wiadomosc(elementy, podpis);
}

export function oknoAkcji(klucz, { limit, minuty, kara }, t) {
  const pole = (nazwa, wartosc, opis) => ({
    type: ComponentType.Label,
    label: t(`okno.${opis}`),
    description: t(`okno.${opis}_opis`),
    component: {
      type: ComponentType.TextInput,
      custom_id: nazwa,
      style: TextInputStyle.Short,
      min_length: 1,
      max_length: 2,
      value: String(wartosc),
    },
  });
  return {
    custom_id: `an:okno:${klucz}`,
    title: t(`akcja.${klucz}`),
    components: [
      pole('limit', limit, 'ile'),
      pole('minuty', minuty, 'minuty'),
      {
        type: ComponentType.Label,
        label: t('okno.kara'),
        component: {
          type: ComponentType.StringSelect,
          custom_id: 'kara',
          options: KARY.map((value) => ({ label: t(`kara.${value}`), value, default: value === kara })),
        },
      },
    ],
  };
}

const polaOkna = (components) =>
  Object.fromEntries(components.map(({ component: pole }) => [pole.custom_id, pole.value ?? pole.values?.[0]]));

export function odpowiedzPanelu(serwer, interakcja, bot, t, podpis) {
  const { type, data, member } = interakcja;
  const uwaga = (klucz) => ({
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content: t(klucz), flags: MessageFlags.Ephemeral },
  });

  if (!serwer) return uwaga('blad.start');
  if (member?.user.id !== serwer.stan.wlasciciel) return uwaga('blad.wlasciciel');

  const { ustawienia, stan } = serwer;
  const panel = () => trescPanelu(serwer, bot, t, podpis);

  if (type === InteractionType.ApplicationCommand) {
    const tresc = panel();
    return {
      type: InteractionResponseType.ChannelMessageWithSource,
      data: { ...tresc, flags: tresc.flags | MessageFlags.Ephemeral },
    };
  }

  const [, czynnosc, klucz] = data.custom_id.split(':');

  if (czynnosc === 'akcja') {
    const [wybrana] = data.values;
    return { type: InteractionResponseType.Modal, data: oknoAkcji(wybrana, ustawienia.akcje[wybrana], t) };
  }
  if (czynnosc === 'okno') {
    const akcja = akcjaZFormularza(polaOkna(data.components));
    if (!akcja) return uwaga('blad.liczby');
    ustawienia.akcje[klucz] = akcja;
  }
  if (czynnosc === 'logi') ustawienia.kanal_logow = data.values[0] ?? null;
  if (czynnosc === 'osoby') ustawienia.whitelist.osoby = data.values;
  if (czynnosc === 'role') ustawienia.whitelist.role = data.values;
  if (czynnosc === 'wylacz') ustawienia.wlaczone = false;
  if (czynnosc === 'wlacz') {
    ustawienia.wlaczone = true;
    stan.od = czasZId(interakcja.id);
    serwer.zapisz();
  }
  if (czynnosc !== 'odswiez') serwer.zapiszUstawienia();
  return { type: InteractionResponseType.UpdateMessage, data: panel() };
}
