// Historico de mudancas e copias de seguranca (D-068). Le a AUDITORIA e mostra em linguagem simples: quando, o que (tela e
// item pelo NOME, nunca ID), antes -> depois, motivo e quem; agrupado pela copia de seguranca ("desde a copia de 28/11");
// filtro por data, tela e item; exportar .txt e .csv; restaurar uma copia interna com confirmacao (nada se apaga: o banco
// de agora vira uma copia nova e a restauracao entra na auditoria). Padrao de tela.js (D-059).
// As funcoes de texto nao usam a tela: rodam tambem no Node (module.exports), como tela.js.
(function (raiz) {
  'use strict';

  const TELA = { Area: 'Áreas', Medida: 'Medidas', Produto: 'Produtos', Grupo: 'Produtos', 'Principio ativo': 'Produtos', Aplicacao: 'Fichas', Semente: 'Sementes', Safra: 'Safras', Sistema: 'Sistema' };
  const REGEX_ID = /\b(?:[A-Z]{2,6}-[0-9A-F]{32}|Are\d{2,}|(?:APA|APL|CMD|CUL|CVR|ETA|EXE|HIS|ITM|MED|MOV|PRO|SAF|SAI|SCU|SEM|TRT)-(?=[0-9A-Za-z-]*\d)[0-9A-Za-z]+(?:-[0-9A-Za-z]+)*)\b/g; // 0.0.22: tambem chave curta da planilha (MOV-0001)
  const p2 = (n) => String(n).padStart(2, '0');
  const dataHora = (q) => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(q || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' ' + m[4] + ':' + m[5] : '') : String(q || ''); };

  // id -> nome, de cada tabela que tem nome (tabelas = {areas:[...], produtos:[...], ...} com linhas como objetos)
  function nomesPorId(t) {
    const m = new Map();
    const por = (lista, id, f) => (lista || []).forEach((l) => m.set(l[id], f(l)));
    por(t.areas, 'id_area', (l) => l.nome);
    por(t.produtos, 'id_produto', (l) => l.nome);
    por(t.medidas, 'id_medida', (l) => l.sigla);
    por(t.grupos, 'id_grupo', (l) => l.nome);
    por(t.principios_ativos, 'id_principio', (l) => l.nome);
    por(t.aplicacoes, 'id_aplicacao', (l) => 'ficha ' + String(l.numero).padStart(4, '0'));
    return m;
  }
  // Troca todo ID que aparecer no texto pelo nome entre aspas (R2); ID sem nome conhecido vira "(cadastro sem nome)"
  const semIds = (txt, nomes) => (txt === null || txt === undefined ? txt : String(txt).replace(REGEX_ID, (id) => (nomes && nomes.has(id) ? '"' + nomes.get(id) + '"' : '(cadastro sem nome)')));
  // "Edição de área: arrendada [dispositivo pc; feito em ...]" -> {acao: 'Edição de área', motivo: 'arrendada'}
  function separarMotivo(m) {
    const t = String(m || '').replace(/\s*\[dispositivo [^\]]*\]\s*$/, '').trim();
    const i = t.indexOf(': ');
    return i > 0 ? { acao: t.slice(0, i), motivo: t.slice(i + 2) } : { acao: t, motivo: '' };
  }
  // So as partes que mudaram: os resumos sao "a / b / c" (regras.js); mesma quantidade de partes -> compara parte a parte
  function diferencas(antes, depois) {
    if (antes === null || antes === undefined || antes === '') return depois ? ['Novo: ' + depois] : [];
    if (depois === null || depois === undefined || depois === '') return ['Antes: ' + antes];
    const [d0, notas] = String(depois).split(' | ');
    const a = String(antes).split(' / '), d = d0.split(' / ');
    const r = [];
    if (a.length === d.length) a.forEach((x, i) => { if (x !== d[i]) r.push(x + ' → ' + d[i]); });
    else r.push(antes + ' → ' + d0);
    if (notas) r.push(notas);
    return r.length ? r : [String(depois)];
  }
  const OPS = { Importacao: 'Importação de planilha', 'Restauracao de copia': 'Restauração de cópia de segurança', 'Gravacao sem copia': 'Gravação sem a cópia de segurança do dia' };
  const acentuarCodigo = (t) => (raiz.Tela && raiz.Tela.acentuar ? raiz.Tela.acentuar(t) : t); // codigo fixo do app, nunca dado
  // Uma linha da auditoria em linguagem simples (nomes no lugar de IDs)
  function descrever(ev, nomes) {
    const sep = separarMotivo(ev.motivo);
    const comando = /^[a-z_]+$/.test(String(ev.operacao || ''));
    let oque;
    if (comando) oque = sep.acao || ev.operacao;
    else if (OPS[ev.operacao]) oque = OPS[ev.operacao];
    else if (/^Importacao - /.test(ev.operacao)) oque = 'Importação: ' + acentuarCodigo(ev.operacao.slice(13));
    else oque = acentuarCodigo(ev.operacao || '');
    const item = ev.id_registro ? (nomes && nomes.has(ev.id_registro) ? nomes.get(ev.id_registro) : '(cadastro sem nome)') : '—';
    return {
      quando: ev.quando, tela: TELA[ev.entidade] || ev.entidade || 'Sistema', item, oque,
      mudancas: diferencas(semIds(ev.antes, nomes), semIds(ev.depois, nomes)),
      motivo: semIds(comando ? sep.motivo : (sep.acao + (sep.motivo ? ': ' + sep.motivo : '')), nomes) || '', quem: ev.usuario || '',
      recusado: /^Erro/.test(String(ev.resultado || ''))
    };
  }
  // Agrupa pela copia de seguranca mais recente ANTES de cada mudanca. copias = [{arquivo, quando, tipo, motivo}].
  // Devolve grupos do mais novo para o mais velho: [{copia|null, rotulo, itens:[descritos, mais novo primeiro]}]
  function agrupar(descritos, copias) {
    const cs = (copias || []).slice().sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
    const grupos = new Map(), ordem = new Map(); // mesma hora: vale a ordem da auditoria (a ultima gravada e a mais nova)
    descritos.forEach((d, i) => ordem.set(d, i));
    for (const d of descritos) {
      let c = null;
      for (const x of cs) if (String(x.quando) <= String(d.quando)) c = x;
      const k = c ? c.arquivo : '';
      if (!grupos.has(k)) grupos.set(k, { copia: c, rotulo: c ? 'Desde a cópia de ' + dataHora(c.quando) + (c.tipo === 'risco' ? ' (feita antes de: ' + (c.motivo || 'operação de risco') + ')' : ' (cópia do dia)') : 'Antes da cópia mais antiga guardada neste aparelho', itens: [] });
      grupos.get(k).itens.push(d);
    }
    const lista = [...grupos.values()];
    lista.forEach((g) => g.itens.sort((a, b) => String(b.quando).localeCompare(String(a.quando)) || ordem.get(b) - ordem.get(a)));
    return lista.sort((a, b) => String(b.copia ? b.copia.quando : '').localeCompare(String(a.copia ? a.copia.quando : '')));
  }
  const semAcento = (t) => String(t === null || t === undefined ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // f = {de: 'AAAA-MM-DD', ate: 'AAAA-MM-DD', tela: 'Produtos', item: 'texto'}
  function filtrar(descritos, f) {
    f = f || {};
    const q = semAcento(f.item).trim();
    return descritos.filter((d) => (!f.de || String(d.quando).slice(0, 10) >= f.de) && (!f.ate || String(d.quando).slice(0, 10) <= f.ate)
      && (!f.tela || d.tela === f.tela) && (!q || semAcento(d.item + ' ' + d.oque + ' ' + d.mudancas.join(' ')).indexOf(q) >= 0));
  }
  function paraTxt(grupos) {
    const l = ['Histórico de mudanças (gerado em ' + dataHora(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString()) + ')', ''];
    for (const g of grupos) {
      l.push('== ' + g.rotulo + ' ==');
      for (const d of g.itens) {
        l.push(dataHora(d.quando) + ' | ' + d.tela + ' | ' + d.item + ' | ' + d.oque);
        d.mudancas.forEach((m) => l.push('    ' + m));
        if (d.motivo) l.push('    Motivo: ' + d.motivo);
        if (d.quem) l.push('    Quem: ' + d.quem);
      }
      l.push('');
    }
    return l.join('\r\n');
  }
  const celula = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  function paraCsv(grupos) { // ";" e BOM: abre direto no Excel em portugues
    const l = [['Cópia', 'Quando', 'Tela', 'Item', 'O que', 'Antes -> depois', 'Motivo', 'Quem'].map(celula).join(';')];
    for (const g of grupos) for (const d of g.itens) l.push([g.rotulo, dataHora(d.quando), d.tela, d.item, d.oque, d.mudancas.join(' | '), d.motivo, d.quem].map(celula).join(';'));
    return '﻿' + l.join('\r\n');
  }

  const Historico = { nomesPorId, semIds, separarMotivo, diferencas, descrever, agrupar, filtrar, paraTxt, paraCsv, dataHora };

  // ---------- Tela (so no navegador) ----------
  if (typeof document !== 'undefined') {
    const $ = (id) => document.getElementById(id);
    const Tela = () => raiz.Tela;
    const chamar = (a, d) => raiz.appFazenda.chamar(a, d);
    async function lerTudo(tabela) {
      const r = await chamar('ler', { tabela, limite: 100000 });
      return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
    }
    let estado = { descritos: [], copias: [], recusados: 0 }, filtro = {}, geracao = 0;
    function baixarTexto(nome, texto, tipo) {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([texto], { type: tipo })); a.download = nome;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    const hoje = () => { const d = new Date(); return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()); };

    async function carregar() {
      const alvo = $('telaHistorico');
      if (!alvo || !raiz.appFazenda || !Tela()) return;
      const T = Tela(), minha = ++geracao; // duas cargas ao mesmo tempo (ex.: restaurar): so a ultima desenha
      let novo;
      try {
        const tabs = {};
        for (const t of ['areas', 'produtos', 'medidas', 'grupos', 'principios_ativos', 'aplicacoes']) tabs[t] = await lerTudo(t);
        const nomes = nomesPorId(tabs);
        const todos = (await lerTudo('auditoria')).map((ev) => descrever(ev, nomes));
        novo = { descritos: todos.filter((d) => !d.recusado), copias: await chamar('copias'), recusados: todos.filter((d) => d.recusado).length };
      } catch (e) {
        if (minha !== geracao) return;
        alvo.innerHTML = '';
        const semBanco = /Tabela desconhecida|banco|worker/i.test(String(e && e.message));
        alvo.appendChild(T.el('p', semBanco ? 'Abra, crie ou importe um banco primeiro.' : 'Não consegui ler o histórico: ' + T.erroSimples(e), 'sub'));
        return;
      }
      if (minha !== geracao) return;
      estado = novo; alvo.innerHTML = '';
      desenharCopias(alvo);
      desenharFiltro(alvo);
      const lista = T.el('div'); lista.id = 'historicoLista'; alvo.appendChild(lista);
      desenharLista();
    }

    function desenharCopias(alvo) {
      const T = Tela();
      const box = T.el('div', undefined, 'copias');
      box.appendChild(T.el('b', 'Cópias de segurança guardadas neste aparelho (' + estado.copias.length + ' de no máximo 7)'));
      if (!estado.copias.length) box.appendChild(T.el('p', 'Nenhuma ainda. A primeira é feita antes da primeira gravação do dia.', 'sub'));
      const zona = T.el('div');
      estado.copias.forEach((c) => {
        const linha = T.el('div', undefined, 'copia');
        linha.appendChild(T.el('div', dataHora(c.quando) + ' - ' + (c.tipo === 'risco' ? 'antes de: ' + (c.motivo || 'operação de risco') : 'cópia do dia') + ' - ' + (c.auditoria_n || 0) + ' registro(s) no histórico' + (c.enviada ? ' - no Drive' : '')));
        const rest = T.el('button', 'Restaurar esta cópia', 'sec'); rest.type = 'button';
        rest.onclick = async () => {
          zona.innerHTML = '';
          const ok = await T.confirmar(zona, ['Restaurar a cópia de ' + dataHora(c.quando) + '?', 'O banco volta a ficar como estava nessa hora.',
            'Antes, o banco de agora é guardado numa cópia nova: nada se apaga.', 'A restauração fica registrada no histórico.'], 'Restaurar a cópia');
          if (!ok) return;
          try {
            const r = await raiz.appFazenda.restaurarCopia(c);
            await carregar();
            T.mensagem($('telaHistorico'), 'ok', ['Cópia de ' + dataHora(c.quando) + ' restaurada.', 'O banco de antes ficou guardado na cópia de ' + (r.salva ? dataHora(r.salva.quando) : '-') + '.']);
          } catch (e) { T.mensagem(zona, 'erro', ['Não foi restaurada; o banco continua como estava.', T.erroSimples(e)]); }
        };
        const baixar = T.el('button', 'Baixar (.db)', 'sec'); baixar.type = 'button';
        baixar.onclick = () => raiz.appFazenda.baixarCopia(c);
        linha.appendChild(rest); linha.appendChild(baixar);
        box.appendChild(linha);
      });
      box.appendChild(zona);
      alvo.appendChild(box);
    }

    function desenharFiltro(alvo) {
      const T = Tela();
      const f = T.el('div', undefined, 'filtro');
      const campo = (rot, ent) => { const w = T.el('label', rot); w.appendChild(ent); f.appendChild(w); return ent; };
      const de = campo('De ', Object.assign(document.createElement('input'), { type: 'date' }));
      const ate = campo('Até ', Object.assign(document.createElement('input'), { type: 'date' }));
      const tela = campo('Tela ', document.createElement('select'));
      tela.appendChild(new Option('todas', ''));
      [...new Set(estado.descritos.map((d) => d.tela))].sort().forEach((t) => tela.appendChild(new Option(t, t)));
      const item = campo('Item ', Object.assign(document.createElement('input'), { type: 'search', placeholder: 'nome do produto, área...' }));
      const aplicar = () => { filtro = { de: de.value, ate: ate.value, tela: tela.value, item: item.value }; desenharLista(); };
      [de, ate, tela].forEach((e) => { e.onchange = aplicar; }); item.oninput = aplicar;
      const txt = T.el('button', 'Exportar .txt', 'sec'); txt.type = 'button';
      txt.onclick = () => baixarTexto('historico_' + hoje() + '.txt', paraTxt(gruposFiltrados()), 'text/plain;charset=utf-8');
      const csv = T.el('button', 'Exportar .csv (Excel)', 'sec'); csv.type = 'button';
      csv.onclick = () => baixarTexto('historico_' + hoje() + '.csv', paraCsv(gruposFiltrados()), 'text/csv;charset=utf-8');
      f.appendChild(txt); f.appendChild(csv);
      alvo.appendChild(f);
    }
    const gruposFiltrados = () => agrupar(filtrar(estado.descritos, filtro), estado.copias);

    function desenharLista() {
      const T = Tela(), alvo = $('historicoLista');
      if (!alvo) return;
      alvo.innerHTML = '';
      const gs = gruposFiltrados(), n = gs.reduce((s, g) => s + g.itens.length, 0);
      alvo.appendChild(T.el('p', n + ' mudança(s)' + (n < estado.descritos.length ? ' de ' + estado.descritos.length : '') + (estado.recusados ? '. ' + estado.recusados + ' tentativa(s) recusada(s) não aparecem (nada foi gravado nelas).' : '.'), 'sub'));
      for (const g of gs) {
        alvo.appendChild(T.el('h3', g.rotulo));
        const ul = T.el('ul', undefined, 'historico');
        g.itens.slice(0, 300).forEach((d) => {
          const li = T.el('li');
          li.appendChild(T.el('b', dataHora(d.quando) + ' · ' + d.tela + (d.item !== '—' ? ' · ' + d.item : '')));
          li.appendChild(T.el('div', d.oque));
          d.mudancas.forEach((m) => li.appendChild(T.el('div', m, 'mud')));
          if (d.motivo) li.appendChild(T.el('div', 'Motivo: ' + d.motivo, 'sub'));
          if (d.quem) li.appendChild(T.el('div', 'Quem: ' + d.quem, 'sub'));
          ul.appendChild(li);
        });
        if (g.itens.length > 300) ul.appendChild(T.el('li', '... e mais ' + (g.itens.length - 300) + ' (use o filtro ou exporte)', 'sub'));
        alvo.appendChild(ul);
      }
    }
    raiz.TelaHistorico = { carregar, grupos: () => gruposFiltrados() };
  }

  raiz.Historico = Historico;
  if (typeof module !== 'undefined' && module.exports) module.exports = Historico;
})(typeof window !== 'undefined' ? window : globalThis);
