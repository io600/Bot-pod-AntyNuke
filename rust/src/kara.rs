use serde_json::json;

use crate::{
    migawki::{Rola, Stan, od_najnizszej},
    naprawa::Kontekst,
    narzedzia::Id,
    ustawienia::Kara,
    wykrywanie::grozne,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Skutek {
    Udana,
    Nieobecny,
    ZaNisko,
    Blad(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Wymierzona {
    pub kara: Kara,
    pub skutek: Skutek,
}

impl Wymierzona {
    pub fn udana(&self) -> bool {
        matches!(self.skutek, Skutek::Udana | Skutek::Nieobecny)
    }
}

pub fn moze_ukarac(stan: &Stan, ja: Id, sprawca: Id) -> bool {
    match (stan.najwyzsza(ja), stan.najwyzsza(sprawca)) {
        (_, None) => true,
        (None, _) => false,
        (Some(moja), Some(jego)) => od_najnizszej(moja, jego).is_gt(),
    }
}

pub fn wybierz_kare(stan: &Stan, ja: Id, sprawca: Id, wybrana: Kara) -> (Kara, Vec<Id>) {
    let moja = stan.najwyzsza(ja);
    let nie_ruszy =
        |rola: &Rola| rola.managed || moja.is_none_or(|moja| od_najnizszej(rola, moja).is_ge());
    let jego = || {
        let role = stan.role_osoby(sprawca).iter();
        role.filter_map(|id| stan.role.get(id))
    };
    let zostaja: Vec<_> = jego().filter(|rola| nie_ruszy(rola)).collect();
    let bot = stan.osoby.get(&sprawca).is_some_and(|osoba| osoba.bot);
    let zabranie_nic_nie_da = bot
        || zostaja.len() == jego().count()
        || zostaja.iter().any(|rola| grozne(&rola.permissions));
    let kara = if wybrana == Kara::Role && zabranie_nic_nie_da {
        Kara::Kick
    } else {
        wybrana
    };
    (kara, zostaja.iter().map(|rola| rola.id).collect())
}

pub async fn ukaraj(kontekst: &Kontekst, wybrana: Kara) -> Wymierzona {
    let Kontekst {
        api,
        serwer,
        ja,
        sprawca,
        powod,
        ..
    } = kontekst;
    let ((kara, zostaja), za_nisko) = {
        let stan = &serwer.dane().stan;
        (
            wybierz_kare(stan, *ja, *sprawca, wybrana),
            !moze_ukarac(stan, *ja, *sprawca),
        )
    };
    let wynik = match kara {
        Kara::Ban => api.zbanuj(serwer.id, *sprawca, powod).await,
        Kara::Kick => api.wyrzuc(serwer.id, *sprawca, powod).await,
        Kara::Role => {
            let cialo = json!({ "roles": zostaja });
            api.zmien_osobe(serwer.id, *sprawca, &cialo, powod).await
        }
        Kara::Log | Kara::Brak => Ok(()),
    };
    let skutek = match wynik {
        Ok(()) => Skutek::Udana,
        Err(blad) if blad.nie_ma_go() => Skutek::Nieobecny,
        Err(blad) if za_nisko && blad.status == 403 => Skutek::ZaNisko,
        Err(blad) => Skutek::Blad(blad.to_string()),
    };
    Wymierzona { kara, skutek }
}
