// Telas A3 (Fase A): Sementes e Cultivares/códigos. Mesmo padrão de tela_cadastros.js (D-059): lista com busca -> formulário -> "Confira antes
// de gravar" -> Tela.gravar (comandos cadastrar_semente / editar_semente / aceitar_tratamento / cadastrar_cultivar / editar_cultivar /
// cadastrar_codigo / editar_codigo de regras.js) -> mensagem final. Nada é apagado (inativar). Nomes na tela, nunca IDs.
// Semente nasce em Rascunho: só depois de "Definir tratamento" (aceito) ela entra numa parte de safra.
(function (raiz) {
  'use strict';
  const Tela = raiz.Tela;
  const chamar = (acao, dados) => raiz.appFazenda.chamar(acao, dados);
  async function lerTudo(tabela) {
    const r = await chamar('ler', { tabela, limite: 100000 });
    return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
  }
  const chave = (t) => Tela.semAcento(t).replace(/\s+/g, '');
  const $ = (id) => document.getElementById(id);
  const num = (n) => Formato.num(n); // so para mostrar (milhar com ponto, D-081)
  const vz = (x) => (x === null || x === undefined || x === '' ? null : x);
  const ordNome = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  let regras = null;
  const semBanco = (e) => /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
  const erroTela = (alvo, e, o) => alvo.appendChild(Tela.el('p', semBanco(e) ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler ' + o + ': ' + Tela.erroSimples(e), 'sub'));

  // Botões "toque para escolher" embaixo de um campo de texto (um nome só). nomes() devolve a lista atual (muda com o resto do formulário)
  function chipsUnicos(ent, nomes, rotulo) {
    const box = Tela.el('div', undefined, 'chips');
    ent.parentNode.insertBefore(box, ent.nextSibling);
    const desenhar = () => {
      box.innerHTML = '';
      const l = nomes();
      if (!l.length) return;
      box.appendChild(Tela.el('small', rotulo + ' (toque para escolher; ou digite um novo):'));
      l.forEach((n) => {
        const on = chave(ent.value) === chave(n), b = Tela.el('button', (on ? '✓ ' : '+ ') + n, on ? 'chip on' : 'chip'); b.type = 'button';
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.onclick = () => { ent.value = n; ent.dispatchEvent(new Event('input', { bubbles: true })); };
        box.appendChild(b);
      });
    };
    ent.addEventListener('input', desenhar);
    desenhar();
    return desenhar;
  }

  // ---------- Sementes ----------
  const D = { produtos: [], sementes: [], medidas: [], cultivares: [], codigos: [], itens: [], usos: {} };
  async function carregarSementes() {
    const alvo = $('telaSementes');
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try {
      regras = regras || await import('./regras.js');
      D.produtos = await lerTudo('produtos'); D.sementes = await lerTudo('sementes'); D.medidas = await lerTudo('medidas');
      D.cultivares = await lerTudo('cultivares'); D.codigos = await lerTudo('codigos'); D.itens = await lerTudo('tratamento_itens');
      const tabs = {};
      for (const [t] of regras.USOS_PRODUTO) tabs[t] = await lerTudo(t);
      const ler = (t, onde) => (tabs[t] || []).filter((l) => Object.keys(onde).every((k) => l[k] === onde[k]));
      D.usos = {};
      D.produtos.filter((p) => p.tipo === 'Semente').forEach((p) => { D.usos[p.id_produto] = regras.usosDoProduto(p, ler).filter((u) => !(u.tabela === 'sementes' && u.cols && u.cols.join() === 'id_produto')); });
    } catch (e) { erroTela(alvo, e, 'as sementes'); return; }
    const nova = Tela.el('button', '+ Nova semente'); nova.type = 'button'; nova.onclick = () => formularioSemente(null, null);
    const lista = Tela.el('div');
    alvo.appendChild(nova); alvo.appendChild(lista);
    const sPor = new Map(D.sementes.map((s) => [s.id_produto, s]));
    const itens = D.produtos.filter((p) => p.tipo === 'Semente').sort((a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'Ativo' ? -1 : 1) || ordNome(a.nome, b.nome)).map((p) => {
      const s = sPor.get(p.id_produto);
      return { p, s, cultivar: s ? s.cultivar + (s.codigo ? ' ' + s.codigo : '') : 'sem cadastro de semente', lote: s && s.lote ? s.lote : null,
        tratamento: s ? (s.situacao_tratamento === 'Aceito' ? 'Aceito: ' + s.origem_tratamento : 'RASCUNHO (ainda não entra em safra)') : null };
    });
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar semente por nome, cultivar, código, lote...', vazio: 'Nenhuma semente cadastrada ainda. Toque em "+ Nova semente".',
      aoEscolher: (it) => (it.s ? formularioSemente(it.p, it.s) : Tela.mensagem(lista, 'erro', ['"' + it.p.nome + '" é do tipo Semente mas não tem o cadastro de semente (cultivar, lote...). Corrija pela importação.'])),
      colunas: [{ chave: 'nome', rotulo: 'Semente', nome: true, valor: (it) => it.p.nome }, { chave: 'cultivar', rotulo: 'Cultivar / código', valor: (it) => it.cultivar }, { chave: 'lote', rotulo: 'Lote', valor: (it) => it.lote },
        { chave: 'tratamento', rotulo: 'Tratamento', valor: (it) => it.tratamento }, { chave: 'saldo', rotulo: 'Saldo', tipo: 'num', valor: (it) => it.p.saldo_atual, texto: (it) => num(it.p.saldo_atual) + ' ' + it.p.unidade_base },
        { chave: 'situacao', rotulo: 'Situação', valor: (it) => it.p.situacao }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'Ativo', rotulo: 'Ativo' }, { valor: 'Inativo', rotulo: 'Inativo' }], teste: (it, v) => it.p.situacao === v },
        { id: 'tratamento', rotulo: 'Tratamento', opcoes: [{ valor: 'aceito', rotulo: 'Aceito' }, { valor: 'rascunho', rotulo: 'Em rascunho' }], teste: (it, v) => !!it.s && (it.s.situacao_tratamento === 'Aceito') === (v === 'aceito') },
        { id: 'cultivar', rotulo: 'Cultivar', opcoes: [...new Set(itens.filter((it) => it.s).map((it) => it.s.cultivar))].sort(ordNome).map((c) => ({ valor: c, rotulo: c })), teste: (it, v) => !!it.s && it.s.cultivar === v }] });
  }

  function formularioSemente(p, s) {
    const alvo = $('telaSementes');
    const usos = p ? (D.usos[p.id_produto] || []) : [];
    const travaUn = usos.length > 0, travaSaldo = usos.some((u) => u.tabela !== 'saldo_inicial');
    const unidades = regras.medidasParaEscolha(D.medidas, 'Quantidade').filter((m) => ['Massa', 'Sementes'].includes(m.grandeza)).map((m) => ({ valor: m.sigla, rotulo: m.sigla + ' - ' + m.nome }));
    if (p && !unidades.some((u) => u.valor === p.unidade_base)) unidades.unshift({ valor: p.unidade_base, rotulo: p.unidade_base + ' (atual)' });
    const campos = [
      { nome: 'nome', rotulo: 'Nome comercial (variedade)', tipo: 'texto', obrigatorio: true, max: 120, ajuda: 'Único: não pode repetir outro produto, nem com outra maiúscula, acento ou espaço.' },
      { nome: 'unidade_base', rotulo: 'Unidade do estoque', tipo: 'lista', obrigatorio: true, opcoes: unidades, ajuda: 'Só medidas de massa (kg, sc 60 kg) ou de sementes (mil sementes). Depois que a semente tiver saldo, movimento ou safra, a unidade não muda.' },
      { nome: 'saldo_inicial', rotulo: 'Saldo inicial', tipo: 'numero', min: 0, ajuda: 'Quanto havia no estoque ao começar, na unidade acima.' },
      { nome: 'estoque_minimo', rotulo: 'Estoque mínimo', tipo: 'numero', min: 0, ajuda: 'Opcional.' },
      { nome: 'cultivar', rotulo: 'Cultivar', tipo: 'texto', obrigatorio: true, max: 80, ajuda: 'Soja, Milho... Se ainda não existe no catálogo, será criada junto.' },
      { nome: 'codigo', rotulo: 'Código do fabricante', tipo: 'texto', max: 60, ajuda: 'Opcional (ex.: XB970). Código novo é criado junto, dentro da cultivar.' },
      { nome: 'lote', rotulo: 'Lote', tipo: 'texto', max: 60 },
      { nome: 'germinacao', rotulo: 'Germinação (%)', tipo: 'numero', min: 0, max: 100 },
      { nome: 'vigor', rotulo: 'Vigor (%)', tipo: 'numero', min: 0, max: 100 },
      { nome: 'pms', rotulo: 'PMS (peso de mil sementes, em g)', tipo: 'numero', min: 0, ajuda: 'Sem o PMS o app não converte sementes em kg (nem kg em sementes). Preencha se a unidade ou as doses forem em sementes.' },
      { nome: 'peneira', rotulo: 'Peneira', tipo: 'texto', max: 40 },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'texto longo', max: 2000 }
    ];
    if (p) {
      campos.splice(11, 0, { nome: 'situacao', rotulo: 'Situação', tipo: 'lista', obrigatorio: true, opcoes: [{ valor: 'Ativo', rotulo: 'Ativo' }, { valor: 'Inativo', rotulo: 'Inativo (sai das operações novas; nada é apagado)' }] });
      campos.push({ nome: 'motivo', rotulo: 'Motivo da mudança', tipo: 'texto', max: 200, ajuda: 'Obrigatório se mudar o saldo inicial. Fica na auditoria.' });
    }
    const inicial = p ? { nome: p.nome, unidade_base: p.unidade_base, saldo_inicial: p.saldo_inicial, estoque_minimo: p.estoque_minimo === null ? '' : p.estoque_minimo, cultivar: s.cultivar, codigo: s.codigo || '',
      lote: s.lote || '', germinacao: s.germinacao === null ? '' : s.germinacao, vigor: s.vigor === null ? '' : s.vigor, pms: s.pms === null ? '' : s.pms, peneira: s.peneira || '', situacao: p.situacao, observacoes: p.observacoes || '', motivo: '' } : { saldo_inicial: 0 };
    const CP = ['nome', 'unidade_base', 'saldo_inicial', 'estoque_minimo', 'situacao', 'observacoes'], CS = ['cultivar', 'codigo', 'lote', 'germinacao', 'vigor', 'pms', 'peneira'];
    const mudou = (v, k) => (k === 'cultivar' || k === 'codigo' ? chave(v[k] || '') !== chave(inicial[k] || '') : vz(v[k]) !== vz(inicial[k]));
    const cultAchada = (nome) => D.cultivares.find((c) => chave(c.cultivar) === chave(nome || ''));
    const codAchado = (nomeCult, nome) => { const c = cultAchada(nomeCult); return c ? D.codigos.find((x) => x.id_cultivar === c.id_cultivar && chave(x.codigo) === chave(nome || '')) : null; };
    const f = Tela.formulario({
      alvo, titulo: p ? 'Editar a semente ' + p.nome : 'Nova semente', campos, valores: inicial,
      validar(v) {
        const e = [];
        if (v.nome) { const igual = D.produtos.find((x) => (!p || x.id_produto !== p.id_produto) && chave(x.nome) === chave(v.nome)); if (igual) e.push('Já existe um produto chamado "' + igual.nome + '"' + (igual.situacao === 'Ativo' ? '' : ' (inativo)') + '. Use um nome diferente.'); }
        const c = cultAchada(v.cultivar); if (c && c.situacao !== 'Ativa') e.push('A cultivar "' + c.cultivar + '" está inativa: reative em Cultivares e códigos ou escolha outra.');
        const cd = codAchado(v.cultivar, v.codigo); if (cd && cd.situacao !== 'Ativa') e.push('O código "' + cd.codigo + '" está inativo: reative em Cultivares e códigos ou escolha outro.');
        if (p && travaUn && mudou(v, 'unidade_base')) e.push('A unidade não muda: a semente já tem ' + usos.map((u) => u.texto).join(', ') + '.');
        if (p && travaSaldo && mudou(v, 'saldo_inicial')) e.push('O saldo inicial está travado: a semente já tem ' + usos.filter((u) => u.tabela !== 'saldo_inicial').map((u) => u.texto).join(', ') + '.');
        if (p && mudou(v, 'saldo_inicial') && !v.motivo) e.push('Diga o motivo da correção do saldo inicial.');
        if (p && !CP.concat(CS).some((k) => mudou(v, k))) e.push('Nada mudou além do motivo: não há o que gravar.');
        return e;
      },
      resumo(v, mudancas) {
        const novos = [];
        if (!cultAchada(v.cultivar)) novos.push('Cultivar nova (será criada): "' + v.cultivar + '"');
        if (v.codigo && !codAchado(v.cultivar, v.codigo)) novos.push('Código novo (será criado): "' + v.codigo + '"');
        if (!p) {
          return ['Nova semente "' + v.nome + '" (cultivar ' + v.cultivar + (v.codigo ? ', código ' + v.codigo : '') + ')', 'Unidade do estoque: ' + v.unidade_base, 'Saldo inicial: ' + num(v.saldo_inicial || 0) + ' ' + v.unidade_base]
            .concat(v.lote ? ['Lote: ' + v.lote] : [], v.pms !== null ? ['PMS: ' + num(v.pms) + ' g'] : ['Sem PMS: não converte sementes em kg'], novos, ['O tratamento fica em Rascunho: aceite o tratamento (Definir tratamento) antes de usar a semente numa safra.']);
        }
        const rot = {}; campos.forEach((c) => { rot[c.nome] = c.rotulo.replace(/ \(.*\)$/, ''); });
        const txt = (x) => (vz(x) === null ? '(vazio)' : typeof x === 'number' ? num(x) : '"' + x + '"');
        const l = campos.filter((c) => c.nome !== 'motivo' && mudou(v, c.nome)).map((c) => rot[c.nome] + ': ' + txt(inicial[c.nome]) + ' → ' + txt(v[c.nome]));
        if (v.motivo) l.push('Motivo: "' + v.motivo + '"');
        if (mudou(v, 'situacao') && v.situacao === 'Inativo') l.push('A semente não será apagada: só deixa de aparecer em safra e ficha novas.');
        return l.concat(novos);
      },
      async gravar(v) {
        const cult = cultAchada(v.cultivar), cod = codAchado(v.cultivar, v.codigo);
        let dados;
        if (!p) {
          dados = { id_produto: regras.novoId('PRO'), id_semente: regras.novoId('SEM'), nome: v.nome, unidade_base: v.unidade_base, saldo_inicial: v.saldo_inicial || 0, estoque_minimo: v.estoque_minimo, observacoes: v.observacoes,
            cultivar: v.cultivar, codigo: v.codigo, lote: v.lote, germinacao: v.germinacao, vigor: v.vigor, pms: v.pms, peneira: v.peneira };
        } else {
          dados = { id_produto: p.id_produto };
          CP.concat(CS).forEach((k) => { if (mudou(v, k)) dados[k] = v[k]; });
          if ('cultivar' in dados || 'codigo' in dados) { dados.cultivar = v.cultivar; dados.codigo = v.codigo; } // o comando acha ou cria os dois juntos
          if (v.motivo) dados.motivo = v.motivo;
        }
        if (!cult) dados.id_cultivar = regras.novoId('CUL');
        if (v.codigo && !cod) dados.id_codigo = regras.novoId('CVR');
        const r = await Tela.gravar([{ tipo: p ? 'editar_semente' : 'cadastrar_semente', dados }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        const fim = [p ? 'Gravado: semente "' + v.nome + '" atualizada.' : 'Gravado: semente "' + v.nome + '" cadastrada (cultivar ' + v.cultivar + ').'];
        if (!cult) fim.push('Criada também a cultivar "' + v.cultivar + '".');
        if (v.codigo && !cod) fim.push('Criado também o código "' + v.codigo + '".');
        if (!p) fim.push('O tratamento está em Rascunho. Abra a semente e toque em "Definir tratamento" para ela poder entrar numa safra.');
        fim.push('Fica registrado na auditoria.');
        return fim;
      },
      aoFechar: () => carregarSementes()
    });
    chipsUnicos(f.ents.cultivar.ent, () => D.cultivares.filter((c) => c.situacao === 'Ativa').map((c) => c.cultivar).sort(ordNome), 'Cultivares já cadastradas');
    chipsUnicos(f.ents.codigo.ent, () => { const c = cultAchada(f.ents.cultivar.ent.value); return c ? D.codigos.filter((x) => x.id_cultivar === c.id_cultivar && x.situacao === 'Ativa').map((x) => x.codigo).sort(ordNome) : []; }, 'Códigos desta cultivar');
    f.ents.cultivar.ent.addEventListener('input', () => f.ents.codigo.ent.dispatchEvent(new Event('input')));
    if (p && (travaUn || travaSaldo)) {
      if (travaUn) f.ents.unidade_base.ent.disabled = true;
      if (travaSaldo) f.ents.saldo_inicial.ent.disabled = true;
      const aviso = Tela.el('div', undefined, 'msg info');
      aviso.appendChild(Tela.el('b', 'Esta semente já tem ' + usos.map((u) => u.texto).join(', ') + '.'));
      aviso.appendChild(Tela.el('div', 'A unidade' + (travaSaldo ? ' e o saldo inicial não mudam' : ' não muda') + ', para não alterar o estoque já registrado.'));
      f.form.insertBefore(aviso, f.form.children[1]);
    }
    if (p) {
      const caixa = Tela.el('div', undefined, 'msg ' + (s.situacao_tratamento === 'Aceito' ? 'ok' : 'info'));
      caixa.appendChild(Tela.el('b', s.situacao_tratamento === 'Aceito' ? 'Tratamento aceito: ' + s.origem_tratamento + '.' : 'Tratamento em Rascunho: a semente ainda não entra numa safra.'));
      const rec = D.itens.filter((i) => i.id_semente === p.id_produto).sort((a, b) => a.ordem - b.ordem).map((i) => (D.produtos.find((x) => x.id_produto === i.id_componente) || { nome: '?' }).nome + ' ' + num(i.dose) + ' ' + i.unidade_dose);
      if (rec.length) caixa.appendChild(Tela.el('div', 'Receita: ' + rec.join('; ')));
      const b = Tela.el('button', 'Definir tratamento', 'sec'); b.type = 'button'; b.onclick = () => formularioTratamento(p, s);
      caixa.appendChild(b);
      f.form.insertBefore(caixa, f.form.children[1]);
    }
  }

  // Tratamento (aceitar_tratamento): tipo + receita de até 4 produtos. On farm cria a semente tratada (produto novo).
  const LINHAS = 4;
  function formularioTratamento(p, s) {
    const alvo = $('telaSementes');
    const comps = regras.produtosParaEscolha(D.produtos, 'Insumo').map((x) => ({ valor: x.id_produto, rotulo: x.nome }));
    const unids = regras.medidasParaEscolha(D.medidas, 'Dose').filter((m) => m.por !== 'ha').map((m) => ({ valor: m.sigla, rotulo: m.sigla + ' - ' + m.nome }));
    const rec = D.itens.filter((i) => i.id_semente === p.id_produto).sort((a, b) => a.ordem - b.ordem);
    const jaOnFarm = s.origem_tratamento === 'On farm';
    const campos = [
      { nome: 'tipo', rotulo: 'Tipo de tratamento', tipo: 'lista', obrigatorio: true, opcoes: jaOnFarm ? [{ valor: 'On farm', rotulo: 'On farm (esta semente já é tratada na fazenda)' }] : [{ valor: 'Sem tratamento', rotulo: 'Sem tratamento (sem receita)' },
        { valor: 'Industrial', rotulo: 'Industrial (já vem tratada; a receita é só informação)' }, { valor: 'On farm', rotulo: 'On farm (tratada na fazenda: vira uma semente nova, com estoque próprio)' }] }
    ];
    if (!jaOnFarm) campos.push({ nome: 'nome_tratada', rotulo: 'Nome da semente tratada (só on farm)', tipo: 'texto', max: 120, ajuda: 'Vira um produto novo. Ex.: "' + p.nome + ' tratada".' });
    for (let i = 1; i <= LINHAS; i++) {
      campos.push({ nome: 'c' + i, rotulo: 'Receita, produto ' + i, tipo: 'lista', opcoes: comps }, { nome: 'd' + i, rotulo: 'Dose do produto ' + i, tipo: 'numero', min: 0 }, { nome: 'u' + i, rotulo: 'Unidade da dose ' + i, tipo: 'lista', opcoes: unids });
    }
    const inicial = { tipo: s.situacao_tratamento === 'Aceito' ? s.origem_tratamento : '', nome_tratada: '' };
    for (let i = 1; i <= LINHAS; i++) { const r = rec[i - 1]; inicial['c' + i] = r ? r.id_componente : ''; inicial['d' + i] = r ? r.dose : ''; inicial['u' + i] = r ? r.unidade_dose : ''; }
    const linhas = (v) => { const r = []; for (let i = 1; i <= LINHAS; i++) if (v['c' + i] || v['d' + i] !== null || v['u' + i]) r.push({ id_produto: v['c' + i], dose: v['d' + i], unidade_dose: v['u' + i], i }); return r; };
    const nomeComp = (id) => (D.produtos.find((x) => x.id_produto === id) || { nome: '?' }).nome;
    Tela.formulario({
      alvo, titulo: 'Tratamento de ' + p.nome, campos, valores: inicial,
      validar(v) {
        const e = [], l = linhas(v);
        l.forEach((x) => { if (!x.id_produto || !(x.dose > 0) || !x.unidade_dose) e.push('Receita, produto ' + x.i + ': preencha produto, dose (maior que zero) e unidade.'); });
        if (v.tipo === 'Sem tratamento' && l.length) e.push('Sem tratamento não leva receita: esvazie os produtos.');
        if (v.tipo === 'On farm' && !l.length) e.push('Tratamento on farm precisa de pelo menos um produto na receita.');
        if (v.tipo === 'On farm' && !jaOnFarm && !v.nome_tratada) e.push('Diga o nome da semente tratada.');
        if (v.nome_tratada && D.produtos.some((x) => chave(x.nome) === chave(v.nome_tratada))) e.push('Já existe um produto chamado "' + v.nome_tratada + '". Use outro nome.');
        return e;
      },
      resumo(v) {
        const l = linhas(v), r = ['Semente: "' + p.nome + '"', 'Tratamento: ' + v.tipo + ' (aceito)'];
        l.forEach((x) => r.push('Receita: ' + nomeComp(x.id_produto) + ' ' + num(x.dose) + ' ' + x.unidade_dose));
        if (v.tipo === 'On farm' && !jaOnFarm) r.push('Será criada a semente tratada "' + v.nome_tratada + '" (estoque próprio, começa em zero). "' + p.nome + '" continua como está.');
        else r.push('A semente "' + p.nome + '" fica com o tratamento aceito e passa a poder entrar numa safra.');
        return r;
      },
      async gravar(v) {
        const dados = { id_produto: p.id_produto, tipo: v.tipo, itens: linhas(v).map((x) => ({ id_produto: x.id_produto, dose: x.dose, unidade_dose: x.unidade_dose })) };
        if (v.tipo === 'On farm' && !jaOnFarm) { dados.nome_tratada = v.nome_tratada; dados.id_produto_tratada = regras.novoId('PRO'); dados.id_semente_tratada = regras.novoId('SEM'); }
        const r = await Tela.gravar([{ tipo: 'aceitar_tratamento', dados }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        return [v.tipo === 'On farm' && !jaOnFarm ? 'Gravado: semente tratada "' + v.nome_tratada + '" criada.' : 'Gravado: tratamento "' + v.tipo + '" aceito para "' + p.nome + '".', 'Fica registrado na auditoria.'];
      },
      aoFechar: () => carregarSementes()
    });
  }

  // ---------- Cultivares e códigos ----------
  async function carregarCultivares() {
    const alvo = $('telaCultivares');
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try { regras = regras || await import('./regras.js'); D.cultivares = await lerTudo('cultivares'); D.codigos = await lerTudo('codigos'); }
    catch (e) { erroTela(alvo, e, 'as cultivares'); return; }
    const nc = Tela.el('button', '+ Nova cultivar'); nc.type = 'button'; nc.onclick = () => formularioCultivar(null);
    const nk = Tela.el('button', '+ Novo código', 'sec'); nk.type = 'button'; nk.onclick = () => formularioCodigo(null);
    const lista = Tela.el('div');
    alvo.appendChild(nc); alvo.appendChild(nk); alvo.appendChild(lista);
    const nomeCult = (id) => (D.cultivares.find((c) => c.id_cultivar === id) || { cultivar: '?' }).cultivar;
    const ordem = (a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'Ativa' ? -1 : 1);
    const itens = D.cultivares.slice().sort((a, b) => ordem(a, b) || ordNome(a.cultivar, b.cultivar)).map((c) => {
      const cods = D.codigos.filter((x) => x.id_cultivar === c.id_cultivar).map((x) => x.codigo).sort(ordNome);
      return { cultivar: c, tipo: 'Cultivar', nome: c.cultivar, da: null, situacao: c.situacao, info: cods.length ? 'códigos: ' + cods.join(', ') : 'sem códigos' };
    }).concat(D.codigos.slice().sort((a, b) => ordem(a, b) || ordNome(nomeCult(a.id_cultivar) + a.codigo, nomeCult(b.id_cultivar) + b.codigo)).map((k) => ({ codigo: k, tipo: 'Código', nome: k.codigo, da: nomeCult(k.id_cultivar), situacao: k.situacao, info: k.observacoes || null })));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar cultivar ou código...', vazio: 'Nada cadastrado ainda. Toque em "+ Nova cultivar". (A cultivar também nasce sozinha ao cadastrar uma semente.)',
      aoEscolher: (it) => (it.cultivar ? formularioCultivar(it.cultivar) : formularioCodigo(it.codigo)),
      colunas: [{ chave: 'nome', rotulo: 'Nome', nome: true, valor: (it) => it.nome }, { chave: 'tipo', rotulo: 'Tipo', valor: (it) => it.tipo }, { chave: 'da', rotulo: 'Da cultivar', valor: (it) => it.da },
        { chave: 'situacao', rotulo: 'Situação', valor: (it) => it.situacao }, { chave: 'info', rotulo: 'Códigos / observações', valor: (it) => it.info }],
      filtros: [{ id: 'tipo', rotulo: 'Tipo', opcoes: [{ valor: 'Cultivar', rotulo: 'Cultivar' }, { valor: 'Código', rotulo: 'Código' }], teste: (it, v) => it.tipo === v },
        { id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'Ativa', rotulo: 'Ativa' }, { valor: 'Inativa', rotulo: 'Inativa' }], teste: (it, v) => it.situacao === v }] });
  }
  const SIT = [{ valor: 'Ativa', rotulo: 'Ativa' }, { valor: 'Inativa', rotulo: 'Inativa (não entra em semente nova; nada é apagado)' }];
  function formularioCultivar(c) {
    const campos = [{ nome: 'cultivar', rotulo: 'Nome da cultivar', tipo: 'texto', obrigatorio: true, max: 80, ajuda: 'Ex.: Soja, Milho, Trigo. Único. Sementes e safras já gravadas guardam o nome da época.' }];
    if (c) campos.push({ nome: 'situacao', rotulo: 'Situação', tipo: 'lista', obrigatorio: true, opcoes: SIT });
    const inicial = c ? { cultivar: c.cultivar, situacao: c.situacao } : {};
    Tela.formulario({
      alvo: $('telaCultivares'), titulo: c ? 'Editar a cultivar ' + c.cultivar : 'Nova cultivar', campos, valores: inicial,
      validar(v) { const igual = D.cultivares.find((x) => (!c || x.id_cultivar !== c.id_cultivar) && chave(x.cultivar) === chave(v.cultivar)); return igual ? ['Já existe a cultivar "' + igual.cultivar + '".'] : []; },
      resumo(v, m) { return c ? m.map((x) => (x.nome === 'cultivar' ? 'Nome' : 'Situação') + ': "' + inicial[x.nome] + '" → "' + v[x.nome] + '"') : ['Nova cultivar "' + v.cultivar + '"']; },
      async gravar(v) {
        const dados = c ? { id_cultivar: c.id_cultivar } : { id_cultivar: regras.novoId('CUL'), cultivar: v.cultivar };
        if (c) { if (v.cultivar !== c.cultivar) dados.cultivar = v.cultivar; if (v.situacao !== c.situacao) dados.situacao = v.situacao; }
        const r = await Tela.gravar([{ tipo: c ? 'editar_cultivar' : 'cadastrar_cultivar', dados }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        return ['Gravado: cultivar "' + v.cultivar + '" ' + (c ? 'atualizada.' : 'cadastrada.'), 'Fica registrado na auditoria.'];
      },
      aoFechar: () => carregarCultivares()
    });
  }
  function formularioCodigo(k) {
    const cults = D.cultivares.filter((c) => c.situacao === 'Ativa' || (k && c.id_cultivar === k.id_cultivar)).sort((a, b) => ordNome(a.cultivar, b.cultivar)).map((c) => ({ valor: c.id_cultivar, rotulo: c.cultivar }));
    const campos = [{ nome: 'id_cultivar', rotulo: 'Cultivar do código', tipo: 'lista', obrigatorio: true, opcoes: cults }, { nome: 'codigo', rotulo: 'Código do fabricante', tipo: 'texto', obrigatorio: true, max: 60, ajuda: 'Ex.: XB970. Único dentro da cultivar.' },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'texto longo', max: 2000 }];
    if (k) campos.push({ nome: 'situacao', rotulo: 'Situação', tipo: 'lista', obrigatorio: true, opcoes: SIT });
    const inicial = k ? { id_cultivar: k.id_cultivar, codigo: k.codigo, observacoes: k.observacoes || '', situacao: k.situacao } : {};
    const f = Tela.formulario({
      alvo: $('telaCultivares'), titulo: k ? 'Editar o código ' + k.codigo : 'Novo código', campos, valores: inicial,
      validar(v) {
        const e = [], igual = D.codigos.find((x) => (!k || x.id_codigo !== k.id_codigo) && x.id_cultivar === v.id_cultivar && chave(x.codigo) === chave(v.codigo));
        if (igual) e.push('Esta cultivar já tem o código "' + igual.codigo + '".');
        return e;
      },
      resumo(v, m) {
        const nome = (id) => (D.cultivares.find((c) => c.id_cultivar === id) || {}).cultivar;
        return k ? m.map((x) => x.rotulo + ': "' + (vz(inicial[x.nome]) === null ? '(vazio)' : inicial[x.nome]) + '" → "' + (vz(v[x.nome]) === null ? '(vazio)' : v[x.nome]) + '"') : ['Novo código "' + v.codigo + '" da cultivar ' + nome(v.id_cultivar)];
      },
      async gravar(v) {
        let dados;
        if (!k) dados = { id_codigo: regras.novoId('CVR'), id_cultivar: v.id_cultivar, codigo: v.codigo, observacoes: v.observacoes };
        else { dados = { id_codigo: k.id_codigo }; ['codigo', 'observacoes', 'situacao'].forEach((x) => { if (vz(v[x]) !== vz(inicial[x])) dados[x] = v[x]; }); }
        const r = await Tela.gravar([{ tipo: k ? 'editar_codigo' : 'cadastrar_codigo', dados }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        return ['Gravado: código "' + v.codigo + '" ' + (k ? 'atualizado.' : 'cadastrado.'), 'Fica registrado na auditoria.'];
      },
      aoFechar: () => carregarCultivares()
    });
    if (k) f.ents.id_cultivar.ent.disabled = true; // o código fica na cultivar onde nasceu
  }

  raiz.TelaSementes = { carregarSementes, carregarCultivares };
})(window);
