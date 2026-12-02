'use strict';

// Áudio da conversa vira fato no handoff: ele tem de ser transcrito (não pode cair por uma falha passageira do
// serviço) e o texto não pode trazer o que o Whisper inventa em silêncio ou ruído (frases de legenda de vídeo, a
// mesma palavra em laço) — isso entraria no report como se o lead tivesse dito.

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Falha que passa sozinha (limite de uso, serviço sobrecarregado, rede): vale tentar de novo. */
const falhaPassageira = (e) => /Groq respondeu (408|409|425|429|5\d\d)\b|demorou demais|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|network/i.test(String((e && e.message) || e));
/** O modelo pedido não existe ou foi desligado: tenta com outro. */
const modeloRecusado = (e) => /Groq respondeu (400|404)\b[\s\S]*(model|decommission|deprecat|not found|does not exist)/i.test(String((e && e.message) || e));

// Frases que o Whisper inventa em ruído (vêm de legendas de vídeo do treino dele): ninguém fala isso num áudio de venda.
const INVENCOES = /\blegendas? (por|pela) [^.!?]*|\blegendas pela comunidade[^.!?]*|\bamara\.org\b|obrigad[oa] por assistir[^.!?]*|inscreva-se no (nosso )?canal[^.!?]*|at[ée] o pr[óo]ximo v[íi]deo[^.!?]*|\bsubt[íi]tulos? (por|realizados)[^.!?]*/gi;

/** Tira as invenções conhecidas, o laço sem pontuação ("an an an an") e a mesma frase repetida 3+ vezes seguidas. */
function limparTextoDeAudio(texto) {
  // Primeiro o que tem ponto no meio ("Amara.org"), senão a quebra em frases corta a invenção ao meio.
  const base = String(texto || '').replace(/\bamara\.org\b/gi, ' ').replace(INVENCOES, ' ');
  const frases = base.match(/[^.!?]+[.!?]*/g) || [];
  const chave = (f) => String(f || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const semLaco = frases.filter((f, i) => !(chave(f) && chave(f) === chave(frases[i - 1]) && chave(f) === chave(frases[i - 2]))).join('');
  return semLaco
    .replace(/(?<![\p{L}\p{N}])((?:[\p{L}\p{N}]+[\s,]+){0,3}[\p{L}\p{N}]+)(?:[\s,]+\1(?![\p{L}\p{N}])){3,}/giu, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s.,;!?-]+$/, '')
    .replace(/^[\s.,;!?-]+/, '')
    .trim();
}

/**
 * Transcreve com insistência: até 3 tentativas (a 3ª no modelo turbo), esperando entre elas, só para falhas que
 * passam sozinhas ou modelo recusado. Erro de verdade (arquivo inválido, chave errada) não insiste.
 * @param {(opcoes: {modelo: string, timeoutMs: number}) => Promise<string>} pedir
 */
async function transcreverComInsistencia(pedir, { modelo = 'whisper-large-v3', esperasMs = [1500, 4000] } = {}) {
  const tentativas = [modelo, modelo, 'whisper-large-v3-turbo'];
  let ultimo;
  for (let i = 0; i < tentativas.length; i++) {
    try {
      return limparTextoDeAudio(await pedir({ modelo: tentativas[i], timeoutMs: Number(process.env.GROQ_TIMEOUT_AUDIO_MS) || 25000 }));
    } catch (e) {
      ultimo = e;
      if (!falhaPassageira(e) && !modeloRecusado(e)) throw e;
      if (i < tentativas.length - 1) await espera(esperasMs[Math.min(i, esperasMs.length - 1)]);
    }
  }
  throw ultimo;
}

module.exports = { transcreverComInsistencia, limparTextoDeAudio, falhaPassageira, modeloRecusado };
