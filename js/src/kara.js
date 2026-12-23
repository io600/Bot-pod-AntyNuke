import { nieMaGo } from './api.js';
import { odNajnizszej } from './migawki.js';
import { trescBledu } from './narzedzia.js';
import { grozne } from './wykrywanie.js';

export function mozeUkarac(stan, ja, sprawca) {
  const mojaRola = stan.najwyzsza(ja);
  const jegoRola = stan.najwyzsza(sprawca);
  return !jegoRola || (Boolean(mojaRola) && odNajnizszej(mojaRola, jegoRola) > 0);
}

export function wybierzKare(stan, ja, sprawca, wybrana) {
  const mojaRola = stan.najwyzsza(ja);
  const jegoRole = stan.roleOsoby(sprawca).filter((id) => stan.role[id]);
  const zostaja = jegoRole.filter((id) => {
    const rola = stan.role[id];
    return rola.managed || !mojaRola || odNajnizszej(rola, mojaRola) >= 0;
  });
  const zabranieNicNieDa =
    stan.osoby[sprawca]?.bot ||
    zostaja.length === jegoRole.length ||
    zostaja.some((id) => grozne(stan.role[id].permissions));
  return { kara: wybrana === 'role' && zabranieNicNieDa ? 'kick' : wybrana, zostaja };
}

export async function ukaraj({ api, stan, serwer, ja, sprawca, powod }, wybrana) {
  const { kara, zostaja } = wybierzKare(stan, ja, sprawca, wybrana);
  const zaNisko = !mozeUkarac(stan, ja, sprawca);
  try {
    if (kara === 'ban') await api.zbanuj(serwer, sprawca, powod);
    if (kara === 'kick') await api.wyrzuc(serwer, sprawca, powod);
    if (kara === 'role') await api.zmienOsobe(serwer, sprawca, { roles: zostaja }, powod);
    return { ok: true, kara };
  } catch (blad) {
    if (nieMaGo(blad)) return { ok: true, kara, nieobecny: true };
    return { ok: false, kara, zaNisko: zaNisko && blad.status === 403, tresc: trescBledu(blad) };
  }
}
