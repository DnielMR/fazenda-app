// Banco SQLite no aparelho (worker). Guarda em OPFS com o modo "sahpool"
// (nao exige cabecalhos especiais do servidor; funciona no Safari 16.4+).
import sqlite3InitModule from './lib/sqlite3.mjs';
import { executarComando, conferirSafras, safrasComProblema, problemasNovosDeSafra, fabricaLer } from './escrita.js';
import { conferirUnidadeEstoque, opcoesUnidadeEstoque, rotuloParteSafra, conferirJuncaoProdutos, textosDoProduto, chaveNome, vinculosNaMescla,
  textoPrecisaRefazer, RELACOES_PRODUTO, precisaCopiaDoDia, copiasParaApagar, nomeCopia, MAX_COPIAS } from './regras.js';
import { situacaoMigracao, erroVersaoNova, migrar, aplicarMigracoes, suspenderProtecoes } from './migracao.js';

const NOME = '/fazenda.db';
let sqlite3 = null, pool = null, db = null;

function abrir() {
  db = new pool.OpfsSAHPoolDb(NOME);
  db.exec('PRAGMA foreign_keys=ON');
}

// D-084: toda entrada de banco passa por aqui antes de ser usada. Mais novo que o app: recusa (nada gravado).
// Estrutura antiga: copia de seguranca do banco como chegou (D-068) e depois a migracao (tudo ou nada, com auditoria).
async function migrarSePreciso(origem) {
  const s = situacaoMigracao(db);
  if (s.maisNova) throw erroVersaoNova(s.versao, s.alvo);
  if (!s.precisa) return null;
  try { await fazerCopia('risco', 'antes de atualizar a estrutura do banco (' + origem + ')', { podar: false }); } catch (e) {
    throw new Error('Não consegui guardar a cópia de segurança antes de atualizar a estrutura do banco; nada foi mudado. Feche e abra o app de novo. (' + String((e && e.message) || e) + ')');
  }
  return migrar(db, { origem });
}

async function iniciar() {
  if (db) return { versao: sqlite3.version.libVersion, jaAberto: true };
  sqlite3 = await sqlite3InitModule({ print: () => {}, printErr: () => {} });
  pool = await sqlite3.installOpfsSAHPoolVfs({
    name: 'fazenda-sah', directory: '/fazenda-sah', initialCapacity: 6
  });
  abrir();
  let migracao = null;
  try { migracao = await migrarSePreciso('abrir o app'); } catch (e) { db.close(); db = null; throw e; } // mais novo que o app: nao usa (nem envia ao Drive)
  return { versao: sqlite3.version.libVersion, migracao };
}

function listaTabelas() {
  const nomes = db.selectValues("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return nomes.map((n) => ({ nome: n, linhas: db.selectValue('SELECT count(*) FROM "' + n + '"') }));
}

function exportar() { return sqlite3.capi.sqlite3_js_db_export(db); }

// Troca o banco por outro arquivo (abrir .db, trazer do Drive, restaurar copia). Se o novo nao servir, volta ao anterior.
// D-084: o novo passa pela migracao (mais novo que o app: recusa e o anterior continua).
async function substituir(bytes, validar) {
  const antes = exportar();
  db.close(); db = null;
  try {
    await pool.importDb(NOME, new Uint8Array(bytes));
    abrir();
    validar();
    await migrarSePreciso('receber um banco (arquivo, Drive ou cópia)');
  } catch (e) {
    if (db) { db.close(); db = null; }
    await pool.importDb(NOME, antes);
    abrir();
    throw e;
  }
}
function exigirEsquema() {
  const t = db.selectValues("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('areas','produtos','aplicacoes')");
  if (t.length < 3) throw new Error('Este arquivo não parece um banco da fazenda (faltam as tabelas áreas, produtos ou aplicações). O banco anterior foi mantido.');
}

// ---------- Conferencia de cada valor ANTES do INSERT (I3, I5, I11; A50) ----------
// As tabelas sao STRICT (o SQLite recusa texto em coluna numerica), mas a mensagem dele nao diz a coluna
// nem o valor. Aqui cada linha e conferida e a mensagem diz: coluna, valor e o que esta errado.
// Cada problema leva {ts, col, colNome, valor, kind, opcoes} para a tela oferecer a CORRECAO (campo para digitar o valor certo).
// correcoes: { "tabela|linhaExcel|coluna": { valor } ou { diferente: true } (nome parecido importado como outro cadastro)
// ou { mesmo: true } (P-34: e o MESMO produto: a linha sai e tudo que apontava para o ID dela passa para o ID da outra) }.
const ERRO_EXCEL = /^#(N\/D|N\/A|VALOR!|VALUE!|REF!|DIV\/0!|NOME\?|NAME\?|NUM!|NULL!|NULO!)/i;
const ISO = /^\d{4}-\d{2}-\d{2}/;
// medidasExtra: medidas ja no banco (objetos); as da planilha entram por cima (mesma sigla = a da planilha)
function contextoPlanilha(dados, esquema, medidasExtra, correcoes) {
  const porSigla = new Map((medidasExtra || []).map((m) => [String(m.sigla), m])), nomes = new Map(), avisos = [], nomesExatos = new Map(), nomesVistos = new Map();
  const tm = esquema.tabelas.find((t) => t.sql === 'medidas'), dm = tm && dados[tm.tabela];
  if (dm) {
    const i = tm.colunas.findIndex((c) => c.sql === 'sigla');
    for (const l of dm.linhas) if (l.v[i] !== null && l.v[i] !== '') { const o = {}; tm.colunas.forEach((c, j) => { o[c.sql] = l.v[j] === '' ? null : l.v[j]; }); o.sigla = String(o.sigla); porSigla.set(o.sigla, o); }
  }
  const medidas = [...porSigla.values()], med = new Set(porSigla.keys());
  const tp = esquema.tabelas.find((t) => t.sql === 'produtos'), dp = tp && dados[tp.tabela];
  if (dp) { const i = tp.colunas.findIndex((c) => c.sql === 'id_produto'), n = tp.colunas.findIndex((c) => c.sql === 'nome'); for (const l of dp.linhas) nomes.set(l.v[i], l.v[n]); }
  return { med, medidas, opcoesEstoque: opcoesUnidadeEstoque(medidas), nomes, avisos, nomesExatos, nomesVistos, corr: correcoes || {}, corrigidos: [],
    prontas: new Map(), juncao: {}, juntados: [], relVistas: new Map() }; // P-34: linhas prontas, ID que sai -> ID que fica
}
// Mensagem do SQLite em portugues simples (diz a coluna; o valor e a linha o chamador ja informa)
function msgSql(e) {
  const m = String(e.message || e).replace(/^.*?SQLITE_/, 'SQLITE_');
  let x;
  if ((x = /NOT NULL constraint failed: (\S+)/.exec(m))) return 'campo obrigatório vazio (' + x[1] + ')';
  if ((x = /UNIQUE constraint failed: (\S+)/.exec(m))) return 'valor repetido: já existe outro registro igual em ' + x[1] + ' (maiúscula/minúscula e espaços nas pontas não diferenciam)';
  if ((x = /CHECK constraint failed: (.+)$/.exec(m))) return 'valor fora do permitido: ' + x[1];
  if ((x = /cannot store (\w+) value in (\w+) column (\S+)/.exec(m))) return 'tipo errado: ' + x[1] + ' em coluna ' + x[2] + ' (' + x[3] + ')';
  if ((x = /CONSTRAINT_TRIGGER\b.*?:\s*(?:sqlite3 result code \d+:\s*)?(.+)$/.exec(m))) return x[1]; // protecao do banco (D-084)
  return m;
}
// problema vindo do SQLite (NOT NULL, UNIQUE, CHECK): descobre a coluna pela mensagem
function problemaSql(t, l, e, ctx) {
  const m = String(e.message || e); let col = null, x;
  if ((x = /failed: \w+\.(\w+)/.exec(m))) col = x[1]; else if ((x = /CHECK constraint failed: \(?(\w+)/.exec(m))) col = x[1];
  const i = col ? t.colunas.findIndex((c) => c.sql === col) : -1, c = i >= 0 ? t.colunas[i] : null;
  return { msg: msgSql(e), col: c && c.sql, colNome: c && c.coluna, valor: c ? l.v[i] : null, kind: 'sql', opcoes: c && (c.unidade ? ctx.opcoesEstoque : c.dominio) };
}
const detalhe = (t, p) => ({ ts: t.sql, col: p.col || null, colNome: p.colNome || null, valor: p.valor === undefined ? null : p.valor, kind: p.kind || null, opcoes: p.opcoes || null, soMesmo: !!p.soMesmo });
// devolve { v: valores prontos para gravar, msg: motivo da recusa ou null (+ detalhes do problema) }
function preparar(t, l, ctx) {
  const v = l.v.map((x) => (x === '' ? null : x));
  let reescrita = false, juntarCom = null;
  t.colunas.forEach((c, i) => { // P-34: ligacao para um produto juntado passa para o ID que ficou
    const m = c.ref && ctx.juncao[c.ref];
    if (m && v[i] !== null && m.has(v[i])) { v[i] = m.get(v[i]); reescrita = true; }
  });
  for (let i = 0; i < t.colunas.length; i++) {
    const c = t.colunas[i];
    const cr = ctx.corr[t.sql + '|' + l.r + '|' + c.sql];
    if (cr && cr.valor !== undefined) { // correcao digitada pelo usuario na tela
      ctx.corrigidos.push({ tabela: t.sql, linha: l.r, id: v[0], col: c.sql, antes: v[i], depois: cr.valor === '' ? null : cr.valor });
      v[i] = cr.valor === '' ? null : cr.valor;
    }
    let x = v[i];
    if (x === null) continue;
    const onde = 'coluna "' + c.coluna + '": valor "' + x + '" ';
    const nao = (kind, texto, opcoes) => ({ msg: onde + texto, col: c.sql, colNome: c.coluna, valor: x, kind, opcoes });
    if (typeof x === 'string') {
      if (ERRO_EXCEL.test(x)) return nao('erro_excel', 'é um erro de fórmula do Excel (corrija a célula na planilha ou digite o valor certo aqui)');
      if (c.nome_unico) {
        x = x.trim(); v[i] = x === '' ? null : x; if (x === '') continue; // I11: espaco nas pontas nao conta
        // parecido = mesma chave do app (chaveNome: sem maiuscula, acento nem espaco); exato = o que o SQLite (NOCASE) nao aceita duas vezes
        const exato = t.sql + '|' + c.sql + '|' + x.toLowerCase(), ka = t.sql + '|' + c.sql + '|' + chaveNome(x);
        const antesE = ctx.nomesExatos.get(exato), antesA = ctx.nomesVistos.get(ka);
        if (antesE === undefined) ctx.nomesExatos.set(exato, l.r);
        if (antesA === undefined) ctx.nomesVistos.set(ka, l.r);
        if (antesA !== undefined && antesA !== l.r) {
          const igual = antesE !== undefined && antesE !== l.r; // so muda maiuscula: o banco nao aceita os dois (so juntar ou renomear)
          if (cr && cr.mesmo && t.sql === 'produtos') juntarCom = { linha: antesA, col: c.sql, nome: x }; // confere depois de ler a linha toda
          else if (cr && cr.diferente && !igual) ctx.corrigidos.push({ tabela: t.sql, linha: l.r, id: v[0], col: c.sql, antes: x, depois: x, diferente: true, parecido: antesA });
          else if (igual && t.sql !== 'produtos') return nao('repetido', 'é o mesmo nome da linha ' + antesE + ' (sem diferenciar maiúscula e espaços); digite outro nome');
          else if (igual) return Object.assign(nao('parecido', 'é o mesmo nome da linha ' + antesA + ' (só muda maiúscula ou espaço). Se for o MESMO produto, junte os dois; se for outro, digite outro nome.'), { soMesmo: true }); // J-2
          else return nao('parecido', 'tem nome parecido com o da linha ' + antesA + ' (só muda acento ou espaço). É o mesmo ' + (t.sql === 'produtos' ? 'produto' : 'cadastro') + ' ou outro diferente?');
        }
      }
    }
    if (c.tipo === 'dec' || c.tipo === 'int') {
      if (typeof x === 'string') {
        // Excel guarda numero sempre com ponto; so TEXTO digitado vem com virgula (estilo brasileiro). Converte o que nao e ambiguo.
        const s = x.trim(); let n = null;
        if (/^-?\d+(\.\d+)?$/.test(s) && !/^-?\d{1,3}\.\d{3}$/.test(s)) n = Number(s); // 1.5 ou 1500 (1.500 e ambiguo)
        else if (/^-?\d+,\d+$/.test(s)) n = Number(s.replace(',', '.')); // 1,5
        else if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) n = Number(s.replace(/\./g, '').replace(',', '.')); // 1.500,50
        if (n === null) return nao('numero', /^-?\d{1,3}\.\d{3}$/.test(s) ? 'é ambíguo (1.500 pode ser mil e quinhentos ou um e meio); digite o número certo' : 'não é número');
        if (n !== Number(s) && ctx.avisos.length < 20) ctx.avisos.push({ tabela: t.sql, linha: l.r, msg: onde + 'foi lido como ' + n + ' (vírgula decimal brasileira)' });
        x = n; v[i] = x;
      }
      if (c.tipo === 'int' && !Number.isInteger(x)) return nao('numero', 'deveria ser número inteiro');
    } else if (c.tipo === 'data' || c.tipo === 'datahora') {
      if (typeof x !== 'string' || !ISO.test(x)) return nao('data', 'não é uma data válida (digite como AAAA-MM-DD)');
    } else if (c.tipo === 'enum' && c.dominio && !c.dominio.includes(String(x))) {
      return nao('enum', 'está fora das opções permitidas', c.dominio);
    }
    if (c.unidade) { const pu = conferirUnidadeEstoque(x, ctx.medidas); if (pu) return nao('unidade', pu, ctx.opcoesEstoque); } // unidade de estoque: so Quantidade (I-2)
  }
  if (juntarCom) return juntarLinha(t, l, v, juntarCom, ctx);
  if (t.classe === 'relacao') { // depois de juntar produtos, o mesmo par pode aparecer duas vezes: fica um so
    const k = t.sql + '|' + JSON.stringify(v), antes = ctx.relVistas.get(k);
    ctx.relVistas.set(k, !!(antes || reescrita));
    if (antes !== undefined && (antes || reescrita)) return { v, msg: null, pular: true };
  }
  ctx.prontas.set(t.sql + '|' + l.r, v);
  return { v, msg: null };
}
// P-34: o usuario disse que esta linha e o MESMO produto da linha j.linha. A linha sai (nao e gravada); o ID dela passa a
// apontar para o ID da outra em todas as tabelas lidas depois (movimentos, vinculos, fichas...); o saldo inicial soma.
function juntarLinha(t, l, v, j, ctx) {
  const col = (vals, nome) => vals[t.colunas.findIndex((c) => c.sql === nome)];
  const objeto = (vals) => (vals ? Object.fromEntries(t.colunas.map((c, i) => [c.sql, vals[i]])) : null);
  const ficaV = ctx.prontas.get(t.sql + '|' + j.linha), fica = objeto(ficaV), sai = objeto(v);
  const motivo = conferirJuncaoProdutos(fica, sai);
  const ic = t.colunas.findIndex((c) => c.sql === j.col);
  if (motivo) return { msg: 'coluna "' + t.colunas[ic].coluna + '": valor "' + j.nome + '" é parecido com o da linha ' + j.linha + ', mas ' + motivo, col: j.col, colNome: t.colunas[ic].coluna, valor: j.nome, kind: 'parecido' };
  (ctx.juncao[t.sql] = ctx.juncao[t.sql] || new Map()).set(v[0], ficaV[0]);
  const somar = (nome) => Number(col(v, nome)) || 0;
  ctx.juntados.push({ fica: ficaV[0], sai: v[0], saldo_inicial: somar('saldo_inicial'), saldo_atual: somar('saldo_atual') });
  ctx.corrigidos.push({ tabela: t.sql, linha: l.r, id: v[0], col: j.col, antes: j.nome, depois: fica.nome, juntado: true, parecido: j.linha, fica: ficaV[0] });
  return { v, msg: null, pular: true };
}
// Depois de gravar as linhas: o produto que ficou recebe o saldo do que saiu e o texto de grupo/principio e refeito pela
// rotina unica (C8), porque agora tem os vinculos dos dois.
function aplicarJuncoes(conn, ctx) {
  if (!ctx.juntados.length) return;
  const ler = fabricaLer(conn);
  for (const j of ctx.juntados) {
    conn.exec({ sql: 'UPDATE produtos SET saldo_inicial = saldo_inicial + ?, saldo_atual = saldo_atual + ? WHERE id_produto = ?', bind: [j.saldo_inicial, j.saldo_atual, j.fica] });
    const tx = textosDoProduto(j.fica, ler);
    conn.exec({ sql: 'UPDATE produtos SET grupo = ?, principios_ativos = ? WHERE id_produto = ?', bind: [tx.grupo, tx.principios_ativos, j.fica] });
  }
}

// ---------- Atualizar (mesclar) com planilha: comparar e decidir (D-050) ----------
let tmp = null, plano = null, esqAtual = null, nomesProd = new Map(), avisosTmp = [], corrigidosTmp = [];
const NAO_CONTA = ['criado_em', 'atualizado_em'];
const semAcento = (v) => String(v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const mesmo = (a, b) => {
  const x = (a === '' ? null : a), y = (b === '' ? null : b);
  if (x === null || y === null) return x === y;
  if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) < 1e-9;
  return String(x) === String(y);
};
function pkDe(tab) {
  return db.selectArrays('PRAGMA table_info("' + tab + '")').filter((r) => r[5] > 0).sort((a, b) => a[5] - b[5]).map((r) => r[1]);
}
function unicasDe(tab, pk) { // colunas com UNIQUE sozinho (nome, numero...), fora a chave
  const out = [];
  for (const ix of db.selectArrays('PRAGMA index_list("' + tab + '")')) {
    if (ix[2] !== 1 || ix[4] === 1) continue; // so unicos e nao parciais
    const cs = db.selectValues('SELECT name FROM pragma_index_info(?)', [ix[1]]);
    if (cs.length === 1 && !pk.includes(cs[0])) out.push(cs[0]);
  }
  return out;
}
function carregarTmp(dados, esquema, sql, correcoes) {
  if (tmp) tmp.close();
  tmp = new sqlite3.oo1.DB(':memory:');
  tmp.exec('PRAGMA foreign_keys=OFF');
  tmp.exec(sql);
  const invalidas = [];
  const ctx = contextoPlanilha(dados, esquema, db.selectObjects('SELECT * FROM medidas'), correcoes);
  nomesProd = ctx.nomes; avisosTmp = ctx.avisos; corrigidosTmp = ctx.corrigidos;
  for (const t of esquema.tabelas) {
    const d = dados[t.tabela]; if (!d || !d.linhas.length) continue;
    const ins = t.colunas.map((c) => c.sql);
    const stmt = tmp.prepare('INSERT INTO ' + t.sql + ' (' + ins.join(',') + ') VALUES (' + ins.map(() => '?').join(',') + ')');
    try {
      for (const l of d.linhas) {
        try {
          const p = preparar(t, l, ctx);
          if (p.msg) { invalidas.push(Object.assign({ tabela: t.sql, linha: l.r, msg: p.msg }, detalhe(t, p))); continue; }
          if (p.pular) continue; // P-34: linha juntada a outra (ou vinculo repetido depois de juntar)
          stmt.bind(p.v).step();
        }
        catch (e) { const q = problemaSql(t, l, e, ctx); invalidas.push(Object.assign({ tabela: t.sql, linha: l.r, msg: q.msg }, detalhe(t, q))); }
        finally { try { stmt.reset(); } catch (x) { /* reset repete o erro do step (A51) */ } }
      }
    } finally { stmt.finalize(); }
  }
  aplicarJuncoes(tmp, ctx);
  return invalidas;
}
// Ultima movimentacao de cada lado (app e planilha usam as mesmas consultas)
function contexto(conn, tab, o) {
  const dia = (v) => (v ? String(v).slice(0, 10) : null);
  const movProduto = (id) => {
    const m = conn.selectArrays("SELECT data, tipo, quantidade_assinada FROM mov_estoque WHERE id_produto=? AND situacao='Confirmada' ORDER BY data DESC, criado_em DESC LIMIT 1", [id])[0];
    const n = conn.selectValue("SELECT count(*) FROM mov_estoque WHERE id_produto=? AND situacao='Confirmada'", [id]);
    return { m, n };
  };
  if (tab === 'produtos' || tab === 'sementes') {
    const { m, n } = movProduto(o.id_produto);
    const p = conn.selectArrays('SELECT saldo_atual, unidade_base, atualizado_em FROM produtos WHERE id_produto=?', [o.id_produto])[0];
    return {
      data: m ? dia(m[0]) : (p ? dia(p[2]) : null),
      texto: (m ? 'última movimentação ' + dia(m[0]) + ', ' + m[1] + ' (' + m[2] + ')' : 'sem movimentação de estoque') + '; ' + n + ' movimento(s)'
        + (p ? '; saldo ' + p[0] + ' ' + p[1] : '; produto não encontrado')
    };
  }
  if (tab === 'areas') {
    const f = conn.selectArrays('SELECT a.numero, a.data_emissao, a.situacao FROM aplicacao_areas aa JOIN aplicacoes a ON a.id_aplicacao = aa.id_aplicacao WHERE aa.id_area=? ORDER BY a.data_emissao DESC, a.numero DESC LIMIT 1', [o.id_area])[0];
    const e = conn.selectArrays('SELECT data_efetiva FROM execucao_itens WHERE id_area=? ORDER BY data_efetiva DESC LIMIT 1', [o.id_area])[0];
    const datas = [f && dia(f[1]), e && dia(e[0])].filter(Boolean).sort();
    return {
      data: datas.length ? datas[datas.length - 1] : dia(o.atualizado_em),
      texto: (f ? 'última ficha n. ' + f[0] + ' de ' + dia(f[1]) + ' (' + f[2] + ')' : 'sem ficha') + (e ? '; última execução ' + dia(e[0]) : '; sem execução')
    };
  }
  if (tab === 'aplicacoes') {
    const id = o.id_aplicacao;
    const areas = conn.selectValues('SELECT area_nome FROM aplicacao_areas WHERE id_aplicacao=?', [id]).join(', ');
    const prods = conn.selectValues('SELECT produto_nome FROM aplicacao_itens WHERE id_aplicacao=?', [id]).join(', ');
    const ex = conn.selectArrays('SELECT count(*), max(data_efetiva) FROM execucao_itens WHERE id_aplicacao=?', [id])[0];
    const mv = conn.selectValue('SELECT count(*) FROM mov_estoque WHERE id_aplicacao=?', [id]);
    return {
      data: ex[1] ? dia(ex[1]) : dia(o.data_emissao),
      texto: 'ficha n. ' + o.numero + ', emitida em ' + dia(o.data_emissao) + ' (' + o.situacao + '); área(s): ' + (areas || '-') + '; produto(s): ' + (prods || '-')
        + '; ' + (ex[0] ? ex[0] + ' execução(ões), última em ' + dia(ex[1]) : 'sem execução') + '; ' + mv + ' movimento(s) de estoque'
    };
  }
  return { data: dia(o.atualizado_em || o.criado_em), texto: o.atualizado_em ? 'atualizado em ' + dia(o.atualizado_em) : (o.criado_em ? 'criado em ' + dia(o.criado_em) : 'sem data') };
}
const comoObjeto = (cols, r) => { const o = {}; cols.forEach((c, i) => { o[c] = r[i]; }); return o; };
// Nome do registro para a tela (nunca o ID quando ha nome: parte de safra, safra, semente/produto). conn = banco do lado (app ou planilha)
function rotuloDe(o, tab, conn) {
  if (conn && tab === 'safra_cultivos') {
    const s = conn.selectArrays('SELECT s.safra, a.nome FROM safras s LEFT JOIN areas a ON a.id_area = s.id_area WHERE s.id_safra = ?', [o.id_safra])[0];
    return rotuloParteSafra(o, s && s[0], s && s[1]);
  }
  if (conn && tab === 'safras') { const a = conn.selectValue('SELECT nome FROM areas WHERE id_area = ?', [o.id_area]); return 'Safra ' + o.safra + (a ? ' - ' + a : ''); }
  if (conn && !o.nome && o.id_produto) { const n = conn.selectValue('SELECT nome FROM produtos WHERE id_produto = ?', [o.id_produto]); if (n) return n; }
  return o.nome || o.numero || o.id_produto || Object.values(o)[0];
}
const pad4 = (n) => String(n).padStart(4, '0');

function comparar(dados, esquema, sql, correcoes) {
  esqAtual = esquema;
  const invalidas = carregarTmp(dados, esquema, sql, correcoes);
  plano = {};
  const resumo = [], conflitos = [];
  const fichasConflito = new Set(); // IDs (da planilha) de fichas com numero repetido: o destino delas segue a decisao do usuario
  let proxNum = Math.max(db.selectValue('SELECT COALESCE(max(numero),0) FROM aplicacoes'), tmp.selectValue('SELECT COALESCE(max(numero),0) FROM aplicacoes'));
  for (const t of esquema.tabelas) {
    const cols = t.colunas.map((c) => c.sql), lista = cols.join(',');
    const pk = pkDe(t.sql), pkI = pk.map((c) => cols.indexOf(c));
    const chave = (r) => JSON.stringify(pkI.map((i) => r[i]));
    const unicas = unicasDe(t.sql, pk);
    const appRows = db.selectArrays('SELECT ' + lista + ' FROM ' + t.sql);
    const porChave = new Map(appRows.map((r) => [chave(r), r]));
    const porUnica = unicas.map((u) => { const i = cols.indexOf(u); return { u, i, m: new Map(appRows.filter((r) => r[i] !== null).map((r) => [semAcento(r[i]), r])) }; });
    const novas = tmp.selectArrays('SELECT ' + lista + ' FROM ' + t.sql + ' ORDER BY rowid');
    const p = plano[t.sql] = new Map();
    const r0 = { tabela: t.sql, novos: 0, iguais: 0, conflitos: 0, bloqueados: 0, invalidas: invalidas.filter((x) => x.tabela === t.sql).length };
    for (const r of novas) {
      const k = chave(r), ex = porChave.get(k);
      if (ex) {
        const campos = cols.map((c, j) => ({ col: c, app: ex[j], nova: r[j] })).filter((x) => !NAO_CONTA.includes(x.col) && !mesmo(x.app, x.nova));
        if (!campos.length) { p.set(k, { acao: 'igual' }); r0.iguais++; continue; }
        const id = t.sql + '|' + k;
        p.set(k, { acao: 'conflito', tipo: 'id', id, chaveApp: k });
        conflitos.push(montar(t, cols, id, 'id', campos, ex, r)); r0.conflitos++; continue;
      }
      let colide = null;
      for (const u of porUnica) { if (r[u.i] !== null && u.m.has(semAcento(r[u.i]))) { colide = { u, ex: u.m.get(semAcento(r[u.i])) }; break; } }
      if (colide && t.classe === 'cadastro' && pk.length === 1) {
        const campos = cols.map((c, j) => ({ col: c, app: colide.ex[j], nova: r[j] })).filter((x) => x.col !== pk[0] && !NAO_CONTA.includes(x.col) && !mesmo(x.app, x.nova));
        const id = t.sql + '|' + k;
        p.set(k, { acao: 'conflito', tipo: 'nome', id, chaveApp: chave(colide.ex) });
        const cn = montar(t, cols, id, 'nome', campos, colide.ex, r);
        // so da para importar como outro cadastro se o nome nao for igual (maiuscula/espaco); acento diferente o SQLite aceita
        cn.podeNovo = String(r[colide.u.i]).trim().toLowerCase() !== String(colide.ex[colide.u.i]).trim().toLowerCase();
        conflitos.push(cn); r0.conflitos++; continue;
      }
      if (colide && t.sql === 'aplicacoes' && colide.u.u === 'numero') {
        // ficha com numero ja usado por OUTRA ficha: o usuario decide entre descartar e renumerar
        const id = t.sql + '|' + k, novoNumero = ++proxNum;
        fichasConflito.add(r[pkI[0]]);
        p.set(k, { acao: 'conflito', tipo: 'ficha', id, chaveApp: chave(colide.ex), novoNumero });
        const c = montar(t, cols, id, 'ficha', [], colide.ex, r);
        c.opcoes = ['descartar', 'renumerar']; c.sugestao = null; c.maisRecente = false; c.novoNumero = novoNumero;
        c.rotulo = 'n. ' + r[cols.indexOf('numero')]; c.rotuloApp = 'n. ' + colide.ex[cols.indexOf('numero')];
        conflitos.push(c); r0.conflitos++; continue;
      }
      const iAp = cols.indexOf('id_aplicacao');
      if (colide && iAp >= 0 && fichasConflito.has(r[iAp])) { p.set(k, { acao: 'inserir' }); r0.novos++; continue; } // segue a ficha (renumerada ou descartada)
      if (colide) { p.set(k, { acao: 'bloqueado', motivo: colide.u.u + ' "' + r[colide.u.i] + '" já existe em outro registro' }); r0.bloqueados++; continue; }
      p.set(k, { acao: 'inserir' }); r0.novos++;
    }
    resumo.push(r0);
  }
  return { resumo, conflitos, invalidas, avisos: avisosTmp, bloqueados: Object.entries(plano).flatMap(([tab, m]) => [...m.values()].filter((v) => v.acao === 'bloqueado').map((v) => tab + ': ' + v.motivo)) };
}
function montar(t, cols, id, tipo, campos, exApp, nova) {
  const oa = comoObjeto(cols, exApp), on = comoObjeto(cols, nova);
  const ca = contexto(db, t.sql, oa), cn = contexto(tmp, t.sql, on);
  return {
    id, tabela: t.sql, tipo, rotulo: String(rotuloDe(on, t.sql, tmp)), rotuloApp: String(rotuloDe(oa, t.sql, db)),
    campos: campos.slice(0, 12), totalCampos: campos.length,
    app: ca, nova: cn,
    sugestao: cn.data && (!ca.data || cn.data > ca.data) ? 'planilha' : 'app',
    maisRecente: !!(ca.data || cn.data) && ca.data !== cn.data // so marca "mais recente" quando ha diferenca de data
  };
}

const ENTIDADE = { areas: 'Area', produtos: 'Produto', sementes: 'Semente', safras: 'Safra', aplicacoes: 'Aplicacao' };
function mesclar(decisoes, parcial, arquivo, usuario) {
  const erros = [], descartes = [], contagem = [], eventos = [], fichas = [];
  const erro = (tabela, msg) => { if (erros.length < 60) erros.push({ tabela, linha: null, msg, tipo: 'dado' }); };
  const descartar = (tabela, msg) => { if (descartes.length < 200) descartes.push({ tabela, linha: null, msg }); };
  const alias = {};
  for (const t of esqAtual.tabelas) {
    for (const [k, v] of plano[t.sql]) {
      if (v.acao === 'conflito' && v.tipo === 'nome' && decisoes[v.id] !== 'novo') (alias[t.sql] = alias[t.sql] || new Map()).set(JSON.parse(k)[0], JSON.parse(v.chaveApp)[0]);
    }
  }
  // fichas com numero repetido: cada uma precisa de decisao (descartar ou renumerar)
  const renum = new Map(), excl = { aplicacoes: new Set() }, MOTIVO_F = 'Número de ficha já usado por outra ficha; decisão do usuário na importação de "' + arquivo + '"';
  for (const [k, v] of plano.aplicacoes) {
    if (v.acao !== 'conflito' || v.tipo !== 'ficha') continue;
    const dec = decisoes[v.id], idNovo = JSON.parse(k)[0];
    if (dec !== 'descartar' && dec !== 'renumerar') throw new Error('Decida o que fazer com cada ficha de número repetido (descartar ou renumerar).');
    const de = tmp.selectValue('SELECT numero FROM aplicacoes WHERE id_aplicacao=?', [idNovo]);
    if (dec === 'renumerar') renum.set(idNovo, { de, para: v.novoNumero }); else excl.aplicacoes.add(idNovo);
    fichas.push({ id: idNovo, de, para: dec === 'renumerar' ? v.novoNumero : null, acao: dec });
  }
  // descartar uma ficha leva junto tudo que depende dela (itens, areas, saidas, execucoes, movimentos), por cascata de ligacoes
  for (let volta = 0; volta < 10; volta++) {
    let mudou = false;
    for (const t of esqAtual.tabelas) {
      const pk1 = pkDe(t.sql); if (pk1.length !== 1) continue;
      const cr = t.colunas.filter((c) => c.ref && excl[c.ref] && excl[c.ref].size); if (!cr.length) continue;
      for (const r of tmp.selectArrays('SELECT ' + pk1[0] + ',' + cr.map((c) => c.sql).join(',') + ' FROM ' + t.sql)) {
        if (cr.some((c, i) => excl[c.ref].has(r[i + 1]))) { const s = excl[t.sql] || (excl[t.sql] = new Set()); if (!s.has(r[0])) { s.add(r[0]); mudou = true; } }
      }
    }
    if (!mudou) break;
  }
  const hoje = (() => { const d = new Date(); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear(); })();
  // J-1: produto que ja existe no app -> decisao dele ('app' = nao mexe nos vinculos; 'planilha' = vinculos viram os da planilha).
  // Chave = ID do produto no APP (depois do alias de nome). Produto igual conta como 'app'.
  const decProd = new Map();
  for (const [k, v] of plano.produtos || []) {
    if (v.acao === 'igual') decProd.set(JSON.parse(k)[0], 'app');
    else if (v.acao === 'conflito' && decisoes[v.id] !== 'novo') decProd.set(JSON.parse(v.chaveApp)[0], decisoes[v.id] === 'planilha' ? 'planilha' : 'app');
  }
  const relProd = Object.fromEntries(Object.values(RELACOES_PRODUTO).map((d) => [d.rel, d]));
  const prodTocados = new Set();
  const safrasAntes = safrasComProblema(db); // I-1: so recusa o que esta atualizacao estragar
  db.exec('BEGIN');
  for (const t of esqAtual.tabelas) {
    const cols = t.colunas.map((c) => c.sql), lista = cols.join(',');
    const pk = pkDe(t.sql), pkI = pk.map((c) => cols.indexOf(c));
    const chave = (r) => JSON.stringify(pkI.map((i) => r[i]));
    const refs = t.colunas.map((c) => (c.ref && alias[c.ref]) || null);
    const naoPk = cols.filter((c) => !pk.includes(c));
    const c0 = { tabela: t.sql, inseridos: 0, atualizados: 0, mantidos: 0, iguais: 0, bloqueados: 0, descartados: 0 };
    const ins = 'INSERT' + (t.classe === 'relacao' ? ' OR IGNORE' : '') + ' INTO ' + t.sql + ' (' + lista + ') VALUES (' + cols.map(() => '?').join(',') + ')';
    const upd = 'UPDATE ' + t.sql + ' SET ' + naoPk.map((c) => c + '=?').join(',') + ' WHERE ' + pk.map((c) => c + '=?').join(' AND ');
    const iAp = cols.indexOf('id_aplicacao'), iNum = cols.indexOf('numero'), iCod = cols.indexOf('codigo'), iDoc = cols.indexOf('documento'), iObs = cols.indexOf('observacoes');
    for (const r of tmp.selectArrays('SELECT ' + lista + ' FROM ' + t.sql + ' ORDER BY rowid')) {
      const pl = plano[t.sql].get(chave(r)); if (!pl) continue;
      if (pk.length === 1 && excl[t.sql] && excl[t.sql].has(r[pkI[0]])) { c0.descartados++; continue; } // ficha descartada pelo usuario
      const rr = r.map((v, j) => (refs[j] && refs[j].has(v) ? refs[j].get(v) : v));
      // renumerar: troca o numero em todos os campos que o carregam
      const rn = t.sql === 'aplicacoes' ? renum.get(r[pkI[0]]) : (iAp >= 0 ? renum.get(rr[iAp]) : null);
      if (rn) {
        if (iNum >= 0) rr[iNum] = rn.para;
        if (t.sql === 'aplicacao_saidas' && iCod >= 0 && rr[iCod]) rr[iCod] = pad4(rn.para) + String(rr[iCod]).replace(/^\d+/, '');
        if (t.sql === 'mov_estoque' && iDoc >= 0 && rr[iDoc]) rr[iDoc] = String(rr[iDoc]).replace(/Aplicacao\s+\d+/, 'Aplicacao ' + pad4(rn.para)).replace(/\b\d{4}-S(\d+)/g, pad4(rn.para) + '-S$1');
        if (t.sql === 'aplicacoes' && iObs >= 0) { // registro da renumeracao na propria ficha
          const nota = '[Renumerada na importação de ' + hoje + ': era a ficha ' + pad4(rn.de) + ' (arquivo "' + arquivo + '"), agora ' + pad4(rn.para) + '.]';
          rr[iObs] = rr[iObs] ? rr[iObs] + ' ' + nota : nota;
        }
      }
      const rel = relProd[t.sql], idpRel = rel ? rr[cols.indexOf('id_produto')] : null;
      if (rel && pl.acao === 'inserir' && decProd.get(idpRel) === 'app') { c0.mantidos++; continue; } // J-1: vinculo segue "manter o do app"
      if (rel && pl.acao === 'inserir') prodTocados.add(idpRel);
      try {
        if (pl.acao === 'igual') { c0.iguais++; continue; }
        if (pl.acao === 'bloqueado') { c0.bloqueados++; descartar(t.sql, 'não importado: ' + pl.motivo); continue; }
        if (pl.acao === 'inserir') { db.exec({ sql: ins, bind: rr }); c0.inseridos++; continue; }
        if (pl.tipo === 'ficha') { db.exec({ sql: ins, bind: rr }); c0.inseridos++; continue; } // ficha renumerada (a descartada ja saiu acima)
        if (pl.tipo === 'nome' && decisoes[pl.id] === 'novo') { // usuario: nome parecido, mas e OUTRO cadastro
          db.exec({ sql: ins, bind: rr }); c0.inseridos++;
          eventos.push({ op: 'Importacao - importado como cadastro diferente', ent: ENTIDADE[t.sql] || 'Sistema', id: String(rr[0]), antes: 'nome parecido com "' + rotuloDe(comoObjeto(cols, db.selectArrays('SELECT ' + lista + ' FROM ' + t.sql + ' WHERE ' + pk.map((c) => c + '=?').join(' AND '), JSON.parse(pl.chaveApp))[0] || [])) + '" já existente', depois: 'cadastro novo, com o nome da planilha', motivo: 'Escolha do usuário na importação de "' + arquivo + '"' });
          continue;
        }
        if ((decisoes[pl.id] || 'app') !== 'planilha') { c0.mantidos++; continue; }
        const chaveApp = JSON.parse(pl.chaveApp), antesApp = db.selectArrays('SELECT ' + lista + ' FROM ' + t.sql + ' WHERE ' + pk.map((c) => c + '=?').join(' AND '), chaveApp)[0];
        db.exec({ sql: upd, bind: naoPk.map((c) => rr[cols.indexOf(c)]).concat(chaveApp) }); c0.atualizados++;
        if (antesApp) { // auditoria: o que mudou por escolha do usuario
          const dif = cols.map((c, j) => ({ c, a: antesApp[j], n: rr[j] })).filter((x) => !pk.includes(x.c) && !NAO_CONTA.includes(x.c) && !mesmo(x.a, x.n));
          eventos.push({ op: 'Importacao - registro atualizado', ent: ENTIDADE[t.sql] || 'Sistema', id: String(chaveApp[0]), antes: dif.map((x) => x.c + '=' + (x.a === null ? 'vazio' : x.a)).join('; '), depois: dif.map((x) => x.c + '=' + (x.n === null ? 'vazio' : x.n)).join('; '), motivo: 'Escolha do usuário (usar a planilha) na importação de "' + arquivo + '"' });
        }
      } catch (e) {
        const m = msgSql(e);
        if (parcial) descartar(t.sql, m); else erro(t.sql, m);
      }
    }
    const rel = relProd[t.sql];
    if (rel) { // J-1: produto com "usar o da planilha": os vinculos do app que a planilha nao tem saem (os novos ja entraram acima)
      const daPlanilha = new Map();
      for (const r of tmp.selectArrays('SELECT id_produto, ' + rel.id + ' FROM ' + t.sql)) {
        const idp = alias.produtos && alias.produtos.has(r[0]) ? alias.produtos.get(r[0]) : r[0];
        const idc = alias[rel.cat] && alias[rel.cat].has(r[1]) ? alias[rel.cat].get(r[1]) : r[1];
        (daPlanilha.get(idp) || daPlanilha.set(idp, new Set()).get(idp)).add(idc);
      }
      for (const [idp, dec] of decProd) {
        if (dec !== 'planilha') continue;
        const doApp = db.selectValues('SELECT ' + rel.id + ' FROM ' + t.sql + ' WHERE id_produto = ?', [idp]);
        const { apagar } = vinculosNaMescla('planilha', doApp, [...(daPlanilha.get(idp) || [])]);
        for (const idc of apagar) { db.exec({ sql: 'DELETE FROM ' + t.sql + ' WHERE id_produto = ? AND ' + rel.id + ' = ?', bind: [idp, idc] }); c0.atualizados++; }
        if (apagar.length) eventos.push({ op: 'Importacao - vinculo retirado', ent: 'Produto', id: idp, antes: apagar.length + ' ' + (apagar.length === 1 ? rel.um : rel.varios) + ' do app', depois: 'retirado(s): a planilha não tem', motivo: 'Escolha do usuário (usar a planilha) na importação de "' + arquivo + '"' });
        prodTocados.add(idp);
      }
    }
    contagem.push(c0);
  }
  // J-1/C8: texto grupo/principios dos produtos tocados refeito pela rotina unica, se o conjunto de nomes mudou
  const lerM = fabricaLer(db);
  for (const idp of prodTocados) {
    const p = db.selectObjects('SELECT grupo, principios_ativos FROM produtos WHERE id_produto = ?', [idp])[0];
    if (!p) continue;
    const tx = textosDoProduto(idp, lerM);
    if (textoPrecisaRefazer(p.grupo, tx.grupo) || textoPrecisaRefazer(p.principios_ativos, tx.principios_ativos)) db.exec({ sql: 'UPDATE produtos SET grupo = ?, principios_ativos = ? WHERE id_produto = ?', bind: [tx.grupo, tx.principios_ativos, idp] });
  }
  // estoque: saldo = saldo inicial + movimentos confirmados (regra do esquema); recalcula e avisa o que mudou
  const antesSaldo = new Map(db.selectArrays('SELECT id_produto, nome, saldo_atual FROM produtos').map((r) => [r[0], r]));
  db.exec("UPDATE produtos SET saldo_atual = saldo_inicial + COALESCE((SELECT SUM(quantidade_assinada) FROM mov_estoque m WHERE m.id_produto = produtos.id_produto AND m.situacao = 'Confirmada'), 0)");
  const saldos = db.selectArrays('SELECT id_produto, nome, saldo_atual FROM produtos').filter((r) => antesSaldo.has(r[0]) && !mesmo(antesSaldo.get(r[0])[2], r[2]))
    .map((r) => r[1] + ': ' + antesSaldo.get(r[0])[2] + ' -> ' + r[2]);
  const cascata = {}, prodMov = new Map(), vistos = new Set();
  // D-084: a limpeza do "importar o que for válido" apaga movimentos que ESTA importacao inseriu; os gatilhos que
  // protegem mov_estoque saem so durante ela (dentro da transacao) e voltam logo depois
  const recolocar = !erros.length && parcial ? suspenderProtecoes(db) : null;
  if (!erros.length) {
    for (let volta = 0; volta < 20; volta++) {
      const fk = db.selectArrays('PRAGMA foreign_key_check');
      if (!fk.length) break;
      for (const f of fk) {
        const msg = 'um registro aponta para outro que não existe em ' + f[2]; // 0.0.22: sem a chave (ID nao aparece, D-060)
        if (parcial) {
          if (!vistos.has(f[0] + '|' + f[1])) { // I2: conta o que sai junto (dependentes) e quais produtos com movimento de estoque caem
            vistos.add(f[0] + '|' + f[1]); cascata[f[0]] = (cascata[f[0]] || 0) + 1;
            if (f[0] === 'mov_estoque' && f[2] === 'produtos') { const idp = db.selectValue('SELECT id_produto FROM mov_estoque WHERE rowid = ?', [f[1]]); prodMov.set(idp, (prodMov.get(idp) || 0) + 1); }
          }
          descartar(f[0], msg); db.exec({ sql: 'DELETE FROM "' + f[0] + '" WHERE rowid = ?', bind: [f[1]] });
          const ce = contagem.find((c) => c.tabela === f[0]); // o que foi inserido e depois descartado nao conta como inserido
          if (ce) { if (ce.inseridos > 0) ce.inseridos--; else if (ce.atualizados > 0) ce.atualizados--; }
        } else erro(f[0], msg);
      }
      if (!parcial) break;
    }
  }
  if (recolocar) recolocar();
  if (!erros.length) { // I-1: area e partes da safra Aberta tem de continuar batendo (antes do COMMIT)
    const ps = problemasNovosDeSafra(safrasAntes, safrasComProblema(db));
    if (ps.length) erro('safra_cultivos', 'A área e as partes da safra discordam depois desta atualização: ' + ps.join(' ') + ' Nas duplicidades, escolha o mesmo lado (planilha ou app) para a área e para as partes da safra dela. Nada foi gravado.');
  }
  if (!erros.length) {
    // auditoria (somente inclusao): decisao sobre cada ficha, cada registro atualizado pela planilha e o resumo da importacao
    const resumoDep = () => contagem.filter((c) => c.descartados).map((c) => c.descartados + ' em ' + c.tabela).join(', ');
    for (const f of fichas) {
      eventos.unshift({
        op: f.acao === 'renumerar' ? 'Importacao - ficha renumerada' : 'Importacao - ficha descartada', ent: 'Aplicacao', id: f.id,
        antes: 'ficha ' + pad4(f.de) + ' (arquivo "' + arquivo + '")',
        depois: f.acao === 'renumerar' ? 'ficha ' + pad4(f.para) + ' (registro na observação da ficha)' : 'não importada; também não entraram os registros que dependiam dela: ' + (resumoDep() || 'nenhum'),
        motivo: MOTIVO_F
      });
    }
    const tot = (k) => contagem.reduce((s, c) => s + c[k], 0);
    eventos.push({ op: 'Importacao', ent: 'Sistema', id: null, antes: null, motivo: 'Atualização (juntar) com a planilha "' + arquivo + '"',
      depois: tot('inseridos') + ' inserido(s), ' + tot('atualizados') + ' atualizado(s) pela planilha, ' + tot('mantidos') + ' mantido(s) do app, ' + tot('iguais') + ' igual(is); '
        + fichas.filter((f) => f.acao === 'renumerar').length + ' ficha(s) renumerada(s), ' + fichas.filter((f) => f.acao === 'descartar').length + ' ficha(s) descartada(s); '
        + descartes.length + ' registro(s) descartado(s) por inconsistência' });
    eventos.push(...eventosCorrecoes(corrigidosTmp, arquivo));
    for (const ev of eventos) registrarAuditoria(ev.op, ev.ent, ev.id, ev.antes, ev.depois, ev.motivo, usuario);
  }
  return { erros, descartes, contagem, saldos, fichas, cascata, produtosComMov: [...prodMov].map(([id, n]) => ({ id, nome: nomesProd.get(id) || null, movimentos: n })) };
}
// auditoria das correcoes digitadas pelo usuario (valor antigo e novo) e dos nomes parecidos importados como diferentes
function eventosCorrecoes(lista, arquivo) {
  return lista.slice(0, 100).map((c) => ({
    op: c.juntado ? 'Importacao - mesmo produto juntado' : c.diferente ? 'Importacao - nome parecido importado como diferente' : 'Importacao - valor corrigido', ent: ENTIDADE[c.tabela] || 'Sistema', id: c.juntado ? String(c.fica) : c.id === null || c.id === undefined ? null : String(c.id), // juntado: o registro e o produto que ficou
    antes: c.juntado ? 'linha ' + c.linha + ' do Excel: "' + c.antes + '" (ID ' + c.id + ') e linha ' + c.parecido + ': "' + c.depois + '" (ID ' + c.fica + ')'
      : c.diferente ? c.col + '="' + c.antes + '" (parecido com o da linha ' + c.parecido + ')' : c.col + '=' + (c.antes === null ? 'vazio' : c.antes) + ' (linha ' + c.linha + ' do Excel)',
    depois: c.juntado ? 'um só produto "' + c.depois + '" (ID ' + c.fica + '): as ligações do ID ' + c.id + ' passaram para ele e o saldo inicial foi somado'
      : c.diferente ? 'importado como cadastro diferente' : c.col + '=' + (c.depois === null ? 'vazio' : c.depois),
    motivo: 'Correção feita pelo usuário na tela de importação de "' + arquivo + '" (a planilha original não foi alterada)'
  }));
}
function registrarAuditoria(operacao, entidade, idRegistro, antes, depois, motivo, usuario) {
  const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  db.exec({
    sql: 'INSERT INTO auditoria (id_evento, quando, usuario, operacao, entidade, id_registro, antes, depois, motivo, resultado) VALUES (?,?,?,?,?,?,?,?,?,?)',
    bind: ['AUD-' + crypto.randomUUID().replace(/-/g, '').toUpperCase(), d.toISOString().slice(0, 19), usuario || 'app web', operacao, entidade, idRegistro, antes, depois, motivo, 'Sucesso']
  });
}

// ---------- Copias internas (D-068) ----------
// Arquivos .db na pasta "copias" do OPFS (fora do pool do SQLite), com um indice copias.json. Ultimas MAX_COPIAS.
const dataBRw = (q) => String(q || '-').replace(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}).*$/, '$3/$2/$1 $4:$5');
const agoraLocalW = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 19); };
async function pastaCopias() { return (await navigator.storage.getDirectory()).getDirectoryHandle('copias', { create: true }); }
async function lerIndice(dir) {
  try { return JSON.parse(await (await (await dir.getFileHandle('copias.json')).getFile()).text()); } catch (e) { return []; }
}
async function gravarArquivo(dir, nome, bytes) { // sync access handle: funciona em worker no Chrome e no Safari 15.2+
  const a = await (await dir.getFileHandle(nome, { create: true })).createSyncAccessHandle();
  try { a.truncate(0); a.write(bytes, { at: 0 }); a.flush(); } finally { a.close(); }
}
const gravarIndice = (dir, idx) => gravarArquivo(dir, 'copias.json', new TextEncoder().encode(JSON.stringify(idx)));
async function lerArquivo(dir, nome) { return new Uint8Array(await (await (await dir.getFileHandle(nome)).getFile()).arrayBuffer()); }
function situacaoAuditoria() {
  try { const r = db.selectArrays('SELECT count(*), max(quando) FROM auditoria')[0]; return { n: r[0], ultima: r[1] }; } catch (e) { return { n: 0, ultima: null }; }
}
// tipo 'diaria' so grava se ainda nao houver copia do dia; 'risco' sempre. Devolve {criada, copia, apagadas}
// opc.podar=false: nao apaga nenhuma agora (restauracao poda so depois da troca dar certo, M1); opc.poupar: arquivo que nunca sai
async function podarCopias(poupar) {
  const dir = await pastaCopias(), idx = await lerIndice(dir);
  const apagar = copiasParaApagar(idx, MAX_COPIAS, poupar);
  for (const c of apagar) { try { await dir.removeEntry(c.arquivo); } catch (e) { /* ja nao existe */ } }
  if (apagar.length) await gravarIndice(dir, idx.filter((c) => !apagar.includes(c)));
  return apagar.length;
}
async function fazerCopia(tipo, motivo, opc) {
  if (!listaTabelas().length) return { criada: false, motivo: 'banco vazio' };
  const dir = await pastaCopias(), idx = await lerIndice(dir), agora = agoraLocalW();
  if (tipo === 'diaria' && !precisaCopiaDoDia(idx, agora)) return { criada: false, copia: idx.filter((c) => c.tipo === 'diaria').pop() };
  let arquivo = nomeCopia(agora, tipo);
  for (let n = 2; idx.some((c) => c.arquivo === arquivo); n++) arquivo = nomeCopia(agora, tipo).replace('.db', '_' + n + '.db');
  const bytes = exportar(), au = situacaoAuditoria();
  await gravarArquivo(dir, arquivo, bytes);
  const copia = { arquivo, quando: agora, tipo, motivo: motivo || null, origem: (opc && opc.origem) || null, auditoria_n: au.n, ultima_auditoria: au.ultima, tamanho: bytes.byteLength, enviada: false };
  idx.push(copia);
  await gravarIndice(dir, idx);
  const apagadas = opc && opc.podar === false ? 0 : await podarCopias(opc && opc.poupar);
  return { criada: true, copia, apagadas };
}

const acoes = {
  iniciar,
  // origem 'conflito'/'trazer' (sincronizacao com o Drive, D-082): a mais nova de cada origem nunca sai na poda
  fazerCopia: async ({ tipo, motivo, origem }) => fazerCopia(tipo === 'risco' ? 'risco' : 'diaria', motivo, { origem: origem === 'conflito' || origem === 'trazer' ? origem : null }),
  // M2: a copia do dia falhou e a pessoa escolheu gravar mesmo assim (confirmacao na tela): fica na auditoria
  auditarSemCopia: async ({ erro, usuario }) => {
    registrarAuditoria('Gravacao sem copia', 'Sistema', null, 'a cópia de segurança do dia falhou: ' + String(erro || '-').slice(0, 300),
      'gravação feita sem a cópia do dia', 'Escolha do usuário ("Gravar mesmo assim, sem cópia hoje"). A próxima gravação tenta a cópia de novo.', usuario);
    return true;
  },
  copias: async () => (await lerIndice(await pastaCopias())).slice().sort((a, b) => String(b.quando).localeCompare(String(a.quando))),
  lerCopia: async ({ arquivo }) => { const bytes = await lerArquivo(await pastaCopias(), arquivo); return { bytes, transfer: [bytes.buffer] }; },
  marcarEnviada: async ({ arquivo }) => {
    const dir = await pastaCopias(), idx = await lerIndice(dir);
    idx.forEach((c) => { if (c.arquivo === arquivo) c.enviada = true; });
    await gravarIndice(dir, idx); return true;
  },
  // Restaurar = trocar o banco pela copia. Antes, o estado de agora vira uma copia de risco (nada se perde) e a restauracao
  // entra na auditoria do banco restaurado.
  restaurarCopia: async ({ arquivo, usuario }) => {
    const dir = await pastaCopias(), idx = await lerIndice(dir), c = idx.find((x) => x.arquivo === arquivo);
    if (!c) throw new Error('Cópia não encontrada neste aparelho.');
    const bytes = await lerArquivo(dir, arquivo);
    const antesAu = situacaoAuditoria();
    // M1: a copia de risco nao poda nada agora; so depois da troca dar certo, e a escolhida nunca sai
    const salva = await fazerCopia('risco', 'restaurar a cópia de ' + dataBRw(c.quando), { podar: false });
    await substituir(bytes, exigirEsquema);
    await podarCopias(arquivo);
    registrarAuditoria('Restauracao de copia', 'Sistema', null,
      'banco com ' + antesAu.n + ' registro(s) no histórico (último em ' + dataBRw(antesAu.ultima) + ')',
      'cópia de ' + dataBRw(c.quando) + ' (' + (c.tipo === 'risco' ? 'antes de operação de risco' : 'cópia do dia') + ') restaurada',
      'Restauração pedida pelo usuário. O banco de antes ficou guardado na cópia de ' + (salva.copia ? dataBRw(salva.copia.quando) : '-') + ' (nada foi apagado).', usuario);
    return { tabelas: listaTabelas(), salva: salva.copia || null };
  },
  // 1) le a planilha, compara com o banco e devolve resumo + conflitos (nada e gravado)
  comparar: async ({ dados, esquema, sql, correcoes }) => {
    for (const t of esquema.tabelas) {
      const d = dados[t.tabela], esp = t.colunas.map((c) => c.coluna);
      if (!d || d.cab.length !== esp.length || esp.some((c, i) => d.cab[i] !== c)) {
        return { sucesso: false, erros: [{ tabela: t.tabela, linha: null, msg: 'tabela ausente ou colunas diferentes do esquema atual (planilha de outra versão)', tipo: 'cabecalho' }] };
      }
    }
    return Object.assign({ sucesso: true }, comparar(dados, esquema, sql, correcoes));
  },
  // 2) aplica as decisoes do usuario (tudo ou nada; parcial descarta o que quebrar)
  // simular=true: faz tudo, conta o que seria descartado e DESFAZ (nada e gravado; a planilha continua carregada).
  // Produto com movimento de estoque que cairia so passa com confirmaProdutos=true (I2).
  mesclar: async ({ decisoes, parcial, arquivo, usuario, simular, confirmaProdutos }) => {
    if (!tmp || !plano) throw new Error('A planilha não está mais carregada. Escolha o arquivo de novo.');
    const antes = exportar();
    let r;
    try {
      r = mesclar(decisoes || {}, !!parcial, arquivo || 'planilha', usuario);
      if (r.erros.length) { db.exec('ROLLBACK'); return { sucesso: false, erros: r.erros }; }
      if (simular) { db.exec('ROLLBACK'); return { sucesso: true, simulacao: true, erros: [], descartes: r.descartes, cascata: r.cascata, produtosComMov: r.produtosComMov }; }
      if (r.produtosComMov.length && !confirmaProdutos) {
        db.exec('ROLLBACK');
        return { sucesso: false, erros: [{ tabela: 'produtos', linha: null, tipo: 'confirmacao', msg: 'recusado: ' + r.produtosComMov.length + ' produto(s) com movimento de estoque cairiam e precisam de confirmação explícita' }] };
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (x) { /* ja desfeito */ }
      db.close(); db = null; await pool.importDb(NOME, antes); abrir();
      throw e;
    }
    tmp.close(); tmp = null; plano = null;
    return { sucesso: true, erros: [], descartes: r.descartes, contagem: r.contagem, saldos: r.saldos, fichas: r.fichas, tabelas: listaTabelas() };
  },
  // 3) ESCRITA (fase 0): roda UM comando (JSON puro, ver regras.js) numa transacao tudo-ou-nada, com auditoria e idempotente
  // por idComando. Nao roda enquanto ha uma planilha esperando decisao (evita misturar as duas gravacoes).
  executar: async ({ comando, usuario }) => {
    if (tmp) throw new Error('Há uma comparação de planilha em andamento. Conclua ou cancele antes de gravar.');
    return executarComando(db, comando, { usuario });
  },
  // Consulta de conferencia das safras Abertas (soma das partes = 100% e = area); ids opcionais
  conferirSafras: async ({ ids }) => conferirSafras(db, ids),
  cancelarComparacao: async () => { if (tmp) tmp.close(); tmp = null; plano = null; return true; },
  tabelas: async () => listaTabelas(),
  ler: async ({ tabela, limite, desloc, ordem }) => {
    const existe = listaTabelas().find((t) => t.nome === tabela);
    if (!existe) throw new Error('Tabela desconhecida: ' + tabela);
    const colunas = [], linhas = [];
    db.exec({ sql: 'SELECT * FROM "' + tabela + '"' + (ordem === 'desc' ? ' ORDER BY rowid DESC' : '') + ' LIMIT ? OFFSET ?', bind: [limite || 100, desloc || 0], rowMode: 'array', columnNames: colunas, resultRows: linhas });
    return { colunas, linhas, total: existe.linhas };
  },
  exportar: async () => { const bytes = exportar(); return { bytes, transfer: [bytes.buffer] }; },
  importar: async ({ bytes }) => {
    const cab = new TextDecoder().decode(new Uint8Array(bytes).slice(0, 15));
    if (cab !== 'SQLite format 3') throw new Error('Este arquivo não é um banco SQLite.');
    await substituir(bytes, exigirEsquema);
    return listaTabelas();
  },
  // Importa as tabelas lidas de um .xlsm (mesmo esquema da versao atual). Tudo ou nada:
  // qualquer erro (cabecalho, tipo, CHECK, FK) desfaz e o banco anterior continua.
  // Com parcial=true, linhas com erro e registros que apontam para algo inexistente sao DESCARTADOS
  // (e listados); cabecalho/tabela diferente continua recusando tudo.
  // simular=true (so com parcial): faz tudo, conta o que seria descartado e DESFAZ (banco anterior intacto).
  // Produto com movimento de estoque que cairia so passa com confirmaProdutos=true (I2).
  xlsm: async ({ dados, esquema, sql, parcial, arquivo, usuario, simular, confirmaProdutos, correcoes }) => {
    const erros = [], descartes = [], MAX = 60; let avisosX = [], ctxCorrigidos = [];
    const erro = (tabela, linha, msg, tipo, extra) => { if (erros.length < MAX) erros.push(Object.assign({ tabela, linha, msg, tipo: tipo || 'dado' }, extra)); };
    const descartar = (tabela, linha, msg) => { if (descartes.length < 200) descartes.push({ tabela, linha, msg }); };
    // 1) cabecalhos
    for (const t of esquema.tabelas) {
      const d = dados[t.tabela];
      if (!d) { erro(t.tabela, null, 'tabela ausente no arquivo (versão antiga ou arquivo errado)', 'cabecalho'); continue; }
      const esp = t.colunas.map((c) => c.coluna);
      const dif = esp.findIndex((c, i) => d.cab[i] !== c);
      if (d.cab.length !== esp.length || dif >= 0) {
        erro(t.tabela, null, 'colunas diferentes do esquema atual (' + d.cab.length + ' no arquivo, ' + esp.length + ' esperadas)'
          + (dif >= 0 ? '; primeira diferença na coluna ' + (dif + 1) + ': arquivo "' + d.cab[dif] + '", esperado "' + esp[dif] + '"' : ''), 'cabecalho');
      }
    }
    if (erros.length) return { sucesso: false, erros, tabelas: null };

    const antes = exportar();
    db.close(); db = null;
    const restaurar = async () => {
      if (db) { db.close(); db = null; }
      await pool.importDb(NOME, antes); abrir();
    };
    try {
      await pool.unlink(NOME);
      abrir();
      db.exec(sql);
      db.exec('BEGIN');
      const ctx = contextoPlanilha(dados, esquema, undefined, correcoes); avisosX = ctx.avisos; ctxCorrigidos = ctx.corrigidos;
      for (const t of esquema.tabelas) {
        const d = dados[t.tabela];
        if (!d.linhas.length) continue;
        const ins = t.colunas.map((c) => c.sql);
        const stmt = db.prepare('INSERT INTO ' + t.sql + ' (' + ins.join(',') + ') VALUES (' + ins.map(() => '?').join(',') + ')');
        try {
          for (const l of d.linhas) {
            try {
              const p = preparar(t, l, ctx);
              if (p.msg) { if (parcial) descartar(t.tabela, l.r, p.msg); else erro(t.tabela, l.r, p.msg, 'dado', detalhe(t, p)); continue; }
              if (p.pular) continue; // P-34: linha juntada a outra (ou vinculo repetido depois de juntar)
              stmt.bind(p.v).step();
            }
            catch (e) {
              const q = problemaSql(t, l, e, ctx), m = q.msg;
              if (parcial) descartar(t.tabela, l.r, m); else erro(t.tabela, l.r, m, 'dado', detalhe(t, q));
            }
            finally { try { stmt.reset(); } catch (x) { /* reset repete o erro do step (A51) */ } }
          }
        } finally { stmt.finalize(); }
      }
      aplicarJuncoes(db, ctx);
      const cascata = {}, prodMov = new Map(), vistos = new Set();
      if (!erros.length) {
        for (let volta = 0; volta < 20; volta++) {
          const fk = db.selectArrays('PRAGMA foreign_key_check');
          if (!fk.length) break;
          for (const f of fk) {
            const msg = 'um registro aponta para outro que não existe em ' + f[2];
            if (parcial && !vistos.has(f[0] + '|' + f[1])) { // I2: conta os dependentes que saem junto e os produtos com movimento que caem
              vistos.add(f[0] + '|' + f[1]); cascata[f[0]] = (cascata[f[0]] || 0) + 1;
              if (f[0] === 'mov_estoque' && f[2] === 'produtos') { const idp = db.selectValue('SELECT id_produto FROM mov_estoque WHERE rowid = ?', [f[1]]); prodMov.set(idp, (prodMov.get(idp) || 0) + 1); }
            }
            if (parcial) { descartar(f[0], null, msg); db.exec({ sql: 'DELETE FROM "' + f[0] + '" WHERE rowid = ?', bind: [f[1]] }); }
            else erro(f[0], null, msg);
          }
          if (!parcial) break;
        }
      }
      if (erros.length) { db.exec('ROLLBACK'); await restaurar(); return { sucesso: false, erros, tabelas: null }; }
      aplicarMigracoes(db, { auditoria: false }); // D-084: banco da planilha (estrutura 0) ganha o que e so do app, na mesma transacao
      const produtosComMov = [...prodMov].map(([id, n]) => ({ id, nome: ctx.nomes.get(id) || null, movimentos: n }));
      if (simular) { db.exec('ROLLBACK'); await restaurar(); return { sucesso: true, simulacao: true, erros: [], descartes, cascata, produtosComMov, avisos: ctx.avisos, tabelas: null }; }
      if (produtosComMov.length && !confirmaProdutos) {
        db.exec('ROLLBACK'); await restaurar();
        return { sucesso: false, erros: [{ tabela: 'produtos', linha: null, tipo: 'confirmacao', msg: 'recusado: ' + produtosComMov.length + ' produto(s) com movimento de estoque cairiam e precisam de confirmação explícita' }], tabelas: null };
      }
      db.exec('COMMIT');
    } catch (e) {
      try { if (db) db.exec('ROLLBACK'); } catch (x) { /* ja desfeito */ }
      await restaurar();
      throw e;
    }
    const lt = listaTabelas();
    for (const ev of eventosCorrecoes(ctxCorrigidos, arquivo || 'planilha')) registrarAuditoria(ev.op, ev.ent, ev.id, ev.antes, ev.depois, ev.motivo, usuario);
    registrarAuditoria('Importacao', 'Sistema', null, null, lt.reduce((s, t) => s + t.linhas, 0) + ' linhas; ' + descartes.length + ' descartada(s)',
      'Substituição do banco pela planilha "' + (arquivo || 'planilha') + '"', usuario);
    return { sucesso: true, erros: [], descartes, avisos: avisosX, tabelas: listaTabelas() };
  },
  vazio: async ({ sql }) => {
    // banco novo so com o esquema (tabelas vazias)
    const antes = exportar();
    db.close(); db = null;
    try {
      await pool.unlink(NOME);
      abrir();
      db.exec(sql);
      migrar(db, { auditoria: false }); // D-084: banco novo ja nasce na estrutura nova (sem linha nenhuma: continua "vazio")
    } catch (e) {
      if (db) { db.close(); db = null; }
      await pool.importDb(NOME, antes);
      abrir();
      throw e;
    }
    return listaTabelas();
  }
};

self.onmessage = async (e) => {
  const { id, acao, dados } = e.data;
  try {
    const r = await acoes[acao](dados || {});
    if (r && r.transfer) self.postMessage({ id, ok: true, dado: r.bytes }, r.transfer);
    else self.postMessage({ id, ok: true, dado: r });
  } catch (err) {
    self.postMessage({ id, ok: false, erro: String(err && err.message || err) });
  }
};
