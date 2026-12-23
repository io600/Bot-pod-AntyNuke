use std::{
    collections::{HashMap, HashSet},
    io,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use crate::{
    migawki::Stan,
    narzedzia::{Id, czas_z_id, zablokuj},
    pliki::{czytaj_json, zapisz_json},
    raport::Raport,
    ustawienia::{Klucz, Ustawienia},
    wykrywanie::{PAMIEC_WPISOW, PO_KARZE, Wpis},
};

#[derive(Clone, Debug)]
pub struct Zapis {
    pub klucz: Klucz,
    pub kiedy: i64,
    pub wpis: Wpis,
    pub zalatwione: bool,
}

pub struct Dane {
    plik_stanu: PathBuf,
    plik_ustawien: PathBuf,
    pub ustawienia: Ustawienia,
    pub stan: Stan,
    pub widziane: HashSet<Id>,
    pub historia: HashMap<Id, Vec<Zapis>>,
    pub trwa: HashSet<Id>,
    pub ukarani: HashMap<Id, i64>,
    pub raporty: HashMap<Id, Raport>,
    pub zakonczone_przed_startem: HashMap<Id, Id>,
    pub zapis_zaplanowany: bool,
}

impl Dane {
    pub fn otworz(id: Id, folder: &Path) -> io::Result<Self> {
        let plik_stanu = folder.join("migawki").join(format!("{id}.json"));
        let plik_ustawien = folder.join("ustawienia").join(format!("{id}.json"));
        let stan: Stan = czytaj_json(&plik_stanu).ok().flatten().unwrap_or_default();
        Ok(Self {
            ustawienia: Ustawienia::wczytaj(&plik_ustawien)?,
            zakonczone_przed_startem: stan.zakonczone.clone(),
            plik_stanu,
            plik_ustawien,
            stan,
            widziane: HashSet::new(),
            historia: HashMap::new(),
            trwa: HashSet::new(),
            ukarani: HashMap::new(),
            raporty: HashMap::new(),
            zapis_zaplanowany: false,
        })
    }

    pub fn zapisz(&mut self) -> io::Result<()> {
        self.zapis_zaplanowany = false;
        zapisz_json(&self.plik_stanu, serde_json::to_vec(&self.stan))
    }

    pub fn zapisz_ustawienia(&self) -> io::Result<()> {
        self.ustawienia.zapisz(&self.plik_ustawien)
    }

    pub fn zamien(&mut self, stare: Id, nowe: Id) -> io::Result<()> {
        self.stan.zamienniki.insert(stare, nowe);
        let ustawienia = if self.ustawienia.zamien(stare, nowe) {
            self.zapisz_ustawienia()
        } else {
            Ok(())
        };
        self.zapisz().and(ustawienia)
    }

    pub fn wyjmij(&mut self, sprawca: Id, klucz: Option<Klucz>) -> Vec<Zapis> {
        let wpisy = self.historia.remove(&sprawca).unwrap_or_default();
        let (wyjete, zostaja): (Vec<_>, Vec<_>) = wpisy
            .into_iter()
            .partition(|w| klucz.is_none_or(|klucz| w.klucz == klucz));
        if !zostaja.is_empty() {
            self.historia.insert(sprawca, zostaja);
        }
        wyjete
    }

    pub fn zakoncz(&mut self, sprawca: Id, wpisy: &[Zapis]) {
        if let Some(ostatni) = wpisy.iter().map(|w| w.wpis.id).max() {
            self.stan.zakonczone.insert(sprawca, ostatni);
        }
    }

    pub fn posprzataj(&mut self, teraz: i64) {
        let swiezy = |id: Id| teraz - czas_z_id(id) <= PAMIEC_WPISOW;
        self.widziane.retain(|id| swiezy(*id));
        self.stan.zakonczone.retain(|_, id| swiezy(*id));
        for wpisy in self.historia.values_mut() {
            wpisy.retain(|w| teraz - w.kiedy < PAMIEC_WPISOW);
        }
        self.historia.retain(|_, wpisy| !wpisy.is_empty());
        self.ukarani.retain(|_, kiedy| teraz - *kiedy <= PO_KARZE);
        self.raporty
            .retain(|_, raport| teraz - raport.kiedy <= PO_KARZE);
        self.stan.posprzataj(teraz);
    }
}

pub struct Serwer {
    pub id: Id,
    dane: Mutex<Dane>,
    pub kolejka: tokio::sync::Mutex<()>,
}

impl Serwer {
    pub fn otworz(id: Id, folder: &Path) -> io::Result<Self> {
        let dane = Dane::otworz(id, folder)?;
        Ok(Self {
            id,
            dane: Mutex::new(dane),
            kolejka: tokio::sync::Mutex::default(),
        })
    }

    pub fn dane(&self) -> MutexGuard<'_, Dane> {
        zablokuj(&self.dane)
    }
}
