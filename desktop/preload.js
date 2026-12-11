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
  // Posição do mouse na tela transmitida ([x, y] de 0 a 1, ou null fora dela)
  aoCursor: fn => ipcRenderer.on('orbyt:cursor', (_e, pos) => fn(Array.isArray(pos) ? [Number(pos[0]), Number(pos[1])] : null)),
  telaParou: () => ipcRenderer.send('orbyt:tela-parou'),
  // "Jogando X" (1.3+): liga/desliga a detecção e avisa quando o jogo muda ({ nome, desde } ou null)
  detectarJogos: ligar => ipcRenderer.invoke('orbyt:detectar-jogos', !!ligar),
  aoJogo: fn => ipcRenderer.on('orbyt:jogo', (_e, j) => fn(j && typeof j.nome === 'string' ? { nome: j.nome.slice(0, 60), desde: Number(j.desde) || Date.now() } : null)),
  // Apertar pra falar funcionando dentro do jogo (1.3+): liga/desliga e avisa aperto/soltura
  ptt: cfg => ipcRenderer.invoke('orbyt:ptt', cfg ? { code: String(cfg.code) } : null),
  aoPtt: fn => ipcRenderer.on('orbyt:ptt-tecla', (_e, apertado) => fn(!!apertado)),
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
  procurarAtualizacao: () => ipcRenderer.invoke('orbyt:procurar-atualizacao'),
  instalarAtualizacao: () => ipcRenderer.send('orbyt:instalar-atualizacao'),
});
