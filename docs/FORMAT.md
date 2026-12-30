# Format sejfu nonekno (v1)

Wszystkie operacje kryptograficzne wykonuje przeglądarka (WebCrypto oraz Argon2id w WASM).
Serwer i magazyn dostają wyłącznie szyfrogram, a w nim nie ma ani nazw plików, ani struktury folderów, ani typów plików.

## Układ w magazynie

```
<folder sejfu>/
  nonekno.vault        nagłówek sejfu (JSON, jawny)
  index.nkv            zaszyfrowany indeks (NKF1)
  index.bak.nkv        poprzednia wersja indeksu (NKF1)
  d/<xx>/<id>          zaszyfrowana zawartość plików (NKF1); <id> = 128 losowych bitów (hex), <xx> = 2 pierwsze znaki
  .nk-tmp/             tymczasowe części trwającego wgrywania (tylko szyfrogram)
```

Z magazynu można się dowiedzieć tylko tego, ile jest plików i jakie mają w przybliżeniu rozmiary.

## Klucze

```
hasło ──Argon2id(salt, m=64 MiB, t=3, p=1)──► root (32 B)
          ├─HKDF-SHA256 "nonekno/vault/kek"────► KEK  ── opakowuje klucz główny sejfu (nagłówek)
profil:   ├─HKDF-SHA256 "nonekno/profile/enc"──► klucz konfiguracji profilu
          └─HKDF-SHA256 "nonekno/profile/auth"─► token autoryzacji (serwer zna tylko jego SHA-256)

klucz główny (32 B, losowy) ── opakowuje klucze plików (nagłówki NKF1)
klucz pliku (32 B, losowy, osobny dla każdego obiektu, również dla każdej wersji indeksu)
```

Sól Argon2 dla profilu jest inna niż sól dla nagłówka sejfu. Zmiana hasła przepakowuje tylko klucz główny, więc danych nie trzeba szyfrować ponownie.

## nonekno.vault

```json
{
  "format": "nonekno-vault", "version": 1,
  "id": "<32 hex>", "created": "<ISO>",
  "kdf": { "alg": "argon2id", "salt": "<b64 16 B>", "m": 65536, "t": 3, "p": 1 },
  "masterKey": { "iv": "<b64 12 B>", "ct": "<b64 AES-256-GCM(KEK, masterKey), AAD = 'nonekno/vault/<id>'>" }
}
```

## NKF1: format zaszyfrowanego obiektu

| offset | długość | pole |
|---|---|---|
| 0 | 4 | magic `NKF1` |
| 4 | 4 | rozmiar porcji jawnej `C` (uint32 BE, domyślnie 65536) |
| 8 | 12 | IV opakowania klucza pliku |
| 20 | 48 | AES-256-GCM(masterKey, fileKey) wraz z tagiem; AAD = bajty 0..7 |
| 68 | … | porcje |

Porcja *i*: `AES-256-GCM(fileKey, nonce_i, jawne[i·C … (i+1)·C))`, czyli szyfrogram i 16 B tagu.

- `nonce_i` = 7 bajtów zerowych ‖ uint32 BE *i* ‖ flaga ostatniej porcji (`0x01` dla ostatniej, w pozostałych `0x00`).
- Każda porcja poza ostatnią ma dokładnie `C` bajtów jawnych. Ostatnia ma od 0 do `C` bajtów, więc pusty plik to jedna pusta porcja.
- Flaga ostatniej porcji wykrywa ucięcie pliku na granicy porcji, a numer w nonce wykrywa przestawienie porcji.
- Rozmiar szyfrogramu: `68 + n + ceil(max(n,1)/C)·16`.
- Losowy dostęp: porcja *i* zaczyna się pod offsetem `68 + i·(C+16)`. Dzięki temu da się przewijać wideo przez HTTP Range.

## Indeks (jawna treść `index.nkv`)

```json
{
  "format": "nonekno-index", "version": 1, "updated": 1767000000000,
  "entries": {
    "<id>": { "id": "<id>", "type": "folder", "name": "Zdjęcia", "parent": null, "mtime": 0 },
    "<id>": { "id": "<id>", "type": "file", "name": "a.mp4", "parent": "<id folderu>", "mtime": 0,
              "size": 123, "mime": "video/mp4", "key": "<b64 klucz pliku>", "chunkSize": 65536,
              "tags": ["wakacje", "2025"],
              "md5": "<32 hex>", "uploadName": "a.mp4", "reads": 3,
              "duration": 754.2,
              "thumb": { "id": "<id>", "mime": "image/webp", "w": 320, "h": 180 },
              "storyboard": { "id": "<id>", "mime": "image/webp", "w": 1600, "h": 900,
                              "cols": 10, "rows": 10, "count": 100, "interval": 7.54, "fw": 160, "fh": 90 } }
  }
}
```

Pole `tags` jest opcjonalne (dowolna lista etykiet, wielkość liter nie ma znaczenia przy porównywaniu). Jak cały indeks, tagi są zaszyfrowane i nie są widoczne w magazynie.
Pozostałe pola pliku, wszystkie opcjonalne:

- `md5`: MD5 jawnej treści (hex), liczony w przeglądarce przy wgrywaniu. Dla plików wgranych wcześniej liczony na żądanie.
- `uploadName`: nazwa pliku przy wgraniu (`name` może się później zmienić).
- `reads`: ile razy plik otwarto w podglądzie lub pobrano.
Podglądy (opcjonalne, dla obrazów i wideo) powstają w przeglądarce z niezaszyfrowanego pliku, zanim cokolwiek trafi do magazynu:

- `thumb`: miniatura, najdłuższy bok 320 px (WebP, a gdy przeglądarka nie koduje WebP, to JPEG). Dla wideo to klatka z ok. 10% długości (najdalej z 30. sekundy).
- `storyboard` (tylko wideo): jeden obraz z siatką `cols` × `rows` klatek o rozmiarze `fw` × `fh`. Klatka `i` pokazuje chwilę `i × interval` s. Klatek jest najwyżej 100, a odstęp wynosi co najmniej 2 s. Służy do podglądu po najechaniu na oś czasu.
- `duration`: długość wideo w sekundach.

Oba obrazy są zwykłymi obiektami NKF1 zaszyfrowanymi pod kluczem głównym, z własnym losowym kluczem pliku w nagłówku, zapisanymi pod `d/<xx>/<id>` z losowym `id`. W magazynie nie da się ich odróżnić od innych plików. Usunięcie pliku usuwa też jego podglądy.
Pliki wgrane bez podglądów (np. przed wprowadzeniem tej funkcji) dostają je w tle przy przeglądaniu folderu, odczytywane przez deszyfrujący strumień. `previewFailed` (numer wersji generatora) oznacza, że podgląd nie dał się zrobić, np. przez nieobsługiwany kodek, więc próba nie będzie powtarzana.

Klucz pliku jest zapisany w indeksie (otwarcie pliku nie wymaga wtedy dodatkowego zapytania), a także w nagłówku pliku (do odzyskiwania).
Przed zapisem nowego indeksu poprzednia wersja trafia do `index.bak.nkv`, a lokalny backend zapisuje pliki atomowo (plik tymczasowy, potem rename).

## Profil (po stronie aplikacji lub serwera, `data/profiles/<id>.json`)

```json
{ "id": "...", "name": "jawna nazwa profilu", "created": "...", "rev": 3,
  "kdf": { ... },
  "config": { "iv": "...", "ct": "AES-256-GCM(klucz konfiguracji, JSON), AAD = 'nonekno/profile/<id>'" },
  "authHash": "sha256(token autoryzacji)" }
```

Zaszyfrowana konfiguracja zawiera `{ vault: { id, masterKey, backend: { type, path, … } } }`.
Po odblokowaniu przeglądarka przekazuje serwerowi samą konfigurację backendu. Serwer trzyma ją wyłącznie w pamięci i tylko na czas sesji (mount).
