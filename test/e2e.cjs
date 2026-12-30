// End-to-end test in a real Chromium (Electron), driving the built UI.
// Run: npm run build && npx electron test/e2e.cjs
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nonekno-e2e-'));
// Instead of a local folder, everything can run against a storage server in a container;
// the vault is then inspected inside that container with docker exec (container:/path
// is where the server keeps the files):
//   E2E_SMB='smb://127.0.0.1:1445/vault|user|pass|container:/shares/vault'
//   E2E_WEBDAV='http://127.0.0.1:9200|user|pass|container:/data'              (e.g. rclone serve webdav)
//   E2E_S3='http://127.0.0.1:9300|key|secret|bucket|container:/data/bucket' (e.g. rclone serve s3)
const smbSub = 'e2e-' + Date.now().toString(36);
const env = (name, fields) => (process.env[name] ? Object.fromEntries(process.env[name].split('|').map((v, i) => [fields[i], v])) : null);
const smb = env('E2E_SMB', ['url', 'user', 'pass', 'inspect']);
const dav = env('E2E_WEBDAV', ['url', 'user', 'pass', 'inspect']);
const s3 = env('E2E_S3', ['endpoint', 'key', 'secret', 'bucket', 'inspect']);
const remote = smb || dav || s3;
const vaultDir = remote ? null : path.join(tmp, 'vault');
const { execFileSync } = require('node:child_process');
if (s3) {
  const [container, root] = s3.inspect.split(':');
  execFileSync('docker', ['exec', container, 'mkdir', '-p', root]); // rclone serve s3: a bucket is a folder
}
const storage = remote
  ? (() => {
      const [container, root] = remote.inspect.split(':');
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
    ` : dav ? `
    const sel = document.querySelector('fieldset select');
    sel.value = 'webdav'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await $wait(() => $labelInput('Vault folder address'));
    $set($labelInput('Vault folder address'), ${JSON.stringify(dav.url + '/' + smbSub)});
    $set($labelInput('Username'), ${JSON.stringify(dav.user)});
    $set(document.querySelector('fieldset input[type=password]'), ${JSON.stringify(dav.pass)});
    ` : s3 ? `
    const sel = document.querySelector('fieldset select');
    sel.value = 's3'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await $wait(() => $labelInput('Endpoint'));
    $set($labelInput('Endpoint'), ${JSON.stringify(s3.endpoint)});
    $set($labelInput('Bucket'), ${JSON.stringify(s3.bucket)});
    $set($labelInput('Folder in the bucket'), ${JSON.stringify(smbSub)});
    $set($labelInput('Access key ID'), ${JSON.stringify(s3.key)});
    $set(document.querySelector('fieldset input[type=password]'), ${JSON.stringify(s3.secret)});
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

  log('upload panel: a real mouse click on a finished file\'s name selects it');
  {
    const r = await js(`const b = [...document.querySelectorAll('.uploads button.job-name')].find(b => b.textContent === 'notatka.txt');
      const x = b.getBoundingClientRect(); return { x: Math.round(x.left + x.width / 2), y: Math.round(x.top + x.height / 2) };`);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await js(`
      await $wait(() => document.querySelector('.tile.sel')?.textContent.includes('notatka.txt'), 5000);
      document.querySelector('.sidebar [title^="Deselect"]').click();
      await $wait(() => !document.querySelector('.tile.sel'));
    `);
  }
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
    // MD5 of the plaintext, computed while uploading, and the name it was uploaded under.
    const md5 = side.querySelector('.hash code')?.textContent;
    if (md5 !== ${JSON.stringify(require('node:crypto').createHash('md5').update(SECRET_TEXT).digest('hex'))}) throw new Error('sidebar md5: ' + md5);
    if (!side.textContent.includes('Uploaded as')) throw new Error('sidebar upload name');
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
    // Only Enter adds: typing (an existing tag's name, commas) and leaving the field add nothing.
    const tagCount = document.querySelectorAll('.sidebar .tag').length;
    input2.focus();
    $set(input2, 'praca');
    $set(input2, 'nowy, inny,');
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: ',', bubbles: true }));
    input2.blur();
    await new Promise(r => setTimeout(r, 600));
    if (document.querySelectorAll('.sidebar .tag').length !== tagCount) throw new Error('a tag was added without Enter');
    if (input2.value !== 'nowy, inny,') throw new Error('typed text lost: ' + input2.value);
    $set(input2, '');
    // Suggestions follow the fragment being typed; ↓ then Enter adds the highlighted one.
    input2.focus();
    input2.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); // the test window may be unfocused
    $set(input2, 'PRA');
    const sugg = await $wait(() => document.querySelector('.sidebar .tag-suggest'));
    const shown = [...sugg.querySelectorAll('li')].map(li => li.textContent).join('|');
    if (shown !== 'praca') throw new Error('suggestions for PRA: ' + shown);
    $set(input2, 'praca'); // typed exactly: the tag stays in the suggestions
    await $wait(() => document.querySelector('.sidebar .tag-suggest li')?.textContent === 'praca');
    $set(input2, 'PRA');
    await $wait(() => document.querySelector('.sidebar .tag-suggest li')?.textContent === 'praca');
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await $wait(() => sugg.querySelector('li.on'));
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await $wait(() => [...document.querySelectorAll('.sidebar .tag')].some(t => t.textContent.trim() === 'praca') && input2.value === '');
    if (document.activeElement !== document.querySelector('.sidebar .tag-input')) throw new Error('tag input lost focus after adding');
    [...document.querySelectorAll('.sidebar .tag')].find(t => t.textContent.trim() === 'praca').querySelector('.tag-x').click();
    await $wait(() => document.querySelectorAll('.sidebar .tag').length === tagCount);
    input2.blur();
    // Clicking a tag puts "[tag]" at the start of the search phrase; clicking it again removes it.
    const search = document.querySelector('.search input');
    [...document.querySelectorAll('.sidebar .tag-text')].find(b => b.textContent.includes('Ważne')).click();
    await $wait(() => search.value === '[Ważne]' && document.querySelectorAll('.tile').length === 2 && location.hash.includes('/q/'));
    tile('zdjęcie').click();
    await $wait(() => document.querySelector('.sidebar-name')?.textContent.includes('zdjęcie') && document.querySelector('.sidebar .tag-x'));
    document.querySelector('.sidebar .tag-x').click();
    await $wait(() => document.querySelectorAll('.tile').length === 1);
    // Chip on a tile: [praca] goes first; tags are OR-ed, words in the phrase must match the name.
    [...tile('notatka.txt').querySelectorAll('.tag')].find(b => b.textContent === 'praca').click();
    await $wait(() => search.value === '[praca] [Ważne]' && document.querySelectorAll('.tile').length === 1);
    $set(search, '[praca] [Ważne] zdj');
    await $wait(() => document.querySelectorAll('.tile').length === 0 && document.querySelector('.empty'));
    $set(search, '[praca] [Ważne] NOTAT');
    await $wait(() => document.querySelectorAll('.tile').length === 1);
    $set(search, 'zdj');
    await $wait(() => document.querySelectorAll('.tile').length === 1 && tile('zdjęcie'));
    $set(search, '[praca] [Ważne]');
    await $wait(() => document.querySelectorAll('.tile').length === 1);
    [...tile('notatka.txt').querySelectorAll('.tag')].find(b => b.textContent === 'praca').click();
    await $wait(() => search.value === '[Ważne]');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await $wait(() => search.value === '' && document.querySelectorAll('.tile').length === 2 && !location.hash.includes('/q/'));
    // "No tags" in the folder panel: ![*] in the search, files without tags (zdjęcie lost its only tag).
    const noTags = () => document.querySelector('.sidebar button.tag.untagged');
    await $wait(() => noTags()?.textContent.includes('1'));
    noTags().click();
    await $wait(() => search.value === '![*]' && document.querySelectorAll('.tile').length === 1 && tile('zdjęcie'));
    await $wait(() => noTags()?.classList.contains('active'));
    noTags().click();
    await $wait(() => search.value === '' && document.querySelectorAll('.tile').length === 2);
    // prefix:value tags: a "site:" heading with the values under it; a value adds the whole tag.
    tile('zdjęcie').click();
    const inp = await $wait(() => document.querySelector('.sidebar .tag-input'));
    $set(inp, 'site:onet, site:wp');
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await $wait(() => document.querySelectorAll('.sidebar .tag').length === 2);
    tile('zdjęcie').click();
    const group = await $wait(() => [...document.querySelectorAll('.sidebar .tag-group')].find(g => g.querySelector('.tag-group-head').textContent === 'site:'));
    const vals = [...group.querySelectorAll('button.tag')].map(b => b.firstChild.textContent.trim());
    if (vals.join('|') !== 'onet|wp') throw new Error('site: group ' + vals);
    [...group.querySelectorAll('button.tag')][0].click();
    await $wait(() => search.value === '[site:onet]' && document.querySelectorAll('.tile').length === 1);
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await $wait(() => search.value === '' && document.querySelectorAll('.tile').length === 2);
    tile('zdjęcie').click();
    await $wait(() => document.querySelectorAll('.sidebar .tag-x').length === 2);
    document.querySelector('.sidebar .tag-x').click();
    await $wait(() => document.querySelectorAll('.sidebar .tag-x').length === 1);
    document.querySelector('.sidebar .tag-x').click();
    await $wait(() => !document.querySelector('.sidebar .tag-x'));
    tile('zdjęcie').click();
    await $wait(() => !document.querySelector('.tile.sel'));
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
    // Opening it counted as one read (shown in the details panel).
    await $wait(() => !document.querySelector('.viewer'));
    tile.click();
    const reads = () => { const dt = [...document.querySelectorAll('.sidebar dt')].find(d => d.textContent === 'Reads'); return dt?.nextElementSibling.textContent; };
    await $wait(() => reads() === '1');
    tile.click();
    await $wait(() => !document.querySelector('.tile.sel'));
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

  log('previews: image thumbnail, video thumbnail + storyboard (encrypted), player hover preview and click-to-seek');
  const pv = await js(`
    const tileOf = (n) => [...document.querySelectorAll('.tile')].find(t => t.textContent.includes(n));
    const imgThumb = await $wait(() => { const i = tileOf('zdjęcie')?.querySelector('img.thumb'); return i?.complete && i.naturalWidth && i; }, 30000);
    if (Math.max(imgThumb.naturalWidth, imgThumb.naturalHeight) !== 320) throw new Error('image thumb size ' + imgThumb.naturalWidth);

    // Record a 6 s clip: second s is filled with COLORS[s] (MediaRecorder WebM has no duration in its header).
    const COLORS = [[229, 57, 53], [67, 160, 71], [30, 136, 229], [253, 216, 53], [142, 36, 170], [0, 172, 193], [251, 140, 0]];
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    const ctx = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
    const chunks = []; rec.ondataavailable = (e) => chunks.push(e.data);
    const t0 = performance.now();
    const timer = setInterval(() => {
      const s = Math.min(6, Math.floor((performance.now() - t0) / 1000));
      ctx.fillStyle = 'rgb(' + COLORS[s] + ')'; ctx.fillRect(0, 0, 320, 180);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 80px sans-serif'; ctx.fillText(String(s), 135, 120);
    }, 20);
    rec.start(200);
    await new Promise((r) => setTimeout(r, 6300));
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    clearInterval(timer);
    const dt = new DataTransfer(); dt.items.add(new File(chunks, 'film.webm', { type: 'video/webm' }));
    const input = document.querySelector('input[type=file][multiple]');
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));

    const near = (px, rgb, tol = 60) => Math.abs(px[0] - rgb[0]) < tol && Math.abs(px[1] - rgb[1]) < tol && Math.abs(px[2] - rgb[2]) < tol;
    const sample = async (src, x, y) => {
      const im = new Image(); im.src = src; await im.decode();
      const k = document.createElement('canvas'); k.width = im.naturalWidth; k.height = im.naturalHeight;
      const kc = k.getContext('2d'); kc.drawImage(im, 0, 0); return [...kc.getImageData(x, y, 1, 1).data];
    };
    const vThumb = await $wait(() => { const i = tileOf('film.webm')?.querySelector('img.thumb'); return i?.complete && i.naturalWidth && i; }, 90000);
    const badge = await $wait(() => { const b = tileOf('film.webm').querySelector('.thumb-badge')?.textContent; return /0:0[5-7]/.test(b ?? '') && b; }, 30000);
    // Thumbnail is the frame ~10% in -> second 0.
    const tpx = await sample(vThumb.src, 8, 8);
    if (!near(tpx, COLORS[0])) throw new Error('video thumb pixel ' + tpx);

    // Player
    tileOf('film.webm').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const v = await $wait(() => document.querySelector('.player video'));
    await $wait(() => v.readyState >= 2);
    v.pause();
    const seekWait = (t) => new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; });
    await seekWait(1.5);
    const hit = $q('.player-hit').getBoundingClientRect();
    const clickAt = (f) => $q('.player-hit').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: hit.left + hit.width * f, clientY: hit.top + hit.height / 2 }));
    clickAt(0.92); // right part: +10 s, clamped to the end
    await $wait(() => v.currentTime > 5);
    const afterRight = v.currentTime;
    await $wait(() => document.querySelector('.skip-flash.right'));
    clickAt(0.05); // left part: -10 s, clamped to 0
    await $wait(() => v.currentTime < 0.5);
    const wasPaused = v.paused;
    clickAt(0.5); // middle: play / pause
    await $wait(() => v.paused !== wasPaused);
    v.pause();

    // Hover the timeline at 50%: preview frame from the storyboard.
    const bar = $q('.pbar').getBoundingClientRect();
    $q('.pbar').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: bar.left + bar.width * 0.5, clientY: bar.top + 5 }));
    const frame = await $wait(() => $q('.pv-frame'), 20000);
    const label = $q('.pv-time').textContent;
    const sbSrc = frame.style.backgroundImage.slice(5, -2);
    // Storyboard frame i is second 2*i: frame 0 -> COLORS[0], frame 1 -> COLORS[2], frame 2 -> COLORS[4].
    const fw = parseInt(frame.style.width), fh = parseInt(frame.style.height);
    const s0 = await sample(sbSrc, 6, 6), s1 = await sample(sbSrc, fw + 6, 6), s2 = await sample(sbSrc, 2 * fw + 6, 6);
    if (!near(s0, COLORS[0]) || !near(s1, COLORS[2]) || !near(s2, COLORS[4])) throw new Error('storyboard pixels ' + [s0, s1, s2].join(' | '));
    $q('.viewer-bar .icon-btn').click();

    // Audio: length read from the file at upload, shown on the tile.
    const sr = 8000, secs = 3.5, n = sr * secs;
    const wav = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, t) => [...t].forEach((ch, i) => wav.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF'); wav.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, sr, true); wav.setUint32(28, sr * 2, true);
    wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); str(36, 'data'); wav.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) wav.setInt16(44 + i * 2, Math.sin(i / sr * 2 * Math.PI * 440) * 8000, true);
    const dta = new DataTransfer(); dta.items.add(new File([wav.buffer], 'dzwiek.wav', { type: 'audio/wav' }));
    input.files = dta.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    const audioBadge = await $wait(() => tileOf('dzwiek.wav')?.querySelector('.thumb-badge')?.textContent, 30000);
    if (audioBadge !== '0:03') throw new Error('audio length badge ' + audioBadge);

    // Files whose previews could not be stored (transient storage error) get them later, in the
    // background, from the decrypting stream — the same path as files uploaded before previews existed.
    const realFetch = window.fetch;
    window.fetch = (u, o) => (o?.method === 'PUT' && String(u).includes('key=d%2F') ? Promise.reject(new TypeError('offline')) : realFetch(u, o));
    const dt2 = new DataTransfer();
    dt2.items.add(new File([window.__png], 'stare.png', { type: 'image/png' }));
    dt2.items.add(new File(chunks, 'stare.webm', { type: 'video/webm' }));
    input.files = dt2.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    await $wait(() => tileOf('stare.png') && tileOf('stare.webm'), 30000);
    await new Promise((r) => setTimeout(r, 3000));
    if (tileOf('stare.png').querySelector('img.thumb') || tileOf('stare.webm').querySelector('img.thumb')) throw new Error('previews despite failing storage');
    window.fetch = realFetch;
    return { audioBadge, badge, label, afterRight: afterRight.toFixed(2), frame: fw + 'x' + fh, pos: frame.style.backgroundPosition };
  `);
  log('video previews ok:', JSON.stringify(pv));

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
    // The upload panel stayed (no auto-hide): its link now leads into the folder the file was moved to.
    [...document.querySelectorAll('.uploads button.job-name')].find(b => b.textContent === 'notatka.txt').click();
    await $wait(() => location.hash.startsWith('#/f/') && document.querySelector('.tile.sel')?.textContent.includes('notatka.txt'));
    history.back();
    await $wait(() => location.hash === '' && [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Dokumenty')));
    // All done: the panel closes with its button.
    document.querySelector('.uploads [title="Close"]').click();
    await $wait(() => !document.querySelector('.uploads'));
    // Drag & drop a selected file into a folder: the selection goes, the URL is the folder's again.
    const tileNamed = (n) => [...document.querySelectorAll('.tile')].find(t => t.textContent.includes(n));
    const dragTo = (src, dst) => {
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    };
    tileNamed('zdjęcie tajne.png').click();
    await $wait(() => location.hash.startsWith('#/s/'));
    dragTo(tileNamed('zdjęcie tajne.png'), tileNamed('Dokumenty'));
    await $wait(() => !tileNamed('zdjęcie tajne.png') && location.hash === '' && !document.querySelector('.tile.sel'));
    const folder = [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('Dokumenty'));
    folder.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('notatka.txt')));
    // URL follows the folder (random id only, never the name); Back / Forward work.
    const inFolder = location.hash;
    if (!/^#\\/f\\/[0-9a-f]+$/.test(inFolder)) throw new Error('folder not in URL: ' + inFolder);
    // ...and back out onto the top-folder crumb.
    tileNamed('zdjęcie tajne.png').click();
    await $wait(() => location.hash.startsWith(inFolder + '/s/'));
    dragTo(tileNamed('zdjęcie tajne.png'), document.querySelector('.crumb'));
    await $wait(() => !tileNamed('zdjęcie tajne.png') && location.hash === inFolder && !document.querySelector('.tile.sel'));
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
  await js(`$btn('Lock').click();`);
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  // A hard reload (Ctrl+F5, as after an update) loads the page past the service worker,
  // which then has to take it over again; the app must start, not say "reload the window".
  win.webContents.reloadIgnoringCache();
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  await js(helpers);
  await js(`
    await $wait(() => navigator.serviceWorker.controller || document.body.innerText.includes('Service Worker'), 15000);
    if (!navigator.serviceWorker.controller) throw new Error('after a hard reload: ' + document.body.innerText.slice(0, 200));
  `);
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
    // Previews persisted in the encrypted index, and the missing ones are filled in from the stream.
    const tileOf = (n) => [...document.querySelectorAll('.tile')].find(t => t.textContent.includes(n));
    for (const n of ['zdjęcie', 'film.webm', 'stare.png', 'stare.webm']) {
      await $wait(() => { const i = tileOf(n)?.querySelector('img.thumb'); return i?.complete && i.naturalWidth; }, 90000);
    }
    await $wait(() => /0:0[5-7]/.test(tileOf('stare.webm').querySelector('.thumb-badge')?.textContent ?? ''), 30000);
    await new Promise((r) => setTimeout(r, 2500)); // batched index write
    const f = [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('Dokumenty'));
    f.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('plan.txt')));
  `);

  log('URL names the selection and the open file; Back closes the viewer');
  const links = await js(`
    [...document.querySelectorAll('.crumb')][0].click();
    await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Dokumenty')));
    const tileOf = (n) => [...document.querySelectorAll('.tile')].find(t => t.textContent.includes(n));
    const folderHref = tileOf('Dokumenty').querySelector('a.tile-link').getAttribute('href');
    if (!/^#\\/f\\/[A-Za-z0-9_-]+$/.test(folderHref)) throw new Error('folder link ' + folderHref);
    tileOf('zdjęcie').click();
    await $wait(() => /\\/s\\/[A-Za-z0-9_-]+$/.test(location.hash));
    const selHash = location.hash;
    tileOf('zdjęcie').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await $wait(() => document.querySelector('.viewer') && /\\/v\\/[A-Za-z0-9_-]+$/.test(location.hash));
    history.back();
    await $wait(() => !document.querySelector('.viewer') && location.hash === selHash);
    // In list view the name is the link.
    $q('.seg button[title="List"]')?.click();
    await $wait(() => document.querySelector('a.row-link'));
    const rowHref = [...document.querySelectorAll('a.row-link')].find(a => a.textContent.includes('Dokumenty')).getAttribute('href');
    if (rowHref !== folderHref) throw new Error('row link ' + rowHref);
    $q('.seg button[title="Grid"]')?.click();
    await $wait(() => document.querySelector('.grid'));
    return { folderHref, fileHref: tileOf('zdjęcie').querySelector('a.tile-link').getAttribute('href') };
  `);

  log('list view: click Name / Size / Modified to sort, again to reverse; folders stay on top');
  await js(`
    $q('.seg button[title="List"]').click();
    await $wait(() => document.querySelector('table.list'));
    const head = (n) => [...document.querySelectorAll('table.list th .th-sort')].find(b => b.textContent.startsWith(n));
    const rows = () => [...document.querySelectorAll('table.list tbody tr')].map(r => ({
      folder: r.querySelector('td.num').textContent === '',
      name: r.querySelector('.row-link').textContent.trim(),
      size: r.querySelector('td.num').textContent,
    }));
    const unit = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 };
    const bytes = (t) => { const m = /([\\d.]+)\\s*(B|KB|MB|GB)/.exec(t); return m ? +m[1] * unit[m[2]] : 0; };
    const check = (what, cmp) => {
      const r = rows();
      const firstFile = r.findIndex(x => !x.folder);
      if (r.slice(firstFile).some(x => x.folder)) throw new Error(what + ': folders not on top');
      const files = r.slice(firstFile);
      for (let i = 1; i < files.length; i++) if (cmp(files[i - 1], files[i]) > 0) throw new Error(what + ': wrong order ' + files.map(x => x.name + ' ' + x.size).join(', '));
      return files.map(x => x.name);
    };
    head('Size').click();
    await $wait(() => head('Size').closest('th').getAttribute('aria-sort') === 'descending');
    const bigFirst = check('size desc', (a, b) => bytes(b.size) - bytes(a.size));
    head('Size').click();
    await $wait(() => head('Size').closest('th').getAttribute('aria-sort') === 'ascending');
    const smallFirst = check('size asc', (a, b) => bytes(a.size) - bytes(b.size));
    if (bigFirst[0] === smallFirst[0]) throw new Error('reversing changed nothing');
    head('Modified').click();
    await $wait(() => head('Modified').closest('th').getAttribute('aria-sort') === 'descending');
    head('Name').click();
    await $wait(() => head('Name').closest('th').getAttribute('aria-sort') === 'ascending');
    check('name asc', (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    if (JSON.parse(localStorage.getItem('nk-sort')).key !== 'name') throw new Error('sort not remembered');
    $q('.seg button[title="Grid"]').click();
    await $wait(() => document.querySelector('.grid'));
  `);

  log('a file link in a new window: unlock, the file opens; two windows edit the vault at once');
  {
    const win2 = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { partition: 'e2e-mem', backgroundThrottling: false, contextIsolation: true, sandbox: true } });
    win2.webContents.on('console-message', (e) => { if (e.level === 'error') console.log('[page2]', e.message); });
    await win2.loadURL(`http://127.0.0.1:${port}/${links.fileHref}`);
    const js2 = (code) => win2.webContents.executeJavaScript(`(async () => { ${code} })()`);
    await js2(helpers);
    await js2(`
      await $wait(() => document.querySelector('input[type=password]'));
      $set(document.querySelector('input[type=password]'), ${JSON.stringify(PASSWORD)});
      await $click('Unlock');
      await $wait(() => document.querySelector('.viewer-title')?.textContent.includes('zdjęcie'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await $wait(() => !document.querySelector('.viewer') && /\\/s\\/[A-Za-z0-9_-]+$/.test(location.hash));
      if (!document.querySelector('.tile.sel')?.textContent.includes('zdjęcie')) throw new Error('file not selected after closing');
    `);
    // Both windows add a folder at the same moment: neither change may be lost, and each
    // window shows the other's folder without a reload.
    const mk = (name) => `
      await $click('New folder');
      await $wait(() => $labelInput('Folder name'));
      $set($labelInput('Folder name'), '${name}');
      await $click('Create');
      await $wait(() => !document.querySelector('.modal'));
    `;
    await Promise.all([js(mk('Okno A')), js2(mk('Okno B'))]);
    const both = `await $wait(() => ['Okno A', 'Okno B'].every(n => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes(n))), 15000);`;
    await Promise.all([js(both), js2(both)]);
    // A rename in one window and a delete of something else in the other.
    await js2(`
      [...document.querySelectorAll('.tile')].find(t => t.textContent.includes('Okno B')).click();
      await $click('Rename');
      await $wait(() => $labelInput('New name'));
      $set($labelInput('New name'), 'Okno B2');
      await $click('Save');
      await $wait(() => !document.querySelector('.modal'));
    `);
    await js(`await $wait(() => [...document.querySelectorAll('.tile')].some(t => t.textContent.includes('Okno B2')), 15000);`);
    win2.destroy();
    log('new window ok; concurrent edits from two windows kept');
  }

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
      document.querySelector('.uploads [title="Close"]')?.click(); // the earlier uploads' panel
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

  if (vaultDir) {
    log('offline decrypt tool: npm run decrypt -- <vault> <out> decrypts the vault the app wrote');
    const stats = await js(`const m = /(\\d+) files? · (\\d+) folders?/.exec(document.body.innerText); return m && { files: +m[1], folders: +m[2] };`);
    if (!stats) throw new Error('vault stats not found in the top bar');
    const tsx = path.join(__dirname, '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const tool = path.join(__dirname, '..', 'tools', 'decrypt.ts');
    const out = path.join(tmp, 'decrypted');
    const run = (pw) => require('node:child_process').spawnSync(process.env.NODE || 'node', [tsx, tool, vaultDir, out], {
      env: { ...process.env, NONEKNO_PASSWORD: pw, ELECTRON_RUN_AS_NODE: '' }, encoding: 'utf8',
    });
    let r = run('wrong password');
    if (r.status !== 1 || !r.stderr.includes('Wrong password')) throw new Error('wrong password not refused: ' + r.status + r.stderr);
    r = run(PASSWORD);
    if (r.status !== 0) throw new Error('decrypt failed: ' + r.stdout + r.stderr);
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? [{ dir: true, p: path.join(d, x.name) }, ...walk(path.join(d, x.name))] : [{ dir: false, p: path.join(d, x.name) }]));
    const all = walk(out);
    const files = all.filter((x) => !x.dir);
    const folders = all.filter((x) => x.dir);
    if (files.length !== stats.files || folders.length !== stats.folders) throw new Error(`decrypted ${files.length} files / ${folders.length} folders, vault has ${stats.files} / ${stats.folders}`);
    const photo = files.find((f) => path.basename(f.p) === 'zdjęcie tajne.png');
    if (!photo) throw new Error('zdjęcie tajne.png not decrypted: ' + files.map((f) => path.relative(out, f.p)).join(', '));
    const photoSha = require('node:crypto').createHash('sha256').update(fs.readFileSync(photo.p)).digest('hex');
    if (photoSha !== info.sha) throw new Error('decrypted photo differs from the uploaded one');
    if (files.some((f) => f.p.endsWith('.nk-partial'))) throw new Error('partial file left behind');
    r = run(PASSWORD); // second run: everything already there
    if (r.status !== 0 || !r.stdout.includes(`${stats.files} skipped`)) throw new Error('rerun did not skip: ' + r.stdout);
    log(`decrypt tool ok: ${files.length} files, ${folders.length} folders, rerun skips all`);
  }

  log('auto-lock: NONEKNO_IDLE_TIMEOUT (here 3 s); activity keeps the vault open, idleness locks it');
  process.env.NONEKNO_IDLE_TIMEOUT = '0.05';
  const idle = await startServer({ host: '127.0.0.1', port: 0 });
  delete process.env.NONEKNO_IDLE_TIMEOUT;
  await win.loadURL(`http://127.0.0.1:${idle.port}`);
  await js(helpers);
  const lock = await js(`
    const info = await (await fetch('/api/info')).json();
    if (info.idleTimeoutMinutes !== 0.05) throw new Error('idle setting ' + JSON.stringify(info));
    await $wait(() => $btn('Unlock'));
    $set(document.querySelector('input[type=password]'), ${JSON.stringify(PASSWORD)});
    await $click('Unlock');
    await $wait(() => $btn('Upload files'));
    const t0 = Date.now();
    while (Date.now() - t0 < 6000) {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: Math.random() * 100 }));
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!$btn('Upload files')) throw new Error('locked despite activity');
    return Date.now();
  `);
  // The lock reloads the page, which ends any script running in it: poll from here.
  let lockedAfterMs = -1;
  for (const t0 = Date.now(); Date.now() - t0 < 15000; ) {
    await new Promise((r) => setTimeout(r, 250));
    const locked = await js(`return document.body.textContent.includes('locked after a period of inactivity');`).catch(() => false);
    if (locked) {
      lockedAfterMs = Date.now() - lock;
      break;
    }
  }
  if (lockedAfterMs < 0) throw new Error('not auto-locked');
  log('auto-locked after', lockedAfterMs, 'ms idle');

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
