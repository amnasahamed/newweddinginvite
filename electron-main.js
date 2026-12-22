/* ==========================================================================
   ELECTRON DESKTOP APP ENGINE - INVITESTORY STUDIO
   ========================================================================== */

import { app, BrowserWindow, shell, ipcMain, protocol, net } from 'electron';
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Register custom scheme BEFORE app is ready to act like a standard HTTP origin with video streaming support
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { secure: true, standard: true, supportFetchAPI: true, bypassCSP: true, corsEnabled: true, stream: true } }
]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 720,
    title: "InviteStory Studio Dashboard",
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0a0a0c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      webSecurity: false,
      allowRunningInsecureContent: true,
      autoplayPolicy: 'no-user-gesture-required'
    }
  });

  // Load local dev server if running in dev mode, else load via secure app:// protocol
  const isDev = process.env.NODE_ENV === 'development';

  if (isDev) {
    win.loadURL('http://localhost:3000');
  } else {
    win.loadURL('app://local/index.html');
  }

  // Allow F12 or Cmd+Shift+I / Cmd+Option+I to toggle DevTools
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || (input.meta && input.alt && input.key.toLowerCase() === 'i') || (input.meta && input.shift && input.key.toLowerCase() === 'i')) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  // Open external links in user's default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
}

// Handle IPC toggle devtools request from renderer
ipcMain.on('toggle-devtools', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    win.webContents.toggleDevTools();
  }
});

// Handle IPC read asset binary request for ZIP packaging
ipcMain.handle('read-asset-binary', async (event, relativePath) => {
  try {
    const cleanPath = relativePath.replace(/^\.\//, '').replace(/^\//, '');
    const filename = path.basename(cleanPath);
    
    // Candidate paths to search
    const candidates = [
      path.join(__dirname, 'dist', cleanPath),
      path.join(__dirname, 'public', cleanPath),
      path.join(__dirname, '..', filename)
    ];

    for (const fullPath of candidates) {
      if (fs.existsSync(fullPath)) {
        const buffer = fs.readFileSync(fullPath);
        return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
      }
    }
    console.warn('[IPC] Asset file not found in any candidate locations:', relativePath);
  } catch (e) {
    console.error('[IPC] read-asset-binary error:', e);
  }
  return null;
});

app.whenReady().then(() => {
  // Map app:// protocol to the local dist folder with proper file URL streaming for MP4 videos
  protocol.handle('app', (request) => {
    let urlPath = new URL(request.url).pathname;
    if (urlPath === '/' || urlPath === '') {
      urlPath = '/index.html';
    }
    const absolutePath = path.join(__dirname, 'dist', decodeURIComponent(urlPath));
    const fileUrl = pathToFileURL(absolutePath).toString();
    return net.fetch(fileUrl);
  });

  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

