// Tabela com filtros (0.0.23, D-080). Componente reaproveitavel: Tela.tabela({...}) para listas de cadastro (Produtos, Talhoes; depois Sementes, Fichas...).
// Uma linha por registro; busca por texto + filtros por coluna acima; ordenar clicando no cabecalho; "N de M"; o NOME e um botao que chama aoEscolher(linha).
// Dado digitado aparece exatamente como foi gravado (D-060); nunca mostra ID. O miolo (filtrar/ordenar) e puro e roda no Node (testes/app/tabela.test.js).
// Colunas: [{chave, rotulo, tipo:'texto'|'num', valor(l) -> valor para ordenar/filtrar, texto(l) -> o que aparece (padrao: valor), nome:true (botao clicavel)}]
// Filtros: [{id, rotulo, opcoes:[{valor, rotulo}], teste(l, valor) -> boolean}]  (primeira opcao "Todos" e automatica)
(function (raiz) {
  'use strict';
  const semAcento = (t) => String(t === null || t === undefined ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const cmpTexto = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  const vazio = (v) => v === null || v === undefined || v === '';

  // Numero no formato brasileiro (virgula decimal, milhar com ponto)
  function numeroBR(n, casas) {
    if (vazio(n) || isNaN(Number(n))) return '';
    return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: casas === undefined ? 3 : casas });
  }

  function textoDaLinha(l, colunas) { return semAcento(colunas.map((c) => { const t = c.texto ? c.texto(l) : c.valor(l); return vazio(t) ? '' : t; }).join(' ')); }

  // estado: {busca, filtros:{id:valor}, ordem:{chave, dir:1|-1}|null}. Devolve a lista filtrada e ordenada (a original nao muda).
  function preparar(linhas, colunas, filtros, estado) {
    const q = semAcento(estado.busca || '').trim().split(/\s+/).filter(Boolean);
    const ativos = (filtros || []).filter((f) => !vazio((estado.filtros || {})[f.id]));
    let r = linhas.filter((l) => {
      if (q.length) { const t = textoDaLinha(l, colunas); if (!q.every((p) => t.indexOf(p) >= 0)) return false; }
      return ativos.every((f) => f.teste(l, estado.filtros[f.id]));
    });
    const o = estado.ordem && colunas.find((c) => c.chave === estado.ordem.chave);
    if (o) {
      const dir = estado.ordem.dir === -1 ? -1 : 1;
      r = r.map((l, i) => ({ l, i })).sort((x, y) => {
        const a = o.valor(x.l), b = o.valor(y.l), va = vazio(a), vb = vazio(b);
        if (va || vb) return va && vb ? x.i - y.i : (va ? 1 : -1); // vazio sempre no fim, em qualquer direcao
        const c = o.tipo === 'num' ? Number(a) - Number(b) : cmpTexto(a, b);
        return c ? c * dir : x.i - y.i;
      }).map((x) => x.l);
    }
    return r;
  }
  // "N de M" (ou "M registros" sem filtro nenhum)
  function contagem(achados, total) { return achados === total ? total + (total === 1 ? ' registro' : ' registros') : achados + ' de ' + total + ' registros'; }
  // Clique no cabecalho: 1o clique = crescente, 2o = decrescente, 3o = sem ordem propria
  function proximaOrdem(ordem, chave) {
    if (!ordem || ordem.chave !== chave) return { chave, dir: 1 };
    return ordem.dir === 1 ? { chave, dir: -1 } : null;
  }

  const Tabela = { preparar, contagem, proximaOrdem, numeroBR, semAcento };

  // ---------- Desenho (so usa createElement/appendChild/textContent/className/setAttribute/innerHTML) ----------
  function tabela(o) {
    const doc = raiz.document;
    const el = (tag, txt, cls) => { const e = doc.createElement(tag); if (txt !== undefined && txt !== null) e.textContent = txt; if (cls) e.className = cls; return e; };
    const alvo = o.alvo; alvo.innerHTML = '';
    const colunas = o.colunas, filtros = o.filtros || [], itens = o.itens;
    const estado = { busca: '', filtros: {}, ordem: o.ordemInicial ? { chave: o.ordemInicial.chave, dir: o.ordemInicial.dir === -1 ? -1 : 1 } : null };

    const barra = el('div', undefined, 'tab-filtros');
    const busca = el('input'); busca.type = 'search'; busca.placeholder = o.rotuloBusca || 'Buscar...'; busca.setAttribute('aria-label', busca.placeholder);
    busca.oninput = () => { estado.busca = busca.value; desenhar(); };
    const selects = filtros.map((f) => {
      const s = el('select'); s.setAttribute('aria-label', f.rotulo);
      const op0 = el('option', f.rotulo + ': todos'); op0.value = ''; s.appendChild(op0);
      f.opcoes.forEach((p) => { const op = el('option', p.rotulo); op.value = String(p.valor); s.appendChild(op); });
      s.onchange = () => { estado.filtros[f.id] = s.value; desenhar(); };
      return s;
    });
    const info = el('p', '', 'sub tab-info');
    const rolagem = el('div', undefined, 'tab-rolagem');
    const tb = el('table', undefined, 'tab'), thead = el('thead'), tbody = el('tbody');
    const trh = el('tr'); const ths = {};
    colunas.forEach((c) => {
      const th = el('th', undefined, c.tipo === 'num' ? 'num' : ''); th.setAttribute('scope', 'col');
      const b = el('button', c.rotulo, 'tab-ord'); b.type = 'button';
      b.onclick = () => { estado.ordem = proximaOrdem(estado.ordem, c.chave); desenhar(); };
      th.appendChild(b); trh.appendChild(th); ths[c.chave] = { th, b };
    });
    thead.appendChild(trh); tb.appendChild(thead); tb.appendChild(tbody); rolagem.appendChild(tb);
    if (itens.length) { barra.appendChild(busca); selects.forEach((s) => barra.appendChild(s)); alvo.appendChild(barra); }
    alvo.appendChild(info);
    if (itens.length) alvo.appendChild(rolagem);

    function desenhar() {
      const achados = preparar(itens, colunas, filtros, estado);
      colunas.forEach((c) => {
        const ativa = estado.ordem && estado.ordem.chave === c.chave;
        ths[c.chave].th.setAttribute('aria-sort', ativa ? (estado.ordem.dir === 1 ? 'ascending' : 'descending') : 'none');
        ths[c.chave].b.textContent = c.rotulo + (ativa ? (estado.ordem.dir === 1 ? ' ▲' : ' ▼') : '');
      });
      tbody.innerHTML = '';
      achados.forEach((l) => {
        const tr = el('tr');
        colunas.forEach((c) => {
          const td = el('td', undefined, c.tipo === 'num' ? 'num' : '');
          const t = c.texto ? c.texto(l) : c.valor(l); const txt = vazio(t) ? '—' : String(t);
          if (c.nome) { const b = el('button', txt, 'tab-nome'); b.type = 'button'; b.onclick = () => o.aoEscolher(l); td.appendChild(b); }
          else td.textContent = txt;
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      info.textContent = !itens.length ? (o.vazio || 'Nada cadastrado ainda.')
        : (!achados.length ? 'Nada encontrado com esses filtros. (0 de ' + itens.length + ' registros)' : contagem(achados.length, itens.length));
    }
    desenhar();
    return { redesenhar: desenhar, estado, achados: () => preparar(itens, colunas, filtros, estado) };
  }

  if (raiz.Tela) raiz.Tela.tabela = tabela;
  raiz.TabelaLib = Tabela;
  if (typeof module !== 'undefined' && module.exports) module.exports = Tabela;
})(typeof window !== 'undefined' ? window : globalThis);
