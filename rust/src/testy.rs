use std::{collections::HashSet, path::Path};

use hyper::Method;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};

use crate::{
    api::trasa,
    kara::{moze_ukarac, wybierz_kare},
    konfig::{Jezyk, czytaj_env},
    migawki::{Kanal, Rola, Stan},
    naprawa::{
        Odtworzony, kolejnosc_kanalow, kolejnosc_rol, pozycje_rol, role_na_miejscu, wersje_kanalu,
        wersje_roli,
    },
    narzedzia::{Id, MINUTA, czas_z_id},
    serwer::Dane,
    teksty::Teksty,
    ustawienia::{Akcja, Kara, Ustawienia},
    wykrywanie::{Wpis, rozpoznaj, zdecyduj},
};

const PRZYPADKI: &str = include_str!("../../wspolne/przypadki.json");
const START: i64 = 1_767_225_600_000;
const EPOKA: i64 = 1_420_070_400_000;

fn z<T: DeserializeOwned>(dane: &Value) -> T {
    T::deserialize(dane).unwrap_or_else(|blad| panic!("{blad}: {dane}"))
}

fn id(tekst: &str) -> Id {
    tekst.parse().unwrap()
}

fn z_minuty(minuta: i64, numer: usize) -> String {
    let numer = i64::try_from(numer).unwrap();
    (((START + minuta * MINUTA - EPOKA) << 22) + numer).to_string()
}

fn grupa(klucz: &str, sprawdz: impl Fn(&Value)) {
    let wszystkie: Value = serde_json::from_str(PRZYPADKI).unwrap();
    let przypadki = wszystkie[klucz].as_array().unwrap();
    assert!(!przypadki.is_empty());
    for przypadek in przypadki {
        println!("{klucz}: {przypadek}");
        sprawdz(przypadek);
    }
}

fn zbierz(lista: &Value, opisz: impl Fn(&[Value]) -> Value) -> Value {
    let lista = lista.as_array().into_iter().flatten();
    let elementy = lista.map(|element| {
        let pola = element.as_array().unwrap();
        (pola[0].as_str().unwrap().to_owned(), opisz(pola))
    });
    elementy.collect::<Map<_, _>>().into()
}

fn zbierz_role(lista: &Value) -> Value {
    zbierz(lista, |pola| {
        json!({
            "id": pola[0],
            "name": format!("rola {}", pola[0]),
            "position": pola[1],
            "permissions": pola.get(2).unwrap_or(&json!("0")),
            "managed": pola.get(3).unwrap_or(&json!(false)),
        })
    })
}

fn zbierz_kanaly(lista: &Value) -> Value {
    zbierz(lista, |pola| {
        json!({
            "id": pola[0],
            "name": format!("kanal {}", pola[0]),
            "type": pola[1],
            "parent_id": pola[2],
            "position": pola[3],
        })
    })
}

fn zbierz_osoby(osoby: &Value) -> Value {
    let osoby = osoby.as_object().into_iter().flatten();
    let osoby = osoby.map(|(id, role)| {
        let osoba = json!({ "nazwa": format!("osoba {id}"), "role": role });
        (id.clone(), osoba)
    });
    osoby.collect::<Map<_, _>>().into()
}

#[test]
fn env() {
    grupa("env", |p| {
        let odczytane = czytaj_env(p["tekst"].as_str().unwrap());
        assert_eq!(json!(odczytane), p["wynik"]);
    });
}

#[test]
fn formularz() {
    grupa("formularz", |p| {
        let [limit, minuty, kara]: [String; 3] = z(&p["pola"]);
        let akcja = Akcja::z_formularza(&limit, &minuty, &kara);
        assert_eq!(json!(akcja), p["wynik"]);
    });
}

#[test]
fn ustawienia() {
    grupa("ustawienia", |p| {
        let scalone = Ustawienia::scal(&p["zapisane"]);
        let Some(zmiany) = p["zmiany"].as_object() else {
            assert!(scalone.is_err());
            return;
        };
        let mut oczekiwane = json!(Ustawienia::default());
        for (pole, wartosc) in zmiany {
            if pole == "akcje" {
                for (klucz, akcja) in wartosc.as_object().unwrap() {
                    oczekiwane["akcje"][klucz] = akcja.clone();
                }
            } else {
                oczekiwane[pole] = wartosc.clone();
            }
        }
        assert_eq!(json!(scalone.unwrap()), oczekiwane);
    });
}

#[test]
fn rozpoznawanie() {
    let role = z(&zbierz_role(&json!([["1", 1], ["2", 2, "8"], ["3", 3]])));
    grupa("rozpoznaj", |p| {
        let mut wpis = p["wpis"].clone();
        wpis["id"] = json!("1");
        let rozpoznane = rozpoznaj(&Wpis::z(wpis).unwrap(), &role, &[id("3")]);
        assert_eq!(json!(rozpoznane.map(|r| r.klucz)), p["wynik"]);
        let od_razu = rozpoznane.is_some_and(|r| r.od_razu);
        assert_eq!(od_razu, p["od_razu"] == true);
    });
}

#[test]
fn decyzje() {
    let osoby = json!({ "4": ["102"], "5": ["101"], "10": ["101"], "11": ["101"] });
    let mut stan = json!({
        "wlasciciel": "1",
        "role": zbierz_role(&json!([["101", 1, "8"], ["102", 2]])),
        "osoby": zbierz_osoby(&osoby),
    });
    stan["osoby"]["5"]["bot"] = json!(true);

    grupa("decyzje", |p| {
        let mut serwer = Dane::otworz(id("100"), Path::new("nie-ma-takiego-folderu")).unwrap();
        serwer.stan = z(&stan);
        serwer.stan.od = START + p["od"].as_i64().unwrap_or_default() * MINUTA;
        let mut ustawienia = json!({ "whitelist": { "osoby": ["3"], "role": ["102"] } });
        for (pole, wartosc) in p["ustawienia"].as_object().into_iter().flatten() {
            ustawienia[pole] = wartosc.clone();
        }
        serwer.ustawienia = Ustawienia::scal(&ustawienia).unwrap();
        serwer.trwa = z::<Option<HashSet<Id>>>(&p["trwa"]).unwrap_or_default();
        for (osoba, minuta) in p["ukarani"].as_object().into_iter().flatten() {
            let kiedy = START + minuta.as_i64().unwrap() * MINUTA;
            serwer.ukarani.insert(id(osoba), kiedy);
        }

        let wpisy = p["wpisy"].as_array().unwrap().iter().enumerate();
        let decyzje: Vec<_> = wpisy
            .map(|(numer, wpis)| {
                let wpis = json!({
                    "id": z_minuty(wpis[0].as_i64().unwrap(), numer),
                    "action_type": wpis[1],
                    "user_id": wpis[2],
                    "target_id": wpis[3],
                    "changes": wpis[4],
                });
                let decyzja = zdecyduj(&mut serwer, Wpis::z(wpis.clone()).unwrap(), id("2"))?;
                assert_eq!(json!(decyzja.sprawca), wpis["user_id"]);
                assert_eq!(decyzja.kiedy, czas_z_id(z(&wpis["id"])));
                Some((decyzja.klucz, decyzja.ile))
            })
            .collect();
        assert_eq!(json!(decyzje), p["wynik"]);
    });
}

#[test]
fn kary() {
    grupa("kary", |p| {
        let mut osoby = zbierz_osoby(&json!({ "1": p["ja"], "2": p["sprawca"] }));
        osoby["2"]["bot"] = json!(p["bot"] == true);
        let stan: Stan = z(&json!({ "role": zbierz_role(&p["role"]), "osoby": osoby }));
        let wybrana: Kara = z(&p["wybrana"]);
        let wynik = wybierz_kare(&stan, id("1"), id("2"), wybrana);
        assert_eq!(json!(wynik), p["wynik"]);
        let za_nisko = p["za_nisko"] == true;
        assert_eq!(moze_ukarac(&stan, id("1"), id("2")), !za_nisko);
    });
}

#[test]
fn kolejnosc_rol_po_ataku() {
    grupa("kolejnosc_rol", |p| {
        let stan: Stan = z(&json!({
            "role": zbierz_role(&p["role"]),
            "kolejnosc": p["kolejnosc"],
            "zamienniki": p["zamienniki"],
        }));
        let bot = id("9");
        let kolejnosc = kolejnosc_rol(&stan, &[bot]);
        let odtworzone: Vec<Id> = z(&p["odtworzone"]);
        let pozycje = pozycje_rol(&stan, &kolejnosc, stan.role[&bot].position, &odtworzone);
        assert_eq!(json!(kolejnosc), p["wynik"]["kolejnosc"]);
        assert_eq!(
            json!(role_na_miejscu(&stan, &kolejnosc)),
            p["wynik"]["na_miejscu"]
        );
        assert_eq!(json!(pozycje), p["wynik"]["pozycje"]);
    });
}

#[test]
fn kolejnosc_kanalow_po_ataku() {
    grupa("kolejnosc_kanalow", |p| {
        let stan: Stan = z(&json!({ "kanaly": zbierz_kanaly(&p["kanaly"]) }));
        let odtworzone: Vec<(Id, Id, i64)> = z(&p["odtworzone"]);
        let odtworzone: Vec<_> = odtworzone
            .into_iter()
            .map(|(id, dawne_id, pozycja)| Odtworzony {
                id,
                dawne_id,
                pozycja,
            })
            .collect();
        assert_eq!(json!(kolejnosc_kanalow(&stan, &odtworzone)), p["wynik"]);
    });
}

#[test]
fn prostsze_wersje_kanalu() {
    grupa("wersje_kanalu", |p| {
        let kanal: Kanal = z(&p["kanal"]);
        assert_eq!(json!(wersje_kanalu(&kanal)), p["wynik"]);
    });
}

#[test]
fn prostsze_wersje_roli() {
    grupa("wersje_roli", |p| {
        let rola: Rola = z(&p["rola"]);
        let wersje = wersje_roli(&rola, &rola.permissions);
        assert_eq!(json!(wersje), p["wynik"]);
    });
}

#[test]
fn stan() {
    grupa("stan", |p| {
        let mut stan: Stan = z(&json!({
            "role": zbierz_role(&p["role"]),
            "kanaly": zbierz_kanaly(&p["kanaly"]),
            "osoby": zbierz_osoby(&p["osoby"]),
        }));
        for krok in p["kroki"].as_array().unwrap() {
            let dane = &krok[1];
            match krok[0].as_str().unwrap() {
                "zapisz_kanal" => drop(stan.zapisz_kanal(dane, START)),
                "usun_kanal" => stan.usun_kanal(z(dane), START),
                "zapisz_role" => drop(stan.zapisz_role(dane)),
                "usun_role" => stan.usun_role(z(dane), START),
                "zapisz_osobe" => stan.zapisz_osobe(dane, START),
                inny => panic!("{inny}"),
            }
        }
        let role = &stan.usuniete.role;
        let kanaly = &stan.usuniete.kanaly;
        let osoby_roli: Map<_, _> = role
            .iter()
            .map(|(id, kopia)| (id.to_string(), json!(kopia.osoby)))
            .collect();
        let dzieci: Map<_, _> = kanaly
            .iter()
            .map(|(id, kopia)| (id.to_string(), json!(kopia.dzieci)))
            .collect();
        let kategorie: Map<_, _> = kanaly
            .iter()
            .map(|(id, kopia)| (id.to_string(), json!(kopia.dane.parent_id)))
            .collect();
        let wynik = json!({
            "kolejnosc": stan.kolejnosc,
            "osoby_roli": osoby_roli,
            "dzieci": dzieci,
            "kategorie": kategorie,
        });
        for (pole, wartosc) in p.as_object().unwrap() {
            if let Some(jest) = wynik.get(pole) {
                assert_eq!(jest, wartosc, "{pole}");
            }
        }
    });
}

#[test]
fn czas() {
    grupa("czas", |p| assert_eq!(czas_z_id(z(&p["id"])), p["ms"]));
}

#[test]
fn trasy() {
    let przypadki = [
        ("guilds/11/roles", "guilds/11/roles"),
        ("guilds/11/roles/22", "guilds/11/roles/#"),
        (
            "guilds/11/members/22/roles/33",
            "guilds/11/members/#/roles/#",
        ),
        ("guilds/11/members?limit=1000&after=22", "guilds/11/members"),
        ("channels/11", "channels/11"),
        ("users/@me/channels", "users/@me/channels"),
    ];
    for (sciezka, wynik) in przypadki {
        assert_eq!(trasa(&Method::GET, sciezka), format!("GET {wynik}"));
    }
}

#[test]
fn teksty() {
    for jezyk in [Jezyk::Pl, Jezyk::En] {
        let t = Teksty::nowe(jezyk);
        for (klucz, akcja) in Ustawienia::default().akcje {
            assert!(!t.t(&format!("akcja.{klucz}")).is_empty());
            assert!(!t.t(&format!("kara.{}", akcja.kara)).is_empty());
        }
    }
    let t = Teksty::nowe(Jezyk::Pl);
    let dane: [(&str, &dyn std::fmt::Display); 2] = [("limit", &3), ("minuty", &"{limit}")];
    assert_eq!(t.z("prog.razy", &dane), "3 razy w {limit} min");
}
