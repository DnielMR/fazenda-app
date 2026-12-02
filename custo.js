// Custo do estoque (lote N3, 0.0.28, D-087). Modulo PURO (navegador e Node): so le tabelas ja lidas, nao grava nada.
// Preco = mov_estoque.preco_unitario (so entrada por nota fiscal, na unidade BASE do produto). Preco medio ponderado = soma(qtd x preco) / soma(qtd)
// das entradas COM preco que nao foram estornadas (frete/desconto/imposto nao rateados, D-083 item 5). Entrada sem preco (entrada manual, saldo
// inicial) NAO entra na media e e CONTADA como "sem preco": nunca se inventa valor. Estorno de nota: a entrada original e o estorno saem juntos
// (sinal contrario, nunca somado duas vezes). Consumo = saida confirmada nao estornada (aplicacao, tratamento, ajuste negativo) x preco medio.
// Execucao cujo movimento foi estornado nao entra no custo (o estoque voltou) e vem contada em `estornadas`.
const arred = (x) => Math.round(x * 1e6) / 1e6;
const dinheiro = (x) => Math.round(x * 100) / 100;
const SAIDAS = new Set(['Saida por aplicacao', 'Saida por tratamento', 'Ajuste negativo']);

// T = {mov_estoque, produtos, execucao_itens, aplicacoes}. Devolve
// {produtos: [{id_produto, nome, unidade, precoMedio|null, entradas:{n, quantidade, valor}, semPreco:{n, quantidade}, consumido:{quantidade, valor|null, semPreco}}],
//  safras: [{safra, id_produto, nome, unidade, quantidade, valor|null, semPreco, estornadas}], semPrecoTotal: {entradas, saidas}}
export function custoEstoque(T) {
  const movs = (T.mov_estoque || []).filter((m) => m.situacao === 'Confirmada');
  const revertidos = new Set(movs.filter((m) => m.id_movimentacao_revertida).map((m) => m.id_movimentacao_revertida));
  const porId = new Map(movs.map((m) => [m.id_movimentacao, m]));
  const nomes = new Map((T.produtos || []).map((p) => [p.id_produto, p]));
  const P = new Map();
  const prod = (id, nomeMov, unMov) => {
    if (!P.has(id)) { const p = nomes.get(id) || {}; P.set(id, { id_produto: id, nome: p.nome || nomeMov || '', unidade: p.unidade_base || unMov || '', precoMedio: null, _qp: 0, _vp: 0,
      entradas: { n: 0, quantidade: 0, valor: 0 }, semPreco: { n: 0, quantidade: 0 }, consumido: { quantidade: 0, valor: null, semPreco: 0 }, _saidas: [] }); }
    return P.get(id);
  };
  for (const m of movs) {
    if (m.tipo !== 'Entrada' || revertidos.has(m.id_movimentacao)) continue;
    const q = Math.abs(Number(m.quantidade_assinada) || Number(m.quantidade) || 0), p = prod(m.id_produto, m.produto_nome, m.unidade_base);
    const preco = m.preco_unitario === null || m.preco_unitario === undefined ? null : Number(m.preco_unitario);
    if (preco === null || !Number.isFinite(preco)) { p.semPreco.n++; p.semPreco.quantidade = arred(p.semPreco.quantidade + q); continue; }
    p.entradas.n++; p.entradas.quantidade = arred(p.entradas.quantidade + q); p._qp += q; p._vp += q * preco;
  }
  for (const p of P.values()) { p.entradas.valor = dinheiro(p._vp); p.precoMedio = p._qp > 0 ? arred(p._vp / p._qp) : null; }
  // consumo por produto (todas as saidas que nao foram estornadas)
  for (const m of movs) {
    if (!SAIDAS.has(m.tipo) || revertidos.has(m.id_movimentacao)) continue;
    const q = Math.abs(Number(m.quantidade_assinada) || Number(m.quantidade) || 0), p = prod(m.id_produto, m.produto_nome, m.unidade_base);
    p.consumido.quantidade = arred(p.consumido.quantidade + q);
    if (p.precoMedio === null) p.consumido.semPreco++; else p.consumido.valor = dinheiro((p.consumido.valor || 0) + q * p.precoMedio);
  }
  // consumo por safra x produto: so execucao confirmada de aplicacao cujo movimento NAO foi estornado
  const fichas = new Map((T.aplicacoes || []).map((a) => [a.id_aplicacao, a]));
  const S = new Map();
  for (const e of (T.execucao_itens || [])) {
    if (e.situacao !== 'Confirmada') continue;
    const m = porId.get(e.id_movimentacao), safra = (fichas.get(e.id_aplicacao) || {}).safra || '';
    const k = safra + '|' + e.id_produto;
    if (!S.has(k)) { const p = prod(e.id_produto, e.produto_nome, m && m.unidade_base); S.set(k, { safra, id_produto: e.id_produto, nome: p.nome, unidade: p.unidade, quantidade: 0, valor: null, semPreco: 0, estornadas: 0 }); }
    const s = S.get(k), p = P.get(e.id_produto);
    if (!m || revertidos.has(e.id_movimentacao)) { s.estornadas++; continue; }
    const q = Math.abs(Number(m.quantidade_assinada) || Number(m.quantidade) || 0);
    s.quantidade = arred(s.quantidade + q);
    if (p.precoMedio === null) s.semPreco++; else s.valor = dinheiro((s.valor || 0) + q * p.precoMedio);
  }
  const ord = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
  const produtos = [...P.values()].map(({ _qp, _vp, _saidas, ...p }) => p).sort((a, b) => ord(a.nome, b.nome));
  const safras = [...S.values()].sort((a, b) => ord(b.safra, a.safra) || ord(a.nome, b.nome));
  return { produtos, safras, semPrecoTotal: { entradas: produtos.reduce((t, p) => t + p.semPreco.n, 0), saidas: produtos.reduce((t, p) => t + p.consumido.semPreco, 0) + safras.reduce((t, s) => t + s.semPreco, 0) } };
}

// Resumo curto para o Inicio: quanto entrou, quanto foi consumido (so produtos com preco) e quantos movimentos ficaram sem preco.
export function resumoCusto(T, safra) {
  const c = custoEstoque(T);
  const entradas = dinheiro(c.produtos.reduce((t, p) => t + p.entradas.valor, 0));
  const filtro = c.safras.filter((s) => !safra || s.safra === safra);
  const gasto = dinheiro(filtro.reduce((t, s) => t + (s.valor || 0), 0));
  const semPreco = c.produtos.reduce((t, p) => t + p.semPreco.n, 0) + filtro.reduce((t, s) => t + s.semPreco, 0);
  return { entradas, gasto, semPreco, temPreco: c.produtos.some((p) => p.precoMedio !== null) };
}
