// End-to-end test in a real Chromium (Electron), driving the built UI.
// Run: npm run build && npx electron test/e2e.cjs
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nonekno-e2e-'));
// E2E_SMB='smb://127.0.0.1:1445/vault|user|pass|container:/shares/vault' runs everything against an SMB share;
// the vault is inspected inside the Samba container with docker exec.
const smb = process.env.E2E_SMB ? (([url, user, pass, inspect]) => ({ url, user, pass, inspect }))(process.env.E2E_SMB.split('|')) : null;
const smbSub = 'e2e-' + Date.now().toString(36);
const vaultDir = smb ? null : path.join(tmp, 'vault');
const { execFileSync } = require('node:child_process');
const storage = smb
  ? (() => {
      const [container, root] = smb.inspect.split(':');
      const dir = root + '/' + smbSub;
      const sh = (cmd) => execFileSync('docker', ['exec', container, 'sh', '-c', cmd], { maxBuffer: 1 << 30 });
      return {
        list: () => sh('cd ' + dir + ' && find . -type f | sed s,^./,,').toString().split('\n').filter(Boolean),
        read: (rel) => sh('cat "' + dir + '/' + rel + '"'),
        size: (rel) => Number(sh('stat -c %s "' + dir + '/' + rel + '"').toString().trim()),
      };
    })()
  : {
      list: () => {
        const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
        return walk(vaultDir).map((f) => path.relative(vaultDir, f).split(path.sep).join('/'));
      },
      read: (rel) => fs.readFileSync(path.join(vaultDir, rel)),
      size: (rel) => fs.statSync(path.join(vaultDir, rel)).size,
    };
process.env.NONEKNO_DATA_DIR = path.join(tmp, 'data');
process.env.NONEKNO_WEB_DIR = path.join(__dirname, '..', 'dist', 'web');

const SECRET_TEXT = 'Ściśle tajne: zażółć gęślą jaźń 42';
const PASSWORD = 'correct horse battery';

function log(...a) {
  console.log('[e2e]', ...a);
}

async function main() {
  const { startServer } = await import(pathToFileURL(path.join(__dirname, '..', 'dist', 'server', 'main.js')).href);
  const { port } = await startServer({ host: '127.0.0.1', port: 0 });
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 800,
    webPreferences: { partition: 'e2e-mem', backgroundThrottling: false, contextIsolation: true, sandbox: true },
  });
  win.webContents.on('console-message', (e) => {
    const { level, message } = e;
    if (level === 'error' || level === 'warning') console.log('[page]', message);
  });
  await win.loadURL(`http://127.0.0.1:${port}`);
  const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`);

  // helpers injected into the page
  const helpers = `
    window.$q = (s) => document.querySelector(s);
    window.$click = async (text) => (await $wait(() => { const b = $btn(text); return b && !b.disabled && b; })).click();
    window.$btn = (text) => [...document.querySelectorAll('button')].find(b => b.textContent.trim().includes(text));
    window.$wait = async (fn, ms = 30000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout waiting: ' + fn); await new Promise(r => setTimeout(r, 100)); } };
    window.$set = (el, v) => { const p = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(p, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
    window.$labelInput = (text) => [...document.querySelectorAll('label')].find(l => l.textContent.includes(text))?.querySelector('input');
    window.$sha = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2,'0')).join('');
  `;
  await js(helpers);

  log('create profile');
  await js(`
    await $wait(() => $btn('Create profile'));
    $set($labelInput('Profile name'), 'Testowy');
    $set($labelInput('Password'), ${JSON.stringify(PASSWORD)});
    $set($labelInput('Repeat password'), ${JSON.stringify(PASSWORD)});
    ${smb ? `
    const sel = document.querySelector('fieldset select');
    sel.value = 'smb'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await $wait(() => $labelInput('Network folder'));
    $set($labelInput('Network folder'), ${JSON.stringify(smb.url + '/' + smbSub)});
    $set($labelInput('Username'), ${JSON.stringify(smb.user)});
    $set(document.querySelector('fieldset input[type=password]'), ${JSON.stringify(smb.pass)});
    ` : `$set($labelInput('Vault folder'), ${JSON.stringify(vaultDir)});`}
    await $click('Create profile');
    await $wait(() => $btn('Upload files') || document.querySelector('.error')?.textContent);
    if (!$btn('Upload files')) throw new Error(document.querySelector('.error').textContent);
  `);

  log('upload image (multi-chunk) + text');
  const info = await js(`
    const c = document.createElement('canvas'); c.width = 900; c.height = 900;
    const ctx = c.getContext('2d'); const img = ctx.createImageData(900, 900);
    for (let i = 0; i < img.data.length; i += 65536) crypto.getRandomValues(img.data.subarray(i, i + 65536));
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    ctx.putImageData(img, 0, 0);
    const png = await new Promise(r => c.toBlob(r, 'image/png'));
    window.__png = png;
    const files = [new File([png], 'zdjęcie tajne.png', { type: 'image/png' }), new File([${JSON.stringify(SECRET_TEXT)}], 'notatka.txt', { type: 'text/plain' })];
    const dt = new DataTransfer(); files.forEach(f => dt.items.add(f));
    const input = document.querySelector('input[type=file][multiple]');
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    await $wait(() => document.querySelector('.uploads')?.textContent.includes('All uploaded'), 60000);
    return { size: png.size, sha: await $sha(await png.arrayBuffer()) };
  `);
  log('png size', info.size);

  log('check storage holds no plaintext');
  const stored = storage.list();
  for (const rel of stored) {
    if (/zdj|notatka|png|txt/i.test(rel)) throw new Error('plaintext name in storage: ' + rel);
    const buf = storage.read(rel);
    if (buf.includes(Buffer.from('zażółć')) || buf.includes(Buffer.from('notatka'))) throw new Error('plaintext content in ' + rel);
  }
  log('stored objects:', stored.join(', '));
  if (stored.some((r) => r.startsWith('.nk-tmp/'))) throw new Error('staging leftovers');

  log('select -> sidebar with actions, toolbar stays; click again -> deselect');
  await js(`
    const tile = () => [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('notatka.txt'));
    const gridW = document.querySelector('.grid').getBoundingClientRect().width;
    tile().click();
    const side = await $wait(() => document.querySelector('.sidebar') && [...document.querySelectorAll('.sidebar button')].some(b => b.textContent.includes('Rename')) && document.querySelector('.sidebar'));
    const gridW2 = document.querySelector('.grid').getBoundingClientRect().width;
    if (Math.abs(gridW - gridW2) > 0.5) throw new Error('grid width changed on select: ' + gridW + ' -> ' + gridW2);
    for (const a of ['Open', 'Download', 'Rename', 'Move', 'Delete']) {
      if (![...side.querySelectorAll('button')].some(b => b.textContent.includes(a))) throw new Error('sidebar missing ' + a);
    }
    if (!side.textContent.includes('notatka.txt') || !side.textContent.includes('Vault')) throw new Error('sidebar details');
    for (const a of ['New folder', 'Upload folder', 'Upload files']) if (!$btn(a)) throw new Error('toolbar missing ' + a + ' while selected');
    tile().click();
    await $wait(() => !document.querySelector('.tile.sel') && ![...document.querySelectorAll('.sidebar button')].some(b => b.textContent.includes('Rename')));
  `);

  log('tags: add to file, filter by tag, remove; persisted in encrypted index');
  await js(`
    const tile = (n) => [...document.querySelectorAll('.tile')].find(t => t.textContent.includes(n));
    tile('notatka.txt').click();
    const input = await $wait(() => document.querySelector('.sidebar .tag-input'));
    input.focus();
    $set(input, 'praca, Ważne');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await $wait(() => [...document.querySelectorAll('.sidebar .tag')].length === 2);
    await $wait(() => tile('notatka.txt').querySelectorAll('.tag').length === 2);
    tile('zdjęcie').click();
    await $wait(() => document.querySelector('.sidebar-name')?.textContent.includes('zdjęcie'));
    const input2 = document.querySelector('.sidebar .tag-input');
    $set(input2, 'ważne');
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    // same tag, different case -> one tag, original spelling reused
    await $wait(() => [...document.querySelectorAll('.sidebar .tag')].some(t => t.textContent.trim() === 'Ważne'));
    [...document.querySelectorAll('.sidebar .tag-text')].find(b => b.textContent.includes('Ważne')).click();
    await $wait(() => document.querySelector('.crumbs .tag.active') && document.querySelectorAll('.tile').length === 2);
    tile('zdjęcie').click();
    await $wait(() => document.querySelector('.sidebar-name')?.textContent.includes('zdjęcie') && document.querySelector('.sidebar .tag-x'));
    document.querySelector('.sidebar .tag-x').click();
    await $wait(() => document.querySelectorAll('.tile').length === 1);
    document.querySelector('.crumbs .tag.active .tag-x').click();
    await $wait(() => document.querySelectorAll('.tile').length === 2 && !document.querySelector('.crumbs .tag.active'));
  `);

  log('theme: default Ember colors, light/dark toggle');
  await js(`
    const root = document.documentElement;
    const m0 = root.dataset.mode;
    if (getComputedStyle(root).getPropertyValue('--accent-fill').trim() !== '#c2081d') throw new Error('default accent');
    document.querySelector('.topbar button[title*="light"]').click();
    await $wait(() => root.dataset.mode && root.dataset.mode !== m0);
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    if (bg !== (root.dataset.mode === 'dark' ? '#141414' : '#e9d9ca')) throw new Error('bg ' + bg);
    document.querySelector('.topbar button[title*="light"]').click();
    await $wait(() => root.dataset.mode === m0);
  `);

  log('open text in viewer');
  await js(`
    const tile = [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('notatka.txt'));
    tile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const pre = await $wait(() => document.querySelector('.text-view pre'));
    if (pre.textContent !== ${JSON.stringify(SECRET_TEXT)}) throw new Error('text mismatch: ' + pre.textContent);
    $q('.viewer-bar .icon-btn').click();
  `);

  log('open image, verify decode and byte-exact ranges through the service worker');
  await js(`
    const tile = [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('zdjęcie'));
    tile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const img = await $wait(() => document.querySelector('.viewer img'));
    await $wait(() => img.complete && img.naturalWidth);
    if (img.naturalWidth !== 900) throw new Error('bad image width ' + img.naturalWidth);
    const orig = new Uint8Array(await window.__png.arrayBuffer());
    const full = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
    if (await $sha(full) !== ${JSON.stringify(info.sha)}) throw new Error('full content mismatch');
    const ranges = [[0, 0], [0, 65535], [65530, 65545], [100000, 400000], [orig.length - 10, orig.length - 1], [123456, null]];
    for (const [a, b] of ranges) {
      const r = await fetch(img.src, { headers: { Range: 'bytes=' + a + '-' + (b ?? '') } });
      if (r.status !== 206) throw new Error('status ' + r.status);
      const got = new Uint8Array(await r.arrayBuffer());
      const exp = orig.subarray(a, (b ?? orig.length - 1) + 1);
      if (got.length !== exp.length || got.some((v, i) => v !== exp[i])) throw new Error('range mismatch ' + a + '-' + b);
      if (r.headers.get('content-range') !== 'bytes ' + a + '-' + (b ?? orig.length - 1) + '/' + orig.length) throw new Error('bad content-range');
    }
    $q('.viewer-bar .icon-btn').click();
  `);

  log('folders: create, move into, rename, delete');
  await js(`
    await $click('New folder');
    await $wait(() => $labelInput('Folder name'));
    $set($labelInput('Folder name'), 'Dokumenty');
    await $click('Create');
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Dokumenty')));
    const note = [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('notatka.txt'));
    note.click();
    await $wait(() => $btn('Move'));
    await $click('Move');
    await $wait(() => [...document.querySelectorAll('.tree-item')].find(b => b.textContent.includes('Dokumenty'))).then(b => b.click());
    await $click('Move here');
    await $wait(() => !document.querySelector('.modal') && ![...document.querySelectorAll('.tile')].some(t => t.textContent.includes('notatka.txt')));
    const folder = [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('Dokumenty'));
    folder.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('notatka.txt')));
    // URL follows the folder (random id only, never the name); Back / Forward work.
    const inFolder = location.hash;
    if (!/^#\\/f\\/[0-9a-f]+$/.test(inFolder)) throw new Error('folder not in URL: ' + inFolder);
    history.back();
    await $wait(() => location.hash === '' && [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Dokumenty')));
    history.forward();
    await $wait(() => location.hash === inFolder && [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('notatka.txt')));
    [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('notatka.txt')).click();
    await $click('Rename');
    await $wait(() => $labelInput('New name'));
    $set($labelInput('New name'), 'plan.txt');
    await $click('Save');
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('plan.txt')));
    [...document.querySelectorAll('.crumb')][0].click();
  `);

  log('logout, wrong password, then unlock');
  await js(`$btn('Sign out').click();`);
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await js(helpers);
  await js(`
    await $wait(() => document.querySelector('input[type=password]'));
    const lp = document.querySelector('.lang-picker');
    lp.value = 'pl'; lp.dispatchEvent(new Event('change', { bubbles: true }));
    await $wait(() => $btn('Odblokuj'));
    lp.value = 'en'; lp.dispatchEvent(new Event('change', { bubbles: true }));
    await $wait(() => $btn('Unlock'));
    $set(document.querySelector('input[type=password]'), 'zle-haslo');
    await $click('Unlock');
    await $wait(() => document.querySelector('.error')?.textContent.includes('Wrong password'));
    $set(document.querySelector('input[type=password]'), ${JSON.stringify(PASSWORD)});
    await $click('Unlock');
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Dokumenty')));
    if (![...document.querySelectorAll('.sidebar .tag')].some(t => t.textContent.includes('praca'))) throw new Error('tags lost after re-login');
    const f = [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('Dokumenty'));
    f.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('plan.txt')));
  `);

  log('delete folder with contents');
  const before = storage.list().filter((r) => r.startsWith('d/')).length;
  await js(`
    [...document.querySelectorAll('.crumb')][0].click();
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Dokumenty')));
    [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('Dokumenty')).click();
    await $click('Delete');
    await $wait(() => document.querySelector('.modal button.danger.solid')).then(b => b.click());
    await $wait(() => ![...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Dokumenty')));
  `);
  await new Promise((r) => setTimeout(r, 500));
  const after = storage.list().filter((r) => r.startsWith('d/')).length;
  if (after !== before - 1) throw new Error(`expected one data object removed: ${before} -> ${after}`);

  const largeMb = Number(process.env.LARGE_MB || 0);
  if (largeMb) {
    log(`large file: ${largeMb} MB`);
    win.webContents.session.on('will-download', (_e, item) => item.cancel());
    const t0 = Date.now();
    const res = await js(`
      const block = new Uint8Array(1024 * 1024);
      for (let i = 0; i < block.length; i += 65536) crypto.getRandomValues(block.subarray(i, i + 65536));
      const tail = new Uint8Array(12345); crypto.getRandomValues(tail);
      const parts = []; for (let i = 0; i < ${largeMb}; i++) parts.push(block); parts.push(tail);
      const big = new File(parts, 'duzy.bin', { type: 'application/octet-stream' });
      const dt = new DataTransfer(); dt.items.add(big);
      const input = document.querySelector('input[type=file][multiple]');
      input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
      const t = performance.now();
      await $wait(() => document.querySelector('.uploads')?.textContent.includes('All uploaded'), 30 * 60000);
      const upMs = performance.now() - t;
      const tile = await $wait(() => [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('duzy.bin')));
      tile.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await $click('Download');
      const frame = await $wait(() => document.querySelector('iframe[src^="/__nk/stream/"]'));
      const url = frame.getAttribute('src').replace('?dl=1', '');
      const size = big.size;
      const checks = [[0, 99], [size - 20000, size - 1], [Math.floor(size / 2) - 7, Math.floor(size / 2) + 70000]];
      for (const [a, b] of checks) {
        const r = await fetch(url, { headers: { Range: 'bytes=' + a + '-' + b } });
        const got = new Uint8Array(await r.arrayBuffer());
        const exp = new Uint8Array(await big.slice(a, b + 1).arrayBuffer());
        if (got.length !== exp.length || got.some((v, i) => v !== exp[i])) throw new Error('large range mismatch ' + a);
      }
      const t2 = performance.now();
      const r = await fetch(url);
      const reader = r.body.getReader(); let n = 0;
      for (;;) { const { value, done } = await reader.read(); if (done) break; n += value.length; }
      if (n !== size) throw new Error('full stream length ' + n);
      return { size, upMs, downMs: performance.now() - t2, heap: performance.memory?.usedJSHeapSize };
    `);
    const mb = res.size / 1048576;
    log(`upload ${(mb / (res.upMs / 1000)).toFixed(0)} MB/s, decrypt-stream ${(mb / (res.downMs / 1000)).toFixed(0)} MB/s, JS heap ${(res.heap / 1048576).toFixed(0)} MB, total ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    const onDisk = storage.list().map((r) => storage.size(r)).sort((a, b) => b - a)[0];
    log(`largest object on disk: ${onDisk} bytes (plaintext ${res.size})`);
  }

  log('PASS');
}

app.whenReady().then(main).then(
  () => {
    fs.rmSync(tmp, { recursive: true, force: true });
    app.exit(0);
  },
  (e) => {
    console.error('[e2e] FAIL', e);
    app.exit(1);
  },
);
