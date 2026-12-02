// Service worker: deixa o app abrir sem internet (so os arquivos do proprio app; dados nunca passam por aqui).
const VERSAO = '0.0.28'; // mudar junto com index.html (data-versao), config.js (VERSAO) e app.js (VERSAO_APP)
const ARQUIVOS = ['./', 'index.html', 'app.js', 'config.js', 'db.worker.js', 'manifest.webmanifest',
  'esquema.sql', 'esquema.json', 'xlsm.js', 'regras.js', 'escrita.js', 'migracao.js', 'formato.js', 'tela.js', 'tabela.js', 'atualizar.js', 'tela_cadastros.js', 'tela_sementes.js', 'tela_safras.js', 'tela_fichas.js', 'tela_estoque.js', 'nfe.js', 'custo.js', 'tela_notas.js', 'tela_tratamento.js', 'tela_painel.js', 'historico.js', 'sincronizar.js', 'nav.js', 'tema.css', 'lib/sqlite3.mjs', 'lib/sqlite3.wasm', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

// J-4 (integracao 0.0.13): sempre buscar no SERVIDOR ('reload' pula o cache HTTP do navegador), para a versao nova nao
// guardar um .js velho que o navegador ainda tinha (A55).
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS.map((a) => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Microsoft/Graph: sempre direto
  // pedido de navegacao (mode 'navigate') nao pode ser recriado com opcoes: usa so o endereco
  const pedido = e.request.mode === 'navigate' ? new Request(e.request.url, { cache: 'reload' }) : new Request(e.request, { cache: 'reload' });
  e.respondWith(
    fetch(pedido).then((r) => { const c = r.clone(); caches.open(VERSAO).then((x) => x.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
