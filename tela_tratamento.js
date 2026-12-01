// Tela da Fase C3 (L3b, 0.0.20, D-077): tratamento de semente on farm, no grupo Galpao.
// Padrao tela.js: lista -> formulario -> "Confira antes de gravar" -> mensagem final.
// Comandos de regras.js: registrar_tratamento (base -, componentes -, tratada +, tudo ou nada) e estornar_tratamento (inverte tudo, 1 vez, com motivo).
// A receita vem de Cadastros > Sementes (aceitar tratamento On farm). Estoque negativo so com motivo (D-055). Nomes na tela, nunca IDs (D-060).
(function (raiz) {
  'use strict';
  const Tela = raiz.Tela;
  const $ = (id) => document.getElementById(id);
  const el = (tag, txt, cls) => Tela.el(tag, txt, cls);
  const TABELAS = ['produtos', 'sementes', 'tratamento_itens', 'tratamentos', 'mov_estoque', 'medidas'];
  let regras = null, T = {}, ultimoResp = '';
  const A = () => raiz.TelaEstoque.apoio;
  const ler = (tabela, onde) => (T[tabela] || []).filter((r) => Object.keys(onde || {}).every((k) => r[k] === onde[k]));
  const nomeProd = (id) => { const p = T.produtos.find((x) => x.id_produto === id); return p ? p.nome : '?'; };

  async function recarregar() { regras = regras || await import('./regras.js'); for (const t of TABELAS) T[t] = await A().lerTudo(t); }
  async function carregar() {
    const alvo = $('telaTratamento'); if (!alvo || !raiz.appFazenda || !raiz.TelaEstoque) return;
    alvo.innerHTML = '';
    try { await recarregar(); } catch (e) {
      const sem = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      alvo.appendChild(el('p', sem ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler os dados: ' + Tela.erroSimples(e), 'sub')); return;
    }
    lista();
  }
  // sementes tratadas on farm (com receita) que podem receber tratamento novo
  const tratadas = () => regras.produtosParaEscolha(T.produtos, 'Semente').filter((p) => { const s = T.sementes.find((x) => x.id_produto === p.id_produto); return s && s.origem_tratamento === 'On farm' && s.id_semente_base; });
  const saldo = (id) => regras.calcularSaldos(T.produtos, T.mov_estoque).get(id);

  function lista() {
    const { botao, num, dataBr } = A();
    const alvo = $('telaTratamento'); alvo.innerHTML = '';
    const novo = botao('+ Registrar tratamento'); novo.onclick = () => formTratar(); alvo.appendChild(novo);
    if (!tratadas().length) Tela.mensagem(alvo, 'info', ['Nenhuma semente tratada on farm cadastrada.', 'Cadastre em Cadastros > Sementes: escolha a semente base e aceite o tratamento "On farm" com a receita.']);
    alvo.appendChild(el('h3', 'Tratamentos registrados'));
    const zona = el('div'); alvo.appendChild(zona);
    const itens = T.tratamentos.slice().sort((a, b) => String(b.data + b.criado_em).localeCompare(String(a.data + a.criado_em))).map((t, i) => ({ t, ordem: i, tratada: nomeProd(t.id_semente_tratada), base: nomeProd(t.id_semente_base) }));
    Tela.tabela({ alvo: zona, itens, rotuloBusca: 'Buscar tratamento por data, semente...', vazio: 'Nenhum tratamento registrado ainda.', aoEscolher: (it) => detalhe(it.t), ordemInicial: { chave: 'ordem', dir: 1 },
      colunas: [{ chave: 'ordem', rotulo: 'Data', tipo: 'num', nome: true, valor: (it) => it.ordem, texto: (it) => dataBr(it.t.data) }, { chave: 'tratada', rotulo: 'Semente tratada', valor: (it) => it.tratada },
        { chave: 'base', rotulo: 'Semente base', valor: (it) => it.base }, { chave: 'qtd', rotulo: 'Quantidade', tipo: 'num', valor: (it) => it.t.quantidade, texto: (it) => num(it.t.quantidade) + ' ' + it.t.unidade },
        { chave: 'responsavel', rotulo: 'Responsável', valor: (it) => it.t.responsavel }, { chave: 'situacao', rotulo: 'Situação', valor: (it) => (it.t.situacao === 'Estornado' ? 'ESTORNADO' : it.t.situacao) },
        { chave: 'estorno', rotulo: 'Motivo do estorno', valor: (it) => it.t.motivo_estorno }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'Estornado', rotulo: 'Estornado' }, { valor: 'normal', rotulo: 'Não estornado' }], teste: (it, v) => (it.t.situacao === 'Estornado') === (v === 'Estornado') },
        { id: 'semente', rotulo: 'Semente tratada', opcoes: [...new Set(itens.map((it) => it.tratada))].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR')).map((n) => ({ valor: n, rotulo: n })), teste: (it, v) => it.tratada === v }] });
  }

  function formTratar() {
    const { campo, entrada, cartao, caixaNegativo, botao, num, dataBr, hoje, gravarAqui } = A();
    const alvo = $('telaTratamento'); alvo.innerHTML = '';
    const form = el('form', undefined, 'form'); form.noValidate = true;
    form.appendChild(el('h3', 'Registrar tratamento de semente on farm'));
    const c1 = cartao(form, 'i-semente', 'verde', '1. Semente e quantidade', 'A semente base e os produtos da receita saem do estoque; a semente tratada entra. Tudo ou nada.');
    const sp = el('select'); sp.appendChild(new Option('escolha a semente tratada...', ''));
    tratadas().forEach((p) => sp.appendChild(new Option(p.nome + ' (' + p.unidade_base + ')', p.id_produto)));
    campo(c1, 'Semente tratada *', sp);
    const rec = el('div', undefined, 'sub'); c1.appendChild(rec);
    const qtd = entrada('', 'text', true); campo(c1, 'Quantidade de semente a tratar *', qtd);
    const un = el('select'); campo(c1, 'Unidade *', un);
    const c2 = cartao(form, 'i-usuario', 'azul', '2. Quando e quem', '');
    const data = entrada(hoje(), 'date'); campo(c2, 'Data do tratamento *', data);
    const resp = entrada(ultimoResp); resp.maxLength = 200; campo(c2, 'Responsável *', resp);
    const obs = entrada(''); obs.maxLength = 500; campo(c2, 'Observações', obs);
    const neg = caixaNegativo(c2);
    const zona = el('div'), conf = el('button', 'Conferir tratamento'), canc = botao('Cancelar', 'sec'); conf.type = 'submit';
    form.appendChild(conf); form.appendChild(canc); form.appendChild(zona); alvo.appendChild(form);
    canc.onclick = () => lista();
    sp.onchange = () => {
      un.innerHTML = ''; rec.textContent = '';
      const p = T.produtos.find((x) => x.id_produto === sp.value); if (!p) return;
      const s = T.sementes.find((x) => x.id_produto === p.id_produto), base = T.produtos.find((x) => x.id_produto === s.id_semente_base);
      const gs = regras.medidasParaEscolha(T.medidas, 'Quantidade').filter((m) => ['Massa', 'Sementes'].includes(m.grandeza)).map((m) => m.sigla);
      (gs.includes(p.unidade_base) ? gs : [p.unidade_base].concat(gs)).forEach((u) => un.appendChild(new Option(u, u))); un.value = p.unidade_base;
      const r = ler('tratamento_itens', { id_semente: p.id_produto }).sort((a, b) => a.ordem - b.ordem);
      rec.textContent = 'Semente base: ' + (base ? base.nome + ' (saldo ' + num(saldo(base.id_produto)) + ' ' + base.unidade_base + ')' : '?') + '. Receita: '
        + (r.length ? r.map((i) => nomeProd(i.id_componente) + ' ' + num(i.dose) + ' ' + i.unidade_dose).join('; ') : 'sem receita (cadastre em Sementes)') + '.';
    };
    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return; zona.innerHTML = '';
      const q = Tela.lerNumero(qtd.value.trim()), erros = [];
      if (!sp.value) erros.push('Escolha a semente tratada.');
      if (Number.isNaN(q)) erros.push('Digite a quantidade (só o número, ex.: 1000 ou 12,5).');
      const dados = Object.assign({ id_semente_tratada: sp.value || null, quantidade: Number.isNaN(q) ? null : q, unidade: un.value, data: data.value, responsavel: resp.value.trim(), observacoes: obs.value.trim() || null }, neg.dados());
      let c = null;
      if (!erros.length) { c = regras.conferirTratamentoParaTela(dados, ler); erros.push(...c.erros); neg.mostrar(c.faltaSaldo.length > 0); }
      if (erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(erros)); return; }
      const txt = ['Tratamento em ' + dataBr(dados.data) + ' por ' + dados.responsavel + (c.informado ? ' (digitado ' + c.informado + ')' : '')]
        .concat(c.linhas.map((l) => (l.sinal > 0 ? 'Entra ' : 'Sai ') + l.nome + ' (' + l.papel + '): ' + (l.sinal > 0 ? '+' : '-') + num(l.q) + ' ' + l.unidade))
        .concat(c.faltaSaldo.map((f) => 'ATENÇÃO: o estoque de "' + f.nome + '" fica negativo (' + num(f.saldo - f.baixa) + ' ' + f.unidade + '). Motivo: ' + dados.motivo_autorizacao))
        .concat(['Para desfazer depois, só por "Estornar tratamento" (com motivo).']);
      ocupado = true; conf.disabled = true; canc.disabled = true;
      if (!await Tela.confirmar(zona, txt, 'Confirmar tratamento')) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      ultimoResp = dados.responsavel;
      const feito = await gravarAqui(zona, [{ tipo: 'registrar_tratamento', dados }], ['Gravado: tratamento de ' + nomeProd(dados.id_semente_tratada) + '.', c.linhas.map((l) => l.nome + ' ' + (l.sinal > 0 ? '+' : '-') + num(l.q) + ' ' + l.unidade).join('; '), 'Fica registrado na auditoria.']);
      if (!feito) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      form.querySelectorAll('input,select,button').forEach((x) => { if (!zona.contains(x)) x.disabled = true; });
      conf.hidden = true; canc.hidden = true;
      try { await recarregar(); } catch (e) { /* segue */ }
      const v = botao('Voltar aos tratamentos', 'sec'); v.onclick = () => lista(); zona.appendChild(v); v.focus();
    };
  }

  // Detalhe do tratamento + "Estornar tratamento" (inverte todos os movimentos, 1 vez, com motivo)
  function detalhe(t) {
    const { campo, entrada, caixaNegativo, botao, num, dataBr, hoje, gravarAqui } = A();
    const alvo = $('telaTratamento'); alvo.innerHTML = '';
    alvo.appendChild(el('h3', 'Tratamento de ' + dataBr(t.data) + ' — ' + nomeProd(t.id_semente_tratada)));
    const movs = T.mov_estoque.filter((m) => m.id_tratamento === t.id_tratamento);
    const ul = el('ul');
    movs.forEach((m) => ul.appendChild(el('li', regras.rotuloTipoMov(m.tipo) + ': ' + m.produto_nome + ' ' + (m.quantidade_assinada > 0 ? '+' : '') + num(m.quantidade_assinada) + ' ' + m.unidade_base)));
    alvo.appendChild(ul);
    alvo.appendChild(el('p', 'Responsável ' + t.responsavel + ' · situação ' + t.situacao + (t.motivo_estorno ? ' · motivo do estorno: ' + t.motivo_estorno : ''), 'sub'));
    const volta = botao('Voltar aos tratamentos', 'sec'); volta.onclick = () => lista();
    if (t.situacao !== 'Confirmado') { alvo.appendChild(volta); return; }
    const form = el('form', undefined, 'form'); form.noValidate = true;
    form.appendChild(el('h3', 'Estornar tratamento'));
    const mot = entrada(''); mot.maxLength = 500; campo(form, 'Motivo do estorno *', mot, 'Cria um movimento inverso para cada produto do tratamento. Nada é apagado. Só uma vez.');
    const dataE = entrada(hoje(), 'date'); campo(form, 'Data do estorno *', dataE);
    const respE = entrada(ultimoResp); respE.maxLength = 200; campo(form, 'Responsável *', respE);
    const neg = caixaNegativo(form);
    const zona = el('div'), conf = el('button', 'Conferir estorno'); conf.type = 'submit';
    form.appendChild(conf); form.appendChild(volta); form.appendChild(zona); alvo.appendChild(form);
    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return; zona.innerHTML = '';
      const dados = Object.assign({ id_tratamento: t.id_tratamento, motivo: mot.value.trim(), data: dataE.value, responsavel: respE.value.trim() }, neg.dados());
      const c = regras.conferirEstornoTratamentoParaTela(dados, ler); neg.mostrar(c.faltaSaldo.length > 0);
      if (!dados.data) c.erros.push('Informe a data do estorno.');
      if (!dados.responsavel) c.erros.push('Informe o responsável pelo estorno.');
      if (c.erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(c.erros)); return; }
      const txt = ['Estornar o tratamento de ' + dataBr(t.data) + ' em ' + dataBr(dados.data) + ', por ' + dados.responsavel + ':'].concat(c.linhas.map((l) => l.nome + ' ' + (l.inv > 0 ? '+' : '') + num(l.inv) + ' ' + l.unidade), ['Motivo: ' + dados.motivo])
        .concat(c.faltaSaldo.map((f) => 'ATENÇÃO: o estoque de "' + f.nome + '" fica negativo. Motivo: ' + dados.motivo_autorizacao));
      ocupado = true; conf.disabled = true; volta.disabled = true;
      if (!await Tela.confirmar(zona, txt, 'Confirmar estorno do tratamento')) { ocupado = false; conf.disabled = false; volta.disabled = false; return; }
      ultimoResp = dados.responsavel;
      const feito = await gravarAqui(zona, [{ tipo: 'estornar_tratamento', dados }], ['Gravado: tratamento estornado.', 'Os saldos voltaram. Fica registrado na auditoria.']);
      if (!feito) { ocupado = false; conf.disabled = false; volta.disabled = false; return; }
      form.querySelectorAll('input,button').forEach((x) => { if (!zona.contains(x)) x.disabled = true; });
      try { await recarregar(); } catch (e) { /* segue */ }
      const v = botao('Voltar aos tratamentos', 'sec'); v.onclick = () => lista(); zona.appendChild(v); v.focus();
    };
  }

  raiz.TelaTratamento = { carregar };
})(window);
