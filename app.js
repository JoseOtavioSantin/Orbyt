import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, ICE_SERVERS, QUALIDADES } from './config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);

/* =====================================================================
   ESTADO
   ===================================================================== */
let eu = null;              // { id, apelido, cor }
let sala = null;            // linha da tabela salas
let canal = null;           // canal realtime da sala (presença + sinalização)
let canalChat = null;       // canal realtime do chat (postgres_changes)
let telaStream = null;      // minha tela
let micStream = null;       // meu microfone
let micMutado = true;
let focoId = null;          // tile em destaque
let avisosAtivos = false;   // evita avisos de "entrou" na carga inicial

const peers = new Map();          // userId -> { pc, polite, makingOffer, ignoreOffer, fila, senders }
const membros = new Map();        // userId -> dados de presença
const streamsRemotos = new Map(); // userId -> Map(streamId -> MediaStream)
const perfis = new Map();         // userId -> { apelido, cor }
const analisadores = new Map();   // userId -> { an, data, streamId }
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
function criarAvatar(id, nome, cor, tamanho) {
  const a = document.createElement('span');
  a.className = 'avatar';
  a.dataset.av = id;
  a.style.background = cor || '#4f8cff';
  if (tamanho) { a.style.width = a.style.height = tamanho + 'px'; a.style.fontSize = Math.round(tamanho * .45) + 'px'; }
  a.textContent = inicial(nome);
  return a;
}
function mostrarTela(nome) {
  for (const t of ['telaLogin', 'telaLobby', 'telaSala']) $(t).hidden = t !== nome;
}
const hora = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const qualidadeAtual = () => QUALIDADES[$('selQualidade').value];

// Preenche o seletor de qualidade
for (const [k, q] of Object.entries(QUALIDADES)) {
  const o = document.createElement('option');
  o.value = k; o.textContent = q.label;
  $('selQualidade').appendChild(o);
}
$('selQualidade').value = '1080p30';

// Navegadores só liberam áudio depois de um clique
document.addEventListener('click', () => audioCtx?.state === 'suspended' && audioCtx.resume());

/* =====================================================================
   LOGIN / CADASTRO
   ===================================================================== */
let modoAuth = 'entrar';
document.querySelectorAll('.aba').forEach(b => b.onclick = () => {
  modoAuth = b.dataset.aba;
  document.querySelectorAll('.aba').forEach(x => x.classList.toggle('ativa', x === b));
  const cad = modoAuth === 'cadastrar';
  $('authApelido').hidden = !cad;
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
        email, password, options: { data: { apelido: $('authApelido').value.trim() } }
      });
      if (error) throw error;
      if (!data.session) msg.textContent = 'Conta criada! Confirme pelo link que chegou no seu e-mail e depois entre.';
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

$('btnSair').onclick = () => sb.auth.signOut();

// setTimeout evita travar o cliente ao chamar o Supabase dentro do callback
sb.auth.onAuthStateChange((_ev, session) => setTimeout(() => aoMudarSessao(session), 0));

async function aoMudarSessao(session) {
  if (!session) {
    await sairDaSala(false);
    eu = null;
    mostrarTela('telaLogin');
    return;
  }
  if (eu?.id === session.user.id) return; // só renovou o token

  const { data } = await sb.from('perfis').select('apelido, cor').eq('id', session.user.id).maybeSingle();
  eu = {
    id: session.user.id,
    apelido: data?.apelido || session.user.email.split('@')[0],
    cor: data?.cor || '#4f8cff',
  };
  perfis.set(eu.id, { apelido: eu.apelido, cor: eu.cor });
  $('lobbyApelido').textContent = eu.apelido;
  $('lobbyAvatar').replaceWith(Object.assign(criarAvatar(eu.id, eu.apelido, eu.cor), { id: 'lobbyAvatar' }));

  const codigoUrl = new URLSearchParams(location.search).get('sala');
  if (codigoUrl) await entrarPorCodigo(codigoUrl);
  else abrirLobby();
}

/* =====================================================================
   LOBBY
   ===================================================================== */
async function abrirLobby() {
  history.replaceState(null, '', location.pathname);
  mostrarTela('telaLobby');
  const lista = $('listaSalas');
  lista.innerHTML = '<p class="vazio-lista">Carregando…</p>';
  const { data, error } = await sb.from('salas').select('*').order('criado_em', { ascending: false });
  lista.innerHTML = '';
  if (error) { lista.innerHTML = `<p class="vazio-lista">Erro ao carregar: ${error.message}</p>`; return; }
  if (!data.length) { lista.innerHTML = '<p class="vazio-lista">Você ainda não está em nenhuma sala. Crie uma ou entre com um código.</p>'; return; }

  for (const s of data) {
    const item = document.createElement('div');
    item.className = 'sala-item';
    const h = document.createElement('h3'); h.textContent = s.nome;
    const rod = document.createElement('div'); rod.className = 'rodape';
    const cod = document.createElement('span'); cod.textContent = 'Código ' + s.codigo;
    const sair = document.createElement('button');
    sair.className = 'btn fantasma icone'; sair.title = s.dono === eu.id ? 'Apagar sala' : 'Sair da sala';
    sair.textContent = s.dono === eu.id ? '🗑️' : '✕';
    sair.onclick = async ev => {
      ev.stopPropagation();
      const dono = s.dono === eu.id;
      if (!confirm(dono ? `Apagar a sala "${s.nome}" pra todo mundo?` : `Sair da sala "${s.nome}"?`)) return;
      const r = dono
        ? await sb.from('salas').delete().eq('id', s.id)
        : await sb.from('salas_membros').delete().eq('sala_id', s.id).eq('user_id', eu.id);
      if (r.error) toast('Erro: ' + r.error.message); else abrirLobby();
    };
    rod.append(cod, sair);
    item.append(h, rod);
    item.onclick = () => abrirSala(s);
    lista.appendChild(item);
  }
}

$('btnCriarSala').onclick = async () => {
  const nome = $('novaSalaNome').value.trim() || `Sala do ${eu.apelido}`;
  const { data, error } = await sb.rpc('criar_sala', { p_nome: nome });
  if (error) return toast('Erro ao criar sala: ' + error.message);
  $('novaSalaNome').value = '';
  abrirSala(data);
};

$('btnEntrarCodigo').onclick = () => entrarPorCodigo($('codigoSala').value);
$('codigoSala').onkeydown = e => e.key === 'Enter' && entrarPorCodigo($('codigoSala').value);
$('novaSalaNome').onkeydown = e => e.key === 'Enter' && $('btnCriarSala').click();

async function entrarPorCodigo(codigo) {
  codigo = (codigo || '').trim().toUpperCase();
  if (codigo.length !== 6) return toast('O código tem 6 caracteres.');
  const { data, error } = await sb.rpc('entrar_sala', { p_codigo: codigo });
  if (error) { toast('Sala não encontrada.'); abrirLobby(); return; }
  $('codigoSala').value = '';
  abrirSala(data);
}

/* =====================================================================
   SALA
   ===================================================================== */
async function abrirSala(s) {
  await sairDaSala(false);
  sala = s;
  avisosAtivos = false;
  mostrarTela('telaSala');
  $('salaNome').textContent = s.nome;
  $('salaCodigo').textContent = s.codigo;
  history.replaceState(null, '', '?sala=' + s.codigo);
  $('mensagens').innerHTML = '';
  atualizarBotoes();
  renderMembros();
  renderPalco();

  await carregarMensagens();
  assinarChat();
  conectarCanal();
}

$('salaCodigo').onclick = async () => {
  const link = location.origin + location.pathname + '?sala=' + sala.codigo;
  try { await navigator.clipboard.writeText(link); toast('Link de convite copiado!'); }
  catch { prompt('Copie o link de convite:', link); }
};
$('btnVoltar').onclick = () => sairDaSala(true);
$('btnSairSala').onclick = () => sairDaSala(true);

async function sairDaSala(voltarAoLobby) {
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
  sala = null;
  if (voltarAoLobby) abrirLobby();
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
  if (!canal) return;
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
      await pc.setRemoteDescription(desc);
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
      if (!p.senders.has(track)) p.senders.set(track, p.pc.addTrack(track, stream));
    }
  }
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
    params.degradationPreference = q.fps >= 60 ? 'maintain-framerate' : 'maintain-resolution';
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
      video: { width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.fps, max: q.fps } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
    const vt = s.getVideoTracks()[0];
    if ('contentHint' in vt) vt.contentHint = q.fps >= 60 ? 'motion' : 'detail';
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
  try { await vt.applyConstraints({ width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.fps, max: q.fps } }); } catch {}
  if ('contentHint' in vt) vt.contentHint = q.fps >= 60 ? 'motion' : 'detail';
  peers.forEach(aplicarQualidade);
  toast('Qualidade: ' + q.label);
};

/* =====================================================================
   MICROFONE
   ===================================================================== */
$('btnMic').onclick = alternarMic;
document.addEventListener('keydown', e => {
  if (!sala || e.key.toLowerCase() !== 'm' || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  alternarMic();
});

async function alternarMic() {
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
  $('btnMic').querySelector('span:last-child').textContent = ligado ? 'Mic ligado' : 'Microfone';
  $('btnTela').classList.toggle('ativo', !!telaStream);
  $('btnTela').querySelector('span:last-child').textContent = telaStream ? 'Parar de compartilhar' : 'Compartilhar tela';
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
  $('palcoVazio').hidden = desejados.size > 0;
  palco.classList.toggle('foco', !!focoId);
  palco.querySelectorAll('.tile').forEach(el => el.classList.toggle('focado', el.dataset.id === focoId));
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
  foco.title = 'Destacar'; foco.textContent = '⤢';
  foco.onclick = () => { focoId = focoId === id ? null : id; renderPalco(); };
  const full = document.createElement('button');
  full.title = 'Tela cheia'; full.textContent = '⛶';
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
  b.textContent = mudo ? '🔇' : '🔊';
  b.title = mudo ? 'Ativar som da tela' : 'Silenciar tela';
}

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
    nome.textContent = m.apelido + (souEu ? ' (você)' : '');
    const ic = document.createElement('span');
    ic.className = 'icones';
    ic.textContent = (m.tela ? '🖥️ ' : '') + (m.micOn ? '🎙️' : '🔇');
    li.append(criarAvatar(id, m.apelido, m.cor), nome, ic);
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
  const colado = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  const p = perfis.get(msg.user_id) || { apelido: '?', cor: '#555' };

  const el = document.createElement('div');
  el.className = 'mensagem';
  el.dataset.msg = msg.id;
  const corpo = document.createElement('div');
  const cab = document.createElement('div');
  cab.className = 'cab';
  cab.textContent = p.apelido;
  const h = document.createElement('span');
  h.className = 'hora'; h.textContent = hora(msg.criado_em);
  cab.appendChild(h);
  const txt = document.createElement('div');
  txt.className = 'txt'; txt.textContent = msg.texto;
  corpo.append(cab, txt);
  el.append(criarAvatar(msg.user_id, p.apelido, p.cor, 26), corpo);
  box.appendChild(el);
  if (colado || msg.user_id === eu?.id) box.scrollTop = box.scrollHeight;
}

function mensagemSistema(texto) {
  const box = $('mensagens');
  const el = document.createElement('div');
  el.className = 'sub';
  el.style.textAlign = 'center';
  el.style.fontSize = '12px';
  el.textContent = texto;
  box.appendChild(el);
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
  mostrarTela('telaLogin');
  $('authMsg').className = 'msg erro';
  $('authMsg').textContent = 'Falta configurar: preencha SUPABASE_URL e SUPABASE_ANON_KEY no arquivo config.js.';
} else {
  const { data } = await sb.auth.getSession();
  if (!data.session) mostrarTela('telaLogin');
  // se tiver sessão, o onAuthStateChange cuida do resto
}
