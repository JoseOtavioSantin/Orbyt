import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, ICE_SERVERS, QUALIDADES } from './config.js';
import { ic, aplicarIcones } from './icones.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
aplicarIcones();
window.__ic = ic; // atalho usado onde 'ic' é nome de variável local

/* =====================================================================
   ESTADO
   ===================================================================== */
let eu = null;              // { id, apelido, cor }
let sala = null;            // sala aberta
let minhasSalas = [];       // salas da barra lateral
let canal = null;           // canal realtime da sala (presença + sinalização)
let canalChat = null;       // canal realtime do chat
let telaStream = null;
let micStream = null;
let micMutado = true;
let focoId = null;
let avisosAtivos = false;
let ultimaMsg = null;       // pra agrupar mensagens seguidas da mesma pessoa

const peers = new Map();
const membros = new Map();
const streamsRemotos = new Map();
const perfis = new Map();
const analisadores = new Map();
let audioCtx = null;

/* =====================================================================
   UTILITÁRIOS
   ===================================================================== */
function toast(texto, ms = 2600) {
  const t = $('toast');
  t.textContent = texto;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
const inicial = nome => (nome || '?').trim().charAt(0).toUpperCase();
const iniciaisSala = nome => (nome || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
function corDe(texto) {
  const cores = ['#5b8cff', '#f04461', '#23c55e', '#f5a623', '#a66bff', '#ff4fa3', '#1abc9c', '#e67e22'];
  let h = 0;
  for (const c of texto || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return cores[h % cores.length];
}
function criarAvatar(id, nome, cor, tamanho) {
  const a = document.createElement('span');
  a.className = 'avatar';
  a.dataset.av = id;
  a.style.background = cor || '#5b8cff';
  if (tamanho) { a.style.width = a.style.height = tamanho + 'px'; a.style.fontSize = Math.round(tamanho * .45) + 'px'; }
  a.textContent = inicial(nome);
  return a;
}
const hora = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const qualidadeAtual = () => QUALIDADES[$('selQualidade').value];
const telaPequena = () => matchMedia('(max-width: 1100px)').matches;

for (const [k, q] of Object.entries(QUALIDADES)) {
  const o = document.createElement('option');
  o.value = k; o.textContent = q.label;
  $('selQualidade').appendChild(o);
}
$('selQualidade').value = '1080p30';

document.addEventListener('click', () => audioCtx?.state === 'suspended' && audioCtx.resume());

/* ---------- janela de texto (substitui o prompt do navegador) ---------- */
function pedirTexto({ titulo, descricao = '', placeholder = '', valor = '', botao = 'Salvar', maiusculas = false, max = 40, validar }) {
  return new Promise(resolve => {
    const dlg = $('modal'), input = $('modalInput'), erro = $('modalErro');
    $('modalTitulo').textContent = titulo;
    $('modalDesc').textContent = descricao;
    $('modalDesc').hidden = !descricao;
    $('modalOk').textContent = botao;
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
      let v = input.value.trim();
      if (maiusculas) v = v.toUpperCase();
      const problema = validar ? validar(v) : (!v ? 'Preencha o campo.' : '');
      if (problema) { erro.textContent = problema; input.focus(); return; }
      fechar(v);
    };
    $('modalCancelar').onclick = () => fechar(null);
    dlg.onclose = () => fechar(null);
    dlg.showModal();
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}

/* =====================================================================
   LOGIN / CADASTRO
   ===================================================================== */
let modoAuth = 'entrar';
document.querySelectorAll('.aba').forEach(b => b.onclick = () => {
  modoAuth = b.dataset.aba;
  document.querySelectorAll('.aba').forEach(x => x.classList.toggle('ativa', x === b));
  const cad = modoAuth === 'cadastrar';
  $('campoApelido').hidden = !cad;
  $('authApelido').required = cad;
  $('btnAuth').textContent = cad ? 'Criar conta' : 'Entrar';
  $('authSenha').autocomplete = cad ? 'new-password' : 'current-password';
  $('authMsg').textContent = '';
});

$('formAuth').onsubmit = async e => {
  e.preventDefault();
  const msg = $('authMsg');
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

$('btnSair').onclick = async () => {
  if (!confirm('Sair da sua conta?')) return;
  await sairDaSala();
  sb.auth.signOut();
};

sb.auth.onAuthStateChange((_ev, session) => setTimeout(() => aoMudarSessao(session), 0));

async function aoMudarSessao(session) {
  if (!session) {
    await sairDaSala();
    eu = null;
    $('app').hidden = true;
    $('telaLogin').hidden = false;
    return;
  }
  if (eu?.id === session.user.id) return;

  const { data } = await sb.from('perfis').select('apelido, cor').eq('id', session.user.id).maybeSingle();
  eu = {
    id: session.user.id,
    apelido: data?.apelido || session.user.email.split('@')[0],
    cor: data?.cor || '#5b8cff',
  };
  perfis.set(eu.id, { apelido: eu.apelido, cor: eu.cor });
  atualizarMeuPerfil();

  $('telaLogin').hidden = true;
  $('app').hidden = false;
  await carregarSalas();

  const codigoUrl = new URLSearchParams(location.search).get('sala');
  if (codigoUrl) await entrarPorCodigo(codigoUrl);
  else telaInicio();
}

function atualizarMeuPerfil() {
  $('meuApelido').textContent = eu.apelido;
  $('bvNome').textContent = eu.apelido;
  const av = criarAvatar(eu.id, eu.apelido, eu.cor);
  av.id = 'meuAvatar';
  $('meuAvatar').replaceWith(av);
  atualizarStatus();
}

function atualizarStatus() {
  if (!eu) return;
  $('meuStatus').textContent = telaStream ? '🔴 compartilhando' : sala ? `em ${sala.nome}` : 'online';
}

/* ---------- trocar apelido ---------- */
$('btnPerfil').onclick = async () => {
  const novo = await pedirTexto({
    titulo: 'Seu apelido',
    descricao: 'É assim que os amigos te veem nas salas e no chat.',
    valor: eu.apelido, max: 24, botao: 'Salvar',
  });
  if (!novo || novo === eu.apelido) return;
  const { error } = await sb.from('perfis').update({ apelido: novo }).eq('id', eu.id);
  if (error) return toast('Não deu pra salvar: ' + error.message);
  eu.apelido = novo;
  perfis.set(eu.id, { apelido: novo, cor: eu.cor });
  atualizarMeuPerfil();
  renderMembros();
  publicarPresenca();
  toast('Apelido atualizado!');
};

/* =====================================================================
   SALAS (barra lateral)
   ===================================================================== */
async function carregarSalas() {
  const { data, error } = await sb.from('salas').select('*').order('criado_em', { ascending: true });
  if (error) { toast('Erro ao carregar salas: ' + error.message); return; }
  minhasSalas = data;
  renderRail();
}

function renderRail() {
  const rail = $('railSalas');
  rail.innerHTML = '';
  for (const s of minhasSalas) {
    const b = document.createElement('button');
    b.className = 'rail-btn' + (sala?.id === s.id ? ' ativo' : '');
    b.title = s.nome;
    b.textContent = iniciaisSala(s.nome);
    b.style.background = sala?.id === s.id ? corDe(s.id) : '';
    b.onmouseenter = () => (b.style.background = corDe(s.id));
    b.onmouseleave = () => (b.style.background = sala?.id === s.id ? corDe(s.id) : '');
    b.onclick = () => { if (sala?.id !== s.id) abrirSala(s); fecharMenuMobile(); };
    rail.appendChild(b);
  }
  $('btnInicio').classList.toggle('ativo', !sala);
}

// Sem ninguém transmitindo, o chat ocupa o centro; quando alguém compartilha, volta pra lateral
function moverChat(central) {
  const chat = $('chatCol'), app = $('app'), area = $('areaSala');
  const noCentro = chat.parentElement === area;
  if (central && !noCentro) area.insertBefore(chat, area.querySelector('.controles'));
  if (!central && noCentro) app.appendChild(chat);
  chat.classList.toggle('central', central);
  app.classList.toggle('chat-no-centro', central);
  $('palco').hidden = central;
  $('chatAviso').hidden = !central;
  $('btnChatToggle').hidden = central;
  if (central) app.classList.remove('chat-aberto');
  if (central !== noCentro) { const m = $('mensagens'); m.scrollTop = m.scrollHeight; }
}

async function telaInicio() {
  await sairDaSala();
  moverChat(false);
  history.replaceState(null, '', location.pathname);
  $('boasVindas').hidden = false;
  $('areaSala').hidden = true;
  $('painelSemSala').hidden = false;
  $('painelSala').hidden = true;
  $('btnRenomear').hidden = true;
  $('painelTitulo').textContent = 'Tela Compartilhada';
  $('topoTitulo').textContent = 'início';
  $('statusConexao').textContent = '';
  $('app').classList.add('sem-chat');
  renderRail();
  atualizarStatus();
}

$('btnInicio').onclick = () => { telaInicio(); fecharMenuMobile(); };
$('btnNovaSala').onclick = $('bvCriar').onclick = criarSala;
$('btnEntrarCodigo').onclick = $('bvEntrar').onclick = pedirCodigo;

async function criarSala() {
  const nome = await pedirTexto({
    titulo: 'Criar sala',
    descricao: 'Dê um nome pra sala. Dá pra trocar depois no ✏️.',
    placeholder: 'Ex.: Jogatina da galera',
    valor: `Sala do ${eu.apelido}`, max: 40, botao: 'Criar sala',
  });
  if (!nome) return;
  const { data, error } = await sb.rpc('criar_sala', { p_nome: nome });
  if (error) return toast('Erro ao criar sala: ' + error.message, 5000);
  const nova = Array.isArray(data) ? data[0] : data;
  await carregarSalas();
  abrirSala(nova);
  toast('Sala criada! Clique no código pra copiar o convite.');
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
  if (error) { toast('Sala não encontrada.'); telaInicio(); return; }
  const s = Array.isArray(data) ? data[0] : data;
  await carregarSalas();
  abrirSala(s);
}

/* ---------- renomear / sair / apagar ---------- */
$('btnRenomear').onclick = async () => {
  if (!sala) return;
  const nome = await pedirTexto({ titulo: 'Renomear sala', valor: sala.nome, max: 40, botao: 'Salvar' });
  if (!nome || nome === sala.nome) return;
  const { data, error } = await sb.from('salas').update({ nome }).eq('id', sala.id).select();
  if (error || !data?.length) return toast('Não deu pra renomear' + (error ? ': ' + error.message : ' (só o dono da sala pode).'), 5000);
  aplicarNomeSala(nome);
  canal?.send({ type: 'broadcast', event: 'sala', payload: { nome } });
  toast('Sala renomeada!');
};

function aplicarNomeSala(nome) {
  if (!sala) return;
  sala.nome = nome;
  const s = minhasSalas.find(x => x.id === sala.id);
  if (s) s.nome = nome;
  $('painelTitulo').textContent = nome;
  $('topoTitulo').textContent = nome;
  renderRail();
  atualizarStatus();
}

$('btnRemoverSala').onclick = async () => {
  if (!sala) return;
  const dono = sala.dono === eu.id;
  if (!confirm(dono ? `Apagar a sala "${sala.nome}" pra todo mundo? O chat também será apagado.` : `Sair da sala "${sala.nome}"? Ela some da sua barra (dá pra voltar com o código).`)) return;
  const alvo = sala;
  await sairDaSala();
  const r = dono
    ? await sb.from('salas').delete().eq('id', alvo.id)
    : await sb.from('salas_membros').delete().eq('sala_id', alvo.id).eq('user_id', eu.id);
  if (r.error) toast('Erro: ' + r.error.message);
  await carregarSalas();
  telaInicio();
};

/* ---------- mobile / chat ---------- */
$('btnMenu').onclick = () => $('app').classList.toggle('menu-aberto');
function fecharMenuMobile() { $('app').classList.remove('menu-aberto'); }
$('btnChatToggle').onclick = () => {
  if (!sala) return;
  if (telaPequena()) $('app').classList.toggle('chat-aberto');
  else $('app').classList.toggle('sem-chat');
};

/* =====================================================================
   SALA
   ===================================================================== */
async function abrirSala(s) {
  await sairDaSala();
  sala = s;
  avisosAtivos = false;
  ultimaMsg = null;
  history.replaceState(null, '', '?sala=' + s.codigo);

  $('boasVindas').hidden = true;
  $('areaSala').hidden = false;
  $('painelSemSala').hidden = true;
  $('painelSala').hidden = false;
  $('btnRenomear').hidden = s.dono !== eu.id;
  $('btnRemoverSala').innerHTML = s.dono === eu.id ? `${ic('trash', 14)} Apagar sala` : `${ic('logout', 14)} Sair desta sala`;
  $('painelTitulo').textContent = s.nome;
  $('topoTitulo').textContent = s.nome;
  $('salaCodigo').textContent = s.codigo;
  $('mensagens').innerHTML = '';
  if (!telaPequena()) $('app').classList.remove('sem-chat');

  renderRail();
  atualizarBotoes();
  atualizarStatus();
  renderMembros();
  renderPalco();

  await carregarMensagens();
  assinarChat();
  conectarCanal();
}

$('btnConvite').onclick = async () => {
  if (!sala) return;
  const link = location.origin + location.pathname + '?sala=' + sala.codigo;
  try { await navigator.clipboard.writeText(link); toast('Link de convite copiado!'); }
  catch { await pedirTexto({ titulo: 'Link de convite', descricao: 'Copie e mande pros amigos:', valor: link, max: 300, botao: 'Fechar' }); }
};
$('btnSairSala').onclick = () => telaInicio();

async function sairDaSala() {
  if (telaStream) pararTela(false);
  if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; micMutado = true; }
  for (const id of [...peers.keys()]) fecharPeer(id);
  membros.clear();
  analisadores.clear();
  focoId = null;
  if (canal) { try { await canal.untrack(); } catch {} sb.removeChannel(canal); canal = null; }
  if (canalChat) { sb.removeChannel(canalChat); canalChat = null; }
  document.querySelectorAll('#palco .tile').forEach(el => el.remove());
  $('audios').innerHTML = '';
  $('app').classList.remove('chat-aberto');
  sala = null;
  atualizarBotoes();
}

/* ---------- canal realtime: presença + sinalização ---------- */
function conectarCanal() {
  setConexao(false);
  canal = sb.channel('sala:' + sala.id, {
    config: { presence: { key: eu.id }, broadcast: { self: false } },
  });

  canal
    .on('presence', { event: 'sync' }, sincronizarPresenca)
    .on('presence', { event: 'join' }, ({ key, newPresences }) => {
      if (avisosAtivos && key !== eu.id && !membros.has(key)) mensagemSistema(`${newPresences[0]?.apelido || 'Alguém'} entrou na sala`);
    })
    .on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
      if (avisosAtivos && key !== eu.id) mensagemSistema(`${leftPresences[0]?.apelido || 'Alguém'} saiu da sala`);
    })
    .on('broadcast', { event: 'sinal' }, ({ payload }) => {
      if (payload?.para === eu.id) receberSinal(payload.de, payload.dados);
    })
    .on('broadcast', { event: 'sala' }, ({ payload }) => {
      if (payload?.nome) { aplicarNomeSala(payload.nome); mensagemSistema(`Sala renomeada para "${payload.nome}"`); }
    })
    .subscribe(async status => {
      if (status === 'SUBSCRIBED') {
        setConexao(true);
        await publicarPresenca();
        setTimeout(() => (avisosAtivos = true), 1500);
      } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
        setConexao(false);
      }
    });
}

function setConexao(on) {
  const el = $('statusConexao');
  el.textContent = on ? '● conectado' : '● conectando…';
  el.classList.toggle('on', on);
}

async function publicarPresenca() {
  if (!canal || !eu) return;
  await canal.track({
    apelido: eu.apelido,
    cor: eu.cor,
    tela: telaStream?.id || null,
    mic: micStream?.id || null,
    micOn: !!micStream && !micMutado,
  });
}

function sincronizarPresenca() {
  const estado = canal.presenceState();
  const presentes = new Set();
  for (const [id, metas] of Object.entries(estado)) {
    if (id === eu.id) continue;
    const m = metas[metas.length - 1];
    presentes.add(id);
    membros.set(id, m);
    perfis.set(id, { apelido: m.apelido, cor: m.cor });
    if (!peers.has(id)) criarPeer(id);
  }
  for (const id of [...membros.keys()]) {
    if (!presentes.has(id)) { membros.delete(id); fecharPeer(id); }
  }
  renderMembros();
  renderPalco();
  renderAudios();
}

/* =====================================================================
   WEBRTC — conexão direta com cada amigo ("perfect negotiation")
   ===================================================================== */
function enviarSinal(para, dados) {
  canal?.send({ type: 'broadcast', event: 'sinal', payload: { de: eu.id, para, dados } });
}

function criarPeer(id) {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const p = { pc, polite: eu.id > id, makingOffer: false, ignoreOffer: false, fila: Promise.resolve(), senders: new Map() };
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

function receberSinal(de, { desc, cand }) {
  const p = peers.get(de) || criarPeer(de);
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
    // 60 fps: equilibra (antes era "só fluidez", que borrava tudo); 30 fps: nitidez sempre
    params.degradationPreference = q.fps >= 60 ? 'balanced' : 'maintain-resolution';
    sender.setParameters(params).catch(() => {});
  });
}

function fecharPeer(id) {
  const p = peers.get(id);
  if (p) { try { p.pc.close(); } catch {} peers.delete(id); }
  streamsRemotos.delete(id);
  analisadores.delete(id);
  document.getElementById('aud-' + id)?.remove();
  if (focoId === id) focoId = null;
}

/* =====================================================================
   COMPARTILHAR TELA
   ===================================================================== */
$('btnTela').onclick = () => (telaStream ? pararTela(true) : compartilharTela());

async function compartilharTela() {
  const q = qualidadeAtual();
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: restricoesVideo(q),
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
    const vt = s.getVideoTracks()[0];
    if ('contentHint' in vt) vt.contentHint = 'detail'; // "motion" fazia o navegador sacrificar a nitidez
    vt.onended = () => pararTela(true); // botão "Parar compartilhamento" do navegador

    telaStream = s;
    peers.forEach(p => { adicionarTracksLocais(p); aplicarQualidade(p); });
    if (!s.getAudioTracks().length) toast('Compartilhando sem áudio. Pra ter som, escolha "Tela inteira" e marque "Compartilhar áudio do sistema".', 5000);
    atualizarBotoes();
    renderPalco();
    renderMembros();
    await publicarPresenca();
  } catch (e) {
    if (e.name !== 'NotAllowedError') toast('Não foi possível compartilhar: ' + e.message);
  }
}

function restricoesVideo(q) {
  const v = { frameRate: { ideal: q.fps, max: q.fps } };
  if (q.width) { v.width = { ideal: q.width, max: q.width }; v.height = { ideal: q.height, max: q.height }; }
  return v;
}

function pararTela(publicar) {
  if (!telaStream) return;
  for (const t of telaStream.getTracks()) { removerTrackDeTodos(t); t.stop(); }
  telaStream = null;
  if (focoId === eu?.id) focoId = null;
  atualizarBotoes();
  renderPalco();
  renderMembros();
  if (publicar) publicarPresenca();
}

// Trocar a qualidade no meio da transmissão
$('selQualidade').onchange = async () => {
  if (!telaStream) return;
  const q = qualidadeAtual();
  const vt = telaStream.getVideoTracks()[0];
  try { await vt.applyConstraints(restricoesVideo(q)); } catch {}
  if ('contentHint' in vt) vt.contentHint = 'detail'; // "motion" fazia o navegador sacrificar a nitidez
  peers.forEach(aplicarQualidade);
  toast('Qualidade: ' + q.label);
};

/* =====================================================================
   MICROFONE
   ===================================================================== */
$('btnMic').onclick = alternarMic;
$('btnMicMini').onclick = alternarMic;
document.addEventListener('keydown', e => {
  if (!sala || $('modal').open || e.key.toLowerCase() !== 'm' || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  alternarMic();
});

async function alternarMic() {
  if (!sala) return toast('Entre numa sala pra usar o microfone.');
  if (!micStream) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      toast('Sem permissão pra usar o microfone.');
      return;
    }
    peers.forEach(adicionarTracksLocais);
    monitorarFala(eu.id, micStream);
    micMutado = false;
  } else {
    micMutado = !micMutado;
  }
  micStream.getAudioTracks().forEach(t => (t.enabled = !micMutado));
  atualizarBotoes();
  renderMembros();
  publicarPresenca();
}

function atualizarBotoes() {
  const ligado = !!micStream && !micMutado;
  $('btnMic').classList.toggle('ativo', ligado);
  $('btnMic').classList.toggle('mutado', !ligado);
  $('btnMic').querySelector('.ic').innerHTML = ic(ligado ? 'mic' : 'micOff');
  $('btnMic').querySelector('.txt').textContent = ligado ? 'Mic ligado' : 'Mic desligado';
  $('btnTela').classList.toggle('ativo', !!telaStream);
  $('btnTela').querySelector('.ic').innerHTML = ic(telaStream ? 'shareOff' : 'share');
  $('btnTela').querySelector('.txt').textContent = telaStream ? 'Parar de compartilhar' : 'Compartilhar tela';
  $('btnMicMini').innerHTML = ic(ligado ? 'mic' : 'micOff', 18);
  $('btnMicMini').classList.toggle('desligado', !ligado);
  atualizarStatus();
}

/* ---------- indicador de quem está falando ---------- */
function monitorarFala(userId, stream) {
  if (!audioCtx) audioCtx = new AudioContext();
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
    const ativo = id === eu?.id ? !micMutado : membros.get(id)?.micOn;
    const falando = ativo && pico > 10;
    document.querySelectorAll(`[data-av="${id}"]`).forEach(el => el.classList.toggle('falando', !!falando));
  });
}, 150);

/* ---------- áudio do microfone dos amigos ---------- */
function renderAudios() {
  const caixa = $('audios');
  const ativos = new Set();
  membros.forEach((m, id) => {
    if (!m.mic) return;
    const s = streamsRemotos.get(id)?.get(m.mic);
    if (!s || !s.getAudioTracks().length) return;
    ativos.add('aud-' + id);
    let el = document.getElementById('aud-' + id);
    if (!el) {
      el = document.createElement('audio');
      el.id = 'aud-' + id;
      el.autoplay = true;
      caixa.appendChild(el);
    }
    if (el.srcObject !== s) { el.srcObject = s; el.play().catch(() => {}); }
    monitorarFala(id, s);
  });
  [...caixa.children].forEach(el => !ativos.has(el.id) && el.remove());
}

/* =====================================================================
   PALCO (telas compartilhadas)
   ===================================================================== */
function renderPalco() {
  const palco = $('palco');
  const desejados = new Map();
  if (telaStream && eu) desejados.set(eu.id, { stream: telaStream, nome: 'Sua tela', cor: eu.cor, minha: true });
  membros.forEach((m, id) => {
    if (!m.tela) return;
    const s = streamsRemotos.get(id)?.get(m.tela);
    if (s && s.getVideoTracks().length) desejados.set(id, { stream: s, nome: m.apelido, cor: m.cor });
  });

  palco.querySelectorAll('.tile').forEach(el => !desejados.has(el.dataset.id) && el.remove());

  desejados.forEach((d, id) => {
    let el = palco.querySelector(`.tile[data-id="${id}"]`);
    if (!el) { el = criarTile(id, d); palco.appendChild(el); }
    const v = el.querySelector('video');
    if (v.srcObject !== d.stream) {
      v.srcObject = d.stream;
      v.play().catch(() => { v.muted = true; v.play().catch(() => {}); atualizarBotaoSom(el); });
    }
  });

  if (focoId && !desejados.has(focoId)) focoId = null;
  moverChat(!!sala && desejados.size === 0);
  palco.classList.toggle('foco', !!focoId);
  palco.querySelectorAll('.tile').forEach(el => {
    el.classList.toggle('focado', el.dataset.id === focoId);
    const f = el.querySelector('[data-a="foco"]');
    if (f) { f.innerHTML = ic(el.dataset.id === focoId ? 'shrink' : 'expand', 16); f.title = el.dataset.id === focoId ? 'Voltar à grade' : 'Destacar'; }
  });
}

function criarTile(id, d) {
  const el = document.createElement('div');
  el.className = 'tile' + (d.minha ? ' minha' : '');
  el.dataset.id = id;

  const v = document.createElement('video');
  v.autoplay = true; v.playsInline = true;
  v.muted = !!d.minha; // não toca o próprio áudio (evita eco)

  const rot = document.createElement('div');
  rot.className = 'rotulo';
  rot.append(criarAvatar(id, d.nome === 'Sua tela' ? eu.apelido : d.nome, d.cor, 22), document.createTextNode(d.nome));

  const acoes = document.createElement('div');
  acoes.className = 'acoes';
  if (!d.minha) {
    const som = document.createElement('button');
    som.dataset.a = 'som';
    som.onclick = () => { v.muted = !v.muted; atualizarBotaoSom(el); };
    acoes.appendChild(som);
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
  atualizarBotaoSom(el);
  return el;
}

function atualizarBotaoSom(el) {
  const b = el.querySelector('[data-a="som"]');
  if (!b) return;
  const mudo = el.querySelector('video').muted;
  b.innerHTML = ic(mudo ? 'volumeOff' : 'volume', 16);
  b.title = mudo ? 'Ativar som da tela' : 'Silenciar tela';
}

/* =====================================================================
   INDICADOR DE QUALIDADE (resolução · fps · Mbps reais)
   ===================================================================== */
function escreverStats(tile, texto) {
  let s = tile.querySelector('.stats');
  if (!s) { s = document.createElement('div'); s.className = 'stats'; tile.appendChild(s); }
  s.textContent = texto;
}
const motivo = { cpu: '⚠ PC no limite', bandwidth: '⚠ internet no limite', other: '⚠ limitado' };

setInterval(async () => {
  if (!sala) return;
  const palco = $('palco');

  // Telas que eu estou assistindo
  for (const [id, p] of peers) {
    const tile = palco.querySelector(`.tile[data-id="${id}"]`);
    const m = membros.get(id);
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

  // Minha tela: como está saindo pra cada amigo
  const meuTile = telaStream && eu && palco.querySelector(`.tile[data-id="${eu.id}"]`);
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
          partes.push(`${membros.get(id)?.apelido || '?'}: ${r.frameWidth || '?'}×${r.frameHeight || '?'} · ${Math.round(r.framesPerSecond || 0)} fps · ${(kbps / 1000).toFixed(1)} Mbps${lim}`);
        });
      } catch {}
    }
    escreverStats(meuTile, partes.length ? partes.join('   |   ') : 'Ninguém assistindo ainda');
  }
}, 1000);

/* =====================================================================
   MEMBROS
   ===================================================================== */
function renderMembros() {
  const ul = $('listaMembros');
  ul.innerHTML = '';
  if (!eu || !sala) return;
  const lista = [[eu.id, { apelido: eu.apelido, cor: eu.cor, tela: telaStream?.id, micOn: !!micStream && !micMutado }, true],
    ...[...membros.entries()].map(([id, m]) => [id, m, false])];

  for (const [id, m, souEu] of lista) {
    const li = document.createElement('li');
    const nome = document.createElement('span');
    nome.className = 'nome';
    nome.textContent = m.apelido;
    if (souEu) { const sm = document.createElement('small'); sm.textContent = ' (você)'; nome.appendChild(sm); }
    const ic = document.createElement('span');
    ic.className = 'icones';
    if (m.tela) {
      const tag = document.createElement('span');
      tag.className = 'tag-ao-vivo'; tag.textContent = 'AO VIVO'; tag.title = 'Compartilhando a tela';
      ic.appendChild(tag);
    }
    const micEl = document.createElement('span');
    micEl.className = m.micOn ? 'mic-on' : 'mic-off';
    micEl.title = m.micOn ? 'Microfone ligado' : 'Microfone desligado';
    micEl.innerHTML = window.__ic(m.micOn ? 'mic' : 'micOff', 15);
    ic.appendChild(micEl);
    li.append(criarAvatar(id, m.apelido, m.cor), nome, ic);
    if (m.tela && !souEu) { li.style.cursor = 'pointer'; li.title = 'Ver a tela em destaque'; li.onclick = () => { focoId = id; renderPalco(); }; }
    ul.appendChild(li);
  }
  $('nOnline').textContent = lista.length;
}

/* =====================================================================
   CHAT
   ===================================================================== */
async function garantirPerfis(ids) {
  const faltam = [...new Set(ids)].filter(id => !perfis.has(id));
  if (!faltam.length) return;
  const { data } = await sb.from('perfis').select('id, apelido, cor').in('id', faltam);
  data?.forEach(p => perfis.set(p.id, { apelido: p.apelido, cor: p.cor }));
}

async function carregarMensagens() {
  const { data, error } = await sb.from('mensagens')
    .select('id, user_id, texto, criado_em')
    .eq('sala_id', sala.id)
    .order('criado_em', { ascending: false })
    .limit(60);
  if (error) return;
  await garantirPerfis(data.map(m => m.user_id));
  data.reverse().forEach(adicionarMensagem);
  if (!data.length) $('mensagens').innerHTML = '<p class="chat-vazio">Nenhuma mensagem ainda. Diga oi! 👋</p>';
}

function assinarChat() {
  const salaId = sala.id;
  canalChat = sb.channel('chat:' + salaId)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensagens', filter: `sala_id=eq.${salaId}` },
      async ({ new: msg }) => {
        if (!sala || sala.id !== salaId) return;
        await garantirPerfis([msg.user_id]);
        adicionarMensagem(msg);
      })
    .subscribe();
}

function adicionarMensagem(msg) {
  const box = $('mensagens');
  if (box.querySelector(`[data-msg="${msg.id}"]`)) return;
  box.querySelector('.chat-vazio')?.remove();
  const colado = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const p = perfis.get(msg.user_id) || { apelido: '?', cor: '#555' };
  const quando = new Date(msg.criado_em).getTime();
  // Mensagens seguidas da mesma pessoa (até 5 min) ficam agrupadas, como no Discord
  const continua = ultimaMsg && ultimaMsg.user === msg.user_id && quando - ultimaMsg.t < 5 * 60 * 1000;
  ultimaMsg = { user: msg.user_id, t: quando };

  const el = document.createElement('div');
  el.className = 'mensagem' + (continua ? ' continua' : '');
  el.dataset.msg = msg.id;
  el.title = new Date(msg.criado_em).toLocaleString('pt-BR');
  const corpo = document.createElement('div');
  corpo.style.minWidth = '0';
  if (!continua) {
    const cab = document.createElement('div');
    cab.className = 'cab';
    cab.textContent = p.apelido;
    cab.style.color = p.cor;
    const h = document.createElement('span');
    h.className = 'hora'; h.textContent = hora(msg.criado_em);
    cab.appendChild(h);
    corpo.appendChild(cab);
  }
  const txt = document.createElement('div');
  txt.className = 'txt'; txt.textContent = msg.texto;
  corpo.appendChild(txt);
  el.append(criarAvatar(msg.user_id, p.apelido, p.cor, 34), corpo);
  box.appendChild(el);
  if (colado || msg.user_id === eu?.id) box.scrollTop = box.scrollHeight;
}

function mensagemSistema(texto) {
  const box = $('mensagens');
  box.querySelector('.chat-vazio')?.remove();
  const el = document.createElement('div');
  el.className = 'msg-sistema';
  el.textContent = texto;
  box.appendChild(el);
  ultimaMsg = null;
  box.scrollTop = box.scrollHeight;
}

$('formChat').onsubmit = async e => {
  e.preventDefault();
  const input = $('inputChat');
  const texto = input.value.trim();
  if (!texto || !sala) return;
  input.value = '';
  const { error } = await sb.from('mensagens').insert({ sala_id: sala.id, user_id: eu.id, texto });
  if (error) { toast('Mensagem não enviada: ' + error.message); input.value = texto; }
};

/* =====================================================================
   INÍCIO
   ===================================================================== */
if (SUPABASE_URL.includes('SEU-PROJETO') || SUPABASE_ANON_KEY.includes('COLE_AQUI')) {
  $('telaLogin').hidden = false;
  $('authMsg').className = 'msg erro';
  $('authMsg').textContent = 'Falta configurar: preencha SUPABASE_URL e SUPABASE_ANON_KEY no arquivo config.js.';
} else {
  const { data } = await sb.auth.getSession();
  if (!data.session) $('telaLogin').hidden = false;
  // com sessão, o onAuthStateChange abre o app
}
