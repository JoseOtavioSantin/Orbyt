// =====================================================================
// ORBYT — processador de áudio que muda o tom da voz (Esquilo / Monstro)
// Roda dentro do AudioWorklet. Técnica: duas "cabeças de leitura" numa linha de
// atraso, que andam mais rápido (voz fina) ou mais devagar (voz grossa) que a
// gravação, misturadas com janela seno² pra não estalar. Latência ~30 ms.
// =====================================================================
class OrbytTom extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'tom', defaultValue: 1, minValue: 0.4, maxValue: 2.5, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    this.tamanho = 8192;                         // buffer circular
    this.buf = new Float32Array(this.tamanho);
    this.escrita = 0;
    this.janela = Math.round(sampleRate * 0.03); // ~30 ms por "grão"
    this.fase = 0;
  }

  ler(pos) {
    const n = this.tamanho;
    let p = pos % n;
    if (p < 0) p += n;
    const i = Math.floor(p), f = p - i;
    return this.buf[i] * (1 - f) + this.buf[(i + 1) % n] * f;
  }

  process(entradas, saidas, params) {
    const ent = entradas[0] && entradas[0][0];
    const sai = saidas[0] && saidas[0][0];
    if (!sai) return true;
    const tom = params.tom[0];
    const passo = (1 - tom) / this.janela;
    for (let i = 0; i < sai.length; i++) {
      this.buf[this.escrita] = ent ? ent[i] : 0;
      this.fase += passo;
      if (this.fase >= 1) this.fase -= 1;
      if (this.fase < 0) this.fase += 1;
      const f2 = (this.fase + 0.5) % 1;
      const a1 = this.ler(this.escrita - 2 - this.fase * this.janela);
      const a2 = this.ler(this.escrita - 2 - f2 * this.janela);
      const g1 = Math.sin(Math.PI * this.fase) ** 2;
      const g2 = Math.sin(Math.PI * f2) ** 2; // g1 + g2 = 1
      sai[i] = a1 * g1 + a2 * g2;
      this.escrita = (this.escrita + 1) % this.tamanho;
    }
    return true;
  }
}

registerProcessor('orbyt-tom', OrbytTom);
