// =====================================================================
// ORBYT — app desktop (Electron)
// A janela carrega o site publicado na Vercel: todo push na main já
// chega no app sem precisar gerar um .exe novo.
// =====================================================================
const {
  app, BrowserWindow, session, desktopCapturer, ipcMain, shell,
  Tray, Menu, globalShortcut, nativeImage, nativeTheme,
} = require('electron');
const path = require('node:path');

// Endereço do Orbyt na web (troque aqui se mudar o domínio na Vercel)
const APP_URL = process.env.ORBYT_URL || 'https://tela-seven-chi.vercel.app/';
const ORIGEM = new URL(APP_URL).origin;
const ICONE = path.join(__dirname, 'build', 'icon.png');

let janela = null;
let bandeja = null;
let saindo = false;
let pedidoTela = null; // pedido de compartilhamento esperando o usuário escolher a tela
let emChamada = false;  // o site avisa quando entra/sai de um canal de voz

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

  ipcMain.on('orbyt:em-chamada', (e, valor) => {
    if (janela && e.sender === janela.webContents) emChamada = !!valor;
  });
  janela?.webContents.on('did-start-navigation', (_e, _url, _inPlace, principal) => { if (principal) emChamada = false; });

  ipcMain.on('orbyt:tela-escolhida', (e, escolha) => {
    if (!janela || e.sender !== janela.webContents || !pedidoTela) return;
    const { responder, fontes } = pedidoTela;
    pedidoTela = null;
    const fonte = escolha && fontes.find(f => f.id === escolha.id);
    if (!fonte) return responder(null); // cancelou
    // "loopback" = som do PC (só no Windows)
    responder(escolha.audio && process.platform === 'win32' ? { video: fonte, audio: 'loopback' } : { video: fonte });
  });
}

function criarBandeja() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'build', 'bandeja.png'));
  bandeja = new Tray(img.isEmpty() ? nativeImage.createFromPath(ICONE).resize({ width: 16, height: 16 }) : img);
  bandeja.setToolTip('Orbyt');
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir o Orbyt', click: () => mostrar({ atualizar: true }) },
    { label: 'Recarregar (F5)', click: () => { recarregar(); mostrar(); } },
    { type: 'separator' },
    { label: 'Ligar/desligar microfone (Ctrl+Shift+M)', click: () => enviarAtalho('mic') },
    { label: 'Ensurdecer (Ctrl+Shift+D)', click: () => enviarAtalho('surdo') },
    { type: 'separator' },
    { label: 'Sair do Orbyt', click: () => { saindo = true; app.quit(); } },
  ]));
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
});

app.on('before-quit', () => { saindo = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
