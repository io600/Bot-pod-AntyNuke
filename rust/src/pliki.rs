use std::{
    fs,
    io::{self, ErrorKind},
    path::Path,
};

use serde::de::DeserializeOwned;

pub fn czytaj_json<T: DeserializeOwned>(plik: &Path) -> io::Result<Option<T>> {
    match fs::read(plik) {
        Ok(tresc) => Ok(Some(serde_json::from_slice(&tresc)?)),
        Err(blad) if blad.kind() == ErrorKind::NotFound => Ok(None),
        Err(blad) => Err(blad),
    }
}

pub fn zapisz_json(plik: &Path, json: serde_json::Result<Vec<u8>>) -> io::Result<()> {
    if let Some(folder) = plik.parent() {
        fs::create_dir_all(folder)?;
    }
    let tymczasowy = plik.with_extension("json.tmp");
    fs::write(&tymczasowy, json?)?;
    fs::rename(tymczasowy, plik)
}
