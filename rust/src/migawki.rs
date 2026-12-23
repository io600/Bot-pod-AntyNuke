use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet, HashMap},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use twilight_model::{
    channel::ChannelType,
    guild::{MfaLevel, Permissions},
};

use crate::narzedzia::{Id, MINUTA, czas_z_daty, czytaj_id};

const SWIEZY_SLAD: i64 = MINUTA / 2;
const PAMIEC_USUNIETYCH: i64 = 120 * MINUTA;

const DODATKI_KANALU: [&str; 13] = [
    "topic",
    "nsfw",
    "rate_limit_per_user",
    "bitrate",
    "user_limit",
    "rtc_region",
    "video_quality_mode",
    "default_auto_archive_duration",
    "default_thread_rate_limit_per_user",
    "default_reaction_emoji",
    "default_sort_order",
    "default_forum_layout",
    "available_tags",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Rola {
    pub id: Id,
    pub name: String,
    #[serde(default)]
    pub permissions: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colors: Option<Value>,
    #[serde(default)]
    pub hoist: bool,
    #[serde(default)]
    pub mentionable: bool,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub managed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unicode_emoji: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Dostep {
    pub id: Id,
    #[serde(rename = "type")]
    pub typ: u8,
    pub allow: String,
    pub deny: String,
}

impl Dostep {
    pub const ROLA: u8 = 0;
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Kanal {
    pub id: Id,
    #[serde(rename = "type")]
    pub typ: ChannelType,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<Id>,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub permission_overwrites: Vec<Dostep>,
    #[serde(flatten)]
    pub dodatki: Map<String, Value>,
}

impl Kanal {
    fn z(dane: &Value) -> Option<Self> {
        let mut kanal = Self::deserialize(dane).ok()?;
        kanal
            .dodatki
            .retain(|pole, wartosc| DODATKI_KANALU.contains(&pole.as_str()) && !wartosc.is_null());
        Some(kanal)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Osoba {
    pub nazwa: String,
    pub role: Vec<Id>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bot: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DostepDoKanalu {
    pub kanal: Id,
    pub wpis: Dostep,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct KopiaRoli {
    pub dane: Rola,
    pub osoby: BTreeSet<Id>,
    pub dostep: Vec<DostepDoKanalu>,
    pub kiedy: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct KopiaKanalu {
    pub dane: Kanal,
    pub dzieci: BTreeSet<Id>,
    pub kiedy: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Usuniete {
    pub role: BTreeMap<Id, KopiaRoli>,
    pub kanaly: BTreeMap<Id, KopiaKanalu>,
}

pub fn od_najnizszej(a: &Rola, b: &Rola) -> Ordering {
    a.position.cmp(&b.position).then(b.id.cmp(&a.id))
}

fn wstaw_usuniete(obecne: Vec<Id>, dawne: &[Id]) -> Vec<Id> {
    let mut wszystkie = obecne;
    let mut nizsza = None;
    for id in dawne {
        if !wszystkie.contains(id) {
            let miejsce =
                nizsza.and_then(|nizsza| wszystkie.iter().position(|inna| inna == nizsza));
            wszystkie.insert(miejsce.map_or(0, |miejsce| miejsce + 1), *id);
        }
        nizsza = Some(id);
    }
    wszystkie
}

#[derive(Clone, Debug)]
struct Slady<T>(Vec<(Id, T, i64)>);

impl<T> Default for Slady<T> {
    fn default() -> Self {
        Self(Vec::new())
    }
}

impl<T: Clone> Slady<T> {
    fn dodaj(&mut self, gdzie: Id, co: T, teraz: i64) {
        self.0.retain(|(_, _, kiedy)| teraz - kiedy < SWIEZY_SLAD);
        self.0.push((gdzie, co, teraz));
    }

    fn swieze(&self, gdzie: Id, teraz: i64) -> impl Iterator<Item = T> {
        self.0
            .iter()
            .filter(move |(miejsce, _, kiedy)| *miejsce == gdzie && teraz - kiedy < SWIEZY_SLAD)
            .map(|(_, co, _)| co.clone())
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Stan {
    pub dolaczyl: String,
    pub od: i64,
    pub nazwa: String,
    pub wlasciciel: Option<Id>,
    pub wymaga_2fa: bool,
    pub role: BTreeMap<Id, Rola>,
    pub kanaly: BTreeMap<Id, Kanal>,
    pub osoby: HashMap<Id, Osoba>,
    pub tworcy: HashMap<Id, Id>,
    pub usuniete: Usuniete,
    pub kolejnosc: Vec<Id>,
    pub zamienniki: HashMap<Id, Id>,
    pub zakonczone: HashMap<Id, Id>,
    #[serde(skip)]
    odebrane_role: Slady<Id>,
    #[serde(skip)]
    osierocone_kanaly: Slady<Id>,
    #[serde(skip)]
    zabrany_dostep: Slady<DostepDoKanalu>,
}

impl Stan {
    pub fn przyjmij(&mut self, serwer: &Value, teraz: i64) -> bool {
        let lista = |pole: &str| serwer[pole].as_array().into_iter().flatten();
        let role: BTreeMap<_, _> = lista("roles")
            .filter_map(|rola| Rola::deserialize(rola).ok())
            .map(|rola| (rola.id, rola))
            .collect();
        let kanaly: BTreeMap<_, _> = lista("channels")
            .filter_map(Kanal::z)
            .map(|kanal| (kanal.id, kanal))
            .collect();
        let dolaczyl = serwer["joined_at"].as_str().unwrap_or_default();
        let pierwszy_raz = self.dolaczyl != dolaczyl;

        if pierwszy_raz {
            *self = Self {
                dolaczyl: dolaczyl.to_owned(),
                od: czas_z_daty(dolaczyl).unwrap_or_default(),
                ..Self::default()
            };
        } else {
            let brakuje = |stare: Vec<Id>, sa: &dyn Fn(&Id) -> bool| {
                stare.into_iter().filter(|id| !sa(id)).collect::<Vec<_>>()
            };
            for id in brakuje(self.kanaly.keys().copied().collect(), &|id| {
                kanaly.contains_key(id)
            }) {
                self.usun_kanal(id, teraz);
            }
            for id in brakuje(self.role.keys().copied().collect(), &|id| {
                role.contains_key(id)
            }) {
                self.usun_role(id, teraz);
            }
        }

        self.role = role;
        self.kanaly = kanaly;
        self.zmien(serwer);
        for osoba in lista("members") {
            self.zapisz_osobe(osoba, teraz);
        }
        pierwszy_raz
    }

    pub fn zmien(&mut self, serwer: &Value) {
        let nazwa = serwer["name"].as_str().unwrap_or_default();
        nazwa.clone_into(&mut self.nazwa);
        self.wlasciciel = czytaj_id(&serwer["owner_id"]);
        self.wymaga_2fa = serwer["mfa_level"] == json!(MfaLevel::Elevated);
    }

    pub fn zapisz_kanal(&mut self, kanal: &Value, teraz: i64) -> Option<Id> {
        let kanal = Kanal::z(kanal)?;
        let id = kanal.id;
        if let Some(poprzedni) = self.kanaly.get(&id) {
            if let (Some(kategoria), None) = (poprzedni.parent_id, kanal.parent_id) {
                self.osierocone_kanaly.dodaj(kategoria, id, teraz);
            }
            for wpis in &poprzedni.permission_overwrites {
                if !kanal
                    .permission_overwrites
                    .iter()
                    .any(|inny| inny.id == wpis.id)
                {
                    let slad = DostepDoKanalu {
                        kanal: id,
                        wpis: wpis.clone(),
                    };
                    self.zabrany_dostep.dodaj(wpis.id, slad, teraz);
                }
            }
        }
        self.kanaly.insert(id, kanal);
        Some(id)
    }

    pub fn usun_kanal(&mut self, id: Id, teraz: i64) {
        let Some(mut dane) = self.kanaly.remove(&id) else {
            return;
        };
        let skasowana_kategoria = || {
            let kategorie = self
                .usuniete
                .kanaly
                .values()
                .filter(|kopia| kopia.dzieci.contains(&id));
            kategorie
                .max_by_key(|kopia| kopia.kiedy)
                .map(|kopia| kopia.dane.id)
        };
        dane.parent_id = dane.parent_id.or_else(skasowana_kategoria);
        let dostepy_rol = self.usuniete.role.values().flat_map(|kopia| &kopia.dostep);
        for DostepDoKanalu { wpis, .. } in dostepy_rol.filter(|dostep| dostep.kanal == id) {
            if !dane
                .permission_overwrites
                .iter()
                .any(|inny| inny.id == wpis.id)
            {
                dane.permission_overwrites.push(wpis.clone());
            }
        }
        let w_kategorii = self
            .kanaly
            .values()
            .filter(|kanal| kanal.parent_id == Some(id));
        let dzieci = w_kategorii
            .map(|kanal| kanal.id)
            .chain(self.osierocone_kanaly.swieze(id, teraz))
            .collect();
        self.usuniete.kanaly.insert(
            id,
            KopiaKanalu {
                dane,
                dzieci,
                kiedy: teraz,
            },
        );
    }

    pub fn zapisz_role(&mut self, rola: &Value) -> Option<Id> {
        let rola = Rola::deserialize(rola).ok()?;
        let id = rola.id;
        self.role.insert(id, rola);
        Some(id)
    }

    pub fn usun_role(&mut self, id: Id, teraz: i64) {
        if !self.role.contains_key(&id) {
            return;
        }
        let dawne: Vec<_> = self
            .kolejnosc
            .iter()
            .filter(|id| self.role.contains_key(id) || self.usuniete.role.contains_key(id))
            .copied()
            .collect();
        self.kolejnosc = wstaw_usuniete(self.po_kolei(), &dawne);

        let mut osoby: BTreeSet<_> = self.odebrane_role.swieze(id, teraz).collect();
        for (osoba, Osoba { role, .. }) in &mut self.osoby {
            if role.contains(&id) {
                role.retain(|inna| *inna != id);
                osoby.insert(*osoba);
            }
        }
        let skasowane = self.usuniete.kanaly.values().map(|kopia| &kopia.dane);
        let zostalo = self.kanaly.values().chain(skasowane).filter_map(|kanal| {
            let wpis = kanal
                .permission_overwrites
                .iter()
                .find(|wpis| wpis.id == id)?;
            Some(DostepDoKanalu {
                kanal: kanal.id,
                wpis: wpis.clone(),
            })
        });
        let dostep = self
            .zabrany_dostep
            .swieze(id, teraz)
            .chain(zostalo)
            .collect();
        if let Some(dane) = self.role.remove(&id) {
            self.usuniete.role.insert(
                id,
                KopiaRoli {
                    dane,
                    osoby,
                    dostep,
                    kiedy: teraz,
                },
            );
        }
    }

    pub fn zapisz_osobe(&mut self, osoba: &Value, teraz: i64) {
        let Some(id) = czytaj_id(&osoba["user"]["id"]) else {
            return;
        };
        let role: Vec<_> = osoba["roles"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(czytaj_id)
            .collect();
        let odebrane: Vec<_> = self
            .role_osoby(id)
            .iter()
            .filter(|rola| !role.contains(rola))
            .copied()
            .collect();
        for rola in odebrane {
            self.odebrane_role.dodaj(rola, id, teraz);
        }
        let bot = osoba["user"]["bot"].as_bool().unwrap_or_default();
        if role.is_empty() && !bot {
            self.osoby.remove(&id);
        } else {
            let nazwa = osoba["user"]["username"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            self.osoby.insert(id, Osoba { nazwa, role, bot });
        }
    }

    pub fn role_osoby(&self, id: Id) -> &[Id] {
        self.osoby.get(&id).map_or(&[], |osoba| &osoba.role)
    }

    pub fn najwyzsza(&self, osoba: Id) -> Option<&Rola> {
        let role = self
            .role_osoby(osoba)
            .iter()
            .filter_map(|id| self.role.get(id));
        role.max_by(|a, b| od_najnizszej(a, b))
    }

    pub fn uprawnienia(&self, serwer: Id, osoba: Id) -> Permissions {
        [serwer]
            .iter()
            .chain(self.role_osoby(osoba))
            .filter_map(|id| self.role.get(id)?.permissions.parse().ok())
            .map(Permissions::from_bits_retain)
            .fold(Permissions::empty(), Permissions::union)
    }

    pub fn po_kolei(&self) -> Vec<Id> {
        let mut role: Vec<_> = self.role.values().collect();
        role.sort_by(|a, b| od_najnizszej(a, b));
        role.into_iter().map(|rola| rola.id).collect()
    }

    pub fn obecne(&self, id: Id) -> Id {
        self.zamienniki
            .get(&id)
            .map_or(id, |nowe| self.obecne(*nowe))
    }

    pub fn pierwowzor(&self, id: Id) -> Option<Id> {
        if self.zamienniki.values().any(|nowe| *nowe == id) {
            return None;
        }
        let bez_zamiennika = |dawne: Id| !self.zamienniki.contains_key(&dawne);
        if let Some(rola) = self.role.get(&id) {
            let mut kopie = self.usuniete.role.values().map(|kopia| &kopia.dane);
            return kopie
                .find(|dane| dane.name == rola.name && bez_zamiennika(dane.id))
                .map(|dane| dane.id);
        }
        let kanal = self.kanaly.get(&id)?;
        let mut kopie = self.usuniete.kanaly.values().map(|kopia| &kopia.dane);
        kopie
            .find(|dane| {
                dane.name == kanal.name && dane.typ == kanal.typ && bez_zamiennika(dane.id)
            })
            .map(|dane| dane.id)
    }

    pub fn posprzataj(&mut self, teraz: i64) {
        self.usuniete
            .role
            .retain(|_, kopia| teraz - kopia.kiedy <= PAMIEC_USUNIETYCH);
        self.usuniete
            .kanaly
            .retain(|_, kopia| teraz - kopia.kiedy <= PAMIEC_USUNIETYCH);
        let istnieje = |id: &Id| self.kanaly.contains_key(id) || self.role.contains_key(id);
        self.tworcy.retain(|id, _| istnieje(id));
        let aktualne: Vec<_> = self
            .zamienniki
            .keys()
            .copied()
            .filter(|id| istnieje(&self.obecne(*id)))
            .collect();
        self.zamienniki.retain(|id, _| aktualne.contains(id));
    }
}
