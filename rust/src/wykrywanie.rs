use std::collections::BTreeMap;

use serde_json::Value;
use twilight_model::guild::{Permissions, audit_log::AuditLogEventType as Typ};

use crate::{
    migawki::Rola,
    narzedzia::{Id, MINUTA, czas_z_id, czytaj_id},
    serwer::{Dane, Zapis},
    ustawienia::{Akcja, Kara, Klucz},
};

pub const PAMIEC_WPISOW: i64 = 60 * MINUTA;
pub const PO_KARZE: i64 = 10 * MINUTA;

const LICZONE_BOTOM: [Klucz; 4] = [
    Klucz::KasowanieKanalow,
    Klucz::KasowanieRol,
    Klucz::Prune,
    Klucz::Uprawnienia,
];

const KASOWANIE: [Klucz; 2] = [Klucz::KasowanieKanalow, Klucz::KasowanieRol];

const GROZNE_UPRAWNIENIA: Permissions = Permissions::ADMINISTRATOR
    .union(Permissions::MANAGE_GUILD)
    .union(Permissions::MANAGE_ROLES)
    .union(Permissions::MANAGE_CHANNELS)
    .union(Permissions::MANAGE_WEBHOOKS)
    .union(Permissions::BAN_MEMBERS)
    .union(Permissions::KICK_MEMBERS);

#[derive(Clone, Debug)]
pub struct Wpis {
    pub id: Id,
    pub sprawca: Option<Id>,
    pub cel: Option<Id>,
    pub typ: Typ,
    dane: Value,
}

impl Wpis {
    pub fn z(dane: Value) -> Option<Self> {
        Some(Self {
            id: czytaj_id(&dane["id"])?,
            sprawca: czytaj_id(&dane["user_id"]),
            cel: czytaj_id(&dane["target_id"]),
            typ: u16::try_from(dane["action_type"].as_u64()?).ok()?.into(),
            dane,
        })
    }

    fn zmiana(&self, klucz: &str, pole: &str) -> Option<&Value> {
        let zmiany = self.dane["changes"].as_array()?;
        zmiany
            .iter()
            .find(|zmiana| zmiana["key"] == klucz)?
            .get(pole)
    }

    pub fn przed(&self, klucz: &str) -> Option<&str> {
        self.zmiana(klucz, "old_value")?.as_str()
    }

    pub fn po(&self, klucz: &str) -> Option<&str> {
        self.zmiana(klucz, "new_value")?.as_str()
    }

    pub fn nadane_role(&self) -> Vec<Id> {
        let nadane = self.zmiana("$add", "new_value").and_then(Value::as_array);
        nadane
            .into_iter()
            .flatten()
            .filter_map(|rola| czytaj_id(&rola["id"]))
            .collect()
    }

    pub fn wyrzuceni(&self) -> u64 {
        let ile = &self.dane["options"]["members_removed"];
        ile.as_str()
            .and_then(|ile| ile.parse().ok())
            .unwrap_or_default()
    }
}

fn bity(uprawnienia: Option<&str>) -> Permissions {
    Permissions::from_bits_retain(
        uprawnienia
            .and_then(|bity| bity.parse().ok())
            .unwrap_or_default(),
    )
}

pub fn grozne(uprawnienia: &str) -> bool {
    bity(Some(uprawnienia)).intersects(GROZNE_UPRAWNIENIA)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rozpoznane {
    pub klucz: Klucz,
    pub od_razu: bool,
}

pub fn rozpoznaj(
    wpis: &Wpis,
    role: &BTreeMap<Id, Rola>,
    role_bez_kar: &[Id],
) -> Option<Rozpoznane> {
    let zwykle = |klucz| {
        Some(Rozpoznane {
            klucz,
            od_razu: false,
        })
    };
    match wpis.typ {
        Typ::MemberRoleUpdate => {
            let nadane = wpis.nadane_role();
            let od_razu = nadane.iter().any(|id| role_bez_kar.contains(id));
            let grozna = |id| {
                role.get(id)
                    .is_some_and(|rola: &Rola| grozne(&rola.permissions))
            };
            (od_razu || nadane.iter().any(grozna)).then_some(Rozpoznane {
                klucz: Klucz::Uprawnienia,
                od_razu,
            })
        }
        Typ::RoleUpdate => {
            let dodane = bity(wpis.po("permissions")) - bity(wpis.przed("permissions"));
            dodane.intersects(GROZNE_UPRAWNIENIA).then_some(())?;
            zwykle(Klucz::Uprawnienia)
        }
        Typ::MemberUpdate => {
            wpis.po("communication_disabled_until")?;
            zwykle(Klucz::Przerwy)
        }
        Typ::GuildUpdate => {
            wpis.przed("vanity_url_code")
                .filter(|kod| !kod.is_empty())?;
            zwykle(Klucz::Vanity)
        }
        Typ::ChannelDelete => zwykle(Klucz::KasowanieKanalow),
        Typ::ChannelCreate => zwykle(Klucz::TworzenieKanalow),
        Typ::RoleDelete => zwykle(Klucz::KasowanieRol),
        Typ::RoleCreate => zwykle(Klucz::TworzenieRol),
        Typ::MemberBanAdd => zwykle(Klucz::Bany),
        Typ::MemberKick => zwykle(Klucz::Kicki),
        Typ::MemberPrune => zwykle(Klucz::Prune),
        Typ::BotAdd => zwykle(Klucz::DodanieBota),
        Typ::WebhookCreate => zwykle(Klucz::Webhooki),
        _ => None,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Decyzja {
    pub sprawca: Id,
    pub klucz: Klucz,
    pub ile: usize,
    pub kiedy: i64,
    pub akcja: Akcja,
}

fn pomijany(serwer: &Dane, wpis: &Wpis, sprawca: Id, ja: Id) -> bool {
    let Dane {
        stan, ustawienia, ..
    } = serwer;
    !ustawienia.wlaczone
        || sprawca == ja
        || Some(sprawca) == stan.wlasciciel
        || ustawienia.whitelist.osoby.contains(&sprawca)
        || czas_z_id(wpis.id) < stan.od
}

fn ma_role_bez_kar(serwer: &Dane, wpis: &Wpis, sprawca: Id) -> bool {
    if serwer.trwa.contains(&sprawca) {
        return false;
    }
    let nadane_sobie = if wpis.cel == Some(sprawca) {
        wpis.nadane_role()
    } else {
        Vec::new()
    };
    serwer
        .stan
        .role_osoby(sprawca)
        .iter()
        .any(|id| serwer.ustawienia.whitelist.role.contains(id) && !nadane_sobie.contains(id))
}

pub fn nieznany_sprawca(serwer: &Dane, wpis: &Wpis, ja: Id) -> Option<Id> {
    let sprawca = wpis.sprawca?;
    let znany = serwer.stan.osoby.contains_key(&sprawca) || pomijany(serwer, wpis, sprawca, ja);
    let wazny = || rozpoznaj(wpis, &serwer.stan.role, &serwer.ustawienia.whitelist.role).is_some();
    (!znany && wazny()).then_some(sprawca)
}

pub fn zdecyduj(serwer: &mut Dane, wpis: Wpis, ja: Id) -> Option<Decyzja> {
    let sprawca = wpis.sprawca?;
    let kiedy = czas_z_id(wpis.id);

    if let (Typ::ChannelCreate | Typ::RoleCreate, Some(cel)) = (wpis.typ, wpis.cel) {
        serwer.stan.tworcy.insert(cel, sprawca);
    }

    if pomijany(serwer, &wpis, sprawca, ja) {
        return None;
    }
    let Rozpoznane { klucz, od_razu } =
        rozpoznaj(&wpis, &serwer.stan.role, &serwer.ustawienia.whitelist.role)?;
    if ma_role_bez_kar(serwer, &wpis, sprawca) {
        return None;
    }

    let bot = serwer
        .stan
        .osoby
        .get(&sprawca)
        .is_some_and(|osoba| osoba.bot);
    let tworca = wpis.cel.and_then(|cel| serwer.stan.tworcy.get(&cel));
    if klucz == Klucz::DodanieBota && wpis.cel == Some(ja) {
        return None;
    }
    if bot && KASOWANIE.contains(&klucz) && tworca == Some(&sprawca) {
        return None;
    }

    let wpisy = serwer.historia.entry(sprawca).or_default();
    wpisy.push(Zapis {
        klucz,
        kiedy,
        wpis,
        zalatwione: false,
    });

    if serwer.trwa.contains(&sprawca) || (bot && !LICZONE_BOTOM.contains(&klucz)) {
        return None;
    }

    let akcja = serwer.ustawienia.akcje[&klucz];
    if akcja.kara == Kara::Brak {
        return None;
    }

    let okno = i64::from(akcja.minuty) * MINUTA;
    let ile = wpisy
        .iter()
        .filter(|w| w.klucz == klucz && (kiedy - w.kiedy).abs() < okno)
        .count();
    let niedawno_ukarany = serwer
        .ukarani
        .get(&sprawca)
        .is_some_and(|ukarany| kiedy - ukarany < PO_KARZE);
    let od_razu = od_razu || (niedawno_ukarany && akcja.kara != Kara::Log);
    let limit = if od_razu { 1 } else { akcja.limit as usize };
    (ile >= limit).then_some(Decyzja {
        sprawca,
        klucz,
        ile,
        kiedy,
        akcja,
    })
}
