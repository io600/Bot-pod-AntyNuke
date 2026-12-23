<p align="center">
  <img src="grafika/baner.svg" width="100%" alt="AntyNuke by AquaCode. Trzy listy kanałów: przed atakiem, po skasowaniu i po odtworzeniu.">
</p>

<p align="center"><b>Polski</b> · <a href="README.en.md">English</a></p>

# Bot pod AntyNuke

[![testy](https://github.com/io600/Bot-pod-AntyNuke/actions/workflows/ci.yml/badge.svg)](https://github.com/io600/Bot-pod-AntyNuke/actions/workflows/ci.yml)

Bot na Discorda, który broni serwera przed nukiem. Kiedy ktoś zaczyna masowo kasować kanały i role albo banować ludzi, bot wyrzuca go z serwera, sprząta po nim i odtwarza to, co zniknęło.

To ten sam bot w dwóch wersjach: **[JavaScript](js)** i **[Rust](rust)**. Robią to samo i mają te same ustawienia, więc uruchamiasz jedną z nich.

[Start](#start) · [Czego pilnuje](#czego-pilnuje) · [Ustawienia](#ustawienia) · [Którą wersję wybrać](#którą-wersję-wybrać) · [Czego nie zrobi](#czego-nie-zrobi) · [Najczęstsze problemy](#najczęstsze-problemy)

## Co robi

1. **Łapie sprawcę.** Czyta na żywo rejestr zdarzeń serwera i liczy, co kto robi. Kto dojdzie do limitu, od razu dostaje karę, nawet jeśli ma Administratora.
2. **Sprząta po nim.** Kasuje jego webhooki, kanały i role, banuje boty, które dodał, zdejmuje jego bany i przerwy, cofa nadane uprawnienia.
3. **Odtwarza serwer.** Przywraca skasowane kanały z kategorią, uprawnieniami i kolejnością. Przywraca role i oddaje je osobom, które je miały.
4. **Wysyła raport.** Na kanał logów i na PV właściciela. Jest w nim też to, czego nie udało się naprawić.

<p align="center">
  <img src="grafika/raport.png" width="600" alt="Podgląd raportu: atak zatrzymany, sprawca, za co, kara i lista rzeczy usuniętych, odtworzonych i cofniętych."><br>
  <sub>Podgląd z przykładowymi danymi.</sub>
</p>

## Start

### 1. Załóż bota na Discordzie

1. W [portalu Discorda](https://discord.com/developers/applications) kliknij **New Application** i nadaj nazwę. Zrób osobną aplikację, bo bot ustawia własną listę komend i skasowałby komendy innego bota.
2. W zakładce **Bot** włącz **Server Members Intent** i zapisz zmiany.
3. W tej samej zakładce kliknij **Reset Token** i skopiuj token. Działa jak hasło, więc nie pokazuj go nikomu.
4. Zaproś bota tym linkiem. Zamiast `APPLICATION_ID` wstaw numer z zakładki **General Information**:

   ```
   https://discord.com/oauth2/authorize?client_id=APPLICATION_ID&scope=bot&permissions=8
   ```

5. W ustawieniach serwera przeciągnij rolę bota na samą górę listy ról. Discord pozwala botowi wyrzucać i banować tylko osoby z niższą rolą.

`permissions=8` to Administrator. Bot go potrzebuje, żeby widzieć wszystkie kanały i odtwarzać role. Może nadać tylko te uprawnienia, które sam ma.

### 2. Pobierz go i wpisz token

```bash
git clone https://github.com/io600/Bot-pod-AntyNuke
cd Bot-pod-AntyNuke
cp .env.example .env
```

Otwórz plik `.env` i wklej token zaraz po `TOKEN=`.

Nie masz Gita? Na stronie repo kliknij **Code**, potem **Download ZIP**, rozpakuj i zmień nazwę `.env.example` na `.env`.

### 3. Uruchom jedną z wersji

**JavaScript.** Potrzebujesz [Node.js](https://nodejs.org) 20 lub nowszego.

```bash
npm install
npm start
```

**Rust.** Potrzebujesz [Rusta](https://rustup.rs) 1.89 lub nowszego i kompilatora C. Na Windowsie instalator Rusta sam zaproponuje, że go doinstaluje, a na Ubuntu i Debianie to pakiet `build-essential`. Pierwsze budowanie trwa kilka minut.

```bash
cd rust
cargo run --release
```

Gotowy program to `rust/target/release/antynuke` (na Windowsie `antynuke.exe`). Możesz go przenieść gdzie indziej, byle razem z plikiem `.env`.

Gdy bot jest gotowy, w konsoli pojawia się:

```
Bot działa jako AntyNuke.
Mój serwer: ochrona gotowa, kanały 42, role 17.
```

Bot musi działać cały czas. Kiedy jest wyłączony, nikogo nie zatrzyma.

### 4. Ustaw go na serwerze

> [!WARNING]
> Ochrona jest włączona od razu. Admin spoza listy bez kar wyleci po dodaniu bota albo po skasowaniu trzech kanałów.

Wpisz `/antynuke`. Panel otwiera tylko właściciel serwera. Wybierz kanał logów, dodaj zaufane osoby i boty do listy bez kar, a potem zobacz, co jest w części **Gotowość**.

Najpierw sprawdź bota na serwerze testowym: daj drugiemu kontu Administratora i skasuj nim trzy kanały.

## Czego pilnuje

| Akcja | Kiedy kara | Co bot robi po karze |
|---|---|---|
| Kasowanie kanałów | 3 razy w 10 min | odtwarza je |
| Tworzenie kanałów | 3 razy w 10 min | kasuje je |
| Kasowanie ról | 3 razy w 10 min | odtwarza je i oddaje osobom |
| Tworzenie ról | 3 razy w 10 min | kasuje je |
| Bany | 3 razy w 10 min | zdejmuje je |
| Kicki | 3 razy w 10 min | podaje w raporcie, ile osób wyleciało |
| Czystka członków (prune) | od razu | podaje w raporcie, ile osób wyleciało |
| Przerwy (timeout) | 3 razy w 10 min | zdejmuje je |
| Dodanie bota | od razu | banuje dodanego bota |
| Tworzenie webhooków | 3 razy w 10 min | kasuje je |
| Nadawanie groźnych uprawnień | 3 razy w 10 min | cofa je |
| Zmiana adresu serwera (vanity) | od razu | podaje w raporcie poprzedni adres |

To limity domyślne, a domyślna kara to kick. Jedno i drugie zmienisz w panelu.

Groźne uprawnienia to Administrator, zarządzanie serwerem, rolami, kanałami i webhookami oraz wyrzucanie i banowanie członków.

## Ustawienia

<img src="grafika/panel.png" align="right" width="350" alt="Podgląd panelu /antynuke: stan ochrony, pilnowane akcje, gotowość i listy do zmiany ustawień.">

Wszystko ustawiasz w panelu `/antynuke`.

**Limit i kara.** Dla każdej akcji podajesz, ile razy (od 1 do 50), w ile minut (od 1 do 60) i jaka ma być kara:

- kick,
- ban,
- zabranie ról,
- tylko log, czyli sam raport,
- nie pilnuj.

**Kanał logów.** Bez niego raporty idą tylko na PV właściciela.

**Osoby i role bez kar.** Do 25 osób i 25 ról. Dodaj tu zaufanych adminów, moderatorów, którzy dużo banują, i boty od ticketów.

**Wyłącz ochronę.** Zrób to przed przebudową serwera. Po włączeniu liczą się tylko nowe akcje.

**Gotowość.** Bot sam sprawdza, czy ma Administratora, czy jego rola stoi dość wysoko i czy nie blokuje go wymóg 2FA na serwerze.

<br clear="both">

### Plik `.env`

| Nazwa | Co ustawia | Domyślnie |
|---|---|---|
| `TOKEN` | token bota | |
| `JEZYK` | język panelu, raportów i konsoli: `pl` albo `en` | `pl` |
| `PODPIS` | linijka na dole panelu i raportów, puste `PODPIS=` ją usuwa | by AquaCode |
| `DANE` | folder na ustawienia i kopię serwera | `dane` |

Folder `dane` powstaje obok pliku `.env`. Są w nim ustawienia i kopia układu serwera, więc zostaw go przy aktualizacji. Obie wersje zapisują go tak samo: możesz przejść z JavaScriptu na Rusta albo odwrotnie i niczego nie ustawiać od nowa.

## Którą wersję wybrać

| | JavaScript | Rust |
|---|---|---|
| Hosting pod boty | tak, plik startowy to `js/src/index.js` | tylko jeśli pozwala uruchomić własny program |
| VPS albo własny komputer | tak | tak |
| Pamięć | ok. 80 MB | ok. 15 MB |
| Co musi być na serwerze | Node.js i całe repo | sam plik `antynuke` i `.env` |
| Aktualizacja | `git pull`, `npm install`, restart | `git pull`, `cargo build --release`, restart |

Pamięć zmierzona krótko po starcie na udawanym serwerze: 5000 osób z rolami, 100 ról i 200 kanałów.

Nie wiesz, którą wziąć? Weź JavaScript.

## Dobrze wiedzieć

- Bot cofa wszystko z tabeli, co sprawca zrobił w ostatnich 15 minutach, nie tylko akcję, za którą dostał karę.
- Kto dostał karę i wróci na serwer, przez 10 minut nie ma zapasu. Wystarczy jedna taka akcja i wylatuje znowu.
- Rolę z listy bez kar może nadać tylko właściciel albo ktoś z tej listy. Każdy inny dostaje za to karę od razu.
- Innym botom liczy się tylko niszczenie: kasowanie cudzych kanałów i ról, czystka członków i nadawanie groźnych uprawnień. Bot od ticketów może kasować tickety, które sam założył.
- Zabranie ról zamienia się w kick, kiedy nic by nie dało, na przykład u bota.
- Oddawanie ról setkom osób chwilę trwa, bo Discord ogranicza tempo botów.
- Po restarcie bot sprawdza rejestr z ostatnich 15 minut i kończy przerwaną naprawę.
- Jeden bot może pilnować wielu serwerów, każdy ma osobne ustawienia. Od 100 serwerów Discord wymaga weryfikacji bota.

## Czego nie zrobi

**Nie zatrzyma:**

- przejętego konta właściciela ani nikogo z listy bez kar,
- osoby z rolą wyżej niż rola bota (napisze o tym w raporcie),
- innego bota, który tylko banuje, wyrzuca albo tworzy kanały,
- rajdu, czyli fali nowych kont albo spamu na czacie.

**Nie przywróci:**

- wiadomości, wątków, emotek, naklejek, obrazków przy rolach i ustawień serwera,
- nazw, kolejności i uprawnień, które ktoś tylko zmienił, a nie skasował,
- wyrzuconych osób (muszą wejść same) i adresu vanity (ustawiasz go ręcznie),
- szkód sprzed ponad 15 minut, jeśli bot był wtedy wyłączony.

## Najczęstsze problemy

| Co widzisz | Co zrobić |
|---|---|
| „Włącz SERVER MEMBERS INTENT” | Włącz ten przełącznik w zakładce **Bot** i uruchom bota jeszcze raz. |
| „Discord odrzucił token” | Kliknij **Reset Token** i wklej nowy token do `.env`. |
| „Brak tokenu” | Plik musi nazywać się `.env`, a nie `.env.txt` ani `.env.example`, i leżeć w folderze bota. |
| Nie ma komendy `/antynuke` | Widzą ją tylko administratorzy. Odśwież Discorda (Ctrl+R) i sprawdź, czy bot działa. |
| „Rola bota stoi za nisko” | Przeciągnij jego rolę na samą górę i kliknij **Sprawdź jeszcze raz**. |
| „Ten serwer wymaga 2FA” | Włącz 2FA na koncie Discorda, na którym założyłeś aplikację, i uruchom bota jeszcze raz. |
| Bot wyrzucił kogoś zaufanego | Dodaj tę osobę do listy bez kar, zaproś ją i oddaj jej role. |
| „Discord pozwoli na to dopiero za … min” | Discord zablokował tę czynność na dłużej. Dokończ ją ręcznie. |

## Dla programistów

```
js/        wersja JavaScript, na @discordjs/ws i @discordjs/rest
rust/      wersja Rust, na twilight i hyper
wspolne/   teksty, ustawienia domyślne i przypadki testowe obu wersji
proba/     udawany Discord i scenariusze ataków
```

| Polecenie | Co sprawdza |
|---|---|
| `npm test` | logikę wersji JavaScript |
| `cargo test` w folderze `rust` | logikę wersji Rust na tych samych przypadkach |
| `npm run proba` | puszcza ataki na obie wersje i porównuje, czy zrobiły to samo |

`npm run proba` działa na Linuksie. Sprawdza też Rusta, jeśli wcześniej go zbudujesz (`cargo build --release`).

Teksty bota zmienisz w `wspolne/pl.json` i `wspolne/en.json`. Rusta trzeba potem zbudować od nowa.

## Licencja

[MIT](LICENSE). Możesz używać bota, przerabiać go i udostępniać dalej.

by [AquaCode](https://discord.gg/aquacode)
