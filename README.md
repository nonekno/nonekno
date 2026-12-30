# NØNEKNØ

> The name **NØNEKNØ** (*nonekno*) comes from **No One Knows**. No one but you knows what is in the vault: not the server, not the storage provider, not anyone with access to the NAS. All they see are encrypted blobs with random names.

A web app for storing and browsing **encrypted** files (text, images, audio, video) on ordinary storage: a local folder, a NAS share accessed directly over SMB, S3-compatible object storage or a WebDAV folder (Nextcloud and others), with Dropbox and Google Drive planned.

- Files are encrypted **in the browser**, on the fly and in chunks. Unencrypted content never leaves your computer.
- The storage shows no file names or folder structure, only random identifiers.
- Opened files are decrypted as a stream by a Service Worker: video and audio can be seeked, and a multi-gigabyte file is never loaded into memory whole.
- Images and videos get thumbnails, and videos a storyboard for the timeline hover preview. Both are made in the browser at upload time and stored encrypted like any other file. Older files get theirs in the background.
- Video player with YouTube-style controls: frame preview when hovering the timeline, click the left / right part of the picture to skip 10 s back / forward, the middle to play / pause, keys Space/K, ←/→, J/L, M, F.
- The address names the open folder, the selected item and the open file, so Back / Forward, reloads and links work. Folders and files can be opened in a new tab (middle click or the context menu); the new tab asks for the password.
- Files and folders can carry tags (encrypted too).
- A profile (account) has a password and exactly one vault. All keys live only in memory, so closing the window locks the vault.

## Quick start (one command)

```sh
docker run -d --name nonekno --restart unless-stopped \
  -p 127.0.0.1:8787:8787 -v nonekno-data:/data \
  ghcr.io/nonekno/nonekno:latest
```

Open http://localhost:8787, create a profile, choose **NAS / network share (SMB)** (or a local folder, see below) and you're done. Profiles are kept in the `nonekno-data` volume; the files themselves stay encrypted in your storage. Update with `docker pull ghcr.io/nonekno/nonekno:latest`, then remove and re-run the container.

Useful additions to the command:

- `-e NONEKNO_IDLE_TIMEOUT=30`: auto-lock after 30 minutes without activity (default 15, `-1` = never),
- `-v /path/on/host:/vaults`: a host folder for vaults on local disk (vault path in the app: `/vaults/my-vault`),
- `-e NONEKNO_BASIC_AUTH=user:long-password`: an extra password prompt in front of the app.

The browser only allows the app's cryptography on `localhost` or over **HTTPS**. To use it from other devices (e.g. the container runs on a NAS), publish the port on the network (`-p 8787:8787`) and put a TLS reverse proxy in front of it — see [Container](#container-cloud-nas).

On a NAS or server reachable from other devices, add the password prompt in front of the app:

```sh
docker run -d --name nonekno --restart unless-stopped \
  -p 8787:8787 -v nonekno-data:/data \
  -e NONEKNO_BASIC_AUTH='user:long-password' \
  ghcr.io/nonekno/nonekno:latest
```

The browser asks for this user and password before showing anything, even the profile list, so nobody else can download the encrypted profiles to guess passwords offline. Keep the single quotes (special characters in the password are then safe); the user is everything before the first `:`. Basic auth sends the password with every request, so expose the app **only through HTTPS**.

## Running

### Desktop (Windows/macOS/Linux, Electron)

```sh
npm install
npm run desktop
```

The window uses an in-memory browser session: nothing is written to disk, and it disappears with the window. Profiles are stored in the app data directory (`%APPDATA%\nonekno\data`).
The vault folder can be any local folder or a mounted NAS share (e.g. `\\nas\share\vault` or `Z:\vault`).

### Container (cloud, NAS)

```sh
docker compose up -d --build
# → http://localhost:8787
```

- `/data` holds the profiles (their configuration is encrypted); `/vaults` is a place for vaults on local volumes. Inside the container a vault path looks like `/vaults/my-vault`. For a NAS you don't need a volume at all — use the SMB option below.
- Browsers expose WebCrypto and Service Workers only over **HTTPS** or on `localhost`. For network access, put a TLS reverse proxy in front of the container, e.g. Caddy: `caddy reverse-proxy --from vault.example.com --to localhost:8787`.
- When exposed to the internet, set `NONEKNO_BASIC_AUTH=user:long-password`. This extra gate keeps the profile list away from offline dictionary attacks on the encrypted configurations.

### Prebuilt image from GitHub

The `.github/workflows/docker.yml` workflow runs the tests on every push to `main` and on every `v*` tag, then builds an image for `linux/amd64` and `linux/arm64` (fits x86 and ARM NAS devices such as QNAP) and publishes it to the GitHub Container Registry:

```sh
docker pull ghcr.io/nonekno/nonekno:latest    # newest build of main
docker pull ghcr.io/nonekno/nonekno:0.1.0     # a release (git tag v0.1.0)
```

New GHCR packages are private by default. To pull the image without logging in, change the package visibility on GitHub (Packages → Package settings).

### NAS over SMB (QNAP, Synology, Windows, Samba)

In the profile form choose **NAS / network share (SMB)** and enter the same details as for "Map network drive" in Windows:

- network folder: `\\nas\share\vault` (or `smb://nas:445/share/vault`); a missing folder is created,
- NAS username and password, plus a domain or workgroup if needed.

The app connects to the NAS itself through a built-in SMB 2/3 client (NTLMv2, SMB3 encryption when the NAS offers it). Nothing has to be mounted in the OS or attached to the container as a volume, so it also works in QNAP Container Station.

The NAS credentials are stored only inside the encrypted profile. The server receives them after you unlock and keeps them in memory for the session. Large files are assembled in `.nk-tmp` on the NAS itself and moved into place by a rename at the end, without being copied through the container.

Testing against a real Samba: `NK_SMB_TEST='smb://127.0.0.1:1445/vault|user|pass' npm test`, and the full UI test: `E2E_SMB='smb://127.0.0.1:1445/vault|user|pass|<container>:/shares/vault' npm run test:e2e` (instructions in `test/smb.test.ts`).

### S3 and compatible (Amazon S3, Backblaze B2, Cloudflare R2, Wasabi, MinIO, Garage, NAS object storage)

In the profile form choose **S3 or compatible** and enter:

- endpoint: the service's S3 address, e.g. `https://s3.eu-central-003.backblazeb2.com`; leave it empty for Amazon S3 (then set the region under *Advanced*, e.g. `eu-central-1`; Cloudflare R2 uses `auto`),
- bucket (it must exist) and optionally a folder inside it, so one bucket can hold several vaults,
- access key ID and secret key; best a key limited to this one bucket.

Requests are signed with AWS Signature V4 by the app itself, without the AWS SDK. Large files go up as an S3 multipart upload straight to their final key: each 8 MiB part from the browser becomes one S3 part, nothing is staged on the server, and the object appears only once complete. A multipart upload interrupted by a server crash stays in the bucket until removed; a lifecycle rule "abort incomplete multipart uploads after 1 day" cleans them up.

Testing against MinIO: `NK_S3_TEST='http://127.0.0.1:9100|user|pass' npm test` (instructions in `test/s3.test.ts`).

### WebDAV (Nextcloud, ownCloud, Hetzner Storage Box, Synology / QNAP WebDAV, Apache)

In the profile form choose **WebDAV** and enter the address of the vault folder and the login:

- Nextcloud / ownCloud: `https://cloud.example.com/remote.php/dav/files/<user>/vault`, with an app password (Settings → Security),
- Hetzner Storage Box: `https://<user>.your-storagebox.de/vault`,
- a NAS: its WebDAV address, e.g. `https://nas.local:5006/home/vault` on Synology.

A missing vault folder is created if the folder above it exists. Every write goes to `.nk-tmp` first and is moved into place, so an interrupted write never leaves a half-written file. Large files are collected in a temp file on the server and then sent with a known length (many WebDAV servers refuse streamed uploads). Use https: the login goes with every request.

Testing: `NK_WEBDAV_TEST='http://127.0.0.1:9200|user|pass' npm test` (instructions in `test/webdav.test.ts`). The full UI test runs against any of the backends: see the top of `test/e2e.cjs` (`E2E_SMB`, `E2E_WEBDAV`, `E2E_S3`).

### Development

```sh
npm run dev          # server :8787 + Vite :5173 (open http://localhost:5173)
npm test             # crypto and server tests
npm run test:e2e     # full UI test in Chromium (Electron); LARGE_MB=1024 adds a 1 GB file test
```

## Decrypting a whole vault offline

To get everything out of a vault without the app (export, migration, or just peace of mind), decrypt it into a plain folder tree:

```sh
git clone https://github.com/nonekno/nonekno.git && cd nonekno
npm install
npm run decrypt -- /path/to/vault /path/to/output
```

- The password is asked for (hidden), or taken from `NONEKNO_PASSWORD`.
- The vault must be reachable as a folder (local disk, a mounted NAS share, a copy).
- Folders, names and modification times are restored. Names that aren't valid on the current OS are adjusted, and duplicates get ` (2)`, ` (3)`…
- Files already present in the output with the right size are skipped, so an interrupted run can just be started again.
- Nothing is sent anywhere: the tool reads the vault folder and writes the output, using the same crypto code as the app.

## Server environment variables

| variable | default | meaning |
|---|---|---|
| `HOST` / `PORT` | `127.0.0.1` / `8787` | listen address |
| `NONEKNO_DATA_DIR` | `./data` | profile directory |
| `NONEKNO_LOCAL_ROOTS` | none (unrestricted) | allowed vault directories for the local backend, separated by `;` (Windows) or `:` (other systems) |
| `NONEKNO_BASIC_AUTH` | none | `user:password`: HTTP Basic in front of the whole app |
| `NONEKNO_IDLE_TIMEOUT` | `15` | auto-lock after this many minutes without user activity (pointer, keyboard; playing media and running uploads count as activity); `-1` = never |
| `NONEKNO_ALLOWED_HOSTS` | loopback when `HOST` is loopback | allowed `Host` headers (DNS rebinding protection) |

## Architecture

```
browser / Electron window
  React UI ─ crypto.ts (AES-256-GCM, Argon2id, HKDF) ─ vault.ts (index, chunked uploads)
  sw.js: streaming decryption with HTTP Range support (/__nk/stream/…)
        │ ciphertext + encrypted profiles only
Node server (Express)
  /api/profiles   encrypted profiles; changes require a token derived from the password
  /api/mounts     in-memory backend sessions, expire without a heartbeat
  /api/m/:mount   objects (GET with Range, PUT, DELETE) and resumable chunked uploads
  backends/       Backend interface: `local` (folder), `smb` (NAS over SMB 2/3), `s3` (S3 and compatible), `webdav`; Dropbox and GDrive will be further adapters
```

The file format and key hierarchy are described in [docs/FORMAT.md](docs/FORMAT.md).

## Security model: what it protects and what it doesn't

- Storage and server see only ciphertext, the number of objects and their approximate sizes. They don't know names, folder structure, file types or content.
- The server knows the backend configuration (path, NAS, S3 or WebDAV credentials), but only in memory and only during a session. It never knows the vault key.
- Protection is only as strong as the password. Argon2id (64 MB) slows down guessing but doesn't replace a good password. **The password cannot be recovered.**
- Several windows (or devices) can use one vault at once. Before every index write the app checks whether someone else saved in the meantime and merges per entry: changes to different items are all kept, a deletion wins over an edit, and for the same item edited on both sides the later write wins. Windows of one browser also take turns writing and refresh each other at once; other devices' changes appear when the window comes back to the front. Two devices writing in the very same instant can still lose one change; the previous index version stays in `index.bak.nkv`.

## Roadmap

- [x] backend: S3 and compatible
- [x] backend: WebDAV
- [ ] backends: Dropbox, Google Drive
- [ ] desktop installer (electron-builder)
