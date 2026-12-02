// Telas da Fase D (L4, 0.0.21, D-078): Historico de aplicacoes (#/aplicacoes) e Painel safra x produto (#/painel). SO LEITURA: nao grava nada.
// Contas em regras.js (historicoConsolidado, painelSafraProduto): so execucao confirmada; mes derivado da data efetiva; execucao com movimento
// estornado continua na lista COM aviso (D-076: o estorno devolve so o estoque). Grafico em HTML/CSS proprio (sem biblioteca: o app funciona offline).
// Nomes na tela, nunca IDs (D-060).
(function (raiz) {
  'use strict';
  const Tela = raiz.Tela;
  const $ = (id) => document.getElementById(id);
  const el = (tag, txt, cls) => Tela.el(tag, txt, cls);
  const num = (n) => Formato.num(n); // milhar com ponto (D-081)
  const reais = (n) => Formato.moeda(n);
  const dataBr = (t) => { const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
  const ordNome = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  const TABELAS = ['execucao_itens', 'aplicacoes', 'aplicacao_areas', 'mov_estoque', 'areas', 'produtos'];
  let regras = null, custo = null, T = {};
  let fHist = { safra: '', id_area: '', id_produto: '', de: '', ate: '' }, fPainel = { safra: '', id_produto: '' };

  async function lerTudo(tabela) {
    const r = await raiz.appFazenda.chamar('ler', { tabela, limite: 1000000 });
    return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
  }
  async function recarregar() { regras = regras || await import('./regras.js'); custo = custo || await import('./custo.js'); for (const t of TABELAS) T[t] = await lerTudo(t); }
  function select(rotulo, opcoes, valor, aoMudar, pai) {
    pai.appendChild(el('label', rotulo));
    const s = el('select'); s.setAttribute('aria-label', rotulo);
    opcoes.forEach(([v, t]) => s.appendChild(new Option(t, v)));
    s.value = valor; s.onchange = () => aoMudar(s.value); pai.appendChild(s); return s;
  }
  const kpi = (pai, r, v, extra) => { const d = el('div', undefined, 'kpi'); d.appendChild(el('small', r)); d.appendChild(el('b', v)); if (extra) d.appendChild(el('span', extra, 'sub')); pai.appendChild(d); return d; };
  function tabela(cabecalho, linhas, avisoLinha) {
    const wrap = el('div'); wrap.style.overflowX = 'auto';
    const tb = el('table'), th = el('tr'); cabecalho.forEach((t) => th.appendChild(el('th', t))); tb.appendChild(th);
    linhas.forEach((cels, i) => { const tr = el('tr'); cels.forEach((c) => tr.appendChild(el('td', c))); if (avisoLinha && avisoLinha(i)) tr.style.color = 'var(--alerta)'; tb.appendChild(tr); });
    wrap.appendChild(tb); return wrap;
  }
  async function abrir(alvo, fn) {
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try { await recarregar(); } catch (e) {
      const sem = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      alvo.appendChild(el('p', sem ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler os dados: ' + Tela.erroSimples(e), 'sub')); return;
    }
    fn(alvo);
  }
  const textoEstorno = (n) => 'ESTOQUE ESTORNADO (' + n + ' movimento' + (n > 1 ? 's' : '') + '): a execução continua registrada, só o estoque voltou';

  // ======================= HISTORICO DE APLICACOES =======================
  function historico(alvo) {
    alvo.innerHTML = '';
    const todas = regras.historicoConsolidado(T, {});
    const safras = [...new Set(todas.map((l) => l.safra))].sort().reverse();
    const areas = [...new Map(todas.map((l) => [l.id_area, l.area_nome])).entries()].sort((a, b) => ordNome(a[1], b[1]));
    const prods = [...new Map(todas.map((l) => [l.id_produto, l.produto_nome])).entries()].sort((a, b) => ordNome(a[1], b[1]));
    const fl = el('div', undefined, 'filtro');
    select('Safra', [['', 'Todas']].concat(safras.map((s) => [s, s])), fHist.safra, (v) => { fHist.safra = v; historico(alvo); }, fl);
    select('Área', [['', 'Todas']].concat(areas), fHist.id_area, (v) => { fHist.id_area = v; historico(alvo); }, fl);
    select('Produto', [['', 'Todos']].concat(prods), fHist.id_produto, (v) => { fHist.id_produto = v; historico(alvo); }, fl);
    const de = el('input'); de.type = 'date'; de.value = fHist.de; de.onchange = () => { fHist.de = de.value; historico(alvo); };
    const ate = el('input'); ate.type = 'date'; ate.value = fHist.ate; ate.onchange = () => { fHist.ate = ate.value; historico(alvo); };
    fl.appendChild(el('label', 'De')); fl.appendChild(de); fl.appendChild(el('label', 'Até')); fl.appendChild(ate);
    const limpa = el('button', 'Limpar filtros', 'sec'); limpa.type = 'button'; limpa.onclick = () => { fHist = { safra: '', id_area: '', id_produto: '', de: '', ate: '' }; historico(alvo); }; fl.appendChild(limpa);
    alvo.appendChild(fl);
    const linhas = regras.historicoConsolidado(T, fHist);
    const k = el('div', undefined, 'grade3 kpis');
    kpi(k, 'APLICAÇÕES NO FILTRO', String(linhas.length), 'ficha × área × produto');
    kpi(k, 'HECTARES APLICADOS', num(linhas.reduce((t, l) => t + l.hectares_tratados, 0)) + ' ha', 'soma das linhas');
    const parc = linhas.filter((l) => l.situacao !== 'Executada').length, est = linhas.filter((l) => l.estornadas > 0).length;
    const kp = kpi(k, 'PARCIAIS / ESTORNADAS', parc + ' / ' + est, 'execução parcial / com estoque estornado'); if (parc + est) kp.style.borderColor = 'var(--alerta)';
    alvo.appendChild(k);
    alvo.appendChild(el('p', 'Só execução confirmada. O mês vem da data da aplicação. Execução em etapas aparece numa linha só, com as quantidades somadas.', 'sub'));
    if (!linhas.length) { alvo.appendChild(el('p', todas.length ? 'Nenhuma aplicação neste filtro.' : 'Ainda não há aplicação executada. Registre a execução de uma ficha em Aplicar.', 'sub')); return; }
    alvo.appendChild(tabela(['Data', 'Mês', 'Ficha', 'Safra', 'Área', 'Produto', 'Hectares', 'Recomendada', 'Aplicada', 'Situação', 'Responsável', 'Aviso'],
      linhas.map((l) => [dataBr(l.data_efetiva), l.mes, Tela.numeroFicha(l.numero), l.safra, l.area_nome + (l.parte ? ' (' + l.parte + ')' : ''), l.produto_nome, num(l.hectares_tratados) + ' de ' + num(l.hectares_previstos),
        num(l.quantidade_recomendada) + ' ' + l.unidade, num(l.quantidade_efetiva) + ' ' + l.unidade, l.situacao + (l.etapas > 1 ? ' (' + l.etapas + ' etapas)' : ''), l.responsavel, l.estornadas ? textoEstorno(l.estornadas) : ''])
      , (i) => linhas[i].estornadas > 0));
  }

  // Preco medio e gasto por produto (custo.js). Sem preco: avisa e nao inventa valor.
  function custoProdutos(alvo, cu, idProduto) {
    const prods = cu.produtos.filter((x) => !idProduto || x.id_produto === idProduto);
    const sem = prods.reduce((t, x) => t + x.semPreco.n, 0) + prods.reduce((t, x) => t + x.consumido.semPreco, 0);
    if (sem) Tela.mensagem(alvo, 'info', ['Atenção: ' + sem + ' movimento(s) sem preço (entrada manual ou produto sem nota fiscal). Eles não entram no preço médio nem no gasto; nenhum valor foi inventado.']);
    const sec = el('section', undefined, 'cartao'); sec.appendChild(el('h2', 'Preço médio e gasto por produto')); const zona = el('div'); sec.appendChild(zona); alvo.appendChild(sec);
    Tela.tabela({ alvo: zona, itens: prods, rotuloBusca: 'Buscar produto...', vazio: 'Ainda não há movimento de estoque.', aoEscolher: () => {}, ordemInicial: { chave: 'nome', dir: 1 },
      colunas: [{ chave: 'nome', rotulo: 'Produto', valor: (x) => x.nome },
        { chave: 'preco', rotulo: 'Preço médio', tipo: 'num', valor: (x) => x.precoMedio, texto: (x) => (x.precoMedio === null ? 'sem preço' : reais(x.precoMedio) + ' / ' + x.unidade) },
        { chave: 'comp', rotulo: 'Comprado (notas)', tipo: 'num', valor: (x) => x.entradas.valor, texto: (x) => (x.entradas.n ? reais(x.entradas.valor) + ' (' + num(x.entradas.quantidade) + ' ' + x.unidade + ')' : 'sem preço') },
        { chave: 'cons', rotulo: 'Consumido', tipo: 'num', valor: (x) => x.consumido.valor, texto: (x) => num(x.consumido.quantidade) + ' ' + x.unidade + (x.consumido.valor === null ? (x.consumido.quantidade ? ' (sem preço)' : '') : ' = ' + reais(x.consumido.valor)) },
        { chave: 'sem', rotulo: 'Sem preço', tipo: 'num', valor: (x) => x.semPreco.n, texto: (x) => (x.semPreco.n ? x.semPreco.n + ' entrada(s)' : '') }] });
  }

  // ======================= PAINEL safra x produto =======================
  function painel(alvo) {
    alvo.innerHTML = '';
    const base = regras.painelSafraProduto(T, {});
    const fl = el('div', undefined, 'filtro');
    select('Safra', [['', 'Todas']].concat(base.safras.map((s) => [s, s])), fPainel.safra, (v) => { fPainel.safra = v; painel(alvo); }, fl);
    select('Produto', [['', 'Todos']].concat(base.produtos.map((p) => [p.id_produto, p.nome])), fPainel.id_produto, (v) => { fPainel.id_produto = v; painel(alvo); }, fl);
    const atual = el('button', 'Atualizar', 'sec'); atual.type = 'button';
    atual.onclick = async () => { atual.disabled = true; await abrir(alvo, painel); }; // relê o banco: inclui a execução nova
    fl.appendChild(atual); alvo.appendChild(fl);
    const p = regras.painelSafraProduto(T, fPainel);
    const k = el('div', undefined, 'grade3 kpis');
    kpi(k, 'SAFRAS NO PAINEL', String(new Set(p.linhas.map((l) => l.safra)).size));
    kpi(k, 'PRODUTOS APLICADOS', String(new Set(p.linhas.map((l) => l.id_produto)).size));
    const cu = custo.custoEstoque(T), cuSafra = new Map(cu.safras.map((s) => [s.safra + '|' + s.id_produto, s]));
    const dosLinhas = p.linhas.map((l) => cuSafra.get(l.safra + '|' + l.id_produto)).filter(Boolean);
    const temCusto = dosLinhas.some((s) => s.valor !== null);
    kpi(k, 'GASTO (PREÇO MÉDIO DAS NOTAS)', temCusto ? reais(dosLinhas.reduce((t, s) => t + (s.valor || 0), 0)) : 'sem preço', temCusto ? 'consumo ao preço médio ponderado' : 'nenhum produto aplicado tem preço de nota');
    alvo.appendChild(k);
    if (p.estornadas) Tela.mensagem(alvo, 'info', ['Atenção: ' + p.estornadas + ' execução(ões) tiveram o estoque estornado. Elas continuam somadas aqui, porque a aplicação aconteceu no campo.']);
    custoProdutos(alvo, cu, fPainel.id_produto);
    if (!p.linhas.length) { alvo.appendChild(el('p', base.linhas.length ? 'Nada neste filtro.' : 'Ainda não há aplicação executada.', 'sub')); return; }
    // grafico simples (barras de HTML/CSS): quantidade aplicada por safra x produto; a escala vale por unidade (L com L, kg com kg)
    const maxPorUn = {}; p.linhas.forEach((l) => { maxPorUn[l.unidade] = Math.max(maxPorUn[l.unidade] || 0, l.quantidade); });
    const g = el('section', undefined, 'cartao'); g.appendChild(el('h2', 'Quantidade aplicada por safra e produto'));
    p.linhas.forEach((l) => {
      const linha = el('div'); linha.style.cssText = 'display:grid;grid-template-columns:minmax(120px,30%) 1fr auto;gap:8px;align-items:center;margin:6px 0';
      linha.appendChild(el('span', l.safra + ' · ' + l.produto_nome));
      const trilho = el('div'); trilho.style.cssText = 'background:var(--hover);border-radius:6px;height:18px;overflow:hidden';
      const barra = el('div'); barra.style.cssText = 'height:100%;background:var(--verde-2);border-radius:6px;width:' + (maxPorUn[l.unidade] ? Math.max(2, Math.round(l.quantidade / maxPorUn[l.unidade] * 100)) : 0) + '%';
      barra.setAttribute('role', 'img'); barra.setAttribute('aria-label', num(l.quantidade) + ' ' + l.unidade); trilho.appendChild(barra);
      linha.appendChild(trilho); linha.appendChild(el('b', num(l.quantidade) + ' ' + l.unidade)); g.appendChild(linha);
    });
    alvo.appendChild(g);
    const sec = el('section', undefined, 'cartao'); sec.appendChild(el('h2', 'Gasto por safra e produto')); const zona = el('div'); sec.appendChild(zona); alvo.appendChild(sec);
    const itens = p.linhas.map((l) => ({ l, c: cuSafra.get(l.safra + '|' + l.id_produto) || null }));
    Tela.tabela({ alvo: zona, itens, rotuloBusca: 'Buscar safra ou produto...', aoEscolher: () => {}, ordemInicial: { chave: 'safra', dir: -1 },
      colunas: [{ chave: 'safra', rotulo: 'Safra', valor: (it) => it.l.safra }, { chave: 'produto', rotulo: 'Produto', valor: (it) => it.l.produto_nome },
        { chave: 'fichas', rotulo: 'Fichas', tipo: 'num', valor: (it) => it.l.fichas }, { chave: 'ha', rotulo: 'Hectares', tipo: 'num', valor: (it) => it.l.hectares, texto: (it) => num(it.l.hectares) + ' ha' },
        { chave: 'rec', rotulo: 'Recomendada', tipo: 'num', valor: (it) => it.l.recomendada, texto: (it) => num(it.l.recomendada) + ' ' + it.l.unidade },
        { chave: 'qtd', rotulo: 'Aplicada', tipo: 'num', valor: (it) => it.l.quantidade, texto: (it) => num(it.l.quantidade) + ' ' + it.l.unidade + (it.l.estornadas ? ' (estoque estornado)' : '') },
        { chave: 'gasto', rotulo: 'Gasto', tipo: 'num', valor: (it) => (it.c && it.c.valor !== null ? it.c.valor : null), texto: (it) => (it.c && it.c.valor !== null ? reais(it.c.valor) : 'sem preço') }] });
    alvo.appendChild(el('p', 'Hectares: cada área conta uma vez por safra e produto, mesmo que tenha recebido o produto em mais de uma ficha. Gasto = quantidade tirada do estoque x preço médio das notas; execução com estoque estornado não entra no gasto.', 'sub'));
  }

  const carregarHistorico = () => abrir($('telaAplicacoes'), historico);
  const carregarPainel = () => abrir($('telaPainel'), painel);
  raiz.TelaPainel = { carregar() { carregarHistorico(); carregarPainel(); }, carregarHistorico, carregarPainel };
})(window);
