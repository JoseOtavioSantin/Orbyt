// =====================================================================
// ORBYT — busca de música no YouTube (função da Vercel): GET /api/buscar?q=nome
// Usa a YouTube Data API v3. A chave fica na variável de ambiente YOUTUBE_API_KEY
// (Vercel > Project > Settings > Environment Variables), nunca no site.
// Cada busca gasta ~101 unidades da cota diária grátis (10.000) ≈ 100 buscas/dia;
// buscas repetidas saem do cache da Vercel e não gastam nada.
// =====================================================================
const TEMPO_MS = 6000;

const entidades = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const limpar = s => String(s || '')
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] !== '#') return entidades[e.toLowerCase()] ?? m;
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1);
    try { return String.fromCodePoint(n); } catch { return m; }
  })
  .trim();

// "PT1H3M7S" -> segundos
const segundos = iso => {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : null;
};

async function api(caminho, params) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TEMPO_MS);
  try {
    const url = `https://www.googleapis.com/youtube/v3/${caminho}?` + new URLSearchParams(params);
    const r = await fetch(url, { signal: ctl.signal });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.errors?.[0]?.reason || j?.error?.message || 'erro ' + r.status);
    return j;
  } finally { clearTimeout(t); }
}

module.exports = async (req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  const q = String((req.query && req.query.q) || '').trim().slice(0, 100);
  const chave = process.env.YOUTUBE_API_KEY;
  if (!q) { res.statusCode = 400; return res.end('{"erro":"q"}'); }
  if (!chave) { res.statusCode = 200; return res.end('{"erro":"sem-chave"}'); }
  try {
    const busca = await api('search', {
      part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '5',
      q, regionCode: 'BR', relevanceLanguage: 'pt', safeSearch: 'none', key: chave,
    });
    const itens = (busca.items || []).filter(i => /^[\w-]{11}$/.test(i?.id?.videoId || ''));
    const duracoes = {};
    if (itens.length) {
      const det = await api('videos', { part: 'contentDetails', id: itens.map(i => i.id.videoId).join(','), key: chave }).catch(() => null);
      for (const v of det?.items || []) duracoes[v.id] = segundos(v.contentDetails?.duration);
    }
    const resultados = itens.map(i => ({
      video: i.id.videoId,
      titulo: limpar(i.snippet?.title).slice(0, 160) || 'Vídeo do YouTube',
      canal: limpar(i.snippet?.channelTitle).slice(0, 80),
      duracao: duracoes[i.id.videoId] ?? null,
      ao_vivo: i.snippet?.liveBroadcastContent === 'live',
    }));
    res.setHeader('cache-control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    res.statusCode = 200;
    res.end(JSON.stringify({ resultados }));
  } catch (e) {
    const motivo = String((e && e.message) || e);
    res.setHeader('cache-control', 'no-store');
    res.statusCode = 200;
    res.end(JSON.stringify({ erro: /quota/i.test(motivo) ? 'cota' : /key|API_KEY|forbidden|disabled/i.test(motivo) ? 'chave-invalida' : 'falha' }));
  }
};
