// Gera os ícones do app desktop a partir de ../assets/logo.svg
// Uso: npm run icones
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const aqui = dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(join(aqui, '..', 'assets', 'logo.svg'), 'utf8');
mkdirSync(join(aqui, 'build'), { recursive: true });

// 512 px: o electron-builder gera o .ico do Windows a partir deste PNG
for (const [nome, tamanho] of [['icon.png', 512], ['bandeja.png', 32]]) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: tamanho } }).render().asPng();
  writeFileSync(join(aqui, 'build', nome), png);
  console.log(`build/${nome} (${tamanho}px)`);
}
