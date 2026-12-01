// Telas da Fase C (L3a 0.0.19 D-076; extrato kardex t06 na L3b 0.0.20 D-077): Aplicar (registrar execucao da ficha, t04), Galpao (estoque, t05), lancar entrada/ajuste (t07)
// e estorno de movimento. Entrada por nota fiscal (XML) e notas lancadas: tela_notas.js (N2, 0.0.27). Padrao tela.js: lista -> formulario -> "Confira antes de gravar" -> mensagem final.
// Comandos de regras.js: confirmar_execucao, registrar_entrada_estoque, estornar_movimento. O estoque so cai na execucao (R6).
// Saldo na tela = saldo_inicial + soma dos movimentos Confirmada (regras.calcularSaldos), nunca digitado. Estoque negativo so com motivo (D-055).
// Nomes na tela, nunca IDs (D-060).
(function (raiz) {
  'use strict';
  const Tela = raiz.Tela;
  const chamar = (acao, dados) => raiz.appFazenda.chamar(acao, dados);
  const $ = (id) => document.getElementById(id);
  const el = (tag, txt, cls) => Tela.el(tag, txt, cls);
  const num = (n) => Formato.num(n); // so para mostrar (milhar com ponto, D-081)
  const numC = (n) => Formato.campo(n); // para preencher campo de digitar (sem milhar)
  const dataBr = (t) => { const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
  const hoje = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const ordNome = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  const botao = (t, cls) => { const b = el('button', t, cls); b.type = 'button'; return b; };
  const TABELAS = ['aplicacoes', 'aplicacao_areas', 'aplicacao_itens', 'aplicacao_saidas', 'execucao_itens', 'mov_estoque', 'produtos', 'medidas', 'sementes'];
  let regras = null, T = {}, ultimoResp = '';

  async function lerTudo(tabela) {
    const r = await chamar('ler', { tabela, limite: 1000000 });
    return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
  }
  async function recarregar() { regras = regras || await import('./regras.js'); for (const t of TABELAS) T[t] = await lerTudo(t); }
  const ler = (tabela, onde) => (T[tabela] || []).filter((r) => Object.keys(onde || {}).every((k) => r[k] === onde[k]));
  const saldos = () => regras.calcularSaldos(T.produtos, T.mov_estoque);
  const haFeitos = (s) => T.execucao_itens.filter((e) => e.id_aplicacao === s.id_aplicacao && e.id_item === s.id_item && e.id_area === s.id_area && e.situacao === 'Confirmada').reduce((t, e) => t + Number(e.hectares_tratados), 0);

  // Grava e mostra o resultado na propria tela (copia de seguranca e erro em portugues, como tela_fichas.js)
  async function gravarAqui(zona, comandos, linhasOk, semCopia) {
    try {
      Tela.semCopiaProxima = semCopia || null;
      const r = await Tela.gravar(comandos);
      zona.innerHTML = '';
      Tela.mensagem(zona, 'ok', r.resultados[0].repetido ? 'Isto já estava gravado; nada mudou.' : linhasOk);
      return true;
    } catch (e) {
      zona.innerHTML = '';
      if (e && e.codigo === 'COPIA_FALHOU') {
        Tela.mensagem(zona, 'erro', Tela.mensagemFalhaCopia(e.erroCopia || e));
        const sem = botao('Gravar mesmo assim, sem cópia hoje', 'sec');
        sem.onclick = async () => {
          sem.remove();
          if (await Tela.confirmar(zona, ['Gravar SEM cópia de segurança hoje?', 'A escolha fica registrada no histórico; a próxima gravação tenta a cópia de novo.'], 'Sim, gravar sem cópia')) await gravarAqui(zona, comandos, linhasOk, String(e.erroCopia || e.message || 'falha'));
          else zona.appendChild(sem);
        };
        zona.appendChild(sem);
      } else Tela.mensagem(zona, 'erro', ['Não foi gravado.', Tela.erroSimples(e)]);
      return false;
    } finally { Tela.semCopiaProxima = null; }
  }
  // Campo com rotulo (mesmo visual do formulario padrao)
  function campo(pai, rotulo, ent, ajuda) { const w = el('div', undefined, 'campo'); w.appendChild(el('label', rotulo)); w.appendChild(ent); if (ajuda) w.appendChild(el('small', ajuda)); pai.appendChild(w); return w; }
  function entrada(valor, tipo, decimal) { const i = el('input'); i.type = tipo || 'text'; i.value = valor === undefined || valor === null ? '' : valor; if (decimal) i.inputMode = 'decimal'; return i; }
  function cartao(pai, icone, cor, titulo, sub) {
    const s = el('section', undefined, 'cartao'), cab = el('div', undefined, 'c-cab'), ic = el('span', undefined, 'c-ic ' + cor);
    ic.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#' + icone + '"/></svg>';
    const tx = el('div'); tx.appendChild(el('h2', titulo)); if (sub) tx.appendChild(el('p', sub, 'sub'));
    cab.appendChild(ic); cab.appendChild(tx); s.appendChild(cab); pai.appendChild(s); return s;
  }
  // D-055: caixa "estoque negativo" (so aparece quando falta saldo). Devolve {caixa, ler() -> {autoriza_negativo, motivo_autorizacao}}
  function caixaNegativo(pai) {
    const box = el('div', undefined, 'campo'); box.hidden = true;
    const lb = el('label'), ck = el('input'); ck.type = 'checkbox'; lb.appendChild(ck); lb.appendChild(document.createTextNode(' Gravar mesmo assim: o estoque fica negativo'));
    const mot = entrada(''); mot.placeholder = 'motivo (ex.: compra chegando, nota ainda não lançada)'; mot.maxLength = 500;
    box.appendChild(lb); box.appendChild(mot); box.appendChild(el('small', 'Só com motivo. O motivo fica na auditoria e no movimento.'));
    pai.appendChild(box);
    return { box, mostrar(v) { box.hidden = !v; }, dados: () => (box.hidden || !ck.checked ? {} : { autoriza_negativo: true, motivo_autorizacao: mot.value.trim() }) };
  }
  // unidades que servem para o produto (mesma grandeza; semente tambem massa <-> sementes)
  function unidadesDo(produto) {
    const base = T.medidas.find((m) => m.sigla === produto.unidade_base);
    const gs = !base ? [] : produto.tipo === 'Semente' && ['Massa', 'Sementes'].includes(base.grandeza) ? ['Massa', 'Sementes'] : [base.grandeza];
    const lista = regras.medidasParaEscolha(T.medidas, 'Quantidade').filter((m) => gs.includes(m.grandeza)).map((m) => m.sigla);
    return lista.includes(produto.unidade_base) ? lista : [produto.unidade_base].concat(lista);
  }
  function selUnidade(produto) { const s = el('select'); unidadesDo(produto).forEach((u) => s.appendChild(new Option(u, u))); s.value = produto.unidade_base; return s; }
  async function abrir(alvo, fn) {
    alvo.innerHTML = '';
    try { await recarregar(); } catch (e) {
      const sem = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      alvo.appendChild(el('p', sem ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler os dados: ' + Tela.erroSimples(e), 'sub')); return;
    }
    fn();
  }

  // ======================= APLICAR (t04): registrar execucao =======================
  const fichasAbertas = () => T.aplicacoes.filter((f) => f.situacao === 'Recomendada' || f.situacao === 'Parcialmente executada');
  function carregarAplicar() { const a = $('telaAplicar'); if (a && raiz.appFazenda) return abrir(a, listaAplicar); }
  function listaAplicar() {
    const alvo = $('telaAplicar'); alvo.innerHTML = '';
    // digitar o codigo da saida impresso no PDF (0001-S01)
    const f = el('form', undefined, 'filtro'); f.noValidate = true;
    const cod = entrada(''); cod.placeholder = 'ex.: 0001-S01'; cod.setAttribute('aria-label', 'Código da saída');
    const lb = el('label', 'Código da saída (impresso na ficha)'); f.appendChild(lb); f.appendChild(cod);
    const ir = el('button', 'Abrir'); ir.type = 'submit'; f.appendChild(ir);
    const zona = el('div'); alvo.appendChild(f); alvo.appendChild(zona);
    f.onsubmit = (ev) => {
      ev.preventDefault(); zona.innerHTML = '';
      const c = regras.normalizarCodigoSaida(cod.value), s = c && T.aplicacao_saidas.find((x) => x.codigo === c);
      if (!s) { Tela.mensagem(zona, 'erro', ['Saída "' + cod.value.trim() + '" não encontrada.', 'Digite como está na ficha, ex.: 0001-S01.']); return; }
      const ficha = T.aplicacoes.find((x) => x.id_aplicacao === s.id_aplicacao);
      if (ficha.situacao === 'Cancelada') { Tela.mensagem(zona, 'erro', 'A ficha ' + Tela.numeroFicha(ficha.numero) + ' está cancelada: não pode ser executada.'); return; }
      if (ficha.situacao === 'Executada') { Tela.mensagem(zona, 'info', 'A ficha ' + Tela.numeroFicha(ficha.numero) + ' já foi executada inteira.'); return; }
      formExecutar(ficha, s.id_saida);
    };
    alvo.appendChild(el('h3', 'Fichas para executar'));
    const lista = el('div'); alvo.appendChild(lista);
    const itens = fichasAbertas().sort((a, b) => b.numero - a.numero).map((fc) => {
      const ar = T.aplicacao_areas.filter((a) => a.id_aplicacao === fc.id_aplicacao);
      const sds = T.aplicacao_saidas.filter((s) => s.id_aplicacao === fc.id_aplicacao && s.situacao !== 'Cancelada');
      const falta = Math.max(0, ...sds.map((s) => s.hectares - haFeitos(s)));
      return { ficha: fc, talhao: ar.map((a) => a.area_nome + (a.parte ? ' (' + a.parte + ')' : '')).join(', ') || 'sem área', falta: fc.situacao === 'Parcialmente executada' ? falta : null, produtos: sds.map((s) => s.produto_nome).join(', ') };
    });
    const unicos = (f) => [...new Set(itens.map(f))].sort(ordNome).map((v) => ({ valor: v, rotulo: String(v) }));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar ficha por número, área, produto...', vazio: 'Nenhuma ficha esperando execução. Emita a ficha na aba Fichas.', aoEscolher: (it) => formExecutar(it.ficha), ordemInicial: { chave: 'numero', dir: -1 },
      colunas: [{ chave: 'numero', rotulo: 'Ficha', tipo: 'num', nome: true, valor: (it) => it.ficha.numero, texto: (it) => Tela.numeroFicha(it.ficha.numero) }, { chave: 'talhao', rotulo: 'Talhão', valor: (it) => it.talhao },
        { chave: 'safra', rotulo: 'Safra', valor: (it) => it.ficha.safra }, { chave: 'data', rotulo: 'Emitida', valor: (it) => it.ficha.data_emissao, texto: (it) => dataBr(it.ficha.data_emissao) },
        { chave: 'produtos', rotulo: 'Produtos', valor: (it) => it.produtos }, { chave: 'falta', rotulo: 'Faltam', tipo: 'num', valor: (it) => it.falta, texto: (it) => (it.falta === null ? '' : num(it.falta) + ' ha') },
        { chave: 'situacao', rotulo: 'Situação', valor: (it) => it.ficha.situacao }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: unicos((it) => it.ficha.situacao), teste: (it, v) => it.ficha.situacao === v },
        { id: 'safra', rotulo: 'Safra', opcoes: unicos((it) => it.ficha.safra), teste: (it, v) => String(it.ficha.safra) === v },
        { id: 'talhao', rotulo: 'Talhão', opcoes: unicos((it) => it.talhao), teste: (it, v) => it.talhao === v }] });
  }

  function formExecutar(ficha, focoSaida) {
    const alvo = $('telaAplicar'); alvo.innerHTML = '';
    const ar = T.aplicacao_areas.filter((a) => a.id_aplicacao === ficha.id_aplicacao);
    const sds = T.aplicacao_saidas.filter((s) => s.id_aplicacao === ficha.id_aplicacao && s.situacao !== 'Cancelada').sort((a, b) => a.ordem - b.ordem);
    const abertas = sds.filter((s) => s.hectares - haFeitos(s) > 1e-9);
    const prevista = ar.reduce((t, a) => t + Number(a.hectares), 0);
    const falta = Math.max(0, ...abertas.map((s) => s.hectares - haFeitos(s)));
    const sal = saldos();
    const form = el('form', undefined, 'form'); form.noValidate = true;
    // cabecalho: ficha vinculada
    const cab = el('div', undefined, 'faixa' + (ficha.situacao === 'Parcialmente executada' ? ' aviso' : ''));
    cab.appendChild(el('b', 'Ficha vinculada: nº ' + Tela.numeroFicha(ficha.numero)));
    cab.appendChild(el('span', ' • ' + ar.map((a) => a.area_nome + (a.parte ? ' (' + a.parte + ')' : '')).join(', ') + ' (' + ficha.cultivar + ', ' + num(prevista) + ' ha) • ' + ficha.situacao + (ficha.situacao === 'Parcialmente executada' ? ' (faltam ' + num(falta) + ' ha)' : '')));
    form.appendChild(cab);
    // 1. identificacao
    const c1 = cartao(form, 'i-usuario', 'azul', '1. Identificação', 'Quem aplicou e quando. Safra ' + ficha.safra + '.');
    const data = entrada(hoje(), 'date'); campo(c1, 'Data da aplicação *', data);
    const resp = entrada(ultimoResp); resp.maxLength = 200; campo(c1, 'Operador responsável *', resp);
    // 2. area efetiva
    const c2 = cartao(form, 'i-talhao', 'verde', '2. Área efetiva', 'Área prevista da ficha: ' + num(prevista) + ' ha. Restante: ' + num(falta) + ' ha.');
    const haTodos = entrada(numC(falta), 'text', true); campo(c2, 'Área efetivamente aplicada (ha)', haTodos, 'Vale para todos os produtos abaixo (pode mudar linha por linha). Menos que o restante = execução parcial; o resto fica para outra etapa.');
    // 3. baixa real de insumos
    const c3 = cartao(form, 'i-caixa', 'laranja', '3. Baixa real de insumos', 'A quantidade real pode ser diferente da recomendada: as duas ficam guardadas. O estoque cai agora.');
    const wrap = el('div'); wrap.style.overflowX = 'auto';
    const tb = el('table'), th = el('tr');
    ['Baixar', 'Saída', 'Insumo', 'Dose prevista', 'Hectares', 'Qtd. prevista', 'Qtd. real', 'Unidade', 'Estoque (galpão)'].forEach((t) => th.appendChild(el('th', t)));
    tb.appendChild(th); wrap.appendChild(tb); c3.appendChild(wrap);
    const rows = [];
    sds.forEach((s) => {
      const feitos = haFeitos(s), resta = Math.round((s.hectares - feitos) * 1e9) / 1e9;
      const p = T.produtos.find((x) => x.id_produto === s.id_produto) || { nome: s.produto_nome, unidade_base: s.unidade_quantidade, tipo: 'Insumo' };
      const tr = el('tr'), td = (x) => { const c = el('td'); if (x instanceof Node) c.appendChild(x); else c.textContent = x; tr.appendChild(c); return c; };
      if (resta <= 1e-9) { td('—'); td(s.codigo); td(s.produto_nome); td(num(s.dose) + ' ' + s.unidade_dose); td(num(s.hectares)); td(num(s.quantidade) + ' ' + s.unidade_quantidade); td('já executada'); td(''); td(''); tb.appendChild(tr); return; }
      const ck = el('input'); ck.type = 'checkbox'; ck.checked = !focoSaida || focoSaida === s.id_saida; ck.setAttribute('aria-label', 'Baixar ' + s.codigo);
      const ha = entrada(numC(resta), 'text', true); ha.size = 6; ha.setAttribute('aria-label', 'Hectares ' + s.codigo);
      const prev = el('span'), real = entrada('', 'text', true); real.size = 8; real.setAttribute('aria-label', 'Quantidade real ' + s.codigo);
      const un = selUnidade(p), imp = el('span');
      const r = { s, p, ck, ha, real, un, prev, imp, mexeu: false, resta, feitos };
      const atualizar = () => {
        const h = Tela.lerNumero(ha.value), q = Number.isNaN(h) ? null : Math.round(s.quantidade * h / s.hectares * 1e6) / 1e6;
        prev.textContent = q === null ? '' : num(q) + ' ' + s.unidade_quantidade;
        if (!r.mexeu) { real.value = q === null ? '' : numC(q); un.value = p.unidade_base; }
        const sd = sal.get(p.id_produto); imp.textContent = sd === undefined ? '' : 'saldo ' + num(sd) + ' ' + p.unidade_base;
      };
      ha.oninput = atualizar; real.oninput = () => { r.mexeu = true; }; un.onchange = () => { r.mexeu = true; };
      td(ck); td(s.codigo + (feitos > 0 ? ' (' + num(feitos) + ' de ' + num(s.hectares) + ' ha feitos)' : '')); td(s.produto_nome); td(num(s.dose) + ' ' + s.unidade_dose); td(ha); td(prev); td(real); td(un); td(imp);
      tb.appendChild(tr); rows.push(r); atualizar();
    });
    haTodos.oninput = () => { const h = Tela.lerNumero(haTodos.value); rows.forEach((r) => { if (!Number.isNaN(h)) { r.ha.value = numC(Math.min(h, r.resta)); r.ha.oninput(); } }); };
    const neg = caixaNegativo(c3);
    const zona = el('div'), conf = el('button', 'Conferir e dar baixa'), canc = botao('Cancelar', 'sec'); conf.type = 'submit';
    form.appendChild(conf); form.appendChild(canc); form.appendChild(zona); alvo.appendChild(form);
    canc.onclick = () => listaAplicar();
    if (!rows.length) { Tela.mensagem(zona, 'info', 'Todas as saídas desta ficha já foram executadas.'); conf.hidden = true; }

    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return; zona.innerHTML = '';
      const erros = [], linhas = [];
      rows.filter((r) => r.ck.checked).forEach((r) => {
        const h = Tela.lerNumero(r.ha.value.trim()), q = Tela.lerNumero(r.real.value.trim());
        if (Number.isNaN(h)) erros.push(r.s.codigo + ': digite os hectares (só o número).');
        else if (Number.isNaN(q)) erros.push(r.s.codigo + ': digite a quantidade real (só o número).');
        else linhas.push({ id_saida: r.s.id_saida, hectares_tratados: h, quantidade_efetiva: q, unidade: r.un.value });
      });
      if (!linhas.length && !erros.length) erros.push('Marque pelo menos um produto para baixar.');
      const dados = Object.assign({ data_efetiva: data.value, responsavel: resp.value.trim(), linhas }, neg.dados());
      let c = null;
      if (!erros.length) { c = regras.conferirExecucaoParaTela(dados, ler); erros.push(...c.erros); neg.mostrar(c.faltaSaldo.length > 0); }
      if (erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(erros)); return; }
      const txt = ['Ficha ' + Tela.numeroFicha(ficha.numero) + ' - aplicação em ' + dataBr(dados.data_efetiva) + ' por ' + dados.responsavel]
        .concat(c.linhas.map((l) => l.codigo + ' ' + l.produto + ': ' + num(l.ha) + ' ha; recomendado ' + num(l.recomendada) + ', real ' + num(l.efetiva) + ' ' + l.unidade + (l.informado ? ' (digitado ' + l.informado + ')' : '') + ' → ' + l.situacao))
        .concat(c.faltaSaldo.map((f) => 'ATENÇÃO: o estoque de "' + f.nome + '" fica negativo (' + num(f.saldo - f.baixa) + ' ' + f.unidade + '). Motivo: ' + dados.motivo_autorizacao))
        .concat(['O estoque cai agora (um movimento por produto). Para desfazer depois, só por estorno com motivo.']);
      ocupado = true; conf.disabled = true; canc.disabled = true;
      if (!await Tela.confirmar(zona, txt, 'Confirmar e baixar estoque')) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      ultimoResp = dados.responsavel;
      const feito = await gravarAqui(zona, [{ tipo: 'confirmar_execucao', dados }], ['Gravado: execução da ficha ' + Tela.numeroFicha(ficha.numero) + '.', c.linhas.map((l) => l.produto + ' -' + num(l.efetiva) + ' ' + l.unidade).join('; '), 'Fica registrado na auditoria.']);
      if (!feito) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      form.querySelectorAll('input,select,button').forEach((x) => { if (!zona.contains(x)) x.disabled = true; });
      conf.hidden = true; canc.hidden = true;
      try { await recarregar(); } catch (e) { /* segue */ }
      const volta = botao('Voltar às fichas', 'sec'); volta.onclick = () => listaAplicar(); zona.appendChild(volta); volta.focus();
    };
  }

  // ======================= GALPAO (t05): estoque =======================
  function carregarGalpao() { const a = $('telaGalpao'); if (a && raiz.appFazenda) return abrir(a, listaGalpao); }
  function listaGalpao() {
    const alvo = $('telaGalpao'); alvo.innerHTML = '';
    const sal = saldos(), ativos = T.produtos.filter((p) => p.situacao === 'Ativo');
    const baixos = ativos.filter((p) => regras.abaixoDoMinimo(sal.get(p.id_produto), p.estoque_minimo));
    const entradas = T.mov_estoque.filter((m) => m.tipo === 'Entrada' && m.situacao === 'Confirmada').sort((a, b) => String(b.data + b.criado_em).localeCompare(String(a.data + a.criado_em)));
    // botoes (o "+" vira o botao do cabecalho, nav.js)
    const nova = botao('+ Lançar entrada'); nova.onclick = () => formLancamento({ tipo: 'Entrada' });
    const aj = botao('Ajuste / inventário', 'sec'); aj.onclick = () => formLancamento({ tipo: 'Ajuste positivo' });
    const porNota = botao('+ Entrada por nota (XML)', 'sec'); porNota.onclick = () => raiz.TelaNotas.entradaPorNota();
    const notas = botao('Notas lançadas', 'sec'); notas.onclick = () => raiz.TelaNotas.listaNotas();
    alvo.appendChild(nova); alvo.appendChild(porNota); alvo.appendChild(aj); alvo.appendChild(notas);
    const k = el('div', undefined, 'grade3 kpis');
    const kpi = (r, v, extra) => { const d = el('div', undefined, 'kpi'); d.appendChild(el('small', r)); d.appendChild(el('b', v)); if (extra) d.appendChild(el('span', extra, 'sub')); k.appendChild(d); return d; };
    kpi('PRODUTOS ATIVOS', String(ativos.length));
    const kb = kpi('ABAIXO DO MÍNIMO', String(baixos.length), baixos.length ? baixos.slice(0, 3).map((p) => p.nome).join(', ') : 'nenhum produto em alerta');
    if (baixos.length) kb.style.borderColor = 'var(--alerta)';
    kpi('ÚLTIMA ENTRADA', entradas.length ? dataBr(entradas[0].data) : '-', entradas.length ? entradas[0].produto_nome + ' +' + num(entradas[0].quantidade) + ' ' + entradas[0].unidade_base + (entradas[0].documento ? ' · ' + entradas[0].documento : '') : 'nenhuma ainda');
    alvo.appendChild(k);
    const lista = el('div'); alvo.appendChild(lista);
    const itens = T.produtos.slice().sort((a, b) => ordNome(a.nome, b.nome)).map((p) => {
      const s = sal.get(p.id_produto), baixo = regras.abaixoDoMinimo(s, p.estoque_minimo);
      return { p, s, baixo, negativo: s < -1e-9 };
    });
    const grupos = [...new Set(itens.reduce((t, it) => t.concat(String(it.p.grupo || '').split(';').map((x) => x.trim()).filter(Boolean)), []))].sort(ordNome);
    const estoque = (it, v) => (v === 'minimo' ? it.baixo : v === 'negativo' ? it.negativo : v === 'zero' ? !(it.s > 1e-9) : it.s > 1e-9);
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar produto, grupo...', vazio: 'Nenhum produto cadastrado. Cadastre em Produtos.', aoEscolher: (it) => extrato(it.p),
      colunas: [{ chave: 'nome', rotulo: 'Produto', nome: true, valor: (it) => it.p.nome, texto: (it) => (it.baixo ? '⚠ ' : '') + it.p.nome }, { chave: 'tipo', rotulo: 'Tipo', valor: (it) => it.p.tipo },
        { chave: 'grupo', rotulo: 'Grupo', valor: (it) => it.p.grupo }, { chave: 'saldo', rotulo: 'Saldo', tipo: 'num', valor: (it) => it.s, texto: (it) => num(it.s) },
        { chave: 'unidade', rotulo: 'Unidade', valor: (it) => it.p.unidade_base }, { chave: 'minimo', rotulo: 'Mínimo', tipo: 'num', valor: (it) => (it.p.estoque_minimo ? it.p.estoque_minimo : null), texto: (it) => (it.p.estoque_minimo ? num(it.p.estoque_minimo) : '') },
        { chave: 'alerta', rotulo: 'Alerta', valor: (it) => (it.baixo ? 'Abaixo do mínimo' : it.negativo ? 'Saldo negativo' : ''), texto: (it) => (it.baixo ? 'ABAIXO DO MÍNIMO' : it.negativo ? 'SALDO NEGATIVO' : '') },
        { chave: 'situacao', rotulo: 'Situação', valor: (it) => it.p.situacao }],
      filtros: [{ id: 'estoque', rotulo: 'Estoque', opcoes: [{ valor: 'minimo', rotulo: 'Abaixo do mínimo (' + baixos.length + ')' }, { valor: 'zero', rotulo: 'Sem saldo' }, { valor: 'com', rotulo: 'Com saldo' }, { valor: 'negativo', rotulo: 'Saldo negativo' }], teste: estoque },
        { id: 'grupo', rotulo: 'Grupo', opcoes: grupos.map((g) => ({ valor: g, rotulo: g })), teste: (it, v) => String(it.p.grupo || '').split(';').map((x) => x.trim()).indexOf(v) >= 0 },
        { id: 'tipo', rotulo: 'Tipo', opcoes: [...new Set(itens.map((it) => it.p.tipo).filter(Boolean))].sort(ordNome).map((t) => ({ valor: t, rotulo: t })), teste: (it, v) => it.p.tipo === v },
        { id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'Ativo', rotulo: 'Ativo' }, { valor: 'Inativo', rotulo: 'Inativo' }], teste: (it, v) => it.p.situacao === v }] });
  }

  // ======================= EXTRATO / KARDEX (t06, L3b): so leitura =======================
  // Por produto: movimentos Confirmada em ordem de data, entrada, saida, saldo apos cada um, tipo, origem e motivo (regras.extratoProduto).
  let periodoKardex = { de: '', ate: '' };
  function extrato(p) {
    const alvo = $('telaGalpao'); alvo.innerHTML = '';
    const s = saldos().get(p.id_produto), baixo = regras.abaixoDoMinimo(s, p.estoque_minimo);
    alvo.appendChild(el('h3', 'Extrato de movimentos (kardex) — ' + p.nome));
    if (baixo) Tela.mensagem(alvo, 'erro', ['Abaixo do estoque mínimo (' + num(p.estoque_minimo) + ' ' + p.unidade_base + ').']);
    // filtros: produto e periodo
    const fl = el('div', undefined, 'filtro'), sp = el('select');
    T.produtos.slice().sort((a, b) => ordNome(a.nome, b.nome)).forEach((x) => sp.appendChild(new Option(x.nome + ' (' + x.unidade_base + ')', x.id_produto)));
    sp.value = p.id_produto;
    const de = entrada(periodoKardex.de, 'date'), ate = entrada(periodoKardex.ate, 'date');
    const limpa = botao('Todo o período', 'sec');
    [[el('label', 'Produto'), sp], [el('label', 'De'), de], [el('label', 'Até'), ate]].forEach(([l, x]) => { fl.appendChild(l); fl.appendChild(x); });
    fl.appendChild(limpa); alvo.appendChild(fl);
    sp.onchange = () => { const n = T.produtos.find((x) => x.id_produto === sp.value); if (n) extrato(n); };
    de.onchange = () => { periodoKardex.de = de.value; extrato(p); };
    ate.onchange = () => { periodoKardex.ate = ate.value; extrato(p); };
    limpa.onclick = () => { periodoKardex = { de: '', ate: '' }; extrato(p); };
    const x = regras.extratoProduto(p, T.mov_estoque, periodoKardex), u = ' ' + p.unidade_base;
    const k = el('div', undefined, 'grade3 kpis');
    const kpi = (r, v, extra) => { const d = el('div', undefined, 'kpi'); d.appendChild(el('small', r)); d.appendChild(el('b', v)); if (extra) d.appendChild(el('span', extra, 'sub')); k.appendChild(d); };
    kpi('SALDO ANTERIOR', num(x.saldoAnterior) + u, periodoKardex.de ? 'em ' + dataBr(periodoKardex.de) : 'saldo inicial ' + num(p.saldo_inicial) + u);
    kpi('ENTRADAS', '+' + num(x.entradas) + u); kpi('SAÍDAS', '-' + num(x.saidas) + u);
    kpi(periodoKardex.ate ? 'SALDO EM ' + dataBr(periodoKardex.ate) : 'SALDO ATUAL', num(x.saldoFinal) + u, 'mínimo ' + (p.estoque_minimo ? num(p.estoque_minimo) + u : 'não informado'));
    alvo.appendChild(k);
    alvo.appendChild(el('p', 'Saldo = saldo inicial + movimentos confirmados (nunca digitado). Mais antigo primeiro.', 'sub'));
    const klista = el('div'); alvo.appendChild(klista);
    const kitens = x.linhas.map((l, i) => Object.assign({ ordem: i }, l));
    const unicos = (f) => [...new Set(kitens.map(f).filter((v) => v))].sort(ordNome).map((v) => ({ valor: v, rotulo: String(v) }));
    Tela.tabela({ alvo: klista, itens: kitens, rotuloBusca: 'Buscar movimento por data, tipo, origem, motivo...', vazio: 'Nenhum movimento neste período.', aoEscolher: () => {}, ordemInicial: { chave: 'ordem', dir: 1 },
      colunas: [{ chave: 'ordem', rotulo: 'Data', tipo: 'num', valor: (l) => l.ordem, texto: (l) => dataBr(l.data) }, { chave: 'tipo', rotulo: 'Tipo', valor: (l) => l.tipo }, { chave: 'origem', rotulo: 'Origem', valor: (l) => l.origem },
        { chave: 'entrada', rotulo: 'Entrada', tipo: 'num', valor: (l) => l.entrada, texto: (l) => (l.entrada === null ? '' : '+' + num(l.entrada)) },
        { chave: 'saida', rotulo: 'Saída', tipo: 'num', valor: (l) => l.saida, texto: (l) => (l.saida === null ? '' : '-' + num(l.saida)) },
        { chave: 'preco', rotulo: 'Preço unitário', tipo: 'num', valor: (l) => l.preco_unitario, texto: (l) => (l.preco_unitario === null || l.preco_unitario === undefined ? '' : 'R$ ' + Formato.num(l.preco_unitario, 4) + '/' + l.unidade) },
        { chave: 'saldo', rotulo: 'Saldo após', tipo: 'num', valor: (l) => l.saldo, texto: (l) => num(l.saldo) + u }, { chave: 'responsavel', rotulo: 'Responsável', valor: (l) => l.responsavel }, { chave: 'motivo', rotulo: 'Motivo / obs.', valor: (l) => l.motivo }],
      filtros: [{ id: 'tipo', rotulo: 'Tipo', opcoes: unicos((l) => l.tipo), teste: (l, v) => l.tipo === v },
        { id: 'sentido', rotulo: 'Sentido', opcoes: [{ valor: 'entrada', rotulo: 'Só entradas' }, { valor: 'saida', rotulo: 'Só saídas' }], teste: (l, v) => (v === 'entrada' ? l.entrada !== null : l.saida !== null) },
        { id: 'origem', rotulo: 'Origem', opcoes: unicos((l) => l.origem), teste: (l, v) => l.origem === v }] });
    const ent = botao('+ Lançar entrada deste produto'); ent.onclick = () => formLancamento({ tipo: 'Entrada', id_produto: p.id_produto });
    const aj = botao('Ajuste / inventário', 'sec'); aj.onclick = () => formLancamento({ tipo: 'Ajuste positivo', id_produto: p.id_produto });
    const est = botao('Estornar um movimento...', 'sec'); est.onclick = () => movimentosParaEstorno(p);
    const volta = botao('Voltar ao galpão', 'sec'); volta.onclick = () => listaGalpao();
    [ent, aj, est, volta].forEach((b) => alvo.appendChild(b));
  }

  // Escolher o movimento a estornar (o kardex e so leitura)
  function movimentosParaEstorno(p) {
    const alvo = $('telaGalpao'); alvo.innerHTML = '';
    alvo.appendChild(el('h3', 'Estornar movimento de ' + p.nome));
    alvo.appendChild(el('p', 'Escolha o movimento. Movimento de tratamento de semente só se estorna em Galpão > Tratamento de sementes.', 'sub'));
    const volta = botao('Voltar ao extrato', 'sec'); volta.onclick = () => extrato(p); alvo.appendChild(volta);
    const movs = T.mov_estoque.filter((m) => m.id_produto === p.id_produto).sort((a, b) => String(b.data + b.criado_em).localeCompare(String(a.data + a.criado_em)));
    const estornados = new Set(T.mov_estoque.filter((m) => m.id_movimentacao_revertida).map((m) => m.id_movimentacao_revertida));
    alvo.appendChild(el('h3', 'Movimentos (' + movs.length + ')'));
    const lista = el('div'); alvo.appendChild(lista);
    const itens = movs.map((m) => ({ m, estornado: estornados.has(m.id_movimentacao) }));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar movimento por data, tipo, documento...', vazio: 'Nenhum movimento ainda: o saldo é o saldo inicial.', aoEscolher: (it) => formEstorno(p, it.m), ordemInicial: { chave: 'ordem', dir: 1 },
      colunas: [{ chave: 'ordem', rotulo: 'Data', tipo: 'num', nome: true, valor: (it) => movs.indexOf(it.m), texto: (it) => dataBr(it.m.data) }, { chave: 'tipo', rotulo: 'Tipo', valor: (it) => regras.rotuloTipoMov(it.m.tipo) },
        { chave: 'qtd', rotulo: 'Quantidade', tipo: 'num', valor: (it) => it.m.quantidade_assinada, texto: (it) => (it.m.quantidade_assinada > 0 ? '+' : '') + num(it.m.quantidade_assinada) + ' ' + it.m.unidade_base },
        { chave: 'documento', rotulo: 'Documento', valor: (it) => it.m.documento }, { chave: 'responsavel', rotulo: 'Responsável', valor: (it) => it.m.responsavel },
        { chave: 'obs', rotulo: 'Observações', valor: (it) => [it.m.observacoes, it.m.autoriza_negativo === 'Sim' ? 'estoque negativo autorizado: ' + it.m.motivo_autorizacao : null].filter(Boolean).join(' | ') },
        { chave: 'situacao', rotulo: 'Situação', valor: (it) => (it.estornado ? 'ESTORNADO' : it.m.situacao) }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'estornado', rotulo: 'Estornados' }, { valor: 'valido', rotulo: 'Não estornados' }], teste: (it, v) => it.estornado === (v === 'estornado') },
        { id: 'tipo', rotulo: 'Tipo', opcoes: [...new Set(itens.map((it) => regras.rotuloTipoMov(it.m.tipo)))].sort(ordNome).map((t) => ({ valor: t, rotulo: t })), teste: (it, v) => regras.rotuloTipoMov(it.m.tipo) === v }] });
  }

  // Estorno com motivo (movimento inverso; o original fica)
  function formEstorno(p, m) {
    const alvo = $('telaGalpao'); alvo.innerHTML = '';
    const form = el('form', undefined, 'form'); form.noValidate = true;
    form.appendChild(el('h3', 'Estornar movimento de ' + p.nome));
    const desc = dataBr(m.data) + ' · ' + regras.rotuloTipoMov(m.tipo) + ' ' + (m.quantidade_assinada > 0 ? '+' : '') + num(m.quantidade_assinada) + ' ' + m.unidade_base + (m.documento ? ' · ' + m.documento : '');
    form.appendChild(el('p', desc, 'sub'));
    const zona = el('div'), volta = botao('Voltar ao extrato', 'sec');
    volta.onclick = () => extrato(p);
    const pre = regras.conferirEstornoParaTela({ id_movimentacao: m.id_movimentacao, motivo: 'x' }, ler);
    const travado = pre.erros.filter((e) => !/estoque|saldo/i.test(e));
    if (travado.length) { Tela.mensagem(form, 'info', ['Este movimento não pode ser estornado aqui:'].concat(travado)); form.appendChild(volta); alvo.appendChild(form); return; }
    const mot = entrada(''); mot.maxLength = 500; campo(form, 'Motivo do estorno *', mot, 'Ex.: lançado errado, nota cancelada. O movimento original fica; o estorno é um movimento inverso.');
    const neg = caixaNegativo(form);
    const conf = el('button', 'Conferir estorno'); conf.type = 'submit';
    form.appendChild(conf); form.appendChild(volta); form.appendChild(zona); alvo.appendChild(form); mot.focus();
    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return; zona.innerHTML = '';
      const dados = Object.assign({ id_movimentacao: m.id_movimentacao, motivo: mot.value.trim(), data: hoje() }, neg.dados());
      const c = regras.conferirEstornoParaTela(dados, ler); neg.mostrar(c.faltaSaldo.length > 0);
      if (c.erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(c.erros)); return; }
      const txt = ['Estornar: ' + desc, 'Movimento inverso: ' + (-m.quantidade_assinada > 0 ? '+' : '') + num(-m.quantidade_assinada) + ' ' + m.unidade_base, 'Saldo de "' + p.nome + '": ' + num(c.saldoAntes) + ' → ' + num(c.saldoDepois) + ' ' + c.unidade, 'Motivo: ' + dados.motivo]
        .concat(m.tipo === 'Saida por aplicacao' ? ['A execução e a situação da ficha não mudam (só o estoque volta).'] : []);
      ocupado = true; conf.disabled = true; volta.disabled = true;
      if (!await Tela.confirmar(zona, txt, 'Confirmar estorno')) { ocupado = false; conf.disabled = false; volta.disabled = false; return; }
      const feito = await gravarAqui(zona, [{ tipo: 'estornar_movimento', dados }], ['Gravado: estorno do movimento de ' + p.nome + '.', 'Saldo agora: ' + num(c.saldoDepois) + ' ' + c.unidade + '.', 'Fica registrado na auditoria.']);
      if (!feito) { ocupado = false; conf.disabled = false; volta.disabled = false; return; }
      form.querySelectorAll('input,button').forEach((x) => { if (!zona.contains(x)) x.disabled = true; });
      try { await recarregar(); } catch (e) { /* segue */ }
      const v = botao('Voltar ao extrato', 'sec'); v.onclick = () => extrato(T.produtos.find((x) => x.id_produto === p.id_produto) || p); zona.appendChild(v); v.focus();
    };
  }

  // ======================= LANCAR ENTRADA / AJUSTE (t07) =======================
  function formLancamento(ini) {
    const alvo = $('telaGalpao'); alvo.innerHTML = '';
    const form = el('form', undefined, 'form'); form.noValidate = true;
    form.appendChild(el('h3', 'Lançar entrada de insumos no galpão'));
    const c1 = cartao(form, 'i-ficha', 'azul', '1. Documento e origem', 'Nota fiscal ou motivo do ajuste.');
    const tipo = el('select'); [['Entrada', 'Entrada (compra, nota fiscal)'], ['Ajuste positivo', 'Ajuste positivo (sobrou na contagem)'], ['Ajuste negativo', 'Ajuste negativo (faltou na contagem)']].forEach(([v, t]) => tipo.appendChild(new Option(t, v)));
    tipo.value = ini.tipo || 'Entrada'; campo(c1, 'Tipo de movimentação *', tipo);
    const doc = entrada(''); doc.maxLength = 200; doc.placeholder = 'ex.: NF 8945'; campo(c1, 'Documento (nota fiscal)', doc);
    const data = entrada(hoje(), 'date'); campo(c1, 'Data do recebimento *', data);
    const resp = entrada(ultimoResp); resp.maxLength = 200; campo(c1, 'Responsável *', resp);
    const mot = entrada(''); mot.maxLength = 500; const wMot = campo(c1, 'Motivo do ajuste *', mot, 'Obrigatório no ajuste (ex.: contagem do galpão em ' + dataBr(hoje()) + ').');
    const c2 = cartao(form, 'i-caixa', 'verde', '2. Produto recebido', 'A quantidade é convertida para a unidade do produto (ex.: 2 gl 20 L = 40 L).');
    const sp = el('select'); sp.appendChild(new Option('escolha o produto...', ''));
    regras.produtosParaEscolha(T.produtos).forEach((p) => sp.appendChild(new Option(p.nome + ' (' + p.unidade_base + ')', p.id_produto)));
    sp.value = ini.id_produto || ''; campo(c2, 'Produto *', sp);
    const qtd = entrada('', 'text', true); campo(c2, 'Quantidade recebida *', qtd);
    const un = el('select'); const wUn = campo(c2, 'Unidade *', un);
    const conv = wUn.appendChild(el('small', ''));
    const neg = caixaNegativo(c2);
    const zona = el('div'), conf = el('button', 'Conferir lançamento'), canc = botao('Cancelar', 'sec'); conf.type = 'submit';
    form.appendChild(conf); form.appendChild(canc); form.appendChild(zona); alvo.appendChild(form);
    canc.onclick = () => { const p = T.produtos.find((x) => x.id_produto === ini.id_produto); if (p) extrato(p); else listaGalpao(); };
    const produto = () => T.produtos.find((x) => x.id_produto === sp.value);
    const dadosAgora = () => {
      const q = Tela.lerNumero(qtd.value.trim());
      return Object.assign({ id_produto: sp.value || null, quantidade: Number.isNaN(q) ? null : q, unidade: un.value, tipo: tipo.value, data: data.value, responsavel: resp.value.trim(), documento: doc.value.trim() || null, motivo: mot.value.trim() || null }, neg.dados());
    };
    const mostrarConv = () => {
      const p = produto(); conv.textContent = '';
      if (!p) return;
      const q = Tela.lerNumero(qtd.value.trim()); if (Number.isNaN(q) || un.value === p.unidade_base) return;
      const c = regras.conferirLancamentoParaTela(Object.assign(dadosAgora(), { tipo: 'Entrada', motivo: 'x', responsavel: 'x' }), ler);
      conv.textContent = c.base ? '= ' + num(c.base) + ' ' + c.unidade : '';
    };
    sp.onchange = () => { un.innerHTML = ''; const p = produto(); if (p) unidadesDo(p).forEach((u) => un.appendChild(new Option(u, u))); if (p) un.value = p.unidade_base; mostrarConv(); };
    tipo.onchange = () => { wMot.hidden = tipo.value === 'Entrada'; };
    qtd.oninput = mostrarConv; un.onchange = mostrarConv;
    sp.onchange(); tipo.onchange();
    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return; zona.innerHTML = '';
      const dados = dadosAgora(), erros = [];
      if (!dados.id_produto) erros.push('Escolha o produto.');
      if (dados.quantidade === null) erros.push('Digite a quantidade (só o número, ex.: 2 ou 12,5).');
      if (dados.tipo === 'Entrada') delete dados.motivo;
      let c = null;
      if (!erros.length) { c = regras.conferirLancamentoParaTela(dados, ler); erros.push(...c.erros); neg.mostrar(c.faltaSaldo.length > 0); }
      if (erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(erros)); return; }
      const p = produto(), sinal = dados.tipo === 'Ajuste negativo' ? '-' : '+';
      const txt = [dados.tipo + ' de "' + p.nome + '": ' + sinal + num(c.base) + ' ' + c.unidade + (c.informado ? ' (digitado ' + c.informado + ')' : ''), 'Data ' + dataBr(dados.data) + ' · responsável ' + dados.responsavel + (dados.documento ? ' · ' + dados.documento : ''),
        'Saldo: ' + num(c.saldoAntes) + ' → ' + num(c.saldoDepois) + ' ' + c.unidade].concat(dados.motivo ? ['Motivo: ' + dados.motivo] : [])
        .concat(c.faltaSaldo.length ? ['ATENÇÃO: o estoque fica negativo. Motivo: ' + dados.motivo_autorizacao] : []);
      ocupado = true; conf.disabled = true; canc.disabled = true;
      if (!await Tela.confirmar(zona, txt, 'Confirmar lançamento')) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      ultimoResp = dados.responsavel;
      const feito = await gravarAqui(zona, [{ tipo: 'registrar_entrada_estoque', dados }], ['Gravado: ' + dados.tipo.toLowerCase() + ' de ' + num(c.base) + ' ' + c.unidade + ' em ' + p.nome + '.', 'Saldo agora: ' + num(c.saldoDepois) + ' ' + c.unidade + '.', 'Fica registrado na auditoria.']);
      if (!feito) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      form.querySelectorAll('input,select,button').forEach((x) => { if (!zona.contains(x)) x.disabled = true; });
      conf.hidden = true; canc.hidden = true;
      try { await recarregar(); } catch (e) { /* segue */ }
      const outra = botao('Lançar outro produto'); outra.onclick = () => formLancamento({ tipo: dados.tipo });
      const v = botao('Voltar ao galpão', 'sec'); v.onclick = () => listaGalpao();
      zona.appendChild(outra); zona.appendChild(v); outra.focus();
    };
  }

  // Abre o extrato de um produto lendo tudo de novo (usado pelo detalhe da nota, tela_notas.js)
  function abrirExtrato(idProduto) { const a = $('telaGalpao'); if (a) return abrir(a, () => { const p = T.produtos.find((x) => x.id_produto === idProduto); if (p) extrato(p); else listaGalpao(); }); }

  // Pecas comuns usadas tambem pela tela de tratamento de semente (tela_tratamento.js)
  raiz.TelaEstoque = { carregar() { carregarAplicar(); carregarGalpao(); }, carregarAplicar, carregarGalpao, abrirExtrato,
    apoio: { gravarAqui, campo, entrada, cartao, caixaNegativo, botao, num, dataBr, hoje, lerTudo } };
})(window);
