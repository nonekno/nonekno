/**
 * Minimal i18n: flat dictionaries, {param} interpolation and plural forms.
 * English is the default; the choice is remembered in localStorage.
 * Add a language by adding a dictionary with the same keys to `DICTS`.
 */
import { useSyncExternalStore } from 'react';

type Plural = { one: string; few?: string; many?: string; other: string };
type Dict = Record<string, string | Plural>;

const en = {
  // app
  'app.starting': 'Starting…',
  'app.cannotStart': 'Cannot start',
  'app.insecure': 'The app needs a secure connection (HTTPS or localhost) — without it the browser does not provide cryptography.',
  'app.sessionExpired': 'Your session expired. Please sign in again.',
  'app.idleLocked': 'The vault was locked after a period of inactivity.',
  'app.language': 'Language',

  // login
  'login.loading': 'Loading…',
  'login.password': 'Password',
  'login.unlock': 'Unlock',
  'login.unlocking': 'Decrypting…',
  'login.newProfile': '+ New profile',
  'login.back': '← Back to profiles',
  'create.title': 'New profile',
  'create.name': 'Profile name',
  'create.defaultName': 'Default',
  'create.password': 'Password',
  'create.password2': 'Repeat password',
  'create.passwordHint': 'The password cannot be recovered. Without it nobody — including you — can decrypt the vault.',
  'create.existingOther': 'I am attaching an existing vault that has a different password',
  'create.existingPassword': 'Current vault password',
  'create.existingHint': 'The vault will be switched to this profile’s password.',
  'create.submit': 'Create profile',
  'create.submitting': 'Creating vault…',
  'create.errName': 'Enter a profile name',
  'create.errPasswordLen': 'The password must be at least 8 characters long',
  'create.errPasswordMatch': 'The passwords do not match',
  'create.errPath': 'Choose the vault folder',

  // backend fields
  'backend.storage': 'Storage',
  'backend.local': 'Local folder',
  'backend.soon': '{name} (coming soon)',
  'backend.smb': 'NAS / network share (SMB)',
  'backend.smbAddress': 'Network folder',
  'backend.smbAddressHint': 'Like “Map network drive” in Windows: \\\\server\\share\\folder. The folder is created if it does not exist.',
  'backend.smbUser': 'Username',
  'backend.smbPassword': 'Password',
  'backend.smbDomain': 'Domain / workgroup (optional)',
  'backend.smbAdvanced': 'Advanced',
  'backend.smbSecurity': 'NAS credentials are stored only inside the encrypted profile. The server gets them after you unlock and keeps them in memory for the session. No OS mount or container volume is needed.',
  'backend.errAddress': 'Enter the network folder, e.g. \\\\nas\\share\\vault',
  'backend.errUser': 'Enter the NAS username',
  'set.user': 'User',
  'srv.smbAddress': 'The address must look like \\\\server\\share\\folder',
  'srv.smbAuth': 'Wrong NAS username or password',
  'srv.smbShare': 'The share “{share}” does not exist on the NAS',
  'srv.smbAccess': 'Access denied — check the user’s permissions on the share',
  'srv.smbConnect': 'Cannot connect to {host} ({reason}). Check the address and that SMB is enabled on the NAS.',
  'backend.folder': 'Vault folder',
  'backend.browse': 'Browse…',
  'backend.example': 'e.g. {path}',
  'backend.linuxWarn': 'The server runs on Linux (e.g. in a container), so it cannot see Windows drives (C:, E:…).',
  'backend.linuxRoots': ' Only folders inside {roots} are available. Volumes are mounted in docker-compose.yml.',
  'backend.linuxNoRoots': ' Enter a path visible to the server.',
  'backend.hint': 'An empty or missing folder: a new vault is created. A folder with an existing vault: the vault is attached.',

  // browser
  'nav.vault': 'Vault',
  'nav.home': 'Go to the top folder of the vault',
  'search.label': 'Search',
  'search.placeholder': 'Search…  [tag] [tag2] name',
  'search.clear': 'Clear search (Esc)',
  'search.results': { one: '{n} result', other: '{n} results' },
  'search.none': 'Nothing matches the search',
  'search.tagToggle': 'Filter by “{tag}” (click again to remove)',
  'search.untaggedToggle': 'Files without tags: ![*] in the search (click again to remove)',
  'side.untagged': 'No tags',
  'search.tagsHint': 'Click a tag to add it to the search; several tags show files with any of them.',
  'top.refresh': 'Refresh',
  'top.settings': 'Settings',
  'player.play': 'Play (K)',
  'player.pause': 'Pause (K)',
  'player.back': 'Back {n} s (J)',
  'player.forward': 'Forward {n} s (L)',
  'player.mute': 'Mute (M)',
  'player.unmute': 'Unmute (M)',
  'player.volume': 'Volume',
  'player.fullscreen': 'Fullscreen (F)',
  'player.exitFullscreen': 'Exit fullscreen (F)',
  'player.seek': 'Seek',
  'player.seconds': '{n} s',
  'side.duration': 'Length',
  'side.reads': 'Reads',
  'side.uploadName': 'Uploaded as',
  'side.copy': 'Copy',
  'side.copied': 'Copied',
  'side.md5Compute': 'Compute',
  'side.md5Computing': 'Computing…',
  'side.md5ComputeTitle': 'Read the file (decrypting it here) and remember its checksum',
  'top.logout': 'Lock',
  'top.files': { one: '{n} file', other: '{n} files' },
  'top.folders': { one: '{n} folder', other: '{n} folders' },
  'tb.newFolder': 'New folder',
  'tb.uploadFolder': 'Upload folder',
  'tb.uploadFiles': 'Upload files',
  'tb.grid': 'Grid',
  'tb.list': 'List',
  'tb.details': 'Details panel',
  'browser.dismiss': '(click to dismiss)',
  'browser.empty': 'This folder is empty',
  'browser.emptyHint': 'Drop files or folders here, or use “Upload files”. Files are encrypted on this computer before they reach the storage.',
  'browser.items': { one: '{n} item', other: '{n} items' },
  'col.name': 'Name',
  'col.size': 'Size',
  'col.modified': 'Modified',
  'col.tags': 'Tags',

  // sidebar
  'side.details': 'Details',
  'side.selected': 'Selected: {n}',
  'side.deselect': 'Deselect (Esc)',
  'side.hide': 'Hide panel',
  'side.type': 'Type',
  'side.size': 'Size',
  'side.contents': 'Contents',
  'side.modified': 'Modified',
  'side.location': 'Location',
  'side.files': 'Files',
  'side.folders': 'Folders',
  'side.totalSize': 'Total size',
  'side.open': 'Open',
  'side.download': 'Download',
  'side.downloadTitle': 'Download the decrypted file',
  'side.rename': 'Rename',
  'side.move': 'Move',
  'side.delete': 'Delete',
  'side.tags': 'Tags',
  'side.tagsCommon': 'Tags (shared by all selected)',
  'side.addTag': 'Add a tag…',
  'side.addTagHint': 'Enter adds the tag (several: separate them with commas); ↓ and Tab pick a suggestion. Click a tag to see everything with it.',
  'side.removeTag': 'Remove tag {tag}',
  'side.noTags': 'No tags yet',
  'side.thisFolder': 'This folder',
  'side.allTags': 'Tags in the vault',
  'side.hintSelect': 'Select a file or folder to see its details and actions. Ctrl/Shift+click selects several.',
  'kind.folder': 'Folder',
  'kind.image': 'Image',
  'kind.video': 'Video',
  'kind.audio': 'Audio',
  'kind.text': 'Text',
  'kind.pdf': 'PDF',
  'kind.other': 'File',

  // viewer
  'viewer.download': 'Download',
  'viewer.close': 'Close (Esc)',
  'viewer.prev': 'Previous (←)',
  'viewer.next': 'Next (→)',
  'viewer.decrypting': 'Decrypting…',
  'viewer.truncated': 'Showing the first 5 MB of the file.',
  'viewer.cannotPlay': 'The browser cannot play this format.',
  'viewer.noPreview': 'Preview is not available for this file type.',
  'viewer.downloadDecrypted': 'Download the decrypted file',

  // dialogs
  'dlg.cancel': 'Cancel',
  'dlg.newFolder': 'New folder',
  'dlg.folderName': 'Folder name',
  'dlg.create': 'Create',
  'dlg.rename': 'Rename',
  'dlg.newName': 'New name',
  'dlg.save': 'Save',
  'dlg.moveTitle': 'Move ({n})',
  'dlg.moveHere': 'Move here',
  'dlg.deleteTitle': 'Delete?',
  'dlg.deleteOne': '“{name}” will be permanently deleted.',
  'dlg.deleteFolder': '“{name}” will be permanently deleted together with its contents.',
  'dlg.deleteMany': { one: '{n} item will be permanently deleted (folders with their contents).', other: '{n} items will be permanently deleted (folders with their contents).' },
  'dlg.delete': 'Delete',

  // uploads
  'up.working': 'Encrypting and uploading: {n}',
  'up.errors': 'Errors: {n}',
  'up.allDone': 'All uploaded',
  'up.clear': 'Clear',
  'up.progress': '{pct}% of {size}',
  'up.queued': 'queued · {size}',
  'up.cancelled': 'cancelled',
  'up.error': 'error: {msg}',
  'up.cancel': 'Cancel',
  'up.reveal': 'Show {name} in its folder',
  'up.retry': 'Retry',

  // settings
  'set.title': 'Profile settings',
  'set.tabInfo': 'About',
  'set.tabPassword': 'Password',
  'set.tabLocation': 'Vault location',
  'set.tabLanguage': 'Language',
  'set.tabDelete': 'Delete profile',
  'set.profile': 'Profile',
  'set.created': 'Created',
  'set.storage': 'Storage',
  'set.location': 'Location',
  'set.vaultId': 'Vault ID',
  'set.encryption': 'Encryption',
  'set.encryptionValue': 'AES-256-GCM (64 KB chunks), key from password: Argon2id (64 MB, 3 iterations)',
  'set.currentPassword': 'Current password',
  'set.newPassword': 'New password',
  'set.newPassword2': 'Repeat the new password',
  'set.passwordHint': 'Only the wrapping of the vault key changes — files are not re-encrypted, so this is instant regardless of vault size.',
  'set.passwordChanged': 'Password changed for the profile and the vault.',
  'set.changePassword': 'Change password',
  'set.changing': 'Changing…',
  'set.locationHint': 'Use this when the vault has moved (e.g. a new NAS path or drive letter). The same vault must be at the new path.',
  'set.saveLocation': 'Save location',
  'set.checking': 'Checking…',
  'set.deleteText': 'Deletes the profile {name} from this app. The encrypted vault in the storage is left untouched — you can attach it to a new profile later using its password.',
  'set.deleteConfirm': 'Type the profile name to confirm',
  'set.deleteButton': 'Delete profile',
  'set.languageHint': 'The language is stored on this device.',
  'set.tabAppearance': 'Appearance',
  'appearance.mode': 'Mode',
  'appearance.system': 'System',
  'appearance.light': 'Light',
  'appearance.dark': 'Dark',
  'appearance.toggle': 'Switch light / dark mode',
  'appearance.theme': 'Theme',
  'appearance.default': 'default',
  'appearance.custom': 'Custom',
  'appearance.colors': 'Theme colors',
  'appearance.role.light': 'Light',
  'appearance.role.mid': 'Secondary',
  'appearance.role.accent': 'Accent',
  'appearance.role.dark': 'Dark',
  'appearance.hint': 'A theme is four colors; everything else (panels, lines, text) is derived from them for light and dark mode, with contrast adjusted automatically. Editing a color switches to the custom theme.',
  'appearance.stored': 'Appearance and language are stored on this device.',

  // errors (client)
  'err.wrongPassword': 'Wrong password',
  'err.currentPassword': 'The current password is incorrect',
  'err.vaultExists': 'There is already a vault in this location',
  'err.noVault': 'There is no vault in this location',
  'err.vaultPassword': 'The password does not match the vault in this location',
  'err.vaultFormat': 'Unknown vault format',
  'err.vaultNotFound': 'No vault was found in the configured location',
  'err.otherVault': 'This location holds a different vault than the one saved in the profile',
  'err.index': 'Cannot read the vault index (damaged or wrong key)',
  'err.nameExists': '“{name}” already exists',
  'err.moveIntoSelf': 'Cannot move “{name}” into its own subfolder',
  'err.notFile': 'This is not a file',
  'err.read': 'Reading failed ({status})',
  'err.nameEmpty': 'The name cannot be empty',
  'err.nameLong': 'The name is too long',
  'err.nameSlash': 'The name cannot contain / or \\',
  'err.nameBad': 'This name is not allowed',
  'err.tagLong': 'A tag can have at most 48 characters',
  'err.noSW': 'This browser does not support Service Workers',
  'err.swControl': 'The Service Worker did not take control — reload the window',
  // errors (server codes)
  'srv.windowsPathOnLinux': 'The server runs on Linux (e.g. in a Docker container) and cannot see Windows drives such as {drive}. Mount the folder as a container volume and enter the path inside the container.{where}',
  'srv.pathNotAbsolute': 'The folder path must be absolute.{where}',
  'srv.pathNotAllowed': 'The folder is outside the allowed locations.{where}',
  'srv.where': ' Available locations: {roots}',
  'srv.notDirectory': 'The path is not a folder',
  'srv.cannotCreate': 'Cannot create the folder: {reason}',
  'srv.sessionExpired': 'Your session expired — please sign in again',
  'srv.profileExists': 'The profile already exists',
  'srv.profileNameExists': 'A profile with this name already exists',
  'srv.profileNotFound': 'The profile does not exist',
  'srv.profileForbidden': 'Not allowed to change this profile',
  'srv.profileConflict': 'The profile was changed in the meantime',
  'srv.server': 'Server error',
} satisfies Dict;

export type Key = keyof typeof en;

const pl: Record<Key, string | Plural> = {
  'app.starting': 'Uruchamianie…',
  'app.cannotStart': 'Nie można uruchomić',
  'app.insecure': 'Aplikacja wymaga bezpiecznego połączenia (HTTPS lub localhost) — bez niego przeglądarka nie udostępnia kryptografii.',
  'app.sessionExpired': 'Sesja wygasła. Zaloguj się ponownie.',
  'app.idleLocked': 'Sejf został zablokowany po okresie bezczynności.',
  'app.language': 'Język',

  'login.loading': 'Wczytywanie…',
  'login.password': 'Hasło',
  'login.unlock': 'Odblokuj',
  'login.unlocking': 'Odszyfrowywanie…',
  'login.newProfile': '+ Nowy profil',
  'login.back': '← Wróć do listy profili',
  'create.title': 'Nowy profil',
  'create.name': 'Nazwa profilu',
  'create.defaultName': 'Default',
  'create.password': 'Hasło',
  'create.password2': 'Powtórz hasło',
  'create.passwordHint': 'Hasła nie da się odzyskać. Bez niego zawartości sejfu nie odszyfruje nikt, także Ty.',
  'create.existingOther': 'Podpinam istniejący sejf z innym hasłem',
  'create.existingPassword': 'Obecne hasło sejfu',
  'create.existingHint': 'Sejf zostanie przełączony na hasło tego profilu.',
  'create.submit': 'Utwórz profil',
  'create.submitting': 'Tworzenie sejfu…',
  'create.errName': 'Podaj nazwę profilu',
  'create.errPasswordLen': 'Hasło musi mieć co najmniej 8 znaków',
  'create.errPasswordMatch': 'Hasła się różnią',
  'create.errPath': 'Wskaż folder sejfu',

  'backend.storage': 'Magazyn',
  'backend.local': 'Folder lokalny',
  'backend.soon': '{name} (wkrótce)',
  'backend.smb': 'NAS / udział sieciowy (SMB)',
  'backend.smbAddress': 'Folder sieciowy',
  'backend.smbAddressHint': 'Jak przy „Mapuj dysk sieciowy” w Windows: \\\\serwer\\udział\\folder. Folder zostanie utworzony, jeśli nie istnieje.',
  'backend.smbUser': 'Nazwa użytkownika',
  'backend.smbPassword': 'Hasło',
  'backend.smbDomain': 'Domena / grupa robocza (opcjonalnie)',
  'backend.smbAdvanced': 'Zaawansowane',
  'backend.smbSecurity': 'Dane logowania do NAS są zapisane tylko w zaszyfrowanym profilu. Serwer dostaje je po odblokowaniu i trzyma w pamięci na czas sesji. Nie trzeba montować udziału w systemie ani wolumenu w kontenerze.',
  'backend.errAddress': 'Podaj folder sieciowy, np. \\\\nas\\udział\\sejf',
  'backend.errUser': 'Podaj nazwę użytkownika NAS',
  'set.user': 'Użytkownik',
  'srv.smbAddress': 'Adres musi mieć postać \\\\serwer\\udział\\folder',
  'srv.smbAuth': 'Nieprawidłowa nazwa użytkownika lub hasło do NAS',
  'srv.smbShare': 'Udział „{share}” nie istnieje na NAS',
  'srv.smbAccess': 'Brak dostępu — sprawdź uprawnienia użytkownika do udziału',
  'srv.smbConnect': 'Nie można połączyć się z {host} ({reason}). Sprawdź adres i czy SMB jest włączone na NAS.',
  'backend.folder': 'Folder sejfu',
  'backend.browse': 'Wybierz…',
  'backend.example': 'np. {path}',
  'backend.linuxWarn': 'Serwer działa na Linuxie (np. w kontenerze), więc nie widzi dysków Windows (C:, E:…).',
  'backend.linuxRoots': ' Dostępne są tylko foldery w: {roots}. Wolumeny montuje się w docker-compose.yml.',
  'backend.linuxNoRoots': ' Podaj ścieżkę widoczną dla serwera.',
  'backend.hint': 'Pusty lub nieistniejący folder: powstanie nowy sejf. Folder z istniejącym sejfem: sejf zostanie podpięty.',

  'nav.vault': 'Sejf',
  'nav.home': 'Przejdź do głównego folderu sejfu',
  'search.label': 'Wyszukiwanie',
  'search.placeholder': 'Szukaj…  [tag] [tag2] nazwa',
  'search.clear': 'Wyczyść wyszukiwanie (Esc)',
  'search.results': { one: '{n} wynik', few: '{n} wyniki', many: '{n} wyników', other: '{n} wyniku' },
  'search.none': 'Nic nie pasuje do wyszukiwania',
  'search.tagToggle': 'Filtruj po „{tag}” (kliknij ponownie, aby usunąć)',
  'search.untaggedToggle': 'Pliki bez tagów: ![*] w wyszukiwaniu (kliknij ponownie, aby usunąć)',
  'side.untagged': 'Bez tagów',
  'search.tagsHint': 'Kliknij tag, aby dodać go do wyszukiwania; kilka tagów pokazuje pliki z którymkolwiek z nich.',
  'top.refresh': 'Odśwież',
  'top.settings': 'Ustawienia',
  'player.play': 'Odtwórz (K)',
  'player.pause': 'Pauza (K)',
  'player.back': 'Wstecz o {n} s (J)',
  'player.forward': 'Naprzód o {n} s (L)',
  'player.mute': 'Wycisz (M)',
  'player.unmute': 'Włącz dźwięk (M)',
  'player.volume': 'Głośność',
  'player.fullscreen': 'Pełny ekran (F)',
  'player.exitFullscreen': 'Zamknij pełny ekran (F)',
  'player.seek': 'Przewijanie',
  'player.seconds': '{n} s',
  'side.duration': 'Długość',
  'side.reads': 'Odczyty',
  'side.uploadName': 'Nazwa przy wgraniu',
  'side.copy': 'Kopiuj',
  'side.copied': 'Skopiowano',
  'side.md5Compute': 'Oblicz',
  'side.md5Computing': 'Liczę…',
  'side.md5ComputeTitle': 'Odczytaj plik (odszyfrowując go tutaj) i zapamiętaj sumę kontrolną',
  'top.logout': 'Zablokuj',
  'top.files': { one: '{n} plik', few: '{n} pliki', many: '{n} plików', other: '{n} pliku' },
  'top.folders': { one: '{n} folder', few: '{n} foldery', many: '{n} folderów', other: '{n} folderu' },
  'tb.newFolder': 'Nowy folder',
  'tb.uploadFolder': 'Wgraj folder',
  'tb.uploadFiles': 'Wgraj pliki',
  'tb.grid': 'Siatka',
  'tb.list': 'Lista',
  'tb.details': 'Panel szczegółów',
  'browser.dismiss': '(kliknij, aby zamknąć)',
  'browser.empty': 'Folder jest pusty',
  'browser.emptyHint': 'Przeciągnij tu pliki lub foldery albo użyj przycisku „Wgraj pliki”. Pliki są szyfrowane na tym komputerze, zanim trafią do magazynu.',
  'browser.items': { one: '{n} element', few: '{n} elementy', many: '{n} elementów', other: '{n} elementu' },
  'col.name': 'Nazwa',
  'col.size': 'Rozmiar',
  'col.modified': 'Zmieniono',
  'col.tags': 'Tagi',

  'side.details': 'Szczegóły',
  'side.selected': 'Zaznaczono: {n}',
  'side.deselect': 'Odznacz (Esc)',
  'side.hide': 'Ukryj panel',
  'side.type': 'Typ',
  'side.size': 'Rozmiar',
  'side.contents': 'Zawartość',
  'side.modified': 'Zmieniono',
  'side.location': 'Położenie',
  'side.files': 'Pliki',
  'side.folders': 'Foldery',
  'side.totalSize': 'Rozmiar plików',
  'side.open': 'Otwórz',
  'side.download': 'Pobierz',
  'side.downloadTitle': 'Pobierz odszyfrowany plik',
  'side.rename': 'Zmień nazwę',
  'side.move': 'Przenieś',
  'side.delete': 'Usuń',
  'side.tags': 'Tagi',
  'side.tagsCommon': 'Tagi (wspólne dla zaznaczonych)',
  'side.addTag': 'Dodaj tag…',
  'side.addTagHint': 'Enter dodaje tag (kilka naraz: rozdziel przecinkami); ↓ i Tab wybierają podpowiedź. Kliknij tag, aby zobaczyć wszystko, co go ma.',
  'side.removeTag': 'Usuń tag {tag}',
  'side.noTags': 'Brak tagów',
  'side.thisFolder': 'Ten folder',
  'side.allTags': 'Tagi w sejfie',
  'side.hintSelect': 'Zaznacz plik lub folder, aby zobaczyć szczegóły i akcje. Ctrl/Shift + klik zaznacza kilka.',
  'kind.folder': 'Folder',
  'kind.image': 'Obraz',
  'kind.video': 'Wideo',
  'kind.audio': 'Audio',
  'kind.text': 'Tekst',
  'kind.pdf': 'PDF',
  'kind.other': 'Plik',

  'viewer.download': 'Pobierz',
  'viewer.close': 'Zamknij (Esc)',
  'viewer.prev': 'Poprzedni (←)',
  'viewer.next': 'Następny (→)',
  'viewer.decrypting': 'Odszyfrowywanie…',
  'viewer.truncated': 'Pokazano pierwsze 5 MB pliku.',
  'viewer.cannotPlay': 'Przeglądarka nie potrafi odtworzyć tego formatu.',
  'viewer.noPreview': 'Podgląd tego typu pliku nie jest dostępny.',
  'viewer.downloadDecrypted': 'Pobierz odszyfrowany plik',

  'dlg.cancel': 'Anuluj',
  'dlg.newFolder': 'Nowy folder',
  'dlg.folderName': 'Nazwa folderu',
  'dlg.create': 'Utwórz',
  'dlg.rename': 'Zmień nazwę',
  'dlg.newName': 'Nowa nazwa',
  'dlg.save': 'Zapisz',
  'dlg.moveTitle': 'Przenieś ({n})',
  'dlg.moveHere': 'Przenieś tutaj',
  'dlg.deleteTitle': 'Usunąć?',
  'dlg.deleteOne': '„{name}” zostanie trwale usunięty.',
  'dlg.deleteFolder': '„{name}” zostanie trwale usunięty razem z zawartością.',
  'dlg.deleteMany': {
    one: '{n} element zostanie trwale usunięty (foldery razem z zawartością).',
    few: '{n} elementy zostaną trwale usunięte (foldery razem z zawartością).',
    many: '{n} elementów zostanie trwale usuniętych (foldery razem z zawartością).',
    other: '{n} elementu zostanie trwale usunięte (foldery razem z zawartością).',
  },
  'dlg.delete': 'Usuń',

  'up.working': 'Szyfrowanie i wysyłanie: {n}',
  'up.errors': 'Błędy: {n}',
  'up.allDone': 'Wysłano wszystko',
  'up.clear': 'Wyczyść',
  'up.progress': '{pct}% z {size}',
  'up.queued': 'w kolejce · {size}',
  'up.cancelled': 'anulowano',
  'up.error': 'błąd: {msg}',
  'up.cancel': 'Anuluj',
  'up.reveal': 'Pokaż {name} w jego folderze',
  'up.retry': 'Ponów',

  'set.title': 'Ustawienia profilu',
  'set.tabInfo': 'Informacje',
  'set.tabPassword': 'Hasło',
  'set.tabLocation': 'Lokalizacja sejfu',
  'set.tabLanguage': 'Język',
  'set.tabDelete': 'Usuń profil',
  'set.profile': 'Profil',
  'set.created': 'Utworzony',
  'set.storage': 'Magazyn',
  'set.location': 'Lokalizacja',
  'set.vaultId': 'ID sejfu',
  'set.encryption': 'Szyfrowanie',
  'set.encryptionValue': 'AES-256-GCM (porcje po 64 KB), klucz z hasła: Argon2id (64 MB, 3 iteracje)',
  'set.currentPassword': 'Obecne hasło',
  'set.newPassword': 'Nowe hasło',
  'set.newPassword2': 'Powtórz nowe hasło',
  'set.passwordHint': 'Zmienia się tylko opakowanie klucza sejfu. Pliki nie są szyfrowane ponownie, więc trwa to chwilę niezależnie od rozmiaru sejfu.',
  'set.passwordChanged': 'Hasło zmienione dla profilu i sejfu.',
  'set.changePassword': 'Zmień hasło',
  'set.changing': 'Zmieniam…',
  'set.locationHint': 'Użyj tego, gdy sejf został przeniesiony, np. zmieniła się ścieżka NAS albo litera dysku. Pod nową ścieżką musi być ten sam sejf.',
  'set.saveLocation': 'Zapisz lokalizację',
  'set.checking': 'Sprawdzanie…',
  'set.deleteText': 'Usuwa profil {name} z tej aplikacji. Zaszyfrowany sejf w magazynie zostaje nienaruszony. Możesz go później podpiąć do nowego profilu, podając jego hasło.',
  'set.deleteConfirm': 'Wpisz nazwę profilu, aby potwierdzić',
  'set.deleteButton': 'Usuń profil',
  'set.languageHint': 'Język jest zapamiętywany na tym urządzeniu.',
  'set.tabAppearance': 'Wygląd',
  'appearance.mode': 'Tryb',
  'appearance.system': 'Systemowy',
  'appearance.light': 'Jasny',
  'appearance.dark': 'Ciemny',
  'appearance.toggle': 'Przełącz tryb jasny / ciemny',
  'appearance.theme': 'Motyw',
  'appearance.default': 'domyślny',
  'appearance.custom': 'Własny',
  'appearance.colors': 'Kolory motywu',
  'appearance.role.light': 'Jasny',
  'appearance.role.mid': 'Pośredni',
  'appearance.role.accent': 'Akcent',
  'appearance.role.dark': 'Ciemny',
  'appearance.hint': 'Motyw to cztery kolory. Reszta (panele, linie, tekst) jest z nich wyliczana dla trybu jasnego i ciemnego, a kontrast jest dopasowywany automatycznie. Zmiana koloru przełącza na motyw własny.',
  'appearance.stored': 'Wygląd i język są zapamiętywane na tym urządzeniu.',

  'err.wrongPassword': 'Nieprawidłowe hasło',
  'err.currentPassword': 'Obecne hasło jest nieprawidłowe',
  'err.vaultExists': 'W tej lokalizacji jest już sejf',
  'err.noVault': 'W tej lokalizacji nie ma sejfu',
  'err.vaultPassword': 'Hasło nie pasuje do sejfu w tej lokalizacji',
  'err.vaultFormat': 'Nieznany format sejfu',
  'err.vaultNotFound': 'Nie znaleziono sejfu we wskazanej lokalizacji',
  'err.otherVault': 'W tej lokalizacji jest inny sejf niż zapisany w profilu',
  'err.index': 'Nie można odczytać indeksu sejfu (uszkodzony lub zły klucz)',
  'err.nameExists': '„{name}” już istnieje',
  'err.moveIntoSelf': 'Nie można przenieść „{name}” do jego własnego podfolderu',
  'err.notFile': 'To nie jest plik',
  'err.read': 'Odczyt nie powiódł się ({status})',
  'err.nameEmpty': 'Nazwa nie może być pusta',
  'err.nameLong': 'Nazwa jest za długa',
  'err.nameSlash': 'Nazwa nie może zawierać / ani \\',
  'err.nameBad': 'Niedozwolona nazwa',
  'err.tagLong': 'Tag może mieć najwyżej 48 znaków',
  'err.noSW': 'Ta przeglądarka nie obsługuje Service Workerów',
  'err.swControl': 'Service Worker nie przejął strony — odśwież okno',
  'srv.windowsPathOnLinux': 'Serwer działa na Linuxie (np. w kontenerze Docker) i nie widzi dysków Windows takich jak {drive}. Zamontuj ten folder jako wolumen kontenera i podaj ścieżkę wewnątrz kontenera.{where}',
  'srv.pathNotAbsolute': 'Ścieżka folderu musi być bezwzględna.{where}',
  'srv.pathNotAllowed': 'Folder poza dozwolonymi lokalizacjami.{where}',
  'srv.where': ' Dostępne lokalizacje: {roots}',
  'srv.notDirectory': 'Wskazana ścieżka nie jest folderem',
  'srv.cannotCreate': 'Nie można utworzyć folderu: {reason}',
  'srv.sessionExpired': 'Sesja wygasła — zaloguj się ponownie',
  'srv.profileExists': 'Profil już istnieje',
  'srv.profileNameExists': 'Profil o tej nazwie już istnieje',
  'srv.profileNotFound': 'Profil nie istnieje',
  'srv.profileForbidden': 'Brak uprawnień do profilu',
  'srv.profileConflict': 'Profil został zmieniony w międzyczasie',
  'srv.server': 'Błąd serwera',
};

export const LANGUAGES = [
  { id: 'en', label: 'English', locale: 'en-GB' },
  { id: 'pl', label: 'Polski', locale: 'pl-PL' },
] as const;
export type Lang = (typeof LANGUAGES)[number]['id'];

const DICTS: Record<Lang, Record<Key, string | Plural>> = { en, pl };

let lang: Lang = (() => {
  const saved = localStorage.getItem('nk-lang');
  return LANGUAGES.some((l) => l.id === saved) ? (saved as Lang) : 'en';
})();
document.documentElement.lang = lang;
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return lang;
}

export function setLang(l: Lang): void {
  lang = l;
  localStorage.setItem('nk-lang', l);
  document.documentElement.lang = l;
  for (const fn of listeners) fn();
}

export function locale(): string {
  return LANGUAGES.find((l) => l.id === lang)!.locale;
}

function pluralForm(n: number): keyof Plural {
  if (lang === 'pl') {
    if (n === 1) return 'one';
    if (!Number.isInteger(n)) return 'other';
    const m10 = n % 10;
    const m100 = n % 100;
    return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'few' : 'many';
  }
  return n === 1 ? 'one' : 'other';
}

export function t(key: Key, params: Record<string, string | number> = {}): string {
  const v = DICTS[lang][key] ?? en[key] ?? key;
  let s: string;
  if (typeof v === 'string') s = v;
  else {
    const n = Number(params.n ?? 0);
    s = v[pluralForm(n)] ?? v.other;
  }
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in params ? String(params[k]) : `{${k}}`));
}

/** Re-render the calling component when the language changes; returns `t`. */
export function useT(): typeof t {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => lang,
  );
  return t;
}

/** An error whose message is a translation key (translated when displayed). */
export class I18nError extends Error {
  constructor(
    public key: Key,
    public params: Record<string, string | number> = {},
  ) {
    super(key);
  }
}

/** Human-readable, translated message for any error. */
export function errorText(e: unknown): string {
  if (e instanceof I18nError) return t(e.key, e.params);
  const any = e as { code?: string; params?: Record<string, string | number>; message?: string };
  if (any?.code && `srv.${any.code}` in en) {
    const params = { ...(any.params ?? {}) };
    if (Array.isArray((params as any).roots)) {
      const roots = (params as any).roots as string[];
      params.where = roots.length ? t('srv.where', { roots: roots.join(', ') }) : '';
      params.roots = roots.join(', ');
    }
    return t(`srv.${any.code}` as Key, params);
  }
  return String(any?.message ?? e);
}
