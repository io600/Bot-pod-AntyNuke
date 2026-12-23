use std::{
    collections::HashMap,
    error::Error,
    fmt,
    sync::{Arc, Mutex},
    time::Duration,
};

use http_body_util::{BodyExt, Full};
use hyper::{
    HeaderMap, Method, Request, StatusCode,
    body::Bytes,
    header::{AUTHORIZATION, CONTENT_TYPE, HeaderName, RETRY_AFTER, USER_AGENT},
};
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::{
    client::legacy::{Client, connect::HttpConnector},
    rt::TokioExecutor,
};
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use rustls::crypto::aws_lc_rs;
use serde_json::{Value, json};
use tokio::time::{Instant, sleep, timeout};

use crate::{
    konfig::Konfig,
    narzedzia::{Id, zablokuj},
    teksty::Teksty,
};

const ADRES: &str = "https://discord.com";
const PROGRAM: &str = "DiscordBot (https://github.com/io600/Bot-pod-AntyNuke, 1.0.0)";
const POWOD: HeaderName = HeaderName::from_static("x-audit-log-reason");
const ZOSTALO: HeaderName = HeaderName::from_static("x-ratelimit-remaining");
const ODNOWIENIE: HeaderName = HeaderName::from_static("x-ratelimit-reset-after");
const ZNAKI: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.');

const LIMIT_CZASU: Duration = Duration::from_secs(15);
const PRZERWY_PO_BLEDZIE: [u64; 4] = [500, 1000, 2000, 4000];
const NAJDLUZSZE_CZEKANIE: Duration = Duration::from_secs(60);
const CZEKANIE_BEZ_NAGLOWKA: Duration = Duration::from_secs(1);

#[derive(Debug)]
pub struct Blad {
    pub status: u16,
    tresc: String,
}

impl Blad {
    pub const fn nie_ma_go(&self) -> bool {
        self.status == 404
    }

    pub const fn odmowa(&self) -> bool {
        matches!(self.status, 400 | 403)
    }

    pub const fn chwilowy(&self) -> bool {
        matches!(self.status, 0 | 429 | 500..)
    }
}

impl fmt::Display for Blad {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(&self.tresc)
    }
}

impl<E: Error> From<E> for Blad {
    fn from(blad: E) -> Self {
        let mut przyczyna: &dyn Error = &blad;
        while let Some(glebsza) = przyczyna.source() {
            przyczyna = glebsza;
        }
        Self {
            status: 0,
            tresc: przyczyna.to_string(),
        }
    }
}

pub type Odpowiedz<T = ()> = Result<T, Blad>;

struct Odebrane {
    status: StatusCode,
    naglowki: HeaderMap,
    tresc: Value,
}

impl Odebrane {
    fn sekundy(&self, naglowek: &HeaderName) -> Option<Duration> {
        let sekundy = self.naglowki.get(naglowek)?.to_str().ok()?.parse().ok()?;
        Duration::try_from_secs_f64(sekundy).ok()
    }

    fn przerwa(&self) -> Duration {
        let wyczerpane = self
            .naglowki
            .get(&ZOSTALO)
            .is_some_and(|zostalo| zostalo == "0");
        match self.status {
            StatusCode::TOO_MANY_REQUESTS => self
                .sekundy(&RETRY_AFTER)
                .filter(|ile| !ile.is_zero())
                .unwrap_or(CZEKANIE_BEZ_NAGLOWKA),
            _ if wyczerpane => self.sekundy(&ODNOWIENIE).unwrap_or_default(),
            _ => Duration::ZERO,
        }
    }

    fn blad(&self) -> Blad {
        let tresc = self.tresc["message"]
            .as_str()
            .filter(|_| self.status.is_client_error());
        Blad {
            status: self.status.as_u16(),
            tresc: tresc.map_or_else(|| format!("HTTP {}", self.status.as_u16()), str::to_owned),
        }
    }
}

pub async fn wytrwale<P, T>(
    t: &Teksty,
    przerwa: Duration,
    potrzebne: impl Fn() -> bool,
    praca: impl Fn() -> P,
) -> Odpowiedz<Option<T>>
where
    P: Future<Output = Odpowiedz<T>>,
{
    let mut zgloszone = false;
    while potrzebne() {
        match praca().await {
            Ok(wynik) => return Ok(Some(wynik)),
            Err(blad) if !blad.chwilowy() => return Err(blad),
            Err(blad) if !zgloszone => t.zglos(&blad),
            Err(_) => {}
        }
        zgloszone = true;
        sleep(przerwa).await;
    }
    Ok(None)
}

type Kolejka = Arc<tokio::sync::Mutex<Instant>>;

pub struct Api {
    klient: Client<HttpsConnector<HttpConnector>, Full<Bytes>>,
    adres: String,
    token: String,
    t: Arc<Teksty>,
    kolejki: Mutex<HashMap<String, Kolejka>>,
    wspolna_przerwa: Mutex<Instant>,
}

pub fn trasa(metoda: &Method, sciezka: &str) -> String {
    let bez_parametrow = sciezka.split('?').next().unwrap_or_default();
    let czesci = bez_parametrow.split('/').enumerate();
    let ogolne = czesci.map(|(numer, czesc)| {
        let id = !czesc.is_empty() && czesc.bytes().all(|znak| znak.is_ascii_digit());
        if id && numer > 1 { "#" } else { czesc }
    });
    format!("{metoda} {}", ogolne.collect::<Vec<_>>().join("/"))
}

impl Api {
    pub fn nowe(konfig: &Konfig, t: Arc<Teksty>) -> Self {
        let polaczenia = HttpsConnectorBuilder::new()
            .with_provider_and_webpki_roots(aws_lc_rs::default_provider())
            .expect("TLS")
            .https_or_http()
            .enable_http1()
            .build();
        Self {
            klient: Client::builder(TokioExecutor::new()).build(polaczenia),
            adres: konfig.api.clone().unwrap_or_else(|| ADRES.to_owned()),
            token: konfig.token.clone(),
            t,
            kolejki: Mutex::default(),
            wspolna_przerwa: Mutex::new(Instant::now()),
        }
    }

    fn kolejka(&self, metoda: &Method, sciezka: &str) -> Kolejka {
        let teraz = Instant::now();
        let mut kolejki = zablokuj(&self.kolejki);
        kolejki.retain(|_, kolejka| {
            Arc::strong_count(kolejka) > 1
                || kolejka.try_lock().is_ok_and(|wolna_od| *wolna_od > teraz)
        });
        let kolejka = kolejki
            .entry(trasa(metoda, sciezka))
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(teraz)));
        Arc::clone(kolejka)
    }

    async fn poczekaj(&self, wolna_od: Instant) -> Odpowiedz {
        let wolna_od = wolna_od.max(*zablokuj(&self.wspolna_przerwa));
        let ile = wolna_od.saturating_duration_since(Instant::now());
        if ile > NAJDLUZSZE_CZEKANIE {
            let minuty = (ile.as_secs() + 30) / 60;
            return Err(Blad {
                status: 429,
                tresc: self.t.z("blad.limit", &[("ile", &minuty)]),
            });
        }
        sleep(ile).await;
        Ok(())
    }

    async fn raz(
        &self,
        metoda: &Method,
        sciezka: &str,
        cialo: Option<&Value>,
        powod: Option<&str>,
    ) -> Odpowiedz<Odebrane> {
        let mut zapytanie = Request::builder()
            .method(metoda)
            .uri(format!("{}/api/v10/{sciezka}", self.adres))
            .header(AUTHORIZATION, format!("Bot {}", self.token))
            .header(USER_AGENT, PROGRAM);
        if let Some(powod) = powod {
            zapytanie = zapytanie.header(POWOD, utf8_percent_encode(powod, ZNAKI).to_string());
        }
        if cialo.is_some() {
            zapytanie = zapytanie.header(CONTENT_TYPE, "application/json");
        }
        let cialo = cialo.map(Value::to_string).unwrap_or_default();
        let zapytanie = zapytanie.body(Full::from(cialo))?;
        let odbior = async {
            let (czesci, tresc) = self.klient.request(zapytanie).await?.into_parts();
            let tresc = tresc.collect().await?.to_bytes();
            Ok(Odebrane {
                status: czesci.status,
                naglowki: czesci.headers,
                tresc: serde_json::from_slice(&tresc).unwrap_or_default(),
            })
        };
        timeout(LIMIT_CZASU, odbior).await?
    }

    async fn wyslij(
        &self,
        metoda: Method,
        sciezka: String,
        cialo: Option<&Value>,
        powod: Option<&str>,
    ) -> Odpowiedz<Value> {
        let kolejka = self.kolejka(&metoda, &sciezka);
        let mut wolna_od = kolejka.lock().await;
        let mut przerwy = PRZERWY_PO_BLEDZIE.into_iter();
        loop {
            self.poczekaj(*wolna_od).await?;
            let blad = match self.raz(&metoda, &sciezka, cialo, powod).await {
                Ok(odebrane) => {
                    let przerwa = Instant::now() + odebrane.przerwa();
                    if odebrane.tresc["global"] == true {
                        *zablokuj(&self.wspolna_przerwa) = przerwa;
                    } else {
                        *wolna_od = przerwa;
                    }
                    if odebrane.status.is_success() {
                        return Ok(odebrane.tresc);
                    }
                    if odebrane.status == StatusCode::TOO_MANY_REQUESTS {
                        continue;
                    }
                    odebrane.blad()
                }
                Err(blad) => blad,
            };
            let Some(przerwa) = przerwy.next().filter(|_| blad.chwilowy()) else {
                return Err(blad);
            };
            sleep(Duration::from_millis(przerwa)).await;
        }
    }

    async fn pobierz(&self, sciezka: String) -> Odpowiedz<Value> {
        self.wyslij(Method::GET, sciezka, None, None).await
    }

    async fn usun(&self, sciezka: String, powod: &str) -> Odpowiedz {
        self.wyslij(Method::DELETE, sciezka, None, Some(powod))
            .await
            .map(drop)
    }

    async fn zmien(&self, sciezka: String, cialo: &Value, powod: &str) -> Odpowiedz<Value> {
        self.wyslij(Method::PATCH, sciezka, Some(cialo), Some(powod))
            .await
    }

    async fn ustaw(&self, sciezka: String, cialo: &Value, powod: &str) -> Odpowiedz {
        self.wyslij(Method::PUT, sciezka, Some(cialo), Some(powod))
            .await
            .map(drop)
    }

    async fn stworz(&self, sciezka: String, cialo: &Value, powod: &str) -> Odpowiedz<Value> {
        self.wyslij(Method::POST, sciezka, Some(cialo), Some(powod))
            .await
    }

    pub async fn bramka(&self) -> Odpowiedz<Value> {
        self.pobierz("gateway/bot".to_owned()).await
    }

    pub async fn komendy(&self, aplikacja: Id, lista: &Value) -> Odpowiedz {
        let sciezka = format!("applications/{aplikacja}/commands");
        self.wyslij(Method::PUT, sciezka, Some(lista), None)
            .await
            .map(drop)
    }

    pub async fn odpowiedz(&self, interakcja: Id, token: &str, cialo: &Value) -> Odpowiedz {
        let sciezka = format!("interactions/{interakcja}/{token}/callback");
        self.wyslij(Method::POST, sciezka, Some(cialo), None)
            .await
            .map(drop)
    }

    pub async fn osoba(&self, serwer: Id, osoba: Id) -> Odpowiedz<Value> {
        self.pobierz(format!("guilds/{serwer}/members/{osoba}"))
            .await
    }

    pub async fn osoby(&self, serwer: Id, po: Option<Id>) -> Odpowiedz<Value> {
        let po = po.map_or(0, Id::get);
        self.pobierz(format!("guilds/{serwer}/members?limit=1000&after={po}"))
            .await
    }

    pub async fn rejestr(&self, serwer: Id, przed: Option<Id>) -> Odpowiedz<Value> {
        let przed = przed.map(|id| format!("&before={id}")).unwrap_or_default();
        self.pobierz(format!("guilds/{serwer}/audit-logs?limit=100{przed}"))
            .await
    }

    pub async fn zbanuj(&self, serwer: Id, osoba: Id, powod: &str) -> Odpowiedz {
        self.ustaw(format!("guilds/{serwer}/bans/{osoba}"), &json!({}), powod)
            .await
    }

    pub async fn odbanuj(&self, serwer: Id, osoba: Id, powod: &str) -> Odpowiedz {
        self.usun(format!("guilds/{serwer}/bans/{osoba}"), powod)
            .await
    }

    pub async fn wyrzuc(&self, serwer: Id, osoba: Id, powod: &str) -> Odpowiedz {
        self.usun(format!("guilds/{serwer}/members/{osoba}"), powod)
            .await
    }

    pub async fn zmien_osobe(
        &self,
        serwer: Id,
        osoba: Id,
        cialo: &Value,
        powod: &str,
    ) -> Odpowiedz {
        self.zmien(format!("guilds/{serwer}/members/{osoba}"), cialo, powod)
            .await
            .map(drop)
    }

    pub async fn zabierz_role(&self, serwer: Id, osoba: Id, rola: Id, powod: &str) -> Odpowiedz {
        let sciezka = format!("guilds/{serwer}/members/{osoba}/roles/{rola}");
        self.usun(sciezka, powod).await
    }

    pub async fn role(&self, serwer: Id) -> Odpowiedz<Value> {
        self.pobierz(format!("guilds/{serwer}/roles")).await
    }

    pub async fn nowa_rola(&self, serwer: Id, cialo: &Value, powod: &str) -> Odpowiedz<Value> {
        self.stworz(format!("guilds/{serwer}/roles"), cialo, powod)
            .await
    }

    pub async fn zmien_role(&self, serwer: Id, rola: Id, cialo: &Value, powod: &str) -> Odpowiedz {
        self.zmien(format!("guilds/{serwer}/roles/{rola}"), cialo, powod)
            .await
            .map(drop)
    }

    pub async fn uloz_role(&self, serwer: Id, cialo: &Value, powod: &str) -> Odpowiedz<Value> {
        self.zmien(format!("guilds/{serwer}/roles"), cialo, powod)
            .await
    }

    pub async fn usun_role(&self, serwer: Id, rola: Id, powod: &str) -> Odpowiedz {
        self.usun(format!("guilds/{serwer}/roles/{rola}"), powod)
            .await
    }

    pub async fn nowy_kanal(&self, serwer: Id, cialo: &Value, powod: &str) -> Odpowiedz<Value> {
        self.stworz(format!("guilds/{serwer}/channels"), cialo, powod)
            .await
    }

    pub async fn zmien_kanal(&self, kanal: Id, cialo: &Value, powod: &str) -> Odpowiedz<Value> {
        self.zmien(format!("channels/{kanal}"), cialo, powod).await
    }

    pub async fn uloz_kanaly(&self, serwer: Id, cialo: &Value, powod: &str) -> Odpowiedz {
        self.zmien(format!("guilds/{serwer}/channels"), cialo, powod)
            .await
            .map(drop)
    }

    pub async fn ustaw_dostep(&self, kanal: Id, rola: Id, cialo: &Value, powod: &str) -> Odpowiedz {
        self.ustaw(format!("channels/{kanal}/permissions/{rola}"), cialo, powod)
            .await
    }

    pub async fn usun_kanal(&self, kanal: Id, powod: &str) -> Odpowiedz {
        self.usun(format!("channels/{kanal}"), powod).await
    }

    pub async fn usun_webhook(&self, webhook: Id, powod: &str) -> Odpowiedz {
        self.usun(format!("webhooks/{webhook}"), powod).await
    }

    pub async fn prywatny(&self, osoba: Id) -> Odpowiedz<Value> {
        let cialo = json!({ "recipient_id": osoba });
        let sciezka = "users/@me/channels".to_owned();
        self.wyslij(Method::POST, sciezka, Some(&cialo), None).await
    }

    pub async fn napisz(&self, kanal: Id, cialo: &Value) -> Odpowiedz<Value> {
        let sciezka = format!("channels/{kanal}/messages");
        self.wyslij(Method::POST, sciezka, Some(cialo), None).await
    }

    pub async fn popraw(&self, kanal: Id, wiadomosc: Id, cialo: &Value) -> Odpowiedz {
        let sciezka = format!("channels/{kanal}/messages/{wiadomosc}");
        self.wyslij(Method::PATCH, sciezka, Some(cialo), None)
            .await
            .map(drop)
    }
}
