'use strict';

// Leitura das respostas que mais confundem no português falado do WhatsApp — sem IA, sem custo.
// "Não, isso eu tenho sim" é SIM (o "sim" do fim manda; o "não" do começo é correção ou hesitação);
// "tenho não" e "não tenho não" são NÃO; "não tem problema" é SIM; "acho que sim", "vou ver" ficam em aberto.
// O resultado vai junto da conversa para a IA do report e para a conferente (só as respostas difíceis, poucas
// linhas), e a conferência usa a mesma leitura como trava: afirmação que diz o contrário da resposta volta.

const sa = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Verbos com que o lead responde ("tenho", "consigo", "dá", "é", "posso"...).
const V = '(?:tenho|tem|temos|teria|consigo|consegue|conseguimos|conseguiria|da|daria|posso|pode|podemos|quero|queremos|vou|vamos|e|eh|sou|somos|estou|esta|to|faco|faz|decido|decidimos|cabe|rola|topo|aceito|participo|participa|vai|vem|venho|invisto|investimos|tenho condicoes|tem condicoes)';
const SIM_ENFATICO = new RegExp(`\\b${V}\\s+sim\\b|\\bclaro que sim\\b|\\bcom certeza\\b|\\bcerteza que sim\\b|\\bsim sim\\b|\\bpode sim\\b|\\bisso mesmo\\b|\\bexatamente\\b`);
const NAO_ENFATICO = new RegExp(`\\b${V}\\s+nao\\b(?!\\s+(?:so|somente|apenas)\\b)|\\bnao\\s+(?:\\w+\\s+){1,3}nao\\b|\\bclaro que nao\\b|\\bde jeito nenhum\\b|\\bnem pensar\\b|\\bde forma alguma\\b`);
const NAO_SIMPLES = new RegExp(`\\b(?:nao|n|nem)\\s+(?:${V}|tenho como|tem como|tenho esse|tenho essa|tenho o|tenho a|da pra|da para|consigo agora|vou conseguir|posso agora)\\b|\\bainda nao\\b|\\bno momento nao\\b|\\bagora nao\\b|\\binfelizmente\\b|\\bnenhum\\b|\\bnenhuma\\b|\\bsem condic`);
// "Não" que concorda: o lead diz sim negando o problema.
const NAO_QUE_E_SIM = /\b(?:nao|sem)\s+(?:tem\s+|ha\s+|vejo\s+|teria\s+)?(?:problema|problemas|erro|crise|stress|estresse)(?:\s+(?:nenhum|algum))?\b|\bnao tem como nao\b|\bnao vejo por que nao\b|\bpor que nao\b|\bnao me importo\b|\bnao tem por que nao\b/;
const EM_ABERTO = /\b(?:talvez|acho que|acredito que|depende|vou ver|vou pensar|vou analisar|preciso ver|tenho que ver|nao sei|n sei|quem sabe|mais ou menos|nao tenho certeza|pode ser que|se der|vamos ver|veremos|nao garanto)\b/;
const SIM_SIMPLES = /^(?:sim+|s|ss|sim senhor|tenho|temos|consigo|conseguimos|da|da sim|posso|pode ser|ok+|okay|blz|beleza|fechado|tranquilo|tranquila|de boa|isso|isso ai|aham|uhum|claro|bora|vamos|com certeza|perfeito|certo|combinado|show|top|positivo|confirmado|tenho sim|consigo sim)\b/;
const MAS = /\b(?:mas|porem|so que|entretanto|contudo)\b/;

/**
 * A leitura de uma resposta do lead.
 * @returns {{ leitura: 'sim'|'nao'|'em aberto'|'', dificil: boolean, motivo: string }}
 *   dificil = é do tipo que costuma ser lido errado (começa com "não" e é SIM, dupla negação, "sim, mas"...).
 */
function lerResposta(texto) {
  // vírgula e ponto ficam (como " , "): "não, tenho" é diferente de "não tenho"
  const t = sa(texto).replace(/[.,;:!?…]+/g, ' , ').replace(/["“”'()*_~-]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '').trim();
  if (!t) return { leitura: '', dificil: false, motivo: '' };
  const comecaComNao = /^(?:nao|n|nao nao)\b/.test(t);
  const comecaComSim = /^(?:sim|s|ss|claro|tenho|consigo)\b/.test(t);
  const simEnf = SIM_ENFATICO.exec(t);
  const naoEnf = NAO_ENFATICO.exec(t);
  const concorda = NAO_QUE_E_SIM.exec(t);
  // "Acredito que seja sim" / "creio que sim": é o jeito educado de confirmar — vale como SIM.
  const creioQueSim = /\b(?:acredito|creio)\s+que\s+(?:(?:seja|e|vai ser|sera|sim)\s+)?sim\b/.test(t) && !NAO_ENFATICO.test(t);
  const aberto = creioQueSim ? null : EM_ABERTO.exec(t);
  const mas = MAS.test(t);

  // "Sim, mas agora não consigo": as duas partes valem — é um NÃO por enquanto.
  if ((comecaComSim || simEnf) && mas && (naoEnf || NAO_SIMPLES.test(t.slice(t.search(MAS))))) {
    return { leitura: 'nao', dificil: true, motivo: 'começa concordando, mas depois do "mas" diz que não — vale o não (por enquanto)' };
  }
  if (simEnf && !naoEnf) {
    if (aberto) return { leitura: 'em aberto', dificil: true, motivo: `"${aberto[0]}" deixa em aberto — não é confirmação` };
    return {
      leitura: 'sim',
      dificil: comecaComNao || /\bnao\b/.test(t),
      motivo: comecaComNao
        ? `"${simEnf[0]}" confirma; o "não" do começo não nega (é correção/hesitação)`
        : `"${simEnf[0]}" confirma`,
    };
  }
  if (naoEnf) {
    return { leitura: 'nao', dificil: !/^(?:nao|n)\b/.test(t) || /\bsim\b/.test(t) || /\bnao\b.*\bnao\b/.test(t), motivo: `"${naoEnf[0]}" nega` };
  }
  if (concorda && !NAO_SIMPLES.test(t.replace(concorda[0], ' '))) {
    return { leitura: 'sim', dificil: true, motivo: `"${concorda[0]}" é concordância (não é recusa)` };
  }
  if (aberto) return { leitura: 'em aberto', dificil: /\bsim\b/.test(t) || SIM_SIMPLES.test(t), motivo: `"${aberto[0]}" deixa em aberto — não é confirmação` };
  if (NAO_SIMPLES.test(t)) return { leitura: 'nao', dificil: /\bsim\b/.test(t), motivo: 'resposta negativa' };
  if (comecaComNao) {
    // "Não, tenho" / "não não, consigo": começa com não e afirma sem negar o verbo — é SIM de correção.
    // Só com verbo de ter/conseguir: "não, eu decido sozinho" depende da pergunta e fica com a IA.
    const resto = t.replace(/^(?:nao|n)(?:[\s,]+nao)*[\s,]*/, '');
    const verbo = /^(?:(?:eu|a gente|nos|isso|esse|essa|o|a|valor|dinheiro|investimento)\s+){0,3}(tenho|temos|consigo|conseguimos|da|posso|podemos|invisto|tenho condicoes)\b/.exec(resto);
    if (/^(?:nao|n)(?:[\s,]+(?:nao|n))*\s*,/.test(t) && verbo && !/\bnao\b/.test(resto)) {
      return { leitura: 'sim', dificil: true, motivo: `o "não" do começo responde/corrige o vendedor; o resto ("${verbo[1]}") afirma` };
    }
    return { leitura: 'nao', dificil: false, motivo: 'resposta negativa' };
  }
  if (creioQueSim) return { leitura: 'sim', dificil: true, motivo: '"acredito que sim" é o jeito educado de confirmar — vale como sim' };
  if (SIM_SIMPLES.test(t)) return mas
    ? { leitura: 'sim', dificil: true, motivo: 'confirma; o que vem depois do "mas" não desfaz o sim — não vira ressalva' }
    : { leitura: 'sim', dificil: false, motivo: 'confirmação' };
  return { leitura: '', dificil: false, motivo: '' };
}

const LINHA = /^\s*(?:\[[^\]]*\]\s*)?(LEAD|VENDEDOR|EU|CLIENTE)(?:\s*\([^)]*\))?\s*:\s*(.*)$/i;
const RESPONDENDO = /^\[respondendo a "([^"]*)"\]\s*(.*)$/;
const curto = (s, n = 140) => { const x = String(s || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };

/**
 * As respostas difíceis do lead na conversa formatada ("[10:02] LEAD: ..."), cada uma com a pergunta que respondeu.
 * @returns {Array<{ resposta, pergunta, leitura, motivo }>}
 */
function respostasDificeis(conversa, limite = 12) {
  const out = [];
  let ultimaDoVendedor = '';
  for (const bruta of String(conversa || '').split('\n')) {
    const m = LINHA.exec(bruta);
    if (!m) continue;
    const quem = m[1].toUpperCase();
    let fala = m[2];
    let respondeA = '';
    const r = RESPONDENDO.exec(fala);
    if (r) { respondeA = r[1]; fala = r[2]; }
    if (quem === 'VENDEDOR' || quem === 'EU') { ultimaDoVendedor = fala; continue; }
    // só respostas: o lead respondeu algo do vendedor (citou ou veio logo depois de uma pergunta)
    const pergunta = respondeA || ultimaDoVendedor;
    if (!pergunta) continue;
    for (const pedaco of fala.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕ])/).slice(0, 3)) {
      const l = lerResposta(pedaco);
      if (l.dificil && l.leitura) out.push({ resposta: curto(pedaco), pergunta: curto(pergunta), leitura: l.leitura, motivo: l.motivo });
    }
    if (out.length >= limite) break;
  }
  return out.slice(0, limite);
}

/** O bloco que vai depois da conversa no pedido à IA ('' quando não há resposta difícil). */
function blocoDeLeitura(conversa) {
  const lista = respostasDificeis(conversa);
  if (!lista.length) return '';
  const rotulo = { sim: 'o lead AFIRMA', nao: 'o lead NEGA', 'em aberto': 'EM ABERTO (não é confirmação)' };
  return '\n\nLEITURA DAS RESPOSTAS QUE MAIS CONFUNDEM (regras do português falado; confira com a conversa — vale a frase inteira do lead e o que ela responde):\n' +
    lista.map((x) => `- LEAD "${x.resposta}" (respondendo a: "${x.pergunta}") → ${rotulo[x.leitura]}: ${x.motivo}.`).join('\n');
}

// ---------------------------------------------------------------- trava da conferência
const OBJETO = '(?:o\\s+|a\\s+|esse\\s+|essa\\s+|este\\s+|esta\\s+)?(?:investimento|valor|dinheiro|capital|grana|verba|condic\\w*|capacidade|recursos?)';
/**
 * O que a linha do resumo afirma: 'sim' (tem/confirmou), 'nao' (não tem/recusou) ou '' (não dá para dizer).
 * Só para o investimento — é onde "não, isso eu tenho sim" vira erro grave.
 */
function polaridadeDaAfirmacao(texto) {
  const t = sa(texto);
  if (/nao ficou claro|confirmar no inicio|nao foi (falado|citado|mencionado|levantado|perguntado)|nao (falou|citou|mencionou)/.test(t)) return '';
  const nao = new RegExp(`\\b(?:nao|sem)\\s+(?:\\w+\\s+){0,2}(?:tem|possui|dispoe|consegue|confirmou|aceitou)\\b|\\bsem\\s+${OBJETO}|\\b(?:recusou|negou)\\b|\\bnao\\s+tem\\s+${OBJETO}`).test(t);
  const sim = /\b(?:confirmou|confirmado|tem|possui|dispoe|consegue|aceitou|topou|disse que tem|separado|guardado)\b/.test(t);
  if (nao && !/\b(?:nao precisa|sem (?:pedir|desconto|financiamento|parcelar|problema)|sem hesitar)\b/.test(t)) return 'nao';
  if (sim) return 'sim';
  return '';
}

/**
 * A afirmação de investimento contradiz a leitura da resposta do lead numa das provas?
 * @returns {string} '' quando não contradiz; senão o motivo para a 2ª conferência.
 */
function contradizResposta(afirmacao, provas) {
  const p = polaridadeDaAfirmacao(afirmacao);
  if (!p) return '';
  for (const prova of provas || []) {
    const l = lerResposta(prova);
    if (!l.leitura || l.leitura === 'em aberto') continue;
    if (l.leitura !== p && (l.dificil || l.leitura === 'sim')) {
      return `a prova "${curto(prova, 80)}" é um ${l.leitura === 'sim' ? 'SIM' : 'NÃO'} (${l.motivo}), mas a afirmação diz o contrário`;
    }
  }
  return '';
}

module.exports = { lerResposta, respostasDificeis, blocoDeLeitura, polaridadeDaAfirmacao, contradizResposta };
