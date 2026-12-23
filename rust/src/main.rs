mod api;
mod bot;
mod kara;
mod konfig;
mod migawki;
mod naprawa;
mod narzedzia;
mod panel;
mod pliki;
mod raport;
mod serwer;
mod teksty;
#[cfg(test)]
mod testy;
mod ustawienia;
mod wyglad;
mod wykrywanie;

use std::{process::ExitCode, sync::Arc, time::Duration};

use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::Value;
use tokio::{
    signal,
    time::{MissedTickBehavior, interval, sleep},
};
use twilight_gateway::{CloseFrame, ConfigBuilder, Intents, Message, Shard, ShardId};
use twilight_model::gateway::CloseCode;

use crate::{
    api::{Api, Blad, wytrwale},
    bot::Bot,
    konfig::Konfig,
    teksty::Teksty,
};

const SPRZATANIE: Duration = Duration::from_secs(60);
const PRZERWA_PO_BLEDZIE: Duration = Duration::from_secs(1);

#[derive(Deserialize)]
struct Zdarzenie {
    t: Option<String>,
    #[serde(default)]
    d: Value,
}

#[cfg(unix)]
async fn sygnal_konca() {
    use signal::unix::{SignalKind, signal};
    let Ok(mut koniec) = signal(SignalKind::terminate()) else {
        return std::future::pending().await;
    };
    tokio::select! {
        _ = koniec.recv() => {}
        _ = signal::ctrl_c() => {}
    }
}

#[cfg(not(unix))]
async fn sygnal_konca() {
    let _ = signal::ctrl_c().await;
}

fn powod_odmowy(ramka: Option<&CloseFrame<'_>>, t: &Teksty) -> Option<String> {
    let ramka = ramka?;
    match CloseCode::try_from(ramka.code).ok()? {
        CloseCode::AuthenticationFailed => Some(t.t("konsola.zly_token")),
        CloseCode::DisallowedIntents => Some(t.t("konsola.intencje")),
        kod if !kod.can_reconnect() => Some(t.z("konsola.polaczenie", &[("tresc", &ramka.reason)])),
        _ => None,
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let konfig = Konfig::wczytaj();
    let t = Arc::new(Teksty::nowe(konfig.jezyk));
    if konfig.token.is_empty() {
        eprintln!("{}", t.t("konsola.brak_tokenu"));
        return ExitCode::FAILURE;
    }

    let api = Api::nowe(&konfig, Arc::clone(&t));
    let bramka = match wytrwale(&t, konfig.przerwa, || true, || api.bramka()).await {
        Ok(bramka) => bramka.unwrap_or_default(),
        Err(blad) if blad.status == 401 => {
            eprintln!("{}", t.t("konsola.zly_token"));
            return ExitCode::FAILURE;
        }
        Err(blad) => {
            eprintln!("{}", t.z("konsola.polaczenie", &[("tresc", &blad)]));
            return ExitCode::FAILURE;
        }
    };

    let intencje = Intents::GUILDS | Intents::GUILD_MEMBERS | Intents::GUILD_MODERATION;
    let polaczenie = ConfigBuilder::new(konfig.token.clone(), intencje);
    let polaczenie = match bramka["url"].as_str().filter(|_| konfig.api.is_some()) {
        Some(adres) => polaczenie.proxy_url(adres.to_owned()),
        None => polaczenie,
    };
    let mut shard = Shard::with_config(ShardId::ONE, polaczenie.build());
    let bot = Bot::nowy(konfig, api, Arc::clone(&t));

    let mut sprzatanie = interval(SPRZATANIE);
    sprzatanie.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let koniec = sygnal_konca();
    tokio::pin!(koniec);

    loop {
        tokio::select! {
            () = &mut koniec => {
                bot.zakoncz();
                return ExitCode::SUCCESS;
            }
            _ = sprzatanie.tick() => bot.posprzataj(),
            wiadomosc = shard.next() => match wiadomosc {
                Some(Ok(Message::Text(tresc))) => {
                    if let Ok(Zdarzenie { t: Some(typ), d }) = serde_json::from_str(&tresc) {
                        bot.odbierz(&typ, d);
                    }
                }
                Some(Ok(Message::Close(ramka))) => {
                    if let Some(powod) = powod_odmowy(ramka.as_ref(), &t) {
                        eprintln!("{powod}");
                        return ExitCode::FAILURE;
                    }
                }
                Some(Err(blad)) => {
                    t.zglos(&Blad::from(blad));
                    sleep(PRZERWA_PO_BLEDZIE).await;
                }
                None => return ExitCode::FAILURE,
            },
        }
    }
}
