use std::{collections::HashMap, fmt::Display};

use serde_json::Value;

use crate::{
    api::Api,
    kara::{Skutek, Wymierzona},
    naprawa::Wynik,
    narzedzia::{Id, czytaj_id, kod},
    serwer::Serwer,
    teksty::Teksty,
    ustawienia::{Kara, Klucz},
    wyglad::{kreska, tekst, wiadomosc},
};

const NAJWIECEJ_BLEDOW: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Miejsce {
    Logi,
    Prywatnie,
}

#[derive(Clone, Copy, Debug)]
pub struct Wyslana {
    kanal: Id,
    id: Id,
}

#[derive(Clone, Debug)]
pub struct Raport {
    pub sprawca: Id,
    pub nazwa: Option<String>,
    pub klucz: Klucz,
    pub ile: usize,
    pub minuty: u32,
    pub kiedy: i64,
    pub kara: Wymierzona,
    pub wynik: Wynik,
    pub gotowy: bool,
    pub wyslane: HashMap<Miejsce, Wyslana>,
}

fn opis_kary(Wymierzona { kara, skutek }: &Wymierzona, t: &Teksty) -> String {
    let nazwa = t.t(&format!("kara.{kara}"));
    let powod = match skutek {
        Skutek::Udana => return t.z("raport.kara", &[("kara", &nazwa)]),
        Skutek::Nieobecny => return t.z("raport.kara_nieobecny", &[("kara", &nazwa)]),
        Skutek::ZaNisko => t.t("raport.za_nisko"),
        Skutek::Blad(tresc) => tresc.clone(),
    };
    t.z("raport.kara_nie", &[("powod", &powod)])
}

fn skutki(raport: &Raport, t: &Teksty) -> Vec<String> {
    let Raport {
        kara,
        wynik,
        gotowy,
        ..
    } = raport;
    if kara.kara == Kara::Log {
        return vec![t.t("raport.tylko_log")];
    }
    if !gotowy {
        return vec![t.t("raport.naprawiam")];
    }
    let licznik = |klucz: &str, grupa: &[(&str, usize)]| {
        let lista: Vec<_> = grupa
            .iter()
            .filter(|(_, ile)| *ile > 0)
            .map(|(nazwa, ile)| t.z(&format!("raport.{nazwa}"), &[("ile", ile)]))
            .collect();
        (!lista.is_empty())
            .then(|| t.z(&format!("raport.{klucz}"), &[("lista", &lista.join(", "))]))
    };
    let usuniete = [
        ("kanaly", wynik.usuniete_kanaly),
        ("role", wynik.usuniete_role),
        ("webhooki", wynik.usuniete_webhooki),
        ("boty", wynik.usuniete_boty),
    ];
    let odtworzone = [
        ("kanaly", wynik.odtworzone_kanaly),
        ("role", wynik.odtworzone_role),
        ("role_osobom", wynik.role_osobom),
    ];
    let zdjete = [
        ("bany", wynik.zdjete_bany),
        ("przerwy", wynik.zdjete_przerwy),
        ("uprawnienia", wynik.zdjete_uprawnienia),
    ];
    let wyrzuceni =
        (wynik.wyrzuceni > 0).then(|| t.z("raport.wyrzuceni", &[("ile", &wynik.wyrzuceni)]));
    let vanity = wynik
        .vanity
        .as_ref()
        .map(|kod| t.z("raport.vanity", &[("kod", kod)]));
    let linie: Vec<_> = [
        licznik("usuniete", &usuniete),
        licznik("odtworzone", &odtworzone),
        licznik("zdjete", &zdjete),
        wyrzuceni,
        vanity,
    ]
    .into_iter()
    .flatten()
    .collect();
    if linie.is_empty() {
        vec![t.t("raport.nic")]
    } else {
        linie
    }
}

pub fn tresc_raportu(raport: &Raport, t: &Teksty, podpis: &str) -> Value {
    let Raport {
        sprawca,
        nazwa,
        klucz,
        ile,
        minuty,
        kara,
        wynik,
        gotowy,
        ..
    } = raport;
    let tytul = match kara.kara {
        Kara::Log => "podejrzane",
        _ if kara.udana() => "zatrzymany",
        _ => "trwa",
    };
    let nazwa = nazwa.as_deref().map(kod).unwrap_or_default();
    let akcja = t.t(&format!("akcja.{klucz}"));
    let naglowek = [
        format!("## {}", t.t(&format!("raport.{tytul}"))),
        t.z("raport.sprawca", &[("nazwa", &nazwa), ("id", sprawca)]),
        t.z(
            "raport.za_co",
            &[("akcja", &akcja), ("ile", ile), ("minuty", minuty)],
        ),
        opis_kary(kara, t),
    ];
    let mut elementy = vec![
        tekst(&naglowek.join("\n")),
        kreska(),
        tekst(&skutki(raport, t).join("\n")),
    ];

    if *gotowy && !wynik.bledy.is_empty() {
        let mut linie = vec![format!("### {}", t.t("raport.bledy"))];
        linie.extend(
            wynik
                .bledy
                .iter()
                .take(NAJWIECEJ_BLEDOW)
                .map(|blad| format!("- {blad}")),
        );
        if let Some(ile) = wynik
            .bledy
            .len()
            .checked_sub(NAJWIECEJ_BLEDOW)
            .filter(|ile| *ile > 0)
        {
            linie.push(format!(
                "- {}",
                t.z("raport.wiecej", &[("ile", &ile as &dyn Display)])
            ));
        }
        elementy.extend([kreska(), tekst(&linie.join("\n"))]);
    }
    wiadomosc(elementy, podpis)
}

async fn dostarcz(
    api: &Api,
    t: &Teksty,
    dawna: Option<Wyslana>,
    kanal: Id,
    tresc: &Value,
) -> Option<Wyslana> {
    if let Some(dawna) = dawna.filter(|dawna| dawna.kanal == kanal) {
        match api.popraw(kanal, dawna.id, tresc).await {
            Ok(()) => return Some(dawna),
            Err(blad) => t.zglos(&blad),
        }
    }
    match api.napisz(kanal, tresc).await {
        Ok(nowa) => czytaj_id(&nowa["id"]).map(|id| Wyslana { kanal, id }),
        Err(blad) => {
            t.zglos(&blad);
            dawna
        }
    }
}

pub async fn wyslij(api: &Api, t: &Teksty, podpis: &str, serwer: &Serwer, raport: &mut Raport) {
    let tresc = tresc_raportu(raport, t, podpis);
    let (logi, wlasciciel) = {
        let dane = serwer.dane();
        let logi = dane
            .ustawienia
            .kanal_logow
            .filter(|id| dane.stan.kanaly.contains_key(id));
        (logi, dane.stan.wlasciciel)
    };
    let na_logi = async {
        dostarcz(
            api,
            t,
            raport.wyslane.get(&Miejsce::Logi).copied(),
            logi?,
            &tresc,
        )
        .await
    };
    let prywatnie = async {
        let dawna = raport.wyslane.get(&Miejsce::Prywatnie).copied();
        let kanal = match dawna {
            Some(dawna) => dawna.kanal,
            None => match api.prywatny(wlasciciel?).await {
                Ok(kanal) => czytaj_id(&kanal["id"])?,
                Err(blad) => {
                    t.zglos(&blad);
                    return None;
                }
            },
        };
        dostarcz(api, t, dawna, kanal, &tresc).await
    };
    let (na_logi, prywatnie) = tokio::join!(na_logi, prywatnie);
    let wyslane = [(Miejsce::Logi, na_logi), (Miejsce::Prywatnie, prywatnie)];
    raport.wyslane.extend(
        wyslane
            .into_iter()
            .filter_map(|(miejsce, wyslana)| Some((miejsce, wyslana?))),
    );
}
