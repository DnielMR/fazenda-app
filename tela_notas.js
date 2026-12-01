// Entrada por nota fiscal (NF-e) no Galpao (lote N2, 0.0.27, D-083/D-086) + documento da fazenda em Configuracoes.
// Fluxo: escolher o .xml no aparelho (nada sai daqui) -> nfe.js le e confere (erro bloqueia, aviso so avisa) -> tabela dos itens
// (Tela.tabela; clicar no item abre a escolha: este produto / outro / cadastrar novo / ignorar, e a conversao de unidade)
// -> "Confira antes de gravar" -> comando lancar_nota (tudo ou nada). Notas lancadas: lista com filtros, detalhe e estorno da nota inteira.
// Nomes na tela, nunca IDs (D-060). Padrao de gravacao igual ao tela_estoque.js (gravarAqui).
(function (raiz) {
  'use strict';
  const Tela = raiz.Tela;
  const $ = (id) => document.getElementById(id);
  const el = (tag, txt, cls) => Tela.el(tag, txt, cls);
  const ap = () => raiz.TelaEstoque.apoio;
  const num = (n) => Formato.num(n);
  const brl = (n) => { if (n === null || n === undefined || n === '' || !isFinite(Number(n))) return ''; const t = Formato.num(Number(n), 4).split(','), d = t[1] || ''; return 'R$ ' + t[0] + ',' + (d.length < 2 ? (d + '00').slice(0, 2) : d); };
  const dataBr = (t) => { const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
  const ordNome = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  const docFmt = (d) => { const x = String(d || '').replace(/\D/g, ''); return x.length === 14 ? x.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : x.length === 11 ? x.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : x; };
  const TABELAS = ['produtos', 'medidas', 'mov_estoque', 'notas_entrada', 'produto_codigos', 'configuracoes'];
  let regras = null, T = {}, ultimoResp = '';

  async function recarregar() { regras = regras || await import('./regras.js'); for (const t of TABELAS) T[t] = await ap().lerTudo(t); }
  const ler = (tabela, onde) => (T[tabela] || []).filter((r) => Object.keys(onde || {}).every((k) => r[k] === onde[k]));
  const galpao = () => $('telaGalpao');
  async function abrir(fn) {
    const alvo = galpao(); alvo.innerHTML = '';
    try { await recarregar(); } catch (e) { alvo.appendChild(el('p', 'Não consegui ler os dados: ' + Tela.erroSimples(e), 'sub')); return; }
    fn();
  }
  const voltarGalpao = () => raiz.TelaEstoque.carregarGalpao();

  // ======================= 1. Escolher e conferir o XML =======================
  function entradaPorNota() { return abrir(escolherArquivo); }
  function escolherArquivo() {
    const alvo = galpao(); alvo.innerHTML = '';
    alvo.appendChild(el('h3', 'Entrada por nota fiscal (XML)'));
    alvo.appendChild(el('p', 'Escolha o arquivo .xml da nota (o fornecedor manda por e-mail ou WhatsApp). O arquivo é lido só neste aparelho: nada é enviado para fora.', 'sub'));
    if (!regras.documentoFazenda(ler)) Tela.mensagem(alvo, 'info', ['Dica: grave o documento (CPF ou CNPJ) da fazenda em Configurações > Dados da fazenda.', 'Assim o app confere se a nota é mesmo para a fazenda.']);
    const arq = el('input'); arq.type = 'file'; arq.accept = '.xml,text/xml,application/xml'; arq.hidden = true;
    const b = ap().botao('Escolher arquivo XML da nota'), volta = ap().botao('Voltar ao galpão', 'sec');
    const zona = el('div');
    b.onclick = () => arq.click(); volta.onclick = voltarGalpao;
    arq.onchange = async () => {
      zona.innerHTML = '';
      const f = arq.files && arq.files[0]; if (!f) return;
      let texto;
      try { texto = await f.text(); } catch (e) { Tela.mensagem(zona, 'erro', 'Não consegui ler o arquivo: ' + Tela.erroSimples(e)); return; }
      const r = raiz.NFe.lerNFe(texto);
      if (!r.ok) { Tela.mensagem(zona, 'erro', ['Esta nota não pode entrar:', r.erro]); arq.value = ''; return; }
      conferirNota(r, f.name);
    };
    [b, volta, arq, zona].forEach((x) => alvo.appendChild(x));
  }

  function cabecalhoNota(pai, c) {
    const fx = el('div', undefined, 'faixa');
    fx.appendChild(el('b', 'NF ' + c.numero + ' série ' + c.serie + ' · emitida em ' + dataBr(c.dataEmissao)));
    fx.appendChild(el('div', 'Fornecedor: ' + (c.emitente.nome || '') + ' (' + docFmt(c.emitente.doc) + ')'));
    fx.appendChild(el('div', 'Destinatário: ' + (c.destinatario.nome || '') + ' (' + (docFmt(c.destinatario.doc) || 'sem documento') + ')'));
    fx.appendChild(el('div', 'Total da nota: ' + brl(c.totais && c.totais.vNF) + (c.totais && c.totais.vFrete ? ' (frete ' + brl(c.totais.vFrete) + ', não rateado)' : '')));
    fx.appendChild(el('small', 'Chave: ' + c.chave));
    pai.appendChild(fx);
  }
  function mostrarConferencias(pai, conf) {
    const erros = conf.filter((x) => !x.ok && x.nivel === 'erro'), avisos = conf.filter((x) => !x.ok && x.nivel !== 'erro'), oks = conf.filter((x) => x.ok);
    if (erros.length) Tela.mensagem(pai, 'erro', ['A nota não pode entrar (' + erros.length + ' problema' + (erros.length > 1 ? 's' : '') + '):'].concat(erros.map((x) => x.mensagem)));
    if (avisos.length) { const m = Tela.mensagem(pai, 'info', ['Avisos (não impedem o lançamento):'].concat(avisos.map((x) => x.mensagem))); m.classList.add('aviso'); }
    if (oks.length) { const d = el('details', undefined, 'avancado'); d.appendChild(el('summary', 'Conferências que passaram (' + oks.length + ')')); const ul = el('ul'); oks.forEach((x) => ul.appendChild(el('li', '✓ ' + x.mensagem, 'ok'))); d.appendChild(ul); pai.appendChild(d); }
    return erros.length === 0;
  }

  // ======================= 2. Itens: casar com produto, converter, ignorar =======================
  function conferirNota(r, nomeArquivo) {
    const alvo = galpao(); alvo.innerHTML = '';
    const c = r.cabecalho, emit = String(c.emitente.doc || '').replace(/\D/g, '');
    alvo.appendChild(el('h3', 'Entrada por nota fiscal: ' + (nomeArquivo || 'arquivo XML')));
    cabecalhoNota(alvo, c);
    const conf = raiz.NFe.validarNFe(r, { docFazenda: regras.documentoFazenda(ler), chavesLancadas: T.notas_entrada.map((n) => n.chave) });
    const podeLancar = mostrarConferencias(alvo, conf);
    const outro = ap().botao('Escolher outro arquivo', 'sec'); outro.onclick = () => escolherArquivo();
    if (!podeLancar) { const v = ap().botao('Voltar ao galpão', 'sec'); v.onclick = voltarGalpao; alvo.appendChild(outro); alvo.appendChild(v); return; }

    const ativos = regras.produtosParaEscolha(T.produtos);
    const codigos = T.produto_codigos.map((x) => ({ emitente_doc: x.emitente_doc, cProd: x.codigo_fornecedor, id_produto: x.id_produto, fator: x.fator_para_base, unidade: x.unidade_nota }));
    const siglaBase = (u) => { const m = regras.acharMedida(T.medidas, u); return m && m.tipo === 'Quantidade' ? m.sigla : ''; };
    // estado de cada item
    const estado = r.itens.map((it) => {
      const s = raiz.NFe.sugerirProduto(it, ativos, codigos, emit);
      const conv = raiz.NFe.unidadeDaNota(it.uCom, it.xProd, { medidas: T.medidas });
      const visto = s.origem === 'codigo' ? codigos.find((x) => x.emitente_doc === emit && String(x.cProd) === String(it.cProd)) : null;
      const e = { it, sug: s, conv, acao: null, id_produto: null, novo: { nome: it.xProd, unidade_base: conv.reconhecida ? siglaBase(conv.unidadeBase) : '' }, fator: null, fatorDigitado: false };
      if (s.origem === 'codigo' || s.origem === 'gtin') { e.acao = 'produto'; e.id_produto = s.id_produto; }
      else if (s.origem === 'novo') e.acao = 'novo';
      // nome parecido: so sugestao (o usuario escolhe)
      if (visto && visto.fator > 0 && String(visto.unidade || '') === String(it.uCom || '')) { e.fator = visto.fator; e.fatorDigitado = true; }
      return e;
    });
    const produtoDe = (e) => (e.acao === 'produto' ? T.produtos.find((p) => p.id_produto === e.id_produto) : e.acao === 'novo' ? { nome: e.novo.nome, unidade_base: siglaBase(e.novo.unidade_base) || e.novo.unidade_base } : null);
    const fatorDe = (e) => { if (e.fatorDigitado) return e.fator; const p = produtoDe(e); return p ? regras.fatorParaProduto(e.conv, p.unidade_base, T.medidas) : null; };
    const situacao = (e) => (e.acao === 'ignorar' ? 'Ignorado' : !e.acao ? 'Escolher produto' : !produtoDe(e) ? 'Escolher produto' : !(fatorDe(e) > 0) ? 'Informar conversão' : e.acao === 'novo' ? 'Produto novo' : 'Pronto');

    const corpo = el('div'); alvo.appendChild(corpo);
    function desenhar() {
      corpo.innerHTML = '';
      const c1 = ap().cartao(corpo, 'i-ficha', 'azul', '1. Recebimento', 'Quando a mercadoria chegou e quem recebeu.');
      const data = ap().entrada(ap().hoje(), 'date'); ap().campo(c1, 'Data do recebimento *', data);
      const resp = ap().entrada(ultimoResp); resp.maxLength = 200; ap().campo(c1, 'Responsável *', resp);
      if (desenhar.data) data.value = desenhar.data; if (desenhar.resp !== undefined) resp.value = desenhar.resp;
      data.onchange = () => { desenhar.data = data.value; }; resp.oninput = () => { desenhar.resp = resp.value; };
      const c2 = ap().cartao(corpo, 'i-caixa', 'verde', '2. Itens da nota', 'Clique no item para escolher o produto, cadastrar um novo, ignorar (frete, sacaria) ou acertar a conversão.');
      const lista = el('div'); c2.appendChild(lista);
      const linhas = estado.map((e, i) => ({ e, i }));
      Tela.tabela({ alvo: lista, itens: linhas, rotuloBusca: 'Buscar item...', aoEscolher: (l) => editarItem(l.e), ordemInicial: { chave: 'n', dir: 1 },
        colunas: [{ chave: 'n', rotulo: 'Item', tipo: 'num', valor: (l) => l.e.it.nItem || l.i + 1 }, { chave: 'desc', rotulo: 'Na nota', nome: true, valor: (l) => l.e.it.xProd + (l.e.it.cProd ? ' (cód. ' + l.e.it.cProd + ')' : '') },
          { chave: 'qtd', rotulo: 'Qtd. na nota', valor: (l) => num(l.e.it.qCom) + ' ' + l.e.it.uCom },
          { chave: 'prod', rotulo: 'Produto do app', valor: (l) => { const p = produtoDe(l.e); return l.e.acao === 'ignorar' ? '(ignorado)' : p ? p.nome + (l.e.acao === 'novo' ? ' (novo)' : '') : (l.e.sug.origem === 'nome' ? 'sugestão: ' + (T.produtos.find((x) => x.id_produto === l.e.sug.id_produto) || {}).nome : ''); } },
          { chave: 'conv', rotulo: 'Na unidade do app', valor: (l) => { const p = produtoDe(l.e), f = fatorDe(l.e); return l.e.acao === 'ignorar' || !p || !(f > 0) ? '' : regras.textoConversao(l.e.it.qCom, l.e.it.uCom || 'un', f, p.unidade_base); } },
          { chave: 'preco', rotulo: 'Preço unitário', tipo: 'num', valor: (l) => { const p = produtoDe(l.e), f = fatorDe(l.e); return l.e.acao === 'ignorar' || !p || !(f > 0) ? null : l.e.it.vUnCom / f; }, texto: (l) => { const p = produtoDe(l.e), f = fatorDe(l.e); return l.e.acao === 'ignorar' || !p || !(f > 0) ? '' : brl(Math.round(l.e.it.vUnCom / f * 1e4) / 1e4) + '/' + p.unidade_base; } },
          { chave: 'valor', rotulo: 'Valor do item', tipo: 'num', valor: (l) => l.e.it.vProd, texto: (l) => brl(l.e.it.vProd) },
          { chave: 'sit', rotulo: 'Situação', valor: (l) => situacao(l.e) }],
        filtros: [{ id: 'sit', rotulo: 'Situação', opcoes: ['Pronto', 'Produto novo', 'Escolher produto', 'Informar conversão', 'Ignorado'].map((v) => ({ valor: v, rotulo: v })), teste: (l, v) => situacao(l.e) === v }] });
      const lanc = estado.filter((e) => e.acao && e.acao !== 'ignorar'), ign = estado.filter((e) => e.acao === 'ignorar');
      const soma = (xs) => Math.round(xs.reduce((t, e) => t + (e.it.vProd || 0), 0) * 100) / 100;
      c2.appendChild(el('p', 'Itens a lançar: ' + lanc.length + ' (' + brl(soma(lanc)) + ') · ignorados: ' + ign.length + ' (' + brl(soma(ign)) + ') · total da nota: ' + brl(c.totais && c.totais.vNF), 'sub'));
      const zona = el('div'), conf2 = ap().botao('Conferir e lançar'), canc = ap().botao('Cancelar', 'sec');
      canc.onclick = voltarGalpao;
      [conf2, canc, outro, zona].forEach((x) => corpo.appendChild(x));
      let ocupado = false;
      conf2.onclick = async () => {
        if (ocupado) return; zona.innerHTML = '';
        const pend = estado.filter((e) => situacao(e) === 'Escolher produto' || situacao(e) === 'Informar conversão');
        if (pend.length) { Tela.mensagem(zona, 'erro', ['Falta decidir ' + pend.length + ' item(ns):'].concat(pend.map((e) => 'Item ' + e.it.nItem + ' (' + e.it.xProd + '): ' + situacao(e).toLowerCase() + '. Clique nele na tabela.'))); return; }
        const dados = { nota: regras.notaParaComando(c), data: data.value, responsavel: resp.value.trim(),
          itens: estado.map((e) => regras.itemParaComando(e.it, e.acao === 'ignorar' ? { acao: 'ignorar' } : e.acao === 'novo' ? { acao: 'novo', novo: { nome: e.novo.nome.trim(), unidade_base: e.novo.unidade_base }, fator: fatorDe(e) } : { acao: 'produto', id_produto: e.id_produto, fator: fatorDe(e) })) };
        const k = regras.conferirNotaParaTela(dados, ler);
        if (k.erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(k.erros)); return; }
        const dif = Math.round((k.valorNota - k.somaLancados - k.somaIgnorados) * 100) / 100;
        const txt = ['NF ' + c.numero + '/' + c.serie + ' de ' + (c.emitente.nome || docFmt(c.emitente.doc)) + ' · recebida em ' + dataBr(dados.data) + ' por ' + dados.responsavel]
          .concat(k.lancados.map((l) => (l.novo ? 'NOVO PRODUTO ' : '') + l.produto.nome + ': +' + num(l.quantidade) + ' ' + l.produto.unidade_base + ' (' + l.conversao + ') a ' + brl(Math.round(l.preco * 1e4) / 1e4) + '/' + l.produto.unidade_base + ' = ' + brl(l.valor)))
          .concat(k.ignorados.map((it) => 'Ignorado: ' + it.xProd + ' (' + brl(it.vProd) + ')'))
          .concat(['Total dos itens lançados ' + brl(k.somaLancados) + ' + ignorados ' + brl(k.somaIgnorados) + ' × total da nota ' + brl(k.valorNota) + (Math.abs(dif) >= 0.01 ? ' (diferença ' + brl(dif) + ': frete, impostos ou descontos, não rateados)' : '')])
          .concat(conf.filter((x) => !x.ok && x.nivel !== 'erro' && !x.fixo).map((x) => 'Aviso: ' + x.mensagem))
          .concat(['Cada item vira uma entrada no estoque agora. Para desfazer depois: estornar a nota inteira, com motivo.']);
        ocupado = true; conf2.disabled = true; canc.disabled = true;
        if (!await Tela.confirmar(zona, txt, 'Confirmar e lançar a nota')) { ocupado = false; conf2.disabled = false; canc.disabled = false; return; }
        ultimoResp = dados.responsavel;
        const feito = await ap().gravarAqui(zona, [{ tipo: 'lancar_nota', dados }], ['Gravado: NF ' + c.numero + '/' + c.serie + ' com ' + k.lancados.length + ' item(ns) no estoque.', k.lancados.map((l) => l.produto.nome + ' +' + num(l.quantidade) + ' ' + l.produto.unidade_base).join('; '), 'Fica registrado na auditoria.']);
        if (!feito) { ocupado = false; conf2.disabled = false; canc.disabled = false; return; }
        corpo.querySelectorAll('input,select,button').forEach((x) => { if (!zona.contains(x)) x.disabled = true; });
        conf2.hidden = true; canc.hidden = true; outro.hidden = true;
        try { await recarregar(); } catch (e) { /* segue */ }
        const vn = ap().botao('Ver notas lançadas'); vn.onclick = () => listaNotas();
        const v = ap().botao('Voltar ao galpão', 'sec'); v.onclick = voltarGalpao;
        zona.appendChild(vn); zona.appendChild(v); vn.focus();
      };
    }
    // Escolha de um item (abre no lugar da tabela; "Pronto" volta)
    function editarItem(e) {
      corpo.innerHTML = '';
      const it = e.it, form = el('div', undefined, 'form');
      form.appendChild(el('h3', 'Item ' + it.nItem + ': ' + it.xProd));
      form.appendChild(el('p', 'Na nota: ' + num(it.qCom) + ' ' + it.uCom + ' a ' + brl(it.vUnCom) + ' = ' + brl(it.vProd) + (it.cProd ? ' · código do fornecedor ' + it.cProd : '') + (it.gtin ? ' · código de barras ' + it.gtin : ''), 'sub'));
      if (e.sug.origem !== 'novo') form.appendChild(el('p', 'Sugestão do app: ' + ((T.produtos.find((p) => p.id_produto === e.sug.id_produto) || {}).nome || '') + ' — ' + e.sug.texto, 'sub'));
      const acao = el('select');
      [['produto', 'Este produto do app'], ['novo', 'Cadastrar produto novo agora'], ['ignorar', 'Ignorar este item (frete, sacaria, não é insumo)']].forEach(([v, t]) => acao.appendChild(new Option(t, v)));
      acao.value = e.acao || 'produto'; ap().campo(form, 'O que fazer com este item *', acao);
      // produto existente com busca
      const wp = el('div'), busca = ap().entrada(''); busca.type = 'search'; busca.placeholder = 'buscar produto...';
      const sp = el('select');
      const encher = () => { const q = Tela.semAcento(busca.value).trim(); sp.innerHTML = ''; sp.appendChild(new Option('escolha o produto...', '')); ativos.filter((p) => !q || Tela.semAcento(p.nome).indexOf(q) >= 0).forEach((p) => sp.appendChild(new Option(p.nome + ' (' + p.unidade_base + ')', p.id_produto))); sp.value = e.id_produto || (e.sug.origem === 'nome' ? e.sug.id_produto : '') || ''; };
      busca.oninput = encher; encher();
      ap().campo(wp, 'Buscar', busca); ap().campo(wp, 'Produto do app *', sp);
      // produto novo (mesmo cadastro de produto, dentro do fluxo)
      const wn = el('div'), nome = ap().entrada(e.novo.nome); nome.maxLength = 120;
      const un = el('select'); un.appendChild(new Option('escolha a unidade...', '')); regras.opcoesUnidadeEstoque(T.medidas).forEach((u) => un.appendChild(new Option(u, u))); un.value = e.novo.unidade_base || '';
      ap().campo(wn, 'Nome do produto novo *', nome, 'Pode mudar o nome; o resto do cadastro (grupo, mínimo) se completa depois em Produtos.'); ap().campo(wn, 'Unidade de estoque *', un);
      // conversao
      const wf = el('div'), fat = ap().entrada(e.fatorDigitado ? Formato.campo(e.fator) : '', 'text', true), conv = el('small');
      const wfc = ap().campo(wf, 'Quanto vem em 1 "' + (it.uCom || 'unidade') + '" da nota, na unidade do produto?', fat); wfc.appendChild(conv);
      const atual = () => ({ acao: acao.value, id_produto: sp.value, novo: { nome: nome.value, unidade_base: un.value } });
      const mostrar = () => {
        const a = acao.value; wp.hidden = a !== 'produto'; wn.hidden = a !== 'novo'; wf.hidden = a === 'ignorar';
        const tmp = Object.assign({}, e, atual(), { fatorDigitado: fat.value.trim() !== '', fator: Tela.lerNumero(fat.value.trim()) });
        const p = produtoDe(tmp), auto = p ? regras.fatorParaProduto(e.conv, p.unidade_base, T.medidas) : null;
        fat.placeholder = auto ? Formato.campo(auto) : '';
        const f = tmp.fatorDigitado ? tmp.fator : auto;
        conv.textContent = !p ? 'Escolha o produto para ver a conversão.' : f > 0 ? regras.textoConversao(it.qCom, it.uCom || 'un', f, p.unidade_base) + ' · preço ' + brl(Math.round(it.vUnCom / f * 1e4) / 1e4) + '/' + p.unidade_base
          : 'Não reconheci "' + it.uCom + '" para ' + p.unidade_base + ': digite quantos ' + p.unidade_base + ' vêm em 1 ' + it.uCom + ' (fica guardado para as próximas notas deste fornecedor).';
      };
      [acao, sp, un].forEach((x) => { x.onchange = mostrar; }); fat.oninput = mostrar; nome.oninput = mostrar;
      [wp, wn, wf].forEach((x) => form.appendChild(x));
      const zona = el('div'), ok = ap().botao('Pronto'), volta = ap().botao('Voltar sem mudar', 'sec');
      ok.onclick = () => {
        zona.innerHTML = '';
        const a = atual(), f = fat.value.trim() === '' ? null : Tela.lerNumero(fat.value.trim());
        if (a.acao === 'produto' && !a.id_produto) { Tela.mensagem(zona, 'erro', 'Escolha o produto.'); return; }
        if (a.acao === 'novo' && (!a.novo.nome.trim() || !a.novo.unidade_base)) { Tela.mensagem(zona, 'erro', 'Digite o nome e escolha a unidade do produto novo.'); return; }
        if (f !== null && (Number.isNaN(f) || !(f > 0))) { Tela.mensagem(zona, 'erro', 'A conversão precisa ser um número maior que zero (ex.: 20 ou 0,5).'); return; }
        Object.assign(e, a, { fator: f, fatorDigitado: f !== null });
        desenhar();
      };
      volta.onclick = () => desenhar();
      [ok, volta, zona].forEach((x) => form.appendChild(x));
      corpo.appendChild(form); mostrar(); acao.focus();
    }
    desenhar();
  }

  // ======================= 3. Notas lancadas: lista, detalhe, estorno =======================
  function listaNotas() { return abrir(desenharLista); }
  const movsDa = (n) => T.mov_estoque.filter((m) => m.id_nota === n.id_nota && m.tipo === 'Entrada');
  function desenharLista() {
    const alvo = galpao(); alvo.innerHTML = '';
    alvo.appendChild(el('h3', 'Notas lançadas'));
    const nova = ap().botao('+ Entrada por nota (XML)'); nova.onclick = () => entradaPorNota();
    const volta = ap().botao('Voltar ao galpão', 'sec'); volta.onclick = voltarGalpao;
    alvo.appendChild(nova); alvo.appendChild(volta);
    const lista = el('div'); alvo.appendChild(lista);
    const itens = T.notas_entrada.map((n) => ({ n, itens: movsDa(n).length, situacao: n.situacao === 'Lancada' ? 'Lançada' : n.situacao, fornecedor: n.emitente_nome || docFmt(n.emitente_doc) }));
    const unicos = (f) => [...new Set(itens.map(f).filter(Boolean))].sort(ordNome).map((v) => ({ valor: v, rotulo: String(v) }));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar nota por número, fornecedor...', vazio: 'Nenhuma nota lançada ainda. Use "+ Entrada por nota (XML)".', aoEscolher: (l) => detalheNota(l.n), ordemInicial: { chave: 'data', dir: -1 },
      colunas: [{ chave: 'numero', rotulo: 'Nota', nome: true, valor: (l) => 'NF ' + l.n.numero + '/' + l.n.serie }, { chave: 'fornecedor', rotulo: 'Fornecedor', valor: (l) => l.fornecedor },
        { chave: 'data', rotulo: 'Emissão', valor: (l) => l.n.data_emissao, texto: (l) => dataBr(l.n.data_emissao) }, { chave: 'lancada', rotulo: 'Lançada em', valor: (l) => l.n.criado_em, texto: (l) => dataBr(l.n.criado_em) },
        { chave: 'valor', rotulo: 'Valor', tipo: 'num', valor: (l) => l.n.valor_total, texto: (l) => brl(l.n.valor_total) }, { chave: 'itens', rotulo: 'Itens', tipo: 'num', valor: (l) => l.itens },
        { chave: 'situacao', rotulo: 'Situação', valor: (l) => l.situacao }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: unicos((l) => l.situacao), teste: (l, v) => l.situacao === v },
        { id: 'fornecedor', rotulo: 'Fornecedor', opcoes: unicos((l) => l.fornecedor), teste: (l, v) => l.fornecedor === v }] });
  }
  function detalheNota(n) {
    const alvo = galpao(); alvo.innerHTML = '';
    alvo.appendChild(el('h3', 'NF ' + n.numero + '/' + n.serie + ' — ' + (n.emitente_nome || docFmt(n.emitente_doc))));
    const fx = el('div', undefined, 'faixa' + (n.situacao === 'Estornada' ? ' aviso' : ''));
    fx.appendChild(el('b', n.situacao === 'Estornada' ? 'ESTORNADA' : 'Lançada em ' + dataBr(n.criado_em)));
    fx.appendChild(el('div', 'Emitida em ' + dataBr(n.data_emissao) + ' · fornecedor ' + docFmt(n.emitente_doc) + ' · total ' + brl(n.valor_total)));
    fx.appendChild(el('small', 'Chave: ' + n.chave)); alvo.appendChild(fx);
    const estornados = new Set(T.mov_estoque.filter((m) => m.id_movimentacao_revertida).map((m) => m.id_movimentacao_revertida));
    const lista = el('div'); alvo.appendChild(lista);
    const itens = movsDa(n).map((m) => ({ m, est: estornados.has(m.id_movimentacao) }));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar item...', vazio: 'Sem itens.', aoEscolher: (l) => raiz.TelaEstoque.abrirExtrato(l.m.id_produto),
      colunas: [{ chave: 'produto', rotulo: 'Produto', nome: true, valor: (l) => l.m.produto_nome }, { chave: 'qtd', rotulo: 'Quantidade', tipo: 'num', valor: (l) => l.m.quantidade, texto: (l) => '+' + num(l.m.quantidade) + ' ' + l.m.unidade_base },
        { chave: 'preco', rotulo: 'Preço unitário', tipo: 'num', valor: (l) => l.m.preco_unitario, texto: (l) => (l.m.preco_unitario === null ? '' : brl(Math.round(l.m.preco_unitario * 1e4) / 1e4) + '/' + l.m.unidade_base) },
        { chave: 'valor', rotulo: 'Valor', tipo: 'num', valor: (l) => l.m.valor, texto: (l) => brl(l.m.valor) }, { chave: 'obs', rotulo: 'Da nota', valor: (l) => l.m.observacoes },
        { chave: 'sit', rotulo: 'Situação', valor: (l) => (l.est ? 'ESTORNADO' : 'Confirmado') }] });
    const volta = ap().botao('Voltar às notas', 'sec'); volta.onclick = () => listaNotas();
    if (n.situacao !== 'Estornada') { const est = ap().botao('Estornar nota', 'sec'); est.onclick = () => formEstornoNota(n); alvo.appendChild(est); }
    alvo.appendChild(volta);
  }
  function formEstornoNota(n) {
    const alvo = galpao(); alvo.innerHTML = '';
    const form = el('form', undefined, 'form'); form.noValidate = true;
    form.appendChild(el('h3', 'Estornar a NF ' + n.numero + '/' + n.serie + ' inteira'));
    form.appendChild(el('p', 'Cada entrada desta nota ganha um movimento inverso (o original fica). A nota fica "Estornada" e não pode ser lançada de novo pelo mesmo XML.', 'sub'));
    const mot = ap().entrada(''); mot.maxLength = 500; ap().campo(form, 'Motivo do estorno *', mot, 'Ex.: nota lançada errada, mercadoria devolvida.');
    const neg = ap().caixaNegativo(form);
    const zona = el('div'), conf = el('button', 'Conferir estorno'), volta = ap().botao('Voltar à nota', 'sec'); conf.type = 'submit';
    volta.onclick = () => detalheNota(n);
    [conf, volta, zona].forEach((x) => form.appendChild(x)); alvo.appendChild(form); mot.focus();
    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return; zona.innerHTML = '';
      const dados = Object.assign({ id_nota: n.id_nota, motivo: mot.value.trim(), data: ap().hoje() }, neg.dados());
      const c = regras.conferirEstornoNotaParaTela(dados, ler); neg.mostrar(c.faltaSaldo.length > 0);
      if (c.erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(c.erros)); return; }
      const txt = ['Estornar a NF ' + n.numero + '/' + n.serie + ' (' + (n.emitente_nome || docFmt(n.emitente_doc)) + ')'].concat(c.linhas.map((l) => l.nome + ': ' + num(l.inv) + ' ' + l.unidade))
        .concat(c.faltaSaldo.map((f) => 'ATENÇÃO: o estoque de "' + f.nome + '" fica negativo (' + num(f.saldo - f.baixa) + ' ' + f.unidade + ').')).concat(['Motivo: ' + dados.motivo]);
      ocupado = true; conf.disabled = true; volta.disabled = true;
      if (!await Tela.confirmar(zona, txt, 'Confirmar estorno da nota')) { ocupado = false; conf.disabled = false; volta.disabled = false; return; }
      const feito = await ap().gravarAqui(zona, [{ tipo: 'estornar_nota', dados }], ['Gravado: NF ' + n.numero + '/' + n.serie + ' estornada (' + c.linhas.length + ' movimento(s) inverso(s)).', 'Fica registrado na auditoria.']);
      if (!feito) { ocupado = false; conf.disabled = false; volta.disabled = false; return; }
      form.querySelectorAll('input,button').forEach((x) => { if (!zona.contains(x)) x.disabled = true; });
      try { await recarregar(); } catch (e) { /* segue */ }
      const v = ap().botao('Voltar às notas', 'sec'); v.onclick = () => listaNotas(); zona.appendChild(v); v.focus();
    };
  }

  // ======================= Configuracoes: documento da fazenda =======================
  async function carregarConfig() {
    const alvo = $('telaConfigFazenda'); if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try { regras = regras || await import('./regras.js'); T.configuracoes = await ap().lerTudo('configuracoes'); } catch (e) { alvo.appendChild(el('p', 'Abra, crie ou importe um banco primeiro.', 'sub')); return; }
    const atual = regras.documentoFazenda(ler);
    const form = el('form', undefined, 'form'); form.noValidate = true;
    const doc = ap().entrada(docFmt(atual)); doc.maxLength = 20; doc.inputMode = 'numeric'; doc.placeholder = 'CPF ou CNPJ';
    ap().campo(form, 'Documento da fazenda (CPF ou CNPJ)', doc, 'Usado para conferir se a nota fiscal é mesmo para a fazenda (se não bater, o app só avisa). Fica no banco e vai para o Drive.');
    const zona = el('div'), b = el('button', 'Gravar documento'); b.type = 'submit';
    form.appendChild(b); form.appendChild(zona); alvo.appendChild(form);
    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return; zona.innerHTML = '';
      const novo = doc.value.replace(/\D/g, '');
      if (novo === atual) { Tela.mensagem(zona, 'info', 'Nada mudou.'); return; }
      const erros = regras.COMANDOS.definir_documento_fazenda.validar({ documento: novo });
      if (erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(erros)); return; }
      ocupado = true; b.disabled = true;
      if (!await Tela.confirmar(zona, ['Documento da fazenda: ' + (docFmt(atual) || 'vazio') + ' → ' + (docFmt(novo) || 'vazio')], 'Gravar')) { ocupado = false; b.disabled = false; return; }
      const feito = await ap().gravarAqui(zona, [{ tipo: 'definir_documento_fazenda', dados: { documento: novo } }], ['Gravado: documento da fazenda ' + (docFmt(novo) || 'apagado') + '.', 'Fica registrado na auditoria.']);
      ocupado = false; b.disabled = false;
      if (feito) { try { T.configuracoes = await ap().lerTudo('configuracoes'); } catch (e) { /* segue */ } }
    };
  }

  raiz.TelaNotas = { entradaPorNota, listaNotas, carregarConfig };
})(window);
