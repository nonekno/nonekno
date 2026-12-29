// nonekno desktop wrapper (Electron).
//
// Starts the nonekno server in-process on a random loopback port and opens it in a
// window that uses an in-memory browser session: no cookies, storage, cache or
// service-worker state is written to disk, and closing the window ends the
// session (keys exist only in memory), so the next start asks for the password.
const { app, BrowserWindow, dialog, ipcMain, session, shell, Menu } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PARTITION = 'nonekno-memory'; // no "persist:" prefix => in-memory only

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

async function start() {
  process.env.NONEKNO_DATA_DIR ??= path.join(app.getPath('userData'), 'data');
  process.env.NONEKNO_WEB_DIR ??= path.join(__dirname, '..', 'dist', 'web');
  const { startServer } = await import(pathToFileURL(path.join(__dirname, '..', 'dist', 'server', 'main.js')).href);
  const { port } = await startServer({ host: '127.0.0.1', port: 0 });
  const origin = `http://127.0.0.1:${port}`;

  const ses = session.fromPartition(PARTITION, { cache: false });
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  ipcMain.handle('nonekno:pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Folder sejfu' });
    return r.canceled ? null : r.filePaths[0];
  });

  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    title: 'NØNEKNØ',
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      partition: PARTITION,
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);

  // Stay on our origin; open external links in the system browser.
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(origin)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(origin)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    // Browser-style history keys (the app keeps the current folder in the URL).
    if (input.type === 'keyDown' && input.alt && !input.control && !input.meta) {
      const h = win.webContents.navigationHistory;
      if (input.key === 'ArrowLeft' && h.canGoBack()) h.goBack();
      if (input.key === 'ArrowRight' && h.canGoForward()) h.goForward();
    }
  });

  // The page blocks unload while uploads/index writes are running; Electron would
  // otherwise silently refuse to close, so ask the user.
  // Mouse back/forward buttons (Windows / Linux).
  win.on('app-command', (_e, cmd) => {
    const h = win.webContents.navigationHistory;
    if (cmd === 'browser-backward' && h.canGoBack()) h.goBack();
    if (cmd === 'browser-forward' && h.canGoForward()) h.goForward();
  });
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Zamknij mimo to', 'Anuluj'],
      defaultId: 1,
      cancelId: 1,
      title: 'NØNEKNØ',
      message: 'Trwa szyfrowanie i zapisywanie plików.',
      detail: 'Zamknięcie teraz przerwie wysyłanie. Pliki, których wysyłanie nie zostało zakończone, nie trafią do sejfu.',
    });
    if (choice === 0) e.preventDefault();
  });

  await win.loadURL(origin);
  if (process.env.NONEKNO_SMOKE) {
    // CI check: the app boots, the service worker takes control, the desktop bridge exists.
    const r = await win.webContents.executeJavaScript(`new Promise((res) => {
      const t = Date.now();
      (function poll() {
        const ok = navigator.serviceWorker.controller && document.querySelector('.card');
        if (ok || Date.now() - t > 15000) res({ sw: !!navigator.serviceWorker.controller, ui: !!document.querySelector('.card'), bridge: typeof window.noneknoDesktop?.pickFolder === 'function' });
        else setTimeout(poll, 100);
      })();
    })`);
    console.log('smoke', JSON.stringify(r));
    app.exit(r.sw && r.ui && r.bridge ? 0 : 1);
    return;
  }
  win.show();
  win.on('closed', () => {
    win = null;
  });
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

// Closing the window = logout: quit the whole app (server and in-memory session).
app.on('window-all-closed', () => app.quit());

app.whenReady().then(start).catch((e) => {
  dialog.showErrorBox('NØNEKNØ', String(e?.stack ?? e));
  app.quit();
});
