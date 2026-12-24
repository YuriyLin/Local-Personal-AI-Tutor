// BIIBO desktop window. It starts the normal BIIBO server in the background and shows it in a window.
// The user's library lives in the per-user application folder, so updating or removing the app never touches it.
import { app, BrowserWindow, Menu, dialog, session, shell } from 'electron';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

// The page keeps some choices per address, so the port stays the same unless something else is using it.
const FIRST_PORT = 39170;
const START_TIMEOUT_MS = 60_000;
const SAVE_TIMEOUT_MS = 20_000;

let server = null;
let origin = '';
let mainWindow = null;
let quitting = false;

const zh = () => app.getLocale().toLowerCase().startsWith('zh');
const libraryDir = () => path.join(app.getPath('userData'), 'library');
const logFile = () => path.join(app.getPath('userData'), 'server.log');

function isFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

async function choosePort() {
  for (let port = FIRST_PORT; port < FIRST_PORT + 20; port++) if (await isFree(port)) return port;
  throw new Error(`Ports ${FIRST_PORT}-${FIRST_PORT + 19} are all in use.`);
}

function serverEnv(port, program) {
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', BIIBO_APP_ROOT: program, BIIBO_DESKTOP: '1' };
  // Settings meant for a server started by hand must not move this library or lock its window out.
  for (const key of ['BIIBO_ACCESS_TOKEN', 'BIIBO_PUBLIC_ORIGIN', 'BIIBO_DATA_DIR', 'AITA_DATA', 'K_SERVICE', 'NODE_OPTIONS']) delete env[key];
  if (process.platform === 'darwin') {
    // Apps opened from Finder do not get the PATH of the terminal, where Claude Code and Codex are installed.
    const home = app.getPath('home');
    const extra = ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, '.npm-global/bin')];
    env.PATH = [...new Set([...(env.PATH || '').split(':'), ...extra])].filter(Boolean).join(':');
  }
  return env;
}

async function startServer() {
  const port = await choosePort();
  const program = path.join(process.resourcesPath, 'program');
  fs.mkdirSync(libraryDir(), { recursive: true });
  const log = fs.createWriteStream(logFile());
  // Electron's fork() runs the script with its built-in Node.
  const child = fork(path.join(program, 'server.mjs'), [], { cwd: libraryDir(), env: serverEnv(port, program), silent: true });
  server = child;
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The server did not start in time.')), START_TIMEOUT_MS);
    child.on('message', (message) => {
      if (message !== 'ready') return;
      clearTimeout(timer);
      resolve();
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(timer);
      server = null;
      reject(new Error(`The server stopped (code ${code}).`));
      if (origin && !quitting) fail(new Error(`The server stopped (code ${code}).`));
    });
  });
  origin = `http://127.0.0.1:${port}`;
}

function fail(error) {
  let tail = '';
  try { tail = fs.readFileSync(logFile(), 'utf8').trim().split('\n').slice(-12).join('\n'); } catch { /* nothing was logged */ }
  dialog.showErrorBox(
    zh() ? 'BIIBO 無法執行' : 'BIIBO cannot run',
    `${error.message}\n\n${tail}\n\n${zh() ? '你的資料沒有被刪除。完整紀錄：' : 'Your data has not been deleted. Full log: '}${logFile()}`,
  );
  app.quit();
}

const isOwnPage = (url) => { try { return new URL(url).origin === origin; } catch { return false; } };
function openOutside(url) {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
}

const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false };

// Every window, including the one that shows an original PDF, stays on BIIBO's own pages.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event) => {
    if (isOwnPage(event.url)) return;
    event.preventDefault();
    openOutside(event.url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isOwnPage(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1000, height: 900, webPreferences } };
    openOutside(url);
    return { action: 'deny' };
  });
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 380, minHeight: 500, show: false, backgroundColor: '#fffdf8', title: 'BIIBO', webPreferences,
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(origin);
}

function buildMenu() {
  const t = (chinese, english) => (zh() ? chinese : english);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: t('檔案', 'File'),
      submenu: [
        { label: t('開啟資料存放位置', 'Show my data folder'), click: () => shell.openPath(libraryDir()) },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close', label: t('關閉視窗', 'Close window') } : { role: 'quit', label: t('結束', 'Quit') },
      ],
    },
    {
      label: t('編輯', 'Edit'),
      submenu: [
        { role: 'undo', label: t('復原', 'Undo') }, { role: 'redo', label: t('重做', 'Redo') }, { type: 'separator' },
        { role: 'cut', label: t('剪下', 'Cut') }, { role: 'copy', label: t('複製', 'Copy') },
        { role: 'paste', label: t('貼上', 'Paste') }, { role: 'selectAll', label: t('全選', 'Select all') },
      ],
    },
    {
      label: t('檢視', 'View'),
      submenu: [
        {
          label: t('上一頁', 'Back'), accelerator: process.platform === 'darwin' ? 'Cmd+[' : 'Alt+Left',
          click: () => BrowserWindow.getFocusedWindow()?.webContents.navigationHistory.goBack(),
        },
        { role: 'reload', label: t('重新載入', 'Reload') }, { type: 'separator' },
        { role: 'zoomIn', label: t('放大', 'Zoom in') }, { role: 'zoomOut', label: t('縮小', 'Zoom out') },
        { role: 'resetZoom', label: t('實際大小', 'Actual size') }, { role: 'togglefullscreen', label: t('全螢幕', 'Full screen') },
      ],
    },
  ]));
}

if (!app.requestSingleInstanceLock()) {
  // Two servers must never write to the same library.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (!server) return;
    // Wait until the server has written everything to disk.
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    const timer = setTimeout(() => server?.kill(), SAVE_TIMEOUT_MS);
    server.once('exit', () => {
      clearTimeout(timer);
      app.quit();
    });
    if (server.connected) server.send('shutdown');
  });

  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => {
      allow(permission === 'clipboard-sanitized-write' || permission === 'fullscreen');
    });
    buildMenu();
    await startServer();
    createWindow();
  }).catch(fail);
}
