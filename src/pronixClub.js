'use strict';

// Aviso no celular a cada lead novo no funil "Pronix Club" (o de ticket mais alto).
// Como funciona, sem custo:
//  - um agendador grátis de fora (ex.: cron-job.org) chama GET /api/pronix-club/verificar/<segredo> a cada minuto
//    (o agendador da Vercel no plano grátis só roda uma vez por dia); um webhook do CRM pode chamar a mesma rota;
//  - aqui o servidor compara os cards do funil com os da conferência anterior (o que apareceu entrou: criado ali ou
//    movido de outro funil) e manda um push pelo
//    ntfy (app grátis no celular, sem conta: basta assinar o tópico).
// O push leva o nome e o TELEFONE do lead (pedido do dono: ver o número já na notificação) e o botão "Chamar no
// WhatsApp". O ntfy é um servidor de terceiros: o tópico é um segredo aleatório — não passe o nome dele para ninguém.
// Tocar no aviso abre a aba Pronix Club do dashboard (com login), com a lista dos leads.
// Só lê o CRM. O tópico e o segredo ficam no banco (gerados no dashboard), nunca no código.

const crypto = require('crypto');
const db = require('./db');
const crm = require('./crm');
const { leadDoCard } = require('./vendasDoRd');

const CHAVE_CONFIG = 'pronixclub_config';
const CHAVE_STATUS = 'pronixclub_status';
const CHAVE_VISTOS = 'pronixclub_vistos';
const CHAVE_RETRATO = 'pronixclub_retrato';
const CHAVE_LEADS = 'pronixclub_leads';
const NTFY = () => (process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/+$/, '');
const FUNIL = () => new RegExp(process.env.PRONIX_CLUB_FUNIL || 'pronix ?club');
const MAX_POR_RODADA = 10;

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const idDe = (d) => String((d && (d.id || d._id)) || '');

/** "5511987654321" ou "(11) 98765-4321" -> { bonito: "(11) 98765-4321", whatsapp: "5511987654321" }. */
function telefoneDe(bruto) {
  let d = String(bruto || '').replace(/\D/g, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return { bonito: `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`, whatsapp: '55' + d };
  if (d.length === 10) return { bonito: `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`, whatsapp: '55' + d };
  return { bonito: d, whatsapp: d.length >= 10 ? d : '' };
}

async function config() {
  return db.getJson(CHAVE_CONFIG, null);
}

/** Liga o aviso (cria tópico e segredo na primeira vez). Só avisa os leads que entrarem DEPOIS de ligar. */
async function ativar() {
  const atual = (await config()) || {};
  const cfg = {
    topico: atual.topico || 'pronix-club-' + crypto.randomBytes(9).toString('hex'),
    segredo: atual.segredo || crypto.randomBytes(18).toString('hex'),
    ativo: true,
    desde: atual.ativo && atual.desde ? atual.desde : new Date().toISOString(),
  };
  await db.setJson(CHAVE_CONFIG, cfg);
  // estava desligado: o retrato antigo faria avisar tudo o que entrou enquanto estava desligado
  if (!atual.ativo) await db.setJson(CHAVE_RETRATO, null);
  return cfg;
}

async function desativar() {
  const atual = await config();
  if (!atual) return null;
  const cfg = { ...atual, ativo: false };
  await db.setJson(CHAVE_CONFIG, cfg);
  return cfg;
}

async function status() {
  return db.getJson(CHAVE_STATUS, {});
}

/** Os últimos leads avisados (do mais novo para o mais antigo), para a aba do dashboard. */
async function leads() {
  const lista = await db.range(CHAVE_LEADS).catch(() => []);
  const vistos = new Set(); // se o push falhou e a rodada repetiu, o lead foi guardado duas vezes: fica o mais novo
  return lista.slice().reverse().filter((l) => l && !vistos.has(l.id) && vistos.add(l.id));
}

/** Push no ntfy. `whatsapp` (só dígitos, com 55): botão "Chamar no WhatsApp". Lança se o ntfy recusar. */
async function enviarPush(topico, { titulo, mensagem, link, whatsapp, prioridade = 5 }) {
  const corpo = { topic: topico, title: titulo, message: mensagem, priority: prioridade, tags: ['moneybag'] };
  const acoes = [];
  if (whatsapp) acoes.push({ action: 'view', label: 'Chamar no WhatsApp', url: `https://wa.me/${whatsapp}`, clear: true });
  if (link) {
    corpo.click = link;
    acoes.push({ action: 'view', label: 'Ver o lead', url: link, clear: true });
  }
  if (acoes.length) corpo.actions = acoes;
  const r = await fetch(NTFY(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`O ntfy recusou o aviso (${r.status}).`);
}

/** Notificação de teste (botão do dashboard). */
async function testar({ link } = {}) {
  const cfg = await config();
  if (!cfg || !cfg.topico) throw new Error('Ligue o aviso primeiro.');
  await enviarPush(cfg.topico, { titulo: 'Teste: aviso do Pronix Club', mensagem: 'Se chegou, está tudo certo. Cada lead novo no funil vai avisar assim.', link, prioridade: 4 });
}

/** O telefone do contato do card: do próprio card ou do detalhe do contato. */
async function telefoneDoCard(d) {
  const c = (d.contacts || [])[0] || {};
  const direto = ((c.phones || [])[0] || {}).phone;
  if (direto) return String(direto);
  const id = idDe(c);
  if (!id) return '';
  const r = await crm.rd(`/contacts/${encodeURIComponent(id)}`, {}, { timeoutMs: 8000 }).catch(() => null);
  const ct = r && (r.contact || r);
  return String((((ct && ct.phones) || [])[0] || {}).phone || '');
}

const iguais = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Guarda o segredo que o CRM usa para assinar o webhook (colado no dashboard; nunca vai para o código). */
async function salvarSegredoWebhook(segredo) {
  const s = String(segredo || '').trim();
  if (s.length < 16) throw new Error('Cole o segredo inteiro que o TI mandou.');
  const atual = await config();
  if (!atual) throw new Error('Ligue o aviso primeiro.');
  await db.setJson(CHAVE_CONFIG, { ...atual, segredoWebhook: s });
}

/**
 * A chamada do webhook veio mesmo do CRM? Aceita os jeitos comuns de mandar o segredo: o próprio segredo num
 * cabeçalho (x-webhook-secret, x-secret, authorization: Bearer …) ou a assinatura HMAC-SHA256 do corpo
 * (hex ou base64, com ou sem "sha256=", com ou sem carimbo de tempo "t=…,v1=…").
 * @returns {Promise<{ok: boolean, motivo: string}>}
 */
async function webhookConfere(headers = {}, corpoBruto = Buffer.alloc(0)) {
  const cfg = await config();
  if (!cfg || !cfg.segredoWebhook) return { ok: false, motivo: 'o segredo do webhook ainda não foi salvo no dashboard' };
  const segredo = cfg.segredoWebhook;
  const valores = Object.entries(headers)
    .filter(([k]) => !/^(host|content-length|content-type|user-agent|accept|accept-encoding|connection|x-forwarded-.*|x-real-ip|x-vercel-.*|forwarded)$/i.test(k))
    .map(([k, v]) => [k.toLowerCase(), String(Array.isArray(v) ? v[0] : v || '').trim()]);
  for (const [k, v] of valores) {
    if (iguais(v, segredo) || iguais(v.replace(/^(bearer|token)\s+/i, ''), segredo)) return { ok: true, motivo: `segredo no cabeçalho ${k}` };
  }
  const corpo = Buffer.isBuffer(corpoBruto) ? corpoBruto : Buffer.from(String(corpoBruto || ''));
  for (const [k, v] of valores) {
    const partes = v.split(',').map((p) => p.trim());
    const t = (partes.find((p) => /^t=/.test(p)) || '').slice(2);
    const assinaturas = partes.map((p) => p.replace(/^(sha256|v1|s)=/i, '')).filter((p) => !/^t=/.test(p));
    const conteudos = [corpo, ...(t ? [Buffer.concat([Buffer.from(t + '.'), corpo])] : [])];
    for (const c of conteudos) {
      const mac = crypto.createHmac('sha256', segredo).update(c).digest();
      if (assinaturas.some((a) => iguais(a.toLowerCase(), mac.toString('hex')) || iguais(a, mac.toString('base64')) || iguais(a, mac.toString('base64url')))) {
        return { ok: true, motivo: `assinatura no cabeçalho ${k}` };
      }
    }
  }
  return { ok: false, motivo: 'a assinatura não confere (cabeçalhos recebidos: ' + valores.map(([k]) => k).join(', ') + ')' };
}

/** O segredo da URL confere? (comparação de tempo constante) */
async function segredoConfere(segredo) {
  const cfg = await config();
  if (!cfg || !cfg.segredo) return false;
  // copiar e colar às vezes traz espaço, ponto ou quebra de linha junto: o segredo é só hexadecimal
  const a = Buffer.from(String(segredo || '').replace(/[^0-9a-f]/gi, '').toLowerCase());
  const b = Buffer.from(cfg.segredo);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Uma rodada: os cards novos do funil viram um push. Trava de 50 s para o agendador e o webhook não avisarem duas vezes.
 * @param {{ agora?: Date, link?: string }} p  link = a aba Pronix Club do dashboard
 * @returns {Promise<{ok: boolean, motivo?: string, novos?: number, avisados?: number}>}
 */
async function verificar({ agora = new Date(), link } = {}) {
  const cfg = await config();
  if (!cfg || !cfg.ativo) return { ok: false, motivo: 'desligado' };
  if (!crm.configurado()) return { ok: false, motivo: 'O CRM não está configurado no servidor.' };
  // o CRM recusou (403, token, limite): não insiste a cada minuto — espera 15 min antes de consultar de novo
  const st = await status().catch(() => ({}));
  if (st.pausaAte && Date.parse(st.pausaAte) > agora.getTime()) return { ok: true, motivo: 'pausado: o CRM recusou há pouco', novos: 0, avisados: 0 };
  // webhook do CRM + agendador: no máximo uma conferência a cada 20 s (uma rajada de eventos não vira rajada no CRM;
  // o que chegar nesse meio cai na conferência seguinte)
  const intervaloMs = Number(process.env.PRONIX_CLUB_INTERVALO_MS) || 20000;
  if (st.ultimaVerificacao && agora.getTime() - Date.parse(st.ultimaVerificacao) < intervaloMs && agora.getTime() >= Date.parse(st.ultimaVerificacao)) {
    return { ok: true, motivo: 'conferido há pouco', novos: 0, avisados: 0 };
  }
  if (!(await db.travar('pronixclub_trava', 50).catch(() => false))) return { ok: true, motivo: 'outra rodada em andamento', novos: 0, avisados: 0 };
  const registro = { ultimaVerificacao: agora.toISOString() };
  try {
    const funil = (await crm.funis()).find((f) => FUNIL().test(norm(f.nome)));
    if (!funil) throw new Error('Não achei o funil "Pronix Club" no CRM.');
    // Retrato do funil: os cards que estão nele agora. Todo card que não estava no retrato anterior ENTROU — criado ali
    // ou movido de outro funil (não depende de data nem de histórico). Poucas leituras: 1 a cada 200 cards do funil.
    const PAGINAS = 10;
    const deals = (await crm.listarNegociacoes({ deal_pipeline_id: funil.id }, { maxPaginas: PAGINAS, timeoutMs: 20000 }))
      .filter((d) => idDe(d) && (!d.deal_pipeline || !idDe(d.deal_pipeline) || idDe(d.deal_pipeline) === funil.id));
    const ids = deals.map(idDe);
    const desde = Date.parse(cfg.desde) || 0;
    const vistos = new Set(await db.getJson(CHAVE_VISTOS, []));
    const retrato = await db.getJson(CHAVE_RETRATO, null);
    registro.noFunil = ids.length;
    registro.funil = funil.nome;
    let novos = [];
    if (!Array.isArray(retrato)) {
      // primeira conferência: só tira o retrato (o que já está no funil não avisa)
      await db.setJson(CHAVE_RETRATO, ids);
    } else if (retrato.length > 10 && ids.length < retrato.length / 2) {
      // a lista veio bem menor que a anterior: resposta incompleta do CRM. Não avisa nem troca o retrato.
      throw new Error(`O CRM devolveu ${ids.length} cards do funil (antes eram ${retrato.length}): conferência ignorada.`);
    } else {
      const antes = new Set(retrato);
      const truncado = deals.length >= PAGINAS * 200; // funil maior que a leitura: só confia no card criado depois
      novos = deals
        .filter((d) => !antes.has(idDe(d)) && !vistos.has(idDe(d)))
        .filter((d) => !truncado || (Date.parse(d.created_at) || 0) >= desde)
        .slice(0, MAX_POR_RODADA);
      await db.setJson(CHAVE_RETRATO, truncado ? [...new Set([...retrato, ...ids])].slice(-5000) : ids);
    }
    // primeiro guarda os leads (nome e telefone ficam no nosso banco), depois um push só, com nome e telefone
    const avisados = [];
    for (const d of novos) {
      const tel = telefoneDe(await telefoneDoCard(d));
      avisados.push({ nome: leadDoCard(d) || 'Lead', telefone: tel.bonito, whatsapp: tel.whatsapp });
      await db.push(CHAVE_LEADS, {
        id: idDe(d),
        nome: leadDoCard(d) || 'Lead',
        telefone: tel.bonito,
        whatsapp: tel.whatsapp,
        etapa: (d.deal_stage && d.deal_stage.name) || '',
        criadoEm: d.created_at || '',
        avisadoEm: agora.toISOString(),
      }, 100);
    }
    if (novos.length) {
      await enviarPush(cfg.topico, {
        titulo: novos.length === 1 ? 'Novo lead no Pronix Club' : `${novos.length} leads novos no Pronix Club`,
        mensagem: avisados.map((l) => `${l.nome} — ${l.telefone || 'sem telefone no CRM'}`).join('\n'),
        whatsapp: avisados.length === 1 ? avisados[0].whatsapp : '',
        link,
      });
    }
    novos.forEach((d) => vistos.add(idDe(d)));
    await db.setJson(CHAVE_VISTOS, [...vistos].slice(-1000));
    Object.assign(registro, { ultimoErro: '', pausaAte: '', ultimosNovos: novos.length });
    if (novos.length) registro.ultimoAviso = agora.toISOString();
    return { ok: true, novos: novos.length, avisados: novos.length };
  } catch (err) {
    registro.ultimoErro = err.message;
    if (/não aceitou|recusou|limitou/i.test(err.message)) registro.pausaAte = new Date(agora.getTime() + 15 * 60 * 1000).toISOString();
    return { ok: false, motivo: err.message };
  } finally {
    await db.setJson(CHAVE_STATUS, { ...(await status().catch(() => ({}))), ...registro }).catch(() => {});
    await db.destravar('pronixclub_trava').catch(() => {});
  }
}

module.exports = { ativar, desativar, config, status, leads, testar, verificar, segredoConfere, salvarSegredoWebhook, webhookConfere, telefoneDe };

/** Anota a última chamada do webhook (aparece na aba: chegou? a assinatura conferiu?). */
async function anotarWebhook(info) {
  const st = await status().catch(() => ({}));
  await db.setJson(CHAVE_STATUS, { ...st, ultimoWebhook: { quando: new Date().toISOString(), ...info } }).catch(() => {});
}
module.exports.anotarWebhook = anotarWebhook;
