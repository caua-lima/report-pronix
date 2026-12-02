'use strict';
// Página /celular: handoff pelo celular (colar a conversa, gerar, passar o card para Reunião realizada).
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const test = require('node:test');
const assert = require('node:assert/strict');

Object.assign(process.env, {
  CR_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'cr-celular-')), ADMIN_PASSWORD: 'senha-de-teste',
  KV_REST_API_URL: '', KV_REST_API_TOKEN: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
});
delete process.env.VERCEL;
const app = require('../server');

test('/celular abre a página do handoff no celular, e ela só usa rotas que existem', async () => {
  const s = http.createServer(app);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${s.address().port}/celular`);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /name="viewport"/);
    const rotas = [...html.matchAll(/(?:api\(|fetch\()\s*'(\/api\/[a-z/-]+)/g)].map((m) => m[1]);
    for (const x of ['/api/report-texto', '/api/report-base/', '/api/crm/lead', '/api/crm/realizada/plano', '/api/crm/realizada', '/api/transcrever', '/api/ler-imagem']) assert.ok(rotas.includes(x), 'faltou ' + x);
    const existentes = (app._router.stack || []).filter((l) => l.route).map((l) => l.route.path);
    for (const x of ['/api/report-texto', '/api/crm/lead', '/api/crm/realizada/plano', '/api/crm/realizada', '/api/transcrever', '/api/ler-imagem']) assert.ok(existentes.includes(x), 'rota sumiu: ' + x);
  } finally {
    await new Promise((r) => s.close(r));
  }
});
