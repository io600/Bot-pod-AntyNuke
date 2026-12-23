use std::{
    collections::HashMap,
    fmt::{Display, Write},
};

use crate::konfig::Jezyk;

const PL: &str = include_str!("../../wspolne/pl.json");
const EN: &str = include_str!("../../wspolne/en.json");

pub struct Teksty(HashMap<String, String>);

impl Teksty {
    pub fn nowe(jezyk: Jezyk) -> Self {
        let zrodlo = match jezyk {
            Jezyk::Pl => PL,
            Jezyk::En => EN,
        };
        Self(serde_json::from_str(zrodlo).expect("wspolne/*.json"))
    }

    pub fn t(&self, klucz: &str) -> String {
        self.0[klucz].clone()
    }

    pub fn z(&self, klucz: &str, dane: &[(&str, &dyn Display)]) -> String {
        let mut wynik = String::new();
        let mut reszta = self.0[klucz].as_str();
        while let Some((przed, (nazwa, po))) = reszta
            .split_once('{')
            .and_then(|(przed, po)| Some((przed, po.split_once('}')?)))
        {
            wynik.push_str(przed);
            if let Some((_, wartosc)) = dane.iter().find(|(klucz, _)| *klucz == nazwa) {
                let _ = write!(wynik, "{wartosc}");
            }
            reszta = po;
        }
        wynik.push_str(reszta);
        wynik
    }

    pub fn zglos(&self, blad: &dyn Display) {
        eprintln!("{}", self.z("konsola.blad", &[("tresc", blad)]));
    }
}
