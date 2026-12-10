// Ponte mínima entre o site do Orbyt e o app desktop (nada de Node exposto pro site)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orbytDesktop', {
  // A janela não tem a barra de título do Windows: o site desenha a dele
  barraPropria: true,
  // O app pede pro site mostrar o seletor de tela; o site responde com a escolha
  aoEscolherTela: fn => ipcRenderer.on('orbyt:escolher-tela', (_e, fontes) => fn(fontes)),
  responderTela: escolha => ipcRenderer.send('orbyt:tela-escolhida', escolha
    ? { id: String(escolha.id), audio: !!escolha.audio }
    : null),
  // Avisa o app se está numa chamada (pra não recarregar no meio da voz)
  emChamada: valor => ipcRenderer.send('orbyt:em-chamada', !!valor),
  // Atalhos globais (Ctrl+Shift+M / Ctrl+Shift+D) e menu da bandeja
  aoAtalho: fn => ipcRenderer.on('orbyt:atalho', (_e, qual) => fn(qual)),
});
