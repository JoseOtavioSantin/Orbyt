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
  // Mensagens não lidas: bolinha no ícone da barra de tarefas
  naoLidas: total => ipcRenderer.send('orbyt:nao-lidas', Number(total) || 0),
  // Traz a janela pra frente (clique numa notificação)
  mostrar: () => ipcRenderer.send('orbyt:mostrar'),
  // Atualização automática
  aoAtualizacao: fn => ipcRenderer.on('orbyt:atualizacao', (_e, info) => fn(info)),
  estadoAtualizacao: () => ipcRenderer.invoke('orbyt:estado-atualizacao'),
  instalarAtualizacao: () => ipcRenderer.send('orbyt:instalar-atualizacao'),
});
