use serde_json::{Value, json};
use twilight_model::channel::message::{
    MessageFlags,
    component::{ButtonStyle, ComponentType, SeparatorSpacingSize},
};

const KOLOR: u32 = 0x57_AB_FF;

pub fn tekst(tresc: &str) -> Value {
    json!({ "type": ComponentType::TextDisplay, "content": tresc })
}

pub fn kreska() -> Value {
    json!({ "type": ComponentType::Separator, "divider": true, "spacing": SeparatorSpacingSize::Small })
}

pub fn rzad(elementy: &[Value]) -> Value {
    json!({ "type": ComponentType::ActionRow, "components": elementy })
}

pub fn przycisk(id: &str, napis: &str, styl: ButtonStyle) -> Value {
    json!({ "type": ComponentType::Button, "custom_id": id, "label": napis, "style": styl })
}

pub fn pudelko(mut elementy: Vec<Value>, podpis: &str) -> Value {
    if !podpis.is_empty() {
        elementy.extend([kreska(), tekst(&format!("-# {podpis}"))]);
    }
    json!({ "type": ComponentType::Container, "accent_color": KOLOR, "components": elementy })
}

pub fn wiadomosc(elementy: Vec<Value>, podpis: &str) -> Value {
    json!({
        "flags": MessageFlags::IS_COMPONENTS_V2,
        "allowed_mentions": { "parse": [] },
        "components": [pudelko(elementy, podpis)],
    })
}
