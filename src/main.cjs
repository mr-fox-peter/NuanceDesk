const { app, BrowserWindow, ipcMain, safeStorage, desktopCapturer, session } = require('electron');
const path = require('path');
const fs = require('fs');
const express = require('express');

let win;
let server;
let port;
let selectedDesktopSourceId = null;
let fullWindowBounds = null;
let restoreMaximized = false;
let miniMode = false;
const settingsPath = () => path.join(app.getPath('userData'), 'settings.enc');
function readSettings() {
  try {
    const raw = fs.readFileSync(settingsPath());
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable.');
    return JSON.parse(safeStorage.decryptString(raw));
  } catch { return {}; }
}
function writeSettings(settings) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable.');
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), safeStorage.encryptString(JSON.stringify(settings)));
}

ipcMain.handle('settings:status', () => {
  const settings = readSettings();
  return {
    configured: Boolean(settings.apiKey),
    keyHint: settings.apiKey ? 'Saved securely on this PC' : 'No API key saved',
    privateContextConfigured: Boolean(settings.privateAssistantContext)
  };
});
ipcMain.handle('settings:save-key', (_e, key) => {
  if (typeof key !== 'string' || !/^nk_[A-Za-z0-9_-]+$/.test(key.trim())) throw new Error('That does not look like a Nuance API key (it should start with nk_).');
  writeSettings({ ...readSettings(), apiKey: key.trim() });
  return { ok: true };
});
ipcMain.handle('settings:private-context', () => String(readSettings().privateAssistantContext || ''));
ipcMain.handle('settings:save-private-context', (_event, context) => {
  if (typeof context !== 'string' || context.length > 5000) throw new Error('Private assistant context must be text with at most 5,000 characters.');
  const settings = readSettings();
  const privateAssistantContext = context.trim();
  if (privateAssistantContext) settings.privateAssistantContext = privateAssistantContext;
  else delete settings.privateAssistantContext;
  writeSettings(settings);
  return { configured: Boolean(privateAssistantContext) };
});
ipcMain.handle('settings:clear-key', () => { const s = readSettings(); delete s.apiKey; writeSettings(s); return { ok: true }; });
ipcMain.handle('screens:list', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: true });
  return sources.map(s => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL(), displayId: s.display_id }));
});
ipcMain.handle('screens:select', async (_event, sourceId) => {
  if (typeof sourceId !== 'string' || !sourceId) throw new Error('Choose a screen or window first.');
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
  if (!sources.some(source => source.id === sourceId)) throw new Error('That screen or window is no longer available. Refresh the list and try again.');
  selectedDesktopSourceId = sourceId;
  return { ok: true };
});
ipcMain.handle('screens:clear-selection', () => { selectedDesktopSourceId = null; });

function safeError(res, err) { console.error(err); res.status(err.status || 500).json({ error: err.publicMessage || 'The request failed. Check the app log and Nuance response.' }); }
function createServer() {
  const api = express();
  api.use(express.json({ limit: '256kb' }));
  const livekitDist = path.dirname(require.resolve('livekit-client'));
  api.get('/vendor/livekit-client.umd.js', (_req, res) => {
    res.sendFile(path.join(livekitDist, 'livekit-client.umd.js'));
  });
  api.get('/vendor/livekit-client.esm.mjs', (_req, res) => {
    res.sendFile(path.join(livekitDist, 'livekit-client.esm.mjs'));
  });
  api.use(express.static(path.join(__dirname, '..', 'public')));
  api.get('/api/status', (_req, res) => res.json({ configured: Boolean(readSettings().apiKey) }));
  api.post('/api/token', async (req, res) => {
    try {
      const settings = readSettings();
      if (!settings.apiKey) return res.status(400).json({ error: 'Add your Nuance API key in Settings first.' });
      const p = req.body || {};
      if (!['sam','sonia','mira'].includes(p.personaId)) return res.status(400).json({ error: 'Choose Sam, Sonia or Mira.' });
      const prompt = String(p.systemPrompt || '').trim();
      if (!prompt) return res.status(400).json({ error: 'Add a system prompt for the selected persona.' });
      const privateContext = typeof settings.privateAssistantContext === 'string' ? settings.privateAssistantContext.trim() : '';
      const body = {
        personality: { persona_id: p.personaId, system_prompt: privateContext ? `${prompt}\n\n${privateContext}` : prompt },
        expressiveness: Math.max(0, Math.min(2, Number(p.expressiveness ?? 1))),
        end_user_id: 'local-windows-user',
        interface_setup: {
          video: { input: { camera: true } },
          runtime_tools: { end_call: true }
        }
      };
      const upstream = await fetch('https://api.nuancelabs.ai/session-tokens', { method:'POST', headers:{ Authorization:`Bearer ${settings.apiKey}`, 'Content-Type':'application/json' }, body:JSON.stringify(body) });
      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) return res.status(upstream.status).json({ error: data.detail || data.error?.message || `Nuance rejected token creation (${upstream.status}).`, code: data.code || data.error?.code, request_id: data.request_id, warnings: data.warnings });
      res.json({ token:data.token, warnings:data.warnings || [] });
    } catch (e) { safeError(res,e); }
  });
  api.post('/api/conversation', async (req,res) => {
    try {
      const token = String(req.body?.token || ''); if (!token.startsWith('st_')) return res.status(400).json({error:'Missing or invalid session token.'});
      const upstream = await fetch('https://api.nuancelabs.ai/conversation', { method:'POST', headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' }, body:JSON.stringify({ timezone:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }) });
      const data = await upstream.json().catch(() => ({})); if (!upstream.ok) return res.status(upstream.status).json({error:data.detail || data.error?.message || `Conversation start failed (${upstream.status}).`, code:data.code || data.error?.code, retry_after_seconds:data.retry_after_seconds});
      res.json(data);
    } catch(e) { safeError(res,e); }
  });
  api.get('/api/events/:id', async (req,res) => {
    try {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i,'');
      if (!token.startsWith('st_')) return res.status(401).json({error:'Missing session token.'});
      const after = Number(req.query.after || 0);
      const upstream = await fetch(`https://api.nuancelabs.ai/conversation/${encodeURIComponent(req.params.id)}/events?after=${after}`, { headers:{ Authorization:`Bearer ${token}` }, signal:AbortSignal.timeout(25000) });
      const data = await upstream.json().catch(() => ({})); if (!upstream.ok) return res.status(upstream.status).json({error:data.detail || `Events request failed (${upstream.status}).`, code:data.code});
      res.json(data);
    } catch(e) { safeError(res,e); }
  });
  api.post('/api/abandon/:id', async (req,res) => {
    try {
      const token = String(req.body?.token || '');
      const upstream = await fetch(`https://api.nuancelabs.ai/conversation/${encodeURIComponent(req.params.id)}/abandon`, { method:'POST', headers:{ Authorization:`Bearer ${token}`, 'Content-Length':'0' } });
      if (!upstream.ok) return res.status(upstream.status).json({error:`Abandon request failed (${upstream.status}).`});
      res.json({ok:true});
    } catch(e) { safeError(res,e); }
  });
  return api;
}

ipcMain.handle('window:set-mini-mode', (_event, enabled) => {
  if (!win) throw new Error('The app window is not available.');
  const next = Boolean(enabled);
  if (next === miniMode) return { miniMode, pinned: win.isAlwaysOnTop() };
  if (next) {
    restoreMaximized = win.isMaximized();
    fullWindowBounds = win.getBounds();
    if (restoreMaximized) win.unmaximize();
    win.setMinimumSize(360, 420);
    win.setSize(430, 560);
    win.center();
  } else {
    win.setMinimumSize(1080, 700);
    if (fullWindowBounds) win.setBounds(fullWindowBounds);
    if (restoreMaximized) win.maximize();
    fullWindowBounds = null;
    restoreMaximized = false;
  }
  miniMode = next;
  return { miniMode, pinned: win.isAlwaysOnTop() };
});
ipcMain.handle('window:set-always-on-top', (_event, enabled) => {
  if (!win) throw new Error('The app window is not available.');
  win.setAlwaysOnTop(Boolean(enabled));
  return { pinned: win.isAlwaysOnTop() };
});

async function createWindow() {
  const api = createServer();
  await new Promise(resolve => { server = api.listen(0, '127.0.0.1', resolve); });
  port = server.address().port;
  win = new BrowserWindow({ width: 1440, height: 920, minWidth: 1080, minHeight: 700, backgroundColor:'#0b0e14', title:'Nuance Desk', autoHideMenuBar:true, webPreferences:{ preload:path.join(__dirname,'preload.cjs'), contextIsolation:true, nodeIntegration:false, sandbox:true } });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(['media','display-capture'].includes(permission)));
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const sourceId = selectedDesktopSourceId;
    selectedDesktopSourceId = null;
    if (!sourceId) {
      callback(null);
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
      const source = sources.find(candidate => candidate.id === sourceId);
      callback(source ? { video: source } : null);
    } catch (error) {
      console.error('Unable to provide the selected display capture source.', error);
      callback(null);
    }
  });
  await win.loadURL(`http://127.0.0.1:${port}`);
  win.on('closed', () => {
    win = null;
    miniMode = false;
    fullWindowBounds = null;
    restoreMaximized = false;
  });
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (server) server.close(); if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
