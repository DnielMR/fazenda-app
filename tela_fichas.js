// Tela B + D1 (Fase B): Emitir ficha de recomendacao, PDF e Consulta de fichas (lista com busca + detalhe).
// Padrao tela.js: lista -> formulario -> "Confira antes de gravar" -> mensagem final. Comandos de regras.js: emitir_ficha, registrar_pdf_ficha,
// ajustar_observacao_ficha. Uma area por ficha (R3). Emitir NAO baixa estoque (R6): so a execucao (fase C). A ficha emitida e um retrato
// (snapshot, R7): a tela so MOSTRA o que esta nas tabelas aplicacao_*; nunca recalcula a partir do cadastro. Nomes na tela, nunca IDs (D-060).
// PDF (D-075): impressao do navegador ("Salvar como PDF"); o app guarda o nome/versao do PDF (pdf_versao). Sem e-mail.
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
  const agoraLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 19); };
  const ordNome = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  const TABELAS = ['aplicacoes', 'aplicacao_areas', 'aplicacao_itens', 'aplicacao_saidas', 'areas', 'safras', 'safra_cultivos', 'produtos', 'sementes', 'medidas', 'grupos', 'produto_grupos', 'principios_ativos', 'produto_principios'];
  let regras = null, T = {};

  async function lerTudo(tabela) {
    const r = await chamar('ler', { tabela, limite: 100000 });
    return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
  }
  async function recarregar() { regras = regras || await import('./regras.js'); for (const t of TABELAS) T[t] = await lerTudo(t); }
  // leitura sincrona para as regras (so igualdade), igual a fabricaLer de escrita.js, mas sobre o que a tela ja leu
  const ler = (tabela, onde) => (T[tabela] || []).filter((r) => Object.keys(onde || {}).every((k) => r[k] === onde[k]));
  const nomeProduto = (id) => (T.produtos.find((p) => p.id_produto === id) || { nome: '?' }).nome;

  // Grava e mostra o resultado na propria tela (mesmo cuidado do Tela.formulario: copia de seguranca, erro em portugues)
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
        const sem = el('button', 'Gravar mesmo assim, sem cópia hoje', 'sec'); sem.type = 'button';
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

  // ---------- Lista (D1, t20) ----------
  async function carregar() {
    const alvo = $('telaFichas');
    if (!alvo || !raiz.appFazenda) return;
    alvo.innerHTML = '';
    try { await recarregar(); } catch (e) {
      const sem = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
      alvo.appendChild(el('p', sem ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler as fichas: ' + Tela.erroSimples(e), 'sub')); return;
    }
    const nova = el('button', '+ Emitir ficha'); nova.type = 'button'; nova.onclick = () => formularioEmitir();
    const lista = el('div');
    alvo.appendChild(nova); alvo.appendChild(lista);
    const areasDa = {}, haDa = {};
    T.aplicacao_areas.forEach((a) => { (areasDa[a.id_aplicacao] = areasDa[a.id_aplicacao] || []).push(a.area_nome + (a.parte ? ' (' + a.parte + ')' : '')); haDa[a.id_aplicacao] = (haDa[a.id_aplicacao] || 0) + (Number(a.hectares) || 0); });
    const itens = T.aplicacoes.slice().sort((a, b) => b.numero - a.numero).map((f) => {
      const ars = (areasDa[f.id_aplicacao] || []).join(', ') || 'sem área';
      const prods = T.aplicacao_itens.filter((i) => i.id_aplicacao === f.id_aplicacao).map((i) => i.produto_nome).join(', ');
      return { ficha: f, talhao: ars, produtos: prods, hectares: haDa[f.id_aplicacao] === undefined ? null : Math.round(haDa[f.id_aplicacao] * 1e4) / 1e4 };
    });
    const unicos = (f) => [...new Set(itens.map(f))].sort(ordNome).map((v) => ({ valor: v, rotulo: String(v) }));
    Tela.tabela({ alvo: lista, itens, rotuloBusca: 'Buscar ficha por número, área, safra, produto, situação...', vazio: 'Nenhuma ficha ainda. Toque em "+ Emitir ficha".', aoEscolher: (it) => detalhe(it.ficha), ordemInicial: { chave: 'numero', dir: -1 },
      colunas: [{ chave: 'numero', rotulo: 'Ficha', tipo: 'num', nome: true, valor: (it) => it.ficha.numero, texto: (it) => Tela.numeroFicha(it.ficha.numero) }, { chave: 'talhao', rotulo: 'Talhão', valor: (it) => it.talhao },
        { chave: 'safra', rotulo: 'Safra', valor: (it) => it.ficha.safra }, { chave: 'data', rotulo: 'Emitida', valor: (it) => it.ficha.data_emissao, texto: (it) => dataBr(it.ficha.data_emissao) },
        { chave: 'prevista', rotulo: 'Prevista', valor: (it) => it.ficha.data_prevista, texto: (it) => dataBr(it.ficha.data_prevista) }, { chave: 'produtos', rotulo: 'Produtos', valor: (it) => it.produtos },
        { chave: 'hectares', rotulo: 'Hectares', tipo: 'num', valor: (it) => it.hectares, texto: (it) => (it.hectares === null ? '' : num(it.hectares) + ' ha') }, { chave: 'situacao', rotulo: 'Situação', valor: (it) => it.ficha.situacao }],
      filtros: [{ id: 'situacao', rotulo: 'Situação', opcoes: unicos((it) => it.ficha.situacao), teste: (it, v) => it.ficha.situacao === v },
        { id: 'safra', rotulo: 'Safra', opcoes: unicos((it) => it.ficha.safra), teste: (it, v) => String(it.ficha.safra) === v },
        { id: 'talhao', rotulo: 'Talhão', opcoes: unicos((it) => it.talhao), teste: (it, v) => it.talhao === v }] });
  }

  // ---------- Detalhe (D1, t21): so o retrato gravado ----------
  function detalhe(f0, aviso) {
    const alvo = $('telaFichas'); alvo.innerHTML = '';
    const f = T.aplicacoes.find((x) => x.id_aplicacao === f0.id_aplicacao) || f0;
    const nome = 'Ficha ' + Tela.numeroFicha(f.numero);
    alvo.appendChild(el('h3', nome + ' - ' + f.situacao));
    if (aviso) alvo.appendChild(aviso);
    const ars = T.aplicacao_areas.filter((a) => a.id_aplicacao === f.id_aplicacao);
    const ul = el('ul', undefined, 'lista');
    const linha = (t, v) => { if (v === null || v === undefined || v === '') return; const li = el('li'), d = el('div', undefined, 'item'); d.appendChild(el('b', t)); d.appendChild(el('span', v)); li.appendChild(d); ul.appendChild(li); };
    ars.forEach((a) => linha('Área', a.area_nome + (a.parte ? ' (' + a.parte + ')' : '') + ' - ' + num(a.hectares) + ' ha'));
    linha('Safra e cultivar', f.safra + ' - ' + f.cultivar);
    linha('Fazenda', f.fazenda);
    linha('Emitida em', dataBr(f.data_emissao)); linha('Data prevista', dataBr(f.data_prevista));
    linha('Alvo', f.alvo); linha('Responsável técnico', f.responsavel_tecnico); linha('Observações', f.observacoes);
    linha('PDF', f.pdf_versao ? 'versão ' + f.pdf_versao + ' (' + f.caminho_pdf + ') em ' + dataBr(f.pdf_em) : 'ainda não gerado');
    alvo.appendChild(ul);
    alvo.appendChild(el('h3', 'Produtos e doses'));
    const sd = T.aplicacao_saidas.filter((s) => s.id_aplicacao === f.id_aplicacao).sort((a, b) => a.ordem - b.ordem);
    const ul2 = el('ul', undefined, 'lista');
    sd.forEach((s) => { const li = el('li'), d = el('div', undefined, 'item'); d.appendChild(el('b', s.codigo + ' - ' + s.produto_nome)); d.appendChild(el('span', num(s.dose) + ' ' + s.unidade_dose + ' x ' + num(s.hectares) + ' ha = ' + num(s.quantidade) + ' ' + s.unidade_quantidade + (s.grupo ? ' | ' + s.grupo : '') + ' | ' + s.situacao)); li.appendChild(d); ul2.appendChild(li); });
    alvo.appendChild(ul2);
    alvo.appendChild(el('p', 'O estoque só cai quando a execução for registrada.', 'sub'));
    const zona = el('div');
    const pdf = el('button', f.pdf_versao ? 'Gerar o PDF de novo' : 'Gerar PDF'); pdf.type = 'button'; pdf.onclick = () => gerarPdf(f, zona, () => detalhe(f));
    const obs = el('button', 'Editar observações', 'sec'); obs.type = 'button'; obs.onclick = () => editarObservacao(f);
    const volta = el('button', 'Voltar à lista', 'sec'); volta.type = 'button'; volta.onclick = () => carregar();
    [pdf, obs, volta, zona].forEach((x) => alvo.appendChild(x));
  }
  function editarObservacao(f) {
    const nome = 'ficha ' + Tela.numeroFicha(f.numero);
    Tela.formulario({
      alvo: $('telaFichas'), titulo: 'Observações da ' + nome,
      campos: [{ nome: 'observacoes', rotulo: 'Observações gerais', tipo: 'texto longo', max: 2000, ajuda: 'Só a observação muda; produtos, doses e hectares da ficha emitida não mudam.' }],
      valores: { observacoes: f.observacoes || '' },
      gravar: async (v) => {
        const r = await Tela.gravar([{ tipo: 'ajustar_observacao_ficha', dados: { id_aplicacao: f.id_aplicacao, observacoes: v.observacoes } }]);
        if (r.resultados[0].repetido) return 'Isto já estava gravado; nada mudou.';
        return ['Gravado: observações da ' + nome + '.', 'Fica registrado na auditoria.'];
      },
      aoFechar: async () => { try { await recarregar(); } catch (e) { /* segue */ } detalhe(f); }
    });
  }

  // ---------- PDF (impressao do navegador) ----------
  const esc = (t) => String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function htmlFicha(f) {
    const ars = T.aplicacao_areas.filter((a) => a.id_aplicacao === f.id_aplicacao);
    const sd = T.aplicacao_saidas.filter((s) => s.id_aplicacao === f.id_aplicacao).sort((a, b) => a.ordem - b.ordem);
    const it = (id) => T.aplicacao_itens.find((i) => i.id_item === id) || {};
    const dado = (r, v) => '<tr><th>' + esc(r) + '</th><td>' + esc(v) + '</td></tr>';
    return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha ' + esc(Tela.numeroFicha(f.numero)) + '</title><style>'
      + 'body{font:13px Arial,sans-serif;color:#111;margin:24px} h1{font-size:20px;margin:0 0 4px} h2{font-size:15px;margin:18px 0 6px} table{border-collapse:collapse;width:100%} '
      + 'th,td{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top} th{background:#eee;width:28%} table.p th{width:auto} .ass{margin-top:48px;display:flex;gap:40px} .ass div{flex:1;border-top:1px solid #000;padding-top:4px}'
      + '</style></head><body><h1>Ficha de recomendação nº ' + esc(Tela.numeroFicha(f.numero)) + '</h1><div>' + esc(f.fazenda) + ' - emitida em ' + esc(dataBr(f.data_emissao)) + '</div>'
      + '<h2>Dados da aplicação</h2><table>' + ars.map((a) => dado('Área', a.area_nome + (a.parte ? ' (' + a.parte + ')' : '') + ' - ' + num(a.hectares) + ' ha')).join('') + dado('Safra / cultivar', f.safra + ' - ' + f.cultivar)
      + dado('Data prevista', dataBr(f.data_prevista)) + dado('Alvo', f.alvo) + dado('Responsável técnico', f.responsavel_tecnico) + (f.observacoes ? dado('Observações', f.observacoes) : '') + '</table>'
      + '<h2>Produtos</h2><table class="p"><tr><th>Código</th><th>Produto</th><th>Grupo</th><th>Dose</th><th>Hectares</th><th>Quantidade total</th></tr>'
      + sd.map((s) => '<tr><td>' + esc(s.codigo) + '</td><td>' + esc(s.produto_nome) + '</td><td>' + esc(it(s.id_item).grupo || '') + '</td><td>' + esc(num(s.dose) + ' ' + s.unidade_dose) + '</td><td>' + esc(num(s.hectares)) + '</td><td>' + esc(num(s.quantidade) + ' ' + s.unidade_quantidade) + '</td></tr>').join('')
      + '</table><div class="ass"><div>Responsável técnico</div><div>Aplicador</div></div></body></html>';
  }
  function imprimir(html, nomeArquivo) {
    const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; fr.srcdoc = html;
    const titulo = document.title;
    fr.onload = () => { document.title = nomeArquivo; try { fr.contentWindow.focus(); fr.contentWindow.print(); } finally { setTimeout(() => { document.title = titulo; fr.remove(); }, 2000); } };
    document.body.appendChild(fr);
  }
  // Abre a impressao e, se a pessoa confirmar que salvou, guarda a versao do PDF na ficha. A ficha e o numero nao mudam (reimpressao).
  async function gerarPdf(f, zona, aoFim) {
    zona.innerHTML = '';
    const versao = (f.pdf_versao || 0) + 1, arq = 'Ficha_' + Tela.numeroFicha(f.numero) + '_v' + versao;
    imprimir(htmlFicha(f), arq);
    const ok = await Tela.confirmar(zona, ['Na janela que abriu, escolha "Salvar como PDF" e salve como ' + arq + '.pdf.', 'O PDF foi salvo?', 'Se sim, o app guarda "PDF versão ' + versao + '" nesta ficha (o número ' + Tela.numeroFicha(f.numero) + ' não muda).'], 'Sim, salvei o PDF');
    if (!ok) { zona.innerHTML = ''; return; }
    const feito = await gravarAqui(zona, [{ tipo: 'registrar_pdf_ficha', dados: { id_aplicacao: f.id_aplicacao, caminho_pdf: 'Fichas/' + arq + '.pdf', pdf_em: agoraLocal() } }], ['Gravado: PDF versão ' + versao + ' da ficha ' + Tela.numeroFicha(f.numero) + '.', 'Fica registrado na auditoria.']);
    if (feito) { try { await recarregar(); } catch (e) { /* segue */ } const b = el('button', 'Voltar', 'sec'); b.type = 'button'; b.onclick = () => aoFim(); zona.appendChild(b); b.focus(); }
  }

  // ---------- Emitir ficha (B, t02) ----------
  function formularioEmitir(inicial) {
    const alvo = $('telaFichas'); alvo.innerHTML = '';
    const ini = inicial || {};
    // so areas ativas com safra Aberta (R12, 769)
    const opcoesArea = T.areas.filter((a) => a.situacao === 'Ativa' && T.safras.some((s) => s.id_area === a.id_area && s.situacao === 'Aberta')).sort((a, b) => ordNome(a.nome, b.nome));
    const form = el('form', undefined, 'form'); form.noValidate = true;
    form.appendChild(el('h3', 'Emitir ficha de recomendação'));
    if (!opcoesArea.length) {
      Tela.mensagem(form, 'info', ['Nenhuma área com safra aberta.', 'Abra a safra da área (aba Safras) antes de emitir a ficha.']);
      const v = el('button', 'Voltar', 'sec'); v.type = 'button'; v.onclick = () => carregar(); form.appendChild(v); alvo.appendChild(form); return;
    }
    const campo = (rotulo, ent, ajuda) => { const w = el('div', undefined, 'campo'); w.appendChild(el('label', rotulo)); w.appendChild(ent); if (ajuda) w.appendChild(el('small', ajuda)); form.appendChild(w); return w; };
    const entrada = (valor, tipo) => { const i = el('input'); i.type = tipo || 'text'; i.value = valor || ''; if (tipo === 'text') i.inputMode = ''; return i; };
    const selArea = el('select'); selArea.appendChild(new Option('escolha...', ''));
    opcoesArea.forEach((a) => selArea.appendChild(new Option(a.nome + ' (' + num(a.hectares) + ' ha)', a.id_area)));
    campo('Área *', selArea, 'Uma ficha vale para uma área só. Só aparecem áreas ativas com safra aberta.');
    const selParte = el('select'); const wParte = campo('Parte da área *', selParte, 'A safra desta área tem mais de uma parte: escolha a parte da ficha.'); wParte.hidden = true;
    const ha = entrada('', 'text'); ha.inputMode = 'decimal'; const wHa = campo('Hectares a aplicar *', ha);
    const infoHa = wHa.appendChild(el('small', ''));
    const emissao = entrada(ini.data_emissao || hoje(), 'date'); campo('Data de emissão *', emissao);
    const prevista = entrada(ini.data_prevista || '', 'date'); campo('Data prevista da aplicação', prevista);
    const alvoTx = entrada(ini.alvo || ''); campo('Alvo (praga, doença, planta daninha...)', alvoTx);
    const resp = entrada(ini.responsavel_tecnico || ''); campo('Responsável técnico', resp);
    const obs = entrada(ini.observacoes || ''); campo('Observações', obs);
    // produtos e doses
    form.appendChild(el('h3', 'Produtos e doses'));
    const linhasDiv = el('div'); form.appendChild(linhasDiv);
    const unidades = regras.medidasParaEscolha(T.medidas, 'Dose').filter((m) => m.por === 'ha');
    const produtos = regras.produtosParaEscolha(T.produtos);
    const rows = [];
    function addLinha(v) {
      const w = el('div', undefined, 'campo');
      const sp = el('select'); sp.appendChild(new Option('produto...', '')); produtos.forEach((p) => sp.appendChild(new Option(p.nome + ' (' + p.unidade_base + ')', p.id_produto)));
      const dose = entrada(v && v.dose !== undefined ? numC(v.dose) : '', 'text'); dose.inputMode = 'decimal'; dose.placeholder = 'dose por hectare';
      const su = el('select'); su.appendChild(new Option('unidade da dose...', '')); unidades.forEach((u) => su.appendChild(new Option(u.sigla, u.sigla)));
      if (v) { sp.value = v.id_produto || ''; su.value = v.unidade_dose || ''; }
      const rm = el('button', 'Tirar este produto', 'sec'); rm.type = 'button';
      const r = { w, sp, dose, su }; rows.push(r);
      rm.onclick = () => { rows.splice(rows.indexOf(r), 1); w.remove(); };
      [sp, dose, su, rm].forEach((x) => w.appendChild(x)); linhasDiv.appendChild(w);
    }
    ((ini.itens && ini.itens.length) ? ini.itens : [null]).forEach(addLinha);
    const mais = el('button', 'Adicionar outro produto', 'sec'); mais.type = 'button'; mais.onclick = () => addLinha(null); form.appendChild(mais);
    const zona = el('div'), conf = el('button', 'Conferir'), canc = el('button', 'Cancelar', 'sec'); conf.type = 'submit'; canc.type = 'button';
    form.appendChild(conf); form.appendChild(canc); form.appendChild(zona); alvo.appendChild(form);
    canc.onclick = () => carregar();

    const limite = () => { // hectares da parte (ou da area)
      const a = T.areas.find((x) => x.id_area === selArea.value); if (!a) return null;
      const pt = T.safra_cultivos.find((p) => p.id_cultivo === selParte.value);
      return pt ? pt.hectares : a.hectares;
    };
    const ajustarHa = () => { const l = limite(); ha.value = l === null ? '' : numC(l); infoHa.textContent = l === null ? '' : 'No máximo ' + num(l) + ' ha.'; };
    selArea.onchange = () => {
      const s = T.safras.find((x) => x.id_area === selArea.value && x.situacao === 'Aberta');
      const partes = s ? T.safra_cultivos.filter((p) => p.id_safra === s.id_safra).sort((a, b) => a.ordem - b.ordem) : [];
      selParte.innerHTML = ''; selParte.appendChild(new Option('escolha...', ''));
      partes.forEach((p) => selParte.appendChild(new Option('Parte ' + p.ordem + ' - ' + p.cultivar + ' (' + num(p.hectares) + ' ha)', p.id_cultivo)));
      wParte.hidden = partes.length < 2; if (partes.length === 1) selParte.value = partes[0].id_cultivo;
      ajustarHa();
    };
    selParte.onchange = ajustarHa;
    if (ini.id_area) { selArea.value = ini.id_area; selArea.onchange(); if (ini.id_cultivo) { selParte.value = ini.id_cultivo; ajustarHa(); } }

    let ocupado = false;
    form.onsubmit = async (ev) => {
      ev.preventDefault(); if (ocupado) return;
      zona.innerHTML = '';
      const h = Tela.lerNumero(ha.value.trim());
      const dados = { id_area: selArea.value || null, id_cultivo: selParte.value || undefined, hectares: Number.isNaN(h) ? null : h, data_emissao: emissao.value, data_prevista: prevista.value || null,
        alvo: alvoTx.value.trim() || null, responsavel_tecnico: resp.value.trim() || null, observacoes: obs.value.trim() || null, itens: [] };
      const erros = [];
      if (!dados.id_area) erros.push('Escolha a área.');
      rows.forEach((r, i) => {
        const d = Tela.lerNumero(r.dose.value.trim());
        if (!r.sp.value && !r.dose.value.trim()) return; // linha vazia: ignora
        if (!r.sp.value) erros.push('Produto ' + (i + 1) + ': escolha o produto.');
        else if (Number.isNaN(d) || !(d > 0)) erros.push('"' + nomeProduto(r.sp.value) + '": digite a dose (só o número, ex.: 1,5).');
        else if (!r.su.value) erros.push('"' + nomeProduto(r.sp.value) + '": escolha a unidade da dose.');
        else dados.itens.push({ id_produto: r.sp.value, dose: d, unidade_dose: r.su.value });
      });
      if (dados.hectares === null) erros.push('Digite os hectares a aplicar (só o número).');
      if (!erros.length) erros.push(...regras.conferirFichaParaTela(dados, ler).erros);
      if (erros.length) { Tela.mensagem(zona, 'erro', ['Não deu para emitir:'].concat(erros)); return; }
      const c = regras.conferirFichaParaTela(dados, ler);
      const area = T.areas.find((x) => x.id_area === dados.id_area);
      const comSaldo = c.itens.map((i) => ({ nome: i.nome, quantidade: i.quantidade, unidade: i.unidade, saldo: (T.produtos.find((p) => p.id_produto === i.id_produto) || {}).saldo_atual }));
      const proximo = T.aplicacoes.reduce((m, a) => Math.max(m, a.numero), 0) + 1;
      const linhas = ['Ficha ' + Tela.numeroFicha(proximo) + ' - ' + area.nome + ', safra ' + c.safra + ' (' + c.cultivar + '), ' + num(dados.hectares) + ' ha']
        .concat(c.itens.map((i) => i.nome + ': ' + num(i.dose) + ' ' + i.unidade_dose + ' = ' + num(i.quantidade) + ' ' + i.unidade))
        .concat(regras.avisoEstoqueFicha(comSaldo), ['O estoque não cai agora: só quando a execução for registrada.', 'Depois de emitida, a ficha não muda (só a observação).']);
      ocupado = true; conf.disabled = true; canc.disabled = true;
      if (!await Tela.confirmar(zona, linhas, 'Emitir a ficha')) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      const feito = await gravarAqui(zona, [{ tipo: 'emitir_ficha', dados }], ['Gravado: ficha ' + Tela.numeroFicha(proximo) + ' de ' + area.nome + ' (' + num(dados.hectares) + ' ha).', c.itens.length + (c.itens.length === 1 ? ' produto' : ' produtos') + '; estoque sem mudança.', 'Fica registrado na auditoria.']);
      if (!feito) { ocupado = false; conf.disabled = false; canc.disabled = false; return; }
      form.querySelectorAll('input,select,button').forEach((x) => { if (!zona.contains(x)) x.hidden = true; });
      try { await recarregar(); } catch (e) { /* segue */ }
      const ficha = T.aplicacoes.find((f) => f.numero === proximo);
      if (ficha) { const p = el('button', 'Gerar PDF'); p.type = 'button'; const z2 = el('div'); p.onclick = () => gerarPdf(ficha, z2, () => detalhe(ficha)); zona.appendChild(p); zona.appendChild(z2); }
      const outra = el('button', 'Repetir para outra área', 'sec'); outra.type = 'button';
      outra.onclick = () => formularioEmitir({ data_emissao: dados.data_emissao, data_prevista: dados.data_prevista, alvo: dados.alvo, responsavel_tecnico: dados.responsavel_tecnico, observacoes: dados.observacoes, itens: dados.itens });
      const volta = el('button', 'Voltar à lista', 'sec'); volta.type = 'button'; volta.onclick = () => carregar();
      zona.appendChild(outra); zona.appendChild(volta);
    };
  }

  raiz.TelaFichas = { carregar };
})(window);
