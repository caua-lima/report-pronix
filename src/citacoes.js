'use strict';

// Confere, sem IA, se as citações do report são falas reais do lead. Uma "fala
// do lead" que ele nunca disse é o pior erro possível num handoff: o closer cita
// na reunião algo que o lead não falou.
//
// A regra é propositalmente generosa para não jogar fora citação boa (o modelo
// pode tirar pontuação, juntar duas frases da mesma mensagem ou usar "..."):
//   1) a citação (sem acento/pontuação/caixa) aparece inteira nas falas do lead; ou
//   2) pelo menos 80% das palavras dela aparecem, NA MESMA ORDEM, numa única fala
//      (ou em duas falas seguidas) — só para citações com 4 palavras ou mais — e
//      todo número da citação aparece na fala (trocar "100 mil" por "200 mil" é
//      exatamente o erro que isto existe para pegar).
// Citação curta (1 a 3 palavras) só vale se aparecer inteira.

/** Minúsculo, sem acento e sem pontuação: só letras/números separados por espaço. */
const norm = (s) =>
  String(s == null ? '' : s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const LIMIAR_PALAVRAS = 0.8;

const temDigito = (t) => /\d/.test(t);

/** Tamanho da maior subsequência comum entre duas listas de palavras (ordem preservada). */
function subsequenciaComum(a, b) {
  let anterior = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const atual = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      atual[j] = a[i - 1] === b[j - 1] ? anterior[j - 1] + 1 : Math.max(anterior[j], atual[j - 1]);
    }
    anterior = atual;
  }
  return anterior[b.length];
}

// Palavra que inverte o sentido: a citação aproximada não pode tirar nem pôr nenhuma ("não tenho dinheiro" virar
// "tenho dinheiro" passa nos 80% de palavras — é exatamente o erro que não pode passar).
const NEGACOES = new Set(['nao', 'nunca', 'nem', 'jamais', 'sem', 'ninguem', 'nada', 'nenhum', 'nenhuma', 'tampouco']);

/** Pares [i, j] da maior subsequência comum entre a (citação) e b (fala). */
function alinhar(a, b) {
  const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) t[i][j] = a[i - 1] === b[j - 1] ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]);
  }
  const pares = [];
  for (let i = a.length, j = b.length; i > 0 && j > 0;) {
    if (a[i - 1] === b[j - 1]) { pares.unshift([i - 1, j - 1]); i--; j--; } else if (t[i - 1][j] >= t[i][j - 1]) i--; else j--;
  }
  return pares;
}

/** A aproximação é um trecho compacto da fala e não tirou nem pôs negação. */
function mesmaPolaridade(palavras, janela) {
  const pares = alinhar(palavras, janela);
  if (!pares.length) return false;
  const usadosA = new Set(pares.map((p) => p[0]));
  const usadosB = new Set(pares.map((p) => p[1]));
  const ini = pares[0][1];
  const fim = pares[pares.length - 1][1];
  // Palavras catadas espalhadas pela fala (ou por duas falas) não são uma citação: o trecho tem de ser compacto.
  if (fim - ini + 1 > Math.ceil(palavras.length * 1.5) + 2) return false;
  if (palavras.some((w, i) => !usadosA.has(i) && NEGACOES.has(w))) return false;
  for (let j = ini; j <= fim; j++) if (!usadosB.has(j) && NEGACOES.has(janela[j])) return false;
  return true;
}

/**
 * @param {string[]} citacoes citações devolvidas pela IA
 * @param {string[]} falas    falas do lead (uma por mensagem; no modo manual, as linhas do texto)
 * @returns {{mantidas: string[], removidas: string[]}}
 */
function verificarCitacoes(citacoes, falas) {
  const fontes = (Array.isArray(falas) ? falas : []).map(norm).filter(Boolean);
  const todas = ` ${fontes.join(' ')} `;
  // Janelas de comparação: cada fala e cada par de falas seguidas (o modelo às vezes junta duas).
  const janelas = [];
  fontes.forEach((f, i) => {
    janelas.push(f.split(' '));
    if (i + 1 < fontes.length) janelas.push((f + ' ' + fontes[i + 1]).split(' '));
  });

  const mantidas = [];
  const removidas = [];
  for (const original of Array.isArray(citacoes) ? citacoes : []) {
    const q = norm(original);
    if (!q) {
      removidas.push(original);
      continue;
    }
    if (todas.includes(` ${q} `)) {
      mantidas.push(original);
      continue;
    }
    const palavras = q.split(' ');
    if (palavras.length >= 4) {
      const numeros = palavras.filter(temDigito);
      const melhor = janelas.reduce((m, j) => {
        const conjunto = new Set(j);
        if (!numeros.every((n) => conjunto.has(n))) return m; // número que a fala não tem: reprova
        const nota = subsequenciaComum(palavras, j) / palavras.length;
        if (nota < LIMIAR_PALAVRAS || !mesmaPolaridade(palavras, j)) return m; // tirou ou pôs um "não": reprova
        return Math.max(m, nota);
      }, 0);
      if (melhor >= LIMIAR_PALAVRAS) {
        mantidas.push(original);
        continue;
      }
    }
    removidas.push(original);
  }
  return { mantidas, removidas };
}

/** Impede que a conversa "feche" a marca <conversa> e injete instruções fora dela. */
function neutralizarMarcas(texto) {
  return String(texto == null ? '' : texto).replace(/<\s*\/?\s*conversa\s*>/gi, '[conversa]');
}

// "Nas palavras do lead" é vitrine do lead: fala real que esfria o closer (preço, medo, desconfiança,
// falta de dinheiro ou de tempo, dúvida, "vou pensar", reclamação) não entra, mesmo que a IA mande.
// Lista conservadora de expressões — "cara" (gíria) e "não" sozinho NÃO contam.
const DESANIMA = new RegExp(
  [
    '\\bcaros?\\b', 'muito car[oa]', '(t[aá]|achei|meio|bem) car[oa]', 'car[ií]ssim', 'salgad',
    'vou pensar', 'preciso pensar', 'deixa eu pensar', 'vou ver', 'depois eu vejo', 'mais pra frente', 'agora n[aã]o',
    'n[aã]o sei se', 'talvez', 'd[uú]vida', 'duvido', 'medo', 'receio', 'insegur', 'desconfi', 'golpe', 'engan', 'n[aã]o confio',
    'dif[ií]cil', 'complicad', 'n[aã]o consigo', 'n[aã]o posso', 'n[aã]o d[aá] (pra|para)',
    'n[aã]o tenho (dinheiro|grana|condi|como|tempo)', 'sem (dinheiro|grana|condi|tempo)', 'apertad',
    'd[ií]vida', 'endivid', 'preju[ií]zo', 'quebrei', 'falid', 'perdi (dinheiro|tudo)',
    'frustr', 'cansad', 'desanim', 'decepcion', 'incomod', 'n[aã]o funciona', 'n[aã]o deu certo',
  ].join('|'),
  'i'
);

/** true = fala que pode desanimar o closer (fica fora do report). */
const citacaoDesanimadora = (texto) => DESANIMA.test(String(texto || ''));

module.exports = { verificarCitacoes, neutralizarMarcas, norm, citacaoDesanimadora };
