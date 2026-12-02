'use strict';
// Áudio da conversa: não cai por falha passageira do serviço e não traz o que o Whisper inventa em silêncio.
const test = require('node:test');
const assert = require('node:assert/strict');
const { transcreverComInsistencia, limparTextoDeAudio } = require('../src/audioConfiavel');

test('transcrição: falha passageira (limite, 5xx, demora) tenta de novo; a 3ª tentativa vai no modelo turbo', async () => {
  const pedidos = [];
  const erros = [new Error('Groq respondeu 429: rate limit'), new Error('A transcrição demorou demais. Tente de novo.')];
  const texto = await transcreverComInsistencia(async (o) => {
    pedidos.push(o.modelo);
    if (erros.length) throw erros.shift();
    return 'quero investir cinco mil';
  }, { modelo: 'whisper-large-v3', esperasMs: [1, 1] });
  assert.equal(texto, 'quero investir cinco mil');
  assert.deepEqual(pedidos, ['whisper-large-v3', 'whisper-large-v3', 'whisper-large-v3-turbo']);
});

test('transcrição: erro de verdade (arquivo inválido) não insiste; três falhas passageiras devolvem o erro', async () => {
  let vezes = 0;
  await assert.rejects(transcreverComInsistencia(async () => { vezes++; throw new Error('Groq respondeu 400: invalid file'); }, { esperasMs: [1, 1] }), /invalid file/);
  assert.equal(vezes, 1);
  vezes = 0;
  await assert.rejects(transcreverComInsistencia(async () => { vezes++; throw new Error('Groq respondeu 503: busy'); }, { esperasMs: [1, 1] }), /503/);
  assert.equal(vezes, 3);
});

test('transcrição: o que o Whisper inventa em silêncio não vira fala do lead', () => {
  assert.equal(limparTextoDeAudio('Legendas pela comunidade Amara.org'), '');
  assert.equal(limparTextoDeAudio('Obrigado por assistir!'), '');
  assert.equal(limparTextoDeAudio('Sim. Sim. Sim. Sim.'), 'Sim. Sim.');
  assert.equal(limparTextoDeAudio('consigo sim, pode marcar amanhã'), 'consigo sim, pode marcar amanhã');
});
