// Tela A5 (Fase A): Safras com partes. Lista de safras -> "Abrir safra" / editar as partes de uma safra ABERTA / encerrar com motivo.
// Cada parte: cultivar, semente (opcional; só semente com tratamento aceito), hectares OU proporção (%), dose opcional. As partes precisam
// somar 100% e os hectares da área (o app mostra a soma enquanto se digita; o comando confere de novo antes de gravar).
// Comandos de regras.js: abrir_safra, editar_safra, encerrar_safra. Nada é apagado. Área Inativa não abre safra. Nomes na tela, nunca IDs.
(function (raiz) {
  'use strict';
  const Tela = raiz.Tela;
  const chamar = (acao, dados) => raiz.appFazenda.chamar(acao, dados);
  async function lerTudo(tabela) {
    const r = await chamar('ler', { tabela, limite: 100000 });
    return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
  }
  const $ = (id) => document.getElementById(id);
  const el = (tag, txt, cls) => Tela.el(tag, txt, cls);
  const num = (n) => Formato.num(n); // so para mostrar (milhar com ponto, D-081)
  const numC = (n) => Formato.campo(n); // para preencher campo de digitar (sem milhar)
  const ordNome = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  let regras = null;
  const D = { areas: [], safras: [], partes: [], produtos: [], sementes: [], medidas: [], cultivares: [] };

  // M-1: semente aceita ou cultivar criada depois que a tela abriu: reler antes de abrir o formulario (sem F5)
  async function atualizarCatalogos() {
    D.produtos = await lerTudo('produtos'); D.sementes = await lerTudo('sementes'); D.cultivares = await lerTudo('cultivares'); D.medidas = await lerTudo('medidas');
  }
  async function carregarSafras() {
    const alvo = $('telaSafras');
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try {
      regras = regras || await import('./regras.js');
      D.areas = await lerTudo('areas'); D.safras = await lerTudo('safras'); D.partes = await lerTudo('safra_cultivos'); D.produtos = await lerTudo('produtos');
      D.sementes = await lerTudo('sementes'); D.medidas = await lerTudo('medidas'); D.cultivares = await lerTudo('cultivares');
    } catch (e) {
      const sem = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      alvo.appendChild(el('p', sem ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler as safras: ' + Tela.erroSimples(e), 'sub')); return;
    }
    const nova = el('button', '+ Abrir safra'); nova.type = 'button'; nova.onclick = async () => { try { await atualizarCatalogos(); } catch (e) { /* segue com o que tem */ } formularioSafra(null); };
    const lista = el('div');
    alvo.appendChild(nova); alvo.appendChild(lista);
    const area = (id) => D.areas.find((a) => a.id_area === id) || { nome: '?', hectares: 0 };
    const itens = D.safras.slice().sort((a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'Aberta' ? -1 : 1) || ordNome(area(a.id_area).nome, area(b.id_area).nome) || ordNome(b.safra, a.safra)).map((s) => {
      const n = D.partes.filter((p) => p.id_safra === s.id_safra).length;
      return { safra: s, talhao: area(s.id_area).nome, partes: n, hectares: area(s.id_area).hectares };
    });
    const unicos = (f) => [...new Set(itens.map(f))].sort(ordNome).map((v) => ({ valor: v, rotulo: String(v) }));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar safra por talhão, ano, cultivar...', vazio: 'Nenhuma safra ainda. Toque em "+ Abrir safra".',
      aoEscolher: async (it) => { if (it.safra.situacao !== 'Aberta') return detalheSafra(it.safra); try { await atualizarCatalogos(); } catch (e) { /* segue */ } formularioSafra(it.safra); },
      colunas: [{ chave: 'talhao', rotulo: 'Talhão', nome: true, valor: (it) => it.talhao }, { chave: 'safra', rotulo: 'Safra', valor: (it) => it.safra.safra },
        { chave: 'cultura', rotulo: 'Cultura / cultivar', valor: (it) => it.safra.cultivar }, { chave: 'partes', rotulo: 'Partes', tipo: 'num', valor: (it) => it.partes },
        { chave: 'hectares', rotulo: 'Hectares', tipo: 'num', valor: (it) => it.hectares, texto: (it) => num(it.hectares) + ' ha' }, { chave: 'situacao', rotulo: 'Situação', valor: (it) => it.safra.situacao }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: unicos((it) => it.safra.situacao), teste: (it, v) => it.safra.situacao === v },
        { id: 'safra', rotulo: 'Safra', opcoes: unicos((it) => it.safra.safra), teste: (it, v) => String(it.safra.safra) === v },
        { id: 'talhao', rotulo: 'Talhão', opcoes: unicos((it) => it.talhao), teste: (it, v) => it.talhao === v }] });
  }

  function detalheSafra(s) {
    const alvo = $('telaSafras'); alvo.innerHTML = '';
    const a = D.areas.find((x) => x.id_area === s.id_area) || { nome: '?' };
    alvo.appendChild(el('h3', 'Safra ' + s.safra + ' - ' + a.nome));
    Tela.mensagem(alvo, 'info', ['Esta safra está encerrada.', 'Safra encerrada não muda (nada é apagado). Para plantar de novo nesta área, abra outra safra.']);
    const ul = el('ul', undefined, 'lista');
    D.partes.filter((p) => p.id_safra === s.id_safra).sort((x, y) => x.ordem - y.ordem).forEach((p) => {
      const sem = D.produtos.find((x) => x.id_produto === p.id_produto);
      const li = el('li'), d = el('div', undefined, 'item'); d.appendChild(el('b', 'Parte ' + p.ordem + ': ' + p.cultivar));
      d.appendChild(el('span', num(p.hectares) + ' ha | ' + num(p.proporcao) + '%' + (sem ? ' | semente ' + sem.nome : '') + (p.dose ? ' | dose ' + num(p.dose) + ' ' + p.unidade_dose : '')));
      li.appendChild(d); ul.appendChild(li);
    });
    alvo.appendChild(ul);
    const v = el('button', 'Voltar', 'sec'); v.type = 'button'; v.onclick = () => carregarSafras(); alvo.appendChild(v);
  }

  // Grava e mostra o resultado na própria tela (mesmo cuidado de Tela.formulario: cópia de segurança, erro em português)
  async function gravarAqui(zona, comandos, linhasOk, voltar, semCopia) {
    try {
      Tela.semCopiaProxima = semCopia || null;
      const r = await Tela.gravar(comandos);
      zona.innerHTML = '';
      Tela.mensagem(zona, 'ok', r.resultados[0].repetido ? 'Isto já estava gravado; nada mudou.' : linhasOk);
      const b = el('button', 'Voltar', 'sec'); b.type = 'button'; b.onclick = voltar; zona.appendChild(b); b.focus();
      return true;
    } catch (e) {
      zona.innerHTML = '';
      if (e && e.codigo === 'COPIA_FALHOU') {
        Tela.mensagem(zona, 'erro', Tela.mensagemFalhaCopia(e.erroCopia || e));
        const sem = el('button', 'Gravar mesmo assim, sem cópia hoje', 'sec'); sem.type = 'button';
        sem.onclick = async () => {
          sem.remove();
          if (await Tela.confirmar(zona, ['Gravar SEM cópia de segurança hoje?', 'A escolha fica registrada no histórico; a próxima gravação tenta a cópia de novo.'], 'Sim, gravar sem cópia')) await gravarAqui(zona, comandos, linhasOk, voltar, String(e.erroCopia || e.message || 'falha'));
          else zona.appendChild(sem);
        };
        zona.appendChild(sem);
      } else Tela.mensagem(zona, 'erro', ['Não foi gravado.', Tela.erroSimples(e)]);
      return false;
    } finally { Tela.semCopiaProxima = null; }
  }

  // sf = safra Aberta existente (editar) ou null (abrir)
  function formularioSafra(sf) {
    const alvo = $('telaSafras'); alvo.innerHTML = '';
    const form = el('form', undefined, 'form'); form.noValidate = true;
    const areaDe = (id) => D.areas.find((a) => a.id_area === id);
    const abertas = new Set(D.safras.filter((s) => s.situacao === 'Aberta').map((s) => s.id_area));
    form.appendChild(el('h3', sf ? 'Editar as partes da safra ' + sf.safra + ' - ' + (areaDe(sf.id_area) || {}).nome : 'Abrir safra'));
    const campo = (rotulo, ent, ajuda) => { const w = el('div', undefined, 'campo'); const l = el('label', rotulo); const id = 'sf_' + Math.random().toString(36).slice(2, 8); l.htmlFor = id; ent.id = id; w.appendChild(l); w.appendChild(ent); if (ajuda) w.appendChild(el('small', ajuda)); form.appendChild(w); return ent; };
    // área, ano, número
    const selArea = el('select');
    let entAno, entNum;
    if (!sf) {
      selArea.appendChild(new Option('escolha...', ''));
      D.areas.filter((a) => a.situacao === 'Ativa' && !abertas.has(a.id_area)).sort((a, b) => ordNome(a.nome, b.nome)).forEach((a) => selArea.appendChild(new Option(a.nome + ' (' + num(a.hectares) + ' ha)', a.id_area)));
      campo('Área *', selArea, 'Só aparecem áreas ativas, sem safra aberta (uma safra aberta por área).');
      const hoje = new Date().getFullYear();
      entAno = campo('Ano *', el('input')); entAno.inputMode = 'numeric'; entAno.value = String(hoje);
      entNum = campo('Número da safra no ano *', el('input'), '1 = primeira safra do ano, 2 = segunda (safrinha)...'); entNum.inputMode = 'numeric'; entNum.value = '1';
    } else { const a0 = areaDe(sf.id_area); selArea.appendChild(new Option(a0 ? a0.nome : '?', sf.id_area)); selArea.value = sf.id_area; }
    const area = () => areaDe(selArea.value);

    // partes
    const sementesOk = D.produtos.filter((p) => p.tipo === 'Semente' && p.situacao === 'Ativo').filter((p) => (D.sementes.find((s) => s.id_produto === p.id_produto) || {}).situacao_tratamento === 'Aceito').sort((a, b) => ordNome(a.nome, b.nome));
    const dosesHa = regras.medidasParaEscolha(D.medidas, 'Dose').filter((m) => m.por === 'ha');
    form.appendChild(el('h4', 'Partes da área *'));
    form.appendChild(el('small', 'Digite os hectares OU a proporção (%) de cada parte. A soma tem que fechar 100% e a área toda. Semente: só com tratamento aceito (Cadastros > Sementes).'));
    const dl = el('datalist'); dl.id = 'sfCultivares'; D.cultivares.filter((c) => c.situacao === 'Ativa').forEach((c) => dl.appendChild(new Option(c.cultivar)));
    form.appendChild(dl);
    const caixa = el('div', undefined, 'partes'); form.appendChild(caixa);
    const soma = el('p', '', 'sub'); soma.setAttribute('role', 'status'); form.appendChild(soma);
    const linhas = [];
    function lerLinha(l) {
      const t = (e) => e.value.trim(), n = (e) => (t(e) ? Tela.lerNumero(t(e)) : null);
      return { id_cultivo: l.id_cultivo, cultivar: t(l.cultivar), id_produto: l.sem.value || null, hectares: n(l.ha), proporcao: n(l.pr), dose: n(l.dose), unidade_dose: l.un.value || null };
    }
    function recalcular() {
      const a = area();
      if (!a) { soma.textContent = 'Escolha a área para ver a soma.'; return; }
      const ls = linhas.map(lerLinha), bruto = ls.map((x) => ({ hectares: Number.isNaN(x.hectares) ? null : x.hectares, proporcao: Number.isNaN(x.proporcao) ? null : x.proporcao }));
      const c = regras.calcularPartes(a.hectares, bruto);
      const ha = c.reduce((s, x) => s + (x.hectares || 0), 0), pc = c.reduce((s, x) => s + (x.proporcao || 0), 0);
      const fecha = Math.abs(ha - a.hectares) <= Math.max(0.01, a.hectares * 0.0001) && Math.abs(pc - 100) <= 0.01;
      soma.textContent = 'Soma: ' + num(Number(ha.toFixed(4))) + ' ha de ' + num(a.hectares) + ' ha (' + num(Number(pc.toFixed(4))) + '% de 100%)' + (fecha ? ' - fecha certo.' : ' - ainda não fecha.');
      soma.className = fecha ? 'ok' : 'sub';
      linhas.forEach((l, i) => { l.calc.textContent = c[i].hectares !== null ? '= ' + num(c[i].hectares) + ' ha (' + num(c[i].proporcao) + '%)' : ''; });
    }
    function renumerar() { linhas.forEach((l, i) => { l.titulo.textContent = 'Parte ' + (i + 1); l.tira.hidden = linhas.length < 2; }); }
    function novaLinha(p) {
      const box = el('div', undefined, 'parte'), l = { id_cultivo: p && p.id_cultivo };
      l.titulo = el('b', ''); l.tira = el('button', 'Tirar esta parte', 'sec'); l.tira.type = 'button';
      const topo = el('div'); topo.appendChild(l.titulo); topo.appendChild(l.tira); box.appendChild(topo);
      const c = (rot, ent, ajuda) => { const w = el('div', undefined, 'campo'); const lb = el('label', rot); const id = 'pt_' + Math.random().toString(36).slice(2, 8); lb.htmlFor = id; ent.id = id; w.appendChild(lb); w.appendChild(ent); if (ajuda) w.appendChild(el('small', ajuda)); box.appendChild(w); return ent; };
      l.cultivar = c('Cultivar', el('input')); l.cultivar.setAttribute('list', 'sfCultivares'); l.cultivar.maxLength = 80;
      l.sem = c('Semente (opcional)', el('select'));
      l.sem.appendChild(new Option('(sem semente definida)', ''));
      const ids = new Set(sementesOk.map((x) => x.id_produto));
      const extra = p && p.id_produto && !ids.has(p.id_produto) ? D.produtos.find((x) => x.id_produto === p.id_produto) : null;
      (extra ? [extra].concat(sementesOk) : sementesOk).forEach((x) => l.sem.appendChild(new Option(x.nome + ((D.sementes.find((s) => s.id_produto === x.id_produto) || {}).cultivar ? ' - ' + D.sementes.find((s) => s.id_produto === x.id_produto).cultivar : ''), x.id_produto)));
      l.sem.onchange = () => { const s = D.sementes.find((x) => x.id_produto === l.sem.value); if (s && !l.cultivar.value.trim()) l.cultivar.value = s.cultivar; };
      l.ha = c('Hectares', el('input')); l.ha.inputMode = 'decimal';
      l.pr = c('ou Proporção (%)', el('input')); l.pr.inputMode = 'decimal';
      l.calc = el('small', ''); box.appendChild(l.calc);
      l.dose = c('Dose por ha (opcional)', el('input')); l.dose.inputMode = 'decimal';
      l.un = c('Unidade da dose', el('select')); l.un.appendChild(new Option('(nenhuma)', '')); dosesHa.forEach((m) => l.un.appendChild(new Option(m.sigla + ' - ' + m.nome, m.sigla)));
      if (p) { l.cultivar.value = p.cultivar || ''; l.sem.value = p.id_produto || ''; l.ha.value = p.hectares !== null && p.hectares !== undefined ? numC(p.hectares) : ''; l.dose.value = p.dose ? numC(p.dose) : ''; l.un.value = p.unidade_dose || ''; }
      l.tira.onclick = () => { linhas.splice(linhas.indexOf(l), 1); box.remove(); renumerar(); recalcular(); };
      box.addEventListener('input', recalcular); box.addEventListener('change', recalcular);
      linhas.push(l); caixa.appendChild(box); renumerar(); recalcular();
    }
    if (sf) D.partes.filter((p) => p.id_safra === sf.id_safra).sort((a, b) => a.ordem - b.ordem).forEach(novaLinha); else { novaLinha(); novaLinha(); }
    const mais = el('button', '+ Adicionar parte', 'sec'); mais.type = 'button'; mais.onclick = () => novaLinha(); form.appendChild(mais);
    selArea.addEventListener('change', recalcular);
    let motivo = null;
    if (sf) motivo = campo('Motivo da mudança', el('input'), 'Opcional. Fica na auditoria. Parte já usada em ficha não pode ser tirada (pode mudar).');

    const zona = el('div'), salvar = el('button', 'Salvar'), cancelar = el('button', 'Cancelar', 'sec');
    salvar.type = 'submit'; cancelar.type = 'button';
    form.appendChild(salvar); form.appendChild(cancelar);
    let enc = null;
    if (sf) { enc = el('button', 'Encerrar esta safra', 'sec'); enc.type = 'button'; form.appendChild(enc); }
    form.appendChild(zona); alvo.appendChild(form);
    const voltar = () => carregarSafras();
    cancelar.onclick = voltar;
    let ocupado = false;
    const travar = (x) => { ocupado = x; salvar.disabled = x; cancelar.disabled = x; if (enc) enc.disabled = x; };

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (ocupado) return;
      zona.innerHTML = '';
      const a = area(), erros = [];
      if (!a) erros.push('Escolha a área.');
      let ano = null, numero = null;
      if (!sf) {
        ano = Number(entAno.value.trim()); numero = Number(entNum.value.trim());
        if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) erros.push('Ano: digite um número como 2026.');
        if (!Number.isInteger(numero) || numero < 1 || numero > 99) erros.push('Número da safra: digite 1, 2...');
      }
      const ls = linhas.map(lerLinha);
      if (!ls.length) erros.push('Informe pelo menos uma parte.');
      ls.forEach((x, i) => {
        const q = 'Parte ' + (i + 1) + ': ';
        if (!x.cultivar && !x.id_produto) erros.push(q + 'falta a cultivar (ou escolha uma semente).');
        if (Number.isNaN(x.hectares) || Number.isNaN(x.proporcao) || Number.isNaN(x.dose)) erros.push(q + 'digite só números (ex.: 12,5).');
        else if (x.hectares === null && x.proporcao === null) erros.push(q + 'digite os hectares ou a proporção (%).');
        else if (x.hectares !== null && x.proporcao !== null && a && Math.abs(x.hectares / a.hectares * 100 - x.proporcao) > 0.01) erros.push(q + 'hectares e proporção não combinam. Preencha só um dos dois.');
        if ((x.dose === null) !== !x.unidade_dose) erros.push(q + 'dose e unidade da dose andam juntas.');
      });
      if (!erros.length) {
        const c = regras.calcularPartes(a.hectares, ls.map((x) => ({ hectares: x.hectares, proporcao: x.proporcao })));
        erros.push(...regras.avaliarSafra({ safra: sf ? sf.safra : ano + '-' + numero, areaNome: a.nome, areaHa: a.hectares, partes: c }));
      }
      if (!erros.length && !sf) { const ja = D.safras.find((s) => s.id_area === a.id_area && s.safra === ano + '-' + numero); if (ja) erros.push('A área "' + a.nome + '" já teve a safra ' + ja.safra + '. Use outro número.'); }
      if (erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para gravar:'].concat(erros)); return; }
      const c = regras.calcularPartes(a.hectares, ls.map((x) => ({ hectares: x.hectares, proporcao: x.proporcao })));
      const partes = ls.map((x, i) => {
        const o = { cultivar: x.cultivar, hectares: x.hectares !== null ? x.hectares : c[i].hectares };
        if (x.proporcao !== null && x.hectares === null) { delete o.hectares; o.proporcao = x.proporcao; }
        if (x.id_cultivo) o.id_cultivo = x.id_cultivo; // parte nova: sem ID, a regra cria (A-1)
        if (x.id_produto) o.id_produto = x.id_produto;
        if (x.dose !== null) { o.dose = x.dose; o.unidade_dose = x.unidade_dose; }
        return o;
      });
      const resumo = ls.map((x, i) => 'Parte ' + (i + 1) + ': ' + (x.cultivar || (D.sementes.find((s) => s.id_produto === x.id_produto) || {}).cultivar) + ' - ' + num(c[i].hectares) + ' ha (' + num(c[i].proporcao) + '%)'
        + (x.id_produto ? ' - semente ' + (D.produtos.find((p) => p.id_produto === x.id_produto) || {}).nome : '') + (x.dose !== null ? ' - dose ' + num(x.dose) + ' ' + x.unidade_dose : ''));
      const linhasConf = (sf ? ['Safra ' + sf.safra + ' de ' + a.nome + ': novas partes (a lista inteira é trocada)'] : ['Nova safra ' + ano + '-' + numero + ' da área ' + a.nome + ' (' + num(a.hectares) + ' ha)']).concat(resumo, ['As partes somam 100% e ' + num(a.hectares) + ' ha.']);
      travar(true);
      if (!await Tela.confirmar(zona, linhasConf)) { travar(false); return; }
      const dados = sf ? { id_safra: sf.id_safra, partes } : { id_area: a.id_area, ano, numero, id_safra: regras.novoId('SAF'), partes };
      if (motivo && motivo.value.trim()) dados.motivo = motivo.value.trim();
      const ok = await gravarAqui(zona, [{ tipo: sf ? 'editar_safra' : 'abrir_safra', dados }], [sf ? 'Gravado: partes da safra ' + sf.safra + ' atualizadas.' : 'Gravado: safra ' + ano + '-' + numero + ' aberta para ' + a.nome + '.', partes.length + (partes.length === 1 ? ' parte' : ' partes') + ', somando ' + num(a.hectares) + ' ha.', 'Fica registrado na auditoria.'], voltar);
      if (ok) { form.querySelectorAll('input,select,button').forEach((x) => { if (!zona.contains(x)) x.hidden = true; }); } else travar(false);
    };

    if (enc) enc.onclick = () => {
      zona.innerHTML = '';
      const box = el('div', undefined, 'confirmar'), m = el('input'); m.placeholder = 'Motivo do encerramento (obrigatório)'; m.maxLength = 200; m.setAttribute('aria-label', 'Motivo do encerramento');
      box.appendChild(el('b', 'Encerrar a safra ' + sf.safra + '?')); box.appendChild(el('p', 'A safra encerrada não pode mais ser editada, e a área fica livre para abrir outra. Nada é apagado.', 'sub'));
      box.appendChild(m);
      const ok = el('button', 'Encerrar a safra'), nao = el('button', 'Voltar', 'sec'); ok.type = 'button'; nao.type = 'button';
      nao.onclick = () => { zona.innerHTML = ''; };
      ok.onclick = async () => {
        if (!m.value.trim()) { Tela.mensagem(box, 'erro', ['Diga o motivo do encerramento.']); return; }
        travar(true); zona.innerHTML = '';
        const feito = await gravarAqui(zona, [{ tipo: 'encerrar_safra', dados: { id_safra: sf.id_safra, motivo: m.value.trim() } }], ['Gravado: safra ' + sf.safra + ' encerrada.', 'A área já pode abrir outra safra.', 'Fica registrado na auditoria.'], voltar);
        if (feito) form.querySelectorAll('input,select,button').forEach((x) => { if (!zona.contains(x)) x.hidden = true; }); else travar(false);
      };
      box.appendChild(ok); box.appendChild(nao); zona.appendChild(box); m.focus();
    };
  }

  raiz.TelaSafras = { carregarSafras };
})(window);
