'use strict';
// O Report PRONIX foi desligado: o painel leva para o Closer, a API responde 410 com a mensagem e só o webhook do
// Pronix Club continua. PRONIX_LIGADO=1 religa.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');

const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'pronix-desligado-'));
Object.assign(process.env, { CR_DATA_DIR: DADOS, KV_REST_API_URL: '', KV_REST_API_TOKEN: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' });
delete process.env.PRONIX_LIGADO;
process.env.PRONIX_DESLIGADO = '1';
const app = require('../server');
test.after(() => fs.rmSync(DADOS, { recursive: true, force: true }));

function pedir(srv, metodo, caminho) {
  return new Promise((ok, falha) => {
    const r = http.request({ host: '127.0.0.1', port: srv.address().port, method: metodo, path: caminho, headers: { 'content-type': 'application/json' } }, (res) => {
      let corpo = '';
      res.on('data', (c) => { corpo += c; });
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, corpo }));
    });
    r.on('error', falha);
    r.end(metodo === 'POST' ? '{}' : undefined);
  });
}

test('desligado: painel vai para o Closer, API responde 410, webhook do Pronix Club segue', async () => {
  const srv = http.createServer(app).listen(0);
  try {
    const raiz = await pedir(srv, 'GET', '/');
    assert.equal(raiz.status, 302);
    assert.equal(raiz.headers.location, 'https://report-closer.vercel.app/');
    const api = await pedir(srv, 'POST', '/api/report');
    assert.equal(api.status, 410);
    assert.match(JSON.parse(api.corpo).erro, /desligado[\s\S]*Closer/);
    const hook = await pedir(srv, 'POST', '/api/pronix-club/webhook');
    assert.notEqual(hook.status, 410, 'o webhook não é desligado');
    process.env.PRONIX_LIGADO = '1';
    assert.notEqual((await pedir(srv, 'GET', '/')).status, 302, 'religado');
  } finally {
    delete process.env.PRONIX_LIGADO;
    srv.close();
  }
});
