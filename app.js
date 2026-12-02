// Prototipo: prova tres coisas no iPhone e no PC (textos com acento desde a 0.0.9, P-32; padrao de tela em tela.js, D-059)
// 1) login Google  2) banco SQLite local no aparelho
// 3) sincronizacao automatica do banco com a pasta do app no Google Drive (0.0.25, D-082: sincronizar.js).
(function () {
  const VERSAO_APP = '0.0.28'; // mudar junto com index.html, config.js e sw.js
  const cfg = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);

  // Mostra a versao de cada arquivo; se alguma nao subiu, aparece o aviso.
  // Offline (P-38): pergunta se EXISTE o cache desta versao (caches.has), sem ordenar nomes como texto ("0.0.9" > "0.0.10").
  // final=false (antes do service worker ficar pronto): cache ainda nao criado aparece como "preparando", sem aviso falso.
  async function mostrarVersao(final) {
    const tela = document.documentElement.dataset.versao || '?';
    const conf = cfg.VERSAO || '?';
    let cache = '?';
    try {
      if (await caches.has(VERSAO_APP)) cache = VERSAO_APP;
      else if (!final) cache = 'preparando';
      else { const ks = await caches.keys(); cache = ks.length ? ks.join(', ') : 'sem cache'; }
    } catch (e) { cache = 'sem cache'; }
    const todas = [tela, conf, VERSAO_APP, cache === 'preparando' ? VERSAO_APP : cache];
    const iguais = todas.every((v) => v === VERSAO_APP);
    $('versao').textContent = 'Versão ' + VERSAO_APP + ' (tela ' + tela + ' | config ' + conf + ' | lógica ' + VERSAO_APP + ' | offline ' + cache + ')'
      + (iguais ? '' : ' - ATENÇÃO: arquivos de versões diferentes; suba todos e use Ctrl+F5');
    $('versao').style.color = iguais ? '' : 'var(--err)';
    document.title = 'Gestão Agrícola ' + VERSAO_APP;
  }
  const logEl = $('log');
  let tAviso = null;
  function aviso(msg, tipo) {
    const a = $('aviso'); a.textContent = msg; a.className = tipo === 'erro' ? 'erro' : ''; a.hidden = false;
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, tipo === 'erro' ? 9000 : 4000);
  }
  function log(msg, tipo) {
    const li = document.createElement('li');
    if (tipo) li.className = tipo;
    li.textContent = new Date().toLocaleTimeString('pt-BR') + '  ' + msg;
    logEl.prepend(li);
    if (tipo) aviso(msg, tipo); // resultado visivel na hora, sem precisar rolar ate o registro
  }
  // Mostra "Gravando..." no botao enquanto a acao roda e devolve o texto no fim.
  async function tarefa(btn, enquanto, fn) {
    const antes = btn.textContent, estavaOff = btn.disabled;
    btn.disabled = true; btn.textContent = enquanto;
    try { await fn(); } catch (e) { falha(e); }
    finally { btn.textContent = antes; btn.disabled = estavaOff; if (btn.id.indexOf('Banco') > 0 || btn.id === 'btnSincronizar') atualizarConta(rotuloConta); }
  }
  const falha = (e) => log('ERRO: ' + Tela.erroSimples(e), 'erro'); // erro tecnico vira portugues simples (tela.js)

  // ---------- Aparelho ----------
  async function mostrarAparelho() {
    const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    $('instalado').textContent = standalone ? 'sim (aberto como app)' : 'não (aberto no navegador)';
    $('https').textContent = window.isSecureContext ? 'sim' : 'NÃO (o app não funciona sem HTTPS)';
    try {
      const persistente = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null;
      $('persistente').textContent = persistente === null ? 'indisponível' : (persistente ? 'sim' : 'não');
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        $('espaco').textContent = Math.round((e.usage || 0) / 1024) + ' KB usados de ' + Math.round((e.quota || 0) / 1048576) + ' MB';
      }
    } catch (e) { /* so informativo */ }
  }
  $('btnPersistir').onclick = async () => {
    try {
      const r = navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false;
      log('Pedido de armazenamento persistente: ' + (r ? 'aceito' : 'recusado pelo aparelho'), r ? 'ok' : '');
      mostrarAparelho();
    } catch (e) { falha(e); }
  };

  // ---------- Login Google ----------
  // O acesso dura cerca de 1 hora. Fica guardado neste aparelho ate vencer, para o F5 nao deslogar.
  // Vale so para a pasta criada pelo app (escopo drive.file) e expira sozinho.
  // 0.0.25 (D-082): a conta fica lembrada (CHAVE_CONTA) depois que o acesso vence, para oferecer "Reconectar ao Google" ao abrir.
  const CHAVE = 'gestao_acesso_google', CHAVE_CONTA = 'gestao_conta_google';
  let acesso = null, validoAte = 0, rotuloConta = '', jaEntrou = false, cliente = null, pedidoPendente = null;
  $('origem').textContent = location.origin;
  function guardarAcesso() {
    jaEntrou = true;
    try {
      localStorage.setItem(CHAVE, JSON.stringify({ acesso, validoAte, rotuloConta }));
      localStorage.setItem(CHAVE_CONTA, JSON.stringify({ rotuloConta }));
    } catch (e) { /* sem armazenamento: segue so em memoria */ }
  }
  function esquecerAcesso(tudo) { try { localStorage.removeItem(CHAVE); if (tudo) localStorage.removeItem(CHAVE_CONTA); } catch (e) { /* nada */ } }
  function restaurarAcesso() {
    try {
      const c = JSON.parse(localStorage.getItem(CHAVE_CONTA) || 'null');
      if (c) { jaEntrou = true; rotuloConta = c.rotuloConta || ''; }
      const d = JSON.parse(localStorage.getItem(CHAVE) || 'null');
      if (d && d.acesso && Date.now() < d.validoAte) { acesso = d.acesso; validoAte = d.validoAte; rotuloConta = d.rotuloConta || rotuloConta; jaEntrou = true; return true; }
      esquecerAcesso();
    } catch (e) { /* ignora */ }
    return false;
  }

  function configurado() { return cfg.CLIENT_ID.indexOf('COLE_AQUI') !== 0; }

  function conectado() { return !!acesso && Date.now() < validoAte; }
  const situacaoAcesso = () => (conectado() ? 'ok' : (jaEntrou ? 'vencido' : 'nunca'));
  function atualizarConta(rotulo) {
    const s = situacaoAcesso();
    $('conta').textContent = s === 'ok' ? (rotulo || rotuloConta || 'conectado') : (s === 'vencido' ? (rotuloConta || 'conta Google') + ' (acesso vencido)' : 'não entrou');
    ['btnBancoEnviar', 'btnBancoReceber', 'btnSincronizar'].forEach((id) => { $(id).disabled = s !== 'ok'; });
    $('btnEntrar').hidden = s !== 'nunca'; $('btnReconectar').hidden = s !== 'vencido'; $('btnSair').hidden = s === 'nunca';
  }

  function criarCliente() {
    if (cliente) return cliente;
    if (typeof google === 'undefined' || !google.accounts) throw new Error('Não consegui carregar o login do Google (sem internet?).');
    cliente = google.accounts.oauth2.initTokenClient({
      client_id: cfg.CLIENT_ID,
      scope: cfg.SCOPES,
      callback: (r) => {
        const p = pedidoPendente; pedidoPendente = null;
        if (r.error) { if (p) p.rej(new Error('Login recusado: ' + (r.error_description || r.error))); return; }
        acesso = r.access_token; validoAte = Date.now() + (Number(r.expires_in) - 60) * 1000;
        if (p) p.res();
      },
      error_callback: (e) => {
        const p = pedidoPendente; pedidoPendente = null;
        if (p) p.rej(new Error('Login não concluído (' + (e && e.type || 'erro') + ')'));
      }
    });
    return cliente;
  }
  function pedirAcesso(prompt) {
    return new Promise((res, rej) => {
      try { const c = criarCliente(); pedidoPendente = { res, rej }; c.requestAccessToken({ prompt: prompt }); }
      catch (e) { rej(e); }
    });
  }
  async function token() {
    // Pedir login fora de um toque seria bloqueado pelo navegador (popup); por isso so avisamos.
    if (!conectado()) {
      atualizarConta(); if (sinc) sinc.conferir();
      const x = new Error('O acesso ao Google venceu (dura cerca de 1 hora). Toque em "Reconectar ao Google".'); x.codigo = 'ACESSO'; throw x;
    }
    return acesso;
  }

  async function rotuloDaConta() {
    try {
      const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: 'Bearer ' + acesso } });
      if (r.ok) return (await r.json()).user.emailAddress;
    } catch (e) { /* so o rotulo */ }
    return rotuloConta || 'conectado';
  }
  $('btnEntrar').onclick = async () => {
    if (!configurado()) return log('Falta colocar o ID do cliente em config.js (veja LEIA-ME.md, passo 2).', 'erro');
    try {
      await pedirAcesso('select_account');
      rotuloConta = await rotuloDaConta(); guardarAcesso();
      atualizarConta(rotuloConta); log('Entrou: ' + rotuloConta, 'ok');
      if (sinc) sinc.sincronizar();
    } catch (e) { falha(e); }
  };
  // Reconectar (1 clique): prompt vazio = nao pede a conta de novo se o Google ja conhece a pessoa
  async function reconectar() {
    if (!configurado()) return;
    try {
      await pedirAcesso('');
      if (!rotuloConta) rotuloConta = await rotuloDaConta();
      guardarAcesso(); atualizarConta(rotuloConta);
      log('Reconectado ao Google.', 'ok');
      if (sinc) sinc.sincronizar();
    } catch (e) { log('Não reconectou: ' + Tela.erroSimples(e) + '. Se continuar, use "Sair" e "Entrar com o Google".', 'erro'); }
  }
  $('btnReconectar').onclick = reconectar;
  $('btnSair').onclick = () => {
    if (acesso && typeof google !== 'undefined') google.accounts.oauth2.revoke(acesso, () => {});
    acesso = null; validoAte = 0; rotuloConta = ''; jaEntrou = false; esquecerAcesso(true); atualizarConta();
    if (sinc) sinc.esquecer();
    log('Saiu (acesso revogado). O banco continua neste aparelho; não vai mais para o Drive até entrar de novo.');
  };

  // ---------- Google Drive (pasta do app) e sincronizacao automatica (0.0.25, D-082: sincronizar.js) ----------
  const driveCli = window.Sincronizar.clienteDrive({ fetch: (u, o) => fetch(u, o), token, pasta: cfg.PASTA, arquivo: cfg.ARQUIVO_BANCO });
  const enviar = (nome, corpo) => driveCli.enviarArquivo(nome, corpo);
  let sinc = null; // montado depois do banco (mais abaixo)

  // ---------- Banco SQLite no aparelho ----------
  let worker = null, seq = 0; const pend = {};
  // 0.0.17 (A62): NENHUMA tela fala com o banco antes dele abrir. "bancoPronto" resolve quando o worker abriu o banco e recusa,
  // com mensagem em portugues, se nao abriu (outra aba, erro). So a chamada 'iniciar' passa direto.
  let bancoAbriu, bancoRecusou;
  const bancoPronto = new Promise((res, rej) => { bancoAbriu = res; bancoRecusou = rej; });
  bancoPronto.catch(() => {}); // a recusa chega a quem chamou; aqui so evita erro solto no console
  function falarComWorker(acao, dados) {
    return new Promise((res, rej) => {
      if (!worker) { rej(new Error('O banco ainda não abriu.')); return; }
      const id = ++seq; pend[id] = { res, rej };
      worker.postMessage({ id, acao, dados });
    });
  }
  function chamar(acao, dados) {
    if (acao === 'iniciar') return falarComWorker(acao, dados);
    return bancoPronto.then(() => falarComWorker(acao, dados));
  }
  // Consulta somente leitura: lista as tabelas com a contagem e mostra as primeiras linhas.
  let tabelaAtual = '';
  let atualizador = null; // 0.0.22 (D-079): atualizar.js; montado mais abaixo
  function mostrarTabelas(lista) {
    $('linhas').textContent = lista.length + ' tabelas, ' + lista.reduce((s, t) => s + t.linhas, 0) + ' linhas';
    const sel = $('tabelas'), anterior = tabelaAtual;
    sel.innerHTML = '';
    lista.forEach((t) => {
      const o = document.createElement('option'); o.value = t.nome; o.textContent = t.nome + ' (' + t.linhas + ')'; sel.appendChild(o);
    });
    const preferida = lista.find((t) => t.nome === anterior) || lista.find((t) => t.linhas > 0) || lista[0];
    if (preferida) { sel.value = preferida.nome; mostrarLinhas(preferida.nome); } else { $('grade').textContent = '(banco sem tabelas)'; }
    carregarFichas(); // o banco mudou: a lista de fichas tambem
    if (window.TelaEstoque) window.TelaEstoque.carregar(); // aplicar (execucao) e galpao (estoque), tela_estoque.js (Fase C)
    if (window.TelaPainel) window.TelaPainel.carregar(); // historico de aplicacoes e painel safra x produto (so leitura), tela_painel.js (Fase D)
    if (window.TelaTratamento) window.TelaTratamento.carregar(); // tratamento de semente on farm (C3), tela_tratamento.js
    if (window.TelaCadastros) { window.TelaCadastros.carregarAreas(); window.TelaCadastros.carregarMedidas(); window.TelaCadastros.carregarProdutos(); } // areas (A1), medidas (A4) e produtos (A2), tela_cadastros.js
    if (window.TelaSementes) { window.TelaSementes.carregarSementes(); window.TelaSementes.carregarCultivares(); } // sementes, cultivares e codigos (A3), tela_sementes.js
    if (window.TelaSafras) window.TelaSafras.carregarSafras(); // safras em partes (A5), tela_safras.js
    if (window.TelaHistorico) window.TelaHistorico.carregar(); // historico de mudancas e copias (D-068), historico.js
    if (window.TelaNotas) window.TelaNotas.carregarConfig(); // Configuracoes > Dados da fazenda (documento), tela_notas.js (N2)
    if (window.Nav) window.Nav.atualizar(chamar, lista); // tela Inicio: contagens e ultima copia (nav.js)
    if (atualizador) atualizador.tudoAtual(); // todas as telas acabaram de ser recarregadas
  }
  async function mostrarLinhas(nome) {
    tabelaAtual = nome;
    try {
      const r = await chamar('ler', { tabela: nome, limite: 100, ordem: $('ordem').value });
      const g = $('grade'); g.innerHTML = '';
      const info = document.createElement('p'); info.className = 'sub'; info.style.margin = '0 0 6px';
      info.textContent = nome + ': ' + r.total + ' linhas' + (r.total > r.linhas.length ? ' (mostrando as ' + r.linhas.length + (r.linhas.length && $('ordem').value === 'desc' ? ' mais recentes)' : ' primeiras)') : '');
      g.appendChild(info);
      if (!r.linhas.length) { const v = document.createElement('p'); v.className = 'sub'; v.textContent = '(vazia)'; g.appendChild(v); return; }
      const tb = document.createElement('table');
      const cab = tb.createTHead().insertRow();
      r.colunas.forEach((c) => { const th = document.createElement('th'); th.textContent = c; cab.appendChild(th); });
      const corpo = tb.createTBody();
      r.linhas.forEach((l) => { const tr = corpo.insertRow(); l.forEach((v) => { tr.insertCell().textContent = v === null ? '' : String(v); }); });
      g.appendChild(tb);
    } catch (e) { falha(e); }
  }
  $('tabelas').onchange = (e) => mostrarLinhas(e.target.value);
  $('ordem').onchange = () => mostrarLinhas($('tabelas').value);
  async function iniciarBanco() {
    try {
      worker = new Worker('./db.worker.js', { type: 'module' });
      worker.onmessage = (e) => {
        const m = e.data, p = pend[m.id]; delete pend[m.id];
        if (p) (m.ok ? p.res(m.dado) : p.rej(new Error(m.erro)));
      };
      worker.onerror = (e) => { bancoRecusou(new Error('O banco não abriu (erro no worker).')); falha(e.message || 'erro no worker do banco'); };
      const info = await chamar('iniciar');
      $('sqlite').textContent = 'SQLite ' + info.versao + ' (guardado no aparelho)';
      bancoAbriu();
      mostrarTabelas(await chamar('tabelas'));
      log('Banco local aberto.', 'ok');
      if (sinc) olhar(); // D-082: ao abrir, compara com o Drive e decide sozinho
    } catch (e) {
      $('sqlite').textContent = 'não abriu';
      if (/Access Handle|NoModificationAllowed|locked/i.test(String(e && e.message))) {
        bancoRecusou(new Error('O banco já está aberto em outra aba ou janela deste app. Feche as outras e recarregue.'));
        falha('O banco já está aberto em outra aba ou janela deste app. Feche as outras (inclusive o app da tela inicial) e recarregue.');
      } else { bancoRecusou(new Error('O banco não abriu: ' + ((e && e.message) || e))); falha(e); }
    }
  }
  // Abrir um .db do computador (ex.: gerado do Excel por ferramentas/xlsm_para_sqlite.py)
  $('btnAbrirDb').onclick = () => $('arquivoDb').click();
  $('arquivoDb').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (!confirm('Abrir "' + f.name + '" SUBSTITUI o banco deste aparelho. Continuar?')) return;
    await tarefa($('btnAbrirDb'), 'Abrindo...', async () => {
      mostrarTabelas(await chamar('importar', { bytes: await f.arrayBuffer() }));
      if (sinc) sinc.mudou();
      log('Banco "' + f.name + '" aberto neste aparelho.', 'ok');
    });
  };
  // Importar planilha Excel (.xlsm): le as tabelas no navegador e grava tudo ou nada.
  function mostrarRelatorio(linhas, tipo) {
    const r = $('relatorio'); r.innerHTML = '';
    const ul = document.createElement('ul'); ul.style.cssText = 'margin:0;padding-left:18px;font-size:13px;color:' + (tipo === 'erro' ? 'var(--err)' : 'var(--txt)');
    linhas.forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
    r.appendChild(ul);
  }
  $('btnImportarXlsm').onclick = () => $('arquivoXlsm').click();
  let leitura = null; // ultima planilha lida (para "importar o que for válido" sem ler de novo)
  // CORRIGIR em vez de so recusar: cada problema ganha um campo (ou lista) para o valor certo; a planilha original nao muda.
  // As correcoes ficam em leitura.correcoes (chave "tabela|linha|coluna") e vao junto na proxima tentativa; o worker as grava na auditoria.
  function blocoCorrecoes(lista, aoAplicar) {
    const itens = lista.filter((x) => x.ts && x.col);
    if (!itens.length) return;
    const box = el('div', undefined, 'margin:10px 0;border-top:1px solid var(--borda);padding-top:8px');
    box.appendChild(el('p', 'Corrigir aqui (a planilha original não muda; cada correção fica na auditoria):', 'margin:0 0 6px;font-weight:600'));
    const campos = [];
    itens.slice(0, 30).forEach((x) => {
      const card = el('div', undefined, 'border:1px solid var(--borda);border-radius:10px;padding:8px;margin:0 0 6px;font-size:13px');
      card.appendChild(el('div', (NOME_TABELA[x.ts] || x.ts) + ', linha ' + x.linha + ' do Excel, ' + x.colNome + ': ' + x.msg, 'margin:0 0 4px;word-break:break-word'));
      let ent;
      if (x.opcoes && x.opcoes.length) {
        ent = document.createElement('select'); ent.appendChild(new Option('escolha o valor certo...', ''));
        x.opcoes.forEach((o) => ent.appendChild(new Option(o, o)));
      } else { ent = document.createElement('input'); ent.type = 'text'; ent.placeholder = 'valor certo'; ent.value = x.valor === null || x.valor === undefined ? '' : String(x.valor); }
      ent.style.cssText = 'max-width:100%;margin-right:8px';
      card.appendChild(ent);
      let dif = null, igual = null;
      if (x.kind === 'parecido') {
        const opcao = (texto) => {
          const lab = el('label', undefined, 'display:block;margin-top:6px');
          const cb = document.createElement('input'); cb.type = 'checkbox'; cb.style.marginRight = '6px';
          lab.appendChild(cb); lab.appendChild(document.createTextNode(texto)); card.appendChild(lab);
          return cb;
        };
        // J-2: nome igual a menos de maiuscula/espaco nao pode entrar duas vezes: so juntar, ou digitar outro nome acima
        if (!x.soMesmo) dif = opcao('São produtos DIFERENTES: importar também este, com o nome como está');
        // P-34: so para produto. Junta as duas linhas num cadastro so (as ligacoes desta passam para a outra; fica na auditoria)
        if (x.ts === 'produtos') {
          const m = /linha (\d+)/.exec(x.msg);
          igual = opcao('É o MESMO produto' + (m ? ' da linha ' + m[1] : '') + ': juntar as duas linhas num cadastro só (movimentos, fichas e grupos desta passam para o outro; os saldos iniciais somam)');
          if (dif) { dif.onchange = () => { if (dif.checked) igual.checked = false; }; igual.onchange = () => { if (igual.checked) dif.checked = false; }; }
        }
      }
      campos.push({ x, ent, dif, igual });
      box.appendChild(card);
    });
    if (itens.length > 30) box.appendChild(el('p', '... e mais ' + (itens.length - 30) + ' problema(s); corrija estes e tente de novo.', 'color:var(--mut);font-size:13px'));
    const b = el('button', 'Aplicar correções e tentar de novo');
    b.onclick = () => tarefa(b, 'Conferindo...', async () => {
      leitura.correcoes = leitura.correcoes || {};
      let n = 0;
      campos.forEach(({ x, ent, dif, igual }) => {
        const k = x.ts + '|' + x.linha + '|' + x.col, v = String(ent.value).trim(), antes = x.valor === null || x.valor === undefined ? '' : String(x.valor).trim();
        if (igual && igual.checked) { leitura.correcoes[k] = { mesmo: true }; n++; }
        else if (dif && dif.checked) { leitura.correcoes[k] = { diferente: true }; n++; }
        else if (v !== '' && v !== antes) { leitura.correcoes[k] = { valor: v }; n++; }
      });
      if (!n) { log('Nenhuma correção digitada.', 'erro'); return; }
      await aoAplicar();
    });
    box.appendChild(b);
    $('relatorio').appendChild(box);
  }
  const avisosTxt = (av) => (av && av.length ? ['AVISO: ' + av.length + ' número(s) digitado(s) com vírgula foram convertidos:'].concat(av.map((x) => x.tabela + ' (linha ' + x.linha + ' do Excel), ' + x.msg)) : []);
  // Simulacao do descarte (I2): mostra o que sairia (direto + dependentes + produtos com movimento) ANTES de gravar
  function mostrarSimulacao(r, aplicar) {
    const dep = (x) => /aponta para um registro/.test(x.msg);
    const diretos = r.descartes.filter((x) => !dep(x));
    const nDep = Object.values(r.cascata || {}).reduce((s, n) => s + n, 0);
    const txt = ['SIMULAÇÃO: nada foi gravado ainda. Se você confirmar, sai o seguinte:',
      diretos.length + ' registro(s) com problema (não entram):']
      .concat(diretos.slice(0, 15).map((x) => x.tabela + (x.linha ? ' (linha ' + x.linha + ' do Excel)' : '') + ': ' + x.msg));
    if (diretos.length > 15) txt.push('... e mais ' + (diretos.length - 15));
    txt.push(nDep + ' linha(s) dependente(s) também saem' + (nDep ? ': ' + Object.entries(r.cascata).map(([k, n]) => (NOME_TABELA[k] || k) + ' ' + n).join(', ') : '.'));
    if (r.produtosComMov.length) {
      txt.push('ATENÇÃO: ' + r.produtosComMov.length + ' produto(s) com movimento de estoque seriam descartados, com o histórico deles:');
      r.produtosComMov.forEach((p) => txt.push((p.nome || p.id) + ': ' + p.movimentos + ' movimento(s) de estoque'));
    }
    avisosTxt(r.avisos).forEach((x) => txt.push(x));
    mostrarRelatorio(txt, r.produtosComMov.length ? 'erro' : undefined);
    const b = el('button', r.produtosComMov.length ? 'Confirmar: descartar também os produtos com movimento' : 'Confirmar e continuar');
    b.onclick = () => tarefa(b, 'Gravando...', async () => {
      const aviso = r.produtosComMov.length
        ? 'Os produtos com movimento de estoque serão APAGADOS junto com o histórico deles (' + r.produtosComMov.map((p) => p.nome || p.id).join(', ') + '). Tem certeza?'
        : 'Os registros acima serão DESCARTADOS e o banco do aparelho será alterado. Continuar?';
      if (!confirm(aviso)) return;
      await aplicar(r.produtosComMov.length > 0);
    });
    const c = el('button', 'Cancelar (não altera nada)'); c.className = 'sec'; c.onclick = () => chamar('cancelarComparacao').then(() => mostrarRelatorio(['Cancelado. Nada foi alterado.']));
    $('relatorio').appendChild(b); $('relatorio').appendChild(c);
  }
  async function importarXlsm(parcial, opc) {
    opc = opc || {};
    const esquema = await (await fetch('./esquema.json', { cache: 'no-store' })).json();
    const sql = await (await fetch('./esquema.sql', { cache: 'no-store' })).text();
    const r = await chamar('xlsm', { dados: leitura.dados, esquema, sql, parcial, arquivo: leitura.nome, usuario: rotuloConta || 'app web', simular: !!opc.simular, confirmaProdutos: !!opc.confirmaProdutos, correcoes: leitura.correcoes || {} });
    if (r.simulacao) { mostrarSimulacao(r, (conf) => importarXlsm(true, { confirmaProdutos: conf })); return; }
    if (!r.sucesso) {
      mostrarRelatorio(['NADA foi importado; o banco anterior foi mantido. Problemas encontrados:']
        .concat(r.erros.map((x) => x.tabela + (x.linha ? ' (linha ' + x.linha + ' do Excel)' : '') + ': ' + x.msg)), 'erro');
      blocoCorrecoes(r.erros, () => importarXlsm(false));
      if (r.erros.every((x) => x.tipo === 'dado')) {
        const b = document.createElement('button'); b.className = 'sec';
        b.textContent = 'Importar só o que for válido (mostra antes o que seria descartado)';
        b.onclick = () => tarefa(b, 'Simulando...', () => importarXlsm(true, { simular: true }));
        $('relatorio').appendChild(b);
      }
      log('Importação recusada: ' + r.erros.length + ' problema(s). Veja o relatório.', 'erro');
      return;
    }
    mostrarTabelas(r.tabelas);
    if (sinc) sinc.mudou();
    const com = r.tabelas.filter((t) => t.linhas > 0);
    const txt = ['Importado de "' + leitura.nome + '": ' + com.reduce((s, t) => s + t.linhas, 0) + ' linhas em ' + com.length + ' tabelas.']
      .concat(com.map((t) => t.nome + ': ' + t.linhas));
    if (r.descartes && r.descartes.length) {
      txt.push('DESCARTADOS (' + r.descartes.length + '), não entraram no banco:');
      r.descartes.forEach((x) => txt.push(x.tabela + (x.linha ? ' (linha ' + x.linha + ' do Excel)' : '') + ': ' + x.msg));
    }
    avisosTxt(r.avisos).forEach((x) => txt.push(x));
    mostrarRelatorio(txt);
    log('Planilha "' + leitura.nome + '" importada' + (r.descartes && r.descartes.length ? ' (' + r.descartes.length + ' descartados).' : '.'), 'ok');
  }
  // Baixar o banco de agora como .db (so quando a pessoa pede; desde a D-068 nada baixa sozinho)
  async function baixarBackup() {
    const bytes = await chamar('exportar');
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const nome = 'fazenda_backup_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.db';
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })); a.download = nome;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    log('Cópia de segurança baixada: ' + nome, 'ok');
    return nome;
  }
  // ---------- Copias de seguranca ESPACADAS (D-068) ----------
  // Guardadas DENTRO do app (worker: pasta "copias" do OPFS, ultimas 7). Automatica: 1 por dia, antes da 1a gravacao do dia.
  // Operacao de risco (importar Substituir/Atualizar, que inclui juntar produtos): copia extra e um botao que OFERECE baixar.
  // Com login, cada copia nova tambem vai para a pasta do app no Drive (o mesmo envio do banco). Nunca baixa sozinho.
  const dataBR = (q) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(q || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : String(q || ''); };
  let enviando = false;
  async function enviarCopiasAoDrive() {
    if (!conectado() || enviando) return 0; // sem login: fica para a proxima vez que houver
    enviando = true; let n = 0;
    try {
      for (const c of (await chamar('copias')).filter((x) => !x.enviada)) {
        await enviar('fazenda_' + c.arquivo, await chamar('lerCopia', { arquivo: c.arquivo }));
        await chamar('marcarEnviada', { arquivo: c.arquivo }); n++;
      }
      if (n) log(n + ' cópia(s) de segurança enviada(s) ao Drive.', 'ok');
    } catch (e) { log('Não consegui enviar a cópia ao Drive (fica guardada no aparelho; tento de novo depois): ' + Tela.erroSimples(e), 'erro'); }
    finally { enviando = false; }
    return n;
  }
  async function copiaDoDia() {
    const r = await chamar('fazerCopia', { tipo: 'diaria', motivo: 'cópia do dia, antes da 1ª gravação' });
    if (r.criada) { log('Cópia de segurança do dia guardada no aparelho (' + dataBR(r.copia.quando) + ').', 'ok'); enviarCopiasAoDrive(); }
    if (window.TelaHistorico) window.TelaHistorico.carregar();
    return r;
  }
  // Antes de operacao de risco: copia interna + botao "Baixar esta copia" (oferta; nunca automatico)
  async function copiaDeRisco(motivo, alvo) {
    const r = await chamar('fazerCopia', { tipo: 'risco', motivo });
    if (!r.criada) return r;
    log('Cópia de segurança guardada no aparelho antes de: ' + motivo + '.', 'ok');
    enviarCopiasAoDrive();
    if (alvo) {
      const box = el('div', undefined, 'margin:8px 0;font-size:13px');
      box.appendChild(el('div', 'Antes desta operação o app guardou uma cópia do banco de ' + dataBR(r.copia.quando) + ' (aba Histórico de mudanças). Se quiser também um arquivo no computador:', 'color:var(--mut)'));
      const b = el('button', 'Baixar esta cópia (.db)'); b.className = 'sec';
      b.onclick = () => tarefa(b, 'Baixando...', () => baixarCopia(r.copia));
      box.appendChild(b); alvo.appendChild(box);
    }
    return r;
  }
  async function baixarCopia(c) {
    const bytes = await chamar('lerCopia', { arquivo: c.arquivo });
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })); a.download = 'fazenda_' + c.arquivo;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    log('Cópia baixada: fazenda_' + c.arquivo, 'ok');
  }
  async function restaurarCopia(c) {
    if (sinc) sinc.vaiGravar();
    let r;
    try { r = await chamar('restaurarCopia', { arquivo: c.arquivo, usuario: rotuloConta || 'app web' }); } finally { if (sinc) sinc.acabouGravar(); }
    mostrarTabelas(r.tabelas);
    if (sinc) sinc.mudou();
    log('Cópia de ' + dataBR(c.quando) + ' restaurada. O banco de antes ficou guardado na cópia de ' + (r.salva ? dataBR(r.salva.quando) : '-') + '.', 'ok');
    enviarCopiasAoDrive();
    return r;
  }
  // Grava uma SEQUENCIA de comandos (regras.js): antes garante a copia do DIA (D-068; {backup:false} desliga, so para teste) e
  // para no primeiro que falhar. Cada comando e tudo-ou-nada no worker; comando repetido (mesmo idComando) e ignorado.
  // D-082 (revisao 0.0.25, achado 1): avisa o sincronizador no comeco e no fim de toda gravacao; enquanto grava, nada vem do Drive por cima
  async function executarComandos(comandos, opc) {
    const vigia = !!(sinc && comandos.length);
    if (vigia) sinc.vaiGravar();
    try { return await gravarComandos(comandos, opc); } finally { if (vigia) sinc.acabouGravar(); }
  }
  async function gravarComandos(comandos, opc) {
    const o = Object.assign({ backup: true }, opc);
    // M2: copia do dia falhou -> nada grava e a tela oferece "Gravar mesmo assim, sem cópia hoje" (o.semCopia = erro da copia)
    if (o.backup && comandos.length && !o.semCopia) {
      try { await copiaDoDia(); } catch (e) {
        log('A cópia de segurança do dia falhou; nada foi gravado: ' + String(e && e.message || e), 'erro');
        const x = new Error('A cópia de segurança do dia não pôde ser guardada; nada foi gravado.'); x.codigo = 'COPIA_FALHOU'; x.erroCopia = String(e && e.message || e);
        throw x;
      }
    }
    const resultados = [];
    for (let i = 0; i < comandos.length; i++) {
      const r = await chamar('executar', { comando: comandos[i], usuario: o.usuario || rotuloConta || 'app web' });
      resultados.push(r);
      if (!r.sucesso) { log('Comando "' + comandos[i].tipo + '" recusado: ' + r.erros.join('; '), 'erro'); break; }
    }
    if (o.backup && o.semCopia && resultados.some((r) => r.sucesso && !r.repetido)) { // a escolha vai para a auditoria (so se gravou algo)
      await chamar('auditarSemCopia', { erro: o.semCopia, usuario: o.usuario || rotuloConta || 'app web' });
      log('Gravado SEM a cópia de segurança do dia (escolha registrada no histórico).', 'erro');
    }
    const parou = resultados.findIndex((r) => !r.sucesso);
    if (sinc && resultados.some((r) => r.sucesso && !r.repetido)) sinc.mudou(); // D-082: vai ao Drive sozinho (espera ~5 s)
    return { resultados, parouEm: parou >= 0 ? parou : null };
  }
  window.appFazenda = { chamar, executarComandos, baixarBackup, baixarCopia, restaurarCopia, enviarCopiasAoDrive }; // tela.js (Tela.gravar), historico.js, testes e fases seguintes

  // ---------- Leitura de tabelas para as telas ----------
  // Modelo para as fases A-E: lista com busca (nomes, nunca IDs) -> formulario -> confirmar -> gravar por comando -> mensagem final.
  async function lerTudo(tabela) {
    const r = await chamar('ler', { tabela, limite: 100000 });
    return r.linhas.map((l) => Object.fromEntries(r.colunas.map((c, i) => [c, l[i]])));
  }
  // Fichas (lista, detalhe, emitir, PDF): tela_fichas.js (Fase B)
  function carregarFichas() { if (window.TelaFichas) return window.TelaFichas.carregar(); }
  // 0.0.22 (D-079): ponto central de atualizacao. Depois de gravar (Tela.gravar), as OUTRAS telas se recarregam do banco quando a pessoa
  // entra nelas; a tela em uso nao e mexida (nao pisca e o que esta sendo digitado fica). Cada rota recarrega o mesmo que mostrarTabelas recarrega.
  const W = window;
  const doBanco = (f) => async () => { const l = await chamar('tabelas'); return f(l); };
  atualizador = W.Atualizador.criar({
    inicio: doBanco((l) => W.Nav && W.Nav.atualizar(chamar, l)),
    fichas: () => carregarFichas(),
    safras: () => W.TelaSafras && W.TelaSafras.carregarSafras(),
    aplicar: () => W.TelaEstoque && W.TelaEstoque.carregarAplicar(),
    galpao: () => W.TelaEstoque && W.TelaEstoque.carregarGalpao(),
    tratamento: () => W.TelaTratamento && W.TelaTratamento.carregar(),
    aplicacoes: () => W.TelaPainel && W.TelaPainel.carregarHistorico(),
    painel: () => W.TelaPainel && W.TelaPainel.carregarPainel(),
    talhoes: () => W.TelaCadastros && W.TelaCadastros.carregarAreas(),
    produtos: () => W.TelaCadastros && W.TelaCadastros.carregarProdutos(),
    medidas: () => W.TelaCadastros && W.TelaCadastros.carregarMedidas(),
    sementes: () => W.TelaSementes && W.TelaSementes.carregarSementes(),
    cultivares: () => W.TelaSementes && W.TelaSementes.carregarCultivares(),
    configuracoes: doBanco((l) => { if (W.TelaHistorico) W.TelaHistorico.carregar(); if (W.TelaNotas) W.TelaNotas.carregarConfig(); return W.Nav && W.Nav.atualizar(chamar, l); }),
    consulta: async () => { mostrarTabelas(await chamar('tabelas')); }
  }, (e) => log('Não consegui atualizar a tela: ' + ((e && e.message) || e), 'erro'));
  if (window.Tela) window.Tela.aoGravou = () => atualizador.gravou();
  window.addEventListener('hashchange', () => { if (window.Nav) atualizador.entrou(window.Nav.rotaAtual()); });
  const NOME_TABELA = { areas: 'Área', produtos: 'Produto', sementes: 'Semente', safras: 'Safra', safra_cultivos: 'Parte da safra', grupos: 'Grupo', principios_ativos: 'Princípio ativo', medidas: 'Medida', cultivares: 'Cultivar', codigos: 'Código', aplicacoes: 'Ficha', mov_estoque: 'Movimento de estoque' };
  const el = (tag, txt, css) => { const e = document.createElement(tag); if (txt !== undefined) e.textContent = txt; if (css) e.style.cssText = css; return e; };

  // Atualizar: compara a planilha com o banco e pergunta, para cada duplicidade, qual manter
  async function atualizarComPlanilha() {
    const esquema = await (await fetch('./esquema.json', { cache: 'no-store' })).json();
    const sql = await (await fetch('./esquema.sql', { cache: 'no-store' })).text();
    const r = await chamar('comparar', { dados: leitura.dados, esquema, sql, correcoes: leitura.correcoes || {} });
    const R = $('relatorio'); R.innerHTML = '';
    if (!r.sucesso) {
      mostrarRelatorio(['Nada foi alterado. Esta planilha não serve para atualizar:'].concat(r.erros.map((x) => x.tabela + ': ' + x.msg)), 'erro');
      return;
    }
    const lin = r.resumo.filter((t) => t.novos + t.conflitos + t.bloqueados + t.invalidas > 0);
    const totNovos = r.resumo.reduce((s, t) => s + t.novos, 0), totIguais = r.resumo.reduce((s, t) => s + t.iguais, 0);
    R.appendChild(el('p', 'Comparação de "' + leitura.nome + '" com o banco do aparelho: ' + totNovos + ' registro(s) novo(s), ' + totIguais + ' igual(is) (ignorados), ' + r.conflitos.length + ' em duplicidade para você decidir.', 'margin:0 0 6px;font-weight:600'));
    const ul = el('ul', undefined, 'margin:0 0 8px;padding-left:18px;font-size:13px');
    lin.forEach((t) => ul.appendChild(el('li', (NOME_TABELA[t.tabela] || t.tabela) + ': ' + t.novos + ' novo(s)'
      + (t.conflitos ? ', ' + t.conflitos + ' duplicado(s)' : '') + (t.bloqueados ? ', ' + t.bloqueados + ' bloqueado(s)' : '') + (t.invalidas ? ', ' + t.invalidas + ' inválido(s)' : ''))));
    if (lin.length) R.appendChild(ul);
    if (r.bloqueados.length) R.appendChild(el('p', 'Não serão importados, e o que depende deles também não (valor que deve ser único já existe, ex.: número de ficha repetido): ' + r.bloqueados.slice(0, 5).join('; ') + (r.bloqueados.length > 5 ? '...' : ''), 'color:var(--err);font-size:13px;margin:0 0 8px'));
    if (r.invalidas.length) {
      R.appendChild(el('p', r.invalidas.length + ' linha(s) da planilha têm dado inválido e serão ignoradas (a menos que você corrija abaixo):', 'color:var(--err);font-size:13px;margin:0 0 2px'));
      blocoCorrecoes(r.invalidas, () => atualizarComPlanilha());
    }
    avisosTxt(r.avisos).forEach((x) => R.appendChild(el('p', x, 'font-size:13px;margin:0 0 2px;color:var(--mut)')));
    const escolhas = {};
    let atualizaOk = () => {};
    const pad4 = Tela.numeroFicha; // R9: ficha 0001
    r.conflitos.forEach((c, n) => {
      const ficha = c.tipo === 'ficha';
      const card = el('div', undefined, 'border:1px solid ' + (ficha ? 'var(--err)' : 'var(--borda)') + ';border-radius:10px;padding:10px;margin:0 0 8px;font-size:13px');
      card.appendChild(el('div', (n + 1) + '. ' + (NOME_TABELA[c.tabela] || c.tabela) + ': ' + c.rotulo, 'font-weight:600'));
      card.appendChild(el('div', ficha ? 'Número repetido: o app já tem uma ficha ' + c.rotuloApp + ' e ela é OUTRA ficha. Decida o que fazer com a ficha da planilha.'
        : (c.tipo === 'nome' ? 'Mesmo nome, mas cadastros com IDs diferentes (' + c.rotuloApp + ' no app).' : 'Mesmo ID, com valores diferentes.'), 'color:var(--mut);margin:2px 0 6px'));
      if (ficha) { card.appendChild(el('div', 'No app: ' + c.app.texto, 'margin:2px 0')); card.appendChild(el('div', 'Na planilha: ' + c.nova.texto, 'margin:2px 0 6px')); }
      const grupo = 'dec' + n; escolhas[c.id] = c.sugestao;
      const opcoes = ficha
        ? [['descartar', 'Descartar', 'a ficha da planilha não entra, nem o que depende dela (itens, execuções e movimentos de estoque). Fica registrado na auditoria.'],
          ['renumerar', 'Renumerar', 'a ficha da planilha entra como n. ' + pad4(c.novoNumero) + '. Fica registrado na própria ficha (observações) e na auditoria.']]
        : [['app', 'Manter o do app', c.app.texto], ['planilha', 'Usar o da planilha', c.nova.texto]].concat(c.podeNovo ? [['novo', 'Importar como produto DIFERENTE', 'entra como mais um cadastro, com o nome da planilha (' + c.rotulo + '), ao lado de ' + c.rotuloApp + ' do app']] : []);
      opcoes.forEach(([val, rot, txt]) => {
        const lab = el('label', undefined, 'display:block;margin:4px 0;line-height:1.35');
        const rd = document.createElement('input'); rd.type = 'radio'; rd.name = grupo; rd.value = val; rd.checked = c.sugestao === val; rd.style.marginRight = '6px';
        rd.onchange = () => { escolhas[c.id] = val; atualizaOk(); };
        lab.appendChild(rd); lab.appendChild(el('b', rot + (!ficha && c.maisRecente && c.sugestao === val ? ' (mais recente)' : '') + ': ')); lab.appendChild(document.createTextNode(txt));
        card.appendChild(lab);
      });
      if (c.campos.length) card.appendChild(el('div', 'Campos diferentes: ' + c.campos.map((x) => x.col + ' (app: ' + (x.app === null ? 'vazio' : x.app) + ' / planilha: ' + (x.nova === null ? 'vazio' : x.nova) + ')').join('; ') + (c.totalCampos > c.campos.length ? '...' : ''), 'color:var(--mut);margin-top:4px;word-break:break-word'));
      R.appendChild(card);
    });
    const fim = (c) => chamar('cancelarComparacao').then(() => { if (c) mostrarRelatorio(['Atualização cancelada. Nada foi alterado.']); });
    async function aplicar(parcial, opc) {
      opc = opc || {};
      const m = await chamar('mesclar', { decisoes: escolhas, parcial, arquivo: leitura.nome, usuario: rotuloConta || 'app web', simular: !!opc.simular, confirmaProdutos: !!opc.confirmaProdutos });
      if (m.simulacao) { mostrarSimulacao(m, (conf) => aplicar(true, { confirmaProdutos: conf })); return; }
      if (!m.sucesso) {
        mostrarRelatorio(['NADA foi alterado; o banco anterior foi mantido. Problemas encontrados:'].concat(m.erros.map((x) => x.tabela + ': ' + x.msg)), 'erro');
        if (m.erros.every((x) => x.tipo === 'dado')) {
          const b = el('button', 'Atualizar só com o que for válido (mostra antes o que seria descartado)'); b.className = 'sec';
          b.onclick = () => tarefa(b, 'Simulando...', () => aplicar(true, { simular: true }));
          $('relatorio').appendChild(b);
        }
        log('Atualização recusada: ' + m.erros.length + ' problema(s).', 'erro'); return;
      }
      mostrarTabelas(m.tabelas);
      if (sinc) sinc.mudou();
      const txt = ['Atualização concluída com "' + leitura.nome + '".'];
      m.contagem.filter((c) => c.inseridos + c.atualizados + c.mantidos + c.bloqueados > 0).forEach((c) => txt.push((NOME_TABELA[c.tabela] || c.tabela) + ': ' + c.inseridos + ' inserido(s), ' + c.atualizados + ' atualizado(s) pela planilha, ' + c.mantidos + ' mantido(s) do app'));
      if (m.fichas && m.fichas.length) {
        txt.push('Fichas com número repetido (decisão registrada na auditoria):');
        m.fichas.forEach((f) => txt.push('ficha ' + pad4(f.de) + (f.acao === 'renumerar' ? ' renumerada para ' + pad4(f.para) + ' (nota na observação da ficha)' : ' descartada, com o que dependia dela')));
      }
      if (m.saldos.length) { txt.push('ESTOQUE recalculado (saldo inicial + movimentos confirmados):'); m.saldos.forEach((s) => txt.push(s)); }
      if (m.descartes.length) { txt.push('DESCARTADOS (' + m.descartes.length + '):'); m.descartes.forEach((x) => txt.push(x.tabela + ': ' + x.msg)); }
      mostrarRelatorio(txt);
      log('Banco atualizado com a planilha "' + leitura.nome + '".', 'ok');
    }
    const rotuloOk = 'Aplicar atualização (' + totNovos + ' novo(s), ' + r.conflitos.length + ' decisão(ões))';
    const ok = el('button', rotuloOk);
    atualizaOk = () => {
      const falta = r.conflitos.filter((c) => c.tipo === 'ficha' && !escolhas[c.id]).length;
      ok.disabled = falta > 0; ok.textContent = falta > 0 ? 'Decida ' + falta + ' ficha(s) de número repetido para continuar' : rotuloOk;
    };
    atualizaOk();
    ok.onclick = () => tarefa(ok, 'Atualizando...', () => aplicar(false));
    const cancela = el('button', 'Cancelar (não altera nada)'); cancela.className = 'sec'; cancela.onclick = () => fim(true);
    R.appendChild(ok); R.appendChild(cancela);
  }

  $('arquivoXlsm').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    await tarefa($('btnImportarXlsm'), 'Lendo...', async () => {
      mostrarRelatorio(['Lendo a planilha...']);
      leitura = { nome: f.name, dados: await window.LerXlsm(f) };
      const tabs = await chamar('tabelas');
      const linhas = tabs.reduce((s, t) => s + t.linhas, 0);
      if (!linhas) { await importarXlsm(false); return; } // banco vazio: nada a decidir
      const R = $('relatorio'); R.innerHTML = '';
      R.appendChild(el('p', 'O banco deste aparelho já tem ' + linhas + ' linhas. O que fazer com "' + f.name + '"? (antes, o app guarda uma cópia de segurança do banco atual)', 'margin:0 0 6px;font-weight:600'));
      const atual = el('button', 'Atualizar: juntar com o que já existe (você decide as duplicidades)');
      atual.onclick = () => tarefa(atual, 'Comparando...', async () => { await atualizarComPlanilha(); await copiaDeRisco('atualizar com a planilha "' + f.name + '"', $('relatorio')); });
      const subst = el('button', 'Substituir: apagar o banco atual e usar só a planilha'); subst.className = 'sec';
      subst.onclick = () => tarefa(subst, 'Importando...', async () => { if (!confirm('SUBSTITUIR troca os dados atuais do aparelho pelos da planilha (antes, o app guarda uma cópia de segurança). Continuar?')) return; await copiaDeRisco('substituir pela planilha "' + f.name + '"', null); await importarXlsm(false); oferecerUltimaCopia(); });
      const canc = el('button', 'Cancelar'); canc.className = 'sec'; canc.onclick = () => mostrarRelatorio(['Importação cancelada. Nada foi alterado.']);
      R.appendChild(atual); R.appendChild(subst); R.appendChild(canc);
    });
  };
  // Depois do Substituir: o relatorio ja foi redesenhado; o botao de baixar a copia de risco vai no fim dele
  async function oferecerUltimaCopia() {
    const c = (await chamar('copias')).find((x) => x.tipo === 'risco');
    if (!c) return;
    const b = el('button', 'Baixar a cópia de antes da importação (.db)'); b.className = 'sec';
    b.onclick = () => tarefa(b, 'Baixando...', () => baixarCopia(c));
    $('relatorio').appendChild(b);
  }
  // Banco novo: so as tabelas do esquema (esquema.sql, gerado de esquema/colunas.csv)
  $('btnNovoVazio').onclick = () => tarefa($('btnNovoVazio'), 'Criando...', async () => {
    if (!confirm('Criar um banco VAZIO (só o esquema) SUBSTITUI o banco deste aparelho. Continuar?')) return;
    const sql = await (await fetch('./esquema.sql', { cache: 'no-store' })).text();
    mostrarTabelas(await chamar('vazio', { sql }));
    if (sinc) sinc.mudou();
    log('Banco vazio criado com o esquema.', 'ok');
  });
  // Bloco "Avancado" (D-082): troca manual, com as mesmas copias antes da sincronizacao automatica (nada se apaga)
  $('btnBancoEnviar').onclick = () => tarefa($('btnBancoEnviar'), 'Enviando...', async () => {
    if (!confirm('Isto SUBSTITUI o banco que está no Drive pelo deste aparelho. O do Drive fica guardado como cópia na mesma pasta. Continuar?')) return;
    await sinc.forcar('aparelho');
    log('Banco deste aparelho enviado ao Drive (o anterior do Drive ficou guardado como cópia).', 'ok');
  });
  $('btnBancoReceber').onclick = () => tarefa($('btnBancoReceber'), 'Recebendo...', async () => {
    if (!confirm('Isto SUBSTITUI o banco deste aparelho pelo do Drive. O deste aparelho fica guardado numa cópia de segurança. Continuar?')) return;
    await sinc.forcar('drive');
    log('Banco do Drive carregado neste aparelho (o anterior ficou numa cópia de segurança).', 'ok');
  });

  // ---------- Sincronizacao automatica (D-082) ----------
  const CHAVE_SINC = 'gestao_sincronizacao_drive';
  const irDrive = () => { if (location.hash !== '#/banco') location.hash = '#/banco'; else { const sec = $('cfg-drive'); if (sec) sec.scrollIntoView(); } };
  sinc = window.Sincronizar.criar({
    drive: driveCli,
    banco: {
      exportar: () => chamar('exportar'),
      importar: async (bytes) => { mostrarTabelas(await chamar('importar', { bytes })); },
      vazio: async () => (await chamar('tabelas')).reduce((s, t) => s + t.linhas, 0) === 0,
      copia: async (motivo, origem) => {
        const r = await chamar('fazerCopia', { tipo: 'risco', motivo, origem }); // origem: a poda nunca apaga a mais nova (achado 6)
        if (r.criada) { log('Cópia de segurança guardada no aparelho antes de: ' + motivo + '.', 'ok'); enviarCopiasAoDrive(); }
        if (window.TelaHistorico) window.TelaHistorico.carregar();
        return r;
      }
    },
    guardar: {
      ler: () => { try { return JSON.parse(localStorage.getItem(CHAVE_SINC) || 'null'); } catch (e) { return null; } },
      gravar: (r) => { try { localStorage.setItem(CHAVE_SINC, JSON.stringify(r)); } catch (e) { /* so em memoria */ } }
    },
    acesso: situacaoAcesso,
    online: () => navigator.onLine !== false,
    aoMudar: mostrarSincronizacao
  });
  // Indicador do topo + quadro do Drive em Configuracoes
  const CLASSE_SINC = { conflito: ' alerta', reconectar: ' alerta', erro: ' alerta', atualizar: ' alerta', 'sem-internet': ' aviso', desligado: ' cinza' };
  const minuscula = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  function mostrarSincronizacao(s) {
    const ind = $('indicadorSinc');
    if (ind) { ind.textContent = s.texto; ind.className = 'selo-sinc' + (CLASSE_SINC[s.tipo] || ''); }
    const t = $('tileSinc'); if (t) t.textContent = s.texto;
    const u = $('tileUltimaSinc');
    if (u) u.textContent = s.ultimaSinc ? new Date(s.ultimaSinc).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'ainda não';
    const box = $('sincConflito');
    if (box) {
      box.hidden = s.tipo !== 'conflito';
      if (s.tipo === 'conflito' && s.conflito) {
        $('btnManterAparelho').textContent = 'Manter ' + minuscula(s.conflito.aparelho);
        $('btnManterDrive').textContent = 'Manter ' + minuscula(s.conflito.drive);
      }
    }
    if (s.tipo === 'atualizar' && s.erro) log('Sincronização com o Drive: ' + s.erro, 'erro'); // D-084: nada foi trazido nem enviado
    if (s.tipo === 'erro' && s.erro) log('Sincronização com o Drive: ' + Tela.erroSimples(s.erro) + ' (as mudanças continuam neste aparelho; tento de novo depois).');
    atualizarConta(rotuloConta);
  }
  $('indicadorSinc').onclick = () => { if (situacaoAcesso() === 'vencido') reconectar(); irDrive(); };
  $('btnSincronizar').onclick = () => tarefa($('btnSincronizar'), 'Sincronizando...', () => sinc.sincronizar());
  const escolha = (qual, btn, rot) => () => tarefa(btn, 'Trocando...', async () => { await sinc.escolher(qual); log(rot, 'ok'); });
  $('btnManterAparelho').onclick = escolha('aparelho', $('btnManterAparelho'), 'Mantido o banco deste aparelho e enviado ao Drive. O que estava no Drive ficou guardado como cópia na pasta do app.');
  $('btnManterDrive').onclick = escolha('drive', $('btnManterDrive'), 'Mantido o banco do Drive. O deste aparelho ficou numa cópia de segurança (Histórico de mudanças).');
  // Quando sincronizar sozinho: ao abrir (depois do banco), ao voltar a internet, ao voltar para o app e a cada minuto (acesso venceu?)
  let ultimaOlhada = 0;
  function olhar() { ultimaOlhada = Date.now(); return sinc.sincronizar(); }
  window.addEventListener('online', () => bancoPronto.then(olhar, () => {}));
  window.addEventListener('offline', () => sinc.conferir());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - ultimaOlhada > 60000) bancoPronto.then(olhar, () => {}); });
  setInterval(() => {
    const pre = sinc.conferir(), tipo = sinc.situacao().tipo;
    if (pre === 'consultar' && sinc.registro().pendente && (tipo === 'sem-internet' || tipo === 'erro')) bancoPronto.then(olhar, () => {});
  }, 60000);

  // ---------- Offline ----------
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then(() => log('Modo offline preparado.'), (e) => { log('Offline indisponível: ' + e.message); mostrarVersao(true); });
    // P-38: confere quando o service worker esta ATIVO (e de novo se a versao nova assumir), sem esperar tempo fixo
    navigator.serviceWorker.ready.then(() => mostrarVersao(true));
    navigator.serviceWorker.addEventListener('controllerchange', () => mostrarVersao(true));
  }

  mostrarVersao(!('serviceWorker' in navigator)); // primeira olhada; a final vem do serviceWorker.ready
  mostrarAparelho();
  if (restaurarAcesso()) log('Login anterior ainda vale (até ' + new Date(validoAte).toLocaleTimeString('pt-BR') + ').', 'ok');
  atualizarConta(rotuloConta);
  sinc.conferir(); // indicador ja certo antes do banco abrir (ex.: "Reconectar ao Google")
  if (!configurado()) log('Falta colocar o ID do cliente em config.js (veja LEIA-ME.md, passo 2).', 'erro');
  // Trava de UMA aba/janela (Web Locks): quem chega depois recebe aviso e nao abre o banco (A43). O bloqueio some sozinho ao fechar a aba.
  function travarUmaAba() {
    if (!navigator.locks) return Promise.resolve(true); // navegador antigo: fica so a mensagem de erro do banco
    return new Promise((resolve) => {
      navigator.locks.request('fazenda-gestao-uma-aba', { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(false); return undefined; }
        resolve(true);
        return new Promise(() => {}); // segura o bloqueio ate a aba fechar
      });
    });
  }
  travarUmaAba().then((livre) => {
    if (livre) { iniciarBanco(); return; }
    $('sqlite').textContent = 'não abriu (outra aba)';
    bancoRecusou(new Error('O app já está aberto em outra aba ou janela. Feche as outras e recarregue.'));
    falha('O app já está aberto em outra aba ou janela (inclusive o app da tela inicial). Use só uma por vez: feche as outras e recarregue esta.');
  });
})();
