'use strict';
// Conferência do report contra a conversa: o que não tem prova sai, o que está errado é corrigido, número que ninguém
// disse nunca fica — e, se a auditoria falhar, o report sai marcado como NÃO conferido. IA SIMULADA, sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ANTHROPIC_API_KEY = 'chave-falsa';
process.env.LLM_PROVIDER = 'anthropic';
const { conferirReport, numerosDe, SEM_PROVA_OBRIGATORIA } = require('../src/conferencia');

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
    { titulo: 'Perfil e momento', numerada: false, itens: ['Loja de roupas faturando R$45 mil por mês.', 'Fatura R$540 mil por ano.'] },
    { titulo: 'Portas que devem ser fechadas', numerada: true, itens: ['Experiência ruim: já foi enganada por outra mentoria — abrir com prova social.'] },
  ],
  dores: [{ dor: 'Vende no improviso', intensidade: 3, porque: 'Disse que quer sair do improviso.' }],
  conversa: ['Ana confirmou o investimento de R$3 mil.'],
  sinais_compra: ['Confirmou o investimento de R$3 mil'],
  timing: { status: 'pronto', titulo: 'Pronta', porque: 'Confirmou o valor.' },
});

test('números: o mesmo valor escrito de jeitos diferentes é o mesmo número', () => {
  const um = (t) => [...numerosDe(t)];
  assert.deepEqual(um('R$ 3.000'), ['3000']);
  assert.deepEqual(um('3 mil'), ['3000']);
  assert.deepEqual(um('três mil'), ['3000']);
  assert.deepEqual(um('3k'), ['3000']);
  assert.deepEqual(um('quarenta e cinco mil'), ['45000']);
  assert.deepEqual(um('R$ 2M'), ['2000000']);
  assert.deepEqual(um('1,5 milhão'), ['1500000']);
  assert.deepEqual(um('entre 3 e 5 mil'), ['3000', '5000'], 'no report, a faixa pede os dois valores com o "mil"');
  assert.ok(numerosDe('de 3 a 5 mil', { fonte: true }).has('3'), 'na conversa, a faixa vale dos dois jeitos');
});

test('conferência: corrige o que está errado, tira o que não tem prova e nunca deixa número que ninguém disse', async () => {
  const dados = reportBase();
  let pedido;
  const chamar = async (p) => {
    pedido = p;
    return {
      uso: { modelo: 'claude-sonnet-5', entrada: 100, saida: 50 },
      texto: JSON.stringify({ itens: [
        { id: 'r0', veredito: 'corrigir', corrigido: 'Investimento: A partir de R$3 mil — confirmou ("consigo sim")', prova: ['O investimento mínimo é de R$ 3.000, consegue?', 'consigo sim'] },
        { id: 'r1', veredito: 'confere', prova: ['na verdade são 45 mil, me confundi'] },
        { id: 'r2', veredito: 'confere', prova: ['quero sair do improviso e ter previsibilidade'] },
        { id: 'r3', veredito: 'sem_prova', prova: [] }, // citou o marido: "sozinha" não vale e a auditora não corrigiu
        { id: 's0.0', veredito: 'confere', prova: ['na verdade são 45 mil'] },
        { id: 's0.1', veredito: 'confere', prova: ['na verdade são 45 mil'] }, // a auditora deixou passar a conta anual…
        { id: 's1.0', veredito: 'sem_prova', prova: [] },
        { id: 'd0', veredito: 'confere', prova: ['quero sair do improviso'] },
        { id: 'c0', veredito: 'corrigir', corrigido: 'Ana confirmou o investimento de R$3 mil.', prova: ['frase que não existe na conversa'] },
        { id: 'sc0', veredito: 'confere', prova: ['consigo sim'] },
        { id: 't', veredito: 'confere', prova: ['consigo sim'] },
      ] }),
    };
  };
  const r = await conferirReport(dados, CONVERSA, chamar);

  assert.match(pedido.userPrompt, /\[r0\] \(Resumo · Investimento\) R\$5 mil — confirmou\n {3}⚠ números que não aparecem na conversa: 5000/, 'a auditora é avisada do número sem fonte');
  assert.equal(dados.resumo.find((x) => x.rotulo === 'Investimento').valor, 'A partir de R$3 mil — confirmou ("consigo sim")', 'corrigido, sem repetir o rótulo');
  assert.equal(dados.resumo.find((x) => /Decisor/.test(x.rotulo)).valor, SEM_PROVA_OBRIGATORIA, 'linha obrigatória sem prova não some: vira confirmar na call');
  assert.deepEqual(dados.secoes.map((s) => s.titulo), ['Perfil e momento'], 'seção que ficou vazia sai');
  assert.deepEqual(dados.secoes[0].itens, ['Loja de roupas faturando R$45 mil por mês.'], '…mas o código tira os R$540 mil que ninguém disse');
  assert.deepEqual(dados.conversa, [], 'correção com prova que não está na conversa não entra: a frase sai');
  assert.equal(dados.timing.porque, 'Confirmou o valor.');
  assert.deepEqual({ feita: r.feita, checados: r.checados, corrigidos: r.corrigidos, removidos: r.removidos }, { feita: true, checados: 11, corrigidos: 1, removidos: 4 });
});

test('conferência: a auditoria falhou — o report segue como veio e sai marcado como NÃO conferido', async () => {
  const dados = reportBase();
  const antes = JSON.stringify(dados);
  const r = await conferirReport(dados, CONVERSA, async () => { throw new Error('A IA demorou demais'); });
  assert.equal(r.feita, false);
  assert.equal(JSON.stringify(dados), antes);
  const semItens = await conferirReport(reportBase(), CONVERSA, async () => ({ texto: JSON.stringify({ lead: 'x' }) }));
  assert.equal(semItens.feita, false);
});

test('conferência: a auditora pulou afirmações — sem resposta para muitas, o report não é dado como conferido', async () => {
  const dados = reportBase();
  const r = await conferirReport(dados, CONVERSA, async () => ({ texto: JSON.stringify({ itens: [{ id: 'r2', veredito: 'confere', prova: ['quero sair do improviso'] }] }) }));
  assert.equal(r.feita, false);
  assert.ok(!dados.secoes[0].itens.includes('Fatura R$540 mil por ano.'), 'mesmo sem resposta, número sem fonte sai');
});

test('report do WhatsApp Web: a conferência roda depois da IA e o handoff diz que foi conferido', async () => {
  const fetchReal = global.fetch;
  const ferramentas = [];
  global.fetch = async (url, opts = {}) => {
    if (!String(url).includes('api.anthropic.com')) throw new Error('chamada externa inesperada');
    const corpo = JSON.parse(opts.body);
    const nome = corpo.tools[0].name;
    ferramentas.push(nome);
    const input = nome === 'conferencia'
      ? { itens: [{ id: 'r0', veredito: 'corrigir', corrigido: 'A partir de R$3 mil — confirmou', prova: ['consigo sim'] }] }
      : { lead: 'Ana', resumo: [{ rotulo: 'Investimento', valor: 'R$5 mil' }], secoes: [{ titulo: 'Perfil e momento', itens: [] }], citacoes: [] };
    return { ok: true, status: 200, json: async () => ({ model: 'claude-sonnet-5', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'tool_use', input }] }) };
  };
  try {
    const report = require('../src/report');
    const dados = await report.dadosDireto({
      nome: 'Ana',
      mensagens: [
        { from: 'eu', type: 'texto', content: 'O investimento mínimo é de R$ 3.000, consegue?', timestamp: '2026-11-20T13:00:00.000Z' },
        { from: 'eles', type: 'texto', content: 'consigo sim', timestamp: '2026-11-20T13:01:00.000Z' },
      ],
    });
    assert.deepEqual(ferramentas.slice(-1), ['conferencia']);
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
