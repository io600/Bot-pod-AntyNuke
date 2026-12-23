use std::{
    sync::{Mutex, MutexGuard, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

use futures_util::{StreamExt, stream};
use serde_json::Value;
use twilight_model::{id::marker::GenericMarker, util::Timestamp};

pub type Id = twilight_model::id::Id<GenericMarker>;

pub const MINUTA: i64 = 60_000;

const EPOKA_DISCORDA: i64 = 1_420_070_400_000;
const NARAZ: usize = 5;

pub fn zablokuj<T>(zamek: &Mutex<T>) -> MutexGuard<'_, T> {
    zamek.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn teraz() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|czas| i64::try_from(czas.as_millis()).ok())
        .unwrap_or_default()
}

pub fn czas_z_id(id: Id) -> i64 {
    (id.get() >> 22).cast_signed() + EPOKA_DISCORDA
}

pub fn czas_z_daty(data: &str) -> Option<i64> {
    Timestamp::parse(data)
        .ok()
        .map(|data| data.as_micros() / 1000)
}

pub fn czytaj_id(wartosc: &Value) -> Option<Id> {
    wartosc.as_str()?.parse().ok()
}

pub fn kod(tekst: &str) -> String {
    format!("`{}`", tekst.replace('`', "'"))
}

pub async fn rownolegle<P: Future>(prace: Vec<P>) -> Vec<P::Output> {
    stream::iter(prace).buffered(NARAZ).collect().await
}
