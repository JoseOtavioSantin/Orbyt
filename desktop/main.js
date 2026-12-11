// =====================================================================
// ORBYT — app desktop (Electron)
// A janela carrega o site publicado na Vercel: todo push na main já
// chega no app sem precisar gerar um .exe novo.
// =====================================================================
const {
  app, BrowserWindow, session, desktopCapturer, ipcMain, shell,
  Tray, Menu, globalShortcut, nativeImage, nativeTheme, screen,
} = require('electron');
const path = require('node:path');
const { execFile } = require('node:child_process');
const fs = require('node:fs');

// Apertar pra falar dentro do jogo: precisa saber quando a tecla é SOLTA mesmo com
// outra janela na frente (o atalho global do Electron só avisa o aperto).
let uio = null;
try { uio = require('uiohook-napi'); } catch (e) { console.warn('uiohook-napi indisponível:', e.message); }

// Atualização automática pelas releases do GitHub (JoseOtavioSantin/Orbyt)
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch {}

// Endereço do Orbyt na web (troque aqui se mudar o domínio na Vercel)
const APP_URL = process.env.ORBYT_URL || 'https://tela-seven-chi.vercel.app/';
const ORIGEM = new URL(APP_URL).origin;
const ICONE = path.join(__dirname, 'build', 'icon.png');

let janela = null;
let bandeja = null;
let saindo = false;
let pedidoTela = null; // pedido de compartilhamento esperando o usuário escolher a tela
let emChamada = false;  // o site avisa quando entra/sai de um canal de voz
let atualizacaoPronta = null; // versão nova já baixada, esperando reiniciar
let naoLidasAntes = 0;

// Transmissão de jogo: quando o jogo cobre a janela do Orbyt, o Chromium acha que ela
// está "escondida" e diminui o ritmo dela (a imagem congela pra quem assiste).
// Estas opções mantêm captura e envio rodando a todo vapor mesmo coberto/minimizado.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const confiavel = url => { try { return new URL(url).origin === ORIGEM; } catch { return false; } };

// Só uma instância aberta: abrir de novo só traz a janela pra frente
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => mostrar({ atualizar: true }));
app.setAppUserModelId('app.orbyt.desktop');

// Recarrega pegando a versão mais nova do site (sem usar o cache)
function recarregar() {
  if (!janela) return;
  const url = janela.webContents.getURL();
  if (confiavel(url)) janela.webContents.reloadIgnoringCache();
  else janela.loadURL(APP_URL); // estava na tela offline
}

// atualizar: ao reabrir o app que estava escondido na bandeja, pega a versão nova
// (só se não estiver numa chamada, pra não derrubar a voz)
function mostrar({ atualizar = false } = {}) {
  if (!janela) return;
  if (atualizar && !janela.isVisible() && !emChamada) recarregar();
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

function criarJanela() {
  janela = new BrowserWindow({
    width: 1280, height: 800, minWidth: 940, minHeight: 560,
    title: 'Orbyt', icon: ICONE, backgroundColor: '#0b0c0f',
    show: false, autoHideMenuBar: true,
    // Barra de título escura: o site desenha o fundo/logo e o Windows só os botões
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0c0f', symbolColor: '#b3b9c5', height: 32 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false, // voz e vídeo continuam com a janela minimizada
    },
  });
  janela.removeMenu();
  // F5 / Ctrl+R recarregam (o menu foi removido, então os atalhos são feitos aqui)
  janela.webContents.on('before-input-event', (e, tecla) => {
    if (tecla.type !== 'keyDown') return;
    if (tecla.key === 'F5' || ((tecla.control || tecla.meta) && tecla.key.toLowerCase() === 'r')) {
      e.preventDefault();
      recarregar();
    }
  });
  janela.once('ready-to-show', () => janela.show());
  janela.on('focus', () => janela.flashFrame(false));
  janela.loadURL(APP_URL);

  // Sem internet / site fora do ar: mostra a tela offline com botão de tentar de novo
  janela.webContents.on('did-fail-load', (_e, codigo, _desc, _url, principal) => {
    if (principal && codigo !== -3) janela.loadFile(path.join(__dirname, 'offline.html'), { query: { url: APP_URL } });
  });

  // Links de fora abrem no navegador, não dentro do app
  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  janela.webContents.on('will-navigate', (e, url) => {
    if (confiavel(url) || url.startsWith('file:')) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });

  // Fechar no X só esconde (fica na bandeja, como o Discord)
  janela.on('close', e => {
    if (saindo) return;
    e.preventDefault();
    janela.hide();
  });
}

function configurarSessao() {
  const ses = session.defaultSession;
  const PERMITIDAS = new Set(['media', 'display-capture', 'clipboard-sanitized-write', 'clipboard-read', 'notifications', 'fullscreen']);

  ses.setPermissionRequestHandler((wc, permissao, responder, detalhes) => {
    responder(PERMITIDAS.has(permissao) && confiavel(detalhes?.requestingUrl || wc.getURL()));
  });
  ses.setPermissionCheckHandler((_wc, permissao, origem) => PERMITIDAS.has(permissao) && confiavel(origem));

  // Compartilhar tela: em vez do seletor do navegador, o app mostra o seletor do Orbyt
  ses.setDisplayMediaRequestHandler(async (pedido, responder) => {
    if (!confiavel(pedido.securityOrigin) || !janela) return responder(null);
    if (pedidoTela) pedidoTela.responder(null); // um pedido antigo ficou aberto
    try {
      const proprio = janela.getMediaSourceId();
      const fontes = (await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 400, height: 225 },
        fetchWindowIcons: true,
      })).filter(f => f.id !== proprio);

      pedidoTela = { responder, fontes };
      janela.webContents.send('orbyt:escolher-tela', fontes.map(f => ({
        id: f.id,
        nome: f.name,
        tipo: f.id.startsWith('screen:') ? 'tela' : 'janela',
        miniatura: f.thumbnail.isEmpty() ? null : f.thumbnail.toDataURL(),
        icone: f.appIcon && !f.appIcon.isEmpty() ? f.appIcon.toDataURL() : null,
      })));
    } catch (e) {
      console.error('Erro ao listar telas:', e);
      pedidoTela = null;
      responder(null);
    }
  });

  // mensagens não lidas: bolinha vermelha no ícone da barra de tarefas e o ícone pisca
  ipcMain.on('orbyt:nao-lidas', (e, total) => {
    if (!janela || e.sender !== janela.webContents) return;
    const n = Math.max(0, Math.min(9999, Number(total) || 0));
    janela.setOverlayIcon(n ? bolinha() : null, n ? `${n} mensagens não lidas` : '');
    bandeja?.setToolTip(n ? `Orbyt · ${n} ${n === 1 ? 'mensagem nova' : 'mensagens novas'}` : 'Orbyt');
    if (n > naoLidasAntes && !janela.isFocused()) janela.flashFrame(true);
    naoLidasAntes = n;
  });
  // clicar numa notificação traz o app pra frente
  ipcMain.on('orbyt:mostrar', e => { if (janela && e.sender === janela.webContents) mostrar(); });
  ipcMain.handle('orbyt:estado-atualizacao', () => (atualizacaoPronta ? { estado: 'pronta', versao: atualizacaoPronta } : null));
  // botão "Procurar atualização": procura agora e, se tiver versão nova, já começa a baixar
  ipcMain.handle('orbyt:procurar-atualizacao', async e => {
    if (!janela || e.sender !== janela.webContents) return null;
    if (atualizacaoPronta) return { estado: 'pronta', versao: atualizacaoPronta };
    if (!autoUpdater || !app.isPackaged) return { estado: 'erro', msg: 'Atualização automática indisponível nesta instalação.' };
    try {
      const r = await autoUpdater.checkForUpdates();
      const nova = r?.updateInfo?.version;
      if (atualizacaoPronta) return { estado: 'pronta', versao: atualizacaoPronta };
      return nova && r.isUpdateAvailable !== false && nova !== app.getVersion()
        ? { estado: 'baixando', versao: nova, pct: 0 }
        : { estado: 'em-dia', versao: app.getVersion() };
    } catch (err) {
      registroAtualizacao('procurar falhou: ' + err.message);
      return { estado: 'erro', msg: err.message };
    }
  });
  ipcMain.on('orbyt:instalar-atualizacao', e => {
    if (!janela || e.sender !== janela.webContents || !atualizacaoPronta || !autoUpdater) return;
    saindo = true;
    autoUpdater.quitAndInstall(true, true); // instala sem perguntar e abre de novo
  });

  ipcMain.on('orbyt:em-chamada', (e, valor) => {
    if (janela && e.sender === janela.webContents) emChamada = !!valor;
  });
  janela?.webContents.on('did-start-navigation', (_e, _url, _inPlace, principal) => { if (principal) emChamada = false; });

  // apertar pra falar: o site manda a tecla (ou null pra desligar); responde se ficou global
  ipcMain.handle('orbyt:ptt', (e, cfg) => {
    if (!janela || e.sender !== janela.webContents) return false;
    return uio ? definirPtt(cfg) : false;
  });
  janela?.webContents.on('did-start-navigation', (_e, _url, _inPlace, principal) => { if (principal && uio) definirPtt(null); });
  configurarPttHook();

  ipcMain.handle('orbyt:detectar-jogos', (e, ligar) => {
    if (!janela || e.sender !== janela.webContents) return null;
    detectarJogos(!!ligar);
    return jogoAtual;
  });

  ipcMain.on('orbyt:tela-parou', e => { if (janela && e.sender === janela.webContents) pararCursor(); });

  ipcMain.on('orbyt:tela-escolhida', (e, escolha) => {
    if (!janela || e.sender !== janela.webContents || !pedidoTela) return;
    const { responder, fontes } = pedidoTela;
    pedidoTela = null;
    const fonte = escolha && fontes.find(f => f.id === escolha.id);
    if (!fonte) { pararCursor(); return responder(null); } // cancelou
    if (fonte.id.startsWith('screen:')) seguirCursor(fonte.display_id); else pararCursor();
    // "loopback" = som do PC (só no Windows)
    responder(escolha.audio && process.platform === 'win32' ? { video: fonte, audio: 'loopback' } : { video: fonte });
  });
}

// Cursor na transmissão: jogo costuma esconder o mouse do Windows e desenhar o próprio,
// que a captura não pega. O app manda a posição do mouse (0–1 dentro da tela transmitida)
// e quem assiste desenha a setinha por cima do vídeo.
let timerCursor = null;
function seguirCursor(displayId) {
  pararCursor();
  let ultimo = '';
  timerCursor = setInterval(() => {
    if (!janela) return pararCursor();
    const tela = screen.getAllDisplays().find(d => String(d.id) === String(displayId)) || screen.getPrimaryDisplay();
    const { x, y } = screen.getCursorScreenPoint();
    const b = tela.bounds;
    const dentro = x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
    const pos = dentro ? [+((x - b.x) / b.width).toFixed(4), +((y - b.y) / b.height).toFixed(4)] : null;
    const chave = JSON.stringify(pos);
    if (chave === ultimo) return;
    ultimo = chave;
    janela.webContents.send('orbyt:cursor', pos);
  }, 33);
}
function pararCursor() {
  if (timerCursor) clearInterval(timerCursor);
  timerCursor = null;
}

/* ---------- Apertar pra falar global ----------
   O hook só roda enquanto o site pede (apertar pra falar ligado E numa call) e só
   olha a tecla escolhida: pro site vai apenas "apertou"/"soltou", nada do que é digitado. */
let ptt = null;          // { tecla: keycode } ou { mouse: botão do uiohook }
let pttHookLigado = false;
let pttApertado = false;

// KeyboardEvent.code do navegador → keycode do uiohook
function teclaUiohook(code) {
  const K = uio?.UiohookKey;
  if (!K || typeof code !== 'string') return null;
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return K[m[1]] ?? null;
  if ((m = /^Digit(\d)$/.exec(code))) return K[m[1]] ?? null;
  if ((m = /^Numpad(\d)$/.exec(code))) return K['Numpad' + m[1]] ?? null;
  if (/^F\d{1,2}$/.test(code)) return K[code] ?? null;
  const nomes = {
    ShiftLeft: 'Shift', ShiftRight: 'ShiftRight', ControlLeft: 'Ctrl', ControlRight: 'CtrlRight',
    AltLeft: 'Alt', AltRight: 'AltRight', MetaLeft: 'Meta', MetaRight: 'MetaRight',
    NumpadMultiply: 'NumpadMultiply', NumpadAdd: 'NumpadAdd', NumpadSubtract: 'NumpadSubtract',
    NumpadDecimal: 'NumpadDecimal', NumpadDivide: 'NumpadDivide', NumpadEnter: 'NumpadEnter',
  };
  const nome = nomes[code] || code; // Space, CapsLock, Tab, Backquote, Insert, Home, ArrowUp, ...
  return Object.prototype.hasOwnProperty.call(K, nome) ? K[nome] : null;
}

function pttEnviar(apertado) {
  if (apertado === pttApertado) return;
  pttApertado = apertado;
  janela?.webContents.send('orbyt:ptt-tecla', apertado);
}
function configurarPttHook() {
  if (!uio) return;
  uio.uIOhook.on('keydown', e => { if (ptt?.tecla != null && e.keycode === ptt.tecla) pttEnviar(true); });
  uio.uIOhook.on('keyup', e => { if (ptt?.tecla != null && e.keycode === ptt.tecla) pttEnviar(false); });
  uio.uIOhook.on('mousedown', e => { if (ptt?.mouse != null && e.button === ptt.mouse) pttEnviar(true); });
  uio.uIOhook.on('mouseup', e => { if (ptt?.mouse != null && e.button === ptt.mouse) pttEnviar(false); });
}
function definirPtt(cfg) {
  let novo = null;
  if (cfg && typeof cfg.code === 'string') {
    const m = /^Mouse(\d)$/.exec(cfg.code);
    // navegador: 3 = voltar, 4 = avançar · uiohook: 4 e 5
    if (m) novo = +m[1] >= 3 ? { mouse: +m[1] + 1 } : null;
    else { const t = teclaUiohook(cfg.code); novo = t != null ? { tecla: t } : null; }
  }
  ptt = novo;
  pttEnviar(false);
  try {
    if (ptt && !pttHookLigado) { uio.uIOhook.start(); pttHookLigado = true; }
    else if (!ptt && pttHookLigado) { uio.uIOhook.stop(); pttHookLigado = false; }
  } catch (e) { console.warn('ptt hook', e); return false; }
  return !!ptt;
}

/* ---------- "Jogando X" ----------
   A cada 20 s olha os programas com janela aberta e vê se algum é jogo (lista de
   conhecidos + qualquer coisa dentro das pastas da Steam/Epic). Pro site vai só o nome do jogo. */
const JOGOS = {
  'valorant-win64-shipping.exe': 'VALORANT', 'cs2.exe': 'Counter-Strike 2', 'csgo.exe': 'CS:GO',
  'league of legends.exe': 'League of Legends', 'fortniteclient-win64-shipping.exe': 'Fortnite',
  'gta5.exe': 'GTA V', 'gta5_enhanced.exe': 'GTA V', 'rocketleague.exe': 'Rocket League',
  'r5apex.exe': 'Apex Legends', 'r5apex_dx12.exe': 'Apex Legends', 'minecraft.windows.exe': 'Minecraft',
  'robloxplayerbeta.exe': 'Roblox', 'dota2.exe': 'Dota 2', 'overwatch.exe': 'Overwatch 2', 'eldenring.exe': 'Elden Ring',
  'rainbowsix.exe': 'Rainbow Six Siege', 'rainbowsix_vulkan.exe': 'Rainbow Six Siege', 'rainbowsix_be.exe': 'Rainbow Six Siege',
  'tslgame.exe': 'PUBG', 'cod.exe': 'Call of Duty', 'cyberpunk2077.exe': 'Cyberpunk 2077', 'rdr2.exe': 'Red Dead Redemption 2',
  'deadbydaylight-win64-shipping.exe': 'Dead by Daylight', 'thefinals.exe': 'THE FINALS', 'marvel-win64-shipping.exe': 'Marvel Rivals',
  'among us.exe': 'Among Us', 'terraria.exe': 'Terraria', 'stardew valley.exe': 'Stardew Valley', 'palworld-win64-shipping.exe': 'Palworld',
  'helldivers2.exe': 'Helldivers 2', 'warframe.x64.exe': 'Warframe', 'destiny2.exe': 'Destiny 2', 'lethal company.exe': 'Lethal Company',
  'phasmophobia.exe': 'Phasmophobia', 'repo.exe': 'R.E.P.O.', 'peak.exe': 'PEAK', 'fc25.exe': 'EA SPORTS FC 25', 'fc26.exe': 'EA SPORTS FC 26',
  'rust.exe': 'Rust', 'pathofexile_x64steam.exe': 'Path of Exile', 'pathofexile2.exe': 'Path of Exile 2', 'wow.exe': 'World of Warcraft',
  'hollow knight silksong.exe': 'Hollow Knight: Silksong', 'battlefield6.exe': 'Battlefield 6', 'bf2042.exe': 'Battlefield 2042',
  'arc raiders.exe': 'ARC Raiders', 'pioneergame.exe': 'ARC Raiders', 'deltaforceclient-win64-shipping.exe': 'Delta Force',
};
// pastas de loja que não são jogo
const NAO_JOGO = /^(steamworks shared|steam controller configs|steamvr|wallpaper_engine|launcher|directxredist|epic online services)$/i;
let jogoTimer = null, jogoAtual = null;

function nomeDoJogo(caminho) {
  const exe = path.win32.basename(caminho).toLowerCase();
  if (JOGOS[exe]) return JOGOS[exe];
  const m = /\\(?:steamapps\\common|Epic Games)\\([^\\]+)\\/i.exec(caminho);
  if (m && !NAO_JOGO.test(m[1])) return m[1].replace(/[_]+/g, ' ').trim().slice(0, 60);
  return null;
}

function procurarJogo() {
  if (process.platform !== 'win32') return;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path } | ForEach-Object { $_.Path }'],
  { windowsHide: true, timeout: 15000, maxBuffer: 1 << 20 }, (erro, saida) => {
    if (erro || !jogoTimer) return;
    let nome = null;
    for (const linha of String(saida).split(/\r?\n/)) { const n = linha.trim() && nomeDoJogo(linha.trim()); if (n) { nome = n; break; } }
    if ((nome || null) === (jogoAtual?.nome || null)) return;
    jogoAtual = nome ? { nome, desde: Date.now() } : null;
    janela?.webContents.send('orbyt:jogo', jogoAtual);
  });
}
function detectarJogos(ligar) {
  clearInterval(jogoTimer);
  jogoTimer = null;
  if (!ligar) {
    if (jogoAtual) { jogoAtual = null; janela?.webContents.send('orbyt:jogo', null); }
    return;
  }
  jogoTimer = setInterval(procurarJogo, 20_000);
  procurarJogo();
}

// Bolinha vermelha (16x16) pro ícone da barra de tarefas
let imgBolinha = null;
function bolinha() {
  if (imgBolinha) return imgBolinha;
  const t = 16, buf = Buffer.alloc(t * t * 4);
  for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) {
    const d = Math.hypot(x + 0.5 - t / 2, y + 0.5 - t / 2);
    const a = Math.max(0, Math.min(1, t / 2 - d)); // borda suave
    const i = (y * t + x) * 4;
    buf[i] = 0x45; buf[i + 1] = 0x42; buf[i + 2] = 0xed; buf[i + 3] = Math.round(a * 255); // BGRA
  }
  imgBolinha = nativeImage.createFromBitmap(buf, { width: t, height: t });
  return imgBolinha;
}

/* ---------- atualização automática ---------- */
function registroAtualizacao(texto) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'atualizacao.log'), new Date().toISOString() + ' ' + texto + '\n'); } catch {}
}
function configurarAtualizacao() {
  if (!autoUpdater || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // se não reiniciar agora, instala ao sair do Orbyt
  autoUpdater.logger = { info: registroAtualizacao, warn: registroAtualizacao, error: registroAtualizacao, debug: () => {} };
  autoUpdater.on('update-downloaded', info => {
    atualizacaoPronta = info.version;
    janela?.webContents.send('orbyt:atualizacao', { estado: 'pronta', versao: info.version });
    bandeja?.setContextMenu(menuBandeja());
  });
  autoUpdater.on('download-progress', p => {
    janela?.webContents.send('orbyt:atualizacao', { estado: 'baixando', pct: Math.round(p.percent || 0) });
  });
  autoUpdater.on('error', e => registroAtualizacao('erro: ' + (e?.message || e)));
  const checar = () => autoUpdater.checkForUpdates().catch(e => registroAtualizacao('falhou: ' + e.message));
  setTimeout(checar, 10_000);                  // logo depois de abrir
  setInterval(checar, 3 * 60 * 60 * 1000);     // e a cada 3 horas
}

function menuBandeja() {
  return Menu.buildFromTemplate([
    ...(atualizacaoPronta ? [
      { label: `Reiniciar e atualizar (versão ${atualizacaoPronta})`, click: () => { saindo = true; autoUpdater.quitAndInstall(true, true); } },
      { type: 'separator' },
    ] : []),
    { label: 'Abrir o Orbyt', click: () => mostrar({ atualizar: true }) },
    { label: 'Recarregar (F5)', click: () => { recarregar(); mostrar(); } },
    { type: 'separator' },
    { label: 'Ligar/desligar microfone (Ctrl+Shift+M)', click: () => enviarAtalho('mic') },
    { label: 'Ensurdecer (Ctrl+Shift+D)', click: () => enviarAtalho('surdo') },
    { type: 'separator' },
    { label: `Sair do Orbyt (v${app.getVersion()})`, click: () => { saindo = true; app.quit(); } },
  ]);
}

function criarBandeja() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'build', 'bandeja.png'));
  bandeja = new Tray(img.isEmpty() ? nativeImage.createFromPath(ICONE).resize({ width: 16, height: 16 }) : img);
  bandeja.setToolTip('Orbyt');
  bandeja.setContextMenu(menuBandeja());
  bandeja.on('click', () => mostrar({ atualizar: true }));
}

const enviarAtalho = qual => janela?.webContents.send('orbyt:atalho', qual);

function registrarAtalhos() {
  // Funcionam mesmo com o jogo em primeiro plano
  globalShortcut.register('CommandOrControl+Shift+M', () => enviarAtalho('mic'));
  globalShortcut.register('CommandOrControl+Shift+D', () => enviarAtalho('surdo'));
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  await session.defaultSession.clearCache(); // sempre começa com a versão mais nova do site
  criarJanela();
  configurarSessao();
  criarBandeja();
  registrarAtalhos();
  configurarAtualizacao();
});

app.on('before-quit', () => { saindo = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { if (pttHookLigado) uio.uIOhook.stop(); } catch {}
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
