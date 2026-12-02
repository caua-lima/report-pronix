'use strict';
// Testes dos content scripts REAIS (Instagram e WhatsApp) em DOM simulado (jsdom).
// Cobrem o que não pode quebrar — ler a conversa inteira, na ordem, com o remetente certo e
// os áudios no lugar — e as correções de captura da auditoria (A01, A03, A04, A05, A09).
const test = require('node:test');
const assert = require('node:assert/strict');
const { abrirPagina, montarInstagram, montarWhatsApp, esperar, indiceDoAudio, audioFake } = require('./helpers/dom');

const RESPOSTA_PDF = { ok: true, dados: { lead: 'X' }, arquivo: 'Report_X.pdf', arquivoBase64: 'AAAA' };

/** "Service worker" falso: transcreve devolvendo o índice do áudio; devolve um report pronto. */
function servidorFalso(opcoes = {}) {
  const chamadas = { transcricoes: 0, reports: [] };
  const aoEnviar = async (original) => {
    // As mensagens nascem na janela do jsdom (outro "realm"): copia para objetos do Node
    // para os asserts de igualdade profunda funcionarem.
    const msg = JSON.parse(JSON.stringify(original));
    if (msg.action === 'transcreverAudio') {
      chamadas.transcricoes++;
      if (opcoes.transcricaoFalha) return { ok: false, erro: 'falhou' };
      return { ok: true, texto: `transcrição do áudio ${indiceDoAudio(msg.base64)}` };
    }
    if (msg.action === 'reportFetch') {
      chamadas.reports.push(msg);
      if (opcoes.duplicado && !msg.forcarNovo) {
        return { ok: true, duplicado: true, existente: { id: 'abc', quando: Date.now(), lead: 'X', podeAbrir: true } };
      }
      return RESPOSTA_PDF;
    }
    if (msg.action === 'baixarExistente') {
      chamadas.baixou = msg;
      return { ok: true, arquivo: 'Report_Antigo.pdf', arquivoBase64: 'BBBB' };
    }
    return { ok: true };
  };
  return { aoEnviar, chamadas };
}

// Faltou transcrever algum áudio: a extensão lista os que faltaram e espera o SDR. Nos testes de leitura, o SDR
// escolhe "Gerar sem eles" (o teste da lista em si fica mais abaixo).
const terminou = (p) => {
  const sem = p.document.querySelector('#closer-report-badge [data-cr-acao="sem"]');
  if (sem && /Faltaram estes/.test(p.badge())) sem.click();
  return /Report pronto|conversa mudou|Nenhuma mensagem|Não achei|Falha|Já existe|Não gerei o report/i.test(p.badge());
};
const limpar = (m) => ({ from: m.from, type: m.type, content: m.content });

async function rodarInstagram(conversa, { visiveis = 6, servidor = servidorFalso(), url = 'https://www.instagram.com/direct/t/111/', durante, opcoes = {} } = {}) {
  const pagina = abrirPagina({ arquivo: 'extension/content-instagram.js', url, aoEnviar: servidor.aoEnviar });
  const cenario = montarInstagram(pagina, conversa, { visiveis, ...opcoes });
  if (durante) durante(pagina, cenario);
  pagina.iniciar();
  await esperar(() => terminou(pagina), { motivo: 'fim do job do Instagram' });
  return { pagina, cenario, servidor, envio: servidor.chamadas.reports[0] };
}

const CONVERSA = [
  { from: 'eu', texto: 'Oi, tudo bem?' },
  { from: 'eles', texto: 'Tudo sim!' },
  { from: 'eu', texto: 'Vi que você vende online.' },
  { from: 'eles', tipo: 'audio', dur: '0:12' },
  { from: 'eu', texto: 'Legal, quanto você fatura?' },
  { from: 'eles', texto: 'Uns 50 mil por mês.' },
  { from: 'eu', texto: 'Consegue investir 3 mil?' },
  { from: 'eles', tipo: 'audio', dur: '0:05' },
  { from: 'eles', texto: 'ok' },
  { from: 'eu', texto: 'Fechado então.' },
  { from: 'eles', texto: 'Bora' },
  { from: 'eu', texto: 'Te chamo amanhã' },
];
const esperadas = (conversa) =>
  conversa.map((m, i) =>
    m.tipo === 'audio'
      ? { from: m.from, type: 'audio', content: `transcrição do áudio ${m.indiceAudio != null ? m.indiceAudio : i}` }
      : { from: m.from, type: 'texto', content: m.texto }
  );

// ---------------------------------------------------------------- Instagram: leitura
test('Instagram: lê a conversa inteira numa lista virtualizada, na ordem, com remetente e áudios', async () => {
  const { envio, pagina } = await rodarInstagram(CONVERSA);
  assert.deepEqual(envio.mensagens.map(limpar), esperadas(CONVERSA));
  assert.match(pagina.badge(), /Report pronto/);
  assert.match(pagina.badge(), /2 áudio\(s\) transcrito\(s\)/);
  assert.equal(envio.nome, 'Contato Teste');
  pagina.fechar();
});

test('Instagram: conversa longa (60 mensagens) também sai completa e sem duplicar', async () => {
  const longa = Array.from({ length: 60 }, (_, i) => ({ from: i % 3 === 0 ? 'eu' : 'eles', texto: `mensagem ${i} da conversa longa` }));
  const { envio, pagina } = await rodarInstagram(longa);
  assert.deepEqual(envio.mensagens.map(limpar), esperadas(longa));
  pagina.fechar();
});

test('Instagram: mensagem repetida em seguida ("ok", "ok", "ok") NÃO é engolida (A05)', async () => {
  const conversa = [
    { from: 'eu', texto: 'Consegue investir 3 mil?' },
    { from: 'eles', texto: 'ok' },
    { from: 'eles', texto: 'ok' },
    { from: 'eles', texto: 'ok' },
    { from: 'eu', texto: 'Perfeito' },
    { from: 'eu', texto: 'Perfeito' },
    { from: 'eles', texto: 'kkk' },
  ];
  const { envio, pagina } = await rodarInstagram(conversa, { visiveis: 4 });
  assert.deepEqual(envio.mensagens.map(limpar), esperadas(conversa));
  pagina.fechar();
});

test('Instagram: dois áudios seguidos com a mesma duração continuam sendo dois (A05)', async () => {
  const conversa = [
    { from: 'eu', texto: 'Me conta mais' },
    { from: 'eles', tipo: 'audio', dur: '0:10', indiceAudio: 1 },
    { from: 'eles', tipo: 'audio', dur: '0:10', indiceAudio: 2 },
    { from: 'eu', texto: 'Entendi' },
  ];
  const { envio, pagina } = await rodarInstagram(conversa, { visiveis: 3 });
  assert.equal(envio.mensagens.filter((m) => m.type === 'audio').length, 2);
  assert.deepEqual(envio.mensagens.map((m) => m.content).filter((c) => c.startsWith('transcrição')), [
    'transcrição do áudio 1',
    'transcrição do áudio 2',
  ]);
  pagina.fechar();
});

test('Instagram: se a transcrição falha, o áudio entra como [áudio] e o report sai mesmo assim', async () => {
  const { envio, pagina } = await rodarInstagram(CONVERSA, { servidor: servidorFalso({ transcricaoFalha: true }) });
  assert.equal(envio.mensagens.filter((m) => m.content === '[áudio]').length, 2);
  assert.match(pagina.badge(), /0 de 2|2 áudio/);
  pagina.fechar();
});

// ---------------------------------------------------------------- Instagram: A04 (qualidade da captura)
test('Instagram: envia o resumo da captura (áudios achados e transcritos) ao servidor (A04)', async () => {
  const { envio, pagina } = await rodarInstagram(CONVERSA);
  assert.deepEqual(envio.captureQuality, { plataforma: 'instagram', versao: 'teste', mensagens: 12, audios: 2, audiosTranscritos: 2, mensagensVendedor: 6, mensagensLead: 6 });
  pagina.fechar();

  const parcial = await rodarInstagram(CONVERSA, { servidor: servidorFalso({ transcricaoFalha: true }) });
  assert.deepEqual(parcial.envio.captureQuality, { plataforma: 'instagram', versao: 'teste', mensagens: 12, audios: 2, audiosTranscritos: 0, mensagensVendedor: 6, mensagensLead: 6 });
  parcial.pagina.fechar();
});

// ---------------------------------------------------------------- Instagram: A03 (trava de conversa)
test('Instagram: se o SDR troca de conversa no meio da leitura, aborta e não manda nada (A03)', async () => {
  const servidor = servidorFalso();
  let passos = 0;
  const { pagina } = await rodarInstagram(CONVERSA, {
    servidor,
    durante: (p) => {
      // Depois de alguns passos de rolagem, o "usuário" abre outra conversa.
      const original = p.w.Element.prototype.scrollIntoView;
      p.w.Element.prototype.scrollIntoView = function (...a) {
        if (++passos === 3) p.w.history.pushState({}, '', '/direct/t/999/');
        return original.apply(this, a);
      };
    },
  });
  assert.equal(servidor.chamadas.reports.length, 0, 'nenhum report pode ser gerado com a conversa trocada');
  assert.match(pagina.badge(), /conversa mudou/i);
  pagina.fechar();
});

test('Instagram: o nome do contato é o do INÍCIO da leitura, não o do fim (A03)', async () => {
  const { envio, pagina } = await rodarInstagram(CONVERSA, {
    durante: (p) => {
      // O cabeçalho muda para outro nome só no final (durante a transcrição, quando o DOM já não importa).
      const original = p.w.chrome.runtime.sendMessage;
      p.w.chrome.runtime.sendMessage = (msg, cb) => {
        if (msg.action === 'transcreverAudio') p.document.querySelector('header span').textContent = 'Outra Pessoa';
        return original(msg, cb);
      };
    },
  });
  assert.equal(envio.nome, 'Contato Teste');
  pagina.fechar();
});

// ---------------------------------------------------------------- Instagram: A09 (duplicado)
test('Instagram: duplicado oferece abrir o existente sem chamar a IA de novo (A09)', async () => {
  const servidor = servidorFalso({ duplicado: true });
  const pagina = abrirPagina({ arquivo: 'extension/content-instagram.js', url: 'https://www.instagram.com/direct/t/111/', aoEnviar: servidor.aoEnviar });
  montarInstagram(pagina, CONVERSA, { visiveis: 6 });
  pagina.iniciar();
  await esperar(() => /Já existe/.test(pagina.badge()), { motivo: 'aviso de duplicado' });
  assert.equal(servidor.chamadas.reports.length, 1, 'só uma chamada de geração até o SDR decidir');
  const botoes = [...pagina.document.querySelectorAll('#closer-report-badge [data-cr-acao]')].map((b) => b.dataset.crAcao);
  assert.deepEqual(botoes.sort(), ['abrir', 'gerar']);

  pagina.document.querySelector('[data-cr-acao="abrir"]').click();
  await esperar(() => /Report pronto|existente/i.test(pagina.badge()) && !!servidor.chamadas.baixou, { motivo: 'abrir existente' });
  assert.equal(servidor.chamadas.baixou.id, 'abc');
  assert.equal(servidor.chamadas.reports.length, 1, 'abrir o existente não gera de novo');
  assert.match(pagina.document.querySelector('#closer-report-badge a').getAttribute('href'), /base64,BBBB/);
  pagina.fechar();
});

test('Instagram: no duplicado, "Gerar de novo" manda forcarNovo', async () => {
  const servidor = servidorFalso({ duplicado: true });
  const pagina = abrirPagina({ arquivo: 'extension/content-instagram.js', url: 'https://www.instagram.com/direct/t/111/', aoEnviar: servidor.aoEnviar });
  montarInstagram(pagina, CONVERSA, { visiveis: 6 });
  pagina.iniciar();
  await esperar(() => /Já existe/.test(pagina.badge()), { motivo: 'aviso de duplicado' });
  pagina.document.querySelector('[data-cr-acao="gerar"]').click();
  await esperar(() => /Report pronto/.test(pagina.badge()), { motivo: 'report novo' });
  assert.equal(servidor.chamadas.reports.length, 2);
  assert.equal(servidor.chamadas.reports[1].forcarNovo, true);
  pagina.fechar();
});

// ---------------------------------------------------------------- WhatsApp
const CONVERSA_WA = [
  { from: 'eu', texto: 'Oi, tudo bem?', hora: '10:00, 01/09/2026' },
  { from: 'eles', texto: 'Tudo sim', hora: '10:01, 01/09/2026' },
  { from: 'eles', tipo: 'audio' },
  { from: 'eu', texto: 'Consegue investir 3 mil?', hora: '10:03, 01/09/2026' },
  { from: 'eles', texto: 'ok', hora: '10:04, 01/09/2026' },
  { from: 'eles', texto: 'ok', hora: '10:04, 01/09/2026' },
];

async function rodarWhatsApp(conversa, { servidor = servidorFalso(), durante, opcoes } = {}) {
  const pagina = abrirPagina({ arquivo: 'extension/content.js', url: 'https://web.whatsapp.com/', aoEnviar: servidor.aoEnviar });
  const cenario = montarWhatsApp(pagina, conversa, opcoes);
  if (durante) durante(pagina, cenario);
  pagina.iniciar();
  await esperar(() => terminou(pagina), { motivo: 'fim do job do WhatsApp' });
  return { pagina, cenario, servidor, envio: servidor.chamadas.reports[0] };
}

test('WhatsApp: resposta com mensagem citada — o texto citado não vira fala de quem respondeu, entra só como contexto', async () => {
  const conversa = [
    { from: 'eu', texto: 'Consegue investir 3 mil?' },
    { from: 'eles', texto: 'Tenho uma loja de roupas' },
    { from: 'eles', texto: 'consigo sim', citada: 'Consegue investir 3 mil?' },
  ];
  const { envio, pagina } = await rodarWhatsApp(conversa);
  assert.deepEqual(envio.mensagens.map(limpar), [
    { from: 'eu', type: 'texto', content: 'Consegue investir 3 mil?' },
    { from: 'eles', type: 'texto', content: 'Tenho uma loja de roupas' },
    { from: 'eles', type: 'texto', content: '[respondendo a "Consegue investir 3 mil?"] consigo sim' },
  ]);
  pagina.fechar();
});

test('WhatsApp: lê tudo na ordem, com remetente, áudio transcrito e mensagens repetidas preservadas', async () => {
  const { envio, pagina } = await rodarWhatsApp(CONVERSA_WA);
  assert.deepEqual(envio.mensagens.map(limpar), [
    { from: 'eu', type: 'texto', content: 'Oi, tudo bem?' },
    { from: 'eles', type: 'texto', content: 'Tudo sim' },
    { from: 'eles', type: 'audio', content: 'transcrição do áudio 2' },
    { from: 'eu', type: 'texto', content: 'Consegue investir 3 mil?' },
    { from: 'eles', type: 'texto', content: 'ok' },
    { from: 'eles', type: 'texto', content: 'ok' },
  ]);
  assert.deepEqual(envio.captureQuality, { plataforma: 'whatsapp', versao: 'teste', mensagens: 6, audios: 1, audiosTranscritos: 1, mensagensVendedor: 2, mensagensLead: 4 });
  pagina.fechar();
});

test('WhatsApp: troca de conversa no meio da leitura aborta e não manda nada (A03)', async () => {
  const servidor = servidorFalso();
  const { pagina } = await rodarWhatsApp(CONVERSA_WA, {
    servidor,
    durante: (p) => {
      // Assim que a leitura começa a rolar, o SDR abre outro chat: as mensagens ganham outro id de conversa.
      let rolou = 0;
      const rolagem = p.document.getElementById('rolagem');
      const desc = Object.getOwnPropertyDescriptor(rolagem, 'scrollTop');
      Object.defineProperty(rolagem, 'scrollTop', {
        get: desc.get,
        set: (v) => {
          if (++rolou === 3) {
            p.document.querySelectorAll('[data-id]').forEach((el) => {
              el.setAttribute('data-id', el.getAttribute('data-id').replace('5511999990000@c.us', '5511888880000@c.us'));
            });
          }
          desc.set(v);
        },
      });
    },
  });
  assert.equal(servidor.chamadas.reports.length, 0);
  assert.match(pagina.badge(), /conversa mudou/i);
  pagina.fechar();
});

test('WhatsApp: o nome do contato é o do início da leitura (A03)', async () => {
  const { envio, pagina } = await rodarWhatsApp(CONVERSA_WA, {
    durante: (p) => {
      const original = p.w.chrome.runtime.sendMessage;
      p.w.chrome.runtime.sendMessage = (msg, cb) => {
        if (msg.action === 'transcreverAudio') {
          const s = p.document.querySelector('#main header span');
          s.setAttribute('title', 'Outra Pessoa');
          s.textContent = 'Outra Pessoa';
        }
        return original(msg, cb);
      };
    },
  });
  assert.equal(envio.nome, 'Contato Teste');
  pagina.fechar();
});

// O WhatsApp Web passou a usar data-id só com hexadecimais (visto ao vivo). Sem o id da conversa, a
// trava (A03) cai para o nome do cabeçalho.
test('WhatsApp (data-id no formato novo): lê tudo normalmente', async () => {
  const { envio, pagina } = await rodarWhatsApp(CONVERSA_WA, { opcoes: { idsSimples: true } });
  assert.equal(envio.mensagens.length, 6);
  assert.deepEqual(envio.mensagens.map((m) => m.from), ['eu', 'eles', 'eles', 'eu', 'eles', 'eles']);
  assert.equal(envio.nome, 'Contato Teste');
  pagina.fechar();
});

test('WhatsApp (data-id no formato novo): troca de conversa é pega pelo nome do contato (A03)', async () => {
  const servidor = servidorFalso();
  const { pagina } = await rodarWhatsApp(CONVERSA_WA, {
    servidor,
    opcoes: { idsSimples: true },
    durante: (p) => {
      let rolou = 0;
      const rolagem = p.document.getElementById('rolagem');
      const desc = Object.getOwnPropertyDescriptor(rolagem, 'scrollTop');
      Object.defineProperty(rolagem, 'scrollTop', {
        get: desc.get,
        set: (v) => {
          if (++rolou === 1) {
            const s = p.document.querySelector('#main header span');
            s.setAttribute('title', 'Outra Pessoa');
            s.textContent = 'Outra Pessoa';
          }
          desc.set(v);
        },
      });
    },
  });
  assert.equal(servidor.chamadas.reports.length, 0);
  assert.match(pagina.badge(), /conversa mudou/i);
  pagina.fechar();
});

// ---------------------------------------------------------------- WhatsApp: áudio que não chega
const coletarLogs = (p) => {
  const logs = [];
  p.w.console.log = (...a) => logs.push(a.join(' '));
  return logs;
};

test('WhatsApp: se o WhatsApp não entrega nenhum áudio (mídia expirada), faz UMA passada só e explica', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi', hora: '10:00, 01/09/2026' },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eu', texto: 'Entendi', hora: '10:05, 01/09/2026' },
  ];
  let logs;
  const { envio, pagina } = await rodarWhatsApp(conversa, { opcoes: { idsSimples: true }, durante: (p) => { logs = coletarLogs(p); } });

  assert.equal(envio.mensagens.filter((m) => m.content === '[áudio]').length, 4, 'os áudios entram como [áudio]');
  assert.deepEqual(envio.captureQuality, { plataforma: 'whatsapp', versao: 'teste', mensagens: 6, audios: 4, audiosTranscritos: 0, mensagensVendedor: 2, mensagensLead: 4 });
  assert.equal(logs.filter((l) => /sem blob de áudio/.test(l)).length, 4, 'uma tentativa por áudio, sem repescagem');
  assert.ok(logs.some((l) => /não vou repescar/.test(l)));
  assert.ok(logs.some((l) => /fila anterior ao clique/.test(l)), 'diagnóstico da fila aparece no console');
  assert.ok(logs.every((l) => !/^\[CR-audio\]/.test(l)), 'nenhum log de áudio sem versão');
  assert.ok(logs.some((l) => l.startsWith('[CR-audio vteste]')));
  assert.match(pagina.badge(), /não entregou os arquivos de áudio/);
  pagina.fechar();
});

test('WhatsApp: se ALGUM áudio baixa, os que faltam ainda são repescados (comportamento de sempre)', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi', hora: '10:00, 01/09/2026' },
    { from: 'eles', tipo: 'audio' },
    { from: 'eles', tipo: 'audio' },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eles', tipo: 'audio', semBytes: true },
  ];
  let logs;
  const { envio, pagina } = await rodarWhatsApp(conversa, { durante: (p) => { logs = coletarLogs(p); } });
  assert.equal(envio.captureQuality.audiosTranscritos, 2);
  assert.ok(!logs.some((l) => /não vou repescar/.test(l)));
  assert.ok(logs.filter((l) => /sem blob de áudio/.test(l)).length >= 4, 'os 2 que faltam foram tentados de novo');
  assert.match(pagina.badge(), /2 de 4 áudio/);
  pagina.fechar();
});

// ---------------------------------------------------------------- WhatsApp: arquivos que o WhatsApp cria ANTES do clique
// O jsdom não preenche "source" no postMessage (o script confere ev.source === window): dispara o evento à mão.
const avisarBlob = (p, url, ts) =>
  p.w.dispatchEvent(new p.w.MessageEvent('message', { data: { __crAudio: true, url, ts }, source: p.w }));
const postarBlobsAntigos = (p, indices) =>
  indices.forEach((ix, k) => {
    const url = 'blob:antigo-' + k;
    p.blobs.set(url, audioFake(ix));
    avisarBlob(p, url, Date.now() - 60000);
  });

test('WhatsApp: áudio cujo arquivo já existia na fila antes do clique AINDA é lido (plano B)', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi', hora: '10:00, 01/09/2026' },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eu', texto: 'Ok', hora: '10:05, 01/09/2026' },
  ];
  const { envio, pagina } = await rodarWhatsApp(conversa, { opcoes: { idsSimples: true }, durante: (p) => postarBlobsAntigos(p, [41, 42]) });
  assert.deepEqual(envio.mensagens.filter((m) => m.type === 'audio').map((m) => m.content), ['transcrição do áudio 41', 'transcrição do áudio 42']);
  assert.deepEqual(envio.captureQuality, { plataforma: 'whatsapp', versao: 'teste', mensagens: 4, audios: 2, audiosTranscritos: 2, mensagensVendedor: 2, mensagensLead: 2 });
  pagina.fechar();
});

test('WhatsApp: arquivo criado pelo clique tem prioridade sobre os antigos da fila', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi', hora: '10:00, 01/09/2026' },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eles', tipo: 'audio', semBytes: true },
  ];
  const { envio, pagina } = await rodarWhatsApp(conversa, {
    opcoes: { idsSimples: true },
    durante: (p) => {
      postarBlobsAntigos(p, [41, 42]);
      // Ao clicar em cada play, o WhatsApp "cria" o arquivo certo daquela mensagem.
      p.document.querySelectorAll('[data-icon="audio-play"]').forEach((span, k) => {
        span.addEventListener('click', () => {
          const url = 'blob:novo-' + k;
          p.blobs.set(url, audioFake(90 + k));
          avisarBlob(p, url, Date.now());
        });
      });
    },
  });
  assert.deepEqual(envio.mensagens.filter((m) => m.type === 'audio').map((m) => m.content), ['transcrição do áudio 90', 'transcrição do áudio 91']);
  pagina.fechar();
});

test('WhatsApp: mensagens de remetentes diferentes com o mesmo texto e hora não se fundem (A05)', async () => {
  const conversa = [
    { from: 'eu', texto: 'ok', hora: '10:00, 01/09/2026' },
    { from: 'eles', texto: 'ok', hora: '10:00, 01/09/2026' },
  ];
  const { envio, pagina } = await rodarWhatsApp(conversa);
  assert.deepEqual(envio.mensagens.map((m) => m.from), ['eu', 'eles']);
  pagina.fechar();
});

test('WhatsApp: duplicado oferece abrir o existente (A09)', async () => {
  const servidor = servidorFalso({ duplicado: true });
  const pagina = abrirPagina({ arquivo: 'extension/content.js', url: 'https://web.whatsapp.com/', aoEnviar: servidor.aoEnviar });
  montarWhatsApp(pagina, CONVERSA_WA);
  pagina.iniciar();
  await esperar(() => /Já existe/.test(pagina.badge()), { motivo: 'aviso de duplicado' });
  pagina.document.querySelector('[data-cr-acao="abrir"]').click();
  await esperar(() => !!servidor.chamadas.baixou, { motivo: 'abrir existente' });
  assert.equal(servidor.chamadas.reports.length, 1);
  pagina.fechar();
});

// ---------------------------------------------------------------- leitura mais resistente a mudanças de layout
test('Instagram: histórico que demora a carregar ainda é lido desde a primeira mensagem', async () => {
  const longa = Array.from({ length: 40 }, (_, i) => ({ from: i % 2 ? 'eles' : 'eu', texto: `mensagem ${i}` }));
  // Só as últimas 8 estão na tela; as antigas chegam de 10 em 10, e só na 3ª tentativa parada no topo.
  const { envio, pagina } = await rodarInstagram(longa, { opcoes: { carregadasNoInicio: 8, atrasoTopo: 2 } });
  assert.equal(envio.mensagens.length, 40, 'nenhuma mensagem antiga pode faltar');
  assert.equal(envio.mensagens[0].content, 'mensagem 0');
  assert.deepEqual(envio.mensagens.map(limpar), esperadas(longa));
  pagina.fechar();
});

test('Instagram: sem o row-reverse, mensagem MINHA comprida continua sendo minha (posição por folga)', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi, tudo bem? Vi que você vende no Mercado Livre e queria entender a sua operação hoje' },
    { from: 'eles', texto: 'Tudo sim! Vendo peças de moto, comecei faz uns dois anos e quero crescer' },
    { from: 'eu', texto: 'Perfeito. Quanto você fatura por mês, mais ou menos, contando todos os canais?' },
    { from: 'eles', texto: 'Uns 50 mil' },
  ];
  const { envio, pagina } = await rodarInstagram(conversa, { opcoes: { semFlex: true, longas: true } });
  assert.deepEqual(envio.mensagens.map((m) => m.from), ['eu', 'eles', 'eu', 'eles']);
  pagina.fechar();
});

const CONVERSA_SEM_SINAIS = [
  { from: 'eu', texto: 'Oi Marcos, tudo bem?', hora: '10:00, 01/09/2026' },
  { from: 'eles', texto: 'Tudo sim', hora: '10:01, 01/09/2026' },
  { from: 'eu', texto: 'Consegue investir 3 mil?', hora: '10:02, 01/09/2026' },
  { from: 'eles', tipo: 'audio' },
  { from: 'eles', texto: 'ok', hora: '10:04, 01/09/2026' },
  { from: 'eu', texto: 'Fechado', hora: '10:05, 01/09/2026' },
  { from: 'eles', texto: 'Bora', hora: '10:06, 01/09/2026' },
  { from: 'eu', texto: 'Te chamo amanhã', hora: '10:07, 01/09/2026' },
];

test('WhatsApp: sem classes, sem "true_/false_" e sem tique, o remetente sai pela posição da bolha', async () => {
  const { envio, pagina } = await rodarWhatsApp(CONVERSA_SEM_SINAIS, { opcoes: { semSinais: true } });
  assert.deepEqual(envio.mensagens.map((m) => m.from), ['eu', 'eles', 'eu', 'eles', 'eles', 'eu', 'eles', 'eu']);
  assert.equal(envio.mensagens[3].content, 'transcrição do áudio 3');
  assert.equal(envio.captureQuality.mensagensVendedor, 4);
  assert.equal(envio.captureQuality.mensagensLead, 4);
  assert.match(pagina.badge(), /8 mensagens · 4 suas · 4 do lead/);
  assert.doesNotMatch(pagina.badge(), /Confira o report/);
  pagina.fechar();
});

test('WhatsApp: se nada indica quem mandou, NÃO gera — as falas sairiam trocadas (o vendedor virando o lead)', async () => {
  const servidor = servidorFalso();
  const { envio, pagina } = await rodarWhatsApp(CONVERSA_SEM_SINAIS, { servidor, opcoes: { semSinais: true, posicao: false } });
  assert.equal(envio, undefined, 'nada foi para o servidor');
  assert.equal(servidor.chamadas.reports.length, 0);
  assert.match(pagina.badge(), /Não gerei o report\..*nenhuma foi reconhecida como sua/);
  pagina.fechar();
});

test('Instagram: o aviso final mostra quantas mensagens são suas e quantas do lead', async () => {
  const { pagina } = await rodarInstagram(CONVERSA);
  assert.match(pagina.badge(), /12 mensagens · 6 suas · 6 do lead/);
  pagina.fechar();
});

test('Instagram: conversa curta, que cabe inteira na tela (sem rolagem), é lida', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi, tudo bem?' },
    { from: 'eles', texto: 'Tudo, e você?' },
    { from: 'eu', texto: 'Tudo ótimo' },
  ];
  const { envio, pagina } = await rodarInstagram(conversa, { visiveis: 6 });
  assert.deepEqual(envio.mensagens.map(limpar), esperadas(conversa));
  pagina.fechar();
});

// ---------------------------------------------------------------- closer no aviso final do report
const COM_CLOSERS = {
  ...RESPOSTA_PDF,
  id: 'ab12cd34ef',
  closers: [{ id: 'c1', nome: 'Vitor <b>Santos</b>' }, { id: 'c2', nome: 'Rafa' }],
  sugestaoCloser: { closerId: 'c2', nome: 'Rafa' },
  motivoSugestao: 'Rafa fechou 3 de 3 reuniões com lead relacional.',
};
/** Servidor falso que devolve o report com a lista de closers e registra a escolha. */
function servidorComClosers(respostaCloser = () => ({ ok: true, closerNome: 'Rafa' })) {
  const escolhas = [];
  const base = servidorFalso();
  const aoEnviar = async (original) => {
    const msg = JSON.parse(JSON.stringify(original));
    if (msg.action === 'reportFetch') return COM_CLOSERS;
    if (msg.action === 'definirCloser') {
      escolhas.push(msg);
      return respostaCloser(msg);
    }
    return base.aoEnviar(original);
  };
  return { aoEnviar, chamadas: base.chamadas, escolhas };
}
const seletorCloser = (p) => p.document.querySelector('#closer-report-badge #cr-closer select');

test('WhatsApp: depois do "Report pronto!", o SDR escolhe o closer ali mesmo; o indicado vem marcado, mas nada é salvo sozinho', async () => {
  const servidor = servidorComClosers();
  const { pagina } = await rodarWhatsApp(CONVERSA_WA, { servidor });
  const sel = seletorCloser(pagina);
  assert.ok(sel, 'seletor de closer no aviso');
  assert.deepEqual([...sel.options].map((o) => o.textContent), ['Escolher closer…', 'Vitor <b>Santos</b>', 'Rafa (indicado)']);
  assert.equal(pagina.document.querySelector('#cr-closer b'), null, 'nome de closer não vira HTML');
  assert.equal(sel.value, '', 'começa sem ninguém escolhido');
  assert.match(pagina.badge(), /Rafa fechou 3 de 3 reuniões com lead relacional\./);
  assert.equal(servidor.escolhas.length, 0);
  assert.ok(pagina.document.querySelector('#closer-report-badge a[download]'), 'o botão de baixar o PDF continua lá');

  sel.value = 'c2';
  sel.dispatchEvent(new pagina.w.Event('change', { bubbles: true }));
  await esperar(() => /Closer salvo: Rafa/.test(pagina.badge()), { motivo: 'closer salvo' });
  assert.deepEqual(servidor.escolhas, [{ action: 'definirCloser', reportId: 'ab12cd34ef', closerId: 'c2' }]);
  pagina.fechar();
});

test('WhatsApp: erro ao salvar o closer aparece no aviso; sem closers cadastrados o aviso fica como antes', async () => {
  const servidor = servidorComClosers(() => ({ ok: false, erro: 'Closer não encontrado.' }));
  const { pagina } = await rodarWhatsApp(CONVERSA_WA, { servidor });
  const sel = seletorCloser(pagina);
  sel.value = 'c1';
  sel.dispatchEvent(new pagina.w.Event('change', { bubbles: true }));
  await esperar(() => /Closer não encontrado\./.test(pagina.badge()), { motivo: 'erro no aviso' });
  assert.equal(sel.disabled, false, 'dá para tentar de novo');
  pagina.fechar();

  const semLista = await rodarWhatsApp(CONVERSA_WA);
  assert.equal(seletorCloser(semLista.pagina), null);
  semLista.pagina.fechar();
});

test('Instagram: o aviso final também oferece o closer', async () => {
  const servidor = servidorComClosers();
  const { pagina } = await rodarInstagram(CONVERSA, { servidor });
  const sel = seletorCloser(pagina);
  assert.ok(sel);
  sel.value = 'c1';
  sel.dispatchEvent(new pagina.w.Event('change', { bubbles: true }));
  await esperar(() => servidor.escolhas.length === 1, { motivo: 'escolha enviada' });
  assert.equal(servidor.escolhas[0].closerId, 'c1');
  pagina.fechar();
});

test('WhatsApp: 10 áudios do lead sem data-id próprio viram 10 transcrições (não 1) — a chave é de cada mensagem', async () => {
  const conversa = [{ from: 'eu', texto: 'Me conta como está a sua operação' }];
  for (let i = 0; i < 10; i++) conversa.push({ from: 'eles', tipo: 'audio' });
  conversa.push({ from: 'eu', texto: 'Perfeito, entendi tudo' });
  // dois áudios iguais em tudo (mesma duração e mesma hora): continuam sendo dois
  conversa.push({ from: 'eles', tipo: 'audio', dur: '0:30', horaBolha: '11:00' }, { from: 'eles', tipo: 'audio', dur: '0:30', horaBolha: '11:00' });
  const servidor = servidorFalso();
  const { envio, pagina } = await rodarWhatsApp(conversa, { servidor, opcoes: { audiosSemId: true } });
  const audios = envio.mensagens.filter((m) => m.type === 'audio');
  assert.equal(audios.length, 12, 'cada áudio é uma mensagem');
  assert.deepEqual(audios.map((m) => m.content), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13].map((i) => `transcrição do áudio ${i}`), 'cada um com o SEU arquivo, na ordem');
  assert.equal(servidor.chamadas.transcricoes, 12);
  assert.deepEqual([envio.mensagens[0].content, envio.mensagens[11].content], ['Me conta como está a sua operação', 'Perfeito, entendi tudo']);
  // O bloco acima de todas tem data-id e contém mensagens minhas: nem por isso as do lead viram minhas.
  assert.deepEqual(envio.mensagens.map((m) => m.from), ['eu', ...Array(10).fill('eles'), 'eu', 'eles', 'eles'], 'cada mensagem com o remetente certo');
  pagina.fechar();
});


// ---------------------------------------------------------------- áudio no WhatsApp novo (sem data-icon)
const CONVERSA_AUDIO_NOVO = [
  { from: 'eu', texto: 'Oi, tudo bem?', hora: '14:20, 22/10/2026' },
  { from: 'eles', tipo: 'audio' },
  { from: 'eles', tipo: 'audio' },
  { from: 'eu', texto: 'Entendo perfeito', hora: '14:49, 22/10/2026' },
  { from: 'eles', tipo: 'audio' },
  { from: 'eu', tipo: 'audio' },
  { from: 'eles', texto: 'Sim', hora: '15:00, 22/10/2026' },
];

for (const modo of ['aria', 'estrutura']) {
  test(`WhatsApp novo: bolha de voz sem data-icon e sem <audio> até o play é lida e transcrita (${modo})`, async () => {
    const { envio, pagina } = await rodarWhatsApp(CONVERSA_AUDIO_NOVO, { opcoes: { semSinais: true, audioNovo: modo } });
    assert.deepEqual(
      envio.mensagens.map((m) => [m.from, m.type]),
      [['eu', 'texto'], ['eles', 'audio'], ['eles', 'audio'], ['eu', 'texto'], ['eles', 'audio'], ['eu', 'audio'], ['eles', 'texto']]
    );
    assert.deepEqual(
      envio.mensagens.filter((m) => m.type === 'audio').map((m) => m.content),
      ['transcrição do áudio 1', 'transcrição do áudio 2', 'transcrição do áudio 4', 'transcrição do áudio 5']
    );
    assert.equal(envio.captureQuality.audios, 4);
    assert.equal(envio.captureQuality.audiosTranscritos, 4);
    pagina.fechar();
  });
}

// ---------------------------------------------------------------- mistura de leads (relato dos SDRs)
const trocarCabecalho = (p, nome) => {
  const s = p.document.querySelector('#main header span');
  s.setAttribute('title', nome);
  s.textContent = nome;
};

test('mistura de leads: áudio que ficou na fila de OUTRA conversa nunca entra no report deste lead', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi', hora: '10:00, 01/09/2026' },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eu', texto: 'Ok', hora: '10:05, 01/09/2026' },
  ];
  const { envio, pagina } = await rodarWhatsApp(conversa, {
    opcoes: { idsSimples: true },
    durante: (p) => {
      // o SDR ouviu um áudio na conversa de outro lead: o arquivo ficou na fila
      trocarCabecalho(p, 'Outro Lead');
      postarBlobsAntigos(p, [77]);
      trocarCabecalho(p, 'Contato Teste');
    },
  });
  assert.deepEqual(envio.mensagens.filter((m) => m.type === 'audio').map((m) => m.content), ['[áudio]'], 'o áudio do outro lead não foi transcrito aqui');
  assert.equal(envio.captureQuality.audiosTranscritos, 0);
  pagina.fechar();
});

test('mistura de leads: trocou de conversa no meio da leitura e voltou — nada da outra conversa entra no report', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi, tudo bem?', hora: '10:00, 01/09/2026' },
    { from: 'eles', texto: 'Tudo sim', hora: '10:01, 01/09/2026' },
    { from: 'eu', texto: 'Consegue investir?', hora: '10:02, 01/09/2026' },
    { from: 'eles', texto: 'Consigo', hora: '10:03, 01/09/2026' },
  ];
  const servidor = servidorFalso();
  const { envio, pagina } = await rodarWhatsApp(conversa, {
    servidor,
    opcoes: { idsSimples: true }, // o WhatsApp de hoje: o id da mensagem não diz de qual conversa ela é
    durante: (p) => {
      let vezes = 0;
      const rolagem = p.document.getElementById('rolagem');
      const desc = Object.getOwnPropertyDescriptor(rolagem, 'scrollTop');
      const originais = [...rolagem.querySelectorAll('[data-id]')].map((el) => [el.getAttribute('data-id'), el.querySelector('.selectable-text').textContent]);
      Object.defineProperty(rolagem, 'scrollTop', {
        get: desc.get,
        set: (v) => {
          vezes++;
          if (vezes === 5) {
            // abriu a conversa de outro lead
            trocarCabecalho(p, 'Outro Lead');
            rolagem.querySelectorAll('[data-id]').forEach((el, i) => {
              el.setAttribute('data-id', 'OUTRO' + i);
              el.querySelector('.selectable-text').textContent = 'mensagem do outro lead ' + i;
            });
          }
          if (vezes === 6) {
            // e voltou
            trocarCabecalho(p, 'Contato Teste');
            rolagem.querySelectorAll('[data-id]').forEach((el, i) => {
              el.setAttribute('data-id', originais[i][0]);
              el.querySelector('.selectable-text').textContent = originais[i][1];
            });
          }
          desc.set(v);
        },
      });
    },
  });
  assert.equal(servidor.chamadas.reports.length, 1);
  assert.deepEqual(envio.mensagens.map((m) => m.content), ['Oi, tudo bem?', 'Tudo sim', 'Consegue investir?', 'Consigo']);
  pagina.fechar();
});

// ---------------------------------------------------------------- WhatsApp novo: baixa os áudios ao clicar na conversa
test('WhatsApp novo: os áudios baixados logo depois do clique na conversa (antes de o nome mudar no topo) SÃO lidos', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi', hora: '10:00, 01/09/2026' },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eu', texto: 'Ok', hora: '10:05, 01/09/2026' },
  ];
  const { envio, pagina } = await rodarWhatsApp(conversa, {
    opcoes: { idsSimples: true },
    durante: (p) => {
      // o SDR estava em outra conversa e clicou nesta na lista
      trocarCabecalho(p, 'Lead Anterior');
      const lista = p.document.createElement('div');
      lista.id = 'pane-side';
      lista.innerHTML = '<div role="listitem"><span>Contato Teste</span></div>';
      p.document.body.appendChild(lista);
      lista.querySelector('span').click();
      // o WhatsApp baixa os áudios desta conversa ANTES de trocar o nome no topo
      postarBlobsAntigos(p, [51, 52]);
      trocarCabecalho(p, 'Contato Teste');
    },
  });
  try {
    assert.deepEqual(envio.mensagens.filter((m) => m.type === 'audio').map((m) => m.content), ['transcrição do áudio 51', 'transcrição do áudio 52']);
    assert.equal(envio.captureQuality.audiosTranscritos, 2);
  } finally {
    pagina.fechar(); // falhando ou não: página aberta deixa o processo de testes preso
  }
});

test('mistura de leads: áudio ouvido na conversa anterior, ANTES do clique nesta, continua fora do report', async () => {
  const conversa = [
    { from: 'eu', texto: 'Oi', hora: '10:00, 01/09/2026' },
    { from: 'eles', tipo: 'audio', semBytes: true },
    { from: 'eu', texto: 'Ok', hora: '10:05, 01/09/2026' },
  ];
  const { envio, pagina } = await rodarWhatsApp(conversa, {
    opcoes: { idsSimples: true },
    durante: (p) => {
      trocarCabecalho(p, 'Lead Anterior');
      postarBlobsAntigos(p, [77]); // ouviu um áudio na conversa do outro lead
      const lista = p.document.createElement('div');
      lista.id = 'pane-side';
      lista.innerHTML = '<div role="listitem"><span>Contato Teste</span></div>';
      p.document.body.appendChild(lista);
      lista.querySelector('span').click(); // e só depois abriu esta
      trocarCabecalho(p, 'Contato Teste');
    },
  });
  assert.deepEqual(envio.mensagens.filter((m) => m.type === 'audio').map((m) => m.content), ['[áudio]']);
  assert.equal(envio.captureQuality.audiosTranscritos, 0);
  pagina.fechar();
});

// ---------------------------------------------------------------- áudios que faltaram: achar e anexar
test('áudio que faltou: a lista mostra hora, duração e a mensagem de antes; anexar o arquivo transcreve e entra no report', async () => {
  const servidor = servidorFalso();
  const pagina = abrirPagina({ arquivo: 'extension/content.js', url: 'https://web.whatsapp.com/', aoEnviar: servidor.aoEnviar });
  montarWhatsApp(pagina, [
    { from: 'eu', texto: 'Me passa o contato do seu sócio?', hora: '13:29, 19/11/2026' },
    { from: 'eles', texto: 'Sim irmão', hora: '13:31, 19/11/2026' },
    { from: 'eles', tipo: 'audio', semBytes: true, dur: '0:11', horaBolha: '13:31' },
    { from: 'eu', texto: 'Fechado', hora: '13:35, 19/11/2026' },
  ], { audiosSemId: true });
  try {
    pagina.iniciar();
    await esperar(() => /Faltaram estes/.test(pagina.badge()), { motivo: 'lista dos áudios que faltaram' });
    const b = pagina.badge();
    assert.match(b, /0 de 1 áudios transcritos/);
    assert.match(b, /· 13:31 · duração 0:11/);
    assert.match(b, /logo depois de “lead: Sim irmão”/);
    assert.ok(pagina.document.querySelector('[data-cr-ver]'), 'botão "Ver na conversa"');
    // anexa o arquivo baixado (arrastando para a linha)
    const linha = pagina.document.querySelector('[data-cr-falta]');
    const arquivo = new pagina.w.File([audioFake(77)], 'audio.ogg', { type: 'audio/ogg' });
    const ev = new pagina.w.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { files: [arquivo] } });
    linha.dispatchEvent(ev);
    await esperar(() => /transcrito ✓/.test(pagina.badge()), { motivo: 'áudio anexado transcrito' });
    pagina.document.querySelector('[data-cr-acao="gerar"]').click();
    await esperar(() => servidor.chamadas.reports.length === 1, { motivo: 'report enviado' });
    const envio = servidor.chamadas.reports[0];
    assert.deepEqual(envio.mensagens.filter((m) => m.type === 'audio').map((m) => m.content), ['transcrição do áudio 77']);
    assert.equal(envio.captureQuality.audiosTranscritos, 1);
  } finally {
    pagina.fechar();
  }
});
