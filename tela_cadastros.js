// Telas de cadastro da Fase A (roteiro: um arquivo por fase). A1 = Áreas, A4 = Medidas, A2 = Produtos. Usa SO o padrão de tela.js (D-059):
// lista com busca -> Nova/Editar no formulário -> "Confira antes de gravar" -> Tela.gravar (comandos cadastrar_area /
// editar_area de regras.js) -> mensagem final. Nada é apagado: inativar troca a situação (R5, R12). Dado do usuário aparece
// exatamente como foi gravado (D-060); nomes na tela, nunca IDs (R2).
(function (raiz) {
  'use strict';
  const Tela = raiz.Tela;
  const chamar = (acao, dados) => raiz.appFazenda.chamar(acao, dados);
  async function lerTudo(tabela) {
    const r = await chamar('ler', { tabela, limite: 100000 });
    return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
  }
  const chave = (t) => Tela.semAcento(t).replace(/\s+/g, ''); // mesma comparação de regras.js (chaveNome)
  const ha = (n) => Formato.ha(n); // so para mostrar (milhar com ponto, D-081)
  const $ = (id) => document.getElementById(id);

  let areas = [], abertas = {}; // abertas: id_area -> [safras Abertas]
  async function carregarAreas() {
    const alvo = $('telaAreas');
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try { areas = await lerTudo('areas'); const sf = await lerTudo('safras'); abertas = {}; sf.filter((s) => s.situacao === 'Aberta').forEach((s) => { (abertas[s.id_area] = abertas[s.id_area] || []).push(s); }); }
    catch (e) {
      const semBanco = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      const p = Tela.el('p', semBanco ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler as áreas: ' + Tela.erroSimples(e), 'sub');
      alvo.appendChild(p); return;
    }
    const nova = Tela.el('button', '+ Nova área'); nova.type = 'button'; nova.onclick = () => formulario(null);
    const lista = Tela.el('div');
    alvo.appendChild(nova); alvo.appendChild(lista);
    const itens = areas.slice().sort((a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'Ativa' ? -1 : 1) || String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true }));
    const safraDe = (a) => (abertas[a.id_area] || []).map((s) => s.safra + ' · ' + s.cultivar).join(', ');
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar talhão por nome, fazenda, safra...', vazio: 'Nenhuma área cadastrada ainda. Toque em "+ Nova área".', aoEscolher: (a) => formulario(a),
      colunas: [{ chave: 'nome', rotulo: 'Talhão', nome: true, valor: (a) => a.nome }, { chave: 'fazenda', rotulo: 'Fazenda', valor: (a) => a.fazenda },
        { chave: 'hectares', rotulo: 'Hectares', tipo: 'num', valor: (a) => a.hectares, texto: (a) => num(a.hectares) + ' ha' },
        { chave: 'safra', rotulo: 'Safra / cultura atual', valor: safraDe }, { chave: 'situacao', rotulo: 'Situação', valor: (a) => a.situacao }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'Ativa', rotulo: 'Ativa' }, { valor: 'Inativa', rotulo: 'Inativa' }], teste: (a, v) => a.situacao === v },
        { id: 'safra', rotulo: 'Safra', opcoes: [{ valor: 'com', rotulo: 'Com safra aberta' }, { valor: 'sem', rotulo: 'Sem safra aberta' }], teste: (a, v) => ((abertas[a.id_area] || []).length > 0) === (v === 'com') }] });
  }

  function fazendaMaisUsada() {
    const n = {}; areas.forEach((a) => { n[a.fazenda] = (n[a.fazenda] || 0) + 1; });
    return Object.keys(n).sort((x, y) => n[y] - n[x])[0] || '';
  }

  // a = área existente (editar) ou null (nova)
  function formulario(a) {
    const alvo = $('telaAreas');
    const sAbertas = a ? (abertas[a.id_area] || []) : [];
    const campos = [
      { nome: 'nome', rotulo: 'Nome da área', tipo: 'texto', obrigatorio: true, max: 80, ajuda: 'Único: não pode repetir outro nome, nem com outra maiúscula, acento ou espaço.' },
      { nome: 'fazenda', rotulo: 'Fazenda', tipo: 'texto', obrigatorio: true, max: 80 },
      { nome: 'hectares', rotulo: 'Hectares', tipo: 'numero', obrigatorio: true, ajuda: 'Ex.: 12,5' + (sAbertas.length ? '. Esta área tem safra aberta: se mudar, as partes da safra são recalculadas na mesma proporção.' : '') },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'texto longo', max: 2000 }
    ];
    if (a) {
      campos.splice(3, 0, { nome: 'situacao', rotulo: 'Situação', tipo: 'lista', obrigatorio: true, opcoes: [{ valor: 'Ativa', rotulo: 'Ativa' }, { valor: 'Inativa', rotulo: 'Inativa (sai das operações novas; nada é apagado)' }] });
      campos.push({ nome: 'motivo', rotulo: 'Motivo da mudança', tipo: 'texto', max: 200, ajuda: 'Obrigatório se mudar os hectares. Fica na auditoria.' });
    }
    const inicial = a ? { nome: a.nome, fazenda: a.fazenda, hectares: a.hectares, situacao: a.situacao, observacoes: a.observacoes || '', motivo: '' } : { fazenda: fazendaMaisUsada() };
    const mudou = (v, k) => (k === 'hectares' ? v.hectares !== a.hectares : (v[k] || null) !== (a[k] === null || a[k] === undefined || a[k] === '' ? null : a[k]));
    Tela.formulario({
      alvo, titulo: a ? 'Editar a área ' + a.nome : 'Nova área', campos, valores: inicial,
      validar(v) {
        const e = [];
        if (v.hectares !== null && !(v.hectares > 0)) e.push('Hectares precisa ser maior que zero.');
        if (v.nome) { const igual = areas.find((x) => (!a || x.id_area !== a.id_area) && chave(x.nome) === chave(v.nome)); if (igual) e.push('Já existe uma área chamada "' + igual.nome + '" (fazenda ' + igual.fazenda + '). Use um nome diferente.'); }
        if (a) {
          if (!['nome', 'fazenda', 'hectares', 'situacao', 'observacoes'].some((k) => mudou(v, k))) e.push('Nada mudou além do motivo: não há o que gravar.');
          if (mudou(v, 'hectares') && !v.motivo) e.push('Diga o motivo da correção dos hectares.');
          if (mudou(v, 'situacao') && v.situacao === 'Inativa' && sAbertas.length) e.push('Esta área tem a safra ' + sAbertas.map((s) => s.safra).join(', ') + ' aberta: encerre a safra antes de inativar.');
        }
        return e;
      },
      resumo(v, mudancas) {
        if (!a) return ['Nova área "' + v.nome + '"', 'Fazenda: "' + v.fazenda + '"', 'Hectares: ' + ha(v.hectares)].concat(v.observacoes ? ['Observações: "' + v.observacoes + '"'] : []);
        const rot = { nome: 'Nome', fazenda: 'Fazenda', hectares: 'Hectares', situacao: 'Situação', observacoes: 'Observações', motivo: 'Motivo' };
        const txt = (k, x) => (x === null || x === undefined || x === '' ? '(vazio)' : k === 'hectares' ? ha(x) : '"' + x + '"');
        const l = mudancas.filter((c) => c.nome !== 'motivo').map((c) => rot[c.nome] + ': ' + txt(c.nome, inicial[c.nome]) + ' → ' + txt(c.nome, v[c.nome]));
        if (v.motivo) l.push('Motivo: "' + v.motivo + '"');
        if (mudou(v, 'hectares') && sAbertas.length) l.push('A safra ' + sAbertas.map((s) => s.safra).join(', ') + ' está aberta: as partes serão recalculadas na mesma proporção, para somar ' + ha(v.hectares) + '. Fichas já emitidas não mudam.');
        if (mudou(v, 'situacao') && v.situacao === 'Inativa') l.push('A área não será apagada: só deixa de aparecer em safra, ficha e execução novas.');
        return l;
      },
      async gravar(v) {
        let dados;
        if (!a) dados = { fazenda: v.fazenda, nome: v.nome, hectares: v.hectares, observacoes: v.observacoes };
        else {
          dados = { id_area: a.id_area };
          ['nome', 'fazenda', 'hectares', 'situacao', 'observacoes'].forEach((k) => { if (mudou(v, k)) dados[k] = v[k]; });
          if (v.motivo) dados.motivo = v.motivo;
        }
        const r = await Tela.gravar([{ tipo: a ? 'editar_area' : 'cadastrar_area', dados }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        const fim = [a ? 'Gravado: área "' + v.nome + '" atualizada.' : 'Gravado: área "' + v.nome + '" cadastrada (' + v.fazenda + ', ' + ha(v.hectares) + ').'];
        if (a && mudou(v, 'situacao')) fim.push(v.situacao === 'Inativa' ? 'A área agora está Inativa (não foi apagada).' : 'A área voltou a ficar Ativa.');
        if (a && mudou(v, 'hectares') && sAbertas.length) fim.push('As partes da safra ' + sAbertas.map((s) => s.safra).join(', ') + ' foram recalculadas para ' + ha(v.hectares) + '.');
        fim.push('Fica registrado na auditoria.');
        return fim;
      },
      aoFechar: () => carregarAreas()
    });
  }

  // ---------- A4: Medidas (comandos cadastrar_medida / editar_medida; D-019, D-057, D-062) ----------
  // Medida já usada: sigla, tipo, grandeza, fator e "por" ficam travados na tela (e o comando também recusa); a tela oferece
  // "Inativar esta e criar outra", que grava a nova e inativa a velha num comando só (cadastrar_medida com substitui).
  let regras = null, medidas = [], usosPorId = {};
  const num = (n) => Formato.num(n);
  const REF = { Massa: 'kg', Volume: 'L', Sementes: 'sementes', Unidade: 'un' };
  const textoFator = (m) => (m.tipo === 'Dose'
    ? num(m.fator) + ' ' + (REF[m.grandeza] || '') + ' por ' + num(m.quantidade_por) + ' ' + m.por
    : '1 ' + m.sigla + ' = ' + num(m.fator) + ' ' + (REF[m.grandeza] || ''));
  async function carregarMedidas() {
    const alvo = $('telaMedidas');
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try {
      regras = regras || await import('./regras.js');
      medidas = await lerTudo('medidas');
      // usos de cada sigla (mesma lista de regras.js), para travar na tela o que o comando recusaria
      const tabelas = {};
      for (const [t] of regras.USOS_MEDIDA) tabelas[t] = await lerTudo(t);
      const ler = (t, onde) => (tabelas[t] || []).filter((l) => Object.keys(onde).every((k) => l[k] === onde[k]));
      usosPorId = {};
      medidas.forEach((m) => { usosPorId[m.id_medida] = regras.usosDaMedida(m, ler, medidas); }); // casa sigla, caixa e apelido (A1)
    } catch (e) {
      const semBanco = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      alvo.appendChild(Tela.el('p', semBanco ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler as medidas: ' + Tela.erroSimples(e), 'sub'));
      return;
    }
    const nova = Tela.el('button', '+ Nova medida'); nova.type = 'button'; nova.onclick = () => formularioMedida(null);
    const lista = Tela.el('div');
    alvo.appendChild(nova); alvo.appendChild(lista);
    const itens = medidas.slice().sort((a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'Ativa' ? -1 : 1) || (a.tipo === b.tipo ? 0 : a.tipo === 'Quantidade' ? -1 : 1) || String(a.sigla).localeCompare(String(b.sigla), 'pt-BR', { numeric: true }))
      .map((m) => ({ medida: m, usada: (usosPorId[m.id_medida] || []).length > 0 }));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar medida por sigla, nome, apelido...', vazio: 'Nenhuma medida cadastrada ainda. Toque em "+ Nova medida".', aoEscolher: (it) => formularioMedida(it.medida),
      colunas: [{ chave: 'sigla', rotulo: 'Sigla', nome: true, valor: (it) => it.medida.sigla }, { chave: 'nome', rotulo: 'Nome', valor: (it) => it.medida.nome },
        { chave: 'tipo', rotulo: 'Tipo', valor: (it) => it.medida.tipo }, { chave: 'grandeza', rotulo: 'Grandeza', valor: (it) => it.medida.grandeza },
        { chave: 'fator', rotulo: 'Fator', valor: (it) => it.medida.fator, texto: (it) => textoFator(it.medida) },
        { chave: 'situacao', rotulo: 'Situação', valor: (it) => it.medida.situacao + (it.usada ? ' · já usada' : '') }, { chave: 'apelidos', rotulo: 'Apelidos', valor: (it) => it.medida.apelidos }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'Ativa', rotulo: 'Ativa' }, { valor: 'Inativa', rotulo: 'Inativa' }], teste: (it, v) => it.medida.situacao === v },
        { id: 'tipo', rotulo: 'Tipo', opcoes: [{ valor: 'Quantidade', rotulo: 'Quantidade' }, { valor: 'Dose', rotulo: 'Dose' }], teste: (it, v) => it.medida.tipo === v },
        { id: 'grandeza', rotulo: 'Grandeza', opcoes: [...new Set(itens.map((it) => it.medida.grandeza))].sort().map((g) => ({ valor: g, rotulo: String(g) })), teste: (it, v) => it.medida.grandeza === v },
        { id: 'uso', rotulo: 'Uso', opcoes: [{ valor: 'usada', rotulo: 'Já usada' }, { valor: 'livre', rotulo: 'Ainda não usada' }], teste: (it, v) => it.usada === (v === 'usada') }] });
  }

  const opcoes = (l) => l.map((x) => ({ valor: x, rotulo: x }));
  // m = medida existente (editar) ou null (nova); base = valores iniciais da nova; velha = medida que esta substitui
  function formularioMedida(m, base, velha) {
    const alvo = $('telaMedidas');
    const usos = m ? (usosPorId[m.id_medida] || []) : [];
    const travar = usos.length > 0;
    const campos = [
      { nome: 'sigla', rotulo: 'Sigla', tipo: 'texto', obrigatorio: true, max: 30, ajuda: 'Como aparece nas listas (ex.: kg, sc 60 kg, mL/ha). Única: não pode repetir sigla ou apelido de outra medida.' },
      { nome: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true, max: 80 },
      { nome: 'tipo', rotulo: 'Tipo', tipo: 'lista', obrigatorio: true, opcoes: [{ valor: 'Quantidade', rotulo: 'Quantidade (estoque e lançamentos)' }, { valor: 'Dose', rotulo: 'Dose (aplicação e tratamento)' }] },
      { nome: 'grandeza', rotulo: 'Grandeza (o que mede)', tipo: 'lista', obrigatorio: true, opcoes: [{ valor: 'Massa', rotulo: 'Massa (kg)' }, { valor: 'Volume', rotulo: 'Volume (L)' }, { valor: 'Sementes', rotulo: 'Sementes' }, { valor: 'Unidade', rotulo: 'Unidade (un)' }] },
      { nome: 'fator', rotulo: 'Fator', tipo: 'numero', obrigatorio: true, ajuda: 'Quantidade: quantos kg, L, sementes ou un há em 1 desta medida (sc 60 kg = 60; mL = 0,001). Dose: quanto de kg, L ou sementes vai em cada "quantidade por" (mL/ha = 0,001).' },
      { nome: 'por', rotulo: 'Por (só dose)', tipo: 'lista', opcoes: opcoes(['ha', 'kg de semente', 'sementes']), ajuda: 'Obrigatório na dose; vazio na quantidade.' },
      { nome: 'quantidade_por', rotulo: 'Quantidade por (só dose)', tipo: 'numero', ajuda: 'Ex.: 1 (ha), 100 (kg de semente), 60000 (sementes).' },
      { nome: 'apelidos', rotulo: 'Apelidos', tipo: 'texto', max: 200, ajuda: 'Outros nomes aceitos, separados por ";" (ex.: l; litro). Também únicos.' },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'texto longo', max: 2000 }
    ];
    if (m) campos.splice(8, 0, { nome: 'situacao', rotulo: 'Situação', tipo: 'lista', obrigatorio: true, opcoes: [{ valor: 'Ativa', rotulo: 'Ativa' }, { valor: 'Inativa', rotulo: 'Inativa (sai das listas de escolha; nada é apagado)' }] });
    const TRAV = ['sigla', 'tipo', 'grandeza', 'fator', 'por', 'quantidade_por'];
    const ini = m || base || { tipo: 'Quantidade' };
    const inicial = {};
    campos.forEach((c) => { inicial[c.nome] = ini[c.nome] === null || ini[c.nome] === undefined ? '' : ini[c.nome]; });
    const vz = (x) => (x === null || x === undefined || x === '' ? null : x);
    const mudou = (v, k) => vz(v[k]) !== vz(m[k]);
    const outras = () => medidas.filter((x) => !m || x.id_medida !== m.id_medida);
    const dona = (t) => outras().find((x) => chave(x.sigla) === chave(t) || regras.listaApelidos(x.apelidos).some((a) => chave(a) === chave(t)));
    const f = Tela.formulario({
      alvo, titulo: m ? 'Editar a medida ' + m.sigla : velha ? 'Nova medida no lugar de ' + velha.sigla : 'Nova medida', campos, valores: inicial,
      validar(v) {
        const e = [];
        if (v.fator !== null && !(v.fator > 0)) e.push('O fator precisa ser maior que zero.');
        if (v.tipo === 'Dose' && !v.por) e.push('Medida de dose precisa dizer "por" o quê (ha, kg de semente ou sementes).');
        if (v.tipo === 'Dose' && !(v.quantidade_por > 0)) e.push('Medida de dose precisa da quantidade por, maior que zero.');
        if (v.tipo === 'Quantidade' && (v.por || v.quantidade_por !== null)) e.push('Medida de quantidade não tem "por" nem quantidade por: deixe esses campos vazios.');
        if (v.sigla) { const d = dona(v.sigla); if (d) e.push('Já existe a medida "' + d.sigla + '" (' + d.nome + ') com essa sigla ou apelido. Use outra sigla.'); }
        regras.listaApelidos(v.apelidos).forEach((a) => { if (chave(a) === chave(v.sigla || '')) return; const d = dona(a); if (d) e.push('O apelido "' + a + '" já é da medida "' + d.sigla + '". Tire esse apelido.'); });
        if (m && travar) { const t = TRAV.filter((k) => mudou(v, k)); if (t.length) e.push('Esta medida já foi usada: sigla, tipo, grandeza, fator e "por" não mudam. Use "Inativar esta e criar outra".'); }
        return e;
      },
      resumo(v, mudancas) {
        const rot = {}; campos.forEach((c) => { rot[c.nome] = c.rotulo.replace(/ \(.*\)$/, ''); });
        const txt = (k, x) => (x === null || x === undefined || x === '' ? '(vazio)' : typeof x === 'number' ? num(x) : '"' + x + '"');
        if (!m) {
          const l = ['Nova medida "' + v.sigla + '" (' + v.nome + ')', v.tipo + ', ' + v.grandeza + ': ' + textoFator(v)];
          if (v.apelidos) l.push('Apelidos: "' + v.apelidos + '"');
          if (velha) l.push('A medida "' + velha.sigla + '" fica Inativa (não é apagada; o histórico continua com ela).');
          return l;
        }
        const l = mudancas.map((c) => rot[c.nome] + ': ' + txt(c.nome, inicial[c.nome]) + ' → ' + txt(c.nome, v[c.nome]));
        if (mudou(v, 'situacao') && v.situacao === 'Inativa') l.push('A medida não será apagada: só sai das listas de escolha. O que já foi gravado com ela continua igual.');
        return l;
      },
      async gravar(v) {
        const dados = {};
        if (!m) {
          ['sigla', 'nome', 'tipo', 'grandeza', 'fator', 'apelidos', 'observacoes'].forEach((k) => { dados[k] = v[k]; });
          if (v.tipo === 'Dose') { dados.por = v.por; dados.quantidade_por = v.quantidade_por; }
          dados.id_medida = regras.novoId('MED');
          if (velha) dados.substitui = velha.id_medida;
        } else {
          dados.id_medida = m.id_medida;
          campos.forEach((c) => { if (mudou(v, c.nome)) dados[c.nome] = v[c.nome]; });
          if (v.tipo === 'Quantidade') { delete dados.por; delete dados.quantidade_por; }
        }
        const r = await Tela.gravar([{ tipo: m ? 'editar_medida' : 'cadastrar_medida', dados }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        const fim = [m ? 'Gravado: medida "' + v.sigla + '" atualizada.' : 'Gravado: medida "' + v.sigla + '" cadastrada.'];
        if (velha) fim.push('A medida "' + velha.sigla + '" agora está Inativa (não foi apagada).');
        if (m && mudou(v, 'situacao')) fim.push(v.situacao === 'Inativa' ? 'A medida agora está Inativa (não foi apagada).' : 'A medida voltou a ficar Ativa.');
        fim.push('Fica registrado na auditoria.');
        return fim;
      },
      aoFechar: () => { carregarMedidas(); carregarProdutos(); } // a lista de unidades do produto acompanha
    });
    if (m && travar) {
      TRAV.forEach((k) => { if (f.ents[k]) f.ents[k].ent.disabled = true; });
      const aviso = Tela.el('div', undefined, 'msg info');
      aviso.appendChild(Tela.el('b', 'Esta medida já foi usada (' + usos.map((u) => u.texto).join(', ') + ').'));
      aviso.appendChild(Tela.el('div', 'Sigla, tipo, grandeza, fator e "por" não mudam, para não alterar contas já feitas. Nome, apelidos, situação e observações podem mudar.'));
      const subst = Tela.el('button', 'Inativar esta e criar outra', 'sec'); subst.type = 'button';
      subst.onclick = () => formularioMedida(null, Object.assign({}, m, { sigla: '', apelidos: '', observacoes: '' }), m);
      aviso.appendChild(subst);
      f.form.insertBefore(aviso, f.form.children[1]);
    }
  }

  // ---------- A2: Produtos (comandos cadastrar_produto / editar_produto; D-013, D-015, C8, C9) ----------
  // Unidade base só de medida Quantidade ATIVA (medidasParaEscolha). Produto já usado: unidade travada; saldo inicial travado
  // se houver movimento/ficha/receita... (o comando também recusa). Grupos e princípios: lista separada por ";" com botões dos
  // que já existem; nome novo vira grupo/princípio novo na mesma gravação. Produto Tipo Semente só aparece (fase A3).
  let produtos = [], grupos = [], principios = [], usosProduto = {};
  async function carregarProdutos() {
    const alvo = $('telaProdutos');
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try {
      regras = regras || await import('./regras.js');
      produtos = await lerTudo('produtos'); medidas = await lerTudo('medidas');
      grupos = await lerTudo('grupos'); principios = await lerTudo('principios_ativos');
      const tabelas = { produto_grupos: await lerTudo('produto_grupos'), produto_principios: await lerTudo('produto_principios') };
      for (const [t] of regras.USOS_PRODUTO) tabelas[t] = await lerTudo(t);
      const ler = (t, onde) => (tabelas[t] || []).filter((l) => Object.keys(onde).every((k) => l[k] === onde[k]));
      usosProduto = {};
      produtos.forEach((p) => { usosProduto[p.id_produto] = regras.usosDoProduto(p, ler); });
      lerVinc = ler;
    } catch (e) {
      const semBanco = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      alvo.appendChild(Tela.el('p', semBanco ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler os produtos: ' + Tela.erroSimples(e), 'sub'));
      return;
    }
    const novo = Tela.el('button', '+ Novo produto'); novo.type = 'button'; novo.onclick = () => formularioProduto(null);
    const lista = Tela.el('div');
    alvo.appendChild(novo); alvo.appendChild(lista);
    const itens = produtos.slice().sort((a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'Ativo' ? -1 : 1) || String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true }));
    const gruposDe = (p) => listaPV(p.grupo);
    const abaixo = (p) => p.estoque_minimo !== null && p.estoque_minimo !== undefined && Number(p.saldo_atual) < Number(p.estoque_minimo);
    const testeEstoque = (p, v) => (v === 'abaixo' ? abaixo(p) : v === 'zero' ? !(Number(p.saldo_atual) > 0) : Number(p.saldo_atual) > 0);
    const nomesGrupo = [...new Set(itens.reduce((t, p) => t.concat(gruposDe(p)), []))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar produto por nome, grupo, princípio...', vazio: 'Nenhum produto cadastrado ainda. Toque em "+ Novo produto".', aoEscolher: (p) => formularioProduto(p),
      colunas: [{ chave: 'nome', rotulo: 'Produto', nome: true, valor: (p) => p.nome }, { chave: 'grupo', rotulo: 'Grupo', valor: (p) => p.grupo },
        { chave: 'principio', rotulo: 'Princípio ativo', valor: (p) => p.principios_ativos }, { chave: 'unidade', rotulo: 'Unidade', valor: (p) => p.unidade_base },
        { chave: 'saldo', rotulo: 'Saldo atual', tipo: 'num', valor: (p) => p.saldo_atual, texto: (p) => num(p.saldo_atual) },
        { chave: 'minimo', rotulo: 'Estoque mínimo', tipo: 'num', valor: (p) => p.estoque_minimo, texto: (p) => num(p.estoque_minimo) },
        { chave: 'situacao', rotulo: 'Situação', valor: (p) => p.situacao }],
      filtros: [{ id: 'grupo', rotulo: 'Grupo', opcoes: nomesGrupo.map((g) => ({ valor: g, rotulo: g })), teste: (p, v) => gruposDe(p).some((g) => g === v) },
        { id: 'situacao', rotulo: 'Situação', opcoes: [{ valor: 'Ativo', rotulo: 'Ativo' }, { valor: 'Inativo', rotulo: 'Inativo' }], teste: (p, v) => p.situacao === v },
        { id: 'minimo', rotulo: 'Estoque', opcoes: [{ valor: 'abaixo', rotulo: 'Abaixo do mínimo' }, { valor: 'zero', rotulo: 'Sem saldo' }, { valor: 'com', rotulo: 'Com saldo' }], teste: testeEstoque }] });
  }
  let lerVinc = () => [];
  const nomesVinc = (idp, def, cat) => lerVinc(def.rel, { id_produto: idp }).map((l) => (cat.find((c) => c[def.id] === l[def.id]) || {}).nome).filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const listaPV = (t) => String(t || '').split(';').map((x) => x.trim()).filter(Boolean);

  // Botões "toque para incluir" embaixo do campo de grupos/princípios (liga e desliga o nome no texto do campo)
  function botoesCatalogo(ent, catalogo, rotulo) {
    if (!ent || !catalogo.length) return;
    const box = Tela.el('div', undefined, 'chips');
    box.appendChild(Tela.el('small', rotulo + ' (toque para incluir ou tirar):'));
    const desenhar = () => {
      [...box.querySelectorAll('button')].forEach((b) => b.remove());
      const atuais = listaPV(ent.value).map(chave);
      catalogo.slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')).forEach((c) => {
        const tem = atuais.includes(chave(c.nome));
        const b = Tela.el('button', (tem ? '✓ ' : '+ ') + c.nome, tem ? 'chip on' : 'chip'); b.type = 'button';
        b.setAttribute('aria-pressed', tem ? 'true' : 'false');
        b.onclick = () => {
          const l = listaPV(ent.value);
          ent.value = (tem ? l.filter((x) => chave(x) !== chave(c.nome)) : l.concat([c.nome])).join('; ');
          desenhar();
        };
        box.appendChild(b);
      });
    };
    ent.addEventListener('input', desenhar);
    ent.parentNode.insertBefore(box, ent.nextSibling);
    desenhar();
  }

  // p = produto existente (editar) ou null (novo)
  function formularioProduto(p) {
    const alvo = $('telaProdutos');
    if (p && p.tipo === 'Semente') {
      alvo.innerHTML = '';
      Tela.mensagem(alvo, 'info', ['"' + p.nome + '" é uma semente.', 'Semente é cadastrada e editada na aba Sementes, que ainda não existe no app (fase A3). Aqui ela só aparece na lista.']);
      const v = Tela.el('button', 'Voltar', 'sec'); v.type = 'button'; v.onclick = () => carregarProdutos(); alvo.appendChild(v);
      return;
    }
    const usos = p ? (usosProduto[p.id_produto] || []) : [];
    const travaUn = usos.length > 0, travaSaldo = usos.some((u) => u.tabela !== 'saldo_inicial');
    const RP = regras.RELACOES_PRODUTO;
    const unidades = regras.medidasParaEscolha(medidas, 'Quantidade').map((m) => ({ valor: m.sigla, rotulo: m.sigla + ' - ' + m.nome }));
    if (p && !unidades.some((u) => u.valor === p.unidade_base)) unidades.unshift({ valor: p.unidade_base, rotulo: p.unidade_base + ' (atual; fora da lista de medidas ativas)' });
    const campos = [
      { nome: 'nome', rotulo: 'Nome comercial', tipo: 'texto', obrigatorio: true, max: 120, ajuda: 'Único: não pode repetir outro nome, nem com outra maiúscula, acento ou espaço.' },
      { nome: 'unidade_base', rotulo: 'Unidade do estoque', tipo: 'lista', obrigatorio: true, opcoes: unidades, ajuda: 'Só medidas de quantidade ativas (aba Medidas). Depois que o produto tiver saldo, movimento ou ficha, a unidade não muda.' },
      { nome: 'saldo_inicial', rotulo: 'Saldo inicial', tipo: 'numero', min: 0, ajuda: 'Quanto havia no estoque ao começar, na unidade acima. Depois do primeiro movimento fica travado (corrija com ajuste de estoque).' },
      { nome: 'estoque_minimo', rotulo: 'Estoque mínimo', tipo: 'numero', min: 0, ajuda: 'Opcional: para avisar quando o saldo ficar baixo.' },
      { nome: 'grupos', rotulo: 'Grupos', tipo: 'texto', max: 500, ajuda: 'Separe por ";" (ex.: Herbicida; Dessecante). Nome que ainda não existe vira grupo novo.' },
      { nome: 'principios', rotulo: 'Princípios ativos', tipo: 'texto', max: 500, ajuda: 'Separe por ";". Nome que ainda não existe vira princípio novo.' },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'texto longo', max: 2000 }
    ];
    if (p) {
      campos.splice(6, 0, { nome: 'situacao', rotulo: 'Situação', tipo: 'lista', obrigatorio: true, opcoes: [{ valor: 'Ativo', rotulo: 'Ativo' }, { valor: 'Inativo', rotulo: 'Inativo (sai das operações novas; nada é apagado)' }] });
      campos.push({ nome: 'motivo', rotulo: 'Motivo da mudança', tipo: 'texto', max: 200, ajuda: 'Obrigatório se mudar o saldo inicial. Fica na auditoria.' });
    }
    const inicial = p ? { nome: p.nome, unidade_base: p.unidade_base, saldo_inicial: p.saldo_inicial, estoque_minimo: p.estoque_minimo === null ? '' : p.estoque_minimo,
      grupos: nomesVinc(p.id_produto, RP.grupos, grupos).join('; '), principios: nomesVinc(p.id_produto, RP.principios, principios).join('; '),
      situacao: p.situacao, observacoes: p.observacoes || '', motivo: '' } : { saldo_inicial: 0 };
    const vz = (x) => (x === null || x === undefined || x === '' ? null : x);
    // texto como vai ficar gravado: nome do catalogo quando ja existe ("glifosato" digitado -> "Glifosato"), mesma rotina do comando (C8)
    const derivado = (k, x) => { const cat = k === 'grupos' ? grupos : principios; return regras.textoDosVinculos(listaPV(x).map((n) => (cat.find((c) => chave(c.nome) === chave(n)) || { nome: n }).nome)); };
    const mudouLista = (v, k) => derivado(k, v[k]) !== derivado(k, inicial[k]);
    const mudou = (v, k) => (k === 'grupos' || k === 'principios' ? mudouLista(v, k) : vz(v[k]) !== vz(inicial[k]));
    const novosNomes = (v, k, cat) => listaPV(v[k]).filter((n) => !cat.some((c) => chave(c.nome) === chave(n)));
    const f = Tela.formulario({
      alvo, titulo: p ? 'Editar o produto ' + p.nome : 'Novo produto', campos, valores: inicial,
      validar(v) {
        const e = [];
        if (v.nome) { const igual = produtos.find((x) => (!p || x.id_produto !== p.id_produto) && chave(x.nome) === chave(v.nome)); if (igual) e.push('Já existe um produto chamado "' + igual.nome + '"' + (igual.situacao === 'Ativo' ? '' : ' (inativo)') + '. Use um nome diferente.'); }
        if (p && travaUn && mudou(v, 'unidade_base')) e.push('A unidade não muda: o produto já tem ' + usos.map((u) => u.texto).join(', ') + '.');
        if (p && travaSaldo && mudou(v, 'saldo_inicial')) e.push('O saldo inicial está travado: o produto já tem ' + usos.filter((u) => u.tabela !== 'saldo_inicial').map((u) => u.texto).join(', ') + '.');
        if (p && mudou(v, 'saldo_inicial') && !v.motivo) e.push('Diga o motivo da correção do saldo inicial.');
        ['grupos', 'principios'].forEach((k) => listaPV(v[k]).forEach((n) => { if (n.length > 80) e.push('"' + n.slice(0, 20) + '..." passa de 80 letras.'); }));
        if (p && !['nome', 'unidade_base', 'saldo_inicial', 'estoque_minimo', 'grupos', 'principios', 'situacao', 'observacoes'].some((k) => mudou(v, k))) e.push('Nada mudou além do motivo: não há o que gravar.');
        return e;
      },
      resumo(v, mudancas) {
        const ng = novosNomes(v, 'grupos', grupos), np = novosNomes(v, 'principios', principios);
        const extras = [];
        if (ng.length) extras.push('Grupo novo (será criado): ' + ng.map((x) => '"' + x + '"').join(', '));
        if (np.length) extras.push('Princípio ativo novo (será criado): ' + np.map((x) => '"' + x + '"').join(', '));
        if (!p) {
          return ['Novo produto "' + v.nome + '"', 'Unidade do estoque: ' + v.unidade_base, 'Saldo inicial: ' + num(v.saldo_inicial || 0) + ' ' + v.unidade_base]
            .concat(v.estoque_minimo !== null ? ['Estoque mínimo: ' + num(v.estoque_minimo)] : [], v.grupos ? ['Grupos: ' + derivado('grupos', v.grupos)] : [],
              v.principios ? ['Princípios ativos: ' + derivado('principios', v.principios)] : [], extras);
        }
        const rot = {}; campos.forEach((c) => { rot[c.nome] = c.rotulo; });
        const txt = (k, x) => (vz(x) === null ? '(vazio)' : typeof x === 'number' ? num(x) : k === 'grupos' || k === 'principios' ? '"' + derivado(k, x) + '"' : '"' + x + '"');
        const l = campos.filter((c) => c.nome !== 'motivo' && mudou(v, c.nome)).map((c) => rot[c.nome] + ': ' + txt(c.nome, inicial[c.nome]) + ' → ' + txt(c.nome, v[c.nome]));
        if (v.motivo) l.push('Motivo: "' + v.motivo + '"');
        if (mudou(v, 'situacao') && v.situacao === 'Inativo') l.push('O produto não será apagado: só deixa de aparecer em ficha, lançamento e safra novos. O saldo e o histórico continuam.');
        return l.concat(extras);
      },
      async gravar(v) {
        const vinc = (k, def, cat) => listaPV(v[k]).map((n) => { const c = cat.find((x) => chave(x.nome) === chave(n)); return { nome: n, [def.id]: c ? c[def.id] : regras.novoId(def.prefixo) }; });
        let dados;
        if (!p) {
          dados = { id_produto: regras.novoId('PRO'), nome: v.nome, unidade_base: v.unidade_base, saldo_inicial: v.saldo_inicial || 0, estoque_minimo: v.estoque_minimo,
            observacoes: v.observacoes, grupos: vinc('grupos', RP.grupos, grupos), principios: vinc('principios', RP.principios, principios) };
        } else {
          dados = { id_produto: p.id_produto };
          ['nome', 'unidade_base', 'saldo_inicial', 'estoque_minimo', 'situacao', 'observacoes'].forEach((k) => { if (mudou(v, k)) dados[k] = v[k]; });
          if (mudou(v, 'grupos')) dados.grupos = vinc('grupos', RP.grupos, grupos);
          if (mudou(v, 'principios')) dados.principios = vinc('principios', RP.principios, principios);
          if (v.motivo) dados.motivo = v.motivo;
        }
        const r = await Tela.gravar([{ tipo: p ? 'editar_produto' : 'cadastrar_produto', dados }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        const fim = [p ? 'Gravado: produto "' + v.nome + '" atualizado.' : 'Gravado: produto "' + v.nome + '" cadastrado (' + num(v.saldo_inicial || 0) + ' ' + v.unidade_base + ').'];
        const ng = novosNomes(v, 'grupos', grupos), np = novosNomes(v, 'principios', principios);
        if (ng.length || np.length) fim.push('Criado também: ' + ng.map((x) => 'grupo "' + x + '"').concat(np.map((x) => 'princípio "' + x + '"')).join(', ') + '.');
        if (p && mudou(v, 'situacao')) fim.push(v.situacao === 'Inativo' ? 'O produto agora está Inativo (não foi apagado).' : 'O produto voltou a ficar Ativo.');
        fim.push('Fica registrado na auditoria.');
        return fim;
      },
      aoFechar: () => carregarProdutos()
    });
    botoesCatalogo(f.ents.grupos && f.ents.grupos.ent, grupos, 'Grupos já cadastrados');
    botoesCatalogo(f.ents.principios && f.ents.principios.ent, principios, 'Princípios já cadastrados');
    if (p && (travaUn || travaSaldo)) {
      if (travaUn && f.ents.unidade_base) f.ents.unidade_base.ent.disabled = true;
      if (travaSaldo && f.ents.saldo_inicial) f.ents.saldo_inicial.ent.disabled = true;
      const aviso = Tela.el('div', undefined, 'msg info');
      aviso.appendChild(Tela.el('b', 'Este produto já tem ' + usos.map((u) => u.texto).join(', ') + '.'));
      aviso.appendChild(Tela.el('div', 'A unidade' + (travaSaldo ? ' e o saldo inicial não mudam' : ' não muda') + ', para não alterar o estoque já registrado. Nome, grupos, princípios, mínimo, situação e observações podem mudar.'));
      f.form.insertBefore(aviso, f.form.children[1]);
    }
  }

  raiz.TelaCadastros = { carregarAreas, carregarMedidas, carregarProdutos };
})(window);
