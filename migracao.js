// Migracao de esquema do banco (0.0.26, D-084). Toda entrada de banco passa por aqui ANTES de ser usada:
// abrir o app, abrir .db do computador, trazer do Drive, restaurar copia (as tres pelo substituir do worker),
// importar planilha e criar banco vazio.
//  - A versao da estrutura fica no proprio banco: PRAGMA user_version (0 = banco da planilha v0.9 / app ate 0.0.25).
//  - esquema.sql continua o espelho da planilha v0.9 (gerado de esquema/colunas.csv, que o VBA tambem usa) = versao 0;
//    o que e so do app nasce AQUI. Banco novo = esquema.sql + todos os passos (ja nasce na versao nova).
//  - Cada passo e idempotente (confere antes de criar) e todos rodam numa transacao so (tudo ou nada).
//  - Banco de versao MAIS NOVA que este app: recusa sem gravar nada (erroVersaoNova).
// Funcoes puras sobre um banco com exec / selectObjects / selectValue (oo1 do sqlite-wasm ou o adaptador dos testes Node).

export const VERSAO_BANCO = 1;
const BASE = ['areas', 'produtos', 'aplicacoes', 'mov_estoque'];
export const PROTECOES = ['trg_mov_estoque_nao_apaga', 'trg_mov_estoque_quantidade_fixa'];

const valores = (db, sql, bind) => db.selectObjects(sql, bind || []).map((r) => Object.values(r)[0]);
const colunas = (db, t) => db.selectObjects('PRAGMA table_info("' + t + '")').map((r) => r.name);
const existe = (db, tipo, nome) => Number(db.selectValue("SELECT count(*) FROM sqlite_master WHERE type = ? AND name = ?", [tipo, nome])) > 0;
function addColuna(db, t, c, def) {
  if (colunas(db, t).includes(c)) return false;
  db.exec('ALTER TABLE ' + t + ' ADD COLUMN ' + c + ' ' + def);
  return true;
}
const agoraLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 19); };
const idEvento = () => 'AUD-' + crypto.randomUUID().replace(/-/g, '').toUpperCase();

export function versaoDoBanco(db) { return Number(db.selectValue('PRAGMA user_version')) || 0; }
export function ehBancoDaFazenda(db) {
  return valores(db, "SELECT name FROM sqlite_master WHERE type='table' AND name IN (" + BASE.map(() => '?').join(',') + ')', BASE).length === BASE.length;
}
// { versao, alvo, maisNova, precisa }: precisa = banco da fazenda com estrutura antiga
export function situacaoMigracao(db, alvo) {
  const a = alvo === undefined ? VERSAO_BANCO : alvo, v = versaoDoBanco(db);
  return { versao: v, alvo: a, maisNova: v > a, precisa: v < a && ehBancoDaFazenda(db) };
}
export function erroVersaoNova(v, alvo) {
  const e = new Error('Este banco foi gravado por uma versão mais nova do app (estrutura ' + v + '; este app conhece até a ' + (alvo === undefined ? VERSAO_BANCO : alvo)
    + '). Atualize o app: Ctrl+F5 no computador (no celular, feche e abra o app de novo). Nada foi alterado.');
  e.codigo = 'VERSAO_NOVA';
  return e;
}
export function conferirVersao(db, alvo) {
  const s = situacaoMigracao(db, alvo);
  if (s.maisNova) throw erroVersaoNova(s.versao, s.alvo);
  return s;
}

// ---------- Passos (em ordem; nunca mude um passo ja publicado: crie o proximo) ----------
export const MIGRACOES = [
  {
    versao: 1,
    nome: 'entrada por nota fiscal (preço e nota nos movimentos, GTIN, notas de entrada, códigos do fornecedor, documento da fazenda) e proteções do estoque',
    aplicar(db, avisos) {
      db.exec(`CREATE TABLE IF NOT EXISTS notas_entrada ( -- Nota fiscal de entrada (NF-e) lancada no estoque (D-083). Nunca apagar: estorno
  id_nota TEXT NOT NULL PRIMARY KEY,
  chave TEXT NOT NULL UNIQUE CHECK (length(chave) = 44 AND chave NOT GLOB '*[^0-9]*'),
  numero TEXT NOT NULL,
  serie TEXT NOT NULL,
  data_emissao TEXT NOT NULL,
  emitente_doc TEXT NOT NULL,
  emitente_nome TEXT,
  destinatario_doc TEXT,
  valor_total REAL NOT NULL CHECK (valor_total >= 0),
  situacao TEXT NOT NULL CHECK (situacao IN ('Lancada','Estornada')),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT
) STRICT`);
      db.exec(`CREATE TABLE IF NOT EXISTS produto_codigos ( -- Codigo do produto em cada fornecedor (cProd da nota) -> produto do app, unidade e fator
  id_produto_codigo TEXT NOT NULL PRIMARY KEY,
  emitente_doc TEXT NOT NULL,
  codigo_fornecedor TEXT NOT NULL,
  id_produto TEXT NOT NULL,
  unidade_nota TEXT,
  fator_para_base REAL CHECK (fator_para_base > 0),
  gtin TEXT,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT,
  UNIQUE (emitente_doc, codigo_fornecedor),
  FOREIGN KEY (id_produto) REFERENCES produtos(id_produto) DEFERRABLE INITIALLY DEFERRED
) STRICT`);
      db.exec(`CREATE TABLE IF NOT EXISTS configuracoes ( -- Configuracoes do app guardadas no banco (vao junto para o Drive). Ex.: documento_fazenda (CPF ou CNPJ)
  chave TEXT NOT NULL PRIMARY KEY,
  valor TEXT,
  atualizado_em TEXT
) STRICT`);
      addColuna(db, 'mov_estoque', 'preco_unitario', 'REAL CHECK (preco_unitario >= 0)'); // na unidade base do produto
      addColuna(db, 'mov_estoque', 'valor', 'REAL CHECK (valor >= 0)');
      addColuna(db, 'mov_estoque', 'id_nota', 'TEXT REFERENCES notas_entrada(id_nota) DEFERRABLE INITIALLY DEFERRED');
      addColuna(db, 'produtos', 'gtin', 'TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS ix_mov_estoque_id_nota ON mov_estoque(id_nota) WHERE id_nota IS NOT NULL');
      // Protecoes (item 7 da revisao 2026-12-01). UNIQUE so se os dados ja cumprem; se nao, pula e avisa (nunca falha por isso).
      const unico = (indice, tabela, coluna, texto) => {
        if (existe(db, 'index', indice)) return;
        const rep = Number(db.selectValue('SELECT count(*) FROM (SELECT ' + coluna + ' FROM ' + tabela + ' WHERE ' + coluna + ' IS NOT NULL GROUP BY ' + coluna + ' HAVING count(*) > 1)'));
        if (rep) { avisos.push('Proteção não criada: ' + texto + ' (' + rep + ' repetido(s) já gravado(s) no banco). O app continua conferindo isso antes de gravar.'); return; }
        db.exec('CREATE UNIQUE INDEX ' + indice + ' ON ' + tabela + '(' + coluna + ') WHERE ' + coluna + ' IS NOT NULL');
      };
      unico('uq_execucao_itens_id_movimentacao', 'execucao_itens', 'id_movimentacao', 'uma execução por movimento de estoque');
      unico('uq_mov_estoque_id_movimentacao_revertida', 'mov_estoque', 'id_movimentacao_revertida', 'um estorno só por movimento');
      db.exec(`CREATE TRIGGER IF NOT EXISTS trg_mov_estoque_nao_apaga BEFORE DELETE ON mov_estoque
BEGIN SELECT RAISE(ABORT, 'Movimento de estoque não se apaga: faça um estorno.'); END`);
      db.exec(`CREATE TRIGGER IF NOT EXISTS trg_mov_estoque_quantidade_fixa BEFORE UPDATE OF quantidade, quantidade_assinada ON mov_estoque
WHEN OLD.quantidade IS NOT NEW.quantidade OR OLD.quantidade_assinada IS NOT NEW.quantidade_assinada
BEGIN SELECT RAISE(ABORT, 'A quantidade de um movimento de estoque não muda: faça um estorno e lance de novo.'); END`);
    }
  }
];

// Aplica os passos que faltam SEM abrir transacao (quem chama abre: migrar, ou a transacao da importacao).
// opc: { auditoria (padrao true; banco novo/importado nao registra), usuario, origem, passos (so testes) }
// Devolve { de, para, passos: [nomes], avisos } ou null se ja estava na versao.
export function aplicarMigracoes(db, opc) {
  const o = opc || {}, passos = o.passos || MIGRACOES, alvo = passos.length ? passos[passos.length - 1].versao : 0;
  const de = conferirVersao(db, alvo).versao;
  if (de >= alvo) return null;
  const feitos = [], avisos = [];
  for (const p of passos) {
    if (p.versao <= de) continue;
    p.aplicar(db, avisos);
    db.exec('PRAGMA user_version = ' + Number(p.versao));
    feitos.push(p.versao + ': ' + p.nome);
  }
  if (o.auditoria !== false) {
    const ins = 'INSERT INTO auditoria (id_evento, quando, usuario, operacao, entidade, id_registro, antes, depois, motivo, resultado) VALUES (?,?,?,?,?,?,?,?,?,?)';
    db.exec({ sql: ins, bind: [idEvento(), agoraLocal(), o.usuario || 'app web', 'Atualizacao da estrutura do banco', 'Sistema', null, 'estrutura ' + de,
      'estrutura ' + alvo + ': ' + feitos.join('; '), 'Atualização automática ao ' + (o.origem || 'abrir o banco') + ' (cópia de segurança feita antes). Nenhum dado foi mudado.', 'Sucesso'] });
    for (const a of avisos) {
      db.exec({ sql: ins, bind: [idEvento(), agoraLocal(), o.usuario || 'app web', 'Atualizacao da estrutura do banco - aviso', 'Sistema', null, null, a, 'Dados já gravados não cumprem a regra; a estrutura foi atualizada sem esta proteção.', 'Sucesso'] });
    }
  }
  return { de, para: alvo, passos: feitos, avisos };
}

// Transacao propria, tudo ou nada: qualquer erro desfaz todos os passos (e a versao).
export function migrar(db, opc) {
  db.exec('BEGIN');
  try {
    const r = aplicarMigracoes(db, opc);
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (x) { /* ja desfeito */ }
    throw e;
  }
}

// Importacao "Atualizar" (parcial) descarta movimentos que ela MESMA inseriu e que apontam para o que nao existe:
// tira os gatilhos de protecao so durante essa limpeza, DENTRO da transacao dela, e devolve a funcao que os recoloca.
export function suspenderProtecoes(db) {
  const sqls = db.selectObjects("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (" + PROTECOES.map(() => '?').join(',') + ')', PROTECOES);
  for (const t of sqls) db.exec('DROP TRIGGER ' + t.name);
  return () => { for (const t of sqls) if (!existe(db, 'trigger', t.name)) db.exec(t.sql); };
}
