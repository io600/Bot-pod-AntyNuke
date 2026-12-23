use std::{
    collections::HashMap,
    fmt::Display,
    process::exit,
    sync::{
        Arc, Mutex, MutexGuard, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use serde_json::{Value, json};
use tokio::time::sleep;

use crate::{
    api::{Api, Odpowiedz, wytrwale},
    kara::{Skutek, Wymierzona, ukaraj},
    konfig::Konfig,
    migawki::Stan,
    naprawa::{Kontekst, Naprawa, Wynik, dodane_boty, usun_boty, w_oknie},
    narzedzia::{Id, MINUTA, czas_z_id, czytaj_id, teraz, zablokuj},
    panel::{Konto, NAZWA, PRZEDROSTEK, komenda, odpowiedz_panelu, uwaga},
    raport::{self, Raport},
    serwer::{Dane, Serwer},
    teksty::Teksty,
    ustawienia::{Kara, Klucz},
    wykrywanie::{Decyzja, PO_KARZE, Wpis, nieznany_sprawca, zdecyduj},
};

const NADRABIANIE: i64 = 15 * MINUTA;
const STRONA_REJESTRU: usize = 100;
const STRONA_OSOB: usize = 1000;
const NAJWIECEJ_STRON: usize = 5;
const PRZERWA_ZAPISU: Duration = Duration::from_secs(60);

pub struct Bot {
    api: Arc<Api>,
    t: Arc<Teksty>,
    konfig: Konfig,
    ja: OnceLock<Id>,
    bez_2fa: AtomicBool,
    serwery: Mutex<HashMap<Id, Arc<Serwer>>>,
}

struct Incydent {
    kontekst: Kontekst,
    decyzja: Decyzja,
    raport: Raport,
}

impl Bot {
    pub fn nowy(konfig: Konfig, api: Api, t: Arc<Teksty>) -> Arc<Self> {
        Arc::new(Self {
            api: Arc::new(api),
            t,
            konfig,
            ja: OnceLock::new(),
            bez_2fa: AtomicBool::new(false),
            serwery: Mutex::default(),
        })
    }

    pub fn odbierz(self: &Arc<Self>, typ: &str, d: Value) {
        match typ {
            "READY" => self.start(&d),
            "GUILD_CREATE" => self.nowy_serwer(&d),
            "INTERACTION_CREATE" => self.interakcja(&d),
            _ => self.zmiana(typ, d),
        }
    }

    pub fn zakoncz(&self) {
        for serwer in self.serwery().values() {
            self.zapisz(serwer);
        }
    }

    pub fn posprzataj(&self) {
        for serwer in self.serwery().values() {
            serwer.dane().posprzataj(teraz());
        }
    }

    fn serwery(&self) -> MutexGuard<'_, HashMap<Id, Arc<Serwer>>> {
        zablokuj(&self.serwery)
    }

    fn serwer(&self, id: &Value) -> Option<Arc<Serwer>> {
        self.serwery().get(&czytaj_id(id)?).cloned()
    }

    fn zapisz(&self, serwer: &Serwer) {
        if let Err(blad) = serwer.dane().zapisz() {
            self.t.zglos(&blad);
        }
    }

    fn zapisz_pozniej(self: &Arc<Self>, serwer: Arc<Serwer>) {
        if std::mem::replace(&mut serwer.dane().zapis_zaplanowany, true) {
            return;
        }
        let bot = Arc::clone(self);
        tokio::spawn(async move {
            sleep(PRZERWA_ZAPISU).await;
            if serwer.dane().zapis_zaplanowany {
                bot.zapisz(&serwer);
            }
        });
    }

    fn zmiana(self: &Arc<Self>, typ: &str, d: Value) {
        let id = if d["guild_id"].is_null() {
            &d["id"]
        } else {
            &d["guild_id"]
        };
        let Some(serwer) = self.serwer(id) else {
            return;
        };
        let zmien = |zmiana: &dyn Fn(&mut Stan, i64)| {
            zmiana(&mut serwer.dane().stan, teraz());
            self.zapisz_pozniej(Arc::clone(&serwer));
        };
        match typ {
            "GUILD_AUDIT_LOG_ENTRY_CREATE" => self.wpis(serwer, d),
            "GUILD_DELETE" if d["unavailable"] != true => {
                self.zapisz(&serwer);
                self.serwery().remove(&serwer.id);
            }
            "GUILD_UPDATE" => zmien(&|stan, _| stan.zmien(&d)),
            "CHANNEL_CREATE" | "CHANNEL_UPDATE" => zmien(&|stan, teraz| {
                stan.zapisz_kanal(&d, teraz);
            }),
            "CHANNEL_DELETE" => zmien(&|stan, teraz| {
                if let Some(id) = czytaj_id(&d["id"]) {
                    stan.usun_kanal(id, teraz);
                }
            }),
            "GUILD_ROLE_CREATE" | "GUILD_ROLE_UPDATE" => zmien(&|stan, _| {
                stan.zapisz_role(&d["role"]);
            }),
            "GUILD_ROLE_DELETE" => zmien(&|stan, teraz| {
                if let Some(id) = czytaj_id(&d["role_id"]) {
                    stan.usun_role(id, teraz);
                }
            }),
            "GUILD_MEMBER_ADD" | "GUILD_MEMBER_UPDATE" => {
                zmien(&|stan, teraz| stan.zapisz_osobe(&d, teraz));
            }
            "GUILD_MEMBER_REMOVE" => zmien(&|stan, _| {
                if let Some(id) = czytaj_id(&d["user"]["id"]) {
                    stan.osoby.remove(&id);
                }
            }),
            _ => {}
        }
    }

    fn start(self: &Arc<Self>, d: &Value) {
        if let Some(ja) = czytaj_id(&d["user"]["id"]) {
            let _ = self.ja.set(ja);
        }
        let bez_2fa = d["user"]["mfa_enabled"] == false;
        self.bez_2fa.store(bez_2fa, Ordering::Relaxed);
        let nazwa = d["user"]["username"].as_str().unwrap_or_default();
        println!("{}", self.t.z("konsola.start", &[("nazwa", &nazwa)]));
        let Some(aplikacja) = czytaj_id(&d["application"]["id"]) else {
            return;
        };
        let bot = Arc::clone(self);
        tokio::spawn(async move {
            let Self { api, t, konfig, .. } = &*bot;
            let lista = json!([komenda(t)]);
            let praca = || api.komendy(aplikacja, &lista);
            if let Err(blad) = wytrwale(t, konfig.przerwa, || true, praca).await {
                t.zglos(&blad);
            }
        });
    }

    fn otworz(&self, id: Id) -> Arc<Serwer> {
        let folder = &self.konfig.dane;
        let zly_plik = |_| {
            let plik = folder.join("ustawienia").join(format!("{id}.json"));
            let opis = [("plik", &plik.display() as &dyn Display)];
            eprintln!("{}", self.t.z("konsola.zly_plik", &opis));
            exit(1)
        };
        Serwer::otworz(id, folder).map_or_else(zly_plik, Arc::new)
    }

    fn nowy_serwer(self: &Arc<Self>, d: &Value) {
        let Some(id) = czytaj_id(&d["id"]).filter(|_| d["unavailable"] != true) else {
            return;
        };
        let serwer = Arc::clone(self.serwery().entry(id).or_insert_with(|| self.otworz(id)));
        let pierwszy_raz = serwer.dane().stan.przyjmij(d, teraz());
        let bot = Arc::clone(self);
        tokio::spawn(async move {
            let nadrabianie = async { pierwszy_raz || bot.nadrob(&serwer).await };
            let (osoby, nadrobione) = tokio::join!(bot.wczytaj_osoby(&serwer), nadrabianie);
            bot.zapisz(&serwer);
            if !osoby || !nadrobione {
                return;
            }
            let dane = serwer.dane();
            let (kanaly, role) = (dane.stan.kanaly.len(), dane.stan.role.len());
            let opis = [
                ("serwer", &dane.stan.nazwa as &dyn Display),
                ("kanaly", &kanaly),
                ("role", &role),
            ];
            println!("{}", bot.t.z("konsola.serwer", &opis));
        });
    }

    async fn dla_serwera<P, T>(
        &self,
        serwer: &Arc<Serwer>,
        praca: impl Fn() -> P + Send + Sync,
    ) -> Option<T>
    where
        P: Future<Output = Odpowiedz<T>> + Send,
    {
        let nasz = || {
            let serwery = self.serwery();
            let nasz = serwery.get(&serwer.id);
            nasz.is_some_and(|nasz| Arc::ptr_eq(nasz, serwer))
        };
        let wynik = wytrwale(&self.t, self.konfig.przerwa, nasz, praca).await;
        wynik.unwrap_or_else(|blad| {
            self.t.zglos(&blad);
            None
        })
    }

    async fn wczytaj_osoby(&self, serwer: &Arc<Serwer>) -> bool {
        let mut po = None;
        loop {
            let praca = || self.api.osoby(serwer.id, po);
            let Some(strona) = self.dla_serwera(serwer, praca).await else {
                return false;
            };
            let osoby = strona.as_array().map(Vec::as_slice).unwrap_or_default();
            for osoba in osoby {
                serwer.dane().stan.zapisz_osobe(osoba, teraz());
            }
            po = osoby
                .last()
                .and_then(|osoba| czytaj_id(&osoba["user"]["id"]));
            if osoby.len() < STRONA_OSOB || po.is_none() {
                return true;
            }
        }
    }

    async fn nadrob(self: &Arc<Self>, serwer: &Arc<Serwer>) -> bool {
        let od = teraz() - NADRABIANIE;
        let mut zalegle: Vec<Wpis> = Vec::new();
        for _ in 0..NAJWIECEJ_STRON {
            let przed = zalegle.last().map(|wpis| wpis.id);
            let praca = || self.api.rejestr(serwer.id, przed);
            let Some(strona) = self.dla_serwera(serwer, praca).await else {
                return false;
            };
            let wpisy = strona["audit_log_entries"].as_array();
            let wpisy = wpisy.map(Vec::as_slice).unwrap_or_default();
            zalegle.extend(wpisy.iter().cloned().filter_map(Wpis::z));
            let starsze = zalegle.last().is_none_or(|wpis| czas_z_id(wpis.id) < od);
            if wpisy.len() < STRONA_REJESTRU || starsze {
                break;
            }
        }
        let ja = self.ja.get().copied();
        let przed_startem = {
            let mut dane = serwer.dane();
            for cel in zalegle
                .iter()
                .filter(|wpis| wpis.sprawca == ja)
                .filter_map(|wpis| wpis.cel)
            {
                if let Some(stare) = dane.stan.pierwowzor(cel)
                    && let Err(blad) = dane.zamien(stare, cel)
                {
                    self.t.zglos(&blad);
                }
            }
            dane.zakonczone_przed_startem.clone()
        };
        for wpis in zalegle.into_iter().rev() {
            let zakonczone = wpis.sprawca.and_then(|sprawca| przed_startem.get(&sprawca));
            if czas_z_id(wpis.id) >= od && zakonczone.is_none_or(|ostatni| wpis.id > *ostatni) {
                self.rozpatrz(serwer, wpis).await;
            }
        }
        true
    }

    fn wpis(self: &Arc<Self>, serwer: Arc<Serwer>, d: Value) {
        let (Some(wpis), Some(ja)) = (Wpis::z(d), self.ja.get().copied()) else {
            return;
        };
        if nieznany_sprawca(&serwer.dane(), &wpis, ja).is_none() {
            return self.zdecyduj(&serwer, wpis, ja);
        }
        let bot = Arc::clone(self);
        tokio::spawn(async move { bot.rozpatrz(&serwer, wpis).await });
    }

    async fn rozpatrz(self: &Arc<Self>, serwer: &Arc<Serwer>, wpis: Wpis) {
        let Some(ja) = self.ja.get().copied() else {
            return;
        };
        let nieznany = nieznany_sprawca(&serwer.dane(), &wpis, ja);
        if let Some(sprawca) = nieznany
            && let Ok(osoba) = self.api.osoba(serwer.id, sprawca).await
        {
            serwer.dane().stan.zapisz_osobe(&osoba, teraz());
        }
        self.zdecyduj(serwer, wpis, ja);
    }

    fn zdecyduj(self: &Arc<Self>, serwer: &Arc<Serwer>, wpis: Wpis, ja: Id) {
        let mut dane = serwer.dane();
        if !dane.widziane.insert(wpis.id) {
            return;
        }
        if let Some(decyzja) = zdecyduj(&mut dane, wpis, ja) {
            self.rozpocznij(serwer, &mut dane, decyzja, ja);
        }
    }

    fn rozpocznij(
        self: &Arc<Self>,
        serwer: &Arc<Serwer>,
        dane: &mut Dane,
        decyzja: Decyzja,
        ja: Id,
    ) {
        let Decyzja {
            sprawca,
            klucz,
            ile,
            kiedy,
            akcja,
        } = decyzja;
        let nazwa_akcji = self.t.t(&format!("akcja.{klucz}"));
        let opis = [
            ("serwer", &dane.stan.nazwa as &dyn Display),
            ("akcja", &nazwa_akcji),
            ("sprawca", &sprawca),
        ];
        println!("{}", self.t.z("konsola.incydent", &opis));
        let osoba = dane.stan.osoby.get(&sprawca);
        let nowy_raport = Raport {
            sprawca,
            nazwa: osoba.map(|osoba| osoba.nazwa.clone()),
            klucz,
            ile,
            minuty: akcja.minuty,
            kiedy,
            kara: Wymierzona {
                kara: akcja.kara,
                skutek: Skutek::Udana,
            },
            wynik: Wynik::default(),
            gotowy: false,
            wyslane: HashMap::new(),
        };

        let bot = Arc::clone(self);
        let serwer = Arc::clone(serwer);
        if akcja.kara == Kara::Log {
            let wpisy = dane.wyjmij(sprawca, Some(klucz));
            dane.zakoncz(sprawca, &wpisy);
            let mut raport = nowy_raport;
            tokio::spawn(async move { bot.wyslij_raport(&serwer, &mut raport).await });
            return;
        }

        dane.trwa.insert(sprawca);
        dane.ukarani.insert(sprawca, kiedy);
        let poprzedni = dane
            .raporty
            .remove(&sprawca)
            .filter(|raport| kiedy - raport.kiedy < PO_KARZE);
        let kontekst = Kontekst {
            api: Arc::clone(&self.api),
            t: Arc::clone(&self.t),
            serwer,
            ja,
            sprawca,
            powod: self.t.z("powod", &[("akcja", &nazwa_akcji)]),
        };
        let incydent = Incydent {
            kontekst,
            decyzja,
            raport: poprzedni.unwrap_or(nowy_raport),
        };
        tokio::spawn(async move { bot.prowadz(incydent).await });
    }

    async fn wyslij_raport(&self, serwer: &Serwer, raport: &mut Raport) {
        raport::wyslij(&self.api, &self.t, &self.konfig.podpis, serwer, raport).await;
    }

    async fn prowadz(self: Arc<Self>, incydent: Incydent) {
        let Incydent {
            kontekst,
            decyzja,
            mut raport,
        } = incydent;
        self.ukaraj_i_napraw(&kontekst, decyzja, &mut raport).await;

        let Kontekst {
            serwer,
            sprawca,
            ja,
            ..
        } = &kontekst;
        let mut dane = serwer.dane();
        let opis = self.t.z("konsola.koniec", &[("serwer", &dane.stan.nazwa)]);
        println!("{opis}");
        dane.trwa.remove(sprawca);
        dane.raporty.insert(*sprawca, raport);
        let kolejny = dane.historia.get(sprawca).and_then(|wpisy| wpisy.last());
        if let Some(kiedy) = kolejny.map(|kolejny| kolejny.kiedy) {
            self.rozpocznij(serwer, &mut dane, Decyzja { kiedy, ..decyzja }, *ja);
        }
    }

    async fn ukaraj_i_napraw(&self, kontekst: &Kontekst, decyzja: Decyzja, raport: &mut Raport) {
        let Decyzja {
            sprawca,
            kiedy,
            akcja,
            ..
        } = decyzja;
        let serwer = &kontekst.serwer;
        let boty = {
            let dane = serwer.dane();
            let wpisy = dane.historia.get(&sprawca);
            wpisy.map(|wpisy| dodane_boty(wpisy)).unwrap_or_default()
        };
        let (wymierzona, zbanowane) =
            tokio::join!(ukaraj(kontekst, akcja.kara), usun_boty(kontekst, boty));
        let mut zbanowane = zbanowane;
        zbanowane.retain(|(_, wynik)| wynik.is_ok());
        raport.wynik.usuniete_boty += zbanowane.len();
        for w in serwer
            .dane()
            .historia
            .get_mut(&sprawca)
            .into_iter()
            .flatten()
        {
            let zbanowany = zbanowane.iter().any(|(bot, _)| w.wpis.cel == Some(*bot));
            w.zalatwione |= w.klucz == Klucz::DodanieBota && zbanowany;
        }

        let powtorka = raport.gotowy;
        if !powtorka || !raport.kara.udana() || wymierzona.skutek != Skutek::Nieobecny {
            raport.kara = wymierzona;
        }
        let zapowiedz = async {
            if !powtorka {
                self.wyslij_raport(serwer, raport).await;
            }
        };
        tokio::join!(zapowiedz, sleep(self.konfig.przerwa));
        if !raport.kara.udana() {
            raport.kara = ukaraj(kontekst, akcja.kara).await;
        }
        {
            let _kolejka = serwer.kolejka.lock().await;
            let wpisy = serwer.dane().wyjmij(sprawca, None);
            let do_naprawy = w_oknie(&wpisy, kiedy, akcja.minuty);
            Naprawa::nowa(kontekst, &do_naprawy, &mut raport.wynik)
                .wykonaj()
                .await;
            serwer.dane().zakoncz(sprawca, &wpisy);
        }
        self.zapisz(serwer);
        raport.gotowy = true;
        self.wyslij_raport(serwer, raport).await;
    }

    fn interakcja(self: &Arc<Self>, d: &Value) {
        let przycisk = d["data"]["custom_id"].as_str();
        let nasza = d["data"]["name"] == NAZWA
            || przycisk.is_some_and(|przycisk| przycisk.starts_with(PRZEDROSTEK));
        let (Some(id), Some(token), true) = (czytaj_id(&d["id"]), d["token"].as_str(), nasza)
        else {
            return;
        };
        let serwer = self.serwer(&d["guild_id"]);
        let bez_2fa = self.bez_2fa.load(Ordering::Relaxed);
        let odpowiedz = match (&serwer, self.ja.get().copied()) {
            (Some(serwer), Some(ja)) => odpowiedz_panelu(
                serwer.id,
                &mut serwer.dane(),
                d,
                Konto { ja, bez_2fa },
                &self.t,
                &self.konfig.podpis,
            ),
            _ => uwaga(&self.t, "blad.start"),
        };
        let token = token.to_owned();
        let bot = Arc::clone(self);
        tokio::spawn(async move {
            if let Err(blad) = bot.api.odpowiedz(id, &token, &odpowiedz).await {
                bot.t.zglos(&blad);
            }
        });
    }
}
