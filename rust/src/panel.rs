use std::collections::BTreeMap;

use serde_json::{Value, json};
use twilight_model::{
    application::{
        command::CommandType,
        interaction::{InteractionContextType, InteractionType},
    },
    channel::{
        ChannelType,
        message::{
            MessageFlags,
            component::{ButtonStyle, ComponentType, TextInputStyle},
        },
    },
    guild::Permissions,
    http::interaction::InteractionResponseType,
    oauth::ApplicationIntegrationType,
};

use crate::{
    migawki::{Rola, od_najnizszej},
    narzedzia::{Id, czas_z_id, czytaj_id, kod},
    serwer::Dane,
    teksty::Teksty,
    ustawienia::{Akcja, Kara, Klucz},
    wyglad::{kreska, przycisk, rzad, tekst, wiadomosc},
    wykrywanie::grozne,
};

const NAJWIECEJ_WYBRANYCH: usize = 25;
const NAJWIECEJ_ROL_W_OPISIE: usize = 5;

pub const NAZWA: &str = "antynuke";
pub const PRZEDROSTEK: &str = "an:";

#[derive(Clone, Copy)]
pub struct Konto {
    pub ja: Id,
    pub bez_2fa: bool,
}

pub fn komenda(t: &Teksty) -> Value {
    json!({
        "name": NAZWA,
        "description": t.t("komenda"),
        "type": CommandType::ChatInput,
        "default_member_permissions": "0",
        "contexts": [InteractionContextType::Guild],
        "integration_types": [ApplicationIntegrationType::GuildInstall],
    })
}

fn prog(akcja: Akcja, t: &Teksty) -> String {
    match akcja.limit {
        1 => t.t("prog.od_razu"),
        limit => t.z("prog.razy", &[("limit", &limit), ("minuty", &akcja.minuty)]),
    }
}

pub fn gotowosc(serwer: Id, dane: &Dane, bot: Konto, t: &Teksty) -> Vec<String> {
    let Konto { ja, bez_2fa } = bot;
    let stan = &dane.stan;
    let moja = stan.najwyzsza(ja);
    let wyzej = |rola: &&Rola| moja.is_none_or(|moja| od_najnizszej(rola, moja).is_gt());
    let grozna = |rola: &&Rola| rola.id != serwer && grozne(&rola.permissions);
    let mut nad_botem: Vec<_> = stan.role.values().filter(grozna).filter(wyzej).collect();
    nad_botem.sort_by(|a, b| od_najnizszej(b, a));

    let mut uwagi = Vec::new();
    if !stan
        .uprawnienia(serwer, ja)
        .contains(Permissions::ADMINISTRATOR)
    {
        uwagi.push(t.t("panel.brak_admina"));
    }
    if !nad_botem.is_empty() {
        let nazwy = nad_botem
            .iter()
            .take(NAJWIECEJ_ROL_W_OPISIE)
            .map(|rola| kod(&rola.name));
        uwagi.push(t.z(
            "panel.za_nisko",
            &[("role", &nazwy.collect::<Vec<_>>().join(", "))],
        ));
    }
    if stan.wymaga_2fa && bez_2fa {
        uwagi.push(t.t("panel.brak_2fa"));
    }
    if uwagi.is_empty() {
        return vec![t.t("panel.gotowe")];
    }
    uwagi.iter().map(|uwaga| format!("- {uwaga}")).collect()
}

fn wybor(typ: ComponentType, nazwa: &str, wybrane: &[Id], rodzaj: &str, t: &Teksty) -> Value {
    let mut lista = json!({
        "type": typ,
        "custom_id": format!("{PRZEDROSTEK}{nazwa}"),
        "placeholder": t.t(&format!("panel.wybierz_{nazwa}")),
        "min_values": 0,
        "max_values": NAJWIECEJ_WYBRANYCH,
    });
    if !wybrane.is_empty() {
        lista["default_values"] = wybrane
            .iter()
            .map(|id| json!({ "id": id, "type": rodzaj }))
            .collect();
    }
    lista
}

struct Wybrane {
    logi: Vec<Id>,
    osoby: Vec<Id>,
    role: Vec<Id>,
}

impl Wybrane {
    fn z(
        Dane {
            stan, ustawienia, ..
        }: &Dane,
    ) -> Self {
        let logi = ustawienia.kanal_logow.into_iter();
        let osoby = ustawienia.whitelist.osoby.iter().copied();
        let role = ustawienia.whitelist.role.iter().copied();
        Self {
            logi: logi.filter(|id| stan.kanaly.contains_key(id)).collect(),
            osoby: osoby.take(NAJWIECEJ_WYBRANYCH).collect(),
            role: role
                .filter(|id| stan.role.contains_key(id))
                .take(NAJWIECEJ_WYBRANYCH)
                .collect(),
        }
    }
}

fn opis_stanu(wlaczone: bool, Wybrane { logi, osoby, role }: &Wybrane, t: &Teksty) -> String {
    let wzmianki = |lista: &[Id], znak: &str, brak: &str| match lista {
        [] => t.t(brak),
        lista => lista
            .iter()
            .map(|id| format!("<{znak}{id}>"))
            .collect::<Vec<_>>()
            .join(" "),
    };
    let wlaczona = t.t(if wlaczone {
        "panel.wlaczona"
    } else {
        "panel.wylaczona"
    });
    let linie = [
        format!("## {}", t.t("panel.tytul")),
        t.z("panel.stan", &[("stan", &wlaczona)]),
        t.z(
            "panel.logi",
            &[("kanal", &wzmianki(logi, "#", "panel.logi_brak"))],
        ),
        t.z(
            "panel.osoby",
            &[("lista", &wzmianki(osoby, "@", "panel.nikt"))],
        ),
        t.z(
            "panel.role",
            &[("lista", &wzmianki(role, "@&", "panel.zadna"))],
        ),
    ];
    linie.join("\n")
}

fn opis_akcji(akcje: &BTreeMap<Klucz, Akcja>, t: &Teksty) -> (String, Vec<Value>) {
    let mut linie = vec![format!("### {}", t.t("panel.akcje"))];
    let mut opcje = Vec::new();
    for (klucz, akcja) in akcje {
        let nazwa = t.t(&format!("akcja.{klucz}"));
        let kara = t.t(&format!("kara.{}", akcja.kara));
        let prog = prog(*akcja, t);
        let (wiersz, opis) = if akcja.kara == Kara::Brak {
            (t.z("panel.wiersz_brak", &[("akcja", &nazwa)]), kara)
        } else {
            let wiersz = t.z(
                "panel.wiersz",
                &[("akcja", &nazwa), ("prog", &prog), ("kara", &kara)],
            );
            (wiersz, format!("{prog}, {kara}"))
        };
        linie.push(wiersz);
        opcje.push(json!({ "label": nazwa, "value": klucz, "description": opis }));
    }
    (linie.join("\n"), opcje)
}

pub fn tresc_panelu(serwer: Id, dane: &Dane, bot: Konto, t: &Teksty, podpis: &str) -> Value {
    let wlaczone = dane.ustawienia.wlaczone;
    let wybrane = Wybrane::z(dane);
    let (akcje, opcje) = opis_akcji(&dane.ustawienia.akcje, t);
    let mut gotowe = vec![format!("### {}", t.t("panel.gotowosc"))];
    gotowe.extend(gotowosc(serwer, dane, bot, t));

    let podpis_listy = |nazwa: &str| {
        let opis = t.t(&format!("panel.lista_{nazwa}"));
        tekst(&format!("-# {opis}"))
    };
    let mut logi = wybor(
        ComponentType::ChannelSelectMenu,
        "logi",
        &wybrane.logi,
        "channel",
        t,
    );
    logi["max_values"] = 1.into();
    logi["channel_types"] = json!([ChannelType::GuildText, ChannelType::GuildAnnouncement]);
    let osoby = wybor(
        ComponentType::UserSelectMenu,
        "osoby",
        &wybrane.osoby,
        "user",
        t,
    );
    let role = wybor(
        ComponentType::RoleSelectMenu,
        "role",
        &wybrane.role,
        "role",
        t,
    );

    let wlacznik = if wlaczone {
        przycisk("an:wylacz", &t.t("panel.wylacz"), ButtonStyle::Danger)
    } else {
        przycisk("an:wlacz", &t.t("panel.wlacz"), ButtonStyle::Success)
    };

    let elementy = vec![
        tekst(&opis_stanu(wlaczone, &wybrane, t)),
        kreska(),
        tekst(&akcje),
        kreska(),
        tekst(&gotowe.join("\n")),
        kreska(),
        rzad(&[json!({
            "type": ComponentType::TextSelectMenu,
            "custom_id": "an:akcja",
            "placeholder": t.t("panel.wybierz_akcje"),
            "options": opcje,
        })]),
        podpis_listy("logi"),
        rzad(&[logi]),
        podpis_listy("osoby"),
        rzad(&[osoby]),
        podpis_listy("role"),
        rzad(&[role]),
        rzad(&[
            wlacznik,
            przycisk("an:odswiez", &t.t("panel.odswiez"), ButtonStyle::Secondary),
        ]),
    ];
    wiadomosc(elementy, podpis)
}

pub fn okno_akcji(klucz: Klucz, akcja: Akcja, t: &Teksty) -> Value {
    let pole = |nazwa: &str, wartosc: u32, opis: &str| {
        json!({
            "type": ComponentType::Label,
            "label": t.t(&format!("okno.{opis}")),
            "description": t.t(&format!("okno.{opis}_opis")),
            "component": {
                "type": ComponentType::TextInput,
                "custom_id": nazwa,
                "style": TextInputStyle::Short,
                "min_length": 1,
                "max_length": 2,
                "value": wartosc.to_string(),
            },
        })
    };
    let kary = Kara::WSZYSTKIE.map(|kara| {
        json!({ "label": t.t(&format!("kara.{kara}")), "value": kara, "default": kara == akcja.kara })
    });
    json!({
        "custom_id": format!("an:okno:{klucz}"),
        "title": t.t(&format!("akcja.{klucz}")),
        "components": [
            pole("limit", akcja.limit, "ile"),
            pole("minuty", akcja.minuty, "minuty"),
            {
                "type": ComponentType::Label,
                "label": t.t("okno.kara"),
                "component": {
                    "type": ComponentType::TextSelectMenu,
                    "custom_id": "kara",
                    "options": kary,
                },
            },
        ],
    })
}

fn akcja_z_okna(elementy: &Value) -> Option<Akcja> {
    let pola = elementy.as_array()?;
    let wartosc = |nazwa: &str| {
        let pole = pola
            .iter()
            .map(|etykieta| &etykieta["component"])
            .find(|pole| pole["custom_id"] == nazwa)?;
        pole["value"]
            .as_str()
            .or_else(|| pole["values"][0].as_str())
    };
    Akcja::z_formularza(wartosc("limit")?, wartosc("minuty")?, wartosc("kara")?)
}

pub fn uwaga(t: &Teksty, klucz: &str) -> Value {
    json!({
        "type": InteractionResponseType::ChannelMessageWithSource,
        "data": { "content": t.t(klucz), "flags": MessageFlags::EPHEMERAL },
    })
}

pub fn odpowiedz_panelu(
    serwer: Id,
    dane: &mut Dane,
    d: &Value,
    bot: Konto,
    t: &Teksty,
    podpis: &str,
) -> Value {
    if dane.stan.wlasciciel.is_none()
        || czytaj_id(&d["member"]["user"]["id"]) != dane.stan.wlasciciel
    {
        return uwaga(t, "blad.wlasciciel");
    }
    if d["type"] == json!(InteractionType::ApplicationCommand) {
        let mut panel = tresc_panelu(serwer, dane, bot, t, podpis);
        panel["flags"] = json!(MessageFlags::IS_COMPONENTS_V2 | MessageFlags::EPHEMERAL);
        return json!({ "type": InteractionResponseType::ChannelMessageWithSource, "data": panel });
    }

    let Dane {
        stan, ustawienia, ..
    } = dane;
    let wartosci = &d["data"]["values"];
    let wybrane = || -> Vec<Id> {
        wartosci
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(czytaj_id)
            .collect()
    };
    let klucz = |nazwa: &Value| serde_json::from_value::<Klucz>(nazwa.clone()).ok();
    let id = d["data"]["custom_id"]
        .as_str()
        .unwrap_or_default()
        .trim_start_matches(PRZEDROSTEK);
    let mut zmienione = true;
    match id.split_once(':').unwrap_or((id, "")) {
        ("akcja", _) => {
            let akcja =
                klucz(&wartosci[0]).and_then(|klucz| Some((klucz, *ustawienia.akcje.get(&klucz)?)));
            if let Some((klucz, akcja)) = akcja {
                let okno = okno_akcji(klucz, akcja, t);
                return json!({ "type": InteractionResponseType::Modal, "data": okno });
            }
            zmienione = false;
        }
        ("okno", nazwa) => {
            let Some(akcja) = akcja_z_okna(&d["data"]["components"]) else {
                return uwaga(t, "blad.liczby");
            };
            if let Some(klucz) = klucz(&nazwa.into()) {
                ustawienia.akcje.insert(klucz, akcja);
            }
        }
        ("logi", _) => ustawienia.kanal_logow = wybrane().first().copied(),
        ("osoby", _) => ustawienia.whitelist.osoby = wybrane(),
        ("role", _) => ustawienia.whitelist.role = wybrane(),
        ("wylacz", _) => ustawienia.wlaczone = false,
        ("wlacz", _) => {
            ustawienia.wlaczone = true;
            stan.od = czytaj_id(&d["id"]).map_or(stan.od, czas_z_id);
            if let Err(blad) = dane.zapisz() {
                t.zglos(&blad);
            }
        }
        _ => zmienione = false,
    }
    if zmienione && let Err(blad) = dane.zapisz_ustawienia() {
        t.zglos(&blad);
    }
    let panel = tresc_panelu(serwer, dane, bot, t, podpis);
    json!({ "type": InteractionResponseType::UpdateMessage, "data": panel })
}
