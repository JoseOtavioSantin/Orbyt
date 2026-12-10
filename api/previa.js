// =====================================================================
// ORBYT — prévia de link (função da Vercel): GET /api/previa?url=https://...
// Busca a página e devolve título, descrição e imagem (tags Open Graph).
// O navegador não consegue fazer isso sozinho por causa do CORS.
// =====================================================================
const dns = require('node:dns').promises;
const net = require('node:net');

const LIMITE_BYTES = 1500 * 1024;  // lê no máximo isso do HTML
const TEMPO_MS = 6000;
const MAX_REDIRECIONAMENTOS = 4;

// Bloqueia endereços internos (pra ninguém usar a função pra acessar a rede da Vercel)
function ipPrivado(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return ipPrivado(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function urlSegura(texto) {
  let u;
  try { u = new URL(texto); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
  if (u.port && !['80', '443'].includes(u.port)) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map(r => r.address);
  if (!ips.length || ips.some(ipPrivado)) return null;
  return u;
}

async function buscar(url) {
  let atual = url;
  for (let i = 0; i <= MAX_REDIRECIONAMENTOS; i++) {
    const u = await urlSegura(atual);
    if (!u) throw new Error('endereço não permitido');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TEMPO_MS);
    let r;
    try {
      r = await fetch(u, {
        redirect: 'manual',
        signal: ctl.signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; OrbytBot/1.0; +link-preview)',
          'accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'accept-language': 'pt-BR,pt;q=0.9,en;q=0.7',
        },
      });
    } finally { clearTimeout(t); }
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      r.body?.cancel?.().catch(() => {});
      atual = new URL(r.headers.get('location'), u).href;
      continue;
    }
    return { resposta: r, final: u };
  }
  throw new Error('redirecionamentos demais');
}

async function lerTexto(resposta) {
  const leitor = resposta.body?.getReader();
  if (!leitor) return '';
  const partes = [];
  let total = 0;
  while (total < LIMITE_BYTES) {
    const { done, value } = await leitor.read();
    if (done) break;
    partes.push(Buffer.from(value));
    total += value.length;
  }
  leitor.cancel().catch(() => {});
  const buf = Buffer.concat(partes);
  const tipo = resposta.headers.get('content-type') || '';
  const cs = (/charset=([\w-]+)/i.exec(tipo) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.toString('latin1')) || [])[1];
  try { return new TextDecoder(cs || 'utf-8').decode(buf); } catch { return buf.toString('utf8'); }
}

const entidades = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const limpar = s => s == null ? null : String(s)
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] !== '#') return entidades[e.toLowerCase()] ?? m;
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1);
    try { return String.fromCodePoint(n); } catch { return m; }
  })
  .replace(/\s+/g, ' ').trim() || null;

function metas(html) {
  const head = html; // alguns sites (YouTube) colocam as metas fora do <head>
  const m = {};
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const attr = k => {
      const r = new RegExp(`\\b${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
      return r ? (r[1] ?? r[2] ?? r[3]) : null;
    };
    const chave = (attr('property') || attr('name') || attr('itemprop') || '').toLowerCase();
    const valor = attr('content');
    if (chave && valor != null && !(chave in m)) m[chave] = valor;
  }
  const titulo = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head) || [])[1];
  const icone = (/<link\b[^>]*rel=["'][^"']*icon[^"']*["'][^>]*>/i.exec(head) || [''])[0];
  const href = (/href\s*=\s*["']([^"']+)["']/i.exec(icone) || [])[1];
  return { m, titulo, icone: href };
}

// só devolve imagens https (o app não carrega http dentro de https)
const absoluta = (valor, base) => {
  try { const u = new URL(valor, base); return u.protocol === 'https:' ? u.href : null; } catch { return null; }
};
const corta = (s, n) => (s && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

// YouTube: o oEmbed oficial é bem mais confiável que raspar a página
async function youtube(u) {
  if (!/(^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname)) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TEMPO_MS);
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(u.href), { signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    return {
      url: u.href, site: 'YouTube', titulo: corta(limpar(j.title), 160), descricao: j.author_name ? 'Canal: ' + limpar(j.author_name) : null,
      imagem: absoluta(j.thumbnail_url || '', u), grande: true, icone: 'https://www.youtube.com/favicon.ico', cor: '#ff0000',
    };
  } catch { return null; } finally { clearTimeout(t); }
}

module.exports = async (req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  const url = String((req.query && req.query.url) || '');
  if (!url || url.length > 2000) { res.statusCode = 400; return res.end('{"erro":"url"}'); }
  try {
    const pedido = await urlSegura(url);
    const yt = pedido && await youtube(pedido);
    if (yt) {
      res.setHeader('cache-control', 'public, s-maxage=86400, stale-while-revalidate=604800');
      return res.end(JSON.stringify(yt));
    }
    const { resposta, final } = await buscar(url);
    const tipo = resposta.headers.get('content-type') || '';
    let dados;
    if (tipo.startsWith('image/')) {
      resposta.body?.cancel?.().catch(() => {});
      dados = { url: final.href, tipo: 'imagem', imagem: absoluta(final.href, final), site: final.hostname };
    } else if (!/html|xml/i.test(tipo)) {
      resposta.body?.cancel?.().catch(() => {});
      dados = { url: final.href, site: final.hostname };
    } else {
      const { m, titulo, icone } = metas(await lerTexto(resposta));
      const img = m['og:image:secure_url'] || m['og:image'] || m['og:image:url'] || m['twitter:image'] || m['twitter:image:src'];
      dados = {
        url: final.href,
        site: corta(limpar(m['og:site_name']), 60) || final.hostname.replace(/^www\./, ''),
        titulo: corta(limpar(m['og:title'] || m['twitter:title'] || titulo), 160),
        descricao: corta(limpar(m['og:description'] || m['twitter:description'] || m['description']), 300),
        imagem: img ? absoluta(limpar(img), final) : null,
        grande: (m['twitter:card'] || '').includes('large') || /video/i.test(m['og:type'] || ''),
        icone: absoluta(icone || '/favicon.ico', final),
        cor: /^#[0-9a-f]{3,8}$/i.test(m['theme-color'] || '') ? m['theme-color'] : null,
      };
    }
    res.setHeader('cache-control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    res.statusCode = 200;
    res.end(JSON.stringify(dados));
  } catch (e) {
    res.setHeader('cache-control', 'public, s-maxage=600');
    res.statusCode = 200;
    res.end(JSON.stringify({ erro: String((e && e.message) || e).slice(0, 100) }));
  }
};
