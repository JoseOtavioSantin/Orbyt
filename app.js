import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, ICE_SERVERS, QUALIDADES } from './config.js';
import { ic, aplicarIcones } from './icones.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
aplicarIcones();

// Preferências guardadas no navegador
const guardado = {
  ler(k, padrao) { try { const v = localStorage.getItem('tela:' + k); return v === null ? padrao : JSON.parse(v); } catch { return padrao; } },
  salvar(k, v) { try { localStorage.setItem('tela:' + k, JSON.stringify(v)); } catch {} },
};

/* =====================================================================
   ESTADO
   ===================================================================== */
let eu = null;              // { id, apelido, cor }
let comunidade = null;      // comunidade aberta (linha da tabela "salas")
let comunidades = [];       // comunidades da barra lateral
let canais = [];            // canais da comunidade aberta
let vistoId = null;         // canal que está na tela
let vozId = null;           // canal de voz em que estou conectado
let canal = null;           // realtime da comunidade (presença + sinalização)
let canalChat = null;       // realtime do chat do canal aberto
let chatCanalId = null;
let chatCanal = null;       // o canal (objeto) do chat aberto
let vendoAntigas = false;   // o chat mostra um trecho antigo (veio da busca), não o fim da conversa
let telaStream = null;
let micStream = null;
let micMutado = guardado.ler('micMutado', true);
let surdo = false;
let focoId = null;
let numTelas = 0;           // quantas telas estão sendo transmitidas no meu canal de voz
let ultimaMsg = null;       // pra agrupar mensagens seguidas da mesma pessoa
let chatLateral = guardado.ler('chatLateral', true) && !matchMedia('(max-width: 1100px)').matches;
let volumeGeral = guardado.ler('volumeGeral', 1);
const volumes = guardado.ler('volumes', {});         // volume da voz de cada pessoa (0–2, 1 = 100%)
const mutados = new Set(guardado.ler('mutados', [])); // pessoas que eu silenciei
const ganhos = new Map();                            // id → { src, g } (permite passar de 100%)
const volumesTela = guardado.ler('volumesTela', {}); // volume do áudio da tela de cada pessoa (0–1)
const telasMudas = new Set();

const peers = new Map();
let membros = new Map();          // quem está online na comunidade que estou vendo (menos eu)
// A chamada pode ser numa comunidade diferente da que estou vendo (dá pra navegar sem sair da voz)
let vozCom = null;                 // comunidade da chamada
let vozCanalInfo = null;           // canal de voz conectado { id, nome }
let canalVoz = null;               // realtime da comunidade da chamada (=== canal quando é a mesma)
let membrosVoz = new Map();        // quem está online na comunidade da chamada
const streamsRemotos = new Map();
const perfis = new Map();
const analisadores = new Map();
let audioCtx = null;
let micDisp = guardado.ler('micDisp', '');     // microfone escolhido ('' = padrão do Windows)
let saidaDisp = guardado.ler('saidaDisp', ''); // saída de som escolhida

// mensagens não lidas (ver "MENSAGENS NÃO LIDAS E NOTIFICAÇÕES")
const lidas = guardado.ler('lidas', {});           // canalId -> ms da última mensagem lida
let lidasDesde = guardado.ler('lidasDesde', 0);    // antes disso, tudo conta como lido
const naoLidas = new Map();                        // canalId -> { sala, n }
const avisoCfg = { notificar: true, som: true, ...guardado.ler('avisos', {}) };
let canalAvisos = null;
const infoCanais = new Map();                      // canalId -> { nome, tipo } (de outras comunidades)

/* =====================================================================
   UTILITÁRIOS
   ===================================================================== */
function toast(texto, ms = 2600) {
  const t = $('toast');
  t.textContent = texto;
  // popover: fica por cima até de uma janela (dialog) aberta
  try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch {}
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
const inicial = nome => (nome || '?').trim().charAt(0).toUpperCase();
const iniciaisCom = nome => (nome || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
function corDe(texto) {
  const cores = ['#5a7cff', '#e5484d', '#2fbf71', '#f5a524', '#8e6bff', '#e5489b', '#12a594', '#e5762e'];
  let h = 0;
  for (const c of texto || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return cores[h % cores.length];
}
// Só aceita fotos do nosso bucket (a presença vem de outros navegadores)
const PREFIXO_FOTOS = SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/public/avatares/';
const fotoValida = url => typeof url === 'string' && url.startsWith(PREFIXO_FOTOS) && !/["'()\\\s]/.test(url);
const caminhoDaFoto = url => (fotoValida(url) ? decodeURIComponent(url.slice(PREFIXO_FOTOS.length)) : null);

function pintarAvatar(a, id, nome, cor) {
  const foto = perfis.get(id)?.foto;
  a.style.backgroundColor = cor || '#5a7cff';
  if (fotoValida(foto)) {
    a.style.backgroundImage = `url("${foto}")`;
    a.classList.add('com-foto');
    a.textContent = '';
  } else {
    a.style.backgroundImage = '';
    a.classList.remove('com-foto');
    a.textContent = inicial(nome);
  }
}
function criarAvatar(id, nome, cor, tamanho) {
  const a = document.createElement('span');
  a.className = 'avatar';
  a.dataset.av = id;     // usado pelo indicador de fala
  a.dataset.user = id;   // usado pra trocar a foto depois
  if (tamanho) { a.style.width = a.style.height = tamanho + 'px'; a.style.fontSize = Math.round(tamanho * .42) + 'px'; }
  pintarAvatar(a, id, nome, cor);
  return a;
}
// Atualiza todos os avatares já desenhados de uma pessoa (ex.: chat)
function atualizarAvatares(id) {
  const p = perfis.get(id);
  if (!p) return;
  document.querySelectorAll(`.avatar[data-user="${id}"]`).forEach(a => pintarAvatar(a, id, p.apelido, p.cor));
  document.querySelectorAll(`[data-nome-user="${id}"]`).forEach(n => { n.textContent = p.apelido; n.style.color = p.cor; });
}
function elem(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto != null) e.textContent = texto;
  return e;
}
const hora = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const qualidadeAtual = () => QUALIDADES[$('selQualidade').value];
const canalDe = id => canais.find(c => c.id === id);
const souDono = () => !!comunidade && !comunidade.dm && comunidade.dono === eu?.id;
let abaInicio = 'inicio';     // no Início: 'inicio' (boas-vindas) ou 'atualizacoes'
let novidades = guardado.ler('novidadesCache', null);        // releases do GitHub { em, lista } (ver INÍCIO › ATUALIZAÇÕES)
let buscandoNovidades = null;
const digitandoAgora = new Map(); // "digitando…": user id → timeout que esconde
let ultimoAvisoDigitando = 0;
const meuMicLigado = () => !!micStream && !micMutado && !surdo;
// apertar pra falar (ver "APERTAR PRA FALAR")
let modoPtt = guardado.ler('modoPtt', false);
let teclaPtt = guardado.ler('teclaPtt', { code: 'KeyV', nome: 'V' });
let pttApertado = false;
let pttEmCall = false;
// mensagens diretas: salas com dm = true (ver MENSAGENS DIRETAS)
let dms = [];                 // [{ sala, outro }]
const dmDe = salaId => dms.find(d => d.sala.id === salaId);
// "Jogando X" (ver JOGANDO AGORA)
let jogoAtual = null;
let mostrarJogo = guardado.ler('mostrarJogo', true);
const meuJogo = () => (mostrarJogo && jogoAtual ? jogoAtual : null);
// mensagens fixadas do canal aberto (ver MENSAGENS FIXADAS)
const fixadas = new Map();    // id -> mensagem
let temV11 = true;            // banco com a atualizacao-v11.sql
// cargos da comunidade aberta (ver CARGOS E PERMISSÕES)
let cargos = [];              // [{ id, nome, cor, posicao, permissoes }]
let cargosMembros = [];       // [{ cargo_id, user_id }]
let temV13 = true;            // banco com a atualizacao-v13.sql
const cargosDe = id => cargos.filter(c => cargosMembros.some(x => x.user_id === id && x.cargo_id === c.id));
// dono pode tudo; os outros, o que os cargos deles dão
const posso = perm => souDono() || (!!comunidade && !comunidade.dm && cargosDe(eu?.id).some(c => c.permissoes.includes(perm)));
const podeFixar = () => posso('fixar') || !!comunidade?.dm;
// o que realmente sai pro microfone da call agora
const transmitindoVoz = () => !micMutado && !surdo && (!modoPtt || pttApertado);
const pintarRange = r => r.style.setProperty('--p', r.value / r.max * 100 + '%');
const iconeVolume = v => (v <= 0 ? 'volumeX' : v < .34 ? 'volume0' : v < .67 ? 'volume1' : 'volume2');
const formatarNomeTexto = n => n.toLowerCase().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'canal';

for (const [k, q] of Object.entries(QUALIDADES)) {
  const o = document.createElement('option');
  o.value = k; o.textContent = q.label;
  $('selQualidade').appendChild(o);
}
$('selQualidade').value = '1080p30';

document.addEventListener('click', () => audioCtx?.state === 'suspended' && audioCtx.resume());

/* ---------- sons curtos de entrar/sair da voz ---------- */
function bip(tipo) {
  if (surdo || volumeGeral <= 0) return;
  try {
    garantirAudioCtx();
    const t = audioCtx.currentTime, o = audioCtx.createOscillator(), g = audioCtx.createGain();
    const [f1, f2] = tipo === 'entrar' ? [520, 780] : tipo === 'msg' ? [880, 1175] : [620, 410];
    o.type = 'sine';
    o.frequency.setValueAtTime(f1, t);
    o.frequency.setValueAtTime(f2, t + 0.09);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, (tipo === 'msg' ? 0.06 : 0.1) * volumeGeral), t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + 0.25);
  } catch {}
}

/* ---------- dicas ao passar o mouse ---------- */
document.addEventListener('mouseover', e => {
  const tip = $('tip');
  const alvo = e.target.closest?.('[data-tip]');
  if (!alvo) { tip.hidden = true; return; }
  tip.textContent = alvo.dataset.tip;
  tip.hidden = false;
  const r = alvo.getBoundingClientRect(), lado = alvo.dataset.lado || 'cima';
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let x, y;
  if (lado === 'direita') { x = r.right + 12; y = r.top + r.height / 2 - th / 2; }
  else if (lado === 'baixo') { x = r.left + r.width / 2 - tw / 2; y = r.bottom + 8; }
  else { x = r.left + r.width / 2 - tw / 2; y = r.top - th - 8; }
  tip.style.left = Math.max(6, Math.min(innerWidth - tw - 6, x)) + 'px';
  tip.style.top = Math.max(6, Math.min(innerHeight - th - 6, y)) + 'px';
});
document.addEventListener('mousedown', () => ($('tip').hidden = true));

/* ---------- menus e popovers ---------- */
function posicionar(el, ancora, { largura = false } = {}) {
  const r = ancora.getBoundingClientRect();
  el.style.minWidth = largura ? r.width - 16 + 'px' : '';
  el.hidden = false;
  const w = el.offsetWidth, h = el.offsetHeight;
  const x = largura ? r.left + 8 : r.left;
  let y = r.bottom + 6;
  if (y + h > innerHeight - 8) y = r.top - h - 6;
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, x)) + 'px';
  el.style.top = Math.max(8, y) + 'px';
}

function abrirMenu(ancora, itens, opcoes) {
  const m = $('menu');
  m.innerHTML = '';
  for (const it of itens) {
    if (it === '-') { m.appendChild(elem('div', 'menu-sep')); continue; }
    const b = elem('button', 'menu-item' + (it.perigo ? ' perigo' : '') + (it.destaque ? ' destaque' : ''));
    b.append(elem('span', '', it.txt));
    b.insertAdjacentHTML('beforeend', ic(it.ic, 16));
    b.onclick = () => { fecharFlutuantes(); it.acao(); };
    m.appendChild(b);
  }
  posicionar(m, ancora, opcoes);
}

function fecharFlutuantes() { for (const id of ['menu', 'popVol', 'perfilCard', 'comCard', 'popReacao', 'popFixadas', 'popBusca', 'popSons']) $(id).hidden = true; }
document.addEventListener('mousedown', e => {
  if (e.target.closest('.modal')) return; // confirmação aberta por cima de um card
  for (const id of ['menu', 'popVol', 'perfilCard', 'comCard', 'popReacao', 'popFixadas', 'popBusca', 'popSons']) {
    const el = $(id);
    if (!el.hidden && !el.contains(e.target) && !e.target.closest('[data-abre="' + id + '"]')) el.hidden = true;
  }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (!$('config').hidden) { if (e.target.id !== 'pcApelido') fecharConfig(); return; }
  fecharFlutuantes();
});
addEventListener('resize', fecharFlutuantes);

/* ---------- janela de texto / confirmação (substitui prompt e confirm) ---------- */
function pedirTexto({ titulo, descricao = '', placeholder = '', valor = '', botao = 'Salvar', maiusculas = false, max = 40, validar, campo = true, perigo = false }) {
  return new Promise(resolve => {
    const dlg = $('modal'), input = $('modalInput'), erro = $('modalErro');
    $('modalTitulo').textContent = titulo;
    $('modalDesc').textContent = descricao;
    $('modalDesc').hidden = !descricao;
    $('modalOk').textContent = botao;
    $('modalOk').className = 'btn ' + (perigo ? 'perigo' : 'primario');
    input.hidden = !campo;
    input.value = valor;
    input.placeholder = placeholder;
    input.maxLength = max;
    input.className = maiusculas ? 'maiusculas' : '';
    erro.textContent = '';

    const fechar = res => {
      $('modalForm').onsubmit = null;
      $('modalCancelar').onclick = null;
      dlg.onclose = null;
      if (dlg.open) dlg.close();
      resolve(res);
    };
    $('modalForm').onsubmit = e => {
      e.preventDefault();
      if (!campo) return fechar(true);
      let v = input.value.trim();
      if (maiusculas) v = v.toUpperCase();
      const problema = validar ? validar(v) : (!v ? 'Preencha o campo.' : '');
      if (problema) { erro.textContent = problema; input.focus(); return; }
      fechar(v);
    };
    $('modalCancelar').onclick = () => fechar(null);
    dlg.onclose = () => fechar(null);
    dlg.showModal();
    setTimeout(() => (campo ? (input.focus(), input.select()) : $('modalOk').focus()), 30);
  });
}
const confirmar = (titulo, descricao, botao = 'Confirmar', perigo = true) =>
  pedirTexto({ titulo, descricao, botao, perigo, campo: false });

/* =====================================================================
   LOGIN / CADASTRO
   ===================================================================== */
let modoAuth = 'entrar';
function trocarModoAuth(modo) {
  modoAuth = modo;
  const cad = modo === 'cadastrar';
  $('campoApelido').hidden = !cad;
  $('authApelido').required = cad;
  $('btnAuth').textContent = cad ? 'Criar conta' : 'Entrar';
  $('loginTitulo').textContent = cad ? 'Criar conta' : 'Entrar';
  $('loginSub').textContent = cad ? 'Leva menos de um minuto. Depois é só chamar a galera.' : 'Use seu e-mail e senha pra acessar suas comunidades.';
  $('lmTitulo').textContent = cad ? 'Bem-vindo ao Orbyt' : 'Bem-vindo de volta';
  $('loginIcone').innerHTML = ic(cad ? 'userPlus' : 'lock', 22);
  $('trocaTexto').textContent = cad ? 'Já tem conta?' : 'Não tem conta?';
  $('btnTrocaAuth').textContent = cad ? 'Entrar' : 'Criar conta';
  $('linhaEsqueci').hidden = cad;
  $('authSenha').autocomplete = cad ? 'new-password' : 'current-password';
  $('authSenha').placeholder = cad ? 'Mínimo 6 caracteres' : 'Digite sua senha';
  $('authMsg').textContent = '';
  (cad ? $('authApelido') : $('authEmail')).focus();
}
$('btnTrocaAuth').onclick = () => trocarModoAuth(modoAuth === 'entrar' ? 'cadastrar' : 'entrar');

$('btnVerSenha').onclick = () => {
  const i = $('authSenha'), ver = i.type === 'password';
  i.type = ver ? 'text' : 'password';
  $('btnVerSenha').innerHTML = ic(ver ? 'eye' : 'eyeOff', 17); // o ícone mostra o estado: olho aberto = senha visível
  $('btnVerSenha').title = ver ? 'Esconder senha' : 'Mostrar senha';
};

// Esqueci a senha: o Supabase manda um link; ao voltar pelo link, o app pede a senha nova
$('btnEsqueci').onclick = async () => {
  const msg = $('authMsg');
  const email = $('authEmail').value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) { msg.className = 'msg erro'; msg.textContent = 'Digite seu e-mail no campo acima primeiro.'; $('authEmail').focus(); return; }
  msg.className = 'msg'; msg.textContent = 'Enviando…';
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) { msg.className = 'msg erro'; msg.textContent = traduzirErro(error.message); return; }
  msg.className = 'msg ok'; msg.textContent = 'Pronto! Se esse e-mail tiver conta, chega um link pra criar uma senha nova.';
};

async function pedirSenhaNova() {
  const senha = await pedirTexto({
    titulo: 'Criar senha nova', descricao: 'Digite a senha nova da sua conta.', placeholder: 'Mínimo 6 caracteres',
    botao: 'Salvar senha', max: 72, validar: v => (v.length < 6 ? 'A senha precisa ter pelo menos 6 caracteres.' : ''),
  });
  if (!senha) return;
  const { error } = await sb.auth.updateUser({ password: senha });
  toast(error ? 'Não deu pra trocar a senha: ' + traduzirErro(error.message) : 'Senha alterada!', 5000);
}

$('formAuth').onsubmit = async e => {
  e.preventDefault();
  const msg = $('authMsg');
  const falta = !$('authEmail').value.trim() ? 'Digite seu e-mail.'
    : !/^\S+@\S+\.\S+$/.test($('authEmail').value.trim()) ? 'Esse e-mail não parece certo.'
    : $('authSenha').value.length < 6 ? (modoAuth === 'cadastrar' ? 'A senha precisa ter pelo menos 6 caracteres.' : 'Digite sua senha.')
    : modoAuth === 'cadastrar' && !$('authApelido').value.trim() ? 'Escolha um apelido.' : '';
  if (falta) { msg.className = 'msg erro'; msg.textContent = falta; return; }
  msg.className = 'msg'; msg.textContent = 'Aguarde…';
  $('btnAuth').disabled = true;
  const email = $('authEmail').value.trim();
  const password = $('authSenha').value;
  try {
    if (modoAuth === 'cadastrar') {
      const { data, error } = await sb.auth.signUp({
        email, password, options: { data: { apelido: $('authApelido').value.trim() } },
      });
      if (error) throw error;
      if (!data.session) msg.textContent = 'Conta criada! Confirme pelo link no seu e-mail e depois entre.';
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    msg.className = 'msg erro';
    msg.textContent = traduzirErro(err.message);
  } finally {
    $('btnAuth').disabled = false;
  }
};

function traduzirErro(m = '') {
  if (m.includes('Invalid login')) return 'E-mail ou senha incorretos.';
  if (m.includes('already registered')) return 'Esse e-mail já tem conta. Use a aba Entrar.';
  if (m.includes('Email not confirmed')) return 'Confirme seu e-mail antes de entrar.';
  if (m.includes('Password should')) return 'A senha precisa ter pelo menos 6 caracteres.';
  return m;
}

async function sairDaConta() {
  if (!(await confirmar('Sair da conta?', 'Você vai precisar entrar de novo com e-mail e senha.', 'Sair'))) return;
  sairDaVoz({ navegar: false });
  await sairDaComunidade();
  sb.auth.signOut();
}

sb.auth.onAuthStateChange((ev, session) => setTimeout(() => {
  aoMudarSessao(session);
  if (ev === 'PASSWORD_RECOVERY') pedirSenhaNova();
}, 0));

async function aoMudarSessao(session) {
  if (!session) {
    sairDaVoz({ publicar: false, navegar: false });
    await sairDaComunidade();
    pararAvisos();
    eu = null;
    comunidades = []; canais = []; comunidade = null; membrosPorCom.clear();
    renderRail();
    $('mensagens').innerHTML = '';
    $('app').hidden = true;
    $('telaLogin').hidden = false;
    return;
  }
  if (eu?.id === session.user.id) return;

  let { data, error } = await sb.from('perfis').select('apelido, cor, avatar_url').eq('id', session.user.id).maybeSingle();
  if (error) {
    temFotos = false; // banco sem a atualizacao-v4.sql
    ({ data } = await sb.from('perfis').select('apelido, cor').eq('id', session.user.id).maybeSingle());
  }
  eu = {
    id: session.user.id,
    apelido: data?.apelido || session.user.email.split('@')[0],
    cor: data?.cor || '#5a7cff',
    foto: data?.avatar_url || null,
  };
  perfis.set(eu.id, { apelido: eu.apelido, cor: eu.cor, foto: eu.foto });
  atualizarMeuPerfil();

  $('telaLogin').hidden = true;
  $('app').hidden = false;
  await carregarComunidades();
  iniciarAvisos();
  carregarNovidades(); // só pra saber se tem versão nova (bolinha no Início)

  const codigoUrl = new URLSearchParams(location.search).get('sala');
  const ultima = comunidades.find(c => c.id === guardado.ler('ultimaCom'));
  if (codigoUrl) await entrarPorCodigo(codigoUrl);
  else if (ultima) await abrirComunidade(ultima);
  else telaInicio();
}

function atualizarMeuPerfil() {
  $('meuApelido').textContent = eu.apelido;
  $('bvNome').textContent = eu.apelido;
  const av = criarAvatar(eu.id, eu.apelido, eu.cor);
  av.id = 'meuAvatar';
  $('meuAvatar').replaceWith(av);
  atualizarAvatares(eu.id);
  if (!$('perfilCard').hidden || !$('config').hidden) renderPerfilCard();
  atualizarStatus();
}

function atualizarStatus() {
  if (!eu) return;
  const j = meuJogo();
  $('meuStatus').textContent = telaStream ? 'Transmitindo a tela' : j ? 'Jogando ' + j.nome : vozId ? 'Em chamada de voz' : 'Online';
  $('meuStatus').title = $('meuStatus').textContent;
}

async function salvarApelido(novo) {
  novo = (novo || '').trim().slice(0, 24);
  if (!novo || novo === eu.apelido) return;
  const { error } = await sb.from('perfis').update({ apelido: novo }).eq('id', eu.id);
  if (error) return toast('Não deu pra salvar: ' + error.message);
  eu.apelido = novo;
  atualizarMinhaPessoa();
  toast('Apelido atualizado!');
}

async function salvarCor(cor) {
  if (cor === eu.cor) return;
  const { error } = await sb.from('perfis').update({ cor }).eq('id', eu.id);
  if (error) return toast('Não deu pra salvar a cor: ' + error.message);
  eu.cor = cor;
  atualizarMinhaPessoa();
}

// Depois de mudar apelido/cor/foto: atualiza tudo na tela e avisa os outros
function atualizarMinhaPessoa() {
  perfis.set(eu.id, { apelido: eu.apelido, cor: eu.cor, foto: eu.foto });
  atualizarMeuPerfil();
  renderTudo();
  publicarPresenca();
}

/* ---------- cartão de perfil (abre em cima da barra do usuário) ---------- */
const CORES_PERFIL = ['#5a7cff', '#8e6bff', '#e5489b', '#e5484d', '#e5762e', '#f5a524', '#2fbf71', '#12a594'];

function abrirPerfil() {
  if (!eu) return;
  const card = $('perfilCard');
  if (!card.hidden) { card.hidden = true; return; }
  fecharFlutuantes();
  renderPerfilCard();
  posicionar(card, document.querySelector('.usuario-barra'));
}

// avatar grande com o id dado (o card pequeno e a prévia das configurações usam)
function trocarAvatar(idAlvo) {
  const av = criarAvatar(eu.id, eu.apelido, eu.cor);
  delete av.dataset.av;
  av.id = idAlvo;
  $(idAlvo).replaceWith(av);
}

function renderPerfilCard() {
  if (!eu) return;
  $('pcBanner').style.background = `linear-gradient(135deg, ${eu.cor}, ${eu.cor}66)`;
  trocarAvatar('pcAvatar');
  $('pcNome').textContent = eu.apelido;
  $('pcStatus').textContent = $('meuStatus').textContent;
  if (!$('config').hidden) renderConfigPerfil();
}

/* ---------- tela de configurações ---------- */
let secaoConfig = 'perfil';
function abrirConfig(secao = secaoConfig) {
  if (!eu) return;
  fecharFlutuantes();
  $('config').hidden = false;
  $('pcApelido').value = eu.apelido;
  mostrarSecaoConfig(secao);
}
function fecharConfig() {
  if ($('config').hidden) return;
  $('config').hidden = true;
  pararTesteVoz(); // saiu das configurações: para de tocar a própria voz
}
function mostrarSecaoConfig(secao) {
  secaoConfig = secao;
  document.querySelectorAll('.cfg-item[data-cfg]').forEach(b => b.classList.toggle('sel', b.dataset.cfg === secao));
  document.querySelectorAll('.cfg-sec').forEach(sec => (sec.hidden = sec.dataset.sec !== secao));
  $('config').querySelector('.cfg-conteudo').scrollTop = 0;
  if (secao === 'perfil') renderConfigPerfil();
  if (secao === 'voz') renderDispositivos();
  if (secao === 'avisos') renderAvisosCfg();
  if (secao === 'sobre') renderSobre();
}
document.querySelectorAll('.cfg-item[data-cfg]').forEach(b => (b.onclick = () => mostrarSecaoConfig(b.dataset.cfg)));
$('cfgFechar').onclick = fecharConfig;
$('cfgSair').onclick = () => { fecharConfig(); sairDaConta(); };
$('pcEditar').onclick = () => abrirConfig('perfil');
$('pcConfig').onclick = () => abrirConfig(secaoConfig === 'perfil' ? 'voz' : secaoConfig);

// o Electron põe "Orbyt/1.2.0" no user agent
const versaoApp = () => /(?:Orbyt|orbyt-desktop)\/(\d+\.\d+\.\d+)/i.exec(navigator.userAgent)?.[1] || null;

function renderSobre() {
  let txt = 'Versão web (no navegador)';
  const v = versaoApp();
  if (desktop) txt = 'App para Windows' + (v ? ' · versão ' + v : '');
  $('cfgVersao').textContent = txt;
}

function renderConfigPerfil() {
  if (!eu) return;
  $('cfgBanner').style.background = `linear-gradient(135deg, ${eu.cor}, ${eu.cor}66)`;
  trocarAvatar('cfgAvatar');
  $('cfgNome').textContent = eu.apelido;
  $('pcSalvar').hidden = $('pcApelido').value.trim() === eu.apelido || !$('pcApelido').value.trim();

  const cores = $('pcCores');
  cores.innerHTML = '';
  for (const c of CORES_PERFIL) {
    const b = elem('button', 'pc-cor' + (c === eu.cor ? ' sel' : ''));
    b.style.background = c;
    b.title = 'Usar esta cor';
    if (c === eu.cor) b.innerHTML = ic('check', 14);
    b.onclick = () => salvarCor(c);
    cores.appendChild(b);
  }
  $('pcFoto').textContent = eu.foto ? 'Trocar foto' : 'Enviar foto';
  $('pcRemoverFoto').hidden = !eu.foto;
}

$('pcApelido').oninput = () => {
  const v = $('pcApelido').value.trim();
  $('pcSalvar').hidden = !v || v === eu.apelido;
};
$('pcApelido').onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); salvarApelido($('pcApelido').value); }
  if (e.key === 'Escape') { $('pcApelido').value = eu.apelido; $('pcApelido').oninput(); }
};
$('pcSalvar').onclick = () => salvarApelido($('pcApelido').value);
$('pcAvatarBtn').onclick = $('cfgAvatarBtn').onclick = $('pcFoto').onclick = () => escolherFoto();
$('pcRemoverFoto').onclick = () => removerFoto();
$('pcSair').onclick = () => { fecharFlutuantes(); sairDaConta(); };

document.querySelector('.usuario-info').dataset.abre = 'perfilCard';
document.querySelector('.usuario-info').onclick = abrirPerfil;
$('btnConfig').onclick = () => abrirConfig();
$('btnConfig').dataset.tip = 'Configurações';

/* ---------- foto de perfil ---------- */
let temFotos = true;

function escolherFoto() {
  if (!temFotos) return toast('Falta atualizar o banco: rode o arquivo atualizacao-v4.sql no Supabase.', 6000);
  $('inputFoto').click();
}

// Recorta no centro (quadrado) e reduz pra 256×256
async function prepararFoto(arquivo) {
  const img = await createImageBitmap(arquivo);
  const lado = Math.min(img.width, img.height), T = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = T;
  cv.getContext('2d').drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, T, T);
  img.close?.();
  const comoBlob = tipo => new Promise(r => cv.toBlob(r, tipo, 0.9));
  let blob = await comoBlob('image/webp');
  if (!blob || blob.type !== 'image/webp') blob = await comoBlob('image/jpeg');
  return blob;
}

$('inputFoto').onchange = async () => {
  const input = $('inputFoto');
  const arquivo = input.files[0];
  input.value = '';
  if (!arquivo || !eu) return;
  if (!arquivo.type.startsWith('image/')) return toast('Escolha um arquivo de imagem.');
  if (arquivo.size > 15 * 1024 * 1024) return toast('Imagem muito grande (máximo 15 MB).');
  toast('Enviando foto…', 10000);
  try {
    const blob = await prepararFoto(arquivo);
    const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    const caminho = `${eu.id}/${Date.now()}.${ext}`;
    const { error } = await sb.storage.from('avatares').upload(caminho, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
    if (error) throw error;
    const url = sb.storage.from('avatares').getPublicUrl(caminho).data.publicUrl;
    const { error: e2 } = await sb.from('perfis').update({ avatar_url: url }).eq('id', eu.id);
    if (e2) { sb.storage.from('avatares').remove([caminho]); throw e2; }
    const antiga = caminhoDaFoto(eu.foto);
    if (antiga) sb.storage.from('avatares').remove([antiga]);
    aplicarMinhaFoto(url);
    toast('Foto de perfil atualizada!');
  } catch (e) {
    const m = e?.message || String(e);
    toast(/bucket|not found/i.test(m)
      ? 'Falta atualizar o banco: rode o arquivo atualizacao-v4.sql no Supabase.'
      : 'Não deu pra enviar a foto: ' + m, 6000);
  }
};

async function removerFoto() {
  if (!eu?.foto) return;
  if (!(await confirmar('Remover foto de perfil?', 'Seu avatar volta a mostrar a inicial do apelido.', 'Remover'))) return;
  const { error } = await sb.from('perfis').update({ avatar_url: null }).eq('id', eu.id);
  if (error) return toast('Não deu pra remover: ' + error.message);
  const antiga = caminhoDaFoto(eu.foto);
  if (antiga) sb.storage.from('avatares').remove([antiga]);
  aplicarMinhaFoto(null);
  toast('Foto removida.');
}

function aplicarMinhaFoto(url) {
  eu.foto = url;
  atualizarMinhaPessoa();
}

/* =====================================================================
   COMUNIDADES (barra lateral)
   ===================================================================== */
async function carregarComunidades() {
  const meuId = eu?.id;
  const { data, error } = await sb.from('salas').select('*').order('criado_em', { ascending: true });
  if (eu?.id !== meuId) return; // trocou de conta no meio
  // nunca deixa na tela a lista de outra conta
  comunidades = error ? [] : data.filter(s => !s.dm);
  if (error) toast('Erro ao carregar comunidades: ' + error.message);
  await carregarDms(error ? [] : data.filter(s => s.dm), meuId);
  renderRail();
}

function renderRail() {
  limparNaoLidas(id => { const s = naoLidas.get(id).sala; return !comunidades.some(c => c.id === s) && !dmDe(s); });
  const rail = $('railComs');
  rail.innerHTML = '';
  for (const s of comunidades) {
    const ativa = comunidade?.id === s.id;
    const foto = fotoValida(s.foto_url) ? s.foto_url : null;
    const b = elem('button', 'rail-btn' + (ativa ? ' ativo' : '') + (foto ? ' com-foto' : ''), iniciaisCom(s.nome));
    b.dataset.tip = s.nome;
    b.dataset.lado = 'direita';
    if (foto) b.style.backgroundImage = `url("${foto}")`;
    b.style.backgroundColor = ativa ? corDe(s.id) : '';
    b.onmouseenter = () => (b.style.backgroundColor = corDe(s.id));
    b.onmouseleave = () => (b.style.backgroundColor = comunidade?.id === s.id ? corDe(s.id) : '');
    if (vozCom?.id === s.id) {
      b.appendChild(elem('span', 'rail-voz'));
      b.dataset.tip = s.nome + ' · você está numa chamada aqui';
      b.querySelector('.rail-voz').innerHTML = ic('volume2', 11);
    }
    const qtd = naoLidasDaCom(s.id);
    if (qtd) {
      b.classList.add('nao-lida');
      const q = elem('span', 'rail-qtd' + (vozCom?.id === s.id ? ' com-voz' : ''), qtd > 99 ? '99+' : String(qtd));
      b.appendChild(q);
      b.dataset.tip += ` · ${qtd} ${qtd === 1 ? 'mensagem nova' : 'mensagens novas'}`;
    }
    b.onclick = () => { if (comunidade?.id !== s.id) abrirComunidade(s); fecharMenuMobile(); };
    rail.appendChild(b);
  }
  $('btnInicio').classList.toggle('ativo', !comunidade || !!comunidade.dm);
  marcarInicio();
}

// Botão Início: marquinha de não lido (DM nova ou versão nova) e contador das DMs
function marcarInicio() {
  const b = $('btnInicio');
  const qtd = dms.reduce((n, d) => n + naoLidasDaCom(d.sala.id), 0);
  b.classList.toggle('nao-lida', !!qtd || (novidadeNova() && abaInicio !== 'atualizacoes'));
  b.querySelector('.rail-qtd')?.remove();
  if (qtd) b.appendChild(elem('span', 'rail-qtd', qtd > 99 ? '99+' : String(qtd)));
  b.dataset.tip = qtd ? `Início · ${qtd} ${qtd === 1 ? 'mensagem direta nova' : 'mensagens diretas novas'}` : 'Início';
}

async function telaInicio() {
  await sairDaComunidade();
  history.replaceState(null, '', location.pathname);
  guardado.salvar('ultimaCom', null);
  $('painelInicio').hidden = false;
  $('painelCom').hidden = true;
  mostrarView('inicio');
  setConexao(null);
  renderRail();
  atualizarTopo();
  atualizarStatus();
}

$('btnInicio').onclick = () => { telaInicio(); fecharMenuMobile(); };
$('btnNovaCom').onclick = $('bvCriar').onclick = criarComunidade;
$('btnEntrarCodigo').onclick = $('bvEntrar').onclick = pedirCodigo;

async function criarComunidade() {
  const nome = await pedirTexto({
    titulo: 'Criar comunidade',
    descricao: 'Ela já vem com um canal de texto e um de voz. Dá pra criar mais depois.',
    placeholder: 'Ex.: Jogatina da galera',
    valor: `Comunidade do ${eu.apelido}`, max: 40, botao: 'Criar comunidade',
  });
  if (!nome) return;
  const { data, error } = await sb.rpc('criar_sala', { p_nome: nome });
  if (error) return toast('Erro ao criar comunidade: ' + error.message, 5000);
  const nova = Array.isArray(data) ? data[0] : data;
  await carregarComunidades();
  await abrirComunidade(nova);
  toast('Comunidade criada! Use "Convidar amigos" pra chamar a galera.');
}

async function pedirCodigo() {
  const codigo = await pedirTexto({
    titulo: 'Entrar com código',
    descricao: 'Digite o código de 6 letras que seu amigo te passou.',
    placeholder: 'ABC123', max: 6, maiusculas: true, botao: 'Entrar',
    validar: v => (v.length === 6 ? '' : 'O código tem 6 caracteres.'),
  });
  if (codigo) entrarPorCodigo(codigo);
}

async function entrarPorCodigo(codigo) {
  codigo = (codigo || '').trim().toUpperCase();
  const { data, error } = await sb.rpc('entrar_sala', { p_codigo: codigo });
  if (error) { toast('Comunidade não encontrada.'); telaInicio(); return; }
  const s = Array.isArray(data) ? data[0] : data;
  await carregarComunidades();
  await abrirComunidade(s);
}

/* ---------- menu da comunidade ---------- */
$('btnCom').dataset.abre = 'menu';
$('btnCom').onclick = () => {
  if (!comunidade) return;
  const dono = souDono();
  abrirMenu($('btnCom'), [
    { ic: 'userPlus', txt: 'Convidar pessoas', destaque: true, acao: convidar },
    { ic: dono ? 'shield' : 'users', txt: dono ? 'Cargos e membros' : 'Membros', acao: abrirCargos },
    ...(posso('canais') ? [
      '-',
      { ic: 'hash', txt: 'Criar canal de texto', acao: () => criarCanal('texto') },
      { ic: 'volume2', txt: 'Criar canal de voz', acao: () => criarCanal('voz') },
    ] : []),
    ...(dono ? [{ ic: 'pencil', txt: 'Editar comunidade', acao: abrirComCard }] : []),
    '-',
    dono
      ? { ic: 'trash', txt: 'Apagar comunidade', perigo: true, acao: removerComunidade }
      : { ic: 'logout', txt: 'Sair da comunidade', perigo: true, acao: removerComunidade },
  ], { largura: true });
};

async function convidar() {
  if (!comunidade) return;
  const link = location.origin + location.pathname + '?sala=' + comunidade.codigo;
  try { await navigator.clipboard.writeText(link); toast(`Link de convite copiado! (código ${comunidade.codigo})`); }
  catch { await pedirTexto({ titulo: 'Convidar pessoas', descricao: 'Copie e mande pros amigos:', valor: link, max: 300, botao: 'Fechar' }); }
}
$('btnConvitePainel').onclick = convidar;

/* ---------- editar comunidade: card com foto e nome (só o dono) ---------- */
function abrirComCard() {
  if (!comunidade) return;
  fecharFlutuantes();
  $('ccNome').value = comunidade.nome;
  renderComCard();
  posicionar($('comCard'), $('btnCom'), { largura: false });
  setTimeout(() => $('ccNome').focus(), 0);
}

function renderComCard() {
  if (!comunidade) return;
  const dono = souDono();
  const cor = corDe(comunidade.id);
  const foto = fotoValida(comunidade.foto_url) ? comunidade.foto_url : null;
  $('ccBanner').style.background = `linear-gradient(135deg, ${cor}, ${cor}55)`;
  const img = $('ccImg');
  img.textContent = foto ? '' : iniciaisCom(comunidade.nome);
  img.style.backgroundColor = cor;
  img.style.backgroundImage = foto ? `url("${foto}")` : '';
  $('ccIconeBtn').disabled = !dono;
  $('ccNomeTitulo').textContent = comunidade.nome;
  $('ccInfo').textContent = 'Código de convite: ' + comunidade.codigo;
  $('ccNome').disabled = !dono;
  $('ccSalvar').hidden = !dono || !$('ccNome').value.trim() || $('ccNome').value.trim() === comunidade.nome;
  $('ccFoto').textContent = foto ? 'Trocar foto' : 'Enviar foto';
  $('ccFoto').disabled = !dono;
  $('ccRemoverFoto').hidden = !foto || !dono;
}

$('ccNome').oninput = () => renderComCard();
$('ccNome').onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); salvarNomeComunidade($('ccNome').value); }
};
$('ccSalvar').onclick = () => salvarNomeComunidade($('ccNome').value);
$('ccIconeBtn').onclick = $('ccFoto').onclick = () => souDono() && $('inputFotoCom').click();
$('ccRemoverFoto').onclick = () => salvarFotoComunidade(null);

async function salvarNomeComunidade(valor) {
  const nome = valor.trim().slice(0, 40);
  if (!comunidade || !nome || nome === comunidade.nome) return;
  const { data, error } = await sb.from('salas').update({ nome }).eq('id', comunidade.id).select();
  if (error || !data?.length) return toast('Não deu pra renomear' + (error ? ': ' + error.message : ' (só o dono pode).'), 5000);
  aplicarNomeComunidade(nome);
  canal?.send({ type: 'broadcast', event: 'com', payload: { nome } });
  renderComCard();
  toast('Nome da comunidade atualizado!');
}

$('inputFotoCom').onchange = async () => {
  const input = $('inputFotoCom');
  const arquivo = input.files[0];
  input.value = '';
  if (!arquivo || !comunidade || !eu) return;
  if (!arquivo.type.startsWith('image/')) return toast('Escolha um arquivo de imagem.');
  if (arquivo.size > 15 * 1024 * 1024) return toast('Imagem muito grande (máximo 15 MB).');
  const com = comunidade;
  toast('Enviando foto…', 10000);
  try {
    const blob = await prepararFoto(arquivo);
    const caminho = `${eu.id}/com-${com.id}-${Date.now()}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const { error } = await sb.storage.from('avatares').upload(caminho, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
    if (error) throw error;
    const url = sb.storage.from('avatares').getPublicUrl(caminho).data.publicUrl;
    if (!(await salvarFotoComunidade(url, com))) sb.storage.from('avatares').remove([caminho]);
  } catch (e) {
    const m = e?.message || String(e);
    toast(/bucket|not found/i.test(m)
      ? 'Falta atualizar o banco: rode o arquivo atualizacao-v4.sql no Supabase.'
      : 'Não deu pra enviar a foto: ' + m, 6000);
  }
};

// url = null remove a foto. Devolve true se salvou.
async function salvarFotoComunidade(url, com = comunidade) {
  if (!com) return false;
  if (!url && !(await confirmar('Remover a foto da comunidade?', 'O ícone volta a mostrar as iniciais do nome.', 'Remover'))) return false;
  const { data, error } = await sb.from('salas').update({ foto_url: url }).eq('id', com.id).select();
  if (error || !data?.length) {
    toast(error?.message?.includes('foto_url')
      ? 'Falta atualizar o banco: rode o arquivo atualizacao-v5.sql no Supabase.'
      : 'Não deu pra salvar a foto' + (error ? ': ' + error.message : ' (só o dono pode).'), 7000);
    return false;
  }
  const antiga = caminhoDaFoto(com.foto_url);
  if (antiga && antiga.startsWith(eu.id + '/')) sb.storage.from('avatares').remove([antiga]);
  aplicarFotoComunidade(com.id, url);
  if (canal && comunidade?.id === com.id) canal.send({ type: 'broadcast', event: 'com', payload: { foto: url ?? '' } });
  toast(url ? 'Foto da comunidade atualizada!' : 'Foto removida.');
  return true;
}

function aplicarFotoComunidade(comId, url) {
  for (const c of [comunidades.find(x => x.id === comId), comunidade?.id === comId ? comunidade : null, vozCom?.id === comId ? vozCom : null]) {
    if (c) c.foto_url = url || null;
  }
  renderRail();
  if (!$('comCard').hidden) renderComCard();
}

function aplicarNomeComunidade(nome) {
  if (!comunidade) return;
  comunidade.nome = nome;
  const s = comunidades.find(x => x.id === comunidade.id);
  if (s) s.nome = nome;
  $('comNome').textContent = nome;
  renderRail();
  atualizarTopo();
  renderPainelVoz();
}

async function removerComunidade() {
  if (!comunidade) return;
  const dono = souDono();
  const ok = dono
    ? await confirmar(`Apagar "${comunidade.nome}"?`, 'A comunidade, todos os canais e o chat serão apagados pra todo mundo. Não dá pra desfazer.', 'Apagar comunidade')
    : await confirmar(`Sair de "${comunidade.nome}"?`, 'Ela some da sua barra. Dá pra voltar depois com o código de convite.', 'Sair da comunidade');
  if (!ok) return;
  const alvo = comunidade;
  if (dono) canal?.send({ type: 'broadcast', event: 'apagada', payload: {} });
  if (vozCom?.id === alvo.id) sairDaVoz({ navegar: false });
  await sairDaComunidade();
  if (dono) await limparAnexos(alvo.id);
  const r = dono
    ? await sb.from('salas').delete().eq('id', alvo.id)
    : await sb.from('salas_membros').delete().eq('sala_id', alvo.id).eq('user_id', eu.id);
  if (r.error) toast('Erro: ' + r.error.message);
  await carregarComunidades();
  telaInicio();
}

/* =====================================================================
   COMUNIDADE ABERTA
   ===================================================================== */
async function abrirComunidade(s, canalId) {
  if (comunidade?.id !== s.id) {
    await sairDaComunidade();
    comunidade = s;
    if (s.dm) history.replaceState(null, '', location.pathname);
    else { guardado.salvar('ultimaCom', s.id); history.replaceState(null, '', '?sala=' + s.codigo); }
    $('painelInicio').hidden = !s.dm;
    $('painelCom').hidden = !!s.dm;
    $('comNome').textContent = s.nome;
    $('comCodigo').textContent = s.codigo;
    renderRail();
    await carregarCanais();
    if (comunidade?.id !== s.id) return; // trocou de comunidade no meio do carregamento
    await carregarCargos();
    if (comunidade?.id !== s.id) return;
    conectarCanal();
  }
  const ultimos = guardado.ler('ultimoCanal', {});
  const alvo = canalDe(canalId) || canalDe(ultimos[s.id]) || canais.find(c => c.tipo === 'texto');
  if (alvo) await selecionarCanal(alvo.id);
  else mostrarSemCanal();
}

function mostrarSemCanal() {
  vistoId = null;
  fecharChat();
  $('semCanalTxt').textContent = souDono()
    ? 'Crie um canal de texto ou de voz no menu da comunidade (clique no nome dela, no topo).'
    : 'O dono da comunidade ainda não criou nenhum canal.';
  mostrarView('semCanal');
  atualizarTopo();
  renderCanais();
}

async function carregarCanais() {
  if (!comunidade) return;
  const comId = comunidade.id;
  const { data, error } = await sb.from('canais').select('*').eq('sala_id', comId)
    .order('posicao', { ascending: true }).order('criado_em', { ascending: true });
  if (comunidade?.id !== comId) return;
  if (error) {
    canais = [];
    toast(error.message.includes('canais')
      ? 'Falta atualizar o banco: rode o arquivo atualizacao-v3.sql no Supabase.'
      : 'Erro ao carregar canais: ' + error.message, 8000);
  } else {
    canais = data;
    limparNaoLidas(id => naoLidas.get(id).sala === comId && !canalDe(id));
  }

  if (vozId && vozCom?.id === comunidade?.id) {
    const cv = canalDe(vozId);
    if (!cv) { toast('O canal de voz foi apagado.'); sairDaVoz({ navegar: false }); }
    else vozCanalInfo = { id: cv.id, nome: cv.nome };
  }
  if (vistoId && !canalDe(vistoId)) {
    const t = canais.find(c => c.tipo === 'texto');
    if (t) selecionarCanal(t.id); else mostrarSemCanal();
  }
  renderCanais();
  atualizarTopo();
  renderPainelVoz();
}

async function selecionarCanal(id) {
  const c = canalDe(id);
  if (!c) return;
  vistoId = id;
  fecharMenuMobile();
  if (c.tipo === 'texto') {
    const u = guardado.ler('ultimoCanal', {});
    u[comunidade.id] = id;
    guardado.salvar('ultimoCanal', u);
    mostrarView('texto');
  } else {
    if (vozId !== id) await entrarNaVoz(id);
    if (vistoId !== id) return;
    // ninguém transmitindo: fica no chat de texto (a voz continua conectada)
    if (!numTelas) { irParaUltimoTexto(); return; }
    mostrarView('voz');
  }
  atualizarTopo();
  renderCanais();
  await abrirChat(c);
}

function irParaUltimoTexto() {
  if (!comunidade) return;
  const t = canalDe(guardado.ler('ultimoCanal', {})[comunidade.id]) || canais.find(c => c.tipo === 'texto');
  if (t) selecionarCanal(t.id); else mostrarSemCanal();
}

function mostrarView(nome) {
  for (const v of ['inicio', 'atualizacoes', 'semCanal', 'texto', 'voz']) $('view-' + v).hidden = v !== nome;
  abaInicio = nome === 'atualizacoes' ? 'atualizacoes' : 'inicio';
  renderListaInicio();
  const chat = $('chatCol');
  if (nome === 'texto' && chat.parentElement !== $('view-texto')) $('view-texto').appendChild(chat);
  if (nome === 'voz' && chat.parentElement !== $('chatLado')) $('chatLado').appendChild(chat);
  chat.classList.toggle('lateral', nome === 'voz');
  setTimeout(() => { avisarSeAssistindo(); renderCanais(); }, 0);
  $('app').classList.toggle('chat-fechado', nome === 'voz' && !chatLateral);
  const m = $('mensagens');
  m.scrollTop = m.scrollHeight;
}

function atualizarTopo() {
  const c = canalDe(vistoId);
  $('buscaTopo').hidden = !comunidade;
  $('buscaMsg').placeholder = comunidade?.dm ? 'Buscar na conversa' : 'Buscar';
  if (comunidade?.dm) {
    const p = perfis.get(dmDe(comunidade.id)?.outro);
    $('topoIcone').innerHTML = ic('atSign', 20);
    $('topoTitulo').textContent = p?.apelido || 'Mensagem direta';
    $('topoDesc').textContent = 'Mensagem direta';
    $('btnChatToggle').hidden = true;
    $('btnFixadas').hidden = false;
    return;
  }
  if (!comunidade && abaInicio === 'atualizacoes') {
    $('topoIcone').innerHTML = ic('bell', 20);
    $('topoTitulo').textContent = 'atualizações';
    $('topoDesc').textContent = 'O que mudou no Orbyt';
    $('btnChatToggle').hidden = true;
    $('btnFixadas').hidden = true;
    return;
  }
  $('topoIcone').innerHTML = ic(!comunidade ? 'home' : c?.tipo === 'voz' ? 'volume2' : 'hash', 20);
  $('topoTitulo').textContent = c ? c.nome : comunidade ? comunidade.nome : 'Início';
  $('topoDesc').textContent = c ? (c.tipo === 'voz' ? 'Canal de voz' : 'Canal de texto') + ' · ' + comunidade.nome : '';
  $('btnChatToggle').hidden = c?.tipo !== 'voz';
  $('btnChatToggle').classList.toggle('ativo', chatLateral);
  $('btnFixadas').hidden = !c || (c.tipo === 'voz' && !chatLateral);
}

// Sai da comunidade que está na tela. A chamada continua (se for nesta comunidade,
// a conexão realtime fica viva pra voz).
async function sairDaComunidade() {
  if (canal) {
    const c = canal;
    canal = null;
    if (c !== canalVoz) { try { await c.untrack(); } catch {} sb.removeChannel(c); }
  }
  fecharChat();
  limparBusca();
  membros = new Map();
  comunidade = null;
  canais = [];
  cargos = [];
  cargosMembros = [];
  vistoId = null;
  fecharFlutuantes();
}

/* ---------- criar / renomear / apagar canais ---------- */
$('btnAddTexto').onclick = () => criarCanal('texto');
$('btnAddVoz').onclick = () => criarCanal('voz');

async function criarCanal(tipo) {
  if (!posso('canais')) return;
  const voz = tipo === 'voz';
  let nome = await pedirTexto({
    titulo: voz ? 'Criar canal de voz' : 'Criar canal de texto',
    descricao: voz ? 'Pra conversar por voz e compartilhar a tela.' : 'Pra conversar por mensagens. O chat fica salvo.',
    placeholder: voz ? 'Ex.: Jogatina' : 'ex.: memes',
    max: 40, botao: 'Criar canal',
  });
  if (!nome) return;
  if (!voz) nome = formatarNomeTexto(nome);
  const posicao = Math.max(-1, ...canais.filter(c => c.tipo === tipo).map(c => c.posicao)) + 1;
  const { data, error } = await sb.from('canais').insert({ sala_id: comunidade.id, nome, tipo, posicao }).select().single();
  if (error) return toast('Erro ao criar canal: ' + error.message, 5000);
  avisarCanais();
  await carregarCanais();
  if (!voz) selecionarCanal(data.id);
  toast(voz ? `Canal de voz "${nome}" criado!` : `Canal #${nome} criado!`);
}

async function renomearCanal(c) {
  let nome = await pedirTexto({ titulo: 'Renomear canal', valor: c.nome, max: 40, botao: 'Salvar' });
  if (!nome) return;
  if (c.tipo === 'texto') nome = formatarNomeTexto(nome);
  if (nome === c.nome) return;
  const { error } = await sb.from('canais').update({ nome }).eq('id', c.id);
  if (error) return toast('Não deu pra renomear: ' + error.message, 5000);
  avisarCanais();
  await carregarCanais();
  const atualizado = canalDe(c.id);
  if (atualizado && chatCanalId === c.id) abrirChat(atualizado);
}

async function apagarCanal(c) {
  const ok = await confirmar(
    c.tipo === 'voz' ? `Apagar o canal de voz "${c.nome}"?` : `Apagar o canal #${c.nome}?`,
    'Todas as mensagens e imagens desse canal serão apagadas de vez. Não dá pra desfazer.', 'Apagar canal');
  if (!ok) return;
  await limparAnexos(`${c.sala_id || comunidade.id}/${c.id}`);
  const { error } = await sb.from('canais').delete().eq('id', c.id);
  if (error) return toast('Não deu pra apagar: ' + error.message, 5000);
  avisarCanais();
  await carregarCanais();
}

const avisarCanais = () => canal?.send({ type: 'broadcast', event: 'canais', payload: {} });

/* ---------- mobile / chat lateral ---------- */
$('btnMenu').onclick = () => $('app').classList.toggle('menu-aberto');
function fecharMenuMobile() { $('app').classList.remove('menu-aberto'); }
$('btnChatToggle').onclick = () => {
  chatLateral = !chatLateral;
  guardado.salvar('chatLateral', chatLateral);
  $('app').classList.toggle('chat-fechado', !chatLateral);
  atualizarTopo();
  if (chatLateral) { const m = $('mensagens'); m.scrollTop = m.scrollHeight; }
};

/* =====================================================================
   REALTIME DA COMUNIDADE: presença + sinalização
   ===================================================================== */
function conectarCanal() {
  const comId = comunidade.id;
  // voltando pra comunidade da chamada: reaproveita a conexão que já está aberta
  if (canalVoz && vozCom?.id === comId) {
    canal = canalVoz;
    membros = membrosVoz;
    publicarPresenca();
    renderTudo();
    return;
  }
  setConexao(false);
  const ch = sb.channel('com:' + comId, {
    config: { presence: { key: eu.id }, broadcast: { self: false } },
  });
  const mapa = new Map();
  canal = ch;
  membros = mapa;
  const minha = () => canal === ch || canalVoz === ch;

  ch
    .on('presence', { event: 'sync' }, () => minha() && sincronizarPresenca(ch, mapa))
    .on('broadcast', { event: 'sinal' }, ({ payload }) => {
      if (canalVoz === ch && payload?.para === eu.id) receberSinal(payload.de, payload.voz, payload.dados);
    })
    .on('broadcast', { event: 'musica' }, ({ payload }) => { if (canalVoz === ch) receberMusica(payload); })
    .on('broadcast', { event: 'musica?' }, ({ payload }) => { if (canalVoz === ch) responderMusica(payload); })
    .on('broadcast', { event: 'som' }, ({ payload }) => { if (canalVoz === ch) receberSom(payload); })
    .on('broadcast', { event: 'sons' }, () => { if (canalVoz === ch) carregarSons(true); })
    .on('broadcast', { event: 'com' }, ({ payload }) => {
      if (!minha() || !payload) return;
      if ('foto' in payload) aplicarFotoComunidade(comId, fotoValida(payload.foto) ? payload.foto : null);
      if (!payload.nome) return;
      const c = comunidades.find(x => x.id === comId);
      if (c) c.nome = payload.nome;
      if (vozCom?.id === comId) vozCom.nome = payload.nome;
      if (canal === ch) aplicarNomeComunidade(payload.nome);
      else { renderRail(); renderPainelVoz(); }
    })
    .on('broadcast', { event: 'cargos' }, () => { if (canal === ch) carregarCargos(); })
    .on('broadcast', { event: 'expulso' }, ({ payload }) => {
      if (minha() && payload?.user === eu?.id) talvezExpulso(comId, ch);
    })
    .on('broadcast', { event: 'canais' }, () => {
      if (canal === ch) carregarCanais();
      else if (canalVoz === ch) conferirCanalVoz();
    })
    .on('broadcast', { event: 'apagada' }, async () => {
      if (!minha()) return;
      toast('A comunidade ' + (comunidades.find(x => x.id === comId)?.nome || '') + ' foi apagada pelo dono.', 4000);
      if (canalVoz === ch) sairDaVoz({ navegar: false });
      if (canal === ch) { await sairDaComunidade(); await carregarComunidades(); telaInicio(); }
      else await carregarComunidades();
    })
    .subscribe(async status => {
      if (!minha()) return;
      if (status === 'SUBSCRIBED') { setConexao(true); await publicarPresenca(); }
      else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) setConexao(false);
    });
}

function setConexao(on) {
  // sem indicador visível; só registra no console pra diagnóstico
  if (on !== null) console.debug('realtime', on ? 'conectado' : 'conectando');
}

// O canal de voz pode ter sido apagado enquanto eu olhava outra comunidade
async function conferirCanalVoz() {
  if (!vozId) return;
  const id = vozId;
  const { data, error } = await sb.from('canais').select('id, nome').eq('id', id).maybeSingle();
  if (error || vozId !== id) return;
  if (!data) { toast('O canal de voz foi apagado.'); sairDaVoz({ navegar: false }); return; }
  vozCanalInfo = data;
  renderPainelVoz();
}

// Na comunidade da chamada publico o estado da voz; nas outras apareço só online
async function publicarPresenca() {
  if (!eu) return;
  const base = { apelido: eu.apelido, cor: eu.cor, foto: eu.foto || null, micOn: meuMicLigado(), surdo, jogo: meuJogo() };
  try {
    if (canalVoz) {
      await canalVoz.track({
        ...base,
        voz: vozId,
        tela: telaStream?.id || null,
        mic: micStream?.id || null,
        assistindo: assistindoAgora(),
        vozDesde: vozId ? vozDesde : null,
        callDesde: vozId ? callDesde : null,
      });
    }
    if (canal && canal !== canalVoz) await canal.track({ ...base, voz: null, tela: null, mic: null, assistindo: false });
    assistindoPublicado = assistindoAgora();
  } catch {}
}

// Estou vendo a live de alguém? (minha própria tela não conta)
let assistindoPublicado = false;
const assistindoAgora = () => !!vozId && vistoId === vozId && numTelas > (telaStream ? 1 : 0);
function avisarSeAssistindo() { if (assistindoAgora() !== assistindoPublicado) publicarPresenca(); }

function sincronizarPresenca(ch, mapa) {
  const ehVoz = ch === canalVoz; // só a comunidade da chamada toca bip e mexe nas conexões de voz
  const estado = ch.presenceState();
  const presentes = new Set();
  for (const [id, metas] of Object.entries(estado)) {
    if (id === eu.id) continue;
    const m = metas[metas.length - 1];
    const antes = mapa.get(id);
    presentes.add(id);
    mapa.set(id, m);
    const fotoAntes = perfis.get(id)?.foto;
    perfis.set(id, { apelido: m.apelido, cor: m.cor, foto: fotoValida(m.foto) ? m.foto : null });
    const ant = perfis.get(id);
    if (fotoAntes !== ant.foto || antes?.apelido !== m.apelido || antes?.cor !== m.cor) atualizarAvatares(id);
    if (ehVoz && vozId && m.voz === vozId && antes?.voz !== vozId) bip('entrar');
    if (ehVoz && vozId && antes?.voz === vozId && m.voz !== vozId) { bip('sair'); alguemSaiu(id, antes); }
  }
  for (const [id, m] of [...mapa]) {
    if (presentes.has(id)) continue;
    if (ehVoz && vozId && m.voz === vozId) { bip('sair'); alguemSaiu(id, m); }
    mapa.delete(id);
  }
  // convergir: se alguém da call conhece um início mais antigo, todo mundo passa a usar ele
  if (ehVoz && vozId) {
    const ini = inicioDaCall(mapa, vozId);
    if (ini && ini < callDesde) { callDesde = ini; publicarPresenca(); }
  }
  if (ehVoz) reconciliarPeers();
  renderTudo();
}

function renderTudo() {
  renderCanais();
  renderPalco();
  renderAudios();
  renderPainelVoz();
}

/* =====================================================================
   CANAL DE VOZ
   ===================================================================== */
async function entrarNaVoz(id) {
  if (vozId === id) return;
  if (vozId) sairDaVoz({ navegar: false, publicar: false });
  const cv = canalDe(id);
  vozId = id;
  vozDesde = Date.now();
  // a call já estava rolando? usa o início dela (só zera quando todo mundo sai)
  callDesde = inicioDaCall(membros, id) || vozDesde;
  vozCom = comunidade;
  vozCanalInfo = cv ? { id: cv.id, nome: cv.nome } : { id, nome: 'Canal de voz' };
  canalVoz = canal;
  membrosVoz = membros;
  focoId = null;
  try { garantirAudioCtx().resume(); } catch {}
  if (!micMutado && !surdo) await ligarMic();
  if (vozId !== id) return;
  bip('entrar');
  atualizarBotoes();
  await publicarPresenca();
  reconciliarPeers();
  renderTudo();
  pedirMusica(); // quem já está na call manda o que está tocando
  carregarSons();
}

function sairDaVoz({ publicar = true, navegar = true } = {}) {
  if (!vozId) return;
  const ficou = [...membrosVoz.values()].some(m => m.voz === vozId);
  if (!ficou && vozCom && callDesde) registrarCall(vozCom.id, vozId, { e: 'fim', dur: Date.now() - callDesde });
  callDesde = 0;
  pingPorPessoa.clear();
  if (telaStream) pararTela(false);
  fecharMicrofone();
  for (const id of [...peers.keys()]) fecharPeer(id);
  analisadores.clear();
  focoId = null;
  vozId = null;
  telasMudas.clear();
  numTelas = 0;
  pararMusica();
  pararSons();
  sonsCom = [];
  sonsComDe = null;
  $('popSons').hidden = true;
  $('telas').innerHTML = '';
  $('audios').innerHTML = '';
  bip('sair');
  // larga a conexão da comunidade da chamada se eu não estiver olhando ela
  const antigo = canalVoz;
  canalVoz = null;
  membrosVoz = new Map();
  vozCom = null;
  vozCanalInfo = null;
  if (antigo && antigo !== canal) { antigo.untrack().catch(() => {}); sb.removeChannel(antigo); }
  if (publicar) publicarPresenca();
  if (navegar && comunidade && canalDe(vistoId)?.tipo === 'voz') irParaUltimoTexto();
  atualizarBotoes();
  renderTudo();
}

$('pvSair').onclick = () => sairDaVoz();

/* ---------- tempo da call ----------
   O tempo é da call, não de cada um: quem entra pega o início de quem já está lá,
   e ele só zera quando todo mundo sai. */
let vozDesde = 0;   // quando EU entrei
let callDesde = 0;  // quando a call começou

function duracao(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), seg = t % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(seg).padStart(2, '0');
}
// início mais antigo conhecido entre quem está no canal de voz
function inicioDaCall(mapa, canalId) {
  let ini = 0;
  mapa.forEach(m => {
    if (m.voz !== canalId) return;
    const t = +m.callDesde || +m.vozDesde || 0;
    if (t > 1.6e12 && t <= Date.now() + 60000 && (!ini || t < ini)) ini = t;
  });
  return ini;
}

function atualizarTempoCall() {
  if (vozId && callDesde) $('pvTempo').textContent = duracao(Date.now() - callDesde);
  document.querySelectorAll('[data-call-desde]').forEach(el => { el.textContent = duracao(Date.now() - +el.dataset.callDesde); });
}
setInterval(atualizarTempoCall, 1000);

/* ---------- registro da call no chat do canal de voz ---------- */
const MARCA_CALL = '§call ';
const saidasRegistradas = new Set();

async function registrarCall(salaId, canalId, dados) {
  if (!eu) return;
  const texto = MARCA_CALL + JSON.stringify(dados);
  const { error } = await sb.from('mensagens').insert({ sala_id: salaId, canal_id: canalId, user_id: eu.id, texto });
  if (error) console.warn('registro da call', error.message);
}

// Alguém saiu da minha call: só UM de quem ficou escreve (o de menor id), pra não repetir
function alguemSaiu(id, m) {
  if (!vozId || !vozCom) return;
  const chave = id + ':' + (m.vozDesde || '');
  if (saidasRegistradas.has(chave)) return;
  saidasRegistradas.add(chave);
  const ficaram = [eu.id];
  membrosVoz.forEach((x, xid) => x.voz === vozId && xid !== id && ficaram.push(xid));
  if (ficaram.sort()[0] !== eu.id) return;
  registrarCall(vozCom.id, vozId, { e: 'saiu', u: id, n: m.apelido, dur: m.vozDesde ? Date.now() - m.vozDesde : null });
}

/* ---------- ping ----------
   RTT da conexão direta com cada pessoa (WebRTC). No painel aparece a média. */
const pingPorPessoa = new Map();
const classePing = ms => (ms < 90 ? 'ping-bom' : ms < 180 ? 'ping-medio' : 'ping-ruim');

async function medirPing() {
  if (!vozId) return;
  for (const [id, p] of peers) {
    try {
      const stats = await p.pc.getStats();
      let rtt = null, selecionado = null;
      stats.forEach(r => { if (r.type === 'transport' && r.selectedCandidatePairId) selecionado = r.selectedCandidatePairId; });
      stats.forEach(r => {
        if (r.type !== 'candidate-pair' || r.currentRoundTripTime == null) return;
        if (selecionado ? r.id === selecionado : (r.nominated && r.state === 'succeeded')) rtt = r.currentRoundTripTime;
      });
      if (rtt != null) pingPorPessoa.set(id, Math.round(rtt * 1000)); else pingPorPessoa.delete(id);
    } catch { pingPorPessoa.delete(id); }
  }
  for (const id of [...pingPorPessoa.keys()]) if (!peers.has(id)) pingPorPessoa.delete(id);
  mostrarPing();
}

// as barrinhas de sinal do painel ficam verde / amarelo / vermelho conforme o ping
function pintarSinal(ms) {
  const svg = $('painelVoz').querySelector('.pv-status svg');
  if (svg) svg.style.color = ms == null || ms < 90 ? '' : ms < 180 ? '#f5a524' : 'var(--verm)';
}

function mostrarPing() {
  const vals = [...pingPorPessoa.values()];
  // o ping aparece ao passar o mouse em "Voz conectada" (como no Discord)
  if (!vozId || !vals.length) {
    $('pvStatus').dataset.tip = vozId ? 'Ping: só aparece com mais alguém na call' : '';
    pintarSinal(null);
  } else {
    const media = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    $('pvStatus').dataset.tip = 'Ping: ' + media + ' ms';
    pintarSinal(media);
  }
  document.querySelectorAll('[data-ping-user]').forEach(s => {
    const ms = pingPorPessoa.get(s.dataset.pingUser);
    s.textContent = ms != null ? ms + ' ms' : '';
    s.className = 'ping-pessoa' + (ms != null ? ' ' + classePing(ms) : '');
    s.title = ms != null ? 'Seu ping com essa pessoa' : '';
  });
}
setInterval(medirPing, 2000);
// clicar no nome do canal no painel "Voz conectada" volta pra comunidade da chamada
$('pvCanal').onclick = () => {
  if (!vozId) return;
  if (comunidade?.id === vozCom?.id) selecionarCanal(vozId);
  else abrirComunidade(vozCom, vozId);
};

let railVozId = null;
function renderPainelVoz() {
  $('painelVoz').hidden = !vozId;
  atualizarTempoCall();
  if ($('painelMusica').hidden !== !vozId) renderMusica();
  desktop?.emChamada?.(!!vozId);
  // entrou/saiu da call: liga/desliga a tecla do apertar pra falar no PC todo
  if (!!vozId !== pttEmCall) { pttEmCall = !!vozId; if (!vozId) pttApertado = false; sincronizarPttGlobal(); }
  // bolinha de voz no ícone da comunidade: só redesenha a barra quando a chamada muda de comunidade
  if ((vozCom?.id || null) !== railVozId) { railVozId = vozCom?.id || null; renderRail(); }
  if (!vozId) return;
  $('pvCanal').textContent = `${vozCanalInfo?.nome || 'Canal de voz'} / ${vozCom?.nome || ''}`;
  $('pvCanal').title = comunidade?.id === vozCom?.id ? 'Ir pro canal de voz' : 'Voltar pra ' + (vozCom?.nome || 'chamada');
}

/* =====================================================================
   WEBRTC — conexão direta com cada pessoa do canal de voz ("perfect negotiation")
   ===================================================================== */
function reconciliarPeers() {
  membrosVoz.forEach((m, id) => { if (vozId && m.voz === vozId && !peers.has(id)) criarPeer(id); });
  for (const [id, p] of [...peers]) {
    const m = membrosVoz.get(id);
    const noMeuCanal = vozId && m && m.voz === vozId;
    // conexão aberta por um sinal recém-chegado: espera a presença da pessoa atualizar antes de fechar
    const recente = p.porSinal && Date.now() - p.criado < 8000;
    if (!noMeuCanal && !(vozId && recente)) fecharPeer(id);
  }
}

function enviarSinal(para, dados) {
  canalVoz?.send({ type: 'broadcast', event: 'sinal', payload: { de: eu.id, para, voz: vozId, dados } });
}

function criarPeer(id, porSinal = false) {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const p = { pc, polite: eu.id > id, makingOffer: false, ignoreOffer: false, fila: Promise.resolve(), senders: new Map(), criado: Date.now(), porSinal };
  peers.set(id, p);

  pc.onnegotiationneeded = async () => {
    try {
      p.makingOffer = true;
      await pc.setLocalDescription();
      enviarSinal(id, { desc: pc.localDescription.toJSON() });
    } catch (e) { console.warn('negociação', e); }
    finally { p.makingOffer = false; }
  };

  pc.onicecandidate = ({ candidate }) => candidate && enviarSinal(id, { cand: candidate.toJSON() });

  // Canal de dados direto entre os dois (posição do mouse de quem transmite).
  // "negotiated" com o mesmo id dos dois lados: não precisa de mensagem extra pra abrir.
  try {
    p.dc = pc.createDataChannel('cursor', { negotiated: true, id: 7, ordered: false, maxRetransmits: 0 });
    p.dc.onopen = () => { if (telaStream && cursorLocal !== undefined) enviarCursorPara(p); };
    p.dc.onmessage = ({ data }) => {
      try { const m = JSON.parse(data); if ('c' in m) receberCursor(id, m.c); } catch {}
    };
  } catch {}

  pc.ontrack = ({ track, streams }) => {
    const s = streams[0] || new MediaStream([track]);
    if (!streamsRemotos.has(id)) streamsRemotos.set(id, new Map());
    const mapa = streamsRemotos.get(id);
    mapa.set(s.id, s);
    s.onremovetrack = () => {
      if (!s.getTracks().length) mapa.delete(s.id);
      renderPalco(); renderAudios();
    };
    track.onunmute = () => { renderPalco(); renderAudios(); };
    renderPalco();
    renderAudios();
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') aplicarQualidade(p);
    if (pc.connectionState === 'failed') pc.restartIce();
  };

  adicionarTracksLocais(p);
  return p;
}

function receberSinal(de, voz, { desc, cand }) {
  if (!vozId || voz !== vozId) return; // sinal de outro canal de voz
  const p = peers.get(de) || criarPeer(de, true);
  const pc = p.pc;
  // Fila garante que os sinais sejam processados na ordem em que chegaram
  p.fila = p.fila.then(async () => {
    if (desc) {
      const colisao = desc.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
      p.ignoreOffer = !p.polite && colisao;
      if (p.ignoreOffer) return;
      await pc.setRemoteDescription({ type: desc.type, sdp: turbinarSdp(desc.sdp) });
      if (desc.type === 'offer') {
        await pc.setLocalDescription();
        enviarSinal(de, { desc: pc.localDescription.toJSON() });
      }
    } else if (cand) {
      try { await pc.addIceCandidate(cand); }
      catch (e) { if (!p.ignoreOffer) console.warn('ice', e); }
    }
  }).catch(e => console.warn('sinal', e));
}

function adicionarTracksLocais(p) {
  for (const stream of [telaStream, micStream]) {
    if (!stream) continue;
    for (const track of stream.getTracks()) {
      if (p.senders.has(track)) continue;
      const sender = p.pc.addTrack(track, stream);
      p.senders.set(track, sender);
      if (track.kind === 'video') preferirCodec(p.pc, sender);
    }
  }
}

// 60 fps → H264 (costuma ter aceleração por hardware, aguenta 1080p60)
// 30 fps → VP9 (texto e detalhes bem mais nítidos no mesmo bitrate)
function preferirCodec(pc, sender) {
  const tr = pc.getTransceivers().find(t => t.sender === sender);
  const codecs = RTCRtpReceiver.getCapabilities?.('video')?.codecs;
  if (!tr?.setCodecPreferences || !codecs) return;
  const ordem = qualidadeAtual().fps >= 60
    ? ['video/H264', 'video/VP9', 'video/VP8', 'video/AV1']
    : ['video/VP9', 'video/H264', 'video/VP8', 'video/AV1'];
  const rank = c => { const i = ordem.indexOf(c.mimeType); return i < 0 ? 99 : i; };
  try { tr.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b))); } catch {}
}

// Faz a conexão já começar com bitrate alto (sem isso o Chrome começa em ~300 kbps e sobe devagar)
function turbinarSdp(sdp) {
  const max = Math.round(qualidadeAtual().bitrate / 1000);
  const extra = `x-google-start-bitrate=${Math.round(max * 0.6)};x-google-min-bitrate=${Math.round(max * 0.2)};x-google-max-bitrate=${max}`;
  const pts = new Set([...sdp.matchAll(/a=rtpmap:(\d+) (VP8|VP9|H264|AV1)\/90000/g)].map(m => m[1]));
  const comFmtp = new Set([...sdp.matchAll(/a=fmtp:(\d+) /g)].map(m => m[1]));
  const saida = [];
  for (const linha of sdp.split('\r\n')) {
    const f = linha.match(/^a=fmtp:(\d+) /);
    saida.push(f && pts.has(f[1]) && !linha.includes('x-google-') ? `${linha};${extra}` : linha);
    const r = linha.match(/^a=rtpmap:(\d+) /);
    if (r && pts.has(r[1]) && !comFmtp.has(r[1])) saida.push(`a=fmtp:${r[1]} ${extra}`);
  }
  return saida.join('\r\n');
}

function removerTrackDeTodos(track) {
  peers.forEach(p => {
    const sender = p.senders.get(track);
    if (sender) {
      try { p.pc.removeTrack(sender); } catch {}
      p.senders.delete(track);
    }
  });
}

// Define bitrate e prioridade (fluidez x nitidez) do vídeo enviado
function aplicarQualidade(p) {
  const q = qualidadeAtual();
  p.senders.forEach((sender, track) => {
    if (track.kind !== 'video') return;
    const params = sender.getParameters();
    if (!params.encodings?.length) return;
    params.encodings[0].maxBitrate = q.bitrate;
    params.encodings[0].maxFramerate = q.fps;
    params.encodings[0].scaleResolutionDownBy = 1;
    params.encodings[0].priority = params.encodings[0].networkPriority = 'high';
    params.degradationPreference = q.fps >= 60 ? 'balanced' : 'maintain-resolution';
    sender.setParameters(params).catch(() => {});
  });
}

function fecharPeer(id) {
  const p = peers.get(id);
  if (p) { try { p.pc.close(); } catch {} peers.delete(id); }
  streamsRemotos.delete(id);
  cursores.delete(id);
  analisadores.delete(id);
  desligarGanho(id);
  document.getElementById('aud-' + id)?.remove();
  if (focoId === id) focoId = null;
}

/* =====================================================================
   COMPARTILHAR TELA
   ===================================================================== */
$('btnTela').onclick = $('pvTela').onclick = () => (telaStream ? pararTela(true) : compartilharTela());

// true enquanto o seletor de tela está aberto: cliques repetidos não abrem outro
let abrindoTela = false;

async function compartilharTela() {
  if (abrindoTela) return;
  if (!vozId) return toast('Entre num canal de voz pra compartilhar a tela.');
  seletorCancelado = false;
  const q = qualidadeAtual();
  abrindoTela = true;
  atualizarBotoes();
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: restricoesVideo(q),
      // restrictOwnAudio: pega o som do PC MENOS o do próprio Orbyt (voz da call e música),
      // senão quem assiste ouve a própria voz de volta
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
    if (!vozId) { s.getTracks().forEach(t => t.stop()); return; }
    const vt = s.getVideoTracks()[0];
    if ('contentHint' in vt) vt.contentHint = 'detail';
    vt.onended = () => pararTela(true); // botão "Parar compartilhamento" do navegador

    telaStream = s;
    peers.forEach(p => { adicionarTracksLocais(p); aplicarQualidade(p); });
    if (!s.getAudioTracks().length && !seletorSemSom) toast(desktop
      ? 'Compartilhando sem áudio. Pra ter som, ligue "Compartilhar o som do PC".'
      : 'Compartilhando sem áudio. Pra ter som, escolha "Tela inteira" e marque "Compartilhar áudio do sistema".', 5000);
    atualizarBotoes();
    renderTudo();
    await publicarPresenca();
  } catch (e) {
    if (e.name !== 'NotAllowedError' && !seletorCancelado) toast('Não foi possível compartilhar: ' + e.message);
  } finally {
    abrindoTela = false;
    atualizarBotoes();
  }
}

function restricoesVideo(q) {
  const v = { frameRate: { ideal: q.fps, max: q.fps } };
  if (q.width) { v.width = { ideal: q.width, max: q.width }; v.height = { ideal: q.height, max: q.height }; }
  return v;
}

function pararTela(publicar) {
  if (!telaStream) return;
  desktop?.telaParou?.();
  cursorLocal = undefined;
  peers.forEach(p => { try { if (p.dc?.readyState === 'open') p.dc.send('{"c":null}'); } catch {} });
  for (const t of telaStream.getTracks()) { removerTrackDeTodos(t); t.stop(); }
  telaStream = null;
  if (focoId === eu?.id) focoId = null;
  atualizarBotoes();
  renderTudo();
  if (publicar) publicarPresenca();
}

// Trocar a qualidade no meio da transmissão
$('selQualidade').onchange = async () => {
  if (!telaStream) return;
  const q = qualidadeAtual();
  const vt = telaStream.getVideoTracks()[0];
  try { await vt.applyConstraints(restricoesVideo(q)); } catch {}
  if ('contentHint' in vt) vt.contentHint = 'detail';
  peers.forEach(aplicarQualidade);
  toast('Qualidade: ' + q.label);
};

/* ---------- Cursor na transmissão ----------
   Jogo costuma esconder o mouse do Windows (e desenhar o próprio), aí a captura não pega
   o ponteiro. O app desktop manda a posição do mouse (0–1 na tela transmitida), ela vai
   direto pros outros pelo canal de dados e cada um desenha a setinha por cima do vídeo. */
let cursorLocal;            // última posição enviada ([x, y] ou null); undefined = sem cursor
const cursores = new Map(); // id de quem transmite → { pos, el }

function enviarCursorPara(p) {
  try { if (p.dc?.readyState === 'open') p.dc.send(JSON.stringify({ c: cursorLocal ?? null })); } catch {}
}

function receberCursor(id, pos) {
  const ok = Array.isArray(pos) && pos.length === 2 && pos.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
  const c = cursores.get(id) || {};
  c.pos = ok ? pos : null;
  c.mexeu = performance.now();
  cursores.set(id, c);
  posicionarCursor(id);
}

const SETA = '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 2l15 12.5-6.6.6 3.9 7.4-3 1.5-3.8-7.6L4 21z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>';

function posicionarCursor(id) {
  const c = cursores.get(id);
  const tile = document.querySelector(`#telas .tile[data-id="${CSS.escape(id)}"]`);
  if (!c || !tile || tile.classList.contains('minha')) return;
  const v = tile.querySelector('video');
  let el = tile.querySelector('.cursor-remoto');
  if (!el) { el = elem('div', 'cursor-remoto'); el.innerHTML = SETA; tile.insertBefore(el, v.nextSibling); }
  if (!c.pos || !v.videoWidth) { el.classList.remove('vis'); return; }
  // o vídeo fica "contain" dentro do quadro: acha a área real da imagem (sem as faixas pretas)
  const W = v.clientWidth, H = v.clientHeight, k = Math.min(W / v.videoWidth, H / v.videoHeight);
  const x = v.offsetLeft + (W - v.videoWidth * k) / 2 + c.pos[0] * v.videoWidth * k;
  const y = v.offsetTop + (H - v.videoHeight * k) / 2 + c.pos[1] * v.videoHeight * k;
  el.style.transform = `translate(${x}px, ${y}px)`;
  el.classList.add('vis');
  // parado um tempo some (em jogo de tiro o mouse fica travado no meio da tela)
  clearTimeout(c.timer);
  c.timer = setTimeout(() => el.classList.remove('vis'), 4000);
}
window.addEventListener('resize', () => cursores.forEach((_c, id) => posicionarCursor(id)));
document.addEventListener('fullscreenchange', () => setTimeout(() => cursores.forEach((_c, id) => posicionarCursor(id)), 100));

/* =====================================================================
   MÚSICA NA CALL — YouTube sincronizado
   Ninguém transmite áudio: cada pessoa toca o vídeo no próprio player do YouTube
   e o Orbyt só mantém todo mundo no mesmo ponto (fila, play/pause, pular, posição).
   O estado vai por broadcast pra quem está no mesmo canal de voz; quem entra depois
   pede o estado ("musica?") e quem já está na call responde.
   ===================================================================== */
const musicaVazia = () => ({ fila: [], tocando: false, pos: 0, v: 0, autor: '', telao: false });
let musica = musicaVazia();
let musicaRecebidaEm = performance.now();   // quando o "pos" do estado atual valia
let ytPlayer = null, ytPronto = null, ytCarregado = null; // ytCarregado = id do item que está no player
let ytLugar = null; // onde o player está: 'painel' (pequeno, na lateral) ou 'telao' (grande, no palco da call)
const lugarDoPlayer = () => (musica.telao && vozId && musica.fila.length ? 'telao' : 'painel');
let volumeMusica = guardado.ler('volMusica', 60);
let musicaRecolhida = guardado.ler('musicaRecolhida', false);
let arrastandoBarra = false;

function idDoYoutube(texto) {
  let u;
  try { u = new URL(texto.trim().replace(/^(?!https?:)/i, 'https://')); } catch { return null; }
  const h = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') || (/^\/(shorts|live|embed|v)\/([^/?#]+)/.exec(u.pathname) || [])[2];
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

const posMusica = () => musica.pos + (musica.tocando ? (performance.now() - musicaRecebidaEm) / 1000 : 0);
const fmtTempo = t => { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };

function carregarYT() {
  if (!ytPronto) {
    ytPronto = new Promise((ok, falhou) => {
      if (window.YT?.Player) return ok(window.YT);
      window.onYouTubeIframeAPIReady = () => ok(window.YT);
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      sc.onerror = () => { ytPronto = null; falhou(new Error('YouTube indisponível')); };
      document.head.appendChild(sc);
    });
  }
  return ytPronto;
}

// O YouTube liga legendas automáticas às vezes (idioma diferente do vídeo): desliga
function semLegenda() {
  try { ytPlayer?.unloadModule?.('captions'); ytPlayer?.unloadModule?.('cc'); } catch {}
}

function descartarPlayer() {
  try { ytPlayer?.destroy(); } catch {}
  ytPlayer = null;
  ytCarregado = null;
  ytLugar = null;
  $('pmPlayerBox').innerHTML = '<div id="pmPlayer"></div><div class="pm-tampa"></div>';
  const alvo = document.querySelector('#telas .tile.yt .yt-alvo');
  if (alvo) alvo.innerHTML = '<div id="ytTelaoPlayer"></div>';
}

async function garantirPlayer() {
  if (ytPlayer) return ytPlayer;
  const YT = await carregarYT();
  if (ytPlayer) return ytPlayer;
  const lugar = lugarDoPlayer() === 'telao' && $('ytTelaoPlayer') ? 'telao' : 'painel';
  if (lugar === 'painel') $('pmPlayerBox').hidden = false;
  ytLugar = lugar;
  await new Promise(pronto => {
    ytPlayer = new YT.Player(lugar === 'telao' ? 'ytTelaoPlayer' : 'pmPlayer', {
      width: '100%', height: '100%',
      playerVars: { autoplay: 0, controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3, cc_load_policy: 0, hl: 'pt-BR', origin: location.origin },
      events: {
        onReady: () => pronto(),
        onStateChange: e => {
          if (e.data === YT.PlayerState.ENDED) musicaTerminou();
          if (e.data === YT.PlayerState.PLAYING) semLegenda();
          renderControlesMusica();
        },
        onError: e => {
          const item = musica.fila[0];
          if (!item || ytCarregado !== item.id) return;
          toast([101, 150].includes(e.data) ? 'Esse vídeo não deixa tocar fora do YouTube. Pulando…' : 'Não deu pra tocar esse vídeo. Pulando…', 3500);
          musicaTerminou();
        },
      },
    });
  });
  aplicarVolumeMusica();
  return ytPlayer;
}

// Deixa o player igual ao estado combinado
async function aplicarMusica() {
  renderMusica();
  renderPalco(); // mostra ou tira o telão
  if (ytPlayer && ytLugar !== lugarDoPlayer()) descartarPlayer();
  const item = musica.fila[0];
  if (!item) {
    ytCarregado = null;
    try { ytPlayer?.stopVideo(); } catch {}
    return;
  }
  let p;
  try { p = await garantirPlayer(); } catch { return toast('Não deu pra carregar o player do YouTube.'); }
  const alvo = posMusica();
  if (ytCarregado !== item.id) {
    ytCarregado = item.id;
    if (musica.tocando) p.loadVideoById({ videoId: item.video, startSeconds: alvo });
    else p.cueVideoById({ videoId: item.video, startSeconds: alvo });
  } else {
    if (Math.abs((p.getCurrentTime?.() || 0) - alvo) > 2.5) p.seekTo(alvo, true);
    if (musica.tocando) p.playVideo(); else p.pauseVideo();
  }
  aplicarVolumeMusica();
}

function aplicarVolumeMusica() {
  if (!ytPlayer?.setVolume) return;
  ytPlayer.setVolume(volumeMusica);
  if (surdo || !volumeMusica) ytPlayer.mute(); else ytPlayer.unMute();
}

// Muda o estado e avisa a call
function publicarMusica(mudar) {
  if (!vozId || !eu) return;
  const atual = { ...musica, pos: posMusica() };
  musica = { ...atual, ...mudar, v: musica.v + 1, autor: eu.id };
  if (!musica.fila.length) musica.telao = false; // fila acabou: o telão fecha
  musicaRecebidaEm = performance.now();
  aplicarMusica();
  canalVoz?.send({ type: 'broadcast', event: 'musica', payload: { voz: vozId, estado: musica } });
}

function receberMusica(payload) {
  const e = payload?.estado;
  if (!vozId || payload.voz !== vozId || !e || !Array.isArray(e.fila)) return;
  // a versão mais nova vence; empate: desempata pelo id de quem mandou (todo mundo chega no mesmo)
  if (e.v < musica.v || (e.v === musica.v && String(e.autor) <= String(musica.autor))) return;
  const antes = musica.fila.map(i => i.id);
  musica = {
    fila: e.fila.filter(i => i && /^[\w-]{11}$/.test(i.video)).slice(0, 100).map(i => ({
      id: String(i.id).slice(0, 40), video: i.video, titulo: String(i.titulo || 'Vídeo do YouTube').slice(0, 160),
      canal: i.canal ? String(i.canal).slice(0, 80) : '', thumb: `https://i.ytimg.com/vi/${i.video}/mqdefault.jpg`,
      por: String(i.por || ''),
    })),
    tocando: !!e.tocando, pos: Math.max(0, +e.pos || 0), v: +e.v || 0, autor: String(e.autor || ''),
    telao: !!e.telao,
  };
  musicaRecebidaEm = performance.now();
  // avisa quando alguém adiciona música
  const nova = musica.fila.find(i => !antes.includes(i.id) && i.por !== eu?.id);
  if (nova && antes.length + 1 === musica.fila.length) toast(`${perfis.get(nova.por)?.apelido || 'Alguém'} adicionou: ${nova.titulo}`, 3000);
  aplicarMusica();
}

// Entrei na call: pergunta o que está tocando
function pedirMusica() {
  if (!vozId) return;
  canalVoz?.send({ type: 'broadcast', event: 'musica?', payload: { voz: vozId } });
}
function responderMusica(payload) {
  if (!vozId || payload?.voz !== vozId || !musica.v) return;
  // um atraso aleatório evita todo mundo responder ao mesmo tempo
  setTimeout(() => {
    if (!vozId) return;
    canalVoz?.send({ type: 'broadcast', event: 'musica', payload: { voz: vozId, estado: { ...musica, pos: posMusica() } } });
  }, 100 + Math.random() * 500);
}

function musicaTerminou() {
  const item = musica.fila[0];
  if (!item || ytCarregado !== item.id) return;
  publicarMusica({ fila: musica.fila.slice(1), pos: 0, tocando: musica.fila.length > 1 });
}

function pararMusica() {
  fecharResultados('resMusica');
  musica = musicaVazia();
  descartarPlayer();
  $('pmPlayerBox').hidden = true;
  renderMusica();
}

/* ---------- interface ---------- */
function renderMusica() {
  const painel = $('painelMusica');
  painel.hidden = !vozId;
  if (!vozId) return;
  painel.classList.toggle('recolhido', musicaRecolhida);
  const telao = !!(musica.telao && musica.fila.length);
  $('pmTitulo').innerHTML = ic(telao ? 'monitor' : 'music', 14) + (telao ? ' Telão' : ' Música');
  $('pmTitulo').classList.toggle('telao', telao);
  $('pmRecolher').innerHTML = ic(musicaRecolhida ? 'chevronUp' : 'chevronDown', 16);
  $('pmRecolher').dataset.tip = musicaRecolhida ? 'Mostrar player' : 'Recolher';
  const item = musica.fila[0];
  const proximas = musica.fila.slice(1);
  $('pmQtd').textContent = proximas.length ? `· ${proximas.length} na fila` : '';
  $('pmPlayerBox').hidden = !item || ytLugar === 'telao' || lugarDoPlayer() === 'telao';
  $('pmInfo').hidden = $('pmProgresso').hidden = $('pmControles').hidden = !item;
  if (item) {
    $('pmNome').textContent = item.titulo;
    $('pmNome').title = item.titulo;
    const quem = item.por === eu?.id ? 'você' : perfis.get(item.por)?.apelido || 'alguém';
    $('pmSub').textContent = (item.canal ? item.canal + ' · ' : '') + 'pedido por ' + quem;
  }
  const fila = $('pmFila');
  fila.innerHTML = '';
  proximas.forEach((i, n) => {
    const li = elem('li', 'pm-item');
    const img = document.createElement('img');
    img.src = i.thumb; img.alt = ''; img.loading = 'lazy';
    const nome = elem('span', '', `${n + 1}. ${i.titulo}`);
    nome.title = i.titulo;
    const del = elem('button');
    del.innerHTML = ic('x', 14);
    del.title = 'Tirar da fila';
    del.onclick = () => publicarMusica({ fila: musica.fila.filter(x => x.id !== i.id) });
    li.append(img, nome, del);
    fila.appendChild(li);
  });
  renderControlesMusica();
}

function renderControlesMusica() {
  $('pmPlay').innerHTML = ic(musica.tocando ? 'pause' : 'play', 16);
  $('pmTelao').classList.toggle('ativo', !!musica.telao);
  $('pmTelao').dataset.tip = musica.telao ? 'Tirar do telão (volta a ser só música)' : 'Ver o vídeo no telão (todo mundo da call)';
  const t = document.querySelector('#telas .tile.yt');
  if (t) {
    const b = t.querySelector('[data-a="play"]');
    b.innerHTML = ic(musica.tocando ? 'pause' : 'play', 18);
    b.title = musica.tocando ? 'Pausar pra todo mundo' : 'Tocar pra todo mundo';
  }
}

$('pmPlay').onclick = () => {
  if (!musica.fila.length) return;
  publicarMusica({ tocando: !musica.tocando });
};
$('pmPular').onclick = () => {
  if (!musica.fila.length) return;
  publicarMusica({ fila: musica.fila.slice(1), pos: 0, tocando: musica.fila.length > 1 });
};
// avança ou volta alguns segundos pra todo mundo
function saltarMusica(seg) {
  if (!musica.fila.length) return;
  const dur = ytPlayer?.getDuration?.() || 0;
  let p = posMusica() + seg;
  p = Math.max(0, dur ? Math.min(dur - 1, p) : p);
  publicarMusica({ pos: p });
}
$('pmVoltar').onclick = () => saltarMusica(-10);
$('pmAvancar').onclick = () => saltarMusica(10);

$('pmTelao').onclick = () => {
  if (!musica.fila.length) return;
  publicarMusica({ telao: !musica.telao });
};
$('pmRecolher').onclick = () => {
  musicaRecolhida = !musicaRecolhida;
  guardado.salvar('musicaRecolhida', musicaRecolhida);
  renderMusica();
};
$('pmVol').value = volumeMusica;
pintarRange($('pmVol'));
$('pmVol').oninput = () => {
  volumeMusica = +$('pmVol').value;
  guardado.salvar('volMusica', volumeMusica);
  pintarRange($('pmVol'));
  aplicarVolumeMusica();
};
// barra de progresso: arrastar muda a posição pra todo mundo
$('pmBarra').oninput = () => { arrastandoBarra = true; };
$('pmBarra').onchange = () => {
  arrastandoBarra = false;
  const dur = ytPlayer?.getDuration?.() || 0;
  if (dur) publicarMusica({ pos: ($('pmBarra').value / 1000) * dur });
};

// Põe um vídeo na fila (se não tiver nada tocando, toca direto)
async function adicionarMusica(video, meta = null, { telao = false } = {}) {
  if (!vozId) return toast('Entre num canal de voz pra tocar música na call.', 3500);
  if (musica.fila.length >= 100) return toast('A fila está cheia (100 músicas).');
  let d = meta;
  if (!d?.titulo) {
    // título e canal pela mesma função da prévia de links
    const p = await buscarPrevia('https://www.youtube.com/watch?v=' + video);
    d = { titulo: p?.titulo, canal: (p?.descricao || '').replace(/^Canal: /, '') };
  }
  if (!vozId) return;
  const item = {
    id: crypto.randomUUID(), video, titulo: d?.titulo || 'Vídeo do YouTube',
    canal: d?.canal || '', thumb: `https://i.ytimg.com/vi/${video}/mqdefault.jpg`, por: eu.id,
  };
  const vazia = !musica.fila.length;
  publicarMusica({ ...(vazia ? { fila: [item], pos: 0, tocando: true } : { fila: [...musica.fila, item] }), ...(telao ? { telao: true } : {}) });
  toast((vazia ? (telao ? 'No telão: ' : 'Tocando agora: ') : `Na fila (#${musica.fila.length - 1}): `) + item.titulo, 2800);
}

/* ---------- busca de música (/m no chat ou o campo do painel) ---------- */
const ERROS_BUSCA = {
  'sem-chave': 'A busca por nome ainda não foi ligada (falta a chave YOUTUBE_API_KEY na Vercel). Por enquanto, cole o link do YouTube.',
  'cota': 'Acabaram as buscas do YouTube por hoje. Cole o link do vídeo que funciona igual.',
  'chave-invalida': 'A chave do YouTube configurada na Vercel não está funcionando.',
  'falha': 'Não deu pra buscar agora. Tente de novo.',
};
const buscas = new Map(); // cache da sessão: termo -> resposta

function buscarMusicas(q) {
  const chave = q.toLowerCase();
  if (!buscas.has(chave)) {
    buscas.set(chave, fetch('/api/buscar?q=' + encodeURIComponent(q))
      .then(r => r.json()).catch(() => ({ erro: 'falha' }))
      .then(r => { if (r.erro) buscas.delete(chave); return r; }));
  }
  return buscas.get(chave);
}

const resultadosAbertos = { resMusica: null }; // caixa -> lista de resultados

function fecharResultados(caixa) {
  resultadosAbertos[caixa] = null;
  $(caixa).hidden = true;
  $(caixa).innerHTML = '';
}

// Busca e mostra 5 opções numeradas na caixa (só quem buscou vê)
const buscaTelao = {}; // a busca aberta foi pelo /v (vai pro telão)
async function mostrarResultados(caixa, q, { telao = false } = {}) {
  if (!vozId) return toast('Entre num canal de voz pra tocar música ou vídeo na call.', 3500);
  buscaTelao[caixa] = telao;
  const box = $(caixa);
  box.hidden = false;
  box.innerHTML = '';
  box.appendChild(elem('div', 'rm-carregando', `Procurando "${q}" no YouTube…`));
  const r = await buscarMusicas(q);
  if (box.hidden) return; // fechou enquanto buscava
  if (r.erro || !r.resultados?.length) {
    fecharResultados(caixa);
    return toast(r.erro ? ERROS_BUSCA[r.erro] || ERROS_BUSCA.falha : `Nada encontrado pra "${q}".`, 6000);
  }
  resultadosAbertos[caixa] = r.resultados;
  box.innerHTML = '';
  const topo = elem('div', 'rm-topo');
  topo.innerHTML = ic(telao ? 'monitor' : 'music', 14);
  topo.append(elem('b', '', `"${q}"`), elem('span', 'rm-so-voce', 'só você vê isso'));
  const x = elem('button');
  x.type = 'button';
  x.title = 'Fechar (Esc)';
  x.innerHTML = ic('x', 14);
  x.onclick = () => fecharResultados(caixa);
  topo.appendChild(x);
  box.appendChild(topo);
  r.resultados.forEach((m, i) => {
    const b = elem('button', 'rm-item');
    b.type = 'button';
    const img = document.createElement('img');
    img.src = `https://i.ytimg.com/vi/${m.video}/mqdefault.jpg`; img.alt = ''; img.loading = 'lazy';
    const t = elem('div', 'rm-txt');
    t.append(elem('b', '', m.titulo), elem('span', '', [m.canal, m.ao_vivo ? 'AO VIVO' : m.duracao ? fmtTempo(m.duracao) : ''].filter(Boolean).join(' · ')));
    b.append(elem('span', 'rm-num', String(i + 1)), img, t);
    b.title = m.titulo;
    b.onclick = () => escolherResultado(caixa, i);
    box.appendChild(b);
  });
  box.appendChild(elem('div', 'rm-dica', 'Digite o número (1 a 5) e Enter, ou clique. Esc fecha.'));
  const box2 = $('mensagens');
  box2.scrollTop = box2.scrollHeight;
}

function escolherResultado(caixa, i) {
  const m = resultadosAbertos[caixa]?.[i];
  if (!m) return false;
  fecharResultados(caixa);
  adicionarMusica(m.video, { titulo: m.titulo, canal: m.canal }, { telao: !!buscaTelao[caixa] });
  return true;
}


// a cada segundo: atualiza o tempo e corrige quem ficou fora de sincronia
setInterval(() => {
  if (!vozId || !ytPlayer?.getCurrentTime || !musica.fila[0]) return;
  const atual = ytPlayer.getCurrentTime() || 0;
  const dur = ytPlayer.getDuration?.() || 0;
  $('pmTempo').textContent = fmtTempo(atual);
  $('pmDuracao').textContent = fmtTempo(dur);
  if (!arrastandoBarra) { $('pmBarra').value = dur ? Math.round((atual / dur) * 1000) : 0; pintarRange($('pmBarra')); }
  const t = document.querySelector('#telas .tile.yt');
  if (t) {
    t.querySelector('[data-a="tempo"]').textContent = fmtTempo(atual);
    t.querySelector('[data-a="dur"]').textContent = fmtTempo(dur);
    const r = t.querySelector('[data-a="barra"]');
    if (!arrastandoBarra) { r.value = dur ? Math.round((atual / dur) * 1000) : 0; pintarRange(r); }
  }
  const estado = ytPlayer.getPlayerState?.();
  if (musica.tocando && estado === 1 && Math.abs(atual - posMusica()) > 3) ytPlayer.seekTo(posMusica(), true);
  if (musica.tocando && (estado === 2 || estado === 5) && ytCarregado === musica.fila[0].id) ytPlayer.playVideo();
}, 1000);

/* =====================================================================
   APP DESKTOP (Orbyt para Windows): seletor de tela próprio e atalhos globais
   ===================================================================== */
const desktop = window.orbytDesktop || null;

// versão no pé da barra da esquerda (ao lado da sua foto); clicar abre "atualizações"
{
  const v = versaoApp();
  const b = $('railVersao');
  b.textContent = desktop && v ? 'v' + v : 'web';
  b.dataset.tip = desktop && v ? `Orbyt ${v} · ver atualizações` : 'Versão web · ver atualizações';
  b.onclick = () => { abrirAtualizacoes(); fecharMenuMobile(); };
}

let seletorCancelado = false;   // o usuário fechou o seletor (não mostra erro)
let seletorSemSom = false;      // escolheu compartilhar sem o som do PC
let stFontes = [], stAba = 'tela', stEscolha = null, stRespondido = true;

// posição do mouse na tela transmitida → vai pra quem assiste (ver "Cursor na transmissão")
desktop?.aoCursor?.(pos => {
  if (!telaStream) return;
  cursorLocal = pos;
  peers.forEach(enviarCursorPara);
});

/* ---------- atualização automática do app (Orbyt 1.1+) ---------- */
// fase da atualização mostrada no canal "atualizações":
// null | procurando | baixando | pronta | em-dia | erro
let estadoAtt = { fase: null };

function mostrarAtualizacao(info) {
  if (!info) return;
  if (info.estado === 'baixando') {
    estadoAtt = { ...estadoAtt, fase: 'baixando', pct: info.pct ?? estadoAtt.pct ?? 0 };
    return renderPainelVersao();
  }
  if (info.estado !== 'pronta') return;
  estadoAtt = { fase: 'pronta', versao: info.versao };
  renderPainelVersao();
  $('aaTitulo').textContent = `Nova versão do Orbyt pronta (${info.versao})`;
  $('aaSub').textContent = vozId ? 'Você está numa call: dá pra atualizar depois, ao sair do Orbyt.' : 'Reinicie pra atualizar. Leva uns segundos.';
  $('avisoAtualizacao').hidden = false;
}
if (desktop?.aoAtualizacao) {
  desktop.aoAtualizacao(mostrarAtualizacao);
  desktop.estadoAtualizacao?.().then(mostrarAtualizacao).catch(() => {});
  $('aaInstalar').onclick = reiniciarEAtualizar;
  $('aaFechar').onclick = () => { $('avisoAtualizacao').hidden = true; toast('Tudo bem: a atualização entra quando você sair do Orbyt.', 3500); };
}

async function reiniciarEAtualizar() {
  if (vozId && !(await confirmar('Reiniciar agora?', 'Você vai sair da call por alguns segundos enquanto o Orbyt atualiza.', 'Reiniciar'))) return;
  for (const b of [$('aaInstalar'), $('nvAcao')]) if (b) { b.disabled = true; b.textContent = 'Reiniciando…'; }
  desktop.instalarAtualizacao();
}

// "1.10.0" > "1.9.2"
const versaoMaior = (a, b) => {
  const pa = String(a).replace(/^v/, '').split('.').map(Number), pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};
const LINK_INSTALADOR = 'https://github.com/JoseOtavioSantin/Orbyt/releases/latest/download/Orbyt-Setup.exe';

// Painel no topo do canal "atualizações": sua versão, a última e o botão de atualizar
function renderPainelVersao() {
  const caixa = $('novVersao');
  if (!caixa) return;
  const atual = versaoApp();
  const ultima = novidades?.lista?.[0]?.tag?.replace(/^v/, '') || null;
  const podeProcurar = !!desktop?.procurarAtualizacao;
  let titulo, sub, botao = null; // botao = { txt, acao, primario, link }

  if (!desktop) {
    titulo = 'Você está na versão web';
    sub = 'No navegador o Orbyt já abre sempre na versão mais nova.' + (ultima ? ` O app para Windows está na v${ultima}.` : '');
    botao = { txt: 'Baixar o app', link: LINK_INSTALADOR };
  } else if (estadoAtt.fase === 'pronta') {
    titulo = `A v${estadoAtt.versao} já foi baixada`;
    sub = 'Reinicie pra terminar de atualizar. Leva uns segundos.';
    botao = { txt: 'Reiniciar e atualizar', acao: reiniciarEAtualizar, primario: true };
  } else if (estadoAtt.fase === 'baixando') {
    titulo = `Baixando${estadoAtt.versao ? ' a v' + estadoAtt.versao : ' a versão nova'}…`;
    sub = `${estadoAtt.pct || 0}% · quando terminar, aparece o botão pra reiniciar.`;
  } else if (estadoAtt.fase === 'procurando') {
    titulo = 'Procurando atualização…';
    sub = 'Só um instante.';
  } else if (!podeProcurar && atual && ultima && versaoMaior(ultima, atual)) {
    // app antigo, sem o botão de procurar: baixa o instalador novo
    titulo = `Tem versão nova: v${ultima}`;
    sub = `Você está na v${atual}. Baixe e instale por cima, suas coisas continuam aqui.`;
    botao = { txt: `Baixar v${ultima}`, link: LINK_INSTALADOR, primario: true };
  } else {
    const emDia = estadoAtt.fase === 'em-dia' || (atual && ultima && !versaoMaior(ultima, atual));
    titulo = atual ? `Você está na v${atual}` : 'App para Windows';
    sub = estadoAtt.fase === 'erro' ? 'Não deu pra procurar agora: ' + (estadoAtt.msg || 'erro desconhecido') + '. Tente de novo ou baixe o instalador.'
      : emDia ? 'Essa é a versão mais nova. ✨'
      : ultima ? `A última versão é a v${ultima}.` : 'Clique pra ver se tem versão nova.';
    botao = podeProcurar
      ? { txt: 'Procurar atualização', acao: procurarAtualizacaoAgora, primario: !emDia }
      : emDia ? null : { txt: 'Baixar instalador', link: LINK_INSTALADOR };
    if (estadoAtt.fase === 'erro' && podeProcurar) botao.txt = 'Tentar de novo';
  }

  caixa.innerHTML = '';
  const ico = elem('span', 'nv-ic');
  ico.innerHTML = ic(estadoAtt.fase === 'pronta' || estadoAtt.fase === 'baixando' ? 'download' : 'rotateCw', 20);
  caixa.classList.toggle('girando', estadoAtt.fase === 'procurando');
  const txt = elem('div', 'nv-txt');
  txt.append(elem('b', '', titulo), elem('small', '', sub));
  caixa.append(ico, txt);
  if (estadoAtt.fase === 'baixando') {
    const barra = elem('div', 'nv-barra');
    barra.appendChild(elem('span')).style.width = (estadoAtt.pct || 0) + '%';
    txt.appendChild(barra);
  }
  if (botao) {
    const b = elem(botao.link ? 'a' : 'button', 'btn' + (botao.primario ? ' primario' : ''), botao.txt);
    b.id = 'nvAcao';
    if (botao.link) { b.href = botao.link; b.target = '_blank'; b.rel = 'noopener'; }
    else b.onclick = botao.acao;
    caixa.appendChild(b);
  }
}

async function procurarAtualizacaoAgora() {
  estadoAtt = { fase: 'procurando' };
  renderPainelVersao();
  let r;
  try { r = await desktop.procurarAtualizacao(); } catch (e) { r = { estado: 'erro', msg: e.message }; }
  // o aviso de "pronta" pode ter chegado enquanto esperava
  if (estadoAtt.fase === 'pronta' && r?.estado !== 'pronta') return renderPainelVersao();
  if (r?.estado === 'pronta') return mostrarAtualizacao(r);
  if (r?.estado === 'baixando') estadoAtt = { fase: 'baixando', versao: r.versao, pct: estadoAtt.pct || 0 };
  else if (r?.estado === 'em-dia') { estadoAtt = { fase: 'em-dia' }; toast('Você já está na versão mais nova.'); }
  else estadoAtt = { fase: 'erro', msg: r?.msg };
  renderPainelVersao();
}

if (desktop) {
  document.documentElement.classList.add('desktop');
  desktop.aoEscolherTela(abrirSeletorTela);
  desktop.aoAtalho(qual => {
    if (!comunidade) return;
    if (qual === 'mic') alternarMic();
    if (qual === 'surdo') alternarSurdo();
  });
}

function abrirSeletorTela(fontes) {
  if (!stRespondido) responderSeletor(false); // pedido anterior perdido
  stFontes = fontes || [];
  stEscolha = null;
  stRespondido = false;
  stAba = 'tela';
  $('stAudio').checked = true;
  renderSeletor();
  $('seletorTela').showModal();
}

function renderSeletor() {
  document.querySelectorAll('[data-st]').forEach(b => b.classList.toggle('ativa', b.dataset.st === stAba));
  const grade = $('stGrade');
  grade.innerHTML = '';
  const lista = stFontes.filter(f => f.tipo === stAba);
  if (!lista.length) grade.appendChild(elem('p', 'st-vazio', stAba === 'tela' ? 'Nenhuma tela encontrada.' : 'Nenhuma janela aberta.'));
  lista.forEach((f, i) => {
    const item = elem('button', 'st-item' + (f.id === stEscolha ? ' sel' : ''));
    const thumb = elem('div', 'st-thumb');
    if (f.miniatura?.startsWith('data:image/')) thumb.style.backgroundImage = `url("${f.miniatura}")`;
    else thumb.innerHTML = ic(f.tipo === 'tela' ? 'monitor' : 'appWindow', 32);
    const nome = elem('div', 'st-nome');
    if (f.icone?.startsWith('data:image/')) { const im = document.createElement('img'); im.src = f.icone; im.alt = ''; nome.appendChild(im); }
    nome.appendChild(elem('span', '', f.tipo === 'tela' && stFontes.filter(x => x.tipo === 'tela').length > 1 ? `Tela ${i + 1}` : f.nome));
    item.append(thumb, nome);
    item.title = f.nome;
    item.onclick = () => { stEscolha = f.id; renderSeletor(); };
    item.ondblclick = () => { stEscolha = f.id; responderSeletor(true); };
    grade.appendChild(item);
  });
  $('stOk').disabled = !stEscolha;
}

function responderSeletor(ok) {
  if (stRespondido) return;
  stRespondido = true;
  const escolha = ok && stEscolha ? { id: stEscolha, audio: $('stAudio').checked } : null;
  seletorCancelado = !escolha;
  seletorSemSom = !!escolha && !escolha.audio;
  desktop.responderTela(escolha);
  if ($('seletorTela').open) $('seletorTela').close();
}

document.querySelectorAll('[data-st]').forEach(b => b.onclick = () => {
  stAba = b.dataset.st;
  $('stAudio').checked = stAba === 'tela'; // som do PC faz mais sentido com a tela inteira
  renderSeletor();
});
$('stOk').onclick = () => responderSeletor(true);
$('stCancelar').onclick = $('stFechar').onclick = () => responderSeletor(false);
$('seletorTela').addEventListener('close', () => responderSeletor(false)); // Esc

/* =====================================================================
   MICROFONE, ENSURDECER E VOLUME
   ===================================================================== */
$('btnMic').onclick = $('btnMicMini').onclick = alternarMic;
$('btnSurdo').onclick = $('btnSurdoMini').onclick = alternarSurdo;
document.addEventListener('keydown', e => {
  if (!comunidade || $('modal').open || e.ctrlKey || e.altKey || e.metaKey) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (modoPtt && e.code === teclaPtt.code) return; // a tecla é do apertar pra falar
  if (e.key.toLowerCase() === 'm') alternarMic();
});

/* ---------- APERTAR PRA FALAR ----------
   Segurando a tecla (ou botão lateral do mouse) o mic transmite; soltou, corta
   (com 200 ms de folga pra não comer o fim da palavra). Funciona com o Orbyt na frente. */
let timerSoltarPtt = null;
let gravandoPtt = false;
const emCampoDeTexto = () => ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;

function pttMudou(apertado) {
  clearTimeout(timerSoltarPtt);
  if (!apertado) {
    if (!pttApertado) return;
    timerSoltarPtt = setTimeout(() => { pttApertado = false; aplicarPtt(); }, 200);
    return;
  }
  if (pttApertado) return;
  pttApertado = true;
  aplicarPtt();
}
function aplicarPtt() {
  micStream?.getAudioTracks().forEach(t => (t.enabled = transmitindoVoz()));
  atualizarBotoes();
}

const nomeTecla = e => {
  if (e.type?.startsWith('mouse')) return 'Mouse ' + (e.button + 1);
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  if (/^Numpad/.test(e.code)) return 'Num ' + e.code.slice(6);
  const nomes = { Space: 'Espaço', CapsLock: 'Caps Lock', ShiftLeft: 'Shift esq.', ShiftRight: 'Shift dir.', ControlLeft: 'Ctrl esq.',
    ControlRight: 'Ctrl dir.', AltLeft: 'Alt', AltRight: 'Alt Gr', Backquote: "'", Tab: 'Tab', Backslash: '\\' };
  return nomes[e.code] || e.code;
};
const codigoMouse = e => 'Mouse' + e.button;

window.addEventListener('keydown', e => {
  if (gravandoPtt) return;
  if (!modoPtt || !vozId || e.code !== teclaPtt.code || e.repeat) return;
  if (emCampoDeTexto() && !/^(Shift|Control|Alt|CapsLock|F\d)/.test(e.code)) return; // digitando no chat
  pttMudou(true);
}, true);
window.addEventListener('keyup', e => { if (modoPtt && e.code === teclaPtt.code) pttMudou(false); }, true);
window.addEventListener('mousedown', e => {
  if (gravandoPtt || !modoPtt || !vozId || e.button < 3 || codigoMouse(e) !== teclaPtt.code) return;
  e.preventDefault(); // botão lateral: não volta a página
  pttMudou(true);
}, true);
window.addEventListener('mouseup', e => { if (modoPtt && codigoMouse(e) === teclaPtt.code) { e.preventDefault(); pttMudou(false); } }, true);
// trocou de janela: solta (a não ser que o app esteja ouvindo a tecla no PC todo)
window.addEventListener('blur', () => { if (!pttGlobal) pttMudou(false); });

// App desktop 1.3+: a tecla funciona dentro do jogo. Só liga enquanto está numa call.
let pttGlobal = false;
desktop?.aoPtt?.(apertado => { if (modoPtt && vozId && !gravandoPtt) pttMudou(apertado); });
async function sincronizarPttGlobal() {
  if (!desktop?.ptt) return;
  const querer = modoPtt && !!vozId;
  try { pttGlobal = querer ? !!(await desktop.ptt(teclaPtt)) : (await desktop.ptt(null), false); }
  catch { pttGlobal = false; }
  if ($('pttLinha')) renderEntrada();
}

function renderEntrada() {
  document.querySelectorAll('[data-entrada]').forEach(b => b.classList.toggle('sel', (b.dataset.entrada === 'ptt') === modoPtt));
  $('pttLinha').hidden = !modoPtt;
  $('pttTecla').textContent = teclaPtt.nome;
  $('pttDica').textContent = !desktop ? 'No navegador funciona com o Orbyt aberto na frente. No app para Windows funciona até dentro do jogo.'
    : !desktop.ptt ? 'Atualize o app pra funcionar dentro do jogo (por enquanto só com o Orbyt na frente).'
    : 'Funciona em qualquer janela, até dentro do jogo.';
}
document.querySelectorAll('[data-entrada]').forEach(b => (b.onclick = () => {
  modoPtt = b.dataset.entrada === 'ptt';
  guardado.salvar('modoPtt', modoPtt);
  pttApertado = false;
  renderEntrada();
  aplicarEstadoAudio();
  sincronizarPttGlobal();
  toast(modoPtt ? `Apertar pra falar: segure ${teclaPtt.nome} pra falar.` : 'Detecção de voz: o mic fica aberto enquanto ligado.', 2600);
}));
$('pttTrocar').onclick = () => {
  if (gravandoPtt) return;
  gravandoPtt = true;
  $('pttTecla').textContent = 'Aperte uma tecla…';
  $('pttTecla').classList.add('gravando');
  const fim = (nova) => {
    window.removeEventListener('keydown', tecla, true);
    window.removeEventListener('mousedown', mouse, true);
    gravandoPtt = false;
    $('pttTecla').classList.remove('gravando');
    if (nova) { teclaPtt = nova; guardado.salvar('teclaPtt', teclaPtt); toast('Tecla do apertar pra falar: ' + nova.nome, 2000); sincronizarPttGlobal(); }
    renderEntrada();
    atualizarBotoes();
  };
  const tecla = e => {
    e.preventDefault(); e.stopPropagation();
    if (e.code === 'Escape') return fim(null);
    fim({ code: e.code, nome: nomeTecla(e) });
  };
  const mouse = e => {
    if (e.button < 3) return; // esquerdo/direito/meio ficam pro uso normal
    e.preventDefault(); e.stopPropagation();
    fim({ code: codigoMouse(e), nome: nomeTecla(e) });
  };
  setTimeout(() => {
    window.addEventListener('keydown', tecla, true);
    window.addEventListener('mousedown', mouse, true);
  }, 0);
};
renderEntrada();

/* ---------- dispositivos de áudio (microfone e saída) ---------- */
function garantirAudioCtx() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
    if (saidaDisp) audioCtx.setSinkId?.(saidaDisp).catch(() => {});
  }
  return audioCtx;
}
const podeEscolherSaida = 'setSinkId' in AudioContext.prototype;

// manda todos os sons do Orbyt (vozes, telas, avisos, teste de voz) pra saída escolhida
function aplicarSaida() {
  const id = saidaDisp || '';
  audioCtx?.setSinkId?.(id).catch(() => {});
  ctxRuido?.setSinkId?.(id).catch(() => {});
  document.querySelectorAll('#audios audio, #telas .tile:not(.minha) video').forEach(el => el.setSinkId?.(id).catch(() => {}));
}

async function renderDispositivos() {
  let lista = [];
  try { lista = await navigator.mediaDevices.enumerateDevices(); } catch {}
  // "default" e "communications" são atalhos do Windows: o "Padrão" já cobre
  const reais = tipo => lista.filter(d => d.kind === tipo && d.deviceId && !['default', 'communications'].includes(d.deviceId));
  const preencher = (sel, tipo, atual, nomeBase) => {
    const ds = reais(tipo);
    sel.innerHTML = '';
    sel.appendChild(new Option('Padrão do Windows', ''));
    ds.forEach((d, i) => sel.appendChild(new Option(d.label || `${nomeBase} ${i + 1}`, d.deviceId)));
    // o escolhido está desconectado agora: continua na lista, marcado
    if (atual && !ds.some(d => d.deviceId === atual)) sel.appendChild(new Option('(desconectado)', atual));
    sel.value = atual || '';
  };
  preencher($('pcMicDisp'), 'audioinput', micDisp, 'Microfone');
  preencher($('pcSaidaDisp'), 'audiooutput', saidaDisp, 'Saída');
  $('pcSaidaLinha').hidden = !podeEscolherSaida;
}

$('pcMicDisp').onchange = async () => {
  micDisp = $('pcMicDisp').value;
  guardado.salvar('micDisp', micDisp);
  await reabrirMic();
  if (testeVoz) iniciarTesteVoz();
  toast(micStream ? 'Microfone trocado na call.' : 'Microfone escolhido. Vale na próxima call.', 2200);
};
$('pcSaidaDisp').onchange = () => {
  saidaDisp = $('pcSaidaDisp').value;
  guardado.salvar('saidaDisp', saidaDisp);
  aplicarSaida();
  setTimeout(() => bip('entrar'), 150); // um "plim" pra conferir de onde sai o som
};
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (!$('config').hidden) renderDispositivos(); });

/* ---------- supressão de ruído ----------
   "ia": RNNoise (rede neural, roda no próprio PC) — tira latido, teclado, ventilador, barulho de rua
   "navegador": supressão padrão do Chrome/Edge (leve)
   "off": som cru do microfone */
let modoRuido = guardado.ler('ruido', 'ia');
let micBruto = null;        // stream original do microfone
let micProc = null;         // stream já tratado (ruído/efeito). O micStream é um "envelope" com id fixo
                            // durante a call: trocar tratamento/efeito só troca a faixa dentro dele.
let micTratamento = null;   // nós de áudio do tratamento (pra desmontar depois)
let ctxRuido = null;        // AudioContext a 48 kHz (o RNNoise exige essa taxa)
let rnnoisePronto = null;   // Promise com o binário wasm carregado

let efeitoVoz = guardado.ler('efeitoVoz', 'normal');
if (!['normal', 'esquilo', 'monstro', 'radio'].includes(efeitoVoz)) efeitoVoz = 'normal'; // Robô e Eco saíram
let efeitosPronto = null;   // Promise do worklet de tom (efeitos-voz.js)

// Um AudioContext só pro microfone, a 48 kHz (o RNNoise exige essa taxa)
function garantirCtxMic() {
  if (!ctxRuido) {
    ctxRuido = new AudioContext({ sampleRate: 48000 });
    if (saidaDisp) ctxRuido.setSinkId?.(saidaDisp).catch(() => {}); // o "Testar voz" sai por aqui
  }
  return ctxRuido;
}

function carregarRnnoise() {
  if (!rnnoisePronto) {
    rnnoisePronto = (async () => {
      const lib = await import('./vendor/ruido/index.js');
      garantirCtxMic();
      const [wasm] = await Promise.all([
        lib.loadRnnoise({ url: 'vendor/ruido/rnnoise.wasm', simdUrl: 'vendor/ruido/rnnoise_simd.wasm' }),
        ctxRuido.audioWorklet.addModule('vendor/ruido/rnnoiseWorklet.js'),
      ]);
      return { lib, wasm };
    })();
    rnnoisePronto.catch(() => { rnnoisePronto = null; });
  }
  return rnnoisePronto;
}

/* ---------- efeitos de voz (modificador) ---------- */
// Monta a cadeia do efeito depois da supressão de ruído e devolve o último nó
async function montarEfeito(ctx, entrada, efeito, extras) {
  const g = v => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const filtro = (tipo, freq, q = 0.7) => { const f = ctx.createBiquadFilter(); f.type = tipo; f.frequency.value = freq; f.Q.value = q; return f; };
  const tom = async valor => {
    if (!efeitosPronto) efeitosPronto = ctx.audioWorklet.addModule('efeitos-voz.js').catch(e => { efeitosPronto = null; throw e; });
    await efeitosPronto;
    return new AudioWorkletNode(ctx, 'orbyt-tom', { outputChannelCount: [1], parameterData: { tom: valor } });
  };

  if (efeito === 'esquilo') {
    const t = await tom(1.6);
    return entrada.connect(t).connect(filtro('highpass', 180)).connect(g(1.1));
  }
  if (efeito === 'monstro') {
    const t = await tom(0.66);
    const corpo = filtro('lowshelf', 220); corpo.gain.value = 6;
    return entrada.connect(t).connect(corpo).connect(filtro('lowpass', 3800)).connect(g(1.25));
  }
  if (efeito === 'radio') {
    const curva = new Float32Array(1024);
    for (let i = 0; i < curva.length; i++) { const x = i / 512 - 1; curva[i] = Math.tanh(4 * x) / Math.tanh(4); }
    const dist = ctx.createWaveShaper(); dist.curve = curva; dist.oversample = '2x';
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -30; comp.ratio.value = 8;
    return entrada.connect(filtro('highpass', 500, 1)).connect(filtro('lowpass', 2700, 1)).connect(g(2.2)).connect(dist).connect(comp).connect(g(0.9));
  }
  return entrada;
}

function desmontarMic(nos) {
  if (!nos) return;
  try { nos.fonte?.disconnect(); } catch {}
  try { nos.rnn?.disconnect(); nos.rnn?.destroy(); } catch {}
  for (const x of nos.extras || []) { try { x.stop?.(); x.disconnect(); } catch {} }
  try { nos.fim?.disconnect(); } catch {}
}

// Abre o microfone já com o tratamento e o efeito escolhidos. Devolve { stream, bruto, nos }.
async function abrirMicrofone(modo, efeito = efeitoVoz) {
  const fx = efeito !== 'normal' && 'audioWorklet' in AudioContext.prototype;
  const ia = modo === 'ia' && 'audioWorklet' in AudioContext.prototype;
  const pedir = disp => navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: modo !== 'off',
      autoGainControl: modo !== 'off',
      // com a IA, a supressão do navegador fica desligada (as duas juntas deixam a voz robótica)
      noiseSuppression: modo === 'navegador',
      channelCount: 1,
      ...(disp ? { deviceId: { exact: disp } } : {}),
    },
  });
  let bruto;
  try { bruto = await pedir(micDisp); }
  catch (e) {
    // o microfone escolhido sumiu (headset desconectado): usa o padrão do Windows
    if (!micDisp || !['OverconstrainedError', 'NotFoundError', 'NotReadableError'].includes(e.name)) throw e;
    toast('O microfone escolhido não foi encontrado. Usando o padrão do Windows.', 4000);
    bruto = await pedir('');
  }
  if (!ia && !fx) return { stream: bruto, bruto, nos: null };
  const ctx = garantirCtxMic();
  await ctx.resume();
  const nos = { extras: [] };
  nos.fonte = ctx.createMediaStreamSource(bruto);
  // filtro passa-alta: corta ronco grave (mesa batendo, vento, motor)
  const grave = ctx.createBiquadFilter();
  grave.type = 'highpass';
  grave.frequency.value = 80;
  let ponto = nos.fonte.connect(grave);
  if (ia) {
    try {
      const { lib, wasm } = await carregarRnnoise();
      nos.rnn = new lib.RnnoiseWorkletNode(ctx, { wasmBinary: wasm, maxChannels: 1 });
      ponto = ponto.connect(nos.rnn);
    } catch (e) {
      console.warn('RNNoise indisponível, usando o som do navegador', e);
      toast('Supressão de ruído por IA não funcionou neste aparelho. Usando a do navegador.', 4500);
      bruto.getTracks().forEach(t => t.stop());
      desmontarMic(nos);
      return abrirMicrofone('navegador', efeito);
    }
  }
  if (fx) {
    try { ponto = await montarEfeito(ctx, ponto, efeito, nos.extras); }
    catch (e) { console.warn('efeito de voz', e); toast('Esse efeito de voz não funcionou neste aparelho.', 3500); }
  }
  nos.fim = ponto;
  const saida = ctx.createMediaStreamDestination();
  ponto.connect(saida);
  return { stream: saida.stream, bruto, nos };
}

function fecharMicrofone() {
  micStream?.getTracks().forEach(t => t.stop());
  micProc?.getTracks().forEach(t => t.stop());
  micBruto?.getTracks().forEach(t => t.stop());
  desmontarMic(micTratamento);
  micStream = micProc = micBruto = micTratamento = null;
  pararTesteVoz();
}

async function ligarMic() {
  if (micStream) return true;
  let m;
  try {
    m = await abrirMicrofone(modoRuido);
  } catch {
    toast('Sem permissão pra usar o microfone.');
    return false;
  }
  if (!vozId || micStream) {
    m.stream.getTracks().forEach(t => t.stop()); m.bruto.getTracks().forEach(t => t.stop());
    desmontarMic(m.nos);
    return !!micStream;
  }
  micProc = m.stream; micBruto = m.bruto; micTratamento = m.nos;
  micStream = new MediaStream(m.stream.getAudioTracks());
  micStream.getAudioTracks().forEach(t => (t.enabled = transmitindoVoz()));
  peers.forEach(adicionarTracksLocais);
  monitorarFala(eu.id, micStream);
  return true;
}

async function mudarRuido(modo) {
  modoRuido = modo;
  guardado.salvar('ruido', modo);
  renderRuido();
  await reabrirMic();
  if (testeVoz) iniciarTesteVoz(); // o teste passa a usar o tratamento novo
  toast(modo === 'ia' ? 'Supressão de ruído por IA ligada.' : modo === 'navegador' ? 'Supressão padrão do navegador.' : 'Supressão de ruído desligada.', 2200);
}

const NOMES_EFEITO = { normal: 'Voz normal', esquilo: 'Esquilo', monstro: 'Monstro', radio: 'Rádio' };
async function mudarEfeito(efeito) {
  efeitoVoz = efeito;
  guardado.salvar('efeitoVoz', efeito);
  renderEfeitos();
  await reabrirMic();
  if (testeVoz) iniciarTesteVoz(); // o teste passa a usar o efeito novo
  toast(efeito === 'normal' ? 'Efeito de voz desligado.' : `Efeito de voz: ${NOMES_EFEITO[efeito]}. Todo mundo da call ouve assim.`, 2500);
}

// Reabre o microfone com o tratamento/efeito atual e troca na chamada sem derrubar ninguém (replaceTrack)
let reabrindo = 0;
async function reabrirMic() {
  if (!micStream) return;
  const minha = ++reabrindo;
  let m;
  try { m = await abrirMicrofone(modoRuido, efeitoVoz); } catch { return toast('Não deu pra reabrir o microfone.'); }
  if (!vozId || !micStream || minha !== reabrindo) {
    m.stream.getTracks().forEach(t => t.stop()); m.bruto.getTracks().forEach(t => t.stop());
    desmontarMic(m.nos);
    return;
  }
  const velho = micStream.getAudioTracks()[0];
  const novo = m.stream.getAudioTracks()[0];
  novo.enabled = transmitindoVoz();
  for (const p of peers.values()) {
    const sender = p.senders.get(velho);
    if (!sender) continue;
    try { await sender.replaceTrack(novo); } catch {}
    p.senders.delete(velho);
    p.senders.set(novo, sender);
  }
  const antigo = { p: micProc, b: micBruto, n: micTratamento };
  micStream.removeTrack(velho);
  micStream.addTrack(novo);        // o id do micStream não muda: os outros continuam achando seu áudio
  micProc = m.stream; micBruto = m.bruto; micTratamento = m.nos;
  velho.stop();
  antigo.p?.getTracks().forEach(t => t.stop());
  if (antigo.b && antigo.b !== antigo.p) antigo.b.getTracks().forEach(t => t.stop());
  desmontarMic(antigo.n);
  analisadores.delete(eu.id); // o indicador de fala passa a escutar a faixa nova
  monitorarFala(eu.id, new MediaStream([novo]));
}

/* ---------- testar o efeito: toca a própria voz no fone ---------- */
let testeVoz = null; // { mic (se abriu só pro teste), ganho }
async function iniciarTesteVoz() {
  pararTesteVoz(true);
  const ctx = garantirCtxMic();
  let mic = null, fim = micTratamento?.fim;
  if (!fim) {
    // fora da call (ou sem tratamento): abre o microfone só pro teste
    try { mic = await abrirMicrofone(modoRuido, efeitoVoz); } catch { return toast('Sem permissão pra usar o microfone.'); }
    fim = mic.nos?.fim || ctx.createMediaStreamSource(mic.stream);
  }
  await ctx.resume();
  const ganho = ctx.createGain();
  ganho.gain.value = 0.9;
  fim.connect(ganho).connect(ctx.destination);
  testeVoz = { mic, ganho, fim, timer: setTimeout(() => pararTesteVoz(), 30000) };
  $('pcTestarVoz').textContent = 'Parar teste';
  $('pcTestarVoz').classList.add('ativo');
}
function pararTesteVoz(silencioso) {
  if (!testeVoz) return;
  clearTimeout(testeVoz.timer);
  try { testeVoz.fim.disconnect(testeVoz.ganho); } catch {}
  try { testeVoz.ganho.disconnect(); } catch {}
  if (testeVoz.mic) {
    testeVoz.mic.stream.getTracks().forEach(t => t.stop());
    testeVoz.mic.bruto.getTracks().forEach(t => t.stop());
    desmontarMic(testeVoz.mic.nos);
  }
  testeVoz = null;
  if (!silencioso) { $('pcTestarVoz').textContent = 'Testar'; $('pcTestarVoz').classList.remove('ativo'); }
}
$('pcTestarVoz').onclick = () => {
  if (testeVoz) return pararTesteVoz();
  toast('Use fone de ouvido: você vai ouvir a própria voz com o efeito (30 s).', 3500);
  iniciarTesteVoz();
};

/* ---------- botão "Baixar o Orbyt para Windows" ----------
   Aponta pra página da última release; se der, troca pelo link direto do .exe (qualquer nome). */
(async () => {
  if (document.documentElement.classList.contains('desktop')) return;
  try {
    const r = await fetch('https://api.github.com/repos/JoseOtavioSantin/Orbyt/releases/latest');
    if (!r.ok) return;
    const exe = (await r.json()).assets?.find(x => /\.exe$/i.test(x.name));
    if (exe?.browser_download_url?.startsWith('https://github.com/')) {
      document.querySelectorAll('.baixar-app').forEach(el => (el.href = exe.browser_download_url));
    }
  } catch {}
})();

function renderEfeitos() {
  document.querySelectorAll('[data-efeito]').forEach(b => b.classList.toggle('sel', b.dataset.efeito === efeitoVoz));
}
document.querySelectorAll('[data-efeito]').forEach(b => (b.onclick = () => b.dataset.efeito !== efeitoVoz && mudarEfeito(b.dataset.efeito)));
renderEfeitos();

function renderRuido() {
  document.querySelectorAll('[data-ruido]').forEach(b => b.classList.toggle('sel', b.dataset.ruido === modoRuido));
}
document.querySelectorAll('[data-ruido]').forEach(b => (b.onclick = () => b.dataset.ruido !== modoRuido && mudarRuido(b.dataset.ruido)));
renderRuido();
if (modoRuido === 'ia') setTimeout(() => carregarRnnoise().catch(() => {}), 2000); // já deixa pronto

async function alternarMic() {
  if (surdo) { surdo = false; micMutado = false; }   // desmutar também tira o ensurdecer
  else micMutado = !micMutado;
  if (!micMutado && vozId && !(await ligarMic())) micMutado = true;
  guardado.salvar('micMutado', micMutado);
  aplicarEstadoAudio();
}

function alternarSurdo() {
  surdo = !surdo;
  aplicarEstadoAudio();
  toast(surdo ? 'Ensurdecido: você não ouve nem é ouvido.' : 'Som reativado.', 1800);
}

function aplicarEstadoAudio() {
  micStream?.getAudioTracks().forEach(t => (t.enabled = transmitindoVoz()));
  aplicarVolumeMusica();
  aplicarVolumes();
  atualizarBotoes();
  renderTudo();
  publicarPresenca();
}

function atualizarBotoes() {
  const micOn = !micMutado && !surdo;
  for (const b of [$('btnMic'), $('btnMicMini')]) {
    b.innerHTML = ic(micOn ? 'mic' : 'micOff', b.id === 'btnMic' ? 20 : 18);
    b.classList.toggle('desligado', !micOn);
    b.classList.toggle('ptt', micOn && modoPtt);
    b.classList.toggle('ptt-falando', micOn && modoPtt && pttApertado);
    b.dataset.tip = micOn ? (modoPtt ? `Apertar pra falar: segure ${teclaPtt.nome} · clique pra desligar o mic (M)` : 'Desligar microfone (M)') : 'Ligar microfone (M)';
  }
  for (const b of [$('btnSurdo'), $('btnSurdoMini')]) {
    b.innerHTML = ic(surdo ? 'headphonesOff' : 'headphones', b.id === 'btnSurdo' ? 20 : 18);
    b.classList.toggle('desligado', surdo);
    b.dataset.tip = surdo ? 'Reativar som' : 'Ensurdecer';
  }
  $('btnTela').classList.toggle('ativo', !!telaStream);
  $('btnTela').disabled = $('pvTela').disabled = abrindoTela;
  $('btnTela').querySelector('.ic').innerHTML = ic(telaStream ? 'shareOff' : 'share');
  $('btnTela').querySelector('.txt').textContent = telaStream ? 'Parar transmissão' : 'Compartilhar tela';
  $('pvTela').innerHTML = ic(telaStream ? 'shareOff' : 'share', 18);
  $('pvTela').classList.toggle('ligado', !!telaStream);
  $('pvTela').dataset.tip = telaStream ? 'Parar transmissão' : 'Compartilhar tela';
  atualizarVolumeGeralUI();
  atualizarStatus();
}

/* ---------- volume geral (barra no rodapé da chamada) ---------- */
function atualizarVolumeGeralUI() {
  const r = $('volGeral');
  r.value = Math.round(volumeGeral * 100);
  pintarRange(r);
  $('volGeralValor').textContent = r.value + '%';
}
$('volGeral').oninput = () => {
  volumeGeral = $('volGeral').value / 100;
  guardado.salvar('volumeGeral', volumeGeral);
  atualizarVolumeGeralUI();
  aplicarVolumes();
};

// Aplica volume geral × volume de cada pessoa em todos os áudios e telas
function aplicarVolumes() {
  document.querySelectorAll('#audios audio').forEach(el => {
    const id = el.dataset.id;
    const alvo = surdo || mutados.has(id) ? 0 : (volumes[id] ?? 1) * volumeGeral;
    const n = ganhos.get(id);
    if (n) { el.muted = true; n.g.gain.value = alvo; }        // som sai pelo ganho (até 200%)
    else { el.muted = alvo === 0; el.volume = Math.min(1, alvo); }
  });
  document.querySelectorAll('#telas .tile:not(.minha):not(.yt)').forEach(t => {
    const v = t.querySelector('video'), id = t.dataset.id;
    v.volume = Math.min(1, (volumesTela[id] ?? 1) * volumeGeral);
    v.muted = surdo || telasMudas.has(id);
    atualizarBotaoSom(t);
  });
}

/* ---------- volume da voz de uma pessoa (popover) ---------- */
function abrirVolume(ancora, id) {
  const m = membrosVoz.get(id) || membros.get(id) || perfis.get(id);
  if (!m) return;
  const av = criarAvatar(id, m.apelido, m.cor, 32);
  delete av.dataset.av;
  av.id = 'popVolAvatar';
  $('popVolAvatar').replaceWith(av);
  $('popVolNome').textContent = m.apelido;
  const r = $('popVolRange'), mudo = $('popVolMudo');
  const mostrar = () => { pintarRange(r); $('popVolValor').textContent = r.value + '%'; };
  r.value = Math.round((volumes[id] ?? 1) * 100);
  mudo.checked = mutados.has(id);
  mostrar();
  r.oninput = () => {
    volumes[id] = r.value / 100;
    guardado.salvar('volumes', volumes);
    mostrar();
    aplicarVolumes();
  };
  mudo.onchange = () => {
    if (mudo.checked) mutados.add(id); else mutados.delete(id);
    guardado.salvar('mutados', [...mutados]);
    aplicarVolumes();
    renderCanais();
    renderParticipantes();
  };
  $('popVolReset').onclick = () => { r.value = 100; r.oninput(); };
  $('popVolDm').onclick = () => abrirDm(id);
  posicionar($('popVol'), ancora);
}

/* ---------- indicador de quem está falando ---------- */
function monitorarFala(userId, stream) {
  garantirAudioCtx();
  if (analisadores.get(userId)?.streamId === stream.id) return;
  const src = audioCtx.createMediaStreamSource(stream);
  const an = audioCtx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  analisadores.set(userId, { an, data: new Uint8Array(an.fftSize), streamId: stream.id });
}

setInterval(() => {
  analisadores.forEach((a, id) => {
    a.an.getByteTimeDomainData(a.data);
    let pico = 0;
    for (const v of a.data) pico = Math.max(pico, Math.abs(v - 128));
    const ativo = id === eu?.id ? meuMicLigado() : membrosVoz.get(id)?.micOn;
    const falando = ativo && pico > 10;
    document.querySelectorAll(`[data-av="${id}"]`).forEach(el => el.classList.toggle('falando', !!falando));
  });
}, 150);

/* ---------- áudio do microfone das pessoas do canal ---------- */
// A voz passa por um GainNode, o que deixa aumentar até 200%.
// O <audio> continua ligado (mudo) porque o Chrome só entrega o áudio WebRTC ao WebAudio assim.
function conectarGanho(id, s) {
  desligarGanho(id);
  try {
    garantirAudioCtx();
    const src = audioCtx.createMediaStreamSource(s), g = audioCtx.createGain();
    src.connect(g).connect(audioCtx.destination);
    ganhos.set(id, { src, g });
  } catch {}
}
function desligarGanho(id) {
  const n = ganhos.get(id);
  if (!n) return;
  try { n.src.disconnect(); n.g.disconnect(); } catch {}
  ganhos.delete(id);
}

function renderAudios() {
  const caixa = $('audios');
  const ativos = new Set();
  if (vozId) membrosVoz.forEach((m, id) => {
    if (m.voz !== vozId || !m.mic) return;
    const s = streamsRemotos.get(id)?.get(m.mic);
    if (!s || !s.getAudioTracks().length) return;
    ativos.add('aud-' + id);
    let el = document.getElementById('aud-' + id);
    if (!el) {
      el = document.createElement('audio');
      el.id = 'aud-' + id;
      el.dataset.id = id;
      el.autoplay = true;
      if (saidaDisp) el.setSinkId?.(saidaDisp).catch(() => {});
      caixa.appendChild(el);
    }
    if (el.srcObject !== s) { el.srcObject = s; el.muted = true; el.play().catch(() => {}); conectarGanho(id, s); }
    monitorarFala(id, s);
  });
  [...caixa.children].forEach(el => { if (!ativos.has(el.id)) { desligarGanho(el.dataset.id); el.remove(); } });
  aplicarVolumes();
}

/* =====================================================================
   PALCO (telas compartilhadas + participantes)
   ===================================================================== */
function participantesVoz() {
  if (!vozId || !eu) return [];
  const lista = [[eu.id, { apelido: eu.apelido, cor: eu.cor, tela: telaStream?.id, micOn: meuMicLigado(), surdo, jogo: meuJogo() }, true]];
  membrosVoz.forEach((m, id) => m.voz === vozId && lista.push([id, m, false]));
  return lista;
}

function renderPalco() {
  const telas = $('telas');
  const desejados = new Map();
  if (vozId && telaStream && eu) desejados.set(eu.id, { stream: telaStream, nome: 'Sua tela', apelido: eu.apelido, cor: eu.cor, minha: true });
  if (vozId) membrosVoz.forEach((m, id) => {
    if (m.voz !== vozId || !m.tela) return;
    const s = streamsRemotos.get(id)?.get(m.tela);
    if (s && s.getVideoTracks().length) desejados.set(id, { stream: s, nome: m.apelido, apelido: m.apelido, cor: m.cor });
  });

  const item = musica.fila[0];
  if (vozId && musica.telao && item) desejados.set('yt', { yt: true, nome: item.titulo });

  telas.querySelectorAll('.tile').forEach(el => {
    if (desejados.has(el.dataset.id)) return;
    if (el.dataset.id === 'yt' && ytLugar === 'telao') { try { ytPlayer?.destroy(); } catch {} ytPlayer = null; ytCarregado = null; ytLugar = null; }
    el.remove();
  });

  desejados.forEach((d, id) => {
    let el = telas.querySelector(`.tile[data-id="${id}"]`);
    if (d.yt) {
      if (!el) { el = criarTileYT(); telas.prepend(el); }
      el.querySelector('.rotulo span').textContent = d.nome;
      el.querySelector('.rotulo').title = d.nome;
      return;
    }
    if (!el) { el = criarTile(id, d); telas.appendChild(el); }
    const v = el.querySelector('video');
    if (v.srcObject !== d.stream) {
      v.srcObject = d.stream;
      v.play().catch(() => {
        if (d.minha) return;
        telasMudas.add(id); // navegador bloqueou o som: começa mudo, um clique no 🔊 libera
        v.muted = true;
        v.play().catch(() => {});
        atualizarBotaoSom(el);
      });
    }
  });

  if (focoId && !desejados.has(focoId)) focoId = null;
  $('palco').classList.toggle('tem-telas', desejados.size > 0);
  telas.classList.toggle('foco', !!focoId);
  telas.querySelectorAll('.tile').forEach(el => {
    el.classList.toggle('focado', el.dataset.id === focoId);
    const f = el.querySelector('[data-a="foco"]');
    if (f) { f.innerHTML = ic(el.dataset.id === focoId ? 'shrink' : 'expand', 16); f.title = el.dataset.id === focoId ? 'Voltar à grade' : 'Destacar'; }
  });
  renderParticipantes();
  aplicarVolumes();

  // Alguém começou a transmitir → mostra as telas; acabou → volta pro último canal de texto
  const antes = numTelas;
  numTelas = desejados.size;
  if (vozId && comunidade && comunidade.id === vozCom?.id) {
    if (!antes && numTelas && canalDe(vistoId)?.tipo === 'texto') selecionarCanal(vozId);
    else if (antes && !numTelas && vistoId === vozId) irParaUltimoTexto();
  }
  if (antes !== numTelas) avisarSeAssistindo();
}

function iconesEstado(m, id) {
  const box = elem('span', 'estado-icones');
  if (id && mutados.has(id)) box.insertAdjacentHTML('beforeend', `<span class="mudo-local" title="Silenciado por você">${ic('volumeX', 14)}</span>`);
  if (m.tela) { const t = elem('span', 'tag-ao-vivo', 'AO VIVO'); t.title = 'Compartilhando a tela'; box.appendChild(t); }
  else if (m.assistindo) box.insertAdjacentHTML('beforeend', `<span class="assistindo" title="Assistindo a live">${ic('eye', 14)}</span>`);
  const jogo = jogoValido(m.jogo);
  if (jogo) {
    const s = elem('span', 'jogando');
    s.innerHTML = ic('gamepad', 14);
    s.title = textoJogando(jogo);
    s.dataset.jogoDesde = jogo.desde;
    box.appendChild(s);
  }
  if (m.surdo) box.insertAdjacentHTML('beforeend', `<span class="off" title="Ensurdecido">${ic('headphonesOff', 14)}</span>`);
  else if (!m.micOn) box.insertAdjacentHTML('beforeend', `<span class="off" title="Microfone desligado">${ic('micOff', 14)}</span>`);
  return box;
}

function renderParticipantes() {
  const caixa = $('participantes');
  caixa.innerHTML = '';
  const lista = participantesVoz();
  for (const [id, m, souEu] of lista) {
    const card = elem('div', 'card-part' + (souEu ? '' : ' clicavel'));
    card.dataset.av = id;
    card.append(criarAvatar(id, m.apelido, m.cor), elem('span', 'nome', souEu ? `${m.apelido} (você)` : m.apelido), iconesEstado(m, souEu ? null : id));
    const jogo = jogoValido(m.jogo);
    if (jogo) {
      const j = elem('span', 'card-jogo');
      j.innerHTML = ic('gamepad', 13);
      j.append(elem('span', '', jogo.nome));
      j.title = textoJogando(jogo);
      card.appendChild(j);
    }
    if (!souEu) {
      card.dataset.abre = 'popVol';
      card.title = 'Ajustar volume';
      card.onclick = () => abrirVolume(card, id);
      card.oncontextmenu = e => { e.preventDefault(); abrirVolume(card, id); };
    }
    caixa.appendChild(card);
  }
  if (vozId && lista.length === 1 && !telaStream) {
    const dica = elem('p', 'voz-dica');
    dica.innerHTML = 'Só você por aqui. Use <b>Convidar amigos</b> ou <b>Compartilhar tela</b> pra começar.';
    caixa.appendChild(dica);
  }
}

function criarTile(id, d) {
  const el = elem('div', 'tile' + (d.minha ? ' minha' : ''));
  el.dataset.id = id;

  const v = document.createElement('video');
  v.autoplay = true; v.playsInline = true;
  v.muted = !!d.minha; // não toca o próprio áudio (evita eco)
  if (saidaDisp && !d.minha) v.setSinkId?.(saidaDisp).catch(() => {});

  const rot = elem('div', 'rotulo');
  const av = criarAvatar(id, d.apelido, d.cor, 24);
  delete av.dataset.av;
  rot.append(av, document.createTextNode(d.nome));

  const acoes = elem('div', 'acoes');
  if (!d.minha) {
    const vol = elem('div', 'vol');
    const som = document.createElement('button');
    som.dataset.a = 'som';
    som.onclick = () => {
      if (telasMudas.has(id)) telasMudas.delete(id); else telasMudas.add(id);
      aplicarVolumes();
    };
    const r = document.createElement('input');
    r.type = 'range'; r.min = 0; r.max = 100; r.step = 1;
    r.value = Math.round((volumesTela[id] ?? 1) * 100);
    r.title = 'Volume desta tela';
    pintarRange(r);
    r.oninput = () => {
      volumesTela[id] = r.value / 100;
      guardado.salvar('volumesTela', volumesTela);
      telasMudas.delete(id);
      pintarRange(r);
      aplicarVolumes();
    };
    vol.append(som, r);
    acoes.appendChild(vol);
  }
  const foco = document.createElement('button');
  foco.dataset.a = 'foco';
  foco.onclick = () => { focoId = focoId === id ? null : id; renderPalco(); };
  const full = document.createElement('button');
  full.title = 'Tela cheia'; full.innerHTML = ic('fullscreen', 16);
  full.onclick = () => el.requestFullscreen?.();
  acoes.append(foco, full);

  v.ondblclick = () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.());
  el.append(v, rot, acoes);
  return el;
}

// O telão: o player do YouTube grande no palco, com os controles sincronizados do Orbyt
function criarTileYT() {
  const el = elem('div', 'tile yt');
  el.dataset.id = 'yt';
  const alvo = elem('div', 'yt-alvo');
  alvo.innerHTML = '<div id="ytTelaoPlayer"></div>';
  const tampa = elem('div', 'pm-tampa'); // clicar no vídeo não mexe no YouTube (desincronizaria)
  tampa.ondblclick = () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.());
  const rot = elem('div', 'rotulo');
  rot.innerHTML = ic('play', 14);
  rot.appendChild(elem('span'));
  const acoes = elem('div', 'acoes');
  const botao = (a, icone, titulo, acao) => {
    const b = document.createElement('button');
    b.dataset.a = a; b.title = titulo; b.innerHTML = ic(icone, 16); b.onclick = acao;
    acoes.appendChild(b);
    return b;
  };
  botao('foco', 'expand', 'Destacar', () => { focoId = focoId === 'yt' ? null : 'yt'; renderPalco(); });
  botao('full', 'fullscreen', 'Tela cheia', () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.()));
  botao('fechar', 'x', 'Tirar do telão', () => publicarMusica({ telao: false }));

  // barra de baixo: voltar · tocar/pausar · avançar · tempo · barra · duração · pular
  const barra = elem('div', 'yt-barra');
  const bt = (classe, a, icone, titulo, acao) => {
    const b = elem('button', classe);
    b.dataset.a = a; b.title = titulo; b.innerHTML = ic(icone, a === 'play' ? 18 : 16); b.onclick = acao;
    return b;
  };
  const range = document.createElement('input');
  range.type = 'range'; range.min = 0; range.max = 1000; range.value = 0;
  range.dataset.a = 'barra';
  range.oninput = () => { arrastandoBarra = true; pintarRange(range); };
  range.onchange = () => {
    arrastandoBarra = false;
    const dur = ytPlayer?.getDuration?.() || 0;
    if (dur) publicarMusica({ pos: (range.value / 1000) * dur });
  };
  const tempo = elem('span', '', '0:00'); tempo.dataset.a = 'tempo';
  const dur = elem('span', '', '0:00'); dur.dataset.a = 'dur';
  barra.append(
    bt('', 'voltar', 'rotateCcw', 'Voltar 10 s (pra todo mundo)', () => saltarMusica(-10)),
    bt('play', 'play', 'play', 'Tocar / pausar pra todo mundo', () => $('pmPlay').click()),
    bt('', 'avancar', 'rotateCw', 'Avançar 10 s (pra todo mundo)', () => saltarMusica(10)),
    tempo, range, dur,
    bt('', 'pular', 'skipForward', 'Pular pro próximo', () => $('pmPular').click()),
  );
  el.append(alvo, tampa, rot, acoes, barra);
  return el;
}

function atualizarBotaoSom(el) {
  const b = el.querySelector('[data-a="som"]');
  if (!b) return;
  const mudo = el.querySelector('video').muted;
  b.innerHTML = ic(mudo ? 'volumeX' : iconeVolume(volumesTela[el.dataset.id] ?? 1), 16);
  b.title = surdo ? 'Você está ensurdecido' : mudo ? 'Ativar som da tela' : 'Silenciar tela';
}

/* =====================================================================
   INDICADOR DE QUALIDADE (resolução · fps · Mbps reais)
   ===================================================================== */
function escreverStats(tile, texto) {
  let s = tile.querySelector('.stats');
  if (!s) { s = elem('div', 'stats'); tile.appendChild(s); }
  s.textContent = texto;
}
const motivo = { cpu: '⚠ PC no limite', bandwidth: '⚠ internet no limite', other: '⚠ limitado' };

setInterval(async () => {
  if (!vozId) return;
  const telas = $('telas');

  // Telas que eu estou assistindo
  for (const [id, p] of peers) {
    const tile = telas.querySelector(`.tile[data-id="${id}"]`);
    const m = membrosVoz.get(id);
    const vt = m?.tela && streamsRemotos.get(id)?.get(m.tela)?.getVideoTracks()[0];
    const rec = vt && p.pc.getReceivers().find(r => r.track === vt);
    if (!tile || !rec) continue;
    try {
      (await rec.getStats()).forEach(r => {
        if (r.type !== 'inbound-rtp' || r.kind !== 'video') return;
        const ant = p.antIn;
        const kbps = ant && r.timestamp > ant.ts ? (r.bytesReceived - ant.bytes) * 8 / (r.timestamp - ant.ts) : 0;
        p.antIn = { bytes: r.bytesReceived, ts: r.timestamp };
        escreverStats(tile, `${r.frameWidth || '?'}×${r.frameHeight || '?'} · ${Math.round(r.framesPerSecond || 0)} fps · ${(kbps / 1000).toFixed(1)} Mbps`);
      });
    } catch {}
  }

  // Minha tela: como está saindo pra cada pessoa
  const meuTile = telaStream && eu && telas.querySelector(`.tile[data-id="${eu.id}"]`);
  if (meuTile) {
    const vt = telaStream.getVideoTracks()[0];
    const partes = [];
    for (const [id, p] of peers) {
      const snd = p.senders.get(vt);
      if (!snd) continue;
      try {
        (await snd.getStats()).forEach(r => {
          if (r.type !== 'outbound-rtp' || r.kind !== 'video') return;
          const ant = p.antOut;
          const kbps = ant && r.timestamp > ant.ts ? (r.bytesSent - ant.bytes) * 8 / (r.timestamp - ant.ts) : 0;
          p.antOut = { bytes: r.bytesSent, ts: r.timestamp };
          const lim = motivo[r.qualityLimitationReason] ? ' ' + motivo[r.qualityLimitationReason] : '';
          partes.push(`${membrosVoz.get(id)?.apelido || '?'}: ${r.frameWidth || '?'}×${r.frameHeight || '?'} · ${Math.round(r.framesPerSecond || 0)} fps · ${(kbps / 1000).toFixed(1)} Mbps${lim}`);
        });
      } catch {}
    }
    escreverStats(meuTile, partes.length ? partes.join('   |   ') : 'Ninguém assistindo ainda');
  }
}, 1000);

/* =====================================================================
   INÍCIO › ATUALIZAÇÕES
   Canal fixo no Início que mostra as releases do app no GitHub (o texto que
   vai na descrição de cada release). Versão que você ainda não viu deixa o
   canal em negrito e o botão Início com a marquinha de não lido.
   ===================================================================== */
const REPO_RELEASES = 'https://api.github.com/repos/JoseOtavioSantin/Orbyt/releases?per_page=20';

const novidadeNova = () => !!novidades?.lista?.length && novidades.lista[0].tag !== guardado.ler('novidadeVista', null);

async function carregarNovidades(forcar = false) {
  // a API do GitHub aceita 60 pedidos por hora por IP: guarda por 15 min
  if (!forcar && novidades && Date.now() - novidades.em < 15 * 60e3) { marcarNovidades(); return novidades; }
  buscandoNovidades ||= (async () => {
    try {
      const r = await fetch(REPO_RELEASES, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const lista = (await r.json())
        .filter(x => !x.draft && !x.prerelease)
        .map(x => ({ tag: x.tag_name, nome: x.name || x.tag_name, data: x.published_at, texto: x.body || '', url: x.html_url }));
      novidades = { em: Date.now(), lista };
      guardado.salvar('novidadesCache', novidades);
    } catch (e) { console.warn('atualizações', e); }
    finally { buscandoNovidades = null; }
  })();
  await buscandoNovidades;
  marcarNovidades();
  return novidades;
}

function marcarNovidades() {
  marcarInicio();
  renderListaInicio();
}

function renderListaInicio() {
  const lista = $('listaInicio');
  if (!lista) return;
  lista.innerHTML = '';
  const ativo = !comunidade && abaInicio === 'atualizacoes';
  const item = elem('div', 'canal' + (ativo ? ' ativo' : '') + (novidadeNova() && !ativo ? ' nao-lida' : ''));
  const b = elem('button', 'canal-btn');
  b.innerHTML = ic('bell', 18);
  b.append(elem('span', 'nome', 'atualizações'));
  if (novidadeNova() && !ativo) b.appendChild(elem('span', 'canal-mencao', 'NOVO'));
  b.onclick = () => { abrirAtualizacoes(); fecharMenuMobile(); };
  item.appendChild(b);
  lista.appendChild(item);

  // mensagens diretas
  const cab = elem('div', 'dm-cab');
  cab.append(elem('span', '', 'Mensagens diretas'));
  const novo = elem('button', 'mini-btn');
  novo.innerHTML = ic('plus', 16);
  novo.dataset.tip = 'Nova mensagem direta';
  novo.onclick = abrirNovaDm;
  cab.appendChild(novo);
  lista.appendChild(cab);
  if (!dms.length) {
    lista.appendChild(elem('p', 'dm-vazio', 'Clique no nome de alguém no chat ou no + pra mandar uma mensagem direta.'));
    return;
  }
  const ultima = guardado.ler('dmUltima', {});
  const ordem = [...dms].sort((a, b) => (ultima[b.sala.id] || Date.parse(b.sala.criado_em) || 0) - (ultima[a.sala.id] || Date.parse(a.sala.criado_em) || 0));
  for (const d of ordem) {
    const p = perfis.get(d.outro) || { apelido: '…', cor: '#555' };
    const qtd = naoLidasDaCom(d.sala.id);
    const ativo = comunidade?.id === d.sala.id;
    const it = elem('div', 'canal dm-item' + (ativo ? ' ativo' : '') + (qtd && !ativo ? ' nao-lida' : ''));
    const bt = elem('button', 'canal-btn');
    bt.append(criarAvatar(d.outro, p.apelido, p.cor, 24), elem('span', 'nome', p.apelido));
    if (qtd && !ativo) bt.appendChild(elem('span', 'canal-mencao', qtd > 99 ? '99+' : String(qtd)));
    bt.onclick = () => { abrirComunidade(d.sala); fecharMenuMobile(); };
    it.appendChild(bt);
    lista.appendChild(it);
  }
}

/* =====================================================================
   MENSAGENS DIRETAS
   Uma DM é uma sala escondida (dm = true) só com as duas pessoas e um canal de
   texto: usa todo o chat (imagens, reações, respostas, digitando…) e as mesmas
   regras de acesso do banco. Abrir/criar é pela função abrir_dm (v10).
   ===================================================================== */
async function carregarDms(salas, meuId) {
  if (!salas.length) { dms = []; return; }
  const { data } = await sb.from('salas_membros').select('sala_id, user_id').in('sala_id', salas.map(s => s.id));
  if (eu?.id !== meuId) return;
  dms = salas.map(sala => ({ sala, outro: data?.find(m => m.sala_id === sala.id && m.user_id !== meuId)?.user_id }))
    .filter(d => d.outro);
  await garantirPerfis(dms.map(d => d.outro));
}

async function abrirDm(userId) {
  if (!eu || !userId || userId === eu.id) return;
  fecharFlutuantes();
  const jaTem = dms.find(d => d.outro === userId);
  if (jaTem) return abrirComunidade(jaTem.sala);
  const { data, error } = await sb.rpc('abrir_dm', { p_outro: userId });
  if (error) {
    return toast(/abrir_dm|function/i.test(error.message) && !/comunidade/.test(error.message)
      ? 'Falta atualizar o banco: rode o arquivo atualizacao-v10.sql no Supabase.'
      : error.message, 6000);
  }
  await carregarComunidades();
  const d = dmDe(data?.sala?.id);
  if (d) abrirComunidade(d.sala, data.canal);
}

// janela "Nova mensagem direta": gente das suas comunidades
async function abrirNovaDm() {
  const dlg = $('dlgDm'), busca = $('dmBusca'), lista = $('dmLista');
  busca.value = '';
  lista.innerHTML = '<p class="dm-vazio">Carregando…</p>';
  dlg.showModal();
  busca.focus();
  let pessoas = [];
  if (comunidades.length) {
    const { data } = await sb.from('salas_membros').select('user_id').in('sala_id', comunidades.map(c => c.id));
    const ids = [...new Set((data || []).map(m => m.user_id))].filter(id => id !== eu.id);
    await garantirPerfis(ids);
    pessoas = ids.map(id => [id, perfis.get(id)]).filter(([, p]) => p).sort((a, b) => a[1].apelido.localeCompare(b[1].apelido, 'pt-BR'));
  }
  const render = () => {
    const q = busca.value.trim().toLowerCase();
    lista.innerHTML = '';
    const achados = pessoas.filter(([, p]) => !q || p.apelido.toLowerCase().includes(q));
    if (!achados.length) {
      lista.appendChild(elem('p', 'dm-vazio', pessoas.length ? 'Ninguém com esse nome.' : 'Entre numa comunidade pra conversar com a galera dela.'));
      return;
    }
    for (const [id, p] of achados) {
      const b = elem('button', 'dm-pessoa');
      b.type = 'button';
      b.append(criarAvatar(id, p.apelido, p.cor, 32), elem('span', '', p.apelido));
      b.onclick = () => { dlg.close(); abrirDm(id); };
      lista.appendChild(b);
    }
  };
  busca.oninput = render;
  busca.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); lista.querySelector('.dm-pessoa')?.click(); } };
  render();
}
$('dmFechar').onclick = () => $('dlgDm').close();

async function abrirAtualizacoes() {
  if (comunidade) await telaInicio();
  mostrarView('atualizacoes');
  atualizarTopo();
  const caixa = $('novLista');
  renderPainelVersao();
  if (!novidades) caixa.innerHTML = '<p class="nov-vazio">Carregando as novidades…</p>';
  else renderNovidades();
  await carregarNovidades();
  if (abaInicio !== 'atualizacoes') return;
  renderNovidades();
  if (novidades?.lista?.length) guardado.salvar('novidadeVista', novidades.lista[0].tag);
  marcarNovidades();
}

function renderNovidades() {
  renderPainelVersao();
  const caixa = $('novLista');
  caixa.innerHTML = '';
  if (!novidades?.lista?.length) {
    caixa.innerHTML = '<p class="nov-vazio">Não deu pra buscar as novidades agora. Tente de novo daqui a pouco.</p>';
    return;
  }
  const vista = guardado.ler('novidadeVista', null);
  let antigas = false; // a partir da última versão que você viu, nada é "novo"
  novidades.lista.forEach((r, i) => {
    if (r.tag === vista) antigas = true;
    const card = elem('article', 'nov-card' + (i === 0 ? ' recente' : ''));
    const topo = elem('header', 'nov-topo');
    topo.append(elem('span', 'nov-tag', r.tag));
    if (i === 0) topo.append(elem('span', 'nov-selo', 'Mais recente'));
    else if (!antigas && vista) topo.append(elem('span', 'nov-selo novo', 'Novo'));
    topo.append(elem('span', 'nov-data', new Date(r.data).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })));
    const corpo = elem('div', 'nov-corpo md');
    corpo.innerHTML = markdownSimples(r.texto) || '<p>Sem descrição.</p>';
    const pe = elem('footer', 'nov-pe');
    const a = elem('a', '', 'Ver no GitHub');
    a.href = r.url; a.target = '_blank'; a.rel = 'noopener';
    pe.appendChild(a);
    card.append(topo, corpo, pe);
    caixa.appendChild(card);
  });
}

// Markdown do GitHub, só o básico: títulos, listas, tabelas, linha, negrito, itálico,
// código e links. Escapa o HTML antes, então nada do texto vira código na página.
function markdownSimples(md) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inline = s => {
    const codigos = [];
    s = esc(s).replace(/`([^`]+)`/g, (_, c) => { codigos.push(c); return '\u0000' + (codigos.length - 1) + '\u0000'; });
    s = s
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<i>$2</i>')
      .replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, '$1<i>$2</i>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codigos[i]}</code>`);
  };
  const linhas = String(md).replace(/\r/g, '').split('\n');
  const out = [];
  let par = [], lista = null;
  const fecharPar = () => { if (par.length) out.push('<p>' + par.map(inline).join('<br>') + '</p>'); par = []; };
  const fecharLista = () => { if (lista) out.push(`<${lista.tipo}>${lista.itens.map(t => '<li>' + inline(t) + '</li>').join('')}</${lista.tipo}>`); lista = null; };
  const fechar = () => { fecharPar(); fecharLista(); };
  const celulas = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    let m;
    if (!l.trim()) { fechar(); continue; }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { fechar(); const n = [3, 3, 4, 5, 5, 5][m[1].length - 1]; out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { fechar(); out.push('<hr>'); continue; }
    if (/^\s*\|/.test(l) && /^\s*\|?\s*:?-{2,}/.test(linhas[i + 1] || '')) {
      fechar();
      const cab = celulas(l);
      i++;
      const corpo = [];
      while (i + 1 < linhas.length && /^\s*\|/.test(linhas[i + 1])) corpo.push(celulas(linhas[++i]));
      out.push('<div class="md-tabela"><table><thead><tr>' + cab.map(c => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + corpo.map(r => '<tr>' + r.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    if ((m = /^\s*(?:[-*+]|(\d+)\.)\s+(.*)$/.exec(l))) {
      fecharPar();
      const tipo = m[1] ? 'ol' : 'ul';
      if (lista && lista.tipo !== tipo) fecharLista();
      lista ||= { tipo, itens: [] };
      lista.itens.push(m[2]);
      continue;
    }
    if ((m = /^>\s?(.*)$/.exec(l))) { fechar(); out.push('<blockquote>' + inline(m[1]) + '</blockquote>'); continue; }
    if (lista) { lista.itens[lista.itens.length - 1] += ' ' + l.trim(); continue; } // continuação do item
    par.push(l);
  }
  fechar();
  return out.join('');
}

/* =====================================================================
   LISTA DE CANAIS E MEMBROS
   ===================================================================== */
function renderCanais() {
  const lt = $('listaTexto'), lv = $('listaVoz');
  lt.innerHTML = '';
  lv.innerHTML = '';
  const dono = posso('canais'); // dono ou cargo com "Gerenciar canais"
  $('btnAddTexto').hidden = $('btnAddVoz').hidden = !dono;

  for (const c of canais) {
    const voz = c.tipo === 'voz';
    const naoLida = naoLidas.has(c.id) && c.id !== chatCanalId;
    const item = elem('div', 'canal' + (c.id === vistoId ? ' ativo' : '') + (c.id === vozId ? ' conectado' : '') + (naoLida ? ' nao-lida' : ''));
    const b = elem('button', 'canal-btn');
    b.innerHTML = ic(voz ? 'volume2' : 'hash', 18);
    b.append(elem('span', 'nome', c.nome));
    const mencoes = naoLida ? naoLidas.get(c.id).mencoes : 0;
    if (mencoes) { const q = elem('span', 'canal-mencao', String(mencoes)); q.title = mencoes === 1 ? '1 menção a você' : mencoes + ' menções a você'; b.appendChild(q); }
    b.onclick = () => selecionarCanal(c.id);
    if (voz) b.title = c.id === vozId ? 'Você está neste canal' : 'Entrar no canal de voz';
    item.appendChild(b);

    if (dono) {
      const acoes = elem('div', 'canal-acoes');
      const ren = elem('button');
      ren.innerHTML = ic('pencil', 14); ren.dataset.tip = 'Renomear canal';
      ren.onclick = () => renomearCanal(c);
      const del = elem('button', 'perigo');
      del.innerHTML = ic('trash', 14); del.dataset.tip = 'Apagar canal';
      del.onclick = () => apagarCanal(c);
      acoes.append(ren, del);
      item.appendChild(acoes);
    }
    (voz ? lv : lt).appendChild(item);

    if (voz) {
      const pessoas = [];
      if (vozId === c.id && eu) pessoas.push([eu.id, { apelido: eu.apelido, cor: eu.cor, tela: telaStream?.id, micOn: meuMicLigado(), surdo, assistindo: assistindoAgora(), jogo: meuJogo() }, true]);
      membros.forEach((m, id) => m.voz === c.id && pessoas.push([id, m, false]));
      // tempo da call nesse canal (pra quem olha de fora também)
      const ini = vozId === c.id ? callDesde : inicioDaCall(membros, c.id);
      if (pessoas.length && ini) {
        const t = elem('span', 'canal-tempo', duracao(Date.now() - ini));
        t.dataset.callDesde = ini;
        t.title = 'Tempo de call';
        b.appendChild(t);
      }
      if (pessoas.length) {
        const ul = elem('div', 'voz-usuarios');
        for (const [id, m, souEu] of pessoas) {
          const u = elem(souEu ? 'div' : 'button', 'voz-usuario' + (souEu ? '' : ' clicavel'));
          u.append(criarAvatar(id, m.apelido, m.cor, 22), elem('span', 'nome', m.apelido), iconesEstado(m, souEu ? null : id));
          if (!souEu && vozId === c.id) {
            const pg = elem('span', 'ping-pessoa');
            pg.dataset.pingUser = id;
            const ms = pingPorPessoa.get(id);
            if (ms != null) { pg.textContent = ms + ' ms'; pg.classList.add(classePing(ms)); }
            u.appendChild(pg);
          }
          if (!souEu) {
            u.dataset.abre = 'popVol';
            u.title = 'Ajustar volume de ' + m.apelido;
            u.onclick = () => abrirVolume(u, id);
            u.oncontextmenu = e => { e.preventDefault(); abrirVolume(u, id); };
          }
          ul.appendChild(u);
        }
        lv.appendChild(ul);
      }
    }
  }
  if (!lt.children.length) lt.appendChild(elem('div', 'lista-vazia', 'Nenhum canal de texto'));
  if (!lv.children.length) lv.appendChild(elem('div', 'lista-vazia', 'Nenhum canal de voz'));
}

/* =====================================================================
   MENSAGENS NÃO LIDAS E NOTIFICAÇÕES
   Fica guardado (neste PC) até quando cada canal foi lido. Uma assinatura do
   realtime recebe as mensagens novas de todas as minhas comunidades (o RLS só
   entrega as das comunidades em que sou membro).
   ===================================================================== */

const naoLidasDaCom = salaId => { let n = 0; naoLidas.forEach(v => v.sala === salaId && (n += v.n)); return n; };
const totalNaoLidas = () => { let n = 0; naoLidas.forEach(v => (n += v.n)); return n; };
const ehRegistroCall = msg => typeof msg.texto === 'string' && msg.texto.startsWith(MARCA_CALL);
const janelaAtiva = () => document.visibilityState === 'visible' && document.hasFocus();
const lendoCanal = canalId => chatCanalId === canalId && janelaAtiva();

async function iniciarAvisos() {
  pararAvisos();
  if (!lidasDesde) { lidasDesde = Date.now(); guardado.salvar('lidasDesde', lidasDesde); }
  const meuId = eu.id;
  // o que chegou enquanto eu estava fora (até 14 dias)
  const desde = new Date(Math.max(lidasDesde, Date.now() - 14 * 864e5)).toISOString();
  const { data } = await sb.from('mensagens').select('sala_id, canal_id, user_id, criado_em, texto')
    .neq('user_id', meuId).gt('criado_em', desde).order('criado_em', { ascending: false }).limit(1000);
  if (eu?.id !== meuId) return;
  for (const m of data || []) {
    if (ehRegistroCall(m) || m.canal_id === chatCanalId) continue;
    if (new Date(m.criado_em).getTime() <= (lidas[m.canal_id] || 0)) continue;
    const v = naoLidas.get(m.canal_id) || { sala: m.sala_id, n: 0 };
    v.n++;
    if (mencionaEu(m.texto)) v.mencoes = (v.mencoes || 0) + 1;
    naoLidas.set(m.canal_id, v);
  }
  atualizarNaoLidas();
  canalAvisos = sb.channel('avisos:' + meuId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensagens' }, ({ new: msg }) => chegouMensagem(msg))
    .subscribe();
}

function pararAvisos() {
  if (canalAvisos) { sb.removeChannel(canalAvisos); canalAvisos = null; }
  naoLidas.clear();
  atualizarNaoLidas();
}

function marcarLido(canalId, ultimaEm) {
  if (!canalId) return;
  const t = ultimaEm ? new Date(ultimaEm).getTime() : Date.now();
  if (t > (lidas[canalId] || 0)) { lidas[canalId] = t; guardado.salvar('lidas', lidas); }
  if (naoLidas.delete(canalId)) atualizarNaoLidas();
}

function limparNaoLidas(remover) {
  let mudou = false;
  for (const id of [...naoLidas.keys()]) if (remover(id)) { naoLidas.delete(id); mudou = true; }
  if (mudou) atualizarNaoLidas(false);
}

let totalAnterior = 0;
function atualizarNaoLidas(redesenhar = true) {
  const total = totalNaoLidas();
  document.title = total ? `(${total > 99 ? '99+' : total}) Orbyt` : 'Orbyt';
  if (total !== totalAnterior) desktop?.naoLidas?.(total);
  totalAnterior = total;
  if (redesenhar && eu) { renderRail(); if (comunidade) renderCanais(); }
}

async function chegouMensagem(msg) {
  if (!eu || !msg?.canal_id) return;
  if (dmDe(msg.sala_id)) { const u = guardado.ler('dmUltima', {}); u[msg.sala_id] = Date.now(); guardado.salvar('dmUltima', u); }
  if (msg.user_id === eu.id) return;
  // conversa nova que ainda não estava na lista (alguém acabou de abrir uma DM comigo)
  if (!comunidades.some(c => c.id === msg.sala_id) && !dmDe(msg.sala_id)) {
    await carregarComunidades();
    const u = guardado.ler('dmUltima', {}); u[msg.sala_id] = Date.now(); guardado.salvar('dmUltima', u);
  }
  if (lendoCanal(msg.canal_id)) return marcarLido(msg.canal_id, msg.criado_em);
  if (ehRegistroCall(msg)) return;
  const v = naoLidas.get(msg.canal_id) || { sala: msg.sala_id, n: 0 };
  v.n++;
  if (mencionaEu(msg.texto)) v.mencoes = (v.mencoes || 0) + 1;
  naoLidas.set(msg.canal_id, v);
  atualizarNaoLidas();
  avisar(msg);
}

let ultimoSom = 0;
async function avisar(msg) {
  if (avisoCfg.som && performance.now() - ultimoSom > 1500) { ultimoSom = performance.now(); bip('msg'); }
  // com a janela aberta e na frente, só o som e o negrito (igual ao Discord)
  const dm = !!dmDe(msg.sala_id);
  const mencao = mencionaEu(msg.texto) || dm; // DM conta como menção
  // menção avisa mesmo com o Orbyt na frente (se não estiver lendo aquele canal)
  if (!avisoCfg.notificar || (janelaAtiva() && !mencao) || !('Notification' in window) || Notification.permission !== 'granted') return;
  await garantirPerfis([msg.user_id, ...idsMencionados(msg.texto)]);
  const p = perfis.get(msg.user_id) || { apelido: 'Alguém' };
  const com = comunidades.find(c => c.id === msg.sala_id);
  const c = dm ? null : await infoDoCanal(msg.canal_id, msg.sala_id);
  const onde = c ? (c.tipo === 'voz' ? c.nome : '#' + c.nome) : '';
  const corpo = textoPlano(msg.texto).trim() || (msg.anexo_url ? '📷 Imagem' : 'Mensagem nova');
  try {
    const n = new Notification(dm ? p.apelido : `${p.apelido}${mencao ? ' mencionou você' : ''}${onde ? ' em ' + onde : ''}`, {
      body: (dm ? 'Mensagem direta · ' : com ? com.nome + ' · ' : '') + (corpo.length > 160 ? corpo.slice(0, 157) + '…' : corpo),
      icon: fotoValida(p.foto) ? p.foto : 'assets/logo.svg',
      tag: 'canal-' + msg.canal_id, // várias do mesmo canal viram uma só
      silent: true,                  // o som é o nosso
    });
    n.onclick = () => { n.close(); irParaMensagem(msg.sala_id, msg.canal_id); };
  } catch {}
}

async function infoDoCanal(canalId, salaId) {
  if (salaId === comunidade?.id && canalDe(canalId)) return canalDe(canalId);
  if (!infoCanais.has(canalId)) {
    const { data } = await sb.from('canais').select('nome, tipo').eq('id', canalId).maybeSingle();
    if (data) infoCanais.set(canalId, data);
  }
  return infoCanais.get(canalId) || null;
}

async function irParaMensagem(salaId, canalId) {
  fecharConfig();
  desktop?.mostrar?.();
  window.focus();
  const s = comunidades.find(c => c.id === salaId) || dmDe(salaId)?.sala;
  if (!s) return;
  if (s.dm) return abrirComunidade(s, canalId);
  const c = await infoDoCanal(canalId, salaId);
  // chat de um canal de voz em que não estou: só abre a comunidade (clicar no canal entraria na call)
  if (c?.tipo === 'voz' && vozId !== canalId) return abrirComunidade(s);
  await abrirComunidade(s, canalId);
}

// voltou pra janela: o canal aberto conta como lido
const lerCanalAberto = () => { if (chatCanalId && janelaAtiva()) marcarLido(chatCanalId, ultimaMsgEm()); };
const ultimaMsgEm = () => { const el = [...$('mensagens').querySelectorAll('[data-t]')].pop(); return el ? +el.dataset.t : null; };
addEventListener('focus', lerCanalAberto);
document.addEventListener('visibilitychange', lerCanalAberto);

/* ---------- configuração no card de perfil ---------- */
function renderAvisosCfg() {
  $('pcNotificar').checked = avisoCfg.notificar && (!('Notification' in window) || Notification.permission !== 'denied');
  $('pcSomMsg').checked = avisoCfg.som;
}
$('pcNotificar').onchange = async () => {
  avisoCfg.notificar = $('pcNotificar').checked;
  if (avisoCfg.notificar && 'Notification' in window && Notification.permission !== 'granted') {
    const r = await Notification.requestPermission().catch(() => 'denied');
    if (r !== 'granted') {
      avisoCfg.notificar = false;
      toast('O navegador bloqueou as notificações. Libere no cadeado ao lado do endereço do site.', 5000);
    }
  }
  guardado.salvar('avisos', avisoCfg);
  renderAvisosCfg();
};
/* ---------- JOGANDO AGORA ----------
   O app desktop vê o jogo aberto e avisa; vai na presença ("jogo") pra galera ver. */
function jogoValido(j) {
  if (!j || typeof j.nome !== 'string' || !j.nome.trim()) return null;
  const desde = Number(j.desde);
  return { nome: j.nome.trim().slice(0, 60), desde: Number.isFinite(desde) && desde <= Date.now() + 60e3 ? desde : Date.now() };
}
function textoJogando(j) {
  const min = Math.max(0, Math.round((Date.now() - j.desde) / 60e3));
  const tempo = min < 1 ? 'agora' : min < 60 ? `há ${min} min` : `há ${Math.floor(min / 60)} h${min % 60 ? ' ' + (min % 60) + ' min' : ''}`;
  return `Jogando ${j.nome} · ${tempo}`;
}
function jogoMudou(j) {
  jogoAtual = j;
  atualizarStatus();
  renderTudo();
  publicarPresenca();
}
if (desktop?.detectarJogos) {
  desktop.aoJogo(jogoMudou);
  desktop.detectarJogos(mostrarJogo).then(j => j && jogoMudou(j)).catch(() => {});
}
$('pcMostrarJogo').checked = mostrarJogo;
$('pcMostrarJogo').disabled = !desktop?.detectarJogos;
$('pcMostrarJogo').onchange = () => {
  mostrarJogo = $('pcMostrarJogo').checked;
  guardado.salvar('mostrarJogo', mostrarJogo);
  desktop?.detectarJogos?.(mostrarJogo);
  if (!mostrarJogo) jogoAtual = null;
  atualizarStatus();
  renderTudo();
  publicarPresenca();
};

$('pcSomMsg').onchange = () => {
  avisoCfg.som = $('pcSomMsg').checked;
  guardado.salvar('avisos', avisoCfg);
  if (avisoCfg.som) bip('msg');
};
renderAvisosCfg();
// no navegador, pede a permissão no primeiro clique (no app desktop ela já vem liberada)
if ('Notification' in window && Notification.permission === 'default' && avisoCfg.notificar) {
  document.addEventListener('click', function pedir() {
    document.removeEventListener('click', pedir);
    if (eu) Notification.requestPermission().then(renderAvisosCfg).catch(() => {});
  });
}

/* =====================================================================
   CHAT (de cada canal)
   ===================================================================== */
async function garantirPerfis(ids) {
  const faltam = [...new Set(ids)].filter(id => !perfis.has(id));
  if (!faltam.length) return;
  let { data, error } = await sb.from('perfis').select(temFotos ? 'id, apelido, cor, avatar_url' : 'id, apelido, cor').in('id', faltam);
  if (error && temFotos) ({ data } = await sb.from('perfis').select('id, apelido, cor').in('id', faltam));
  data?.forEach(p => perfis.set(p.id, { apelido: p.apelido, cor: p.cor, foto: p.avatar_url || null }));
}

async function abrirChat(c) {
  const voz = c.tipo === 'voz';
  const dmCom = comunidade?.dm ? perfis.get(dmDe(comunidade.id)?.outro)?.apelido || 'Mensagem direta' : null;
  $('inputChat').placeholder = dmCom ? `Conversar com @${dmCom}` : voz ? `Conversar em ${c.nome}` : `Conversar em #${c.nome}`;
  $('chatTitulo').textContent = dmCom ? '@' + dmCom : voz ? `Chat de ${c.nome}` : '#' + c.nome;
  if (chatCanalId === c.id) return;
  fecharChat();
  chatCanalId = c.id;
  chatCanal = c;
  await carregarMensagens(c);
  if (chatCanalId !== c.id) return;
  assinarChat(c.id);
}

function fecharChat() {
  tirarAnexo();
  cancelarResposta();
  fecharMencoes();
  cacheMsgs.clear();
  reacoesMsg.clear();
  fixadas.clear();
  $('popFixadas').hidden = true;
  digitandoAgora.forEach(t => clearTimeout(t));
  digitandoAgora.clear();
  ultimoAvisoDigitando = 0;
  renderDigitando();
  fecharResultados('resMusica');
  if (canalChat) { sb.removeChannel(canalChat); canalChat = null; }
  chatCanalId = null;
  chatCanal = null;
  vendoAntigas = false;
  $('vendoAntigas').hidden = true;
  ultimaMsg = null;
  $('mensagens').innerHTML = '';
}

const CAMPOS_MSG = 'id, user_id, texto, criado_em';
const CAMPOS_V8 = 'responde_a, editada_em';
let temV8 = true; // banco com a atualizacao-v8.sql (responder, editar, reagir)
const camposMsg = () => [CAMPOS_MSG, temAnexos && CAMPOS_ANEXO, temV8 && CAMPOS_V8].filter(Boolean).join(', ');
const CAMPOS_ANEXO = 'anexo_url, anexo_nome, anexo_tipo, anexo_tamanho, anexo_largura, anexo_altura';
let temAnexos = true;

async function carregarMensagens(c) {
  const LIMITE = 80;
  const buscar = campos => sb.from('mensagens').select(campos)
    .eq('canal_id', c.id).order('criado_em', { ascending: false }).limit(LIMITE);
  let { data, error } = await buscar(camposMsg());
  for (let i = 0; error && i < 2; i++) {
    if (temV8 && /responde_a|editada_em/.test(error.message)) temV8 = false;     // banco sem a v8
    else if (temAnexos && /anexo/.test(error.message)) temAnexos = false;         // banco sem a v6
    else break;
    ({ data, error } = await buscar(camposMsg()));
  }
  if (chatCanalId !== c.id) return;
  if (error) { toast('Erro ao carregar o chat: ' + error.message); return; }
  await prepararMensagens(data);
  if (chatCanalId !== c.id) return;
  if (data.length < LIMITE) {
    // começo do histórico: mostra a "capa" do canal
    const ini = elem('div', 'inicio-canal');
    const icg = elem('div', 'ic-grande');
    icg.innerHTML = ic(c.tipo === 'voz' ? 'chat' : 'hash', 28);
    ini.append(icg,
      elem('h3', '', comunidade?.dm ? '@' + (perfis.get(dmDe(comunidade.id)?.outro)?.apelido || 'Mensagem direta') : c.tipo === 'voz' ? `Chat de ${c.nome}` : `Boas-vindas a #${c.nome}!`),
      elem('p', '', comunidade?.dm ? 'Começo da conversa de vocês. Só vocês dois veem estas mensagens.' : c.tipo === 'voz' ? 'Mensagens pra quem está na chamada. Ficam salvas aqui.' : 'Este é o começo do canal.'));
    if (comunidade?.dm) icg.innerHTML = ic('atSign', 28);
    $('mensagens').appendChild(ini);
  }
  data.reverse().forEach(adicionarMensagem);
  const m = $('mensagens');
  m.scrollTop = m.scrollHeight;
  marcarLido(c.id, data.length ? data[data.length - 1].criado_em : null);
  carregarReacoes(data.map(x => x.id));
  carregarFixadas(c.id);
}

function assinarChat(canalId) {
  canalChat = sb.channel('chat:' + canalId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensagens', filter: `canal_id=eq.${canalId}` },
      async ({ new: msg }) => {
        if (chatCanalId !== canalId) return;
        pararDeDigitar(msg.user_id); // mandou: some o "digitando…"
        await prepararMensagens([msg]);
        if (chatCanalId !== canalId) return;
        if (vendoAntigas) {
          // o fim da conversa não está na tela: a minha leva de volta, a dos outros só avisa
          if (msg.user_id === eu?.id) return voltarAoPresente();
          $('vendoAntigasTxt').textContent = 'Chegaram mensagens novas';
          return;
        }
        adicionarMensagem(msg);
        if (lendoCanal(canalId)) marcarLido(canalId, msg.criado_em);
      })
    .on('broadcast', { event: 'digitando' }, async ({ payload }) => {
      const id = payload?.user;
      if (chatCanalId !== canalId || typeof id !== 'string' || id === eu?.id) return;
      if (payload.parou) return pararDeDigitar(id);
      clearTimeout(digitandoAgora.get(id));
      // quem digita avisa a cada 3 s: sem aviso por 6 s, parou
      digitandoAgora.set(id, setTimeout(() => pararDeDigitar(id), 6000));
      if (!perfis.has(id)) await garantirPerfis([id]);
      renderDigitando();
    })
    .on('broadcast', { event: 'apagou' }, ({ payload }) => {
      if (chatCanalId === canalId && payload?.id != null) removerMensagemDaTela(payload.id);
    })
    .on('broadcast', { event: 'editou' }, async ({ payload }) => {
      if (chatCanalId !== canalId || payload?.id == null || typeof payload.texto !== 'string') return;
      if (!cacheMsgs.has(payload.id)) return;
      await garantirPerfis(idsMencionados(payload.texto));
      aplicarEdicao(payload.id, payload.texto.slice(0, 2000), payload.editada_em || new Date().toISOString());
    })
    .on('broadcast', { event: 'fixou' }, () => {
      if (chatCanalId === canalId) carregarFixadas(canalId); // relê do banco (não confia no aviso)
    })
    .on('broadcast', { event: 'reagiu' }, ({ payload }) => {
      if (chatCanalId !== canalId || !payload || typeof payload.emoji !== 'string' || !EMOJIS.includes(payload.emoji)) return;
      mudarReacaoLocal(payload.id, payload.emoji, String(payload.user), !!payload.on);
    })
    .subscribe();
}

/* ---------- "Fulano está digitando…" ----------
   Vai por broadcast no canal do chat (não grava nada no banco). Quem digita avisa no
   máximo a cada 3 s; quem recebe esconde depois de 6 s sem aviso, ao chegar a mensagem
   ou quando a pessoa apaga o texto. */

function avisarDigitando() {
  const txt = $('inputChat').value;
  if (!canalChat || !eu) return;
  if (!txt.trim()) {
    if (ultimoAvisoDigitando) avisarParouDeDigitar();
    return;
  }
  if (txt.startsWith('/')) return; // comando (/m, /v) não é conversa
  const agora = Date.now();
  if (agora - ultimoAvisoDigitando < 3000) return;
  ultimoAvisoDigitando = agora;
  canalChat.send({ type: 'broadcast', event: 'digitando', payload: { user: eu.id } });
}
function avisarParouDeDigitar() {
  if (!ultimoAvisoDigitando) return;
  ultimoAvisoDigitando = 0;
  canalChat?.send({ type: 'broadcast', event: 'digitando', payload: { user: eu.id, parou: true } });
}

function pararDeDigitar(id) {
  if (!digitandoAgora.has(id)) return;
  clearTimeout(digitandoAgora.get(id));
  digitandoAgora.delete(id);
  renderDigitando();
}

function renderDigitando() {
  const caixa = $('digitando');
  const nomes = [...digitandoAgora.keys()].map(id => perfis.get(id)?.apelido).filter(Boolean);
  caixa.innerHTML = '';
  caixa.classList.toggle('vis', nomes.length > 0);
  if (!nomes.length) return;
  caixa.appendChild(elem('span', 'dig-pontos')).innerHTML = '<i></i><i></i><i></i>';
  const t = elem('span', 'dig-txt');
  const b = n => elem('b', '', n);
  if (nomes.length === 1) t.append(b(nomes[0]), ' está digitando…');
  else if (nomes.length === 2) t.append(b(nomes[0]), ' e ', b(nomes[1]), ' estão digitando…');
  else if (nomes.length === 3) t.append(b(nomes[0]), ', ', b(nomes[1]), ' e ', b(nomes[2]), ' estão digitando…');
  else t.append('Várias pessoas estão digitando…');
  caixa.appendChild(t);
}

function adicionarMensagem(msg) {
  const box = $('mensagens');
  if (box.querySelector(`[data-msg="${msg.id}"]`)) return;
  if (msg.texto?.startsWith(MARCA_CALL)) return adicionarRegistroCall(msg);
  const colado = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const p = perfis.get(msg.user_id) || { apelido: '?', cor: '#555' };
  const quando = new Date(msg.criado_em).getTime();
  // Mensagens seguidas da mesma pessoa (até 5 min) ficam agrupadas
  // (uma resposta sempre mostra o cabeçalho)
  const continua = !msg.responde_a && ultimaMsg && ultimaMsg.user === msg.user_id && quando - ultimaMsg.t < 5 * 60 * 1000;
  ultimaMsg = { user: msg.user_id, t: quando };
  cacheMsgs.set(msg.id, msg);

  const el = elem('div', 'mensagem' + (continua ? ' continua' : '') + (msg.responde_a ? ' tem-resposta' : '')
    + (msg.user_id !== eu?.id && mencionaEu(msg.texto) ? ' mencionou' : ''));
  el.dataset.msg = msg.id;
  el.dataset.user = msg.user_id;
  el.dataset.t = quando;
  el.title = new Date(msg.criado_em).toLocaleString('pt-BR');
  const corpo = elem('div');
  corpo.style.minWidth = '0';
  // o cabeçalho existe sempre (fica escondido nas mensagens agrupadas) pra poder reaparecer se a de cima for apagada
  const cab = elem('div', 'cab');
  const nome = elem('span', '', p.apelido);
  nome.style.color = p.cor;
  nome.dataset.nomeUser = msg.user_id;
  if (msg.user_id !== eu?.id && !comunidade?.dm) {
    nome.classList.add('autor-link');
    nome.title = 'Mandar mensagem direta';
    nome.onclick = () => abrirDm(msg.user_id);
  }
  const tags = elem('span', 'tags-cargo');
  tags.dataset.tagsUser = msg.user_id;
  const tg = tagCargo(msg.user_id);
  if (tg) tags.appendChild(tg);
  cab.append(nome, tags, elem('span', 'hora', hora(msg.criado_em)));
  if (msg.responde_a) corpo.appendChild(criarCitacao(msg.responde_a));
  corpo.appendChild(cab);

  // ações ao passar o mouse: reagir, responder, editar (a sua), apagar (a sua, ou qualquer uma se for o dono)
  if (eu) {
    const acoes = elem('div', 'msg-acoes');
    const acao = (icone, dica, fn, classe = '') => {
      const b = elem('button', 'msg-acao' + classe);
      b.innerHTML = ic(icone, 16);
      b.dataset.tip = dica;
      b.onclick = fn;
      acoes.appendChild(b);
      return b;
    };
    const reagir = acao('smilePlus', 'Reagir', () => abrirReacoes(reagir, msg.id));
    reagir.dataset.abre = 'popReacao';
    acao('reply', 'Responder', () => responder(msg));
    if (podeFixar()) acao('pin', fixadas.has(msg.id) ? 'Desafixar' : 'Fixar', () => alternarFixada(msg.id)).dataset.fixar = '';
    if (msg.user_id === eu.id && msg.texto) acao('pencil', 'Editar (↑ edita a última)', () => iniciarEdicao(msg.id));
    if (msg.user_id === eu.id || posso('mensagens')) {
      acao('trash', msg.user_id === eu.id ? 'Apagar (Shift+clique apaga sem perguntar)' : 'Apagar mensagem (moderação)', e => apagarMensagem(msg, e.shiftKey), ' perigo');
    }
    el.appendChild(acoes);
  }
  if (msg.texto) {
    const txt = elem('div', 'txt');
    preencherTexto(txt, msg);
    corpo.appendChild(txt);
  }
  if (msg.anexo_url && anexoValido(msg.anexo_url)) corpo.appendChild(criarAnexoImg(msg));
  else if (msg.texto) {
    // prévia dos 2 primeiros links (como no Discord)
    for (const url of linksDe(msg.texto).slice(0, 2)) adicionarPrevia(corpo, url);
  }
  const reac = elem('div', 'reacoes-msg');
  reac.dataset.reacoes = msg.id;
  corpo.appendChild(reac);
  const av = criarAvatar(msg.user_id, p.apelido, p.cor);
  delete av.dataset.av; // avatar do chat não pisca quando a pessoa fala
  el.append(av, corpo);
  box.appendChild(el);
  if (fixadas.has(msg.id)) marcarFixada(el);
  if (colado || msg.user_id === eu?.id) box.scrollTop = box.scrollHeight;
}

/* =====================================================================
   RESPONDER · EDITAR · REAGIR · MENCIONAR
   Menções ficam salvas como <@id> (ou <@todos>) e aparecem como @apelido.
   ===================================================================== */
const cacheMsgs = new Map();    // id -> mensagem do canal aberto
const reacoesMsg = new Map();   // id -> Map(emoji -> Set(userId))
const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👀'];
const RE_MENCAO = /<@([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|todos)>/g;
let respondendo = null;
const avisarV8 = () => toast('Falta atualizar o banco: rode o arquivo atualizacao-v8.sql no Supabase.', 7000);

const idsMencionados = texto => [...new Set([...(texto || '').matchAll(RE_MENCAO)].map(m => m[1]).filter(x => x !== 'todos'))];
const mencionaEu = texto => !!eu && !!texto && (texto.includes(`<@${eu.id}>`) || texto.includes('<@todos>'));
const nomeMencao = id => (id === 'todos' ? 'todos' : perfis.get(id)?.apelido || 'alguém');
// texto pra notificação, citação e edição: <@id> vira @apelido
const textoPlano = texto => (texto || '').replace(RE_MENCAO, (_, id) => '@' + nomeMencao(id));

// perfis dos autores, dos mencionados e das mensagens citadas (busca as citadas que não estão na tela)
async function prepararMensagens(lista) {
  const faltam = [...new Set(lista.map(m => m.responde_a).filter(id => id && !cacheMsgs.has(id) && !lista.some(x => x.id === id)))];
  let citadas = [];
  if (faltam.length) {
    const { data } = await sb.from('mensagens').select(temAnexos ? 'id, user_id, texto, anexo_url' : 'id, user_id, texto').in('id', faltam);
    citadas = data || [];
    citadas.forEach(m => cacheMsgs.set(m.id, m));
  }
  await garantirPerfis([...lista, ...citadas].flatMap(m => [m.user_id, ...idsMencionados(m.texto)]));
}

function preencherTexto(txt, msg) {
  txt.innerHTML = '';
  let ult = 0;
  for (const m of msg.texto.matchAll(RE_MENCAO)) {
    if (m.index > ult) txt.appendChild(linkificar(msg.texto.slice(ult, m.index)));
    txt.appendChild(elem('span', 'mencao' + (m[1] === 'todos' || m[1] === eu?.id ? ' eu' : ''), '@' + nomeMencao(m[1])));
    ult = m.index + m[0].length;
  }
  if (ult < msg.texto.length) txt.appendChild(linkificar(msg.texto.slice(ult)));
  if (msg.editada_em) {
    const ed = elem('span', 'editada', '(editada)');
    ed.title = 'Editada em ' + new Date(msg.editada_em).toLocaleString('pt-BR');
    txt.appendChild(ed);
  }
}

/* ---------- responder ---------- */
function criarCitacao(id) {
  const orig = cacheMsgs.get(id);
  const c = elem('div', 'resposta' + (orig ? '' : ' apagada'));
  c.dataset.resp = id;
  if (!orig) { c.append(elem('span', '', 'Mensagem original apagada')); return c; }
  const p = perfis.get(orig.user_id) || { apelido: '?', cor: '#555' };
  const av = criarAvatar(orig.user_id, p.apelido, p.cor, 16);
  delete av.dataset.av;
  const trecho = orig.texto?.startsWith(MARCA_CALL) ? '' : textoPlano(orig.texto).replace(/\s+/g, ' ').trim();
  c.append(av, elem('b', '', p.apelido), elem('span', '', trecho || (orig.anexo_url ? '📷 Imagem' : '…')));
  c.title = 'Ir pra mensagem';
  c.onclick = () => irParaMsgNaTela(id);
  return c;
}

async function irParaMsgNaTela(id, conhecida) {
  const alvo = $('mensagens').querySelector(`[data-msg="${CSS.escape(String(id))}"]`);
  if (!alvo) {
    // fora do que está carregado: busca o trecho em volta dela
    const canalId = chatCanalId;
    let m = conhecida;
    if (!m) ({ data: m } = await sb.from('mensagens').select('id, canal_id, criado_em').eq('id', id).maybeSingle());
    if (!m) return toast('Essa mensagem foi apagada.', 3000);
    if (m.canal_id !== canalId || chatCanalId !== canalId) return;
    if (!(await carregarContexto(m))) return;
    const achou = $('mensagens').querySelector(`[data-msg="${CSS.escape(String(id))}"]`);
    if (!achou) return;
    achou.scrollIntoView({ block: 'center' });
    achou.classList.remove('piscar'); void achou.offsetWidth; achou.classList.add('piscar');
    return;
  }
  alvo.scrollIntoView({ behavior: 'smooth', block: 'center' });
  alvo.classList.remove('piscar'); void alvo.offsetWidth; alvo.classList.add('piscar');
}

function responder(msg) {
  if (!temV8) return avisarV8();
  respondendo = msg;
  $('respNome').textContent = perfis.get(msg.user_id)?.apelido || 'alguém';
  $('respondendo').hidden = false;
  $('inputChat').focus();
}
function cancelarResposta() {
  respondendo = null;
  $('respondendo').hidden = true;
}
$('respCancelar').onclick = () => { cancelarResposta(); $('inputChat').focus(); };

/* ---------- editar ---------- */
function iniciarEdicao(id) {
  const msg = cacheMsgs.get(id);
  const el = $('mensagens').querySelector(`[data-msg="${CSS.escape(String(id))}"]`);
  if (!msg || !el || msg.user_id !== eu?.id || el.querySelector('.edit-caixa')) return;
  if (!temV8) return avisarV8();
  const txt = el.querySelector('.txt');
  if (!txt) return;
  const caixa = elem('div', 'edit-caixa');
  const ta = document.createElement('textarea');
  ta.maxLength = 2000;
  // menções viram @apelido pra editar (e voltam a ser <@id> ao salvar)
  ta.value = msg.texto.replace(RE_MENCAO, (_, mid) => { const n = '@' + nomeMencao(mid); if (mid !== 'todos') mencoesDigitadas.set(n, mid); return n; });
  const dica = elem('small');
  const salvarB = elem('b', '', 'salvar'), cancelarB = elem('b', '', 'cancelar');
  dica.append('Enter pra ', salvarB, ' · Esc pra ', cancelarB);
  caixa.append(ta, dica);
  txt.hidden = true;
  txt.after(caixa);
  const fechar = () => { caixa.remove(); txt.hidden = false; };
  const salvar = async () => {
    const novo = converterMencoes(ta.value.trim());
    if (novo === msg.texto) return fechar();
    if (!novo && !msg.anexo_url) return toast('A mensagem não pode ficar vazia. Pra tirar, use a lixeira.', 3500);
    ta.disabled = true;
    const quando = new Date().toISOString();
    const { data, error } = await sb.from('mensagens').update({ texto: novo, editada_em: quando }).eq('id', id).select('id');
    ta.disabled = false;
    if (error || !data?.length) return error ? toast('Não deu pra editar: ' + error.message, 5000) : avisarV8();
    fechar();
    aplicarEdicao(id, novo, quando);
    canalChat?.send({ type: 'broadcast', event: 'editou', payload: { id, texto: novo, editada_em: quando } });
  };
  salvarB.onclick = salvar;
  cancelarB.onclick = fechar;
  ta.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); salvar(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); $('inputChat').focus(); }
  };
  ta.style.height = Math.min(240, Math.max(40, txt.offsetHeight + 20)) + 'px';
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function aplicarEdicao(id, texto, editadaEm) {
  const msg = cacheMsgs.get(id);
  if (!msg) return;
  msg.texto = texto;
  msg.editada_em = editadaEm;
  const fx = fixadas.get(id);
  if (fx) { fx.texto = texto; if (!$('popFixadas').hidden) renderFixadas(); }
  const el = $('mensagens').querySelector(`[data-msg="${CSS.escape(String(id))}"]`);
  const txt = el?.querySelector('.txt');
  if (txt) preencherTexto(txt, msg);
  if (el) el.classList.toggle('mencionou', msg.user_id !== eu?.id && mencionaEu(texto));
  document.querySelectorAll(`[data-resp="${CSS.escape(String(id))}"]`).forEach(c => c.replaceWith(criarCitacao(id)));
}

/* ---------- reações ---------- */
async function carregarReacoes(ids) {
  if (!temV8 || !ids.length) return;
  const canalId = chatCanalId;
  const { data, error } = await sb.from('reacoes').select('mensagem_id, user_id, emoji').in('mensagem_id', ids);
  if (error || chatCanalId !== canalId) return;
  await garantirPerfis(data.map(r => r.user_id));
  for (const r of data) {
    if (!reacoesMsg.has(r.mensagem_id)) reacoesMsg.set(r.mensagem_id, new Map());
    const m = reacoesMsg.get(r.mensagem_id);
    if (!m.has(r.emoji)) m.set(r.emoji, new Set());
    m.get(r.emoji).add(r.user_id);
  }
  ids.forEach(renderReacoes);
}

function mudarReacaoLocal(id, emoji, userId, on) {
  if (!cacheMsgs.has(id)) return;
  if (!reacoesMsg.has(id)) reacoesMsg.set(id, new Map());
  const m = reacoesMsg.get(id);
  if (!m.has(emoji)) m.set(emoji, new Set());
  if (on) m.get(emoji).add(userId); else m.get(emoji).delete(userId);
  if (!m.get(emoji).size) m.delete(emoji);
  garantirPerfis([userId]).then(() => renderReacoes(id));
}

function renderReacoes(id) {
  const caixa = $('mensagens').querySelector(`[data-reacoes="${CSS.escape(String(id))}"]`);
  if (!caixa) return;
  caixa.innerHTML = '';
  const m = reacoesMsg.get(id);
  if (!m) return;
  for (const emoji of EMOJIS) {
    const quem = m.get(emoji);
    if (!quem?.size) continue;
    const b = elem('button', 'reacao' + (quem.has(eu?.id) ? ' minha' : ''));
    b.append(elem('span', '', emoji), elem('span', '', String(quem.size)));
    const nomes = [...quem].map(u => (u === eu?.id ? 'você' : perfis.get(u)?.apelido || 'alguém'));
    b.title = nomes.join(', ') + ' reagiu com ' + emoji;
    b.onclick = () => alternarReacao(id, emoji);
    caixa.appendChild(b);
  }
}

async function alternarReacao(id, emoji) {
  if (!temV8) return avisarV8();
  if (!eu || !comunidade) return;
  const tem = !!reacoesMsg.get(id)?.get(emoji)?.has(eu.id);
  mudarReacaoLocal(id, emoji, eu.id, !tem); // já mostra; desfaz se o banco recusar
  const { error } = tem
    ? await sb.from('reacoes').delete().match({ mensagem_id: id, user_id: eu.id, emoji })
    : await sb.from('reacoes').insert({ mensagem_id: id, user_id: eu.id, emoji, sala_id: comunidade.id });
  if (error && !/duplicate/i.test(error.message)) {
    mudarReacaoLocal(id, emoji, eu.id, tem);
    return /reacoes|relation/i.test(error.message) ? avisarV8() : toast('Não deu pra reagir: ' + error.message, 4000);
  }
  canalChat?.send({ type: 'broadcast', event: 'reagiu', payload: { id, emoji, user: eu.id, on: !tem } });
}

function abrirReacoes(ancora, id) {
  const pop = $('popReacao');
  if (!pop.hidden && pop.dataset.msg === String(id)) { pop.hidden = true; return; }
  fecharFlutuantes();
  pop.innerHTML = '';
  pop.dataset.msg = id;
  for (const emoji of EMOJIS) {
    const b = elem('button', '', emoji);
    b.title = 'Reagir com ' + emoji;
    b.onclick = () => { pop.hidden = true; alternarReacao(id, emoji); };
    pop.appendChild(b);
  }
  posicionar(pop, ancora);
}

/* =====================================================================
   MENSAGENS FIXADAS
   Numa comunidade só o dono fixa; numa DM, qualquer um dos dois. Grava pelo
   fixar_mensagem() do banco (atualizacao-v11.sql), que confere quem pode.
   Os outros recebem um aviso por broadcast e releem a lista do banco.
   ===================================================================== */
const avisarV11 = () => toast('Falta atualizar o banco: rode o arquivo atualizacao-v11.sql no Supabase.', 7000);

async function carregarFixadas(canalId) {
  if (!temV11 || !canalId) return;
  const { data, error } = await sb.from('mensagens').select(camposMsg() + ', fixada_em')
    .eq('canal_id', canalId).not('fixada_em', 'is', null)
    .order('fixada_em', { ascending: false }).limit(50);
  if (chatCanalId !== canalId) return;
  if (error) {
    if (/fixada_em/.test(error.message)) { temV11 = false; if (!$('popFixadas').hidden) renderFixadas(); }
    return;
  }
  await garantirPerfis(data.flatMap(m => [m.user_id, ...idsMencionados(m.texto)]));
  if (chatCanalId !== canalId) return;
  fixadas.clear();
  data.forEach(m => fixadas.set(m.id, m));
  $('mensagens').querySelectorAll('.mensagem[data-msg]').forEach(marcarFixada);
  $('btnFixadas').classList.toggle('tem', fixadas.size > 0);
  if (!$('popFixadas').hidden) renderFixadas();
}

function marcarFixada(el) {
  const on = fixadas.has(+el.dataset.msg);
  el.classList.toggle('fixada', on);
  const tag = el.querySelector(':scope > .tag-fixada');
  if (on && !tag) {
    const t = elem('span', 'tag-fixada');
    t.innerHTML = ic('pin', 13);
    t.title = 'Mensagem fixada';
    el.appendChild(t);
  } else if (!on) tag?.remove();
  const b = el.querySelector('[data-fixar]');
  if (b) b.dataset.tip = on ? 'Desafixar' : 'Fixar';
}

async function alternarFixada(id) {
  if (!podeFixar()) return;
  if (!temV11) return avisarV11();
  const fixar = !fixadas.has(id);
  const { error } = await sb.rpc('fixar_mensagem', { p_id: id, p_fixar: fixar });
  if (error) {
    if (error.code === 'PGRST202' || /schema cache|fixar_mensagem/.test(error.message)) return avisarV11();
    return toast('Não deu pra ' + (fixar ? 'fixar' : 'desafixar') + ': ' + error.message, 5000);
  }
  toast(fixar ? 'Mensagem fixada. Veja todas no alfinete lá em cima.' : 'Mensagem desafixada.', 3000);
  canalChat?.send({ type: 'broadcast', event: 'fixou', payload: { id } });
  await carregarFixadas(chatCanalId);
}

function abrirFixadas() {
  const pop = $('popFixadas');
  if (!pop.hidden) { pop.hidden = true; return; }
  fecharFlutuantes();
  renderFixadas();
  posicionar(pop, $('btnFixadas'));
  // encosta na direita do botão (o botão fica no canto)
  const r = $('btnFixadas').getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + 'px';
  carregarFixadas(chatCanalId);
}
$('btnFixadas').onclick = abrirFixadas;

function renderFixadas() {
  const pop = $('popFixadas');
  pop.innerHTML = '';
  const cab = elem('div', 'fix-cab');
  cab.innerHTML = ic('pin', 16);
  cab.append(elem('b', '', 'Mensagens fixadas'));
  const lista = elem('div', 'fix-lista');
  pop.append(cab, lista);
  const vazio = txt => lista.appendChild(elem('p', 'fix-vazio', txt));
  if (!temV11) return vazio('Falta rodar o atualizacao-v11.sql no Supabase pra poder fixar mensagens.');
  if (!chatCanalId) return vazio('Abra o chat pra ver as mensagens fixadas.');
  if (!fixadas.size) {
    return vazio(podeFixar()
      ? 'Nenhuma mensagem fixada ainda. Passe o mouse numa mensagem e clique no alfinete.'
      : 'Nenhuma mensagem fixada ainda.');
  }
  for (const m of fixadas.values()) {
    const p = perfis.get(m.user_id) || { apelido: '?', cor: '#555' };
    const it = elem('div', 'fix-item');
    const av = criarAvatar(m.user_id, p.apelido, p.cor, 28);
    delete av.dataset.av;
    const corpo = elem('div', 'fix-corpo');
    const topo = elem('div', 'fix-topo');
    const nome = elem('b', '', p.apelido);
    nome.style.color = p.cor;
    topo.append(nome, elem('span', 'hora', new Date(m.criado_em).toLocaleDateString('pt-BR')));
    corpo.appendChild(topo);
    const t = textoPlano(m.texto).trim();
    if (t) corpo.appendChild(elem('div', 'fix-txt', t.slice(0, 500)));
    if (m.anexo_url && anexoValido(m.anexo_url)) corpo.appendChild(elem('div', 'fix-anexo', '📷 Imagem'));
    it.append(av, corpo);
    it.title = 'Ir pra mensagem';
    it.onclick = () => { pop.hidden = true; irParaMsgNaTela(m.id, m); };
    if (podeFixar()) {
      const x = elem('button', 'icone-btn fix-tirar');
      x.innerHTML = ic('x', 14);
      x.title = 'Desafixar';
      x.onclick = e => { e.stopPropagation(); alternarFixada(m.id); };
      it.appendChild(x);
    }
    lista.appendChild(it);
  }
}

/* =====================================================================
   SOUNDBOARD
   Sons curtos na call: os do Orbyt (gerados aqui mesmo, sem arquivo) e os que a
   galera envia pra comunidade (atualizacao-v12.sql). Quem clica avisa por broadcast
   e cada um toca no próprio computador (não passa pelo microfone).
   ===================================================================== */
const SONS_PRONTOS = [
  { id: 'p:buzina', nome: 'Buzina', emoji: '📯' },
  { id: 'p:badumtss', nome: 'Ba-dum-tss', emoji: '🥁' },
  { id: 'p:triste', nome: 'Trombone triste', emoji: '🎺' },
  { id: 'p:aplausos', nome: 'Aplausos', emoji: '👏' },
  { id: 'p:grilos', nome: 'Grilos', emoji: '🦗' },
  { id: 'p:sino', nome: 'Sino', emoji: '🔔' },
  { id: 'p:moeda', nome: 'Moeda', emoji: '🪙' },
  { id: 'p:boing', nome: 'Boing', emoji: '🌀' },
  { id: 'p:tada', nome: 'Tcharam', emoji: '🎉' },
];
const PREFIXO_SONS = SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/public/sons/';
const somValido = url => typeof url === 'string' && url.startsWith(PREFIXO_SONS) && !/["'()\\\s]/.test(url);
const MAX_SONS = 40, MAX_BYTES_SOM = 1024 * 1024, MAX_SEG_SOM = 8;
let sonsCom = [];             // sons da comunidade da call
let sonsComDe = null;         // de qual comunidade são
let temV12 = true;
let volSons = guardado.ler('volSons', 0.6);
const buffersSom = new Map(); // url -> Promise<AudioBuffer>
const tocandoSons = new Set();
const sonsRecebidos = new Map(); // quem -> [horários] (anti-spam)
let ultimoSomEnviado = 0;
const avisarV12 = () => toast('Falta atualizar o banco: rode o arquivo atualizacao-v12.sql no Supabase.', 7000);
const possoApagarSom = s => s.user_id === eu?.id || (!!vozCom && (vozCom.dono === eu?.id || (vozCom.id === comunidade?.id && posso('sons'))));

async function carregarSons(forcar = false) {
  const com = vozCom;
  if (!com || !temV12) return;
  if (!forcar && sonsComDe === com.id) return;
  const { data, error } = await sb.from('sons').select('id, user_id, nome, emoji, url').eq('sala_id', com.id).order('criado_em');
  if (vozCom?.id !== com.id) return;
  if (error) {
    if (/sons|relation|schema cache/i.test(error.message)) temV12 = false;
    sonsCom = [];
  } else sonsCom = data.filter(s => somValido(s.url));
  sonsComDe = com.id;
  if (!$('popSons').hidden) renderSons();
}

/* ---------- tocar ---------- */
function bufferDe(url) {
  if (!buffersSom.has(url)) {
    const p = fetch(url)
      .then(r => { if (!r.ok) throw new Error('som ' + r.status); return r.arrayBuffer(); })
      .then(b => garantirAudioCtx().decodeAudioData(b));
    p.catch(() => buffersSom.delete(url));
    buffersSom.set(url, p);
  }
  return buffersSom.get(url);
}

function tocarSom(som, { sempre = false } = {}) {
  if (!sempre && (surdo || volumeGeral <= 0 || volSons <= 0)) return;
  if (tocandoSons.size >= 4) return; // no máximo 4 ao mesmo tempo
  const ctx = garantirAudioCtx();
  ctx.resume?.();
  const saida = ctx.createGain();
  saida.gain.value = Math.max(0.05, volSons) * Math.min(1, Math.max(0.05, volumeGeral));
  saida.connect(ctx.destination);
  tocandoSons.add(saida);
  const acabar = () => { tocandoSons.delete(saida); try { saida.disconnect(); } catch {} };
  if (som.id.startsWith('p:')) {
    try {
      const dur = SINTESE[som.id]?.(ctx, saida, ctx.currentTime + 0.03) ?? 0;
      setTimeout(acabar, (dur + 0.4) * 1000);
    } catch { acabar(); }
    return;
  }
  bufferDe(som.url).then(buf => {
    if (!tocandoSons.has(saida)) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(saida);
    src.onended = acabar;
    src.start();
    src.stop(ctx.currentTime + MAX_SEG_SOM);
  }).catch(acabar);
}
function pararSons() {
  for (const g of tocandoSons) { try { g.disconnect(); } catch {} }
  tocandoSons.clear();
}

// pedacinhos pra montar os sons do Orbyt
function envelope(ctx, t, ataque, pico, dur) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(pico, t + ataque);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  return g;
}
function tom(ctx, out, tipo, f, t, dur, pico = 0.3, ataque = 0.01) {
  const o = ctx.createOscillator();
  o.type = tipo;
  o.frequency.setValueAtTime(f, t);
  o.connect(envelope(ctx, t, ataque, pico, dur)).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}
function ruido(ctx, out, t, dur, pico, filtro, freq, q = 1) {
  const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = ctx.createBufferSource();
  s.buffer = b;
  const f = ctx.createBiquadFilter();
  f.type = filtro;
  f.frequency.value = freq;
  f.Q.value = q;
  s.connect(f).connect(envelope(ctx, t, 0.003, pico, dur)).connect(out);
  s.start(t);
  s.stop(t + dur + 0.02);
}
function passaBaixa(ctx, out, freq) {
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = freq;
  f.connect(out);
  return f;
}
function vibrato(ctx, o, t, dur, hz, prof) {
  const l = ctx.createOscillator(), g = ctx.createGain();
  l.frequency.value = hz;
  g.gain.value = prof;
  l.connect(g).connect(o.frequency);
  l.start(t);
  l.stop(t + dur + 0.05);
}

// cada um toca a partir de t e devolve quanto tempo dura (s)
const SINTESE = {
  'p:buzina'(ctx, out, t) {
    const lp = passaBaixa(ctx, out, 2600);
    for (const [ini, dur] of [[0, 0.2], [0.26, 0.2], [0.52, 0.95]]) {
      for (const f of [370, 466, 554, 740]) vibrato(ctx, tom(ctx, lp, 'sawtooth', f, t + ini, dur, 0.06, 0.02), t + ini, dur, 7, 4);
    }
    return 1.5;
  },
  'p:badumtss'(ctx, out, t) {
    for (const [ini, f] of [[0, 190], [0.17, 140]]) {
      const o = tom(ctx, out, 'sine', f, t + ini, 0.22, 0.6, 0.004);
      o.frequency.exponentialRampToValueAtTime(f * 0.5, t + ini + 0.2);
      ruido(ctx, out, t + ini, 0.06, 0.15, 'lowpass', 1200);
    }
    tom(ctx, out, 'sine', 95, t + 0.4, 0.25, 0.6, 0.004).frequency.exponentialRampToValueAtTime(50, t + 0.62);
    ruido(ctx, out, t + 0.42, 0.9, 0.35, 'highpass', 7000);
    return 1.35;
  },
  'p:triste'(ctx, out, t) {
    const lp = passaBaixa(ctx, out, 1100);
    const notas = [[392, 0.42], [370, 0.42], [349, 0.42], [330, 1.25]];
    let x = 0;
    for (const [f, dur] of notas) {
      const o = tom(ctx, lp, 'sawtooth', f, t + x, dur, 0.22, 0.05);
      if (dur > 1) vibrato(ctx, o, t + x + 0.2, dur, 5.5, 9);
      x += dur + 0.04;
    }
    return x;
  },
  'p:aplausos'(ctx, out, t) {
    for (let i = 0; i < 70; i++) {
      const ini = Math.random() * 1.9;
      const fim = 1 - ini / 2.4; // vai sumindo
      ruido(ctx, out, t + ini, 0.03 + Math.random() * 0.04, 0.25 * fim + 0.03, 'bandpass', 900 + Math.random() * 1600, 1.2);
    }
    return 2.1;
  },
  'p:grilos'(ctx, out, t) {
    for (let g = 0; g < 4; g++) {
      for (let i = 0; i < 3; i++) tom(ctx, out, 'sine', 4300 + (g % 2) * 250, t + g * 0.55 + i * 0.06, 0.035, 0.08, 0.004);
    }
    return 2.1;
  },
  'p:sino'(ctx, out, t) {
    for (const [mult, pico, dur] of [[1, 0.28, 2.4], [2.76, 0.12, 1.5], [5.4, 0.06, 0.9], [8.93, 0.03, 0.5]]) {
      tom(ctx, out, 'sine', 660 * mult, t, dur, pico, 0.004);
    }
    return 2.4;
  },
  'p:moeda'(ctx, out, t) {
    tom(ctx, out, 'square', 988, t, 0.08, 0.08, 0.003);
    tom(ctx, out, 'square', 1319, t + 0.08, 0.45, 0.08, 0.003);
    return 0.6;
  },
  'p:boing'(ctx, out, t) {
    const o = tom(ctx, out, 'sine', 120, t, 0.85, 0.4, 0.005);
    o.frequency.exponentialRampToValueAtTime(420, t + 0.09);
    vibrato(ctx, o, t + 0.09, 0.8, 13, 60);
    return 0.9;
  },
  'p:tada'(ctx, out, t) {
    const lp = passaBaixa(ctx, out, 3500);
    tom(ctx, lp, 'triangle', 523, t, 0.12, 0.25, 0.005);
    tom(ctx, lp, 'triangle', 659, t + 0.1, 0.12, 0.25, 0.005);
    for (const f of [523, 659, 784, 1047]) tom(ctx, lp, 'sawtooth', f, t + 0.22, 1, 0.06, 0.01);
    ruido(ctx, out, t + 0.22, 0.6, 0.12, 'highpass', 8000);
    return 1.3;
  },
};

/* ---------- mandar e receber ---------- */
function apertarSom(som, soParaMim = false) {
  if (soParaMim || !vozId) return tocarSom(som, { sempre: true }); // Shift+clique (ou fora da call): só eu ouço
  const agora = Date.now();
  if (agora - ultimoSomEnviado < 700) return;
  ultimoSomEnviado = agora;
  tocarSom(som);
  mostrarSomNoCard(eu.id, som);
  canalVoz?.send({ type: 'broadcast', event: 'som', payload: { voz: vozId, de: eu.id, som: som.id } });
}

async function receberSom(p) {
  if (!vozId || !p || p.voz !== vozId || typeof p.som !== 'string' || typeof p.de !== 'string' || p.de === eu?.id) return;
  if (membrosVoz.get(p.de)?.voz !== vozId) return; // só quem está na call
  if (volumes[p.de] === 0) return;                  // a pessoa está silenciada pra mim
  const agora = Date.now();
  const ts = (sonsRecebidos.get(p.de) || []).filter(x => agora - x < 5000);
  if (ts.length >= 4) return; // no máximo 4 sons a cada 5 s por pessoa
  ts.push(agora);
  sonsRecebidos.set(p.de, ts);
  let som = SONS_PRONTOS.find(s => s.id === p.som) || sonsCom.find(s => s.id === p.som);
  if (!som && !p.som.startsWith('p:')) {
    await carregarSons(true); // som novo que eu ainda não tinha
    som = sonsCom.find(s => s.id === p.som);
  }
  if (!som || !vozId) return;
  tocarSom(som);
  mostrarSomNoCard(p.de, som);
}

function mostrarSomNoCard(id, som) {
  const card = $('participantes').querySelector(`.card-part[data-av="${CSS.escape(id)}"]`);
  if (!card) return;
  card.querySelector('.som-bolha')?.remove();
  const b = elem('span', 'som-bolha', som.emoji);
  card.appendChild(b);
  setTimeout(() => b.remove(), 1900);
}

/* ---------- painel ---------- */
function abrirSons(ancora) {
  const pop = $('popSons');
  if (!pop.hidden && pop.dataset.ancora === ancora.id) { pop.hidden = true; return; }
  fecharFlutuantes();
  pop.dataset.ancora = ancora.id;
  renderSons();
  posicionar(pop, ancora);
  carregarSons();
}
$('btnSons').onclick = e => abrirSons(e.currentTarget);
$('pvSons').onclick = e => abrirSons(e.currentTarget);

function tileSom(s, podeApagar) {
  const b = elem('button', 'som-tile');
  b.type = 'button';
  b.append(elem('span', 'som-em', s.emoji), elem('span', 'som-nm', s.nome));
  b.title = s.nome + (s.user_id ? ` · enviado por ${perfis.get(s.user_id)?.apelido || 'alguém'}` : '') + '\nShift+clique: ouvir só pra você';
  b.onclick = e => apertarSom(s, e.shiftKey);
  if (podeApagar) {
    const x = elem('span', 'som-x');
    x.innerHTML = ic('x', 11);
    x.title = 'Apagar som';
    x.onclick = e => { e.stopPropagation(); apagarSom(s); };
    b.appendChild(x);
  }
  return b;
}

function renderSons() {
  const pop = $('popSons');
  const ancora = pop.dataset.ancora;
  pop.innerHTML = '';
  const cab = elem('div', 'sons-cab');
  cab.append(elem('b', '', 'Soundboard'));
  const vol = elem('label', 'sons-vol');
  vol.dataset.tip = 'Volume dos sons (só pra você)';
  vol.innerHTML = ic(iconeVolume(volSons), 15);
  const r = elem('input');
  r.type = 'range'; r.min = 0; r.max = 100; r.step = 1; r.value = Math.round(volSons * 100);
  pintarRange(r);
  r.oninput = () => {
    volSons = r.value / 100;
    pintarRange(r);
    vol.firstElementChild.outerHTML = ic(iconeVolume(volSons), 15);
  };
  r.onchange = () => guardado.salvar('volSons', volSons);
  vol.appendChild(r);
  cab.appendChild(vol);
  const corpo = elem('div', 'sons-corpo');
  pop.append(cab, corpo);

  corpo.appendChild(elem('div', 'sons-sec', 'Do Orbyt'));
  const g1 = elem('div', 'sons-grade');
  SONS_PRONTOS.forEach(s => g1.appendChild(tileSom(s, false)));
  corpo.appendChild(g1);

  const sec = elem('div', 'sons-sec');
  sec.append(elem('span', '', vozCom ? `Da ${vozCom.nome}` : 'Da comunidade'));
  if (temV12) sec.append(elem('span', '', `${sonsCom.length}/${MAX_SONS}`));
  corpo.appendChild(sec);
  const g2 = elem('div', 'sons-grade');
  sonsCom.forEach(s => g2.appendChild(tileSom(s, possoApagarSom(s))));
  if (vozCom && sonsCom.length < MAX_SONS) {
    const add = elem('button', 'som-tile add');
    add.type = 'button';
    add.innerHTML = ic('plus', 15);
    add.append('Adicionar');
    add.title = `Envie um áudio curto (até ${MAX_SEG_SOM} s e 1 MB)`;
    add.onclick = () => (temV12 ? $('inputSom').click() : avisarV12());
    g2.appendChild(add);
  }
  corpo.appendChild(g2);
  corpo.appendChild(elem('p', 'sons-dica', vozId
    ? 'Todo mundo na call ouve. Shift+clique pra ouvir só você.'
    : 'Entre numa call pra tocar pra galera. Fora dela, só você ouve.'));
  if (ancora && !pop.hidden) posicionar(pop, $(ancora));
}

/* ---------- adicionar e apagar ---------- */
let somNovo = null; // { arquivo, buffer }
$('inputSom').onchange = async () => {
  const arquivo = $('inputSom').files[0];
  $('inputSom').value = '';
  if (!arquivo || !vozCom) return;
  if (!arquivo.type.startsWith('audio/')) return toast('Escolha um arquivo de áudio (mp3, ogg, wav…).', 4000);
  if (arquivo.size > MAX_BYTES_SOM) return toast('Esse áudio passa de 1 MB. Corte ou comprima antes.', 5000);
  let buffer;
  try { buffer = await garantirAudioCtx().decodeAudioData(await arquivo.arrayBuffer()); }
  catch { return toast('Não deu pra ler esse áudio. Tente um mp3 ou ogg.', 5000); }
  if (buffer.duration > MAX_SEG_SOM + 0.5) return toast(`Esse som tem ${Math.round(buffer.duration)} s. O máximo é ${MAX_SEG_SOM} s.`, 5000);
  somNovo = { arquivo, buffer };
  fecharFlutuantes();
  $('somArquivo').textContent = `${arquivo.name} · ${buffer.duration.toFixed(1)} s`;
  $('somNome').value = arquivo.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 32);
  $('somEmoji').value = '🔊';
  $('dlgSom').showModal();
  $('somNome').select();
};
$('somOuvir').onclick = () => {
  if (!somNovo) return;
  const ctx = garantirAudioCtx();
  ctx.resume?.();
  const src = ctx.createBufferSource(), g = ctx.createGain();
  src.buffer = somNovo.buffer;
  g.gain.value = Math.max(0.2, volSons);
  src.connect(g).connect(ctx.destination);
  src.start();
  src.stop(ctx.currentTime + MAX_SEG_SOM);
};
$('somCancelar').onclick = () => $('dlgSom').close();
$('dlgSom').addEventListener('close', () => { somNovo = null; });
const primeiroEmoji = v => {
  const t = v.trim();
  if (!t) return '🔊';
  const seg = 'Segmenter' in Intl ? [...new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }).segment(t)][0]?.segment : [...t][0];
  return (seg || '🔊').slice(0, 16);
};
$('formSom').onsubmit = async e => {
  e.preventDefault();
  const novo = somNovo, com = vozCom;
  const nome = $('somNome').value.trim().slice(0, 32);
  if (!novo || !com || !nome) return;
  const emoji = primeiroEmoji($('somEmoji').value);
  const btn = $('somSalvar');
  btn.disabled = true;
  btn.textContent = 'Enviando…';
  try {
    const ext = (novo.arquivo.name.match(/\.(\w{2,5})$/)?.[1] || 'mp3').toLowerCase();
    const caminho = `${com.id}/${crypto.randomUUID()}.${ext}`;
    const { error: e1 } = await sb.storage.from('sons').upload(caminho, novo.arquivo, { contentType: novo.arquivo.type, cacheControl: '31536000', upsert: false });
    if (e1) {
      if (/bucket/i.test(e1.message)) { temV12 = false; return avisarV12(); }
      return toast('Não deu pra enviar o som: ' + e1.message, 5000);
    }
    const url = sb.storage.from('sons').getPublicUrl(caminho).data.publicUrl;
    const { data, error: e2 } = await sb.from('sons').insert({ sala_id: com.id, user_id: eu.id, nome, emoji, url })
      .select('id, user_id, nome, emoji, url').single();
    if (e2) {
      sb.storage.from('sons').remove([caminho]);
      if (/relation|schema cache/i.test(e2.message)) { temV12 = false; return avisarV12(); }
      return toast(/row-level|policy/i.test(e2.message)
        ? `A comunidade já tem ${MAX_SONS} sons. Apague algum pra adicionar outro.`
        : 'Não deu pra salvar o som: ' + e2.message, 5000);
    }
    $('dlgSom').close();
    buffersSom.set(url, Promise.resolve(novo.buffer));
    if (vozCom?.id === com.id) sonsCom.push(data);
    canalVoz?.send({ type: 'broadcast', event: 'sons', payload: {} });
    toast(`${emoji} ${nome} adicionado ao soundboard.`, 3000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Adicionar';
  }
};

async function apagarSom(s) {
  if (!possoApagarSom(s)) return;
  const ok = await confirmar('Apagar som?', `"${s.nome}" sai do soundboard da comunidade pra todo mundo.`, 'Apagar');
  if (!ok) return;
  const { data, error } = await sb.from('sons').delete().eq('id', s.id).select('id');
  if (error || !data?.length) return toast('Não deu pra apagar: ' + (error?.message || 'sem permissão'), 5000);
  if (somValido(s.url)) sb.storage.from('sons').remove([decodeURIComponent(s.url.slice(PREFIXO_SONS.length))]);
  sonsCom = sonsCom.filter(x => x.id !== s.id);
  buffersSom.delete(s.url);
  canalVoz?.send({ type: 'broadcast', event: 'sons', payload: {} });
  if (!$('popSons').hidden) renderSons();
}

/* =====================================================================
   CARGOS E PERMISSÕES
   O dono cria cargos (nome, cor e permissões) e dá pra quem quiser. As regras do
   banco (atualizacao-v13.sql) é que garantem: aqui só mostra/esconde os botões.
   ===================================================================== */
const PERMISSOES = [
  ['canais', 'Gerenciar canais', 'Criar, renomear e apagar canais.'],
  ['mensagens', 'Apagar mensagens', 'Apagar a mensagem de qualquer pessoa.'],
  ['fixar', 'Fixar mensagens', 'Fixar e desafixar mensagens nos canais.'],
  ['expulsar', 'Expulsar membros', 'Tirar alguém da comunidade (menos o dono e quem também pode expulsar).'],
  ['sons', 'Gerenciar sons', 'Apagar sons do soundboard enviados por outras pessoas.'],
];
const PALETA_CARGOS = ['#5a7cff', '#2fbf71', '#f5a524', '#ef4655', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#64748b', '#eab308'];
const MAX_CARGOS = 20;
const avisarCargos = () => canal?.send({ type: 'broadcast', event: 'cargos', payload: {} });
const minhasPerms = () => (souDono() ? 'dono' : cargosDe(eu?.id).flatMap(c => c.permissoes).sort().join(','));

async function carregarCargos() {
  const com = comunidade;
  if (!com || com.dm || !temV13) { cargos = []; cargosMembros = []; return; }
  const antes = minhasPerms();
  const [a, b] = await Promise.all([
    sb.from('cargos').select('id, nome, cor, posicao, permissoes').eq('sala_id', com.id)
      .order('posicao', { ascending: true }).order('criado_em', { ascending: true }),
    sb.from('cargos_membros').select('cargo_id, user_id').eq('sala_id', com.id),
  ]);
  if (comunidade?.id !== com.id) return;
  const erro = a.error || b.error;
  if (erro) {
    if (/cargos|relation|schema cache/i.test(erro.message)) temV13 = false;
    cargos = []; cargosMembros = [];
  } else {
    cargos = a.data.filter(c => /^#[0-9a-f]{6}$/i.test(c.cor)).map(c => ({ ...c, permissoes: c.permissoes || [] }));
    cargosMembros = b.data;
  }
  renderCanais();
  atualizarTagsCargo();
  if ($('dlgCargos').open) renderCargosDlg();
  // minhas permissões mudaram: refaz o chat pra aparecer/sumir os botões (apagar, fixar)
  if (antes !== minhasPerms() && chatCanal && !vendoAntigas) voltarAoPresente();
}

// etiqueta ao lado do nome no chat: coroa do dono ou o cargo mais alto
function tagCargo(userId) {
  if (!comunidade || comunidade.dm) return null;
  if (userId === comunidade.dono) {
    const t = elem('span', 'tag-dono');
    t.innerHTML = ic('crown', 13);
    t.title = 'Dono da comunidade';
    return t;
  }
  const meus = cargosDe(userId);
  if (!meus.length) return null;
  const t = elem('span', 'cargo-tag', meus[0].nome);
  t.style.setProperty('--cor', meus[0].cor);
  t.title = (meus.length > 1 ? 'Cargos: ' : 'Cargo: ') + meus.map(c => c.nome).join(', ');
  return t;
}
function atualizarTagsCargo() {
  document.querySelectorAll('#mensagens .tags-cargo').forEach(s => {
    const t = tagCargo(s.dataset.tagsUser);
    s.replaceChildren(...(t ? [t] : []));
  });
}

/* ---------- janela "Cargos e membros" ---------- */
let abaCargos = 'membros', cargoAberto = null, membroAberto = null, buscaMembro = '', membrosLista = null, rascunho = null;

async function abrirCargos() {
  if (!comunidade || comunidade.dm) return;
  fecharFlutuantes();
  membrosPorCom.delete(comunidade.id);
  abaCargos = 'membros'; cargoAberto = null; membroAberto = null; buscaMembro = ''; membrosLista = null; rascunho = null;
  $('dlgCargos').showModal();
  renderCargosDlg();
  const com = comunidade.id;
  const ids = await membrosDaComunidade();
  if (comunidade?.id !== com || !$('dlgCargos').open) return;
  membrosLista = ids;
  await carregarCargos();
  if ($('dlgCargos').open) renderCargosDlg();
}
$('cgFechar').onclick = () => $('dlgCargos').close();
document.querySelectorAll('#cgAbas [data-aba]').forEach(b => {
  b.onclick = () => { abaCargos = b.dataset.aba; renderCargosDlg(); };
});

function renderCargosDlg() {
  if (!comunidade) return $('dlgCargos').close();
  const dono = souDono();
  if (!dono) abaCargos = 'membros';
  $('cgTitulo').textContent = dono ? 'Cargos e membros' : 'Membros';
  $('cgSub').textContent = comunidade.nome;
  $('cgAbas').hidden = !dono;
  document.querySelectorAll('#cgAbas [data-aba]').forEach(b => b.classList.toggle('ativo', b.dataset.aba === abaCargos));
  const box = $('cgConteudo');
  box.innerHTML = '';
  if (!temV13) box.appendChild(elem('p', 'cg-aviso', 'Falta rodar o atualizacao-v13.sql no Supabase pra usar cargos e expulsar membros.'));
  if (abaCargos === 'cargos') renderAbaCargos(box);
  else renderAbaMembros(box);
}

const podeExpulsar = id => temV13 && posso('expulsar') && id !== eu?.id && id !== comunidade?.dono
  && (souDono() || !cargosDe(id).some(c => c.permissoes.includes('expulsar')));

function renderAbaMembros(box) {
  if (!membrosLista) return box.appendChild(elem('p', 'fix-vazio', 'Carregando membros…'));
  const busca = elem('input', 'cg-busca');
  busca.placeholder = `Buscar entre ${membrosLista.length} membro${membrosLista.length > 1 ? 's' : ''}…`;
  busca.maxLength = 40;
  busca.value = buscaMembro;
  const lista = elem('div', 'cg-lista');
  busca.oninput = () => { buscaMembro = busca.value; renderListaMembros(lista); };
  box.append(busca, lista);
  if (souDono() && temV13 && !cargos.length) {
    box.insertBefore(elem('p', 'cg-dica', 'Crie cargos na aba "Cargos" pra dar permissões pra galera.'), lista);
  }
  renderListaMembros(lista);
}

function renderListaMembros(lista) {
  lista.innerHTML = '';
  const dono = souDono();
  const nomeDe = id => perfis.get(id)?.apelido || '?';
  const ordem = id => (id === comunidade.dono ? -1 : cargosDe(id).length ? cargos.indexOf(cargosDe(id)[0]) : 999);
  const termo = buscaMembro.trim().toLowerCase();
  const ids = membrosLista
    .filter(id => !termo || nomeDe(id).toLowerCase().includes(termo))
    .sort((a, b) => ordem(a) - ordem(b) || nomeDe(a).localeCompare(nomeDe(b), 'pt-BR'));
  if (!ids.length) return lista.appendChild(elem('p', 'fix-vazio', 'Ninguém com esse nome.'));
  for (const id of ids) {
    const p = perfis.get(id) || { apelido: '?', cor: '#555' };
    const linha = elem('div', 'cg-membro' + (membroAberto === id ? ' aberto' : ''));
    const topo = elem('div', 'cg-membro-topo');
    const av = criarAvatar(id, p.apelido, p.cor, 34);
    delete av.dataset.av;
    const info = elem('div', 'cg-membro-info');
    const nome = elem('div', 'cg-membro-nome');
    const n = elem('b', '', p.apelido);
    n.style.color = p.cor;
    nome.appendChild(n);
    if (id === eu?.id) nome.append(elem('span', 'cg-voce', 'você'));
    if (id === comunidade.dono) { const c = elem('span', 'tag-dono'); c.innerHTML = ic('crown', 13); c.title = 'Dono da comunidade'; nome.appendChild(c); }
    const pills = elem('div', 'cg-pills');
    for (const c of cargosDe(id)) {
      const pill = elem('span', 'cargo-tag', c.nome);
      pill.style.setProperty('--cor', c.cor);
      pills.appendChild(pill);
    }
    info.append(nome, pills);
    topo.append(av, info);
    if (dono && temV13 && cargos.length) {
      const b = elem('button', 'btn cg-mini');
      b.type = 'button';
      b.innerHTML = ic('shield', 14);
      b.append(membroAberto === id ? 'Fechar' : 'Cargos');
      b.onclick = () => { membroAberto = membroAberto === id ? null : id; renderListaMembros(lista); };
      topo.appendChild(b);
    }
    if (podeExpulsar(id)) {
      const k = elem('button', 'btn cg-mini perigo');
      k.type = 'button';
      k.textContent = 'Expulsar';
      k.onclick = () => expulsarMembro(id);
      topo.appendChild(k);
    }
    linha.appendChild(topo);
    if (membroAberto === id && dono) {
      const chips = elem('div', 'cg-chips');
      for (const c of cargos) {
        const tem = cargosMembros.some(x => x.user_id === id && x.cargo_id === c.id);
        const chip = elem('button', 'cg-chip' + (tem ? ' on' : ''));
        chip.type = 'button';
        chip.style.setProperty('--cor', c.cor);
        chip.innerHTML = ic(tem ? 'check' : 'plus', 13);
        chip.append(c.nome);
        chip.onclick = async () => { chip.disabled = true; await darCargo(id, c.id, !tem); };
        chips.appendChild(chip);
      }
      linha.appendChild(chips);
    }
    lista.appendChild(linha);
  }
}

async function darCargo(userId, cargoId, dar) {
  const com = comunidade;
  if (!com || !souDono()) return;
  const r = dar
    ? await sb.from('cargos_membros').insert({ sala_id: com.id, cargo_id: cargoId, user_id: userId })
    : await sb.from('cargos_membros').delete().eq('cargo_id', cargoId).eq('user_id', userId);
  if (r.error && !/duplicate/i.test(r.error.message)) toast('Não deu pra mudar o cargo: ' + r.error.message, 5000);
  avisarCargos();
  await carregarCargos();
}

async function expulsarMembro(id) {
  const com = comunidade;
  if (!com || !podeExpulsar(id)) return;
  const nome = perfis.get(id)?.apelido || 'essa pessoa';
  const ok = await confirmar(`Expulsar ${nome}?`, `${nome} sai de "${com.nome}" e perde os cargos. Dá pra voltar com o código de convite.`, 'Expulsar');
  if (!ok) return;
  const { data, error } = await sb.from('salas_membros').delete().eq('sala_id', com.id).eq('user_id', id).select('user_id');
  if (error || !data?.length) return toast('Não deu pra expulsar' + (error ? ': ' + error.message : ' (sem permissão).'), 5000);
  canal?.send({ type: 'broadcast', event: 'expulso', payload: { user: id } });
  avisarCargos();
  membrosLista = membrosLista?.filter(x => x !== id) || null;
  membrosPorCom.delete(com.id);
  toast(`${nome} foi expulso da comunidade.`, 3000);
  await carregarCargos();
  if ($('dlgCargos').open) renderCargosDlg();
}

// recebi o aviso de expulsão: confere no banco antes de acreditar
async function talvezExpulso(comId, ch) {
  await carregarComunidades();
  if (comunidades.some(x => x.id === comId)) return;
  if (canalVoz === ch) sairDaVoz({ navegar: false });
  if (canal === ch) {
    if ($('dlgCargos').open) $('dlgCargos').close();
    await sairDaComunidade();
    telaInicio();
  }
  toast('Você foi removido de uma comunidade.', 6000);
}

function renderAbaCargos(box) {
  const topo = elem('div', 'cg-cargos-topo');
  topo.append(elem('p', 'cg-dica', 'Cargos dão permissões pra galera ajudar a cuidar da comunidade. Só você, o dono, mexe neles. O primeiro da lista aparece ao lado do nome no chat.'));
  const novo = elem('button', 'btn primario cg-novo');
  novo.type = 'button';
  novo.innerHTML = ic('plus', 15);
  novo.append('Criar cargo');
  novo.disabled = !temV13 || cargos.length >= MAX_CARGOS;
  novo.onclick = criarCargo;
  topo.appendChild(novo);
  box.appendChild(topo);
  const lista = elem('div', 'cg-lista');
  box.appendChild(lista);
  if (temV13 && !cargos.length) lista.appendChild(elem('p', 'fix-vazio', 'Nenhum cargo ainda. Crie um, por exemplo "Moderador".'));
  cargos.forEach((c, i) => {
    const aberto = cargoAberto === c.id;
    const card = elem('div', 'cg-cargo' + (aberto ? ' aberto' : ''));
    const cab = elem('button', 'cg-cargo-cab');
    cab.type = 'button';
    const ponto = elem('span', 'cg-ponto');
    ponto.style.background = c.cor;
    const qtd = cargosMembros.filter(x => x.cargo_id === c.id).length;
    const resumo = c.permissoes.length ? PERMISSOES.filter(p => c.permissoes.includes(p[0])).map(p => p[1]).join(' · ') : 'Sem permissões';
    const txt = elem('span', 'cg-cargo-txt');
    txt.append(elem('b', '', c.nome), elem('small', '', `${qtd} membro${qtd === 1 ? '' : 's'} · ${resumo}`));
    cab.append(ponto, txt);
    cab.insertAdjacentHTML('beforeend', ic(aberto ? 'chevronUp' : 'chevronDown', 16));
    cab.onclick = () => {
      cargoAberto = aberto ? null : c.id;
      rascunho = aberto ? null : { nome: c.nome, cor: c.cor, permissoes: new Set(c.permissoes) };
      renderCargosDlg();
    };
    card.appendChild(cab);
    if (aberto && rascunho) card.appendChild(editorCargo(c, i));
    lista.appendChild(card);
  });
}

function editorCargo(c, i) {
  const ed = elem('div', 'cg-editor');
  const lNome = elem('label', 'cg-campo');
  lNome.append(elem('span', '', 'Nome'));
  const inNome = elem('input');
  inNome.maxLength = 24;
  inNome.value = rascunho.nome;
  inNome.oninput = () => { rascunho.nome = inNome.value; };
  lNome.appendChild(inNome);
  const lCor = elem('div', 'cg-campo');
  lCor.append(elem('span', '', 'Cor'));
  const cores = elem('div', 'cg-cores');
  for (const cor of PALETA_CARGOS) {
    const b = elem('button', 'cg-cor' + (rascunho.cor.toLowerCase() === cor ? ' on' : ''));
    b.type = 'button';
    b.style.background = cor;
    b.title = cor;
    b.onclick = () => { rascunho.cor = cor; cores.querySelectorAll('.cg-cor').forEach(x => x.classList.toggle('on', x === b)); };
    cores.appendChild(b);
  }
  lCor.appendChild(cores);
  const perms = elem('div', 'cg-perms');
  for (const [k, titulo, desc] of PERMISSOES) {
    const l = elem('label', 'cg-perm');
    const t = elem('span', 'cg-perm-txt');
    t.append(elem('b', '', titulo), elem('small', '', desc));
    const chk = elem('input');
    chk.type = 'checkbox';
    chk.checked = rascunho.permissoes.has(k);
    chk.onchange = () => { chk.checked ? rascunho.permissoes.add(k) : rascunho.permissoes.delete(k); };
    l.append(t, chk);
    perms.appendChild(l);
  }
  const botoes = elem('div', 'cg-botoes');
  const subir = elem('button', 'btn cg-mini');
  subir.type = 'button';
  subir.innerHTML = ic('chevronUp', 14);
  subir.append('Subir');
  subir.title = 'Subir na lista (o de cima aparece no chat)';
  subir.disabled = i === 0;
  subir.onclick = () => moverCargo(i, -1);
  const apagar = elem('button', 'btn cg-mini perigo', 'Apagar cargo');
  apagar.type = 'button';
  apagar.onclick = () => apagarCargo(c);
  const salvar = elem('button', 'btn primario', 'Salvar');
  salvar.type = 'button';
  salvar.onclick = () => salvarCargo(c, salvar);
  botoes.append(subir, apagar, elem('span', 'espaco'), salvar);
  ed.append(lNome, lCor, elem('div', 'cg-rotulo', 'Permissões'), perms, botoes);
  return ed;
}

async function criarCargo() {
  const com = comunidade;
  if (!com || !souDono() || cargos.length >= MAX_CARGOS) return;
  const posicao = cargos.reduce((m, c) => Math.max(m, c.posicao), -1) + 1;
  const { data, error } = await sb.from('cargos')
    .insert({ sala_id: com.id, nome: 'Novo cargo', cor: PALETA_CARGOS[cargos.length % PALETA_CARGOS.length], posicao, permissoes: [] })
    .select('id, nome, cor, posicao, permissoes').single();
  if (error) {
    if (/relation|schema cache/i.test(error.message)) { temV13 = false; renderCargosDlg(); return; }
    return toast('Não deu pra criar o cargo: ' + error.message, 5000);
  }
  cargos.push({ ...data, permissoes: data.permissoes || [] });
  cargoAberto = data.id;
  rascunho = { nome: data.nome, cor: data.cor, permissoes: new Set() };
  avisarCargos();
  renderCargosDlg();
  setTimeout(() => { const i = document.querySelector('#cgConteudo .cg-editor input'); i?.focus(); i?.select(); }, 0);
}

async function salvarCargo(c, btn) {
  const nome = rascunho.nome.trim().slice(0, 24);
  if (!nome) return toast('Dê um nome pro cargo.', 3000);
  btn.disabled = true;
  const { data, error } = await sb.from('cargos')
    .update({ nome, cor: rascunho.cor, permissoes: PERMISSOES.map(p => p[0]).filter(k => rascunho.permissoes.has(k)) })
    .eq('id', c.id).select('id');
  btn.disabled = false;
  if (error || !data?.length) return toast('Não deu pra salvar' + (error ? ': ' + error.message : '.'), 5000);
  cargoAberto = null;
  rascunho = null;
  avisarCargos();
  toast(`Cargo "${nome}" salvo.`, 2500);
  await carregarCargos();
}

async function apagarCargo(c) {
  const qtd = cargosMembros.filter(x => x.cargo_id === c.id).length;
  const ok = await confirmar(`Apagar o cargo "${c.nome}"?`, qtd ? `${qtd} membro${qtd > 1 ? 's perdem' : ' perde'} esse cargo e as permissões dele.` : 'Ninguém tem esse cargo agora.', 'Apagar cargo');
  if (!ok) return;
  const { error } = await sb.from('cargos').delete().eq('id', c.id);
  if (error) return toast('Não deu pra apagar: ' + error.message, 5000);
  cargoAberto = null;
  rascunho = null;
  avisarCargos();
  await carregarCargos();
}

async function moverCargo(i, dir) {
  const a = cargos[i], b = cargos[i + dir];
  if (!a || !b) return;
  // troca as posições (e garante que fiquem diferentes)
  const pa = b.posicao === a.posicao ? a.posicao + dir : b.posicao, pb = a.posicao;
  const [r1, r2] = await Promise.all([
    sb.from('cargos').update({ posicao: pa }).eq('id', a.id),
    sb.from('cargos').update({ posicao: pb }).eq('id', b.id),
  ]);
  if (r1.error || r2.error) return toast('Não deu pra mover: ' + (r1.error || r2.error).message, 5000);
  avisarCargos();
  await carregarCargos();
}

/* =====================================================================
   BUSCAR MENSAGENS
   Procura no texto das mensagens da comunidade aberta (ou da DM). As regras do banco
   já garantem que só vem o que a pessoa pode ler. "de:nome" filtra por quem mandou.
   ===================================================================== */
const POR_PAGINA = 25;
let busca = null; // { termo, de, ids, lista, total, carregando }

function limparBusca() {
  busca = null;
  $('buscaMsg').value = '';
  $('popBusca').hidden = true;
  $('buscaTopo').classList.remove('com-texto');
}

function lerBusca(txt) {
  const nomes = [];
  const termo = txt.replace(/(?:^|\s)de:@?(\S+)/gi, (_, n) => { nomes.push(n.toLowerCase()); return ' '; })
    .replace(/\s+/g, ' ').trim();
  return { termo, nomes };
}

async function buscarMensagens(mais = false) {
  if (!comunidade) return;
  const txt = $('buscaMsg').value.trim();
  if (!mais) {
    const { termo, nomes } = lerBusca(txt);
    if (termo.length < 2 && !nomes.length) return renderBusca(termo ? 'Digite pelo menos 2 letras.' : null);
    let ids = null;
    if (nomes.length) {
      const membrosIds = await membrosDaComunidade();
      ids = membrosIds.filter(id => nomes.some(n => (perfis.get(id)?.apelido || '').toLowerCase().includes(n)));
      if (!ids.length) return renderBusca(`Ninguém chamado "${nomes.join('", "')}" por aqui.`);
    }
    busca = { txt, termo, ids, com: comunidade.id, lista: [], total: 0 };
  }
  const b = busca;
  if (!b || b.carregando) return;
  b.carregando = true;
  if (!mais) renderBusca('Buscando…');
  let q = sb.from('mensagens').select(camposMsg() + ', canal_id', { count: 'exact' })
    .eq('sala_id', b.com);
  // registros de call (§call …) não entram; mensagem só com imagem (texto vazio) entra no de:nome
  q = b.termo ? q.not('texto', 'like', MARCA_CALL + '%') : q.or(`texto.is.null,texto.not.like."${MARCA_CALL}*"`);
  if (b.termo) q = q.ilike('texto', '%' + b.termo.replace(/[\\%_]/g, c => '\\' + c) + '%');
  if (b.ids) q = q.in('user_id', b.ids);
  const { data, error, count } = await q.order('criado_em', { ascending: false })
    .range(b.lista.length, b.lista.length + POR_PAGINA - 1);
  b.carregando = false;
  if (busca !== b) return;
  if (error) return renderBusca('Não deu pra buscar: ' + error.message);
  await garantirPerfis(data.flatMap(m => [m.user_id, ...idsMencionados(m.texto)]));
  if (busca !== b) return;
  b.lista.push(...data);
  b.total = count ?? b.lista.length;
  renderBusca();
}

function renderBusca(aviso) {
  const pop = $('popBusca');
  pop.innerHTML = '';
  const cab = elem('div', 'busca-cab');
  const lista = elem('div', 'busca-lista');
  pop.append(cab, lista);
  if (aviso !== undefined || !busca) {
    busca = aviso === 'Buscando…' ? busca : null;
    cab.textContent = 'Buscar mensagens';
    lista.appendChild(elem('p', 'fix-vazio', aviso || 'Digite o que procura e aperte Enter. Use de:nome pra ver só as mensagens de alguém.'));
    mostrarPopBusca();
    return;
  }
  const n = busca.total;
  cab.textContent = n ? `${n} resultado${n > 1 ? 's' : ''}` : 'Nenhum resultado';
  if (!n) lista.appendChild(elem('p', 'fix-vazio', 'Nada encontrado. Tente outra palavra.'));
  let canalAnt = null;
  for (const m of busca.lista) {
    const c = canais.find(x => x.id === m.canal_id);
    if (!comunidade?.dm && m.canal_id !== canalAnt) {
      canalAnt = m.canal_id;
      const g = elem('div', 'busca-canal');
      g.innerHTML = ic(c?.tipo === 'voz' ? 'volume2' : 'hash', 13);
      g.append(c?.nome || 'canal apagado');
      lista.appendChild(g);
    }
    const p = perfis.get(m.user_id) || { apelido: '?', cor: '#555' };
    const it = elem('div', 'fix-item');
    const av = criarAvatar(m.user_id, p.apelido, p.cor, 28);
    delete av.dataset.av;
    const corpo = elem('div', 'fix-corpo');
    const topo = elem('div', 'fix-topo');
    const nome = elem('b', '', p.apelido);
    nome.style.color = p.cor;
    const d = new Date(m.criado_em);
    topo.append(nome, elem('span', 'hora', d.toLocaleDateString('pt-BR') + ' ' + hora(m.criado_em)));
    corpo.appendChild(topo);
    const t = textoPlano(m.texto).trim();
    if (t) corpo.appendChild(destacar(elem('div', 'fix-txt'), trechoCom(t, busca.termo), busca.termo));
    if (m.anexo_url && anexoValido(m.anexo_url)) corpo.appendChild(elem('div', 'fix-anexo', '📷 Imagem'));
    it.append(av, corpo);
    it.title = 'Ir pra mensagem';
    it.onclick = () => irParaResultado(m);
    lista.appendChild(it);
  }
  if (busca.lista.length < n) {
    const mais = elem('button', 'busca-mais', 'Mostrar mais');
    mais.onclick = () => { mais.disabled = true; mais.textContent = 'Carregando…'; buscarMensagens(true); };
    lista.appendChild(mais);
  }
  mostrarPopBusca();
}

// texto longo: começa um pouco antes do que foi achado
function trechoCom(t, termo) {
  const i = termo ? t.toLowerCase().indexOf(termo.toLowerCase()) : -1;
  return i > 80 ? '…' + t.slice(i - 60) : t;
}
// marca o termo achado (sem innerHTML: o texto é de outra pessoa)
function destacar(el, t, termo) {
  if (!termo) { el.textContent = t; return el; }
  const baixo = t.toLowerCase(), alvo = termo.toLowerCase();
  let i = 0;
  for (let j; (j = baixo.indexOf(alvo, i)) !== -1; i = j + alvo.length) {
    el.append(t.slice(i, j), elem('mark', '', t.slice(j, j + alvo.length)));
  }
  el.append(t.slice(i));
  return el;
}

function mostrarPopBusca() {
  const pop = $('popBusca');
  const r = $('buscaTopo').getBoundingClientRect();
  pop.hidden = false;
  pop.style.top = r.bottom + 6 + 'px';
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + 'px';
}

async function irParaResultado(m) {
  const c = canais.find(x => x.id === m.canal_id);
  if (!c) return toast('Esse canal não existe mais.', 3000);
  if (c.tipo === 'voz' && vozId !== c.id) return toast(`Essa mensagem está no chat do canal de voz ${c.nome}. Entre na call pra ver.`, 4500);
  $('popBusca').hidden = true;
  if (chatCanalId !== c.id) await selecionarCanal(c.id);
  if (chatCanalId === c.id) irParaMsgNaTela(m.id, m);
}

// mostra o trecho da conversa em volta de uma mensagem antiga
async function carregarContexto(alvo) {
  const c = chatCanal, canalId = chatCanalId;
  if (!c) return false;
  const base = () => sb.from('mensagens').select(camposMsg()).eq('canal_id', canalId);
  const [antes, depois] = await Promise.all([
    base().lt('criado_em', alvo.criado_em).order('criado_em', { ascending: false }).limit(30),
    base().gte('criado_em', alvo.criado_em).order('criado_em', { ascending: true }).limit(40),
  ]);
  if (chatCanalId !== canalId) return false;
  if (antes.error || depois.error) { toast('Não deu pra carregar: ' + (antes.error || depois.error).message, 4000); return false; }
  const lista = [...antes.data.reverse(), ...depois.data];
  await prepararMensagens(lista);
  if (chatCanalId !== canalId) return false;
  $('mensagens').innerHTML = '';
  cacheMsgs.clear();
  reacoesMsg.clear();
  ultimaMsg = null;
  lista.forEach(adicionarMensagem);
  carregarReacoes(lista.map(x => x.id));
  // veio tudo até o fim? então já é o presente
  vendoAntigas = depois.data.length >= 40;
  $('vendoAntigasTxt').textContent = 'Você está vendo mensagens antigas';
  $('vendoAntigas').hidden = !vendoAntigas;
  return true;
}

async function voltarAoPresente() {
  const c = chatCanal;
  if (!c) return;
  vendoAntigas = false;
  $('vendoAntigas').hidden = true;
  $('mensagens').innerHTML = '';
  cacheMsgs.clear();
  reacoesMsg.clear();
  ultimaMsg = null;
  await carregarMensagens(c);
}
$('vendoAntigasBtn').onclick = voltarAoPresente;

$('buscaMsg').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); buscarMensagens(); }
  if (e.key === 'Escape') { e.stopPropagation(); limparBusca(); e.target.blur(); }
});
let esperaBusca = null;
$('buscaMsg').addEventListener('input', () => {
  $('buscaTopo').classList.toggle('com-texto', !!$('buscaMsg').value);
  clearTimeout(esperaBusca);
  if (!$('buscaMsg').value.trim()) { busca = null; $('popBusca').hidden = true; return; }
  esperaBusca = setTimeout(() => buscarMensagens(), 450);
});
$('buscaMsg').addEventListener('focus', () => { if (busca && $('buscaMsg').value.trim()) renderBusca(); });
$('buscaLimpar').onclick = () => { limparBusca(); $('buscaMsg').focus(); };
// Ctrl+F: busca na comunidade aberta
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && comunidade && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    $('buscaMsg').focus();
    $('buscaMsg').select();
  }
});

/* ---------- mencionar (@) ---------- */
const mencoesDigitadas = new Map(); // "@Apelido" -> id (o que foi escolhido na lista)
const membrosPorCom = new Map();    // comunidade -> Promise<[ids]>
let mencaoSel = 0, mencaoOpcoes = [];

function membrosDaComunidade() {
  const id = comunidade?.id;
  if (!id) return Promise.resolve([]);
  if (!membrosPorCom.has(id)) {
    membrosPorCom.set(id, sb.from('salas_membros').select('user_id').eq('sala_id', id).then(async ({ data }) => {
      const ids = (data || []).map(r => r.user_id);
      await garantirPerfis(ids);
      return ids;
    }));
  }
  return membrosPorCom.get(id);
}

// troca os @Apelido escolhidos (e @todos) por <@id>
function converterMencoes(texto) {
  let t = texto;
  const nomes = [...mencoesDigitadas.keys()].sort((a, b) => b.length - a.length);
  for (const n of nomes) t = t.split(n).join(`<@${mencoesDigitadas.get(n)}>`);
  t = t.replace(/(^|\s)@todos(?=$|[\s.,!?:;])/gi, '$1<@todos>');
  mencoesDigitadas.clear();
  return t;
}

function fecharMencoes() {
  mencaoOpcoes = [];
  $('mencoesBox').hidden = true;
}

async function atualizarMencoes() {
  const input = $('inputChat');
  const antes = input.value.slice(0, input.selectionStart);
  const m = /(^|\s)@([^\s@]{0,24})$/.exec(antes);
  if (!m || !comunidade) return fecharMencoes();
  const q = m[2].toLowerCase();
  const ids = await membrosDaComunidade();
  const opcoes = ids.filter(id => id !== eu?.id)
    .map(id => ({ id, ...perfis.get(id) }))
    .filter(p => p.apelido && p.apelido.toLowerCase().includes(q))
    .sort((a, b) => a.apelido.toLowerCase().indexOf(q) - b.apelido.toLowerCase().indexOf(q))
    .slice(0, 6);
  if ('todos'.startsWith(q)) opcoes.push({ id: 'todos', apelido: 'todos' });
  if (!opcoes.length) return fecharMencoes();
  mencaoOpcoes = opcoes;
  mencaoSel = Math.min(mencaoSel, opcoes.length - 1);
  const box = $('mencoesBox');
  box.innerHTML = '';
  box.appendChild(elem('div', 'mb-topo', 'Mencionar'));
  opcoes.forEach((p, i) => {
    const b = elem('button', 'mb-item' + (i === mencaoSel ? ' sel' : ''));
    b.type = 'button';
    if (p.id === 'todos') {
      const t = elem('span', 'mb-todos'); t.innerHTML = ic('atSign', 14);
      b.append(t, elem('span', '', '@todos'), elem('small', '', 'avisa todo mundo'));
    } else {
      const av = criarAvatar(p.id, p.apelido, p.cor, 24);
      delete av.dataset.av;
      b.append(av, elem('span', '', p.apelido));
    }
    b.onmousedown = e => { e.preventDefault(); escolherMencao(i); };
    box.appendChild(b);
  });
  box.hidden = false;
}

function escolherMencao(i) {
  const p = mencaoOpcoes[i];
  if (!p) return;
  const input = $('inputChat');
  const pos = input.selectionStart;
  const antes = input.value.slice(0, pos).replace(/@([^\s@]{0,24})$/, '');
  const nome = '@' + p.apelido;
  if (p.id !== 'todos') mencoesDigitadas.set(nome, p.id);
  input.value = antes + nome + ' ' + input.value.slice(pos);
  const c = (antes + nome + ' ').length;
  input.setSelectionRange(c, c);
  fecharMencoes();
  input.focus();
}

$('inputChat').addEventListener('input', () => { mencaoSel = 0; atualizarMencoes(); avisarDigitando(); });
$('inputChat').addEventListener('blur', () => setTimeout(fecharMencoes, 150));
$('inputChat').addEventListener('keydown', e => {
  // navegação na lista de menções
  if (mencaoOpcoes.length && !$('mencoesBox').hidden) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      mencaoSel = (mencaoSel + (e.key === 'ArrowDown' ? 1 : -1) + mencaoOpcoes.length) % mencaoOpcoes.length;
      atualizarMencoes();
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); escolherMencao(mencaoSel); return; }
    if (e.key === 'Escape') { e.preventDefault(); fecharMencoes(); return; }
  }
  // Esc cancela a resposta · ↑ com o campo vazio edita a última mensagem minha
  if (e.key === 'Escape' && respondendo) { e.preventDefault(); cancelarResposta(); return; }
  if (e.key === 'ArrowUp' && !$('inputChat').value && !resultadosAbertos.resMusica) {
    const minhas = [...cacheMsgs.values()].filter(m => m.user_id === eu?.id && m.texto && !m.texto.startsWith(MARCA_CALL));
    const ultima = minhas.sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em))[0];
    if (ultima) { e.preventDefault(); iniciarEdicao(ultima.id); }
  }
}, true);

$('formChat').onsubmit = async e => {
  e.preventDefault();
  const input = $('inputChat');
  const texto = input.value.trim();
  if (texto && !texto.startsWith('/')) ultimoAvisoDigitando = 0; // a mensagem chegando já esconde o "digitando…"
  if (comunidade?.dm) { const u = guardado.ler('dmUltima', {}); u[comunidade.id] = Date.now(); guardado.salvar('dmUltima', u); renderListaInicio(); }
  if ((!texto && !anexoPendente) || !comunidade || !chatCanalId || enviandoAnexo) return;
  // escolhendo uma das opções da busca de música
  if (/^[1-5]$/.test(texto) && resultadosAbertos.resMusica && !anexoPendente) {
    input.value = '';
    escolherResultado('resMusica', +texto - 1);
    return;
  }
  // /m nome da música (ou link) -> toca na call · /v nome do vídeo -> passa no telão
  const cmd = /^\/(m|musica|música|play|p|v|video|vídeo|assistir)(\s+([\s\S]*))?$/i.exec(texto);
  if (cmd && !anexoPendente) {
    const telao = /^(v|video|vídeo|assistir)$/i.test(cmd[1]);
    const q = (cmd[3] || '').trim();
    if (!q) return toast(telao ? 'Use: /v nome do vídeo (ou um link do YouTube).' : 'Use: /m nome da música (ou um link do YouTube).', 3500);
    input.value = '';
    const video = idDoYoutube(q);
    if (video) { fecharResultados('resMusica'); return adicionarMusica(video, null, { telao }); }
    return mostrarResultados('resMusica', q, { telao });
  }
  if (anexoPendente) return enviarComImagem(converterMencoes(texto));
  input.value = '';
  const resp = respondendo;
  cancelarResposta();
  fecharMencoes();
  const final = converterMencoes(texto);
  const linha = { sala_id: comunidade.id, canal_id: chatCanalId, user_id: eu.id, texto: final };
  if (resp && temV8) linha.responde_a = resp.id;
  const { error } = await sb.from('mensagens').insert(linha);
  if (error) { toast('Mensagem não enviada: ' + error.message); input.value = texto; if (resp) responder(resp); }
};

function adicionarRegistroCall(msg) {
  let d;
  try { d = JSON.parse(msg.texto.slice(MARCA_CALL.length)); } catch { return; }
  const box = $('mensagens');
  const colado = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const el = elem('div', 'msg-sistema' + (d.e === 'fim' ? ' fim' : ''));
  el.dataset.msg = msg.id;
  el.title = new Date(msg.criado_em).toLocaleString('pt-BR');
  const icone = elem('span', 'ms-ic');
  icone.innerHTML = ic(d.e === 'fim' ? 'phoneOff' : 'logout', 14);
  const txt = elem('span');
  if (d.e === 'fim') {
    txt.append('Chamada encerrada');
    if (d.dur) txt.append(' · durou ', elem('b', '', duracao(+d.dur)));
  } else {
    const nome = perfis.get(d.u)?.apelido || String(d.n || 'Alguém').slice(0, 40);
    txt.append(elem('b', '', nome), ' saiu da call');
    if (d.dur) txt.append(' · ficou ', elem('b', '', duracao(+d.dur)));
  }
  txt.append(elem('span', 'hora', hora(msg.criado_em)));
  el.append(icone, txt);
  box.appendChild(el);
  ultimaMsg = null; // a próxima mensagem volta a mostrar nome e avatar
  if (colado) box.scrollTop = box.scrollHeight;
}

/* ---------- apagar mensagem ---------- */
async function apagarMensagem(msg, semPerguntar = false) {
  if (!semPerguntar) {
    const alheia = msg.user_id !== eu.id;
    const ok = await confirmar('Apagar mensagem?',
      (alheia ? `Mensagem de ${perfis.get(msg.user_id)?.apelido || 'outra pessoa'}. ` : '') +
      'Ela some pra todo mundo' + (msg.anexo_url ? ', junto com a imagem' : '') + '. Não dá pra desfazer.', 'Apagar');
    if (!ok) return;
  }
  const { data, error } = await sb.from('mensagens').delete().eq('id', msg.id).select('id');
  if (error) return toast('Não deu pra apagar: ' + error.message, 5000);
  if (!data?.length) return toast('Não deu pra apagar. Falta rodar o atualizacao-v7.sql no Supabase.', 7000);
  removerMensagemDaTela(msg.id);
  canalChat?.send({ type: 'broadcast', event: 'apagou', payload: { id: msg.id } });
  if (msg.anexo_url && anexoValido(msg.anexo_url)) {
    sb.storage.from('anexos').remove([decodeURIComponent(msg.anexo_url.slice(PREFIXO_ANEXOS.length))]);
  }
}

function removerMensagemDaTela(id) {
  cacheMsgs.delete(id);
  if (fixadas.delete(id)) { $('btnFixadas').classList.toggle('tem', fixadas.size > 0); if (!$('popFixadas').hidden) renderFixadas(); }
  reacoesMsg.delete(id);
  document.querySelectorAll(`[data-resp="${CSS.escape(String(id))}"]`).forEach(c => c.replaceWith(criarCitacao(id)));
  if (respondendo?.id === id) cancelarResposta();
  const box = $('mensagens');
  const el = box.querySelector(`[data-msg="${CSS.escape(String(id))}"]`);
  if (!el) return;
  // se era a primeira de um grupo, a próxima vira a primeira (mostra nome e avatar)
  const prox = el.nextElementSibling;
  if (!el.classList.contains('continua') && prox?.classList.contains('continua')) prox.classList.remove('continua');
  el.remove();
  const ult = [...box.querySelectorAll('.mensagem')].pop();
  ultimaMsg = ult ? { user: ult.dataset.user, t: +ult.dataset.t } : null;
}

/* ---------- links clicáveis ---------- */
const RE_LINK = /\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+\.[^\s<>"']+/gi;

// tira pontuação do fim que quase nunca faz parte do link ("veja https://x.com/a." / "(https://x.com)")
function aparar(url) {
  let u = url;
  while (/[.,;:!?'")\]]$/.test(u)) {
    if (u.endsWith(')') && (u.match(/\(/g) || []).length >= (u.match(/\)/g) || []).length) break;
    u = u.slice(0, -1);
  }
  return u;
}
const hrefDe = u => (/^https?:\/\//i.test(u) ? u : 'https://' + u);

function linkificar(texto) {
  const frag = document.createDocumentFragment();
  let ult = 0;
  for (const m of texto.matchAll(RE_LINK)) {
    const url = aparar(m[0]);
    if (m.index > ult) frag.append(texto.slice(ult, m.index));
    const a = document.createElement('a');
    a.href = hrefDe(url);
    a.target = '_blank';
    a.rel = 'noopener noreferrer nofollow';
    a.textContent = url;
    frag.append(a);
    ult = m.index + url.length;
  }
  if (ult < texto.length) frag.append(texto.slice(ult));
  return frag;
}
const linksDe = texto => [...new Set([...texto.matchAll(RE_LINK)].map(m => hrefDe(aparar(m[0]))))];

/* ---------- prévia de link (função /api/previa na Vercel) ---------- */
const previas = new Map(); // url -> Promise com os dados

function buscarPrevia(url) {
  if (!previas.has(url)) {
    previas.set(url, fetch('/api/previa?url=' + encodeURIComponent(url))
      .then(r => (r.ok ? r.json() : null))
      .then(d => (d && !d.erro && (d.titulo || d.imagem) ? d : null))
      .catch(() => null));
  }
  return previas.get(url);
}

const https = u => typeof u === 'string' && /^https:\/\//i.test(u) && !/["'\\\s]/.test(u);

async function adicionarPrevia(corpo, url) {
  const d = await buscarPrevia(url);
  if (!d || !corpo.isConnected) return;
  const box = $('mensagens');
  const colado = box.scrollHeight - box.scrollTop - box.clientHeight < 80;

  // link direto de imagem: mostra a imagem
  if (d.tipo === 'imagem' && https(d.imagem)) {
    corpo.appendChild(criarAnexoImg({ anexo_url: d.imagem, anexo_nome: d.site, externo: true }));
  } else {
    const card = elem('div', 'previa' + (d.grande && d.imagem ? ' grande' : ''));
    if (/^#[0-9a-f]{3,8}$/i.test(d.cor || '')) card.style.borderLeftColor = d.cor;
    const texto = elem('div', 'previa-texto');
    const site = elem('div', 'previa-site');
    if (https(d.icone)) {
      const fav = document.createElement('img');
      fav.src = d.icone; fav.alt = ''; fav.referrerPolicy = 'no-referrer';
      fav.onerror = () => fav.remove();
      site.appendChild(fav);
    }
    site.append(d.site || '');
    texto.appendChild(site);
    if (d.titulo) {
      const t = elem('a', 'previa-titulo', d.titulo);
      t.href = hrefDe(d.url || url); t.target = '_blank'; t.rel = 'noopener noreferrer nofollow';
      texto.appendChild(t);
    }
    if (d.descricao) texto.appendChild(elem('div', 'previa-desc', d.descricao));
    card.appendChild(texto);
    if (https(d.imagem)) {
      const a = elem('a', 'previa-img');
      a.href = hrefDe(d.url || url); a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
      const img = document.createElement('img');
      img.src = d.imagem; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
      img.onerror = () => a.remove();
      a.appendChild(img);
      card.appendChild(a);
    }
    corpo.appendChild(card);
  }
  if (colado) box.scrollTop = box.scrollHeight;
}

/* ---------- imagens no chat (até 35 MB) ---------- */
const MAX_ANEXO = 35 * 1024 * 1024;
const PREFIXO_ANEXOS = SUPABASE_URL.replace(/\/$/, '') + '/storage/v1/object/public/anexos/';
const anexoValido = url => typeof url === 'string' && url.startsWith(PREFIXO_ANEXOS) && !/["'()\\\s]/.test(url);
const TIPOS_IMG = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'];
let anexoPendente = null;   // { arquivo, url (prévia local), largura, altura }
let enviandoAnexo = false;

const tamanhoLegivel = b => (b >= 1024 * 1024 ? (b / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

function criarAnexoImg(msg) {
  const b = elem('button', 'anexo-img');
  b.type = 'button';
  b.title = msg.anexo_nome || 'Imagem';
  const img = document.createElement('img');
  img.alt = msg.anexo_nome || '';
  img.loading = 'lazy';
  if (msg.externo) img.referrerPolicy = 'no-referrer';
  // reserva o espaço antes de carregar (o chat não "pula")
  if (msg.anexo_largura && msg.anexo_altura) { img.width = msg.anexo_largura; img.height = msg.anexo_altura; }
  img.src = msg.anexo_url;
  img.onload = () => { const box = $('mensagens'); if (box.scrollHeight - box.scrollTop - box.clientHeight < 400) box.scrollTop = box.scrollHeight; };
  img.onerror = () => { b.replaceWith(elem('div', 'txt', '(imagem indisponível)')); };
  b.appendChild(img);
  b.onclick = () => abrirVisor(msg.anexo_url, msg.anexo_nome);
  return b;
}

function abrirVisor(url, nome) {
  $('visorFoto').src = url;
  $('visorNome').textContent = nome || '';
  $('visorAbrir').href = url;
  $('visorImg').showModal();
}
$('visorFechar').onclick = () => $('visorImg').close();
$('visorImg').onclick = e => { if (e.target === $('visorImg')) $('visorImg').close(); };
$('visorImg').addEventListener('close', () => { $('visorFoto').src = ''; });

async function prepararAnexo(arquivo) {
  if (!arquivo) return;
  if (!temAnexos) return toast('Falta atualizar o banco: rode o arquivo atualizacao-v6.sql no Supabase.', 6000);
  if (!TIPOS_IMG.includes(arquivo.type)) return toast('Por enquanto dá pra mandar só imagens (PNG, JPG, WEBP, GIF, AVIF, BMP).', 5000);
  if (arquivo.size > MAX_ANEXO) return toast(`Imagem muito grande (${tamanhoLegivel(arquivo.size)}). O máximo é 35 MB.`, 5000);
  tirarAnexo();
  let largura = null, altura = null;
  try { const bmp = await createImageBitmap(arquivo); largura = bmp.width; altura = bmp.height; bmp.close?.(); } catch {}
  anexoPendente = { arquivo, url: URL.createObjectURL(arquivo), largura, altura };
  $('apThumb').style.backgroundImage = `url("${anexoPendente.url}")`;
  $('apNome').textContent = arquivo.name || 'imagem colada';
  $('apTam').textContent = tamanhoLegivel(arquivo.size) + (largura ? ` · ${largura}×${altura}` : '') + ' · Enter pra enviar';
  $('anexoPendente').hidden = false;
  $('inputChat').focus();
}

function tirarAnexo() {
  if (anexoPendente) URL.revokeObjectURL(anexoPendente.url);
  anexoPendente = null;
  $('anexoPendente').hidden = true;
}
$('apRemover').onclick = tirarAnexo;
$('btnAnexar').onclick = () => $('inputAnexo').click();
$('inputAnexo').onchange = () => { const f = $('inputAnexo').files[0]; $('inputAnexo').value = ''; prepararAnexo(f); };

$('inputChat').addEventListener('keydown', e => {
  if (!resultadosAbertos.resMusica) return;
  if (e.key === 'Escape') { e.preventDefault(); fecharResultados('resMusica'); return; }
  if (/^[1-5]$/.test(e.key) && !$('inputChat').value && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault();
    escolherResultado('resMusica', +e.key - 1);
  }
});

// colar imagem (Ctrl+V) no campo do chat
$('inputChat').addEventListener('paste', e => {
  const item = [...(e.clipboardData?.items || [])].find(i => i.kind === 'file' && i.type.startsWith('image/'));
  if (!item) return;
  e.preventDefault();
  const f = item.getAsFile();
  if (f && !f.name) Object.defineProperty(f, 'name', { value: 'imagem.' + (f.type.split('/')[1] || 'png') });
  prepararAnexo(f);
});

// arrastar e soltar imagem no chat
{
  const chat = $('chatCol');
  let cont = 0;
  const temArquivo = e => [...(e.dataTransfer?.types || [])].includes('Files');
  chat.addEventListener('dragenter', e => { if (!temArquivo(e)) return; e.preventDefault(); cont++; chat.classList.add('arrastando'); });
  chat.addEventListener('dragover', e => { if (temArquivo(e)) e.preventDefault(); });
  chat.addEventListener('dragleave', () => { if (--cont <= 0) { cont = 0; chat.classList.remove('arrastando'); } });
  chat.addEventListener('drop', e => {
    if (!temArquivo(e)) return;
    e.preventDefault(); cont = 0; chat.classList.remove('arrastando');
    prepararAnexo(e.dataTransfer.files[0]);
  });
}

async function enviarComImagem(texto) {
  const a = anexoPendente, salaId = comunidade.id, canalId = chatCanalId;
  enviandoAnexo = true;
  $('btnAnexar').disabled = true;
  toast(`Enviando imagem (${tamanhoLegivel(a.arquivo.size)})…`, 60000);
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp' })[a.arquivo.type];
  const caminho = `${salaId}/${canalId}/${crypto.randomUUID()}.${ext}`;
  try {
    const { error } = await sb.storage.from('anexos').upload(caminho, a.arquivo, { contentType: a.arquivo.type, cacheControl: '31536000', upsert: false });
    if (error) throw error;
    const url = sb.storage.from('anexos').getPublicUrl(caminho).data.publicUrl;
    const { error: e2 } = await sb.from('mensagens').insert({
      sala_id: salaId, canal_id: canalId, user_id: eu.id, texto,
      ...(respondendo && temV8 ? { responde_a: respondendo.id } : {}),
      anexo_url: url, anexo_nome: (a.arquivo.name || 'imagem').slice(0, 120), anexo_tipo: a.arquivo.type,
      anexo_tamanho: a.arquivo.size, anexo_largura: a.largura, anexo_altura: a.altura,
    });
    if (e2) { sb.storage.from('anexos').remove([caminho]); throw e2; }
    if (anexoPendente === a) tirarAnexo();
    cancelarResposta();
    if ($('inputChat').value.trim() === texto) $('inputChat').value = '';
    toast('Imagem enviada!', 1500);
  } catch (e) {
    const m = e?.message || String(e);
    toast(/bucket|not found|anexo/i.test(m)
      ? 'Falta atualizar o banco: rode o arquivo atualizacao-v6.sql no Supabase.'
      : /exceeded|too large|maximum/i.test(m) ? 'Imagem maior que o limite do servidor (35 MB).'
      : 'Não deu pra enviar a imagem: ' + m, 7000);
  } finally {
    enviandoAnexo = false;
    $('btnAnexar').disabled = false;
  }
}

// Apaga do Storage as imagens de um canal (pasta "<comunidade>/<canal>") ou da comunidade inteira
async function limparAnexos(pasta) {
  const st = sb.storage.from('anexos');
  const caminhos = [];
  const listar = async p => {
    for (let off = 0; ; off += 100) {
      const { data, error } = await st.list(p, { limit: 100, offset: off });
      if (error || !data?.length) return;
      for (const it of data) {
        if (it.id === null) await listar(p + '/' + it.name); // é uma pasta
        else caminhos.push(p + '/' + it.name);
      }
      if (data.length < 100) return;
    }
  };
  try {
    await listar(pasta);
    for (let i = 0; i < caminhos.length; i += 100) await st.remove(caminhos.slice(i, i + 100));
  } catch (e) { console.warn('limpar anexos', e); }
}

/* =====================================================================
   INÍCIO
   ===================================================================== */
atualizarBotoes();
if (SUPABASE_URL.includes('SEU-PROJETO') || SUPABASE_ANON_KEY.includes('COLE_AQUI')) {
  $('telaLogin').hidden = false;
  $('authMsg').className = 'msg erro';
  $('authMsg').textContent = 'Falta configurar: preencha SUPABASE_URL e SUPABASE_ANON_KEY no arquivo config.js.';
} else {
  const { data } = await sb.auth.getSession();
  if (!data.session) $('telaLogin').hidden = false;
  // com sessão, o onAuthStateChange abre o app
}
