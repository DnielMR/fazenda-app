// Navegacao por tela (L0, 0.0.15): uma tela visivel por vez, escolhida pelo endereco (#/talhoes etc.); F5 volta na mesma tela.
// Nao muda regra nem comando: so mostra/esconde as telas que o index.html ja traz. Tambem preenche a tela Inicio e a moldura (topo, menu).
// 0.0.17: moldura como no Stitch (topo com data e selo de conexao, botao "Novo..." no cabecalho da tela, cartoes do Inicio e do Banco/Drive).
(function (raiz) {
  'use strict';
  const ROTAS = ['inicio', 'fichas', 'safras', 'aplicar', 'galpao', 'mais', 'talhoes', 'produtos', 'sementes', 'cultivares', 'medidas', 'importar', 'banco', 'historico', 'consulta'];
  const NA_BARRA = ['inicio', 'fichas', 'aplicar', 'galpao', 'mais'];
  // telas ainda nao feitas: aparecem como "Em breve" (a rota existe, mas o index.html so mostra o aviso)
  const BREVES = { aplicar: 1, galpao: 1 };
  const $ = (id) => document.getElementById(id);
  const texto = (id, t) => { const e = $(id); if (e) e.textContent = t; };

  function rotaAtual() {
    const r = String(location.hash || '').replace(/^#\/?/, '').split(/[/?]/)[0];
    return ROTAS.indexOf(r) >= 0 ? r : 'inicio';
  }
  function mostrar() {
    const r = rotaAtual();
    document.querySelectorAll('.tela').forEach((t) => { t.hidden = t.getAttribute('data-tela') !== r; });
    document.querySelectorAll('[data-rota]').forEach((a) => {
      const alvo = a.getAttribute('data-rota');
      const ativo = a.closest('.barra') ? (alvo === r || (alvo === 'mais' && NA_BARRA.indexOf(r) < 0)) : alvo === r;
      if (ativo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const h = document.querySelector('.tela[data-tela="' + r + '"] h1');
    document.title = (h ? (h.firstChild ? h.firstChild.textContent : h.textContent).trim() + ' - ' : '') + 'Gestão Agrícola ' + ((raiz.APP_CONFIG || {}).VERSAO || '');
    sincronizarTiles();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', mostrar);

  // Topo: data de hoje e selo de conexao (so diz se o aparelho esta com internet; a conta Google aparece em Banco / Drive)
  function topo() {
    texto('dataHoje', new Date().toLocaleDateString('pt-BR'));
    const c = $('chipConexao'); if (!c) return;
    const on = navigator.onLine !== false;
    c.textContent = on ? 'CONECTADO' : 'SEM INTERNET'; c.classList.toggle('off', !on);
  }
  window.addEventListener('online', topo); window.addEventListener('offline', topo);

  // Botao "Novo..." do cabecalho de cada cadastro = o botao "+ ..." que a propria tela (tela.js) desenha; some quando a tela mostra o formulario
  function espelhar() {
    document.querySelectorAll('.btn-topo[data-aciona]').forEach((b) => {
      const alvo = $(b.getAttribute('data-aciona')); if (!alvo) return;
      const sync = () => {
        const interno = [].slice.call(alvo.querySelectorAll('button')).find((x) => !x.closest('form') && /^\+/.test(x.textContent.trim()));
        if (interno) interno.classList.add('espelhado');
        b.hidden = !interno; b._interno = interno || null;
      };
      b.onclick = () => { if (b._interno) b._interno.click(); };
      new MutationObserver(sync).observe(alvo, { childList: true, subtree: true });
      sync();
    });
  }

  const dataBR = (q) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(q || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : String(q || ''); };
  const mil = (n) => Number(n || 0).toLocaleString('pt-BR');
  let ultimaCopia = '';

  // Cartoes do Banco / Drive (copiam o que o app.js ja escreve em #conta, #sqlite e #linhas)
  function sincronizarTiles() {
    const conta = ($('conta') || {}).textContent || 'não entrou';
    texto('tileConta', conta); texto('tilePasta', (raiz.APP_CONFIG || {}).PASTA || '-');
    texto('tileCopia', ultimaCopia ? dataBR(ultimaCopia) : 'ainda não há');
    texto('tileBanco', (($('sqlite') || {}).textContent || '-').replace(/ \(guardado no aparelho\)/, '') + ' | ' + (($('linhas') || {}).textContent || '-'));
    const logado = conta !== 'não entrou';
    const ch = $('chipDrive'); if (ch) { ch.textContent = logado ? 'CONECTADO' : 'SEM LOGIN'; ch.style.background = logado ? '' : 'var(--alerta-sup)'; ch.style.color = logado ? '' : 'var(--alerta)'; }
  }
  ['conta', 'sqlite', 'linhas'].forEach((id) => { const e = $(id); if (e) new MutationObserver(sincronizarTiles).observe(e, { childList: true, characterData: true, subtree: true }); });

  async function ler(chamar, tabela) {
    const r = await chamar('ler', { tabela, limite: 1000, ordem: '' });
    return r.linhas.map((l) => { const o = {}; r.colunas.forEach((c, i) => { o[c] = l[i]; }); return o; });
  }

  // Chamado pelo app.js sempre que o banco muda: tabelas = [{nome, linhas}], chamar = chamada ao worker (so responde com o banco aberto)
  async function atualizar(chamar, tabelas) {
    const n = (nome) => { const t = (tabelas || []).find((x) => x.nome === nome); return t ? t.linhas : 0; };
    texto('nTalhoes', mil(n('areas'))); texto('nProdutos', mil(n('produtos'))); texto('nMedidas', mil(n('medidas')));
    try {
      const cs = (await chamar('copias')) || [];
      ultimaCopia = cs.map((c) => String(c.quando || '')).sort().pop() || '';
    } catch (e) { ultimaCopia = ''; }
    const f = $('faixaCopia'), msg = ultimaCopia ? 'Cópia de segurança guardada. Última em ' + dataBR(ultimaCopia) : 'Ainda não há cópia de segurança. O app guarda 1 por dia, na primeira gravação do dia.';
    if (f) f.textContent = msg;
    const p = $('pontoCopia'); if (p) p.classList.toggle('aviso', !ultimaCopia);
    texto('cardBackupTxt', ultimaCopia ? 'Última em ' + dataBR(ultimaCopia) : 'Ainda não há cópia');
    sincronizarTiles();
    // Safras abertas (leitura simples; nao muda nada)
    try {
      const abertas = (await ler(chamar, 'safras')).filter((s) => s.situacao === 'Aberta');
      const todasAreas = await ler(chamar, 'areas'), nomes = {}; todasAreas.forEach((a) => { nomes[a.id_area] = a.nome; });
      const ativas = todasAreas.filter((a) => a.situacao === 'Ativa');
      texto('kTalhoes', mil(ativas.length)); texto('kArea', ativas.reduce((t, a) => t + (Number(a.hectares) || 0), 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
      texto('kSafras', mil(abertas.length));
      texto('nSafras', String(abertas.length));
      texto('inicioSafra', abertas.length ? 'Safra ' + abertas[0].safra : '');
      const box = $('listaSafras'); if (box) {
        box.innerHTML = '';
        if (!abertas.length) { const v = document.createElement('div'); v.className = 'c-vazio'; v.textContent = 'Nenhuma safra aberta.'; box.appendChild(v); }
        abertas.slice(0, 4).forEach((s) => {
          const a = document.createElement('a'); a.className = 'linha'; a.href = '#/safras';
          const d = document.createElement('div'), b = document.createElement('b'), sm = document.createElement('small'), t = document.createElement('span');
          b.textContent = nomes[s.id_area] || 'Talhão'; sm.textContent = s.safra + ' · ' + s.cultivar; t.className = 'tag-ativa'; t.textContent = 'Ativa';
          d.appendChild(b); d.appendChild(sm); a.appendChild(d); a.appendChild(t); box.appendChild(a);
        });
      }
    } catch (e) { /* tabela ainda nao existe no banco: fica o cartao vazio */ }
  }

  raiz.Nav = { atualizar, mostrar, rotaAtual, BREVES };
  topo(); espelhar(); mostrar();
})(window);
