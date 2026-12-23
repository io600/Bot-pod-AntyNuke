use std::{
    collections::HashMap,
    env, fs,
    path::{Path, PathBuf},
    time::Duration,
};

const PODPIS: &str = "by [AquaCode](https://discord.gg/aquacode)";
const PRZERWA: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Jezyk {
    Pl,
    En,
}

pub struct Konfig {
    pub token: String,
    pub jezyk: Jezyk,
    pub podpis: String,
    pub dane: PathBuf,
    pub api: Option<String>,
    pub przerwa: Duration,
}

fn znajdz_env(folder: &Path) -> Option<PathBuf> {
    folder
        .ancestors()
        .map(|folder| folder.join(".env"))
        .find(|plik| plik.is_file())
}

fn wartosc(surowa: &str) -> String {
    let surowa = surowa.trim();
    let w_cudzyslowie = surowa
        .chars()
        .next()
        .filter(|znak| "\"'`".contains(*znak))
        .and_then(|znak| Some((znak, surowa[1..].split_once(znak)?.0)));
    match w_cudzyslowie {
        Some(('"', tresc)) => tresc.replace("\\n", "\n"),
        Some((_, tresc)) => tresc.to_owned(),
        None => {
            let bez_dopisku = surowa.split('#').next().unwrap_or_default();
            bez_dopisku.trim_end().to_owned()
        }
    }
}

pub fn czytaj_env(tekst: &str) -> HashMap<String, String> {
    let pary = tekst
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .filter(|linia| !linia.starts_with('#'))
        .filter_map(|linia| linia.split_once('='));
    pary.map(|(klucz, reszta)| {
        let klucz = klucz.strip_prefix("export ").unwrap_or(klucz).trim();
        (klucz.to_owned(), wartosc(reszta))
    })
    .filter(|(klucz, _)| !klucz.is_empty())
    .collect()
}

impl Konfig {
    pub fn wczytaj() -> Self {
        let start = env::current_dir().unwrap_or_default();
        let plik = znajdz_env(&start);
        let z_pliku = plik
            .as_ref()
            .and_then(|plik| fs::read_to_string(plik).ok())
            .map(|tekst| czytaj_env(&tekst))
            .unwrap_or_default();
        let podane = |klucz: &str| env::var(klucz).ok().or_else(|| z_pliku.get(klucz).cloned());
        let niepuste = |klucz: &str| podane(klucz).filter(|wartosc| !wartosc.is_empty());
        let folder = plik.as_deref().and_then(Path::parent).unwrap_or(&start);
        let jezyk = podane("JEZYK").unwrap_or_default().trim().to_lowercase();

        Self {
            token: podane("TOKEN").unwrap_or_default().trim().to_owned(),
            jezyk: if jezyk == "en" { Jezyk::En } else { Jezyk::Pl },
            podpis: podane("PODPIS").unwrap_or_else(|| PODPIS.to_owned()),
            dane: folder.join(niepuste("DANE").unwrap_or_else(|| "dane".to_owned())),
            api: niepuste("DISCORD_API"),
            przerwa: niepuste("PRZERWA_MS")
                .and_then(|ms| ms.parse().ok())
                .map_or(PRZERWA, Duration::from_millis),
        }
    }
}
