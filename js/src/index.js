import { REST } from '@discordjs/rest';
import { WebSocketManager, WebSocketShardEvents } from '@discordjs/ws';
import { GatewayCloseCodes, GatewayIntentBits } from 'discord-api-types/v10';
import { Api, wytrwale, zaDlugo } from './api.js';
import { Bot } from './bot.js';
import { wczytajKonfig } from './konfig.js';
import { trescBledu } from './narzedzia.js';
import { tlumacz } from './teksty.js';

const ODMOWY = {
  [GatewayCloseCodes.AuthenticationFailed]: 'konsola.zly_token',
  [GatewayCloseCodes.DisallowedIntents]: 'konsola.intencje',
};

const konfig = wczytajKonfig();
const t = tlumacz(konfig.jezyk);

function przerwij(tresc) {
  console.error(tresc);
  process.exit(1);
}

if (!konfig.token) przerwij(t('konsola.brak_tokenu'));

const rest = new REST({ api: `${konfig.api}/api`, retries: 0, rejectOnRateLimit: zaDlugo }).setToken(konfig.token);
const zglos = (blad) => console.error(t('konsola.blad', { tresc: trescBledu(blad) }));
const bot = new Bot({ api: new Api(rest, t), t, konfig, zglos });

const gateway = new WebSocketManager({
  token: konfig.token,
  intents: GatewayIntentBits.Guilds | GatewayIntentBits.GuildMembers | GatewayIntentBits.GuildModeration,
  rest,
});

gateway.on(WebSocketShardEvents.Dispatch, ({ t: typ, d }) => bot.odbierz(typ, d));
gateway.on(WebSocketShardEvents.Error, zglos);
gateway.on(WebSocketShardEvents.Closed, (kod) => {
  if (ODMOWY[kod]) przerwij(t(ODMOWY[kod]));
});

for (const sygnal of ['SIGINT', 'SIGTERM']) {
  process.once(sygnal, () => {
    bot.zakoncz();
    process.exit(0);
  });
}

wytrwale(() => gateway.connect(), { przerwa: konfig.przerwa, zglos }).catch((blad) => {
  przerwij(blad.status === 401 ? t('konsola.zly_token') : t('konsola.polaczenie', { tresc: trescBledu(blad) }));
});
