// =====================================================================
// CONFIGURAÇÃO — preencha com os dados do SEU projeto Supabase
// Supabase > Project Settings > API (ou "Data API" / "API Keys")
// =====================================================================
export const SUPABASE_URL = 'https://mkgtlbfkxjejezounqqo.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_E9I1U0qLRRGgWunIMzW-qw_3NsDhxRB'; // a chave pública (anon / publishable), nunca a service_role

// Servidores para a conexão direta entre os PCs.
// Os STUN do Google resolvem a maioria das redes. Se algum amigo estiver
// no 4G ou numa internet com CGNAT e não conectar, adicione um TURN aqui.
export const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  // { urls: 'turn:SEU-SERVIDOR:3478', username: 'usuario', credential: 'senha' },
];

// Qualidades disponíveis no botão de compartilhar
// bitrate = teto por amigo assistindo. Com 2 amigos, o seu upload precisa aguentar o dobro.
export const QUALIDADES = {
  '720p30':   { label: '720p · 30 fps (leve)',     width: 1280, height: 720,  fps: 30, bitrate: 3_000_000 },
  '1080p30':  { label: '1080p · 30 fps (filme)',   width: 1920, height: 1080, fps: 30, bitrate: 6_000_000 },
  '1080p60':  { label: '1080p · 60 fps (jogos)',   width: 1920, height: 1080, fps: 60, bitrate: 10_000_000 },
  'nativa60': { label: 'Nativa · 60 fps (máxima)', width: null, height: null, fps: 60, bitrate: 15_000_000 },
};
