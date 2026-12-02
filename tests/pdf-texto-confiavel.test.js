'use strict';
// O texto do PDF do report (usado quando o handoff é o PDF anexado) sai SEMPRE: antes, quando o último byte comprimido
// era uma quebra de linha (acontece por acaso, ~2 em 256), o leitor cortava esse byte e dizia que o PDF não tinha texto.
const test = require('node:test');
const assert = require('node:assert/strict');
const { gerarPdfBuffer } = require('../src/generatePdf');
const { textoDoPdf } = require('../src/textoDoPdf');

test('PDF do report: o texto é lido em 300 PDFs diferentes, sem nenhuma falha', async () => {
  const falhas = [];
  for (let i = 0; i < 300; i++) {
    const lead = `Lead ${i} Teste`;
    const buf = await gerarPdfBuffer({
      lead, sdr: 'Cauã Lima', resumo: [{ rotulo: 'Investimento', valor: `R$ ${i} mil para estoque` }], secoes: [], citacoes: [],
      abertura: `${lead}, o Cauã me passou o seu cenário número ${i * 7}. É isso mesmo?`,
    });
    const t = textoDoPdf(buf);
    if (!t.includes(`Investimento: R$ ${i} mil para estoque`)) falhas.push(i);
  }
  assert.deepEqual(falhas, []);
});
