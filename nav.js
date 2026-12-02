// Navegacao por tela (L0, 0.0.15): uma tela visivel por vez, escolhida pelo endereco (#/talhoes etc.); F5 volta na mesma tela.
// Nao muda regra nem comando: so mostra/esconde as telas que o index.html ja traz. Tambem preenche a tela Inicio e a moldura (topo, menu).
// 0.0.17: moldura como no Stitch (topo com data e selo de conexao, botao "Novo..." no cabecalho da tela, cartoes do Inicio e do Banco/Drive).
(function (raiz) {
  'use strict';
  const ROTAS = ['inicio', 'fichas', 'safras', 'aplicar', 'galpao', 'tratamento', 'aplicacoes', 'painel', 'mais', 'talhoes', 'produtos', 'sementes', 'cultivares', 'medidas', 'configuracoes', 'consulta'];
  // 0.0.21: importar planilha, Banco/Drive e historico de mudancas viraram secoes de Configuracoes; os enderecos antigos (#/banco etc.) levam a secao certa
  const ANTIGAS = { importar: 'cfg-importar', banco: 'cfg-drive', historico: 'cfg-copia' };
  const NA_BARRA = ['inicio', 'fichas', 'aplicar', 'galpao', 'mais'];
  // telas ainda nao feitas: aparecem como "Em breve" (a rota existe, mas o index.html so mostra o aviso)
  const BREVES = {};
  const $ = (id) => document.getElementById(id);
  const texto = (id, t) => { const e = $(id); if (e) e.textContent = t; };

  const rotaBruta = () => String(location.hash || '').replace(/^#\/?/, '').split(/[/?]/)[0];
  function rotaAtual() {
    const r = rotaBruta();
    if (ANTIGAS[r]) return 'configuracoes';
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
    const sec = ANTIGAS[rotaBruta()] && $(ANTIGAS[rotaBruta()]);
    if (sec) sec.scrollIntoView(); else window.scrollTo(0, 0);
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
    const vencido = /acesso vencido/.test(conta), logado = conta !== 'não entrou' && !vencido; // 0.0.25 (D-082): acesso de 1 h vencido
    const ch = $('chipDrive'); if (ch) { ch.textContent = vencido ? 'RECONECTAR' : (logado ? 'CONECTADO' : 'SEM LOGIN'); ch.style.background = logado ? '' : 'var(--alerta-sup)'; ch.style.color = logado ? '' : 'var(--alerta)'; }
  }
  ['conta', 'sqlite', 'linhas'].forEach((id) => { const e = $(id); if (e) new MutationObserver(sincronizarTiles).observe(e, { childList: true, characterData: true, subtree: true }); });

  async function ler(chamar, tabela) {
    const r = await chamar('ler', { tabela, limite: 1000000, ordem: '' });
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
    await inicioReal(chamar);
  }

  // Inicio com numeros reais (0.0.21, fase D): fichas para executar, alertas de estoque e ultimas execucoes. So leitura; contas em regras.js (resumoInicio).
  function linhaInicio(rota, titulo, sub, tag, aviso) {
    const a = document.createElement('a'); a.className = 'linha'; a.href = rota;
    const d = document.createElement('div'), b = document.createElement('b'), sm = document.createElement('small');
    b.textContent = titulo; sm.textContent = sub; d.appendChild(b); d.appendChild(sm); a.appendChild(d);
    if (tag) { const t = document.createElement('span'); t.className = 'tag-ativa'; if (aviso) t.style.color = 'var(--alerta)'; t.textContent = tag; a.appendChild(t); }
    return a;
  }
  function preencher(id, itens, vazio) {
    const box = $(id); if (!box) return;
    box.innerHTML = '';
    if (!itens.length) { const v = document.createElement('div'); v.className = 'c-vazio'; v.textContent = vazio; box.appendChild(v); return; }
    itens.forEach((i) => box.appendChild(i));
  }
  async function inicioReal(chamar) {
    try {
      const R = await import('./regras.js'), C = await import('./custo.js');
      const T = {};
      for (const t of ['aplicacoes', 'aplicacao_areas', 'aplicacao_saidas', 'execucao_itens', 'mov_estoque', 'produtos']) T[t] = await ler(chamar, t);
      const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      const r = R.resumoInicio(T, d.toISOString().slice(0, 10));
      const num = (n) => Formato.num(n); // milhar com ponto (D-081)
      const dBR = (s) => String(s).slice(0, 10).split('-').reverse().join('/');
      const nf = (n) => String(n).padStart(4, '0');
      const cu = C.resumoCusto(T), reais = (n) => Formato.moeda(n);
      texto('kGasto', cu.temPreco ? reais(cu.gasto) : 'sem preço'); texto('kCompras', cu.temPreco ? reais(cu.entradas) : 'sem preço');
      const av = $('custoAviso'); if (av) { av.hidden = !cu.semPreco && cu.temPreco; av.textContent = !cu.temPreco ? 'Ainda não há compra com preço. Lance uma nota fiscal em Galpão para ver o custo.' : cu.semPreco + ' movimento(s) sem preço: não entram na conta.'; }
      texto('nFichas', String(r.fichas.length)); texto('nAlertas', String(r.baixos.length));
      preencher('listaFichas', r.fichas.slice(0, 4).map((f) => linhaInicio('#/aplicar', 'Ficha ' + nf(f.numero) + ' - ' + (f.areas || 'sem área'),
        (f.situacao === 'Parcialmente executada' ? 'Faltam ' + num(f.faltam) + ' ha' : num(f.faltam) + ' ha') + ' · safra ' + f.safra + (f.data_prevista ? ' · prevista ' + dBR(f.data_prevista) : ''), f.vencida ? 'Vencida' : (f.situacao === 'Parcialmente executada' ? 'Parcial' : 'Emitida'), f.vencida)), 'Nenhuma ficha pendente de execução.');
      preencher('listaAlertas', r.baixos.slice(0, 4).map((p) => linhaInicio('#/galpao', p.nome + ' - ' + num(p.saldo) + ' ' + p.unidade, 'Mínimo ' + num(p.minimo) + ' ' + p.unidade, 'Abaixo do mínimo', true)), 'Nenhum alerta de estoque.');
      preencher('listaExecucoes', r.ultimas.map((u) => linhaInicio('#/aplicacoes', dBR(u.data) + ' · ficha ' + nf(u.numero) + ' · ' + u.area_nome, u.produto_nome + ' · ' + num(u.hectares) + ' ha · ' + num(u.quantidade) + ' ' + u.unidade + ' · ' + u.responsavel, u.estornada ? 'Estoque estornado' : '', true)), 'Ainda não há execuções registradas.');
    } catch (e) { /* banco ainda sem as tabelas da fase C: ficam os cartoes vazios */ }
  }

  raiz.Nav = { atualizar, mostrar, rotaAtual, BREVES };
  topo(); espelhar(); mostrar();
})(window);
