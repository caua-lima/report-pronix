'use strict';
// Leitura das respostas que mais confundem ("não, isso eu tenho sim" é TEM) — regras, sem IA — e a trava da
// conferência que não deixa o investimento sair lido ao contrário. IA SIMULADA, sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ANTHROPIC_API_KEY = 'chave-falsa';
process.env.LLM_PROVIDER = 'anthropic';
const { lerResposta, respostasDificeis, blocoDeLeitura, contradizResposta, polaridadeDaAfirmacao } = require('../src/respostas');
const { conferirReport, SEM_PROVA_OBRIGATORIA } = require('../src/conferencia');

const CASOS = [
  // começa com "não" e é SIM
  ['Não, isso eu tenho sim', 'sim'], ['não, consigo sim', 'sim'], ['Não. Tenho sim, pode ficar tranquilo', 'sim'],
  ['Não, tenho', 'sim'], ['nao nao, consigo tranquilo', 'sim'], ['Não, tenho o valor guardado', 'sim'],
  ['Não tem problema', 'sim'], ['sem problema nenhum', 'sim'],
  // SIM comum
  ['Tenho sim', 'sim'], ['da sim', 'sim'], ['Claro', 'sim'], ['ok', 'sim'], ['Com certeza', 'sim'], ['Sim', 'sim'], ['isso, tenho os 3 mil', 'sim'],
  // NÃO
  ['tenho não', 'nao'], ['não tenho não', 'nao'], ['Não tenho esse valor', 'nao'], ['Não, não tenho', 'nao'], ['Nao tenho', 'nao'],
  ['não consigo', 'nao'], ['Ainda não', 'nao'], ['Claro que não', 'nao'], ['Infelizmente não', 'nao'],
  ['Não tenho não, só depois do mês que vem', 'nao'], ['Sim, mas agora não consigo', 'nao'],
  // em aberto
  ['acho que consigo sim', 'em aberto'], ['vou ver com minha esposa', 'em aberto'], ['não sei ainda', 'em aberto'], ['talvez', 'em aberto'],
];

test('respostas: cada jeito de responder é lido certo', () => {
  for (const [texto, esperado] of CASOS) assert.equal(lerResposta(texto).leitura, esperado, texto);
});

test('respostas: "não, eu decido sozinho" não é forçado para sim — depende da pergunta (fica com a IA)', () => {
  assert.notEqual(lerResposta('Não, eu decido sozinho').leitura, 'sim');
});

test('respostas: as difíceis vão num bloco curto, com a pergunta que responderam; as fáceis não', () => {
  const conversa = [
    '[10:00] VENDEDOR: Você tem o investimento de 3 mil?',
    '[10:01] LEAD: Não, isso eu tenho sim',
    '[10:02] VENDEDOR: E quem decide?',
    '[10:03] LEAD: eu mesmo',
    '[10:04] VENDEDOR: Começa esse mês?',
    '[10:05] LEAD: [respondendo a "Começa esse mês?"] tenho não, só mês que vem',
  ].join('\n');
  const lista = respostasDificeis(conversa);
  assert.equal(lista.length, 2);
  assert.equal(lista[0].leitura, 'sim');
  assert.equal(lista[0].pergunta, 'Você tem o investimento de 3 mil?');
  assert.equal(lista[1].leitura, 'nao');
  const bloco = blocoDeLeitura(conversa);
  assert.match(bloco, /LEITURA DAS RESPOSTAS QUE MAIS CONFUNDEM/);
  assert.match(bloco, /"Não, isso eu tenho sim".*o lead AFIRMA/);
  assert.equal(blocoDeLeitura('[10:00] VENDEDOR: tem 3 mil?\n[10:01] LEAD: tenho'), '');
});

test('respostas: o que a linha de investimento afirma', () => {
  assert.equal(polaridadeDaAfirmacao('Não tem o investimento'), 'nao');
  assert.equal(polaridadeDaAfirmacao('Sem condições de investir agora'), 'nao');
  assert.equal(polaridadeDaAfirmacao('A partir de R$3.000 — lead confirmou'), 'sim');
  assert.equal(polaridadeDaAfirmacao('Tem os R$3 mil, sem pedir desconto'), 'sim');
  assert.equal(polaridadeDaAfirmacao(SEM_PROVA_OBRIGATORIA), '');
  assert.match(contradizResposta('Lead não tem o investimento', ['não, isso eu tenho sim']), /SIM/);
  assert.equal(contradizResposta('Tem o investimento de R$3 mil', ['não, isso eu tenho sim']), '');
});

test('conferência: investimento lido ao contrário ("não, isso eu tenho sim" = não tem) não passa, mesmo com a auditora dizendo "confere"', async () => {
  const conversa = '[10:00] VENDEDOR: O investimento é de R$ 3.000, você tem?\n[10:01] LEAD: Não, isso eu tenho sim';
  const dados = { lead: 'Ana', resumo: [{ rotulo: 'Investimento', valor: 'Não tem os R$3 mil' }] };
  const pedidos = [];
  const rodadas = [
    [{ id: 'r0', veredito: 'confere', prova: ['O investimento é de R$ 3.000, você tem?', 'Não, isso eu tenho sim'] }],
    [{ id: 'r0', veredito: 'corrigir', corrigido: 'Tem os R$3 mil — confirmou', prova: ['O investimento é de R$ 3.000, você tem?', 'Não, isso eu tenho sim'] }],
  ];
  const chamar = async (p) => { pedidos.push(p); return { uso: null, texto: JSON.stringify({ itens: rodadas[pedidos.length - 1] }) }; };
  await conferirReport(dados, conversa, chamar, { lead: 'Ana' });
  assert.equal(pedidos.length, 2, 'foi para a 2ª conferência');
  assert.match(pedidos[0].userPrompt, /LEITURA DAS RESPOSTAS QUE MAIS CONFUNDEM/);
  assert.match(pedidos[1].userPrompt, /é um SIM/);
  assert.equal(dados.resumo[0].valor, 'Tem os R$3 mil — confirmou');
});

test('conferência: se a auditora insiste no contrário, a linha obrigatória vira "confirmar no início da call" (nunca fica errada)', async () => {
  const conversa = '[10:00] VENDEDOR: O investimento é de R$ 3.000, você tem?\n[10:01] LEAD: Não, isso eu tenho sim';
  const dados = { lead: 'Ana', resumo: [{ rotulo: 'Investimento', valor: 'Não tem os R$3 mil' }] };
  const item = { id: 'r0', veredito: 'confere', prova: ['O investimento é de R$ 3.000, você tem?', 'Não, isso eu tenho sim'] };
  const chamar = async () => ({ uso: null, texto: JSON.stringify({ itens: [item] }) });
  await conferirReport(dados, conversa, chamar, { lead: 'Ana' });
  assert.equal(dados.resumo[0].valor, SEM_PROVA_OBRIGATORIA);
});
