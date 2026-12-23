use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fmt::Display,
    sync::Arc,
};

use serde_json::{Value, json};
use twilight_model::{channel::ChannelType, guild::audit_log::AuditLogEventType as Typ};

use crate::{
    api::{Api, Blad, Odpowiedz},
    migawki::{Dostep, DostepDoKanalu, Kanal, Rola, Stan, od_najnizszej},
    narzedzia::{Id, MINUTA, czas_z_daty, czas_z_id, czytaj_id, kod, rownolegle, teraz},
    serwer::{Serwer, Zapis},
    teksty::Teksty,
    ustawienia::Klucz,
    wykrywanie::{Wpis, grozne},
};

const NAJKROTSZE_OKNO: i64 = 15;
const PROBY_UKLADANIA: usize = 2;

pub struct Kontekst {
    pub api: Arc<Api>,
    pub t: Arc<Teksty>,
    pub serwer: Arc<Serwer>,
    pub ja: Id,
    pub sprawca: Id,
    pub powod: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Wynik {
    pub usuniete_kanaly: usize,
    pub usuniete_role: usize,
    pub usuniete_webhooki: usize,
    pub usuniete_boty: usize,
    pub odtworzone_kanaly: usize,
    pub odtworzone_role: usize,
    pub role_osobom: usize,
    pub zdjete_bany: usize,
    pub zdjete_przerwy: usize,
    pub zdjete_uprawnienia: usize,
    pub wyrzuceni: u64,
    pub vanity: Option<String>,
    pub bledy: Vec<String>,
}

pub fn wersje_roli(rola: &Rola, uprawnienia: &str) -> Vec<Value> {
    let podstawy = json!({
        "name": rola.name,
        "permissions": uprawnienia,
        "hoist": rola.hoist,
        "mentionable": rola.mentionable,
    });
    let color = json!(rola.color.unwrap_or_default());
    let mut pelna = podstawy.clone();
    pelna["colors"] = match &rola.colors {
        Some(kolory) => kolory.clone(),
        None => json!({ "primary_color": color }),
    };
    if let Some(emoji) = &rola.unicode_emoji {
        pelna["unicode_emoji"] = emoji.as_str().into();
    }
    let mut prosta = podstawy;
    prosta["color"] = match &rola.colors {
        Some(kolory) => kolory["primary_color"].clone(),
        None => color,
    };
    vec![pelna, prosta]
}

pub fn cialo_kanalu(dane: &Kanal, stan: &Stan, serwer: Id) -> Kanal {
    let mut kanal = dane.clone();
    kanal.parent_id = dane
        .parent_id
        .map(|kategoria| stan.obecne(kategoria))
        .filter(|id| stan.kanaly.contains_key(id));
    kanal.permission_overwrites.retain_mut(|wpis| {
        wpis.id = stan.obecne(wpis.id);
        wpis.typ != Dostep::ROLA || wpis.id == serwer || stan.role.contains_key(&wpis.id)
    });
    for tag in kanal
        .dodatki
        .get_mut("available_tags")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        if let Some(tag) = tag.as_object_mut() {
            tag.shift_remove("id");
        }
    }
    kanal
}

const fn prostszy_typ(typ: ChannelType) -> ChannelType {
    match typ {
        ChannelType::GuildAnnouncement | ChannelType::GuildForum | ChannelType::GuildMedia => {
            ChannelType::GuildText
        }
        ChannelType::GuildStageVoice => ChannelType::GuildVoice,
        typ => typ,
    }
}

pub fn wersje_kanalu(kanal: &Kanal) -> Vec<Value> {
    let tylko_role = |kanal: &Kanal| {
        let mut kanal = kanal.clone();
        kanal
            .permission_overwrites
            .retain(|wpis| wpis.typ == Dostep::ROLA);
        kanal
    };
    let prostszy = Kanal {
        typ: prostszy_typ(kanal.typ),
        ..kanal.clone()
    };
    let goly = Kanal {
        dodatki: serde_json::Map::new(),
        ..tylko_role(&prostszy)
    };
    let mut wersje: Vec<Value> = Vec::new();
    for kanal in [
        kanal,
        &tylko_role(kanal),
        &prostszy,
        &tylko_role(&prostszy),
        &goly,
    ] {
        let mut cialo = json!(kanal);
        if let Some(pola) = cialo.as_object_mut() {
            pola.shift_remove("id");
        }
        if !wersje.contains(&cialo) {
            wersje.push(cialo);
        }
    }
    wersje
}

async fn pierwsza_przyjeta<'w, P>(
    wersje: &'w [Value],
    praca: impl Fn(&'w Value) -> P,
) -> Odpowiedz<Value>
where
    P: Future<Output = Odpowiedz<Value>>,
{
    let mut wynik = Ok(Value::Null);
    for wersja in wersje {
        wynik = praca(wersja).await;
        if !wynik.as_ref().is_err_and(Blad::odmowa) {
            break;
        }
    }
    wynik
}

pub fn kolejnosc_rol(stan: &Stan, pomijane: &[Id]) -> Vec<Id> {
    let mut dawne = Vec::new();
    for id in stan.kolejnosc.iter().map(|id| stan.obecne(*id)) {
        if !dawne.contains(&id) {
            dawne.push(id);
        }
    }
    let mut kolejnosc = stan.po_kolei();
    kolejnosc.retain(|id| !dawne.contains(id));
    kolejnosc.extend(dawne);
    kolejnosc.retain(|id| stan.role.contains_key(id) && !pomijane.contains(id));
    kolejnosc
}

pub fn pozycje_rol(
    stan: &Stan,
    kolejnosc: &[Id],
    szczyt: i64,
    odtworzone: &[Id],
) -> Vec<(Id, i64)> {
    let mieszcza_sie = |pozycje: &[(Id, i64)]| {
        pozycje
            .last()
            .is_none_or(|(_, najwyzsza)| *najwyzsza < szczyt)
    };
    let mut ruchome = kolejnosc.to_vec();
    ruchome.retain(|id| stan.role[id].position < szczyt);

    let po_kolei: Vec<_> = ruchome.iter().copied().zip(1..).collect();
    if mieszcza_sie(&po_kolei) {
        return po_kolei;
    }

    let mut poziom = 0;
    let mut nizsza = None;
    let najciasniej = ruchome.iter().map(|id| {
        if nizsza.replace(*id).is_none_or(|nizsza| *id > nizsza) {
            poziom += 1;
        }
        (*id, poziom)
    });
    let najciasniej: Vec<_> = najciasniej.collect();
    if mieszcza_sie(&najciasniej) {
        return najciasniej;
    }

    let mut pozycja = szczyt - 1;
    let mut tylko_odtworzone = Vec::new();
    for id in ruchome.into_iter().rev() {
        if odtworzone.contains(&id) {
            tylko_odtworzone.push((id, pozycja));
        } else {
            pozycja = stan.role[&id].position;
        }
    }
    tylko_odtworzone
}

pub fn role_na_miejscu(stan: &Stan, kolejnosc: &[Id]) -> bool {
    kolejnosc.is_sorted_by(|a, b| od_najnizszej(&stan.role[a], &stan.role[b]).is_lt())
}

#[derive(Clone, Copy, Debug)]
pub struct Odtworzony {
    pub id: Id,
    pub dawne_id: Id,
    pub pozycja: i64,
}

pub fn kolejnosc_kanalow(stan: &Stan, odtworzone: &[Odtworzony]) -> Vec<(Id, i64)> {
    let kategorie: Vec<_> = odtworzone
        .iter()
        .filter_map(|kanal| Some(stan.kanaly.get(&kanal.id)?.parent_id))
        .collect();
    let mut kanaly: Vec<_> = stan
        .kanaly
        .values()
        .filter(|kanal| kategorie.contains(&kanal.parent_id))
        .map(|kanal| {
            let przed_atakiem = odtworzone.iter().find(|dawny| dawny.id == kanal.id);
            let (pozycja, dawne_id) = przed_atakiem.map_or((kanal.position, kanal.id), |dawny| {
                (dawny.pozycja, dawny.dawne_id)
            });
            (pozycja, dawne_id, kanal)
        })
        .collect();
    kanaly.sort_by_key(|(pozycja, dawne_id, _)| (*pozycja, *dawne_id));

    let mut ostatnie = HashMap::new();
    kanaly
        .into_iter()
        .map(|(pozycja, _, kanal)| {
            let kategoria = kanal.typ == ChannelType::GuildCategory;
            let glosowy = prostszy_typ(kanal.typ) == ChannelType::GuildVoice;
            let ostatnia = ostatnie
                .entry((kanal.parent_id, kategoria, glosowy))
                .or_insert(-1);
            *ostatnia = pozycja.max(*ostatnia + 1);
            (kanal.id, *ostatnia)
        })
        .collect()
}

fn jako_pozycje(pozycje: &[(Id, i64)]) -> Value {
    pozycje
        .iter()
        .map(|(id, pozycja)| json!({ "id": id, "position": pozycja }))
        .collect()
}

fn cele(wpisy: &[Zapis], klucz: Klucz) -> Vec<Id> {
    let mut cele = Vec::new();
    for cel in wpisy
        .iter()
        .filter(|w| w.klucz == klucz)
        .filter_map(|w| w.wpis.cel)
    {
        if !cele.contains(&cel) {
            cele.push(cel);
        }
    }
    cele
}

fn z_akcja(wpisy: &[Zapis], typ: Typ) -> impl Iterator<Item = &Wpis> {
    wpisy
        .iter()
        .map(|w| &w.wpis)
        .filter(move |wpis| wpis.typ == typ)
}

fn uprawnienia_przed_atakiem(wpisy: &[Zapis]) -> Vec<(Id, String)> {
    let mut przed: Vec<(Id, String)> = Vec::new();
    for wpis in z_akcja(wpisy, Typ::RoleUpdate) {
        let Some(rola) = wpis.cel else { continue };
        if !przed.iter().any(|(id, _)| *id == rola) {
            przed.push((rola, wpis.przed("permissions").unwrap_or("0").to_owned()));
        }
    }
    przed
}

pub fn dodane_boty(wpisy: &[Zapis]) -> Vec<Id> {
    let dodane = wpisy
        .iter()
        .filter(|w| w.klucz == Klucz::DodanieBota && !w.zalatwione);
    dodane.filter_map(|w| w.wpis.cel).collect()
}

pub async fn usun_boty(kontekst: &Kontekst, boty: Vec<Id>) -> Vec<(Id, Odpowiedz)> {
    let Kontekst {
        api, serwer, powod, ..
    } = kontekst;
    let prace = boty
        .into_iter()
        .map(|bot| async move { (bot, api.zbanuj(serwer.id, bot, powod).await) });
    rownolegle(prace.collect()).await
}

pub fn w_oknie(wpisy: &[Zapis], kiedy: i64, minuty: u32) -> Vec<Zapis> {
    let okno = i64::from(minuty).max(NAJKROTSZE_OKNO) * MINUTA;
    wpisy
        .iter()
        .filter(|w| kiedy - czas_z_id(w.wpis.id) < okno)
        .cloned()
        .collect()
}

struct NadanaRola {
    komu: Id,
    rola: Id,
}

enum Slad {
    Webhook,
    Kanal,
    Rola,
}

pub struct Naprawa<'a> {
    kontekst: &'a Kontekst,
    wpisy: &'a [Zapis],
    wynik: &'a mut Wynik,
    dawne_uprawnienia: Vec<(Id, String)>,
    nadane: Vec<NadanaRola>,
    do_zabrania: Vec<NadanaRola>,
}

impl<'a> Naprawa<'a> {
    pub fn nowa(kontekst: &'a Kontekst, wpisy: &'a [Zapis], wynik: &'a mut Wynik) -> Self {
        let nadane = || {
            z_akcja(wpisy, Typ::MemberRoleUpdate)
                .filter_map(|wpis| Some((wpis.cel?, wpis.nadane_role())))
                .flat_map(|(komu, role)| {
                    role.into_iter().map(move |rola| NadanaRola { komu, rola })
                })
        };
        let do_zabrania = {
            let dane = kontekst.serwer.dane();
            let grozna = |id: &Id| {
                dane.stan
                    .role
                    .get(id)
                    .is_some_and(|rola: &Rola| grozne(&rola.permissions))
            };
            nadane()
                .filter(|NadanaRola { rola, .. }| {
                    dane.ustawienia.whitelist.role.contains(rola) || grozna(rola)
                })
                .collect()
        };
        Self {
            dawne_uprawnienia: uprawnienia_przed_atakiem(wpisy),
            nadane: nadane().collect(),
            do_zabrania,
            kontekst,
            wpisy,
            wynik,
        }
    }

    pub async fn wykonaj(mut self) {
        self.policz_nieodwracalne();
        self.usun_boty().await;
        self.usun_po_sprawcy().await;
        self.cofnij_uprawnienia().await;
        let (do_oddania, dostepy) = self.odtworz_role().await;
        self.odtworz_kanaly().await;
        self.oddaj_dostep(dostepy).await;
        self.zdejmij_kary().await;
        self.oddaj_role(do_oddania).await;

        let mut dane = self.kontekst.serwer.dane();
        for id in self.skasowane(Klucz::KasowanieRol) {
            dane.stan.usuniete.role.remove(&id);
        }
        for id in self.skasowane(Klucz::KasowanieKanalow) {
            dane.stan.usuniete.kanaly.remove(&id);
        }
    }

    fn nieudane(&mut self, klucz: &str, nazwa: &str, tresc: &dyn Display) {
        let opis = self
            .kontekst
            .t
            .z(&format!("naprawa.{klucz}"), &[("nazwa", &nazwa)]);
        self.wynik.bledy.push(format!("{opis}: {tresc}"));
    }

    fn odtworz<T>(&mut self, klucz: &str, nazwa: &str, wynik: Odpowiedz<T>) -> Option<T> {
        wynik
            .map_err(|blad| self.nieudane(klucz, nazwa, &blad))
            .ok()
    }

    fn cofnij<T>(&mut self, klucz: &str, nazwa: &str, wynik: Odpowiedz<T>) -> Option<T> {
        match wynik {
            Err(blad) if blad.nie_ma_go() => None,
            wynik => self.odtworz(klucz, nazwa, wynik),
        }
    }

    fn osoba(&self, id: Id) -> String {
        let dane = self.kontekst.serwer.dane();
        dane.stan
            .osoby
            .get(&id)
            .map_or_else(|| format!("<@{id}>"), |osoba| osoba.nazwa.clone())
    }

    fn zamien(&self, stare: Id, nowe: Id) {
        if let Err(blad) = self.kontekst.serwer.dane().zamien(stare, nowe) {
            self.kontekst.t.zglos(&blad);
        }
    }

    fn skasowane(&self, klucz: Klucz) -> Vec<Id> {
        let mut skasowane = cele(self.wpisy, klucz);
        let jego_kanaly = cele(self.wpisy, Klucz::TworzenieKanalow);
        let jego_role = cele(self.wpisy, Klucz::TworzenieRol);
        skasowane.retain(|id| !jego_kanaly.contains(id) && !jego_role.contains(id));
        skasowane
    }

    fn policz_nieodwracalne(&mut self) {
        for Zapis { klucz, wpis, .. } in self.wpisy {
            match klucz {
                Klucz::Kicki => self.wynik.wyrzuceni += 1,
                Klucz::Prune => self.wynik.wyrzuceni += wpis.wyrzuceni(),
                Klucz::Vanity if self.wynik.vanity.is_none() => {
                    self.wynik.vanity = wpis.przed("vanity_url_code").map(str::to_owned);
                }
                _ => {}
            }
        }
    }

    async fn usun_boty(&mut self) {
        let boty = dodane_boty(self.wpisy);
        for (bot, wynik) in usun_boty(self.kontekst, boty).await {
            if self.odtworz("bot", &format!("<@{bot}>"), wynik).is_some() {
                self.wynik.usuniete_boty += 1;
            }
        }
    }

    async fn usun_po_sprawcy(&mut self) {
        let Kontekst {
            api, serwer, powod, ..
        } = self.kontekst;
        let do_usuniecia: Vec<(Slad, Id, String)> = {
            let stan = &serwer.dane().stan;
            let webhooki = z_akcja(self.wpisy, Typ::WebhookCreate).filter_map(|wpis| {
                let id = wpis.cel?;
                Some((
                    Slad::Webhook,
                    id,
                    wpis.po("name")
                        .map_or_else(|| id.to_string(), str::to_owned),
                ))
            });
            let kanaly = cele(self.wpisy, Klucz::TworzenieKanalow).into_iter();
            let kanaly =
                kanaly.filter_map(|id| Some((Slad::Kanal, id, stan.kanaly.get(&id)?.name.clone())));
            let role = cele(self.wpisy, Klucz::TworzenieRol).into_iter();
            let role =
                role.filter_map(|id| Some((Slad::Rola, id, stan.role.get(&id)?.name.clone())));
            webhooki.chain(kanaly).chain(role).collect()
        };
        let prace = do_usuniecia.iter().map(|(slad, id, _)| async move {
            match slad {
                Slad::Webhook => api.usun_webhook(*id, powod).await,
                Slad::Kanal => api.usun_kanal(*id, powod).await,
                Slad::Rola => api.usun_role(serwer.id, *id, powod).await,
            }
        });
        let wyniki = rownolegle(prace.collect()).await;
        for ((slad, id, nazwa), wynik) in do_usuniecia.iter().zip(wyniki) {
            let klucz = match slad {
                Slad::Webhook => "webhook",
                Slad::Kanal => "kanal",
                Slad::Rola => "rola",
            };
            if self.cofnij(klucz, &kod(nazwa), wynik).is_none() {
                continue;
            }
            match slad {
                Slad::Webhook => self.wynik.usuniete_webhooki += 1,
                Slad::Kanal => {
                    self.wynik.usuniete_kanaly += 1;
                    serwer.dane().stan.usun_kanal(*id, teraz());
                }
                Slad::Rola => {
                    self.wynik.usuniete_role += 1;
                    serwer.dane().stan.usun_role(*id, teraz());
                }
            }
        }
    }

    async fn cofnij_uprawnienia(&mut self) {
        let Kontekst {
            api, serwer, powod, ..
        } = self.kontekst;
        for (id, uprawnienia) in self.dawne_uprawnienia.clone() {
            let nazwa = serwer.dane().stan.role.get(&id).map(|rola| kod(&rola.name));
            let Some(nazwa) = nazwa else { continue };
            let cialo = json!({ "permissions": uprawnienia });
            let wynik = api.zmien_role(serwer.id, id, &cialo, powod).await;
            if self.cofnij("uprawnienia", &nazwa, wynik).is_some() {
                self.wynik.zdjete_uprawnienia += 1;
            }
        }
        for NadanaRola { komu, rola } in std::mem::take(&mut self.do_zabrania) {
            let wynik = api.zabierz_role(serwer.id, komu, rola, powod).await;
            if self
                .cofnij("uprawnienia", &self.osoba(komu), wynik)
                .is_some()
            {
                self.wynik.zdjete_uprawnienia += 1;
            }
        }
    }

    async fn uloz_role(&self, odtworzone: &[Id]) -> Odpowiedz<bool> {
        let Kontekst {
            api,
            serwer,
            powod,
            ja,
            ..
        } = self.kontekst;
        let zapamietaj = |role: &Value| {
            let stan = &mut serwer.dane().stan;
            for rola in role.as_array().into_iter().flatten() {
                if czytaj_id(&rola["id"]).is_some_and(|id| stan.role.contains_key(&id)) {
                    stan.zapisz_role(rola);
                }
            }
        };
        let do_ulozenia = || {
            let stan = &serwer.dane().stan;
            let moja = stan.najwyzsza(*ja);
            let pomijane = [Some(serwer.id), moja.map(|rola| rola.id)];
            let pomijane: Vec<_> = pomijane.into_iter().flatten().collect();
            let kolejnosc = kolejnosc_rol(stan, &pomijane);
            let szczyt = moja.map_or(0, |rola| rola.position);
            (!role_na_miejscu(stan, &kolejnosc))
                .then(|| pozycje_rol(stan, &kolejnosc, szczyt, odtworzone))
        };
        zapamietaj(&api.role(serwer.id).await?);
        for _ in 0..PROBY_UKLADANIA {
            let Some(pozycje) = do_ulozenia() else {
                return Ok(true);
            };
            if !pozycje.is_empty() {
                let cialo = jako_pozycje(&pozycje);
                zapamietaj(&api.uloz_role(serwer.id, &cialo, powod).await?);
            }
        }
        Ok(do_ulozenia().is_none())
    }

    async fn odtworz_role(&mut self) -> (BTreeMap<Id, Vec<Id>>, Vec<DostepDoKanalu>) {
        let Kontekst {
            api,
            serwer,
            powod,
            t,
            ..
        } = self.kontekst;
        let mut kopie = Vec::new();
        for id in self.skasowane(Klucz::KasowanieRol) {
            let (kopia, wrocila) = {
                let stan = &serwer.dane().stan;
                (
                    stan.usuniete.role.get(&id).cloned(),
                    stan.zamienniki.contains_key(&id),
                )
            };
            match kopia {
                Some(kopia) if kopia.dane.managed => {
                    self.nieudane("rola", &kod(&kopia.dane.name), &t.t("naprawa.integracja"));
                }
                Some(kopia) => kopie.push(kopia),
                None if !wrocila => {
                    self.nieudane("rola", &kod(&id.to_string()), &t.t("naprawa.brak_kopii"));
                }
                None => {}
            }
        }
        kopie.sort_by(|a, b| od_najnizszej(&b.dane, &a.dane));

        let mut do_oddania: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
        let mut dostepy = Vec::new();
        for kopia in &kopie {
            let stara = kopia.dane.id;
            let obecna = || {
                let stan = &serwer.dane().stan;
                Some(stan.obecne(stara)).filter(|id| stan.role.contains_key(id))
            };
            if obecna().is_none() {
                let dawne = self.dawne_uprawnienia.iter().find(|(id, _)| *id == stara);
                let uprawnienia = dawne.map_or(&kopia.dane.permissions, |(_, dawne)| dawne);
                let wersje = wersje_roli(&kopia.dane, uprawnienia);
                let wynik =
                    pierwsza_przyjeta(&wersje, |cialo| api.nowa_rola(serwer.id, cialo, powod))
                        .await;
                let Some(rola) = self.odtworz("rola", &kod(&kopia.dane.name), wynik) else {
                    continue;
                };
                let nowa = serwer.dane().stan.zapisz_role(&rola);
                if let Some(nowa) = nowa {
                    self.zamien(stara, nowa);
                }
                self.wynik.odtworzone_role += 1;
            }
            let Some(nowa) = obecna() else { continue };
            dostepy.extend(kopia.dostep.iter().cloned().map(|mut dostep| {
                dostep.wpis.id = nowa;
                dostep
            }));
            let ukarani = serwer.dane().ukarani.clone();
            for osoba in &kopia.osoby {
                let od_sprawcy = self
                    .nadane
                    .iter()
                    .any(|n| n.komu == *osoba && n.rola == stara);
                if !ukarani.contains_key(osoba) && !od_sprawcy {
                    do_oddania.entry(*osoba).or_default().push(nowa);
                }
            }
        }

        if !kopie.is_empty() {
            let odtworzone: Vec<_> = {
                let stan = &serwer.dane().stan;
                kopie.iter().map(|k| stan.obecne(k.dane.id)).collect()
            };
            let wynik = self.uloz_role(&odtworzone).await;
            if self.odtworz("kolejnosc_rol", "", wynik) == Some(false) {
                self.nieudane("kolejnosc_rol", "", &t.t("naprawa.uloz_recznie"));
            }
        }
        (do_oddania, dostepy)
    }

    async fn odtworz_kanaly(&mut self) {
        let Kontekst {
            api,
            serwer,
            powod,
            t,
            ..
        } = self.kontekst;
        let mut kopie = Vec::new();
        for id in self.skasowane(Klucz::KasowanieKanalow) {
            let (kopia, wrocil) = {
                let stan = &serwer.dane().stan;
                (
                    stan.usuniete.kanaly.get(&id).cloned(),
                    stan.zamienniki.contains_key(&id),
                )
            };
            match kopia {
                Some(kopia) => kopie.push(kopia),
                None if !wrocil => {
                    self.nieudane("kanal", &kod(&id.to_string()), &t.t("naprawa.brak_kopii"));
                }
                None => {}
            }
        }
        kopie.sort_by_key(|kopia| {
            (
                kopia.dane.typ != ChannelType::GuildCategory,
                kopia.dane.position,
            )
        });

        let mut odtworzone = Vec::new();
        for kopia in &kopie {
            let stary = kopia.dane.id;
            let obecny = || {
                let stan = &serwer.dane().stan;
                Some(stan.obecne(stary)).filter(|id| stan.kanaly.contains_key(id))
            };
            if obecny().is_none() {
                let cialo = cialo_kanalu(&kopia.dane, &serwer.dane().stan, serwer.id);
                let wersje = wersje_kanalu(&cialo);
                let wynik =
                    pierwsza_przyjeta(&wersje, |cialo| api.nowy_kanal(serwer.id, cialo, powod))
                        .await;
                let Some(kanal) = self.odtworz("kanal", &kod(&kopia.dane.name), wynik) else {
                    continue;
                };
                let nowy = serwer.dane().stan.zapisz_kanal(&kanal, teraz());
                if let Some(nowy) = nowy {
                    self.zamien(stary, nowy);
                }
                self.wynik.odtworzone_kanaly += 1;
            }
            let Some(nowy) = obecny() else { continue };
            odtworzone.push(Odtworzony {
                id: nowy,
                dawne_id: stary,
                pozycja: kopia.dane.position,
            });

            let osierocone: Vec<_> = {
                let stan = &serwer.dane().stan;
                let dzieci = kopia.dzieci.iter().filter_map(|id| stan.kanaly.get(id));
                dzieci
                    .filter(|kanal| kanal.parent_id.is_none())
                    .map(|kanal| (kanal.id, kanal.name.clone(), kanal.position))
                    .collect()
            };
            for (id, nazwa, pozycja) in osierocone {
                let cialo = json!({ "parent_id": nowy, "position": pozycja });
                let wynik = api.zmien_kanal(id, &cialo, powod).await;
                if let Some(kanal) = self.cofnij("kategoria", &kod(&nazwa), wynik) {
                    serwer.dane().stan.zapisz_kanal(&kanal, teraz());
                }
            }
        }

        let kolejnosc = kolejnosc_kanalow(&serwer.dane().stan, &odtworzone);
        if !kolejnosc.is_empty() {
            let cialo = jako_pozycje(&kolejnosc);
            let wynik = api.uloz_kanaly(serwer.id, &cialo, powod).await;
            self.odtworz("kolejnosc_kanalow", "", wynik);
        }
    }

    async fn oddaj_dostep(&mut self, dostepy: Vec<DostepDoKanalu>) {
        let Kontekst {
            api, serwer, powod, ..
        } = self.kontekst;
        let brakujace: Vec<_> = {
            let stan = &serwer.dane().stan;
            let kanaly = dostepy
                .into_iter()
                .filter_map(|DostepDoKanalu { kanal, wpis }| {
                    let kanal = stan.kanaly.get(&stan.obecne(kanal))?;
                    let ma_juz = kanal
                        .permission_overwrites
                        .iter()
                        .any(|inny| inny.id == wpis.id);
                    (!ma_juz).then(|| (kanal.id, kanal.name.clone(), wpis))
                });
            kanaly.collect()
        };
        let prace = brakujace.iter().map(|(kanal, _, wpis)| async move {
            let cialo = json!({ "type": wpis.typ, "allow": wpis.allow, "deny": wpis.deny });
            api.ustaw_dostep(*kanal, wpis.id, &cialo, powod).await
        });
        let wyniki = rownolegle(prace.collect()).await;
        for ((_, nazwa, _), wynik) in brakujace.iter().zip(wyniki) {
            self.cofnij("kanal", &kod(nazwa), wynik);
        }
    }

    async fn zdejmij_kary(&mut self) {
        let Kontekst {
            api, serwer, powod, ..
        } = self.kontekst;
        let zbanowani = cele(self.wpisy, Klucz::Bany);
        let prace = zbanowani
            .iter()
            .map(|id| api.odbanuj(serwer.id, *id, powod));
        let wyniki = rownolegle(prace.collect()).await;
        for (id, wynik) in zbanowani.iter().zip(wyniki) {
            if self.cofnij("ban", &format!("<@{id}>"), wynik).is_some() {
                self.wynik.zdjete_bany += 1;
            }
        }

        let uciszeni = cele(self.wpisy, Klucz::Przerwy);
        let przerwy = || self.wpisy.iter().filter(|w| w.klucz == Klucz::Przerwy);
        let prace = uciszeni
            .iter()
            .filter_map(|id| przerwy().find(|w| w.wpis.cel == Some(*id)))
            .map(|w| async {
                let poprzednia = w.wpis.przed("communication_disabled_until");
                let poprzednia = poprzednia
                    .filter(|data| czas_z_daty(data).is_some_and(|do_kiedy| do_kiedy > w.kiedy));
                let cialo = json!({ "communication_disabled_until": poprzednia });
                let id = w.wpis.cel?;
                Some(api.zmien_osobe(serwer.id, id, &cialo, powod).await)
            });
        let wyniki = rownolegle(prace.collect()).await;
        for (id, wynik) in uciszeni.iter().zip(wyniki.into_iter().flatten()) {
            if self.cofnij("przerwa", &self.osoba(*id), wynik).is_some() {
                self.wynik.zdjete_przerwy += 1;
            }
        }
    }

    async fn oddaj_role(&mut self, do_oddania: BTreeMap<Id, Vec<Id>>) {
        let Kontekst {
            api, serwer, powod, ..
        } = self.kontekst;
        let prace = do_oddania.iter().map(|(id, nowe)| async move {
            let role: BTreeSet<_> = {
                let dane = serwer.dane();
                dane.stan
                    .role_osoby(*id)
                    .iter()
                    .chain(nowe)
                    .copied()
                    .collect()
            };
            api.zmien_osobe(serwer.id, *id, &json!({ "roles": role }), powod)
                .await
        });
        let wyniki = rownolegle(prace.collect()).await;
        for (id, wynik) in do_oddania.keys().zip(wyniki) {
            if self.cofnij("osoba", &self.osoba(*id), wynik).is_some() {
                self.wynik.role_osobom += 1;
            }
        }
    }
}
