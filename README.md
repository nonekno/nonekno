# NØNEKNØ

Aplikacja webowa do przechowywania i przeglądania **zaszyfrowanych** plików (tekst, obrazy, audio, wideo) w zwykłym magazynie: w folderze lokalnym albo bezpośrednio na NAS-ie przez SMB, a docelowo także w S3, Dropboxie i Google Drive.

- Pliki są szyfrowane **w przeglądarce**, w locie i porcjami. Niezaszyfrowana treść nigdy nie opuszcza komputera.
- W magazynie nie widać nazw plików ani struktury folderów, tylko losowe identyfikatory.
- Otwarte pliki są deszyfrowane strumieniowo przez Service Worker: wideo i audio można przewijać, a plik wielogigabajtowy nie trafia w całości do pamięci.
- Pliki i foldery można opisywać tagami (też zaszyfrowanymi) i przeglądać sejf według tagu.
- Motywy oparte na 4 kolorach (domyślny: `#e9d9ca`, `#4d6080`, `#f4721e`, `#141414`), kilka gotowych i motyw własny. Tryb jasny, ciemny albo systemowy.
- Interfejs po angielsku (domyślnie) i po polsku. Języki dodaje się w `web/src/lib/i18n.ts`.
- Profil (konto) ma hasło i dokładnie jeden sejf. Wszystkie klucze są tylko w pamięci, więc zamknięcie okna oznacza wylogowanie.

## Uruchomienie

### Desktop (Windows/macOS/Linux, Electron)

```sh
npm install
npm run desktop
```

Okno korzysta z sesji przeglądarki trzymanej tylko w pamięci: niczego nie zapisuje na dysk i znika razem z oknem. Profile są zapisywane w katalogu danych aplikacji (`%APPDATA%\nonekno\data`).
Jako folder sejfu można wskazać dowolny folder lokalny albo zamontowany udział NAS (np. `\\nas\share\sejf` lub `Z:\sejf`).

### Kontener (chmura, NAS)

```sh
docker compose up -d --build
# → http://localhost:8787
```

- `/data` przechowuje profile (ich konfiguracja jest zaszyfrowana), a `/vaults` jest miejscem na sejfy. W kontenerze ścieżką sejfu jest np. `/vaults/moj-sejf`.
- Przeglądarka udostępnia WebCrypto i Service Workery tylko na **HTTPS** albo na `localhost`. Przy dostępie z sieci trzeba więc postawić przed kontenerem reverse proxy z TLS, np. Caddy: `caddy reverse-proxy --from sejf.example.com --to localhost:8787`.
- Przy wystawieniu do internetu warto ustawić `NONEKNO_BASIC_AUTH=user:długie-hasło`. Taka dodatkowa bramka chroni listę profili przed atakiem słownikowym offline na zaszyfrowane konfiguracje.

### Gotowy obraz z GitHuba

Workflow `.github/workflows/docker.yml` przy każdym pushu na `main` i przy tagu `v*` uruchamia testy, a potem buduje obraz dla `linux/amd64` i `linux/arm64` (pasuje do NAS-ów x86 i ARM, np. QNAP) i publikuje go w GitHub Container Registry:

```sh
docker pull ghcr.io/<właściciel>/<repo>:main      # najnowszy z main
docker pull ghcr.io/<właściciel>/<repo>:latest    # ostatni tag v*
```

Nowe pakiety GHCR są domyślnie prywatne. Żeby pobierać obraz bez logowania, zmień widoczność pakietu w ustawieniach na GitHubie (Packages → Package settings).

### NAS przez SMB (QNAP, Synology, Windows, Samba)

W formularzu profilu wybierz **NAS / network share (SMB)** i podaj dane jak przy „Mapuj dysk sieciowy” w Windows:

- folder sieciowy: `\\nas\udział\sejf` (lub `smb://nas:445/udział/sejf`), brakujący folder zostanie utworzony,
- nazwa użytkownika i hasło do NAS, a w razie potrzeby domena lub grupa robocza.

Aplikacja łączy się z NAS-em sama, przez wbudowanego klienta SMB 2/3 (NTLMv2, szyfrowanie SMB3, gdy NAS je oferuje). Nie trzeba niczego montować w systemie ani podpinać wolumenu do kontenera, więc działa to także w Container Station na QNAP-ie.

Dane logowania do NAS są zapisane tylko w zaszyfrowanym profilu. Serwer dostaje je po odblokowaniu i trzyma w pamięci do końca sesji. Duże pliki są składane w `.nk-tmp` na samym NAS-ie i na koniec przenoszone na miejsce przez zmianę nazwy, bez kopiowania przez kontener.

Test z prawdziwą Sambą: `NK_SMB_TEST='smb://127.0.0.1:1445/vault|user|pass' npm test`, a pełny test UI: `E2E_SMB='smb://127.0.0.1:1445/vault|user|pass|<kontener>:/shares/vault' npm run test:e2e` (instrukcja w `test/smb.test.ts`).

### Tryb deweloperski

```sh
npm run dev          # serwer :8787 + Vite :5173 (otwórz http://localhost:5173)
npm test             # testy kryptografii i serwera
npm run test:e2e     # pełny test UI w Chromium (Electron); LARGE_MB=1024 dokłada test pliku 1 GB
```

## Zmienne środowiskowe serwera

| zmienna | domyślnie | znaczenie |
|---|---|---|
| `HOST` / `PORT` | `127.0.0.1` / `8787` | adres nasłuchu |
| `NONEKNO_DATA_DIR` | `./data` | katalog profili |
| `NONEKNO_LOCAL_ROOTS` | brak (bez ograniczeń) | dozwolone katalogi sejfów, rozdzielone `;` (Windows) lub `:` (inne systemy) |
| `NONEKNO_BASIC_AUTH` | brak | `user:hasło`: HTTP Basic przed całą aplikacją |
| `NONEKNO_ALLOWED_HOSTS` | loopback przy `HOST` = loopback | dozwolone nagłówki `Host` (ochrona przed DNS rebinding) |

## Architektura

```
przeglądarka / okno Electrona
  React UI ─ crypto.ts (AES-256-GCM, Argon2id, HKDF) ─ vault.ts (indeks, wgrywanie porcjami)
  sw.js: deszyfrowanie strumieniowe z obsługą HTTP Range (/__nk/stream/…)
        │ tylko szyfrogram + zaszyfrowane profile
serwer Node (Express)
  /api/profiles   zaszyfrowane profile; zmiany wymagają tokenu wyprowadzonego z hasła
  /api/mounts     sesje backendu w pamięci, wygasają bez heartbeatu
  /api/m/:mount   obiekty (GET z Range, PUT, DELETE) i wgrywanie w częściach z wznowieniem
  backends/       interfejs Backend: `local` (folder), `smb` (NAS przez SMB 2/3); S3, WebDAV, Dropbox i GDrive dojdą jako kolejne adaptery
```

Szczegóły formatu i kluczy opisuje [docs/FORMAT.md](docs/FORMAT.md).

## Model bezpieczeństwa: co chroni, a co nie

- Magazyn i serwer znają tylko szyfrogram, liczbę obiektów i ich przybliżone rozmiary. Nie znają nazw, struktury folderów, typów plików ani treści.
- Serwer zna konfigurację backendu (ścieżkę, a w przyszłości dane logowania do S3 itp.), ale tylko w pamięci i tylko w trakcie sesji. Klucza sejfu nie zna nigdy.
- Siła ochrony zależy od hasła. Argon2id (64 MB) spowalnia zgadywanie, ale nie zastąpi dobrego hasła. **Hasła nie da się odzyskać.**
- Aplikacja zakłada jednego piszącego naraz. Dwa okna zmieniające ten sam sejf jednocześnie mogą nadpisać sobie indeks, choć poprzednia wersja zostaje w `index.bak.nkv`.

## Plan

- [ ] szyfrowane miniatury (obrazy i wideo)
- [ ] backendy: S3 i zgodne, WebDAV, Dropbox, Google Drive
- [ ] instalator desktopowy (electron-builder)
- [ ] scalanie równoległych zmian indeksu
