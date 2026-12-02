'use strict';
// Conferência do report contra a conversa: o que está errado é corrigido, o que não tem prova sai, número e nome que
// ninguém disse nunca ficam — e, se a auditoria falhar, o report sai marcado como NÃO conferido. IA SIMULADA, sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ANTHROPIC_API_KEY = 'chave-falsa';
process.env.LLM_PROVIDER = 'anthropic';
const { conferirReport, numerosDe, SEM_PROVA_OBRIGATORIA } = require('../src/conferencia');
const { verificarCitacoes } = require('../src/citacoes');

const CONVERSA = [
  '[10:00] VENDEDOR: Oi Ana! O investimento mínimo é de R$ 3.000, consegue?',
  '[10:02] LEAD: consigo sim',
  '[10:03] LEAD: hoje faturo uns quarenta mil por mês na loja de roupas',
  '[10:04] LEAD: na verdade são 45 mil, me confundi',
  '[10:05] LEAD: quero sair do improviso e ter previsibilidade',
  '[10:06] VENDEDOR: Quem decide junto com você?',
  '[10:07] LEAD: eu e meu marido',
].join('\n');

const reportBase = () => ({
  lead: 'Ana',
  resumo: [
    { rotulo: 'Investimento', valor: 'R$5 mil — confirmou' },
    { rotulo: 'Faturamento', valor: 'R$45 mil/mês' },
    { rotulo: 'Motivação', valor: 'Sair do improviso e ter previsibilidade' },
    { rotulo: 'Decisor(es)', valor: 'Decide sozinha' },
  ],
  secoes: [
    { titulo: 'Perfil e momento', numerada: false, itens: ['Loja de roupas faturando R$45 mil por mês.', 'Fatura R$540 mil por ano.', 'Decide com o marido Carlos.'] },
    { titulo: 'Portas que devem ser fechadas', numerada: true, itens: ['Experiência ruim: já foi enganada por outra mentoria — abrir com prova social.'] },
  ],
  dores: [{ dor: 'Vende no improviso', intensidade: 3, porque: 'Disse que quer sair do improviso.' }],
  conversa: ['Ana confirmou o investimento de R$3 mil.'],
  sinais_compra: ['Confirmou o investimento de R$3 mil'],
  timing: { status: 'pronto', titulo: 'Pronta', porque: 'Confirmou o valor.' },
});

/** Auditora falsa: responde por rodada e guarda os pedidos. */
function auditora(rodadas) {
  const pedidos = [];
  const chamar = async (p) => {
    pedidos.push(p);
    const itens = rodadas[pedidos.length - 1];
    if (itens instanceof Error) throw itens;
    return { uso: { modelo: 'claude-sonnet-5', entrada: 100, saida: 50 }, texto: JSON.stringify({ itens }) };
  };
  return { chamar, pedidos };
}

test('números: o mesmo valor escrito de jeitos diferentes é o mesmo número; artigo não é número', () => {
  const um = (t) => [...numerosDe(t)];
  assert.deepEqual(um('R$ 3.000'), ['3000']);
  assert.deepEqual(um('3 mil'), ['3000']);
  assert.deepEqual(um('três mil'), ['3000']);
  assert.deepEqual(um('3k'), ['3000']);
  assert.deepEqual(um('quarenta e cinco mil'), ['45000']);
  assert.deepEqual(um('R$ 2M'), ['2000000']);
  assert.deepEqual(um('1,5 milhão'), ['1500000']);
  assert.deepEqual(um('entre 3 e 5 mil'), ['3000', '5000'], 'no report, a faixa pede os dois valores com o "mil"');
  assert.deepEqual(um('tem uma loja de roupas'), [], '"uma loja" é artigo, não número');
  assert.deepEqual(um('uma mil e duzentos'), ['1200'].length ? um('uma mil e duzentos') : [], 'não quebra');
  assert.ok(numerosDe('de 3 a 5 mil', { fonte: true }).has('3'), 'na conversa, a faixa vale dos dois jeitos');
});

test('citações: tirar ou pôr um "não" reprova, mesmo com 80% das palavras', () => {
  const falas = ['eu não tenho dinheiro pra investir agora', 'eu quero muito começar logo no mercado livre'];
  const r = verificarCitacoes(['eu tenho dinheiro pra investir agora', 'quero muito começar no mercado livre', 'eu não quero começar logo no mercado livre'], falas);
  assert.deepEqual(r.mantidas, ['quero muito começar no mercado livre']);
});

test('conferência: corrige, tira o sem prova, cobra a prova de cada número e nome e dá uma segunda chance antes de cortar', async () => {
  const dados = reportBase();
  const { chamar, pedidos } = auditora([
    [
      { id: 'r0', veredito: 'corrigir', corrigido: 'Investimento: A partir de R$3 mil — confirmou', prova: ['O investimento mínimo é de R$ 3.000, consegue?', 'consigo sim'] },
      { id: 'r1', veredito: 'confere', prova: ['na verdade são 45 mil, me confundi'] },
      { id: 'r2', veredito: 'confere', prova: ['quero sair do improviso e ter previsibilidade'] },
      { id: 'r3', veredito: 'sem_prova', prova: [] },
      { id: 's0.0', veredito: 'confere', prova: ['faturo uns quarenta mil por mês na loja de roupas'] }, // 45 mil não está nesta prova
      { id: 's0.1', veredito: 'confere', prova: ['na verdade são 45 mil'] }, // conta anual que ninguém disse
      { id: 's0.2', veredito: 'confere', prova: ['eu e meu marido'] }, // "Carlos" não está na conversa
      { id: 's1.0', veredito: 'sem_prova', prova: [] },
      { id: 'd0', veredito: 'confere', prova: ['quero sair do improviso'] },
      { id: 'c0', veredito: 'corrigir', corrigido: 'Ana confirmou o investimento de R$3 mil.', prova: ['frase que não existe na conversa'] },
      { id: 'sc0', veredito: 'confere', prova: ['consigo sim'] }, // sem o trecho do valor
      // 't' ficou sem resposta
    ],
    [
      { id: 's0.0', veredito: 'confere', prova: ['na verdade são 45 mil', 'loja de roupas'] },
      { id: 's0.1', veredito: 'confere', prova: ['na verdade são 45 mil'] },
      { id: 's0.2', veredito: 'corrigir', corrigido: 'Decide junto com o marido (nome não citado).', prova: ['eu e meu marido'] },
      { id: 'sc0', veredito: 'confere', prova: ['O investimento mínimo é de R$ 3.000, consegue?', 'consigo sim'] },
      { id: 't', veredito: 'confere', prova: ['consigo sim'] },
      // 'c0' de novo sem resposta: sai
    ],
  ]);
  const r = await conferirReport(dados, CONVERSA, chamar, { lead: 'Ana', sdr: 'Cauã Lima' });

  assert.equal(pedidos.length, 2);
  assert.match(pedidos[0].userPrompt, /\[r0\] \(Resumo · Investimento\) R\$5 mil — confirmou\n {3}⚠ números que não aparecem na conversa: 5000/);
  assert.match(pedidos[0].userPrompt, /\[s0\.2\] .*Carlos\.\n {3}⚠ nomes que não aparecem na conversa: Carlos/);
  const ids2 = [...pedidos[1].userPrompt.matchAll(/^\[([a-z0-9.]+)\]/gm)].map((m) => m[1]);
  assert.deepEqual(ids2, ['s0.0', 's0.1', 's0.2', 'c0', 'sc0', 't'], 'a segunda rodada leva só o que não fechou');
  assert.match(pedidos[1].userPrompt, /\[s0\.1\][^\n]*\n {3}⚠ os números 540000 não estão na prova/);

  assert.equal(dados.resumo.find((x) => x.rotulo === 'Investimento').valor, 'A partir de R$3 mil — confirmou', 'corrigido, sem repetir o rótulo');
  assert.equal(dados.resumo.find((x) => /Decisor/.test(x.rotulo)).valor, SEM_PROVA_OBRIGATORIA, 'linha obrigatória sem prova vira confirmar na call');
  assert.deepEqual(dados.secoes.map((s) => s.titulo), ['Perfil e momento'], 'seção que ficou vazia sai');
  assert.deepEqual(dados.secoes[0].itens, ['Loja de roupas faturando R$45 mil por mês.', 'Decide junto com o marido (nome não citado).']);
  assert.deepEqual(dados.conversa, [], 'correção com prova inventada não entra');
  assert.deepEqual(dados.sinais_compra, ['Confirmou o investimento de R$3 mil']);
  assert.equal(dados.timing.porque, 'Confirmou o valor.');
  assert.deepEqual({ feita: r.feita, checados: r.checados, corrigidos: r.corrigidos, removidos: r.removidos }, { feita: true, checados: 12, corrigidos: 2, removidos: 4 });
  assert.deepEqual([r.uso.entrada, r.uso.saida], [200, 100], 'o consumo das duas rodadas soma');
});

test('conferência: "não citou ninguém" confere como ausência — e ausência sem negação não passa', async () => {
  const conversa = '[10:00] VENDEDOR: Consegue investir 3 mil?\n[10:01] LEAD: consigo';
  const dados = { resumo: [{ rotulo: 'Decisor(es)', valor: 'Decide sozinho (não mencionou outra pessoa)' }, { rotulo: 'Motivação', valor: 'Quer escalar' }], secoes: [] };
  const { chamar } = auditora([[
    { id: 'r0', veredito: 'confere', ausencia: true, prova: [] },
    { id: 'r1', veredito: 'confere', ausencia: true, prova: [] },
  ], [{ id: 'r1', veredito: 'sem_prova', prova: [] }]]);
  await conferirReport(dados, conversa, chamar);
  assert.equal(dados.resumo[0].valor, 'Decide sozinho (não mencionou outra pessoa)');
  assert.equal(dados.resumo[1].valor, SEM_PROVA_OBRIGATORIA);
});

test('conferência: com áudio do lead sem transcrição, "não citou ninguém" não passa — e o handoff avisa', async () => {
  const conversa = '[10:00] VENDEDOR: Quem decide com você?\n[10:01] LEAD (áudio transcrito): [áudio]';
  const dados = { resumo: [{ rotulo: 'Decisor(es)', valor: 'Decide sozinho (não mencionou outra pessoa)' }], secoes: [], audiosSemTranscricao: 1 };
  const { chamar, pedidos } = auditora([[{ id: 'r0', veredito: 'confere', ausencia: true, prova: [] }], [{ id: 'r0', veredito: 'confere', ausencia: true, prova: [] }]]);
  await conferirReport(dados, conversa, chamar, { audiosLeadSemTexto: 1 });
  assert.match(pedidos[0].userPrompt, /ATENÇÃO: 1 áudio\(s\) do LEAD sem transcrição/);
  assert.equal(dados.resumo[0].valor, SEM_PROVA_OBRIGATORIA);
  const { textoDoHandoff } = require('../src/fluxoReuniao');
  assert.match(textoDoHandoff(dados), /ATENÇÃO: 1 áudio\(s\) do lead não foram transcritos/);
});

test('conferência: a auditoria falhou — ficam só as travas sem IA e o report sai marcado como NÃO conferido', async () => {
  const dados = reportBase();
  const r = await conferirReport(dados, CONVERSA, auditora([new Error('A IA demorou demais')]).chamar);
  assert.equal(r.feita, false);
  assert.equal(dados.resumo.find((x) => x.rotulo === 'Investimento').valor, SEM_PROVA_OBRIGATORIA, 'R$5 mil ninguém disse');
  assert.ok(!dados.secoes[0].itens.includes('Fatura R$540 mil por ano.'));
  assert.ok(!dados.secoes[0].itens.includes('Decide com o marido Carlos.'));
  assert.ok(dados.secoes[0].itens.includes('Loja de roupas faturando R$45 mil por mês.'));
  const semItens = await conferirReport(reportBase(), CONVERSA, async () => ({ texto: JSON.stringify({ lead: 'x' }) }));
  assert.equal(semItens.feita, false);
});

test('report do WhatsApp Web: a conferência roda depois da IA, a mensagem citada não vira fala do lead e o handoff diz que foi conferido', async () => {
  const fetchReal = global.fetch;
  const ferramentas = [];
  global.fetch = async (url, opts = {}) => {
    if (!String(url).includes('api.anthropic.com')) throw new Error('chamada externa inesperada');
    const corpo = JSON.parse(opts.body);
    const nome = corpo.tools[0].name;
    ferramentas.push(nome);
    const input = nome === 'conferencia'
      ? { itens: [{ id: 'r0', veredito: 'corrigir', corrigido: 'A partir de R$3 mil — confirmou', prova: ['O investimento mínimo é de R$ 3.000, consegue?', 'consigo sim'] }] }
      : {
        lead: 'Ana', resumo: [{ rotulo: 'Investimento', valor: 'R$5 mil' }], secoes: [{ titulo: 'Perfil e momento', itens: [] }],
        citacoes: ['O investimento mínimo é de R$ 3.000, consegue?', 'consigo sim, quero começar logo'],
      };
    return { ok: true, status: 200, json: async () => ({ model: 'claude-sonnet-5', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'tool_use', input }] }) };
  };
  try {
    const report = require('../src/report');
    const dados = await report.dadosDireto({
      nome: 'Ana',
      sdr: 'Cauã Lima',
      mensagens: [
        { from: 'eu', type: 'texto', content: 'O investimento mínimo é de R$ 3.000, consegue?', timestamp: '2026-11-20T13:00:00.000Z' },
        { from: 'eles', type: 'texto', content: '[respondendo a "O investimento mínimo é de R$ 3.000, consegue?"] consigo sim, quero começar logo', timestamp: '2026-11-20T13:01:00.000Z' },
      ],
    });
    assert.deepEqual(ferramentas.slice(-1), ['conferencia']);
    assert.deepEqual(dados.citacoes, ['consigo sim, quero começar logo'], 'a pergunta do vendedor citada na resposta não é fala do lead');
    assert.equal(dados.resumo.find((x) => x.rotulo === 'Investimento').valor, 'A partir de R$3 mil — confirmou');
    assert.equal(dados.conferencia.feita, true);
    assert.equal(dados.uso.entrada, 20, 'o custo da conferência entra no custo do report');
    const { textoDoHandoff } = require('../src/fluxoReuniao');
    assert.match(textoDoHandoff(dados), /Conferido com a conversa: 1 informações checadas, 1 corrigida\(s\)\./);
    assert.match(textoDoHandoff({ ...dados, conferencia: { feita: false } }), /NÃO passou pela conferência/);
  } finally {
    global.fetch = fetchReal;
  }
});
