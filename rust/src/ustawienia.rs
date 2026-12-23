use std::{collections::BTreeMap, fmt, io, path::Path};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    narzedzia::Id,
    pliki::{czytaj_json, zapisz_json},
};

const DOMYSLNE: &str = include_str!("../../wspolne/domyslne.json");
const NAJWIEKSZY_LIMIT: u32 = 50;
const NAJWIECEJ_MINUT: u32 = 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kara {
    Kick,
    Ban,
    Role,
    Log,
    Brak,
}

impl Kara {
    pub const WSZYSTKIE: [Self; 5] = [Self::Kick, Self::Ban, Self::Role, Self::Log, Self::Brak];

    fn z_nazwy(nazwa: &str) -> Option<Self> {
        Self::WSZYSTKIE
            .into_iter()
            .find(|kara| kara.to_string() == nazwa)
    }
}

impl fmt::Display for Kara {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        self.serialize(f)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Klucz {
    KasowanieKanalow,
    TworzenieKanalow,
    KasowanieRol,
    TworzenieRol,
    Bany,
    Kicki,
    Prune,
    Przerwy,
    DodanieBota,
    Webhooki,
    Uprawnienia,
    Vanity,
}

impl fmt::Display for Klucz {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        self.serialize(f)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Akcja {
    pub limit: u32,
    pub minuty: u32,
    pub kara: Kara,
}

impl Akcja {
    pub fn z_formularza(limit: &str, minuty: &str, kara: &str) -> Option<Self> {
        let liczba = |tekst: &str, max| {
            let cyfry = tekst.trim();
            let same_cyfry = cyfry.len() <= 2 && cyfry.bytes().all(|znak| znak.is_ascii_digit());
            cyfry
                .parse()
                .ok()
                .filter(|liczba| same_cyfry && (1..=max).contains(liczba))
        };
        Some(Self {
            limit: liczba(limit, NAJWIEKSZY_LIMIT)?,
            minuty: liczba(minuty, NAJWIECEJ_MINUT)?,
            kara: Kara::z_nazwy(kara)?,
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Whitelist {
    pub osoby: Vec<Id>,
    pub role: Vec<Id>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ustawienia {
    pub wlaczone: bool,
    pub kanal_logow: Option<Id>,
    pub whitelist: Whitelist,
    pub akcje: BTreeMap<Klucz, Akcja>,
}

impl Default for Ustawienia {
    fn default() -> Self {
        serde_json::from_str(DOMYSLNE).expect("wspolne/domyslne.json")
    }
}

impl Ustawienia {
    pub fn scal(zapisane: &Value) -> serde_json::Result<Self> {
        let mut scalone = serde_json::to_value(Self::default())?;
        for pole in ["wlaczone", "kanal_logow", "whitelist"] {
            if !zapisane[pole].is_null() {
                scalone[pole] = zapisane[pole].clone();
            }
        }
        for (klucz, akcja) in scalone["akcje"].as_object_mut().into_iter().flatten() {
            for (pole, wartosc) in zapisane["akcje"][klucz].as_object().into_iter().flatten() {
                akcja[pole] = wartosc.clone();
            }
        }
        let ustawienia = serde_json::from_value::<Self>(scalone)?;
        let poprawna = |akcja: &Akcja| {
            (1..=NAJWIEKSZY_LIMIT).contains(&akcja.limit)
                && (1..=NAJWIECEJ_MINUT).contains(&akcja.minuty)
        };
        match ustawienia.akcje.iter().find(|(_, akcja)| !poprawna(akcja)) {
            Some((klucz, _)) => Err(serde::de::Error::custom(klucz)),
            None => Ok(ustawienia),
        }
    }

    pub fn wczytaj(plik: &Path) -> io::Result<Self> {
        let zapisane = czytaj_json::<Value>(plik)?;
        Ok(Self::scal(&zapisane.unwrap_or_default())?)
    }

    pub fn zapisz(&self, plik: &Path) -> io::Result<()> {
        zapisz_json(plik, serde_json::to_vec_pretty(self))
    }

    pub fn zamien(&mut self, stare: Id, nowe: Id) -> bool {
        let miejsca = self.whitelist.role.iter_mut().chain(&mut self.kanal_logow);
        let zmienione = miejsca
            .filter(|id| **id == stare)
            .map(|id| *id = nowe)
            .count();
        zmienione > 0
    }
}
