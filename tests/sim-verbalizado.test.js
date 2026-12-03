'use strict';
// Handoff do Luciano: ele confirmou na pergunta direta que decide sem a esposa ("sim, mas busco ajuda dela quando
// preciso de mais certeza") e disse que a mentoria seria a renda principal ("acredito que seja sim… a única fonte de
// renda"). O handoff saiu com "busca a cônjuge… confirmar participação dela" e renda "em aberto" — o closer entra
// inseguro. O "sim" verbalizado vale, sem ressalva. Conversa inventada.
const test = require('node:test');
const assert = require('node:assert/strict');
const { lerResposta, blocoDeLeitura } = require('../src/respostas');
const { SYSTEM_PROMPT } = require('../src/report');
const { PADRAO, PADROES_ANTIGOS, VERSAO } = require('../src/baseInicial');
const crypto = require('crypto');

test('"acredito que seja sim" e "creio que sim" são SIM; "acho que" e "acredito que não" seguem fora', () => {
  for (const t of ['Acredito que seja sim... A única fonte de renda.', 'acredito que sim', 'Creio que sim']) assert.equal(lerResposta(t).leitura, 'sim', t);
  assert.equal(lerResposta('acho que consigo sim').leitura, 'em aberto');
  assert.notEqual(lerResposta('acredito que não').leitura, 'sim');
});

test('"sim, mas busco ajuda dela" é SIM e vai para o bloco de leitura dizendo que o "mas" não vira ressalva', () => {
  const l = lerResposta('Sim, mas busco ajuda dela quando preciso ter mais certeza');
  assert.equal(l.leitura, 'sim');
  const bloco = blocoDeLeitura([
    '[10:00] VENDEDOR: Você tem autonomia para decidir sem consultar a sua esposa?',
    '[10:01] LEAD: Sim, mas busco ajuda dela quando preciso ter mais certeza',
    '[10:02] VENDEDOR: Seria para ser sua renda principal?',
    '[10:03] LEAD: Acredito que seja sim. A única fonte de renda.',
  ].join('\n'));
  assert.match(bloco, /busco ajuda dela[\s\S]*o lead AFIRMA[\s\S]*não vira ressalva/);
  assert.match(bloco, /Acredito que seja sim[\s\S]*o lead AFIRMA/);
});

test('o prompt manda a autonomia confirmada vencer e proíbe ressalva no handoff', () => {
  assert.match(SYSTEM_PROMPT, /AUTONOMIA CONFIRMADA VENCE[\s\S]*proibido "busca a cônjuge"[\s\S]*"confirmar participação dela"/);
  assert.match(SYSTEM_PROMPT, /SIM VERBALIZADO É SIM[\s\S]*"Acredito que seja sim"[\s\S]*= SIM/);
});

test('a base sobe para v5 e o texto de qualificação v4 (sem edição) é trocado pelo novo', () => {
  assert.ok(VERSAO >= 5);
  assert.ok(PADROES_ANTIGOS.has('2bc35f670be81108'));
  const dig = crypto.createHash('sha256').update(PADRAO.qualificacao).digest('hex').slice(0, 16);
  assert.ok(!PADROES_ANTIGOS.has(dig));
  assert.match(PADRAO.qualificacao, /confirma que decide sozinho, vale o que ele verbalizou/);
});
