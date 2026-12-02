// Regras do app: SO funcoes puras (sem tela, sem SQL, sem relogio proprio). Roda no navegador (worker) e no Node (testes).
// Um COMANDO e JSON puro: { tipo, dados, idComando, quando, dispositivo }. Pode ser guardado num arquivo (diario de
// operacoes, D-055) e rodado depois, em outro aparelho: repetir o mesmo idComando nao grava de novo (escrita.js).
// Cada tipo de comando = { entidade, validar(dados, ler) -> [erros], planejar(dados, ler, ctx) -> plano }.
//   ler(tabela, onde) devolve a lista de linhas (objetos) em que cada coluna de `onde` e igual ao valor dado (so leitura).
//   plano = { operacoes: [{op:'inserir'|'atualizar'|'excluir', tabela, valores|chave+set}], idRegistro, antes, depois, motivo, conferir }
//   conferir: ['safra'] + safras: [ids] pedem a conferencia de soma das partes dessas safras, dentro da transacao.

// ---------- IDs (R9, D-065): PREFIXO + "-" + 32 hexadecimais MAIUSCULOS (ex.: MED-0A1B...), igual a planilha v0.9 e ao
// validar_contra_esquema.py. Excecao: area AreNN ----------
function bytesAleatorios(n) {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}
export function novoId(prefixo, aleatorio) {
  if (typeof prefixo !== 'string' || !/^[A-Za-z]{2,6}$/.test(prefixo)) throw new Error('Prefixo de ID inválido: ' + prefixo);
  const b = (aleatorio || bytesAleatorios)(16);
  let h = '';
  for (let i = 0; i < 16; i++) h += b[i].toString(16).padStart(2, '0');
  return prefixo + '-' + h.toUpperCase();
}
export const ehIdValido = (id, prefixo) => typeof id === 'string' && new RegExp('^' + prefixo + '-[0-9A-F]{32}$').test(id);

// ---------- Envelope do comando ----------
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?/;
export const REGEX_ID_COMANDO = /^[A-Za-z0-9_-]{8,80}$/;
// Cria um comando novo (idComando gerado aqui; "quando" vem de fora para a funcao continuar pura)
export function novoComando(tipo, dados, quando, dispositivo) {
  return { tipo, dados, idComando: novoId('CMD'), quando, dispositivo: dispositivo || 'pc' };
}
// Devolve a lista de problemas do comando (vazia = ok). Confere tambem que e JSON puro (nada de funcao/Date/undefined).
export function validarEnvelope(cmd) {
  const e = [];
  if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) return ['comando vazio ou em formato errado'];
  if (typeof cmd.tipo !== 'string' || !cmd.tipo) e.push('falta o tipo do comando');
  else if (!Object.prototype.hasOwnProperty.call(COMANDOS, cmd.tipo)) e.push('tipo de comando desconhecido: ' + cmd.tipo);
  if (typeof cmd.idComando !== 'string' || !REGEX_ID_COMANDO.test(cmd.idComando)) e.push('idComando inválido (use 8 a 80 letras, números, - ou _)');
  if (typeof cmd.quando !== 'string' || !ISO.test(cmd.quando)) e.push('quando inválido (use AAAA-MM-DDThh:mm:ss)');
  if (typeof cmd.dispositivo !== 'string' || !cmd.dispositivo.trim()) e.push('falta o dispositivo');
  if (!cmd.dados || typeof cmd.dados !== 'object' || Array.isArray(cmd.dados)) e.push('dados do comando em formato errado');
  else if (!ehJsonPuro(cmd.dados)) e.push('dados não são JSON puro (só texto, número, verdadeiro/falso, nulo, listas e objetos simples)');
  return e;
}
export function ehJsonPuro(v, fundo) {
  if ((fundo || 0) > 20) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every((x) => ehJsonPuro(x, (fundo || 0) + 1));
  if (typeof v === 'object') {
    const p = Object.getPrototypeOf(v);
    return (p === Object.prototype || p === null) && Object.values(v).every((x) => ehJsonPuro(x, (fundo || 0) + 1));
  }
  return false; // undefined, funcao, Date com prototipo proprio, simbolo...
}

// D-069 (J-3): id_evento da auditoria de um comando = "AUD-" + os 32 hex do idComando ("CMD-<hex>" perde o prefixo), no
// formato D-065 e idempotente (mesmo comando = mesmo id_evento). idComando em outro formato (8 a 80 letras/numeros/-/_,
// aceito pelo envelope) vira 32 hex por um resumo fixo (FNV-1a em 4 sementes): o mesmo texto da sempre o mesmo ID.
export function idEventoDoComando(idComando) {
  const s = String(idComando);
  const m = /^[A-Za-z]{2,6}-([0-9A-Fa-f]{32})$/.exec(s);
  if (m) return 'AUD-' + m[1].toUpperCase();
  let h = '';
  for (const semente of [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b]) {
    let x = semente >>> 0;
    for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
    h += x.toString(16).padStart(8, '0');
  }
  return 'AUD-' + h.toUpperCase();
}

// ---------- Copias de seguranca espacadas (D-068) ----------
// Copia automatica: no maximo 1 por dia, antes da 1a gravacao do dia; operacao de risco faz copia extra. O app guarda as
// ultimas MAX_COPIAS dentro do aparelho. copias = [{arquivo, quando: 'AAAA-MM-DDThh:mm:ss', tipo: 'diaria'|'risco', ...}].
export const MAX_COPIAS = 7;
export const precisaCopiaDoDia = (copias, agora) => !(copias || []).some((c) => c.tipo === 'diaria' && String(c.quando).slice(0, 10) === String(agora).slice(0, 10));
// Quais apagar para ficar com as `max` mais novas (a lista volta das mais velhas para as mais novas). `poupar` = nome de
// arquivo que NUNCA sai (revisao 0.0.14 M1: a copia escolhida para restaurar); sai a mais velha das outras no lugar dela.
// 0.0.25 (D-082, revisao achado 6): a copia mais nova feita pela sincronizacao com o Drive de cada origem ('conflito' e
// 'trazer') tambem NUNCA sai na poda (e o banco que "perdeu"); `poupar` pode ser um nome ou uma lista de nomes.
export function copiasDaSincronizacao(copias) {
  const r = [];
  for (const origem of ['conflito', 'trazer']) {
    const c = (copias || []).filter((x) => x.origem === origem).sort((a, b) => String(a.quando).localeCompare(String(b.quando))).pop();
    if (c) r.push(c.arquivo);
  }
  return r;
}
export function copiasParaApagar(copias, max, poupar) {
  const lim = max === undefined ? MAX_COPIAS : max, todas = copias || [];
  const fica = new Set([].concat(poupar || [], copiasDaSincronizacao(todas)));
  const ord = todas.filter((c) => !fica.has(c.arquivo)).sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
  return ord.slice(0, Math.max(0, todas.length - lim));
}
export const nomeCopia = (agora, tipo) => 'copia_' + String(agora).replace(/[-:]/g, '').replace('T', '_').slice(0, 15) + '_' + (tipo === 'risco' ? 'risco' : 'diaria') + '.db';

// ---------- Conferencia de safra (R: partes somam 100% e hectares somam a area da safra Aberta) ----------
// Funcao pura: recebe os numeros ja lidos pela consulta de conferencia (escrita.js) e devolve as mensagens.
export function avaliarSafra({ safra, areaNome, areaHa, partes }) {
  const e = [];
  if (!partes.length) return e; // safra sem partes: nada a conferir (e a regra so vale para quem tem partes)
  const prop = partes.reduce((s, p) => s + (Number(p.proporcao) || 0), 0), ha = partes.reduce((s, p) => s + (Number(p.hectares) || 0), 0);
  const rotulo = 'Safra ' + safra + (areaNome ? ' (' + areaNome + ')' : '');
  if (partes.some((p) => p.proporcao === null || p.proporcao === undefined)) e.push(rotulo + ': há parte sem proporção (%).');
  else if (Math.abs(prop - 100) > 0.01) e.push(rotulo + ': as partes somam ' + Number(prop.toFixed(4)) + '% (precisa ser 100%).');
  const tol = Math.max(0.01, Math.abs(areaHa) * 0.0001);
  if (Math.abs(ha - areaHa) > tol) e.push(rotulo + ': as partes somam ' + Number(ha.toFixed(4)) + ' ha, e a área tem ' + areaHa + ' ha.');
  return e;
}

// ---------- Areas (Fase A1; R9, R12, C3) ----------
// Chave de comparacao do nome: sem diferenca de maiuscula, acento ou espaco ("Talhão 1" = "talhao1" = " TALHAO  1 ").
// So serve para COMPARAR; o nome gravado e o digitado (sem os espacos das pontas), nunca esta chave.
export const chaveNome = (t) => String(t === null || t === undefined ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '');
// R9: a area e a unica excecao do novoId: "Are" + numero com 2 digitos (Are01, Are02... Are100), maior existente + 1 (igual NovoIDArea do VBA)
export function proximoIdArea(ids) {
  let maior = 0;
  for (const id of ids || []) { const m = /^Are(\d+)$/i.exec(String(id || '').trim()); if (m) maior = Math.max(maior, Number(m[1])); }
  return 'Are' + String(maior + 1).padStart(2, '0');
}
// R12: area inativa nao entra em operacao nova (safra, ficha, execucao). Devolve a lista de problemas (vazia = pode usar).
export function conferirAreaParaOperacao(area) {
  if (!area) return ['área não encontrada'];
  return area.situacao === 'Ativa' ? [] : ['A área "' + area.nome + '" está inativa: não entra em operação nova. Reative a área antes, se precisar.'];
}
// C3: area corrigida -> as partes da safra Aberta acompanham, mantendo a proporcao de cada parte. A ultima parte fica com
// o resto (4 casas) para a soma bater EXATAMENTE com a area nova. Devolve [{id_cultivo, hectares, proporcao}].
export function recalcularPartes(partes, haAntigo, haNovo) {
  const ord = partes.slice().sort((a, b) => a.ordem - b.ordem);
  const r4 = (x) => Math.round(x * 10000) / 10000;
  const temProp = ord.every((p) => Number(p.proporcao) > 0);
  let soma = 0;
  return ord.map((p, i) => {
    const prop = temProp ? Number(p.proporcao) : Number(p.hectares) / haAntigo * 100;
    const ha = i === ord.length - 1 ? r4(haNovo - soma) : r4(haNovo * prop / 100);
    soma += ha;
    return { id_cultivo: p.id_cultivo, hectares: ha, proporcao: temProp ? Number(p.proporcao) : r4(prop) };
  });
}
const CAMPOS_AREA = ['fazenda', 'nome', 'hectares', 'situacao', 'observacoes'];
const fmtHa = (n) => String(n).replace('.', ',') + ' ha';
// Confere os campos que vieram (novo = todos obrigatorios). Devolve a lista de erros.
function conferirCamposArea(d, novo, ler, idProprio) {
  const e = [];
  const tem = (k) => Object.prototype.hasOwnProperty.call(d, k);
  for (const k of ['fazenda', 'nome', 'observacoes']) if (tem(k) && d[k] !== null && typeof d[k] !== 'string') e.push(k + ' deve ser texto');
  if (novo || tem('fazenda')) { if (!texto(d.fazenda)) e.push('falta a fazenda'); else if (texto(d.fazenda).length > 80) e.push('fazenda passa de 80 letras'); }
  if (novo || tem('nome')) {
    const nome = texto(d.nome);
    if (!nome) e.push('falta o nome da área');
    else if (nome.length > 80) e.push('nome da área passa de 80 letras');
    else {
      const igual = ler('areas', {}).find((a) => a.id_area !== idProprio && chaveNome(a.nome) === chaveNome(nome));
      if (igual) e.push('Já existe uma área chamada "' + igual.nome + '" (fazenda ' + igual.fazenda + (igual.situacao === 'Ativa' ? '' : ', inativa') + '). Use um nome diferente.');
    }
  }
  if (novo || tem('hectares')) { if (typeof d.hectares !== 'number' || !Number.isFinite(d.hectares) || d.hectares <= 0) e.push('hectares deve ser um número maior que zero'); else if (d.hectares > 1000000) e.push('hectares grande demais'); }
  if (tem('situacao') || novo) { const s = d.situacao === undefined || d.situacao === null ? (novo ? 'Ativa' : null) : d.situacao; if (!['Ativa', 'Inativa'].includes(s)) e.push('situação deve ser Ativa ou Inativa'); }
  if (tem('observacoes') && typeof d.observacoes === 'string' && d.observacoes.length > 2000) e.push('observações passa de 2000 letras');
  return e;
}
const resumoArea = (a) => a.fazenda + ' / ' + a.nome + ' / ' + fmtHa(a.hectares) + ' / ' + a.situacao + (a.observacoes ? ' / obs.: ' + a.observacoes : '');

// ---------- Medidas (Fase A4; D-019, D-057, D-062) ----------
// Quantidade: valor x fator = unidades de referencia (kg, L, sementes, un). Dose: fator = referencia por `quantidade_por`
// da base `por` (ha, kg de semente, sementes). Sigla e apelidos sao unicos entre TODAS as medidas (ativas e inativas),
// comparados sem maiuscula, acento ou espaco (chaveNome). Medida JA USADA nao muda sigla, tipo, grandeza, fator, por nem
// quantidade_por (D-019): inativa e cria outra (cadastrar_medida com `substitui`). Nome, apelidos, situacao e observacoes
// mudam sempre. Inativa sai das listas de escolha (medidasParaEscolha), mas a conversao de historico continua.
export const TIPOS_MEDIDA = ['Quantidade', 'Dose'];
export const GRANDEZAS = ['Massa', 'Volume', 'Sementes', 'Unidade'];
export const BASES_DOSE = ['ha', 'kg de semente', 'sementes'];
const CAMPOS_MEDIDA = ['sigla', 'nome', 'tipo', 'grandeza', 'fator', 'por', 'quantidade_por', 'apelidos', 'situacao', 'observacoes'];
const CAMPOS_TRAVADOS = ['sigla', 'tipo', 'grandeza', 'fator', 'por', 'quantidade_por']; // nao mudam depois de usada (D-019)
const ROTULO_CAMPO_MEDIDA = { sigla: 'sigla', tipo: 'tipo', grandeza: 'grandeza', fator: 'fator', por: '"por"', quantidade_por: 'quantidade por' };
// Onde uma medida aparece gravada (pela sigla): produto (unidade e saldo inicial), doses, fichas, execucao, estoque...
export const USOS_MEDIDA = [
  ['produtos', ['unidade_base'], 'produto', 'produtos'], // unidade base e saldo inicial do produto
  ['mov_estoque', ['unidade_base'], 'movimento de estoque', 'movimentos de estoque'],
  ['tratamento_itens', ['unidade_dose'], 'dose de tratamento', 'doses de tratamento'],
  ['tratamentos', ['unidade'], 'tratamento feito', 'tratamentos feitos'],
  ['safra_cultivos', ['unidade_dose'], 'dose de semente na safra', 'doses de semente na safra'],
  ['aplicacao_itens', ['unidade_dose', 'unidade_quantidade'], 'item de ficha', 'itens de ficha'],
  ['aplicacao_saidas', ['unidade_dose', 'unidade_quantidade'], 'saída de ficha', 'saídas de ficha'],
  ['execucao_itens', ['unidade_dose', 'unidade_quantidade'], 'execução', 'execuções'],
  ['historico_aplicacoes', ['unidade_dose', 'unidade_quantidade'], 'linha de histórico', 'linhas de histórico'],
  ['dose_excecoes', ['unidade_dose'], 'dose por área', 'doses por área']
];
// Devolve [{tabela, n, texto}] so com os usos que existem. ler = o mesmo ler(tabela, onde) dos comandos.
// A unidade gravada e casada como em acharMedida (sigla exata, depois sem maiuscula/acento/espaco, depois apelido; revisao
// 0.0.11 A1): "G", "Kg " ou "litro" gravados contam como uso de g, kg e L. medidas = todas (para saber de quem e o texto).
export function usosDaMedida(medida, ler, medidas) {
  const r = [], todas = medidas || ler('medidas', {}), cache = new Map();
  const ehDela = (t) => {
    if (t === null || t === undefined || t === '') return false;
    if (!cache.has(t)) { const m = acharMedida(todas, String(t)); cache.set(t, !!m && m.id_medida === medida.id_medida); }
    return cache.get(t);
  };
  for (const [tabela, cols, um, varios] of USOS_MEDIDA) {
    const vistos = new Set();
    for (const l of ler(tabela, {})) if (cols.some((c) => ehDela(l[c]))) vistos.add(JSON.stringify(l));
    if (vistos.size) r.push({ tabela, n: vistos.size, texto: vistos.size + ' ' + (vistos.size === 1 ? um : varios) });
  }
  return r;
}
export const listaApelidos = (t) => String(t === null || t === undefined ? '' : t).split(';').map((x) => x.trim()).filter(Boolean);
// Apelidos como gravar: "; " entre eles, sem repetido e sem repetir a propria sigla; vazio -> null
function arrumarApelidos(t, sigla) {
  const vistos = new Set([chaveNome(sigla)]), r = [];
  for (const a of listaApelidos(t)) { const k = chaveNome(a); if (!vistos.has(k)) { vistos.add(k); r.push(a); } }
  return r.length ? r.join('; ') : null;
}
// Acha a medida pela sigla ou por apelido (sem maiuscula/acento/espaco). Inclui inativas (historico continua convertendo).
export function acharMedida(medidas, t) {
  const k = chaveNome(t);
  if (!k) return null;
  const ms = medidas || [];
  return ms.find((m) => m.sigla === t) || ms.find((m) => chaveNome(m.sigla) === k) || ms.find((m) => listaApelidos(m.apelidos).some((a) => chaveNome(a) === k)) || null;
}
// Lista para ESCOLHA NOVA (produto, dose, lancamento): so Ativa, do tipo pedido, em ordem de sigla
export const medidasParaEscolha = (medidas, tipo) => (medidas || []).filter((m) => m.situacao === 'Ativa' && (!tipo || m.tipo === tipo))
  .sort((a, b) => String(a.sigla).localeCompare(String(b.sigla), 'pt-BR', { numeric: true }));
// Importacao (integracao 0.0.11 I-2): a unidade de ESTOQUE (produto e movimento) tem de ser a sigla exata de uma medida do
// tipo Quantidade (ativa ou inativa: historico). Devolve null (ok) ou o motivo. As opcoes oferecidas na correcao sao so
// as Quantidade ATIVAS (medidasParaEscolha).
export function conferirUnidadeEstoque(valor, medidas) {
  const m = (medidas || []).find((x) => x.sigla === String(valor));
  if (!m) return 'não é uma unidade cadastrada em Medidas (sigla exata, como em kg, L, sc 60 kg)';
  if (m.tipo !== 'Quantidade') return 'é uma medida de dose' + (m.por ? ' (por ' + m.por + ')' : '') + ': a unidade de estoque precisa ser uma medida de quantidade (kg, L, sc 60 kg...)';
  return null;
}
export const opcoesUnidadeEstoque = (medidas) => medidasParaEscolha(medidas, 'Quantidade').map((m) => m.sigla);
// Nome de uma parte de safra para a tela (integracao 0.0.11 I-4: nunca o ID): "Parte 2 (Milho) da safra 2026-1 - Talhão 3"
export const rotuloParteSafra = (p, safra, areaNome) => 'Parte ' + (p.ordem === null || p.ordem === undefined ? '?' : p.ordem) + ' (' + (p.cultivar || 'sem cultivar') + ') da safra '
  + (safra || '?') + (areaNome ? ' - ' + areaNome : '');
const redondo = (x) => Number(x.toPrecision(12)); // tira o ruido do ponto flutuante (0,1 + 0,2)
// Converte uma QUANTIDADE (ex.: 2 "gl 20 L") para a unidade base do produto (ex.: "L") = 40. Lanca erro em portugues.
// Massa <-> Sementes so com o PMS (gramas por mil sementes) da semente.
export function quantidadeParaBase(valor, sigla, unidadeBase, opc) {
  const medidas = (opc && opc.medidas) || [];
  if (typeof valor !== 'number' || !Number.isFinite(valor)) throw new Error('Quantidade inválida: ' + valor);
  const de = acharMedida(medidas, sigla), para = acharMedida(medidas, unidadeBase);
  if (!de) throw new Error('Medida "' + sigla + '" não cadastrada. Cadastre em Medidas ou use outra.');
  if (!para) throw new Error('Unidade base "' + unidadeBase + '" não cadastrada.');
  if (de.tipo === 'Dose') throw new Error('"' + de.sigla + '" é uma medida de dose (por ' + de.por + '): não serve para quantidade.');
  if (para.tipo === 'Dose') throw new Error('"' + para.sigla + '" é uma medida de dose: não serve como unidade base.');
  return paraBaseDeRef(valor * de.fator, de, para, opc && opc.pms); // valor x fator = kg, L, sementes ou un
}
// ref = quantidade em kg, L, sementes ou un (grandeza de `de`) -> unidade base `para`. Massa <-> Sementes so com o PMS.
function paraBaseDeRef(ref, de, para, pms) {
  if (de.grandeza !== para.grandeza) {
    if ([de.grandeza, para.grandeza].sort().join('-') !== 'Massa-Sementes') throw new Error('"' + de.sigla + '" (' + de.grandeza.toLowerCase() + ') não converte para "' + para.sigla + '" (' + para.grandeza.toLowerCase() + ').');
    if (typeof pms !== 'number' || !(pms > 0)) throw new Error('Para converter entre sementes e peso precisa do PMS (peso de mil sementes, em gramas) da semente.');
    ref = de.grandeza === 'Sementes' ? ref * pms / 1e6 : ref * 1e6 / pms; // sementes x g/1000 sementes / 1000 = kg
  }
  return redondo(ref / para.fator);
}
// A3: dose por ha x hectares -> quantidade na unidade base do produto (60 ha x 500 mL/ha = 30 L). Dose em sementes/kg so com PMS.
export function doseParaBase(dose, sigla, hectares, unidadeBase, opc) {
  const medidas = (opc && opc.medidas) || [];
  if (typeof dose !== 'number' || !Number.isFinite(dose) || typeof hectares !== 'number' || !Number.isFinite(hectares)) throw new Error('Dose ou hectares inválidos.');
  const de = acharMedida(medidas, sigla), para = acharMedida(medidas, unidadeBase);
  if (!de) throw new Error('Medida "' + sigla + '" não cadastrada. Cadastre em Medidas ou use outra.');
  if (!para) throw new Error('Unidade base "' + unidadeBase + '" não cadastrada.');
  if (de.tipo !== 'Dose') throw new Error('"' + de.sigla + '" não é uma medida de dose.');
  if (de.por !== 'ha') throw new Error('"' + de.sigla + '" é dose por ' + de.por + ', não por hectare.');
  if (para.tipo === 'Dose') throw new Error('"' + para.sigla + '" é uma medida de dose: não serve como unidade base.');
  return paraBaseDeRef(dose * de.fator / de.quantidade_por * hectares, de, para, opc && opc.pms);
}
// A3: calculadora de semente. sementes/ha = populacao / (germinacao/100) x (1 + margem/100); devolve na unidade base, 1 casa.
export function calcularDoseSemente({ populacao, germinacao, margem, pms, unidadeBase, medidas }) {
  if (typeof populacao !== 'number' || !(populacao > 0)) throw new Error('A população (plantas por hectare) precisa ser maior que zero.');
  if (typeof germinacao !== 'number' || !(germinacao > 0) || germinacao > 100) throw new Error('A germinação precisa estar entre 0 e 100 (%).');
  const mg = margem === undefined || margem === null ? 0 : margem;
  if (typeof mg !== 'number' || mg < 0) throw new Error('A margem de segurança não pode ser negativa.');
  const sementesHa = populacao / (germinacao / 100) * (1 + mg / 100);
  const base = acharMedida(medidas || [], unidadeBase);
  if (!base) throw new Error('Unidade base "' + unidadeBase + '" não cadastrada.');
  const valor = quantidadeParaBase(sementesHa, 'sementes', base.sigla, { medidas, pms });
  return { valor: Math.round(valor * 10) / 10, unidade: base.sigla + '/ha' };
}
const vazioNulo = (v) => (v === undefined || v === null || (typeof v === 'string' && !v.trim()) ? null : v);
// Confere a medida como vai ficar (atual + o que veio em d). Devolve a lista de erros.
function conferirCamposMedida(d, novo, ler, atual) {
  const e = [];
  const tem = (k) => Object.prototype.hasOwnProperty.call(d, k);
  for (const k of ['sigla', 'nome', 'tipo', 'grandeza', 'por', 'apelidos', 'situacao', 'observacoes']) if (tem(k) && d[k] !== null && typeof d[k] !== 'string') e.push(k + ' deve ser texto');
  for (const k of ['fator', 'quantidade_por']) if (tem(k) && d[k] !== null && typeof d[k] !== 'number') e.push(k + ' deve ser número');
  if (e.length) return e;
  const m = Object.assign({}, atual || {});
  for (const k of CAMPOS_MEDIDA) if (tem(k)) m[k] = typeof d[k] === 'string' ? (d[k].trim() || null) : d[k];
  if (novo && !m.situacao) m.situacao = 'Ativa';
  if (m.tipo === 'Quantidade' && tem('tipo')) { if (!tem('por')) m.por = null; if (!tem('quantidade_por')) m.quantidade_por = null; } // virou quantidade: "por" sai junto
  if (!m.sigla) e.push('falta a sigla da medida');
  else if (m.sigla.length > 30) e.push('sigla passa de 30 letras');
  if (!m.nome) e.push('falta o nome da medida');
  else if (m.nome.length > 80) e.push('nome da medida passa de 80 letras');
  if (!TIPOS_MEDIDA.includes(m.tipo)) e.push('tipo deve ser Quantidade ou Dose');
  if (!GRANDEZAS.includes(m.grandeza)) e.push('grandeza deve ser Massa, Volume, Sementes ou Unidade');
  if (typeof m.fator !== 'number' || !Number.isFinite(m.fator) || m.fator <= 0) e.push('fator deve ser um número maior que zero');
  if (m.tipo === 'Dose') {
    if (!BASES_DOSE.includes(m.por)) e.push('Medida de dose precisa dizer "por" o quê: ha, kg de semente ou sementes.');
    if (typeof m.quantidade_por !== 'number' || !Number.isFinite(m.quantidade_por) || m.quantidade_por <= 0) e.push('Medida de dose precisa da quantidade por (ex.: 1 ha, 100 kg de semente, 60000 sementes), maior que zero.');
  } else if (m.tipo === 'Quantidade' && (vazioNulo(m.por) !== null || vazioNulo(m.quantidade_por) !== null)) e.push('Medida de quantidade não tem "por" nem quantidade por (isso é só para dose).');
  if (!['Ativa', 'Inativa'].includes(m.situacao)) e.push('situação deve ser Ativa ou Inativa');
  if (m.apelidos && m.apelidos.length > 200) e.push('apelidos passa de 200 letras');
  if (m.observacoes && m.observacoes.length > 2000) e.push('observações passa de 2000 letras');
  if (e.length || !m.sigla) return e;
  // Unicidade: a sigla e cada apelido nao podem ser sigla nem apelido de OUTRA medida
  const outras = ler('medidas', {}).filter((x) => !atual || x.id_medida !== atual.id_medida);
  const dona = (t) => outras.find((x) => chaveNome(x.sigla) === chaveNome(t) || listaApelidos(x.apelidos).some((a) => chaveNome(a) === chaveNome(t)));
  const quem = (x) => '"' + x.sigla + '" (' + x.nome + (x.situacao === 'Ativa' ? '' : ', inativa') + ')';
  const ds = dona(m.sigla);
  if (ds) e.push('Já existe a medida ' + quem(ds) + ' com a sigla ou apelido "' + m.sigla + '". Use outra sigla.');
  for (const a of listaApelidos(m.apelidos)) {
    if (chaveNome(a) === chaveNome(m.sigla)) continue;
    const da = dona(a);
    if (da) e.push('O apelido "' + a + '" já é sigla ou apelido da medida ' + quem(da) + '. Tire esse apelido.');
  }
  return e;
}
function valoresMedida(d, atual) { // linha como fica (texto sem espacos nas pontas; apelidos arrumados)
  const m = Object.assign({}, atual || {});
  for (const k of CAMPOS_MEDIDA) if (Object.prototype.hasOwnProperty.call(d, k)) m[k] = typeof d[k] === 'string' ? (d[k].trim() || null) : d[k];
  if (m.tipo === 'Quantidade') { m.por = null; m.quantidade_por = null; }
  m.apelidos = arrumarApelidos(m.apelidos, m.sigla);
  m.situacao = m.situacao || 'Ativa';
  if (m.observacoes === undefined) m.observacoes = null;
  return m;
}
const numBR = (n) => String(n).replace('.', ',');
const resumoMedida = (m) => m.sigla + ' / ' + m.nome + ' / ' + m.tipo + ' / ' + m.grandeza + ' / fator ' + numBR(m.fator)
  + (m.tipo === 'Dose' ? ' por ' + numBR(m.quantidade_por) + ' ' + m.por : '') + (m.apelidos ? ' / apelidos: ' + m.apelidos : '') + ' / ' + m.situacao
  + (m.observacoes ? ' / obs.: ' + m.observacoes : '');
// Campos que mudam de verdade (null = vazio; apelidos comparados ja arrumados)
function mudancasMedida(d, a) {
  const novo = valoresMedida(d, a);
  return CAMPOS_MEDIDA.filter((k) => Object.prototype.hasOwnProperty.call(d, k) || (k === 'apelidos' && Object.prototype.hasOwnProperty.call(d, 'sigla')) || ((k === 'por' || k === 'quantidade_por') && Object.prototype.hasOwnProperty.call(d, 'tipo')))
    .filter((k) => vazioNulo(novo[k]) !== vazioNulo(a[k]));
}

// ---------- Produtos (Fase A2; R12, D-013, D-015, C8, C9) ----------
// Nome unico sem diferenca de maiuscula, acento ou espaco (chaveNome); grava o digitado. Unidade base = sigla de medida
// Quantidade ATIVA (medidasParaEscolha; apelido vira a sigla). Unidade e saldo inicial so mudam SEM uso (C9, D-015).
// Grupo e principio ativo: catalogo + relacao N:N (D-013). O texto produtos.grupo / principios_ativos e DERIVADO da
// relacao, sempre por textoDosVinculos (rotina unica, C8). Troca de vinculo: cria os novos ANTES de apagar os que sairam,
// na mesma transacao. Produto Tipo Semente: so listado aqui; cadastro e edicao na fase A3 (aba Sementes).
const CAMPOS_PRODUTO = ['nome', 'unidade_base', 'saldo_inicial', 'estoque_minimo', 'situacao', 'observacoes'];
// Onde um produto aparece (C9): movimentos, receitas, semente-base, tratamentos, partes de safra, itens de ficha...
export const USOS_PRODUTO = [
  ['mov_estoque', ['id_produto'], 'movimento de estoque', 'movimentos de estoque'],
  ['tratamento_itens', ['id_semente', 'id_componente'], 'receita de tratamento', 'receitas de tratamento'],
  ['sementes', ['id_produto'], 'cadastro de semente', 'cadastros de semente'], // O4 (revisao 0.0.13): o produto Tipo Semente tem a linha em sementes
  ['sementes', ['id_semente_base'], 'semente-base de outra semente', 'semente-base de outras sementes'],
  ['tratamentos', ['id_semente_tratada', 'id_semente_base'], 'tratamento feito', 'tratamentos feitos'],
  ['safra_cultivos', ['id_produto'], 'parte de safra', 'partes de safra'],
  ['aplicacao_itens', ['id_produto'], 'item de ficha', 'itens de ficha'],
  ['aplicacao_saidas', ['id_produto'], 'saída de ficha', 'saídas de ficha'],
  ['execucao_itens', ['id_produto'], 'execução', 'execuções'],
  ['historico_aplicacoes', ['id_produto'], 'linha de histórico', 'linhas de histórico']
];
// Devolve [{tabela, n, texto}] so dos usos que existem. Saldo inicial maior que zero tambem conta (tabela 'saldo_inicial'),
// porque foi digitado naquela unidade. ler = o mesmo ler(tabela, onde) dos comandos.
export function usosDoProduto(produto, ler) {
  const r = [];
  if (Number(produto.saldo_inicial) > 0) r.push({ tabela: 'saldo_inicial', n: 1, texto: 'saldo inicial de ' + String(produto.saldo_inicial).replace('.', ',') + ' ' + produto.unidade_base });
  for (const [tabela, cols, um, varios] of USOS_PRODUTO) {
    const vistos = new Set();
    for (const c of cols) for (const l of ler(tabela, { [c]: produto.id_produto })) vistos.add(JSON.stringify(l));
    if (vistos.size) r.push({ tabela, n: vistos.size, texto: vistos.size + ' ' + (vistos.size === 1 ? um : varios), cols });
  }
  return r;
}
// R12: produto inativo nao entra em operacao nova (ficha, lancamento, safra, tratamento)
export function conferirProdutoParaOperacao(produto) {
  if (!produto) return ['produto não encontrado'];
  return produto.situacao === 'Ativo' ? [] : ['O produto "' + produto.nome + '" está inativo: não entra em operação nova. Reative o produto antes, se precisar.'];
}
// Lista para ESCOLHA NOVA: so Ativo (e do tipo pedido), em ordem de nome
export const produtosParaEscolha = (produtos, tipo) => (produtos || []).filter((p) => p.situacao === 'Ativo' && (!tipo || p.tipo === tipo))
  .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true }));
// C8: ROTINA UNICA do texto derivado (produtos.grupo e produtos.principios_ativos): nomes do catalogo separados por "; ",
// sem repetido (sem maiuscula/acento/espaco), em ordem alfabetica; nenhum -> null. Use sempre esta (comando, importacao).
export function textoDosVinculos(nomes) {
  const vistos = new Set(), r = [];
  for (const n of nomes || []) { const t = String(n === null || n === undefined ? '' : n).trim(), k = chaveNome(t); if (k && !vistos.has(k)) { vistos.add(k); r.push(t); } }
  r.sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true }));
  return r.length ? r.join('; ') : null;
}
export const RELACOES_PRODUTO = {
  grupos: { rel: 'produto_grupos', cat: 'grupos', id: 'id_grupo', prefixo: 'GRP', col: 'grupo', um: 'grupo', varios: 'grupos' },
  principios: { rel: 'produto_principios', cat: 'principios_ativos', id: 'id_principio', prefixo: 'PAT', col: 'principios_ativos', um: 'princípio ativo', varios: 'princípios ativos' }
};
// Textos derivados de um produto a partir do banco (relacao + catalogo): {grupo, principios_ativos}
export function textosDoProduto(idProduto, ler) {
  const r = {};
  for (const def of Object.values(RELACOES_PRODUTO)) {
    const cat = new Map(ler(def.cat, {}).map((c) => [c[def.id], c.nome]));
    r[def.col] = textoDosVinculos(ler(def.rel, { id_produto: idProduto }).map((l) => cat.get(l[def.id])).filter((n) => n !== undefined));
  }
  return r;
}
// Itens de grupo/principio que vieram no comando: texto (nome) ou {nome, id_grupo|id_principio}. A tela manda o ID do novo
// (mesmo comando = mesmo ID em outro aparelho). Devolve {erros, itens:[{nome, id, novo}]} ja casados com o catalogo.
function resolverVinculos(lista, def, ler) {
  const erros = [], itens = [], vistos = new Set();
  if (lista === undefined || lista === null) return { erros, itens };
  if (!Array.isArray(lista)) return { erros: [def.varios + ' deve ser uma lista'], itens };
  const catalogo = ler(def.cat, {});
  for (const x of lista) {
    const nome = texto(typeof x === 'string' ? x : x && x.nome), id = x && typeof x === 'object' ? x[def.id] : undefined;
    if (!nome) { erros.push('há ' + def.um + ' sem nome'); continue; }
    if (nome.length > 80) { erros.push(def.um + ' "' + nome + '" passa de 80 letras'); continue; }
    const k = chaveNome(nome);
    if (vistos.has(k)) continue;
    vistos.add(k);
    const porId = id ? catalogo.find((c) => c[def.id] === id) : null;
    const porNome = catalogo.find((c) => chaveNome(c.nome) === k);
    if (porId && chaveNome(porId.nome) !== k) { erros.push(def.um + ' "' + nome + '": o ID enviado é de "' + porId.nome + '"'); continue; }
    const achado = porId || porNome;
    if (achado) itens.push({ nome: achado.nome, id: achado[def.id], novo: false });
    else {
      if (id !== undefined && id !== null && !ehIdValido(id, def.prefixo)) { erros.push(def.id + ' inválido: ' + id); continue; }
      itens.push({ nome, id: id || null, novo: true });
    }
  }
  return { erros, itens };
}
// Operacoes da troca de vinculo (C8): catalogo novo, depois vinculos novos, e SO DEPOIS apaga os que sairam.
function opsVinculos(idProduto, itens, def, ler, agora) {
  const ins = [], del = [], cat = [];
  const atuais = new Set(ler(def.rel, { id_produto: idProduto }).map((l) => l[def.id]));
  const final = new Set();
  for (const it of itens) {
    if (it.novo) { it.id = it.id || novoId(def.prefixo); cat.push({ op: 'inserir', tabela: def.cat, valores: { [def.id]: it.id, nome: it.nome, criado_em: agora || null } }); }
    final.add(it.id);
    if (!atuais.has(it.id)) ins.push({ op: 'inserir', tabela: def.rel, valores: { id_produto: idProduto, [def.id]: it.id } });
  }
  for (const id of atuais) if (!final.has(id)) del.push({ op: 'excluir', tabela: def.rel, chave: { id_produto: idProduto, [def.id]: id } });
  return { cat, ins, del };
}
// J-1 (Atualizar com planilha): vinculos de um produto que JA existe no app seguem a decisao do produto.
// 'app' = nada muda; 'planilha' = ficam os da planilha (entra o que falta, sai o que a planilha nao tem); produto novo = os da planilha.
export function vinculosNaMescla(decisao, doApp, daPlanilha) {
  const a = new Set(doApp || []), p = new Set(daPlanilha || []);
  if (decisao === 'app') return { inserir: [], apagar: [] };
  return { inserir: [...p].filter((x) => !a.has(x)), apagar: decisao === 'planilha' ? [...a].filter((x) => !p.has(x)) : [] };
}
// O texto derivado gravado precisa ser refeito? So quando o CONJUNTO de nomes difere (ordem diferente nao conta, para o
// Atualizar seguinte nao ver diferenca so de ordem com a planilha)
export function textoPrecisaRefazer(atual, derivado) {
  const conj = (t) => [...new Set(String(t || '').split(';').map(chaveNome).filter(Boolean))].sort().join('|');
  return conj(atual) !== conj(derivado);
}
// P-34 (importacao): duas linhas de produto com nome parecido que o usuario diz serem o MESMO. So junta se tipo e unidade
// base forem iguais (movimentos de uma unidade nao podem virar de outra). Devolve null (pode) ou o motivo.
export function conferirJuncaoProdutos(fica, sai) {
  if (!fica || !sai) return 'a outra linha do produto não foi lida (corrija-a primeiro)';
  if (fica.tipo !== sai.tipo) return 'os dois têm tipo diferente (' + fica.tipo + ' e ' + sai.tipo + '): não dá para juntar';
  if (fica.tipo === 'Semente') return 'produto do tipo Semente ainda não pode ser juntado (fica para a aba Sementes)';
  if (String(fica.unidade_base) !== String(sai.unidade_base)) return 'os dois têm unidade diferente (' + fica.unidade_base + ' e ' + sai.unidade_base + '): não dá para juntar';
  return null;
}
const resumoProduto = (p) => p.nome + ' / ' + p.tipo + ' / ' + p.unidade_base + ' / saldo inicial ' + numBR(p.saldo_inicial) + ' / mín. ' + (p.estoque_minimo === null || p.estoque_minimo === undefined ? 'vazio' : numBR(p.estoque_minimo))
  + ' / ' + p.situacao + ' / grupos: ' + (p.grupo || 'nenhum') + ' / princípios: ' + (p.principios_ativos || 'nenhum') + (p.observacoes ? ' / obs.: ' + p.observacoes : '');
// Confere os campos que vieram (novo = todos obrigatorios). atual = linha do banco (editar). Devolve {erros, unidade (sigla)}.
function conferirCamposProduto(d, novo, ler, atual) {
  const e = [];
  const tem = (k) => Object.prototype.hasOwnProperty.call(d, k);
  for (const k of ['nome', 'unidade_base', 'situacao', 'observacoes']) if (tem(k) && d[k] !== null && typeof d[k] !== 'string') e.push(k + ' deve ser texto');
  for (const k of ['saldo_inicial', 'estoque_minimo']) if (tem(k) && d[k] !== null && (typeof d[k] !== 'number' || !Number.isFinite(d[k]))) e.push(k + ' deve ser número');
  if (e.length) return { erros: e };
  let unidade = atual ? atual.unidade_base : null;
  if (novo || tem('nome')) {
    const nome = texto(d.nome);
    if (!nome) e.push('falta o nome do produto');
    else if (nome.length > 120) e.push('nome do produto passa de 120 letras');
    else {
      const igual = ler('produtos', {}).find((p) => (!atual || p.id_produto !== atual.id_produto) && chaveNome(p.nome) === chaveNome(nome));
      if (igual) e.push('Já existe um produto chamado "' + igual.nome + '"' + (igual.situacao === 'Ativo' ? '' : ' (inativo)') + '. Use um nome diferente' + (igual.situacao === 'Ativo' ? '.' : ', ou reative o que já existe.'));
    }
  }
  if (novo || tem('unidade_base')) {
    const t = texto(d.unidade_base);
    if (!t) e.push('falta a unidade base do produto');
    else {
      const medidas = ler('medidas', {}), m = acharMedida(medidas, t);
      if (!m) e.push('A unidade "' + t + '" não está em Medidas. Cadastre-a lá ou escolha da lista.');
      else if (m.tipo !== 'Quantidade') e.push('"' + m.sigla + '" é uma medida de dose: a unidade de estoque precisa ser de quantidade (kg, L, sc 60 kg...).');
      else if (!medidasParaEscolha(medidas, 'Quantidade').some((x) => x.id_medida === m.id_medida) && !(atual && m.sigla === atual.unidade_base)) e.push('A medida "' + m.sigla + '" está inativa: escolha uma medida ativa.');
      else unidade = m.sigla;
    }
  }
  if (novo && d.saldo_inicial !== undefined && d.saldo_inicial !== null && d.saldo_inicial < 0) e.push('saldo inicial não pode ser negativo');
  if (!novo && tem('saldo_inicial') && (d.saldo_inicial === null || d.saldo_inicial < 0)) e.push('saldo inicial deve ser zero ou mais');
  if (tem('estoque_minimo') && d.estoque_minimo !== null && d.estoque_minimo < 0) e.push('estoque mínimo não pode ser negativo');
  if (tem('situacao') || novo) { const s = d.situacao === undefined || d.situacao === null ? (novo ? 'Ativo' : null) : d.situacao; if (!['Ativo', 'Inativo'].includes(s)) e.push('situação deve ser Ativo ou Inativo'); }
  if (tem('observacoes') && typeof d.observacoes === 'string' && d.observacoes.length > 2000) e.push('observações passa de 2000 letras');
  if (tem('tipo') && d.tipo !== 'Insumo') e.push(d.tipo === 'Semente' ? 'Produto do tipo Semente é cadastrado em Cadastros > Sementes.' : 'tipo deve ser Insumo');
  return { erros: e, unidade };
}

// ---------- Registro de comandos: tipo -> definicao ----------
const texto = (v) => (typeof v === 'string' ? v.trim() : '');

export const COMANDOS = {
  // Exemplo simples (prova o mecanismo): troca o texto de Observacoes de uma ficha. Nao mexe em estoque nem em numero.
  ajustar_observacao_ficha: {
    entidade: 'Aplicacao',
    validar(d, ler) {
      const e = [];
      if (!texto(d.id_aplicacao)) e.push('falta a ficha (id_aplicacao)');
      else if (!ler('aplicacoes', { id_aplicacao: d.id_aplicacao }).length) e.push('ficha não encontrada: ' + d.id_aplicacao);
      if (d.observacoes !== null && typeof d.observacoes !== 'string') e.push('observações deve ser texto');
      else if (typeof d.observacoes === 'string' && d.observacoes.length > 2000) e.push('observações passa de 2000 letras');
      return e;
    },
    planejar(d, ler, ctx) {
      const ficha = ler('aplicacoes', { id_aplicacao: d.id_aplicacao })[0];
      const novo = texto(d.observacoes) || null;
      return {
        operacoes: [{ op: 'atualizar', tabela: 'aplicacoes', chave: { id_aplicacao: d.id_aplicacao }, set: { observacoes: novo, atualizado_em: ctx.agora } }],
        idRegistro: d.id_aplicacao,
        antes: 'observacoes=' + (ficha.observacoes === null ? 'vazio' : ficha.observacoes),
        depois: 'observacoes=' + (novo === null ? 'vazio' : novo),
        motivo: d.motivo ? String(d.motivo) : 'Ajuste de observação da ficha ' + ficha.numero
      };
    }
  },

  // Fase A1: nova area. dados {fazenda, nome, hectares, situacao?='Ativa', observacoes?}. ID AreNN (R9).
  cadastrar_area: {
    entidade: 'Area',
    validar(d, ler) { return conferirCamposArea(d, true, ler, null); },
    planejar(d, ler, ctx) {
      const v = { id_area: proximoIdArea(ler('areas', {}).map((a) => a.id_area)), fazenda: texto(d.fazenda), nome: texto(d.nome), hectares: d.hectares,
        situacao: d.situacao || 'Ativa', observacoes: texto(d.observacoes) || null, criado_em: ctx.agora, atualizado_em: ctx.agora };
      return { operacoes: [{ op: 'inserir', tabela: 'areas', valores: v }], idRegistro: v.id_area, antes: null, depois: resumoArea(v), motivo: d.motivo ? String(d.motivo) : 'Cadastro de área' };
    }
  },

  // Fase A1: editar/inativar/reativar area. dados {id_area, + so os campos que mudam: fazenda, nome, hectares, situacao, observacoes; motivo}.
  // Nunca apaga (R5). Hectares: exige motivo; se a area tem safra Aberta, recalcula as partes dela (C3), na mesma transacao,
  // e a conferencia de soma roda antes do COMMIT. Fichas ja emitidas guardam os hectares delas (snapshot) e nao mudam.
  // Inativar com safra Aberta e recusado (encerre a safra antes).
  editar_area: {
    entidade: 'Area',
    validar(d, ler) {
      if (!texto(d.id_area)) return ['falta a área (id_area)'];
      const a = ler('areas', { id_area: d.id_area })[0];
      if (!a) return ['área não encontrada: ' + d.id_area];
      const e = conferirCamposArea(d, false, ler, a.id_area);
      if (e.length) return e;
      const muda = CAMPOS_AREA.filter((k) => Object.prototype.hasOwnProperty.call(d, k) && (k === 'hectares' ? d.hectares !== a.hectares : (texto(d[k]) || null) !== (a[k] === null ? null : String(a[k]).trim() || null)));
      if (!muda.length) return ['Nada mudou: não há o que gravar.'];
      const abertas = ler('safras', { id_area: a.id_area, situacao: 'Aberta' });
      if (muda.includes('hectares') && !texto(d.motivo)) e.push('Diga o motivo da correção dos hectares (fica na auditoria).');
      if (muda.includes('situacao') && d.situacao === 'Inativa' && abertas.length) e.push('A área "' + a.nome + '" tem a safra ' + abertas.map((s) => s.safra).join(', ') + ' aberta: encerre a safra antes de inativar a área.');
      return e;
    },
    planejar(d, ler, ctx) {
      const a = ler('areas', { id_area: d.id_area })[0];
      const set = {}, novo = Object.assign({}, a);
      for (const k of CAMPOS_AREA) {
        if (!Object.prototype.hasOwnProperty.call(d, k)) continue;
        const v = k === 'hectares' ? d.hectares : (texto(d[k]) || null);
        if (v !== a[k]) { set[k] = v; novo[k] = v; }
      }
      set.atualizado_em = ctx.agora;
      const ops = [{ op: 'atualizar', tabela: 'areas', chave: { id_area: a.id_area }, set }];
      const safras = [], notas = [];
      if (set.hectares !== undefined) {
        for (const s of ler('safras', { id_area: a.id_area, situacao: 'Aberta' })) {
          const partes = ler('safra_cultivos', { id_safra: s.id_safra });
          if (!partes.length) continue;
          for (const p of recalcularPartes(partes, a.hectares, set.hectares)) ops.push({ op: 'atualizar', tabela: 'safra_cultivos', chave: { id_cultivo: p.id_cultivo }, set: { hectares: p.hectares, proporcao: p.proporcao } });
          ops.push({ op: 'atualizar', tabela: 'safras', chave: { id_safra: s.id_safra }, set: { atualizado_em: ctx.agora } });
          safras.push(s.id_safra); notas.push('partes da safra ' + s.safra + ' recalculadas (' + partes.length + ')');
        }
      }
      const acao = set.situacao === 'Inativa' ? 'Inativação' : set.situacao === 'Ativa' ? 'Reativação' : set.hectares !== undefined ? 'Correção de hectares' : 'Edição';
      return {
        operacoes: ops, idRegistro: a.id_area, antes: resumoArea(a), depois: resumoArea(novo) + (notas.length ? ' | ' + notas.join('; ') : ''),
        motivo: acao + ' de área' + (texto(d.motivo) ? ': ' + texto(d.motivo) : ''),
        conferir: safras.length ? ['safra'] : undefined, safras
      };
    }
  },

  // Fase A4: nova medida. dados {sigla, nome, tipo, grandeza, fator, por?, quantidade_por?, apelidos?, observacoes?,
  // situacao?='Ativa', id_medida? (MED + 32 hex; a tela manda, para o mesmo comando dar o mesmo ID em outro aparelho),
  // substitui? = id de uma medida que fica Inativa NA MESMA transacao ("inativar e criar outra", D-019)}.
  cadastrar_medida: {
    entidade: 'Medida',
    validar(d, ler) {
      const e = conferirCamposMedida(d, true, ler, null);
      if (d.id_medida !== undefined && d.id_medida !== null && !ehIdValido(d.id_medida, 'MED')) e.push('id_medida inválido');
      else if (d.id_medida && ler('medidas', { id_medida: d.id_medida }).length) e.push('Já existe uma medida com este ID.');
      if (d.substitui !== undefined && d.substitui !== null) {
        const v = typeof d.substitui === 'string' ? ler('medidas', { id_medida: d.substitui })[0] : null;
        if (!v) e.push('medida a substituir não encontrada: ' + d.substitui);
        else if (v.tipo !== d.tipo || v.grandeza !== d.grandeza) e.push('A medida nova precisa ter o mesmo tipo e a mesma grandeza da que ela substitui ("' + v.sigla + '": ' + v.tipo + ', ' + v.grandeza + '). Para outro tipo ou grandeza, cadastre sem substituir.');
      }
      return e;
    },
    planejar(d, ler, ctx) {
      const v = valoresMedida(d, null);
      const linha = { id_medida: d.id_medida || novoId('MED'), sigla: v.sigla, nome: v.nome, tipo: v.tipo, grandeza: v.grandeza, fator: v.fator,
        por: v.por === undefined ? null : v.por, quantidade_por: v.quantidade_por === undefined ? null : v.quantidade_por, apelidos: v.apelidos,
        situacao: v.situacao, observacoes: v.observacoes, criado_em: ctx.agora };
      const ops = [{ op: 'inserir', tabela: 'medidas', valores: linha }];
      let motivo = 'Cadastro de medida';
      if (d.substitui) {
        const velha = ler('medidas', { id_medida: d.substitui })[0];
        if (velha.situacao !== 'Inativa') ops.push({ op: 'atualizar', tabela: 'medidas', chave: { id_medida: velha.id_medida }, set: { situacao: 'Inativa' } });
        motivo = 'Cadastro de medida no lugar de "' + velha.sigla + '" (inativada; o fator de medida usada não muda)';
      }
      return { operacoes: ops, idRegistro: linha.id_medida, antes: null, depois: resumoMedida(linha), motivo: motivo + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  },

  // Fase A4: editar/inativar/reativar medida (D-057). dados {id_medida, + so os campos que mudam; motivo?}. Nunca apaga.
  // Medida ja usada (USOS_MEDIDA) nao muda sigla, tipo, grandeza, fator, por nem quantidade_por (D-019).
  editar_medida: {
    entidade: 'Medida',
    validar(d, ler) {
      if (!texto(d.id_medida)) return ['falta a medida (id_medida)'];
      const a = ler('medidas', { id_medida: d.id_medida })[0];
      if (!a) return ['medida não encontrada: ' + d.id_medida];
      const e = conferirCamposMedida(d, false, ler, a);
      if (e.length) return e;
      const muda = mudancasMedida(d, a);
      if (!muda.length) return ['Nada mudou: não há o que gravar.'];
      const travados = muda.filter((k) => CAMPOS_TRAVADOS.includes(k));
      if (travados.length) {
        const usos = usosDaMedida(a, ler);
        if (usos.length) e.push('A medida "' + a.sigla + '" já foi usada (' + usos.map((u) => u.texto).join(', ') + '): ' + travados.map((k) => ROTULO_CAMPO_MEDIDA[k]).join(', ')
          + ' não ' + (travados.length === 1 ? 'pode' : 'podem') + ' mudar, para não alterar contas já feitas. Nome, apelidos e situação podem mudar. Para usar outro valor, inative esta medida e cadastre outra.');
      }
      return e;
    },
    planejar(d, ler) {
      const a = ler('medidas', { id_medida: d.id_medida })[0];
      const novo = valoresMedida(d, a), set = {};
      for (const k of mudancasMedida(d, a)) set[k] = vazioNulo(novo[k]);
      if (novo.tipo === 'Quantidade') { if (a.por !== null) set.por = null; if (a.quantidade_por !== null) set.quantidade_por = null; }
      if (Object.prototype.hasOwnProperty.call(set, 'sigla') || Object.prototype.hasOwnProperty.call(set, 'apelidos')) set.apelidos = novo.apelidos;
      const acao = set.situacao === 'Inativa' ? 'Inativação' : set.situacao === 'Ativa' ? 'Reativação' : 'Edição';
      return { operacoes: [{ op: 'atualizar', tabela: 'medidas', chave: { id_medida: a.id_medida }, set }], idRegistro: a.id_medida,
        antes: resumoMedida(a), depois: resumoMedida(Object.assign({}, a, set)), motivo: acao + ' de medida' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  },

  // Fase A2: novo produto (Tipo Insumo; Semente fica na A3). dados {nome, unidade_base, saldo_inicial?=0, estoque_minimo?,
  // observacoes?, grupos?: [nome | {nome, id_grupo}], principios?: [nome | {nome, id_principio}], id_produto? (PRO + 32 hex,
  // a tela manda)}. Grupo/principio que nao existe no catalogo e criado na mesma transacao.
  cadastrar_produto: {
    entidade: 'Produto',
    validar(d, ler) {
      const { erros } = conferirCamposProduto(d, true, ler, null);
      if (d.id_produto !== undefined && d.id_produto !== null && !ehIdValido(d.id_produto, 'PRO')) erros.push('id_produto inválido');
      else if (d.id_produto && ler('produtos', { id_produto: d.id_produto }).length) erros.push('Já existe um produto com este ID.');
      for (const [k, def] of Object.entries(RELACOES_PRODUTO)) erros.push(...resolverVinculos(d[k], def, ler).erros);
      return erros;
    },
    planejar(d, ler, ctx) {
      const { unidade } = conferirCamposProduto(d, true, ler, null);
      const id = d.id_produto || novoId('PRO'), saldo = typeof d.saldo_inicial === 'number' ? d.saldo_inicial : 0;
      const linha = { id_produto: id, nome: texto(d.nome), tipo: 'Insumo', grupo: null, principios_ativos: null, unidade_base: unidade, saldo_inicial: saldo,
        estoque_minimo: typeof d.estoque_minimo === 'number' ? d.estoque_minimo : null, situacao: d.situacao || 'Ativo', observacoes: texto(d.observacoes) || null,
        saldo_atual: saldo, criado_em: ctx.agora, atualizado_em: ctx.agora };
      const cat = [], ins = [], novos = [];
      for (const [k, def] of Object.entries(RELACOES_PRODUTO)) {
        const { itens } = resolverVinculos(d[k], def, ler);
        const o = opsVinculos(id, itens, def, ler, ctx.agora);
        cat.push(...o.cat); ins.push(...o.ins);
        linha[def.col] = textoDosVinculos(itens.map((x) => x.nome));
        itens.filter((x) => x.novo).forEach((x) => novos.push(def.um + ' novo "' + x.nome + '"'));
      }
      return { operacoes: [{ op: 'inserir', tabela: 'produtos', valores: linha }].concat(cat, ins), idRegistro: id, antes: null,
        depois: resumoProduto(linha) + (novos.length ? ' | ' + novos.join('; ') : ''), motivo: 'Cadastro de produto' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  },

  // Fase A2: editar/inativar/reativar produto (D-015). dados {id_produto, + so os campos que mudam: nome, unidade_base,
  // saldo_inicial, estoque_minimo, situacao, observacoes; grupos/principios = lista COMPLETA nova; motivo}. Nunca apaga.
  // Unidade e saldo inicial so mudam sem uso (C9; saldo inicial: motivo obrigatorio). Vinculos: cria antes de apagar (C8).
  editar_produto: {
    entidade: 'Produto',
    validar(d, ler) {
      if (!texto(d.id_produto)) return ['falta o produto (id_produto)'];
      const a = ler('produtos', { id_produto: d.id_produto })[0];
      if (!a) return ['produto não encontrado: ' + d.id_produto];
      if (a.tipo === 'Semente') return ['O produto "' + a.nome + '" é do tipo Semente: é editado em Cadastros > Sementes.'];
      const { erros: e, unidade } = conferirCamposProduto(d, false, ler, a);
      for (const [k, def] of Object.entries(RELACOES_PRODUTO)) e.push(...resolverVinculos(d[k], def, ler).erros);
      if (e.length) return e;
      const muda = mudancasProduto(d, a, unidade, ler);
      if (!muda.length) return ['Nada mudou: não há o que gravar.'];
      if (muda.includes('unidade_base') || muda.includes('saldo_inicial')) {
        const usos = usosDoProduto(a, ler);
        const usoUn = usos, usoSaldo = usos.filter((u) => u.tabela !== 'saldo_inicial');
        if (muda.includes('unidade_base') && usoUn.length) e.push('A unidade do produto "' + a.nome + '" não pode mudar: ele já tem ' + usoUn.map((u) => u.texto).join(', ') + '. Para usar outra unidade, inative este produto e cadastre outro.');
        if (muda.includes('saldo_inicial') && usoSaldo.length) e.push('O saldo inicial do produto "' + a.nome + '" está travado: ele já tem ' + usoSaldo.map((u) => u.texto).join(', ') + '. Corrija o estoque com um lançamento de ajuste.');
        else if (muda.includes('saldo_inicial') && !texto(d.motivo)) e.push('Diga o motivo da correção do saldo inicial (fica na auditoria).');
      }
      return e;
    },
    planejar(d, ler, ctx) {
      const a = ler('produtos', { id_produto: d.id_produto })[0];
      const { unidade } = conferirCamposProduto(d, false, ler, a);
      const muda = mudancasProduto(d, a, unidade, ler), set = {};
      for (const k of muda.filter((x) => CAMPOS_PRODUTO.includes(x))) set[k] = k === 'unidade_base' ? unidade : typeof d[k] === 'string' ? (texto(d[k]) || null) : d[k];
      if (Object.prototype.hasOwnProperty.call(set, 'saldo_inicial')) { // sem uso: nenhum movimento, saldo atual = saldo inicial
        const mov = ler('mov_estoque', { id_produto: a.id_produto, situacao: 'Confirmada' }).reduce((s, m) => s + (Number(m.quantidade_assinada) || 0), 0);
        set.saldo_atual = redondo(set.saldo_inicial + mov);
      }
      const cat = [], ins = [], del = [], notas = [];
      for (const [k, def] of Object.entries(RELACOES_PRODUTO)) {
        if (!muda.includes(k)) continue;
        const { itens } = resolverVinculos(d[k], def, ler);
        const o = opsVinculos(a.id_produto, itens, def, ler, ctx.agora);
        cat.push(...o.cat); ins.push(...o.ins); del.push(...o.del);
        set[def.col] = textoDosVinculos(itens.map((x) => x.nome));
        itens.filter((x) => x.novo).forEach((x) => notas.push(def.um + ' novo "' + x.nome + '"'));
      }
      set.atualizado_em = ctx.agora;
      const acao = set.situacao === 'Inativo' ? 'Inativação' : set.situacao === 'Ativo' ? 'Reativação' : set.saldo_inicial !== undefined ? 'Correção de saldo inicial' : 'Edição';
      // ordem C8: produto e catalogo novo, vinculos novos, e so depois os vinculos que sairam (tudo na mesma transacao)
      return { operacoes: [{ op: 'atualizar', tabela: 'produtos', chave: { id_produto: a.id_produto }, set }].concat(cat, ins, del), idRegistro: a.id_produto,
        antes: resumoProduto(a), depois: resumoProduto(Object.assign({}, a, set)) + (notas.length ? ' | ' + notas.join('; ') : ''),
        motivo: acao + ' de produto' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  }
};
// Campos do produto que mudam de verdade (grupos/principios: o conjunto de IDs final difere do atual)
function mudancasProduto(d, a, unidade, ler) {
  const tem = (k) => Object.prototype.hasOwnProperty.call(d, k), vz = (v) => (v === undefined || v === null || v === '' ? null : v);
  const r = CAMPOS_PRODUTO.filter((k) => tem(k)).filter((k) => {
    const novo = k === 'unidade_base' ? unidade : typeof d[k] === 'string' ? (texto(d[k]) || null) : d[k];
    return typeof novo === 'number' && typeof a[k] === 'number' ? Math.abs(novo - a[k]) > 1e-12 : vz(novo) !== vz(a[k]);
  });
  for (const [k, def] of Object.entries(RELACOES_PRODUTO)) {
    if (!tem(k)) continue;
    const { itens } = resolverVinculos(d[k], def, ler);
    const atuais = new Set(ler(def.rel, { id_produto: a.id_produto }).map((l) => l[def.id]));
    const novos = itens.map((x) => x.id);
    if (itens.some((x) => x.novo) || novos.length !== atuais.size || novos.some((id) => !atuais.has(id))) r.push(k);
    else if (textoDosVinculos(itens.map((x) => x.nome)) !== vz(a[def.col])) r.push(k); // texto derivado fora de ordem: acerta
  }
  return r;
}

// ---------- Sementes, cultivares e codigos (Fase A3; D-020, D-030, D-034, P-37) ----------
// Semente = produto Tipo Semente + 1 linha em sementes (1:1). Unidade so de massa ou de sementes; PMS (g por mil sementes) so e
// obrigatorio para converter sementes <-> kg (quantidadeParaBase/doseParaBase pedem). Nasce em Rascunho: o tratamento precisa ser
// ACEITO (aceitar_tratamento) para a semente entrar numa parte de safra. Cultivar e codigo: catalogo (cultivares, codigos); o
// nome digitado que nao existe vira cultivar/codigo novo na mesma transacao; a linha da semente guarda o ID e a copia do nome.
const GRANDEZAS_SEMENTE = ['Massa', 'Sementes'];
export const TIPOS_TRATAMENTO = ['Sem tratamento', 'Industrial', 'On farm'];
const r4 = (x) => Math.round(x * 10000) / 10000;
const numOk = (v) => typeof v === 'number' && Number.isFinite(v);
const tem = (d, k) => Object.prototype.hasOwnProperty.call(d, k);
const ERRO_UNIDADE_SEMENTE = 'Semente fica em medida de massa (kg, sc 60 kg) ou de sementes (mil sementes, sc 60 mil sem).';

function conferirCamposSemente(d, novo) {
  const e = [];
  for (const k of ['cultivar', 'codigo', 'lote', 'peneira']) if (tem(d, k) && d[k] !== null && typeof d[k] !== 'string') e.push(k + ' deve ser texto');
  for (const k of ['germinacao', 'vigor', 'pms']) if (tem(d, k) && d[k] !== null && !numOk(d[k])) e.push(k + ' deve ser número');
  if (novo && !texto(d.cultivar)) e.push('falta a cultivar (ex.: Soja, Milho)');
  for (const [k, max, rot] of [['cultivar', 80, 'cultivar'], ['codigo', 60, 'código'], ['lote', 60, 'lote'], ['peneira', 40, 'peneira']]) if (typeof d[k] === 'string' && texto(d[k]).length > max) e.push(rot + ' passa de ' + max + ' letras');
  for (const [k, rot] of [['germinacao', 'germinação'], ['vigor', 'vigor']]) if (numOk(d[k]) && (d[k] <= 0 || d[k] > 100)) e.push(rot + ' deve ficar entre 0 e 100 (%)');
  if (numOk(d.pms) && d.pms <= 0) e.push('PMS (peso de mil sementes, em gramas) deve ser maior que zero');
  return e;
}
const erroUnidadeSemente = (unidade, ler) => {
  const m = unidade ? acharMedida(ler('medidas', {}), unidade) : null;
  return m && !GRANDEZAS_SEMENTE.includes(m.grandeza) ? [ERRO_UNIDADE_SEMENTE] : [];
};
// Cultivar (e codigo, opcional) pelo NOME digitado: acha no catalogo ou cria. Devolve {erros, ops, id_cultivar, cultivar, id_codigo, codigo}.
function resolverCultivarCodigo(cultivar, codigo, d, ler, agora) {
  const erros = [], ops = [], nome = texto(cultivar), cod = texto(codigo);
  if (!nome) return { erros: ['falta a cultivar (ex.: Soja, Milho)'], ops };
  let idCult, nomeCult, idCod = null, nomeCod = null;
  const achada = ler('cultivares', {}).find((c) => chaveNome(c.cultivar) === chaveNome(nome));
  if (achada) {
    idCult = achada.id_cultivar; nomeCult = achada.cultivar;
    if (achada.situacao !== 'Ativa') erros.push('A cultivar "' + achada.cultivar + '" está inativa: reative em Cadastros > Cultivares e códigos ou escolha outra.');
  } else {
    if (d.id_cultivar !== undefined && d.id_cultivar !== null && !ehIdValido(d.id_cultivar, 'CUL')) erros.push('id_cultivar inválido');
    idCult = d.id_cultivar || novoId('CUL'); nomeCult = nome;
    ops.push({ op: 'inserir', tabela: 'cultivares', valores: { id_cultivar: idCult, cultivar: nome, situacao: 'Ativa', criado_em: agora || null } });
  }
  if (cod) {
    const ach = achada ? ler('codigos', { id_cultivar: idCult }).find((c) => chaveNome(c.codigo) === chaveNome(cod)) : null;
    if (ach) {
      idCod = ach.id_codigo; nomeCod = ach.codigo;
      if (ach.situacao !== 'Ativa') erros.push('O código "' + ach.codigo + '" está inativo: reative em Cadastros > Cultivares e códigos ou escolha outro.');
    } else {
      if (d.id_codigo !== undefined && d.id_codigo !== null && !ehIdValido(d.id_codigo, 'CVR')) erros.push('id_codigo inválido');
      idCod = d.id_codigo || novoId('CVR'); nomeCod = cod;
      ops.push({ op: 'inserir', tabela: 'codigos', valores: { id_codigo: idCod, id_cultivar: idCult, codigo: cod, observacoes: null, situacao: 'Ativa', criado_em: agora || null } });
    }
  }
  return { erros, ops, id_cultivar: idCult, cultivar: nomeCult, id_codigo: idCod, codigo: nomeCod };
}
const ROTULO_SEMENTE = { cultivar: 'Cultivar', codigo: 'Código', lote: 'Lote', germinacao: 'Germinação (%)', vigor: 'Vigor (%)', pms: 'PMS (g)', peneira: 'Peneira' };
const resumoSemente = (p, s) => resumoProduto(p) + ' | semente: cultivar ' + s.cultivar + (s.codigo ? ' / código ' + s.codigo : '') + (s.lote ? ' / lote ' + s.lote : '')
  + ' / germ. ' + (s.germinacao === null || s.germinacao === undefined ? 'vazio' : numBR(s.germinacao)) + ' / vigor ' + (s.vigor === null || s.vigor === undefined ? 'vazio' : numBR(s.vigor))
  + ' / PMS ' + (s.pms === null || s.pms === undefined ? 'vazio' : numBR(s.pms)) + (s.peneira ? ' / peneira ' + s.peneira : '') + ' / tratamento: ' + s.origem_tratamento + ' (' + s.situacao_tratamento + ')';
// Campos da linha de sementes que mudam: {set, ops (catalogo novo), erros}
function mudarSemente(d, s, ler, agora) {
  const set = {}, ops = [], erros = [];
  for (const k of ['lote', 'peneira']) if (tem(d, k)) { const v = texto(d[k]) || null; if (v !== vazioNulo(s[k])) set[k] = v; }
  for (const k of ['germinacao', 'vigor', 'pms']) if (tem(d, k)) { const v = d[k] === undefined ? null : d[k]; if (v !== vazioNulo(s[k])) set[k] = v; }
  if (tem(d, 'cultivar') || tem(d, 'codigo')) {
    const r = resolverCultivarCodigo(tem(d, 'cultivar') ? d.cultivar : s.cultivar, tem(d, 'codigo') ? d.codigo : s.codigo, d, ler, agora);
    erros.push(...r.erros); ops.push(...r.ops);
    if (!r.erros.length) {
      if (r.cultivar !== s.cultivar) set.cultivar = r.cultivar;
      if ((r.codigo || null) !== vazioNulo(s.codigo)) set.codigo = r.codigo || null;
      if ((r.id_codigo || null) !== vazioNulo(s.id_codigo)) set.id_codigo = r.id_codigo || null;
    }
  }
  return { set, ops, erros };
}

Object.assign(COMANDOS, {
  // Fase A3: nova semente (produto Tipo Semente + sementes). dados {nome, unidade_base (massa ou sementes), saldo_inicial?, estoque_minimo?,
  // observacoes?, cultivar (nome; novo vira cultivar), codigo? (nome; novo vira codigo), lote?, germinacao?, vigor?, pms?, peneira?,
  // id_produto? (PRO), id_semente? (SEM), id_cultivar? (CUL), id_codigo? (CVR): a tela manda os IDs dos novos}. Nasce com tratamento Rascunho.
  cadastrar_semente: {
    entidade: 'Semente',
    validar(d, ler) {
      const dp = Object.assign({}, d); delete dp.tipo;
      if (d.tipo !== undefined && d.tipo !== 'Semente') return ['tipo deve ser Semente'];
      const { erros: e, unidade } = conferirCamposProduto(dp, true, ler, null);
      e.push(...conferirCamposSemente(d, true));
      if (unidade) e.push(...erroUnidadeSemente(unidade, ler));
      if (d.id_produto !== undefined && d.id_produto !== null && !ehIdValido(d.id_produto, 'PRO')) e.push('id_produto inválido');
      else if (d.id_produto && ler('produtos', { id_produto: d.id_produto }).length) e.push('Já existe um produto com este ID.');
      if (d.id_semente !== undefined && d.id_semente !== null && !ehIdValido(d.id_semente, 'SEM')) e.push('id_semente inválido');
      else if (d.id_semente && ler('sementes', { id_semente: d.id_semente }).length) e.push('Já existe uma semente com este ID.');
      if (!conferirCamposSemente(d, true).length) e.push(...resolverCultivarCodigo(d.cultivar, d.codigo, d, ler, null).erros);
      return e;
    },
    planejar(d, ler, ctx) {
      const dp = Object.assign({}, d); delete dp.tipo;
      const { unidade } = conferirCamposProduto(dp, true, ler, null);
      const id = d.id_produto || novoId('PRO'), saldo = typeof d.saldo_inicial === 'number' ? d.saldo_inicial : 0;
      const rc = resolverCultivarCodigo(d.cultivar, d.codigo, d, ler, ctx.agora);
      const { itens } = resolverVinculos(['Semente'], RELACOES_PRODUTO.grupos, ler), o = opsVinculos(id, itens, RELACOES_PRODUTO.grupos, ler, ctx.agora);
      const p = { id_produto: id, nome: texto(d.nome), tipo: 'Semente', grupo: textoDosVinculos(['Semente']), principios_ativos: null, unidade_base: unidade, saldo_inicial: saldo,
        estoque_minimo: typeof d.estoque_minimo === 'number' ? d.estoque_minimo : null, situacao: d.situacao || 'Ativo', observacoes: texto(d.observacoes) || null,
        saldo_atual: saldo, criado_em: ctx.agora, atualizado_em: ctx.agora };
      const s = { id_semente: d.id_semente || novoId('SEM'), id_produto: id, id_codigo: rc.id_codigo || null, cultivar: rc.cultivar, codigo: rc.codigo || null, lote: texto(d.lote) || null,
        germinacao: numOk(d.germinacao) ? d.germinacao : null, vigor: numOk(d.vigor) ? d.vigor : null, pms: numOk(d.pms) ? d.pms : null, peneira: texto(d.peneira) || null,
        origem_tratamento: 'Sem tratamento', id_semente_base: null, situacao_tratamento: 'Rascunho', observacoes: null, criado_em: ctx.agora, atualizado_em: ctx.agora };
      const novos = rc.ops.map((x) => (x.tabela === 'cultivares' ? 'cultivar nova "' + x.valores.cultivar + '"' : 'código novo "' + x.valores.codigo + '"'));
      return { operacoes: rc.ops.concat([{ op: 'inserir', tabela: 'produtos', valores: p }], o.cat, o.ins, [{ op: 'inserir', tabela: 'sementes', valores: s }]), idRegistro: id, antes: null,
        depois: resumoSemente(p, s) + (novos.length ? ' | ' + novos.join('; ') : ''), motivo: 'Cadastro de semente' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  },

  // Fase A3: editar/inativar/reativar semente. dados {id_produto, + so os campos que mudam: nome, unidade_base, saldo_inicial, estoque_minimo,
  // situacao, observacoes; cultivar, codigo, lote, germinacao, vigor, pms, peneira; motivo}. Unidade e saldo inicial so sem uso (C9);
  // o proprio cadastro de semente nao conta como uso. O tratamento muda por aceitar_tratamento. Nunca apaga.
  editar_semente: {
    entidade: 'Semente',
    validar(d, ler) {
      if (!texto(d.id_produto)) return ['falta a semente (id_produto)'];
      const a = ler('produtos', { id_produto: d.id_produto })[0];
      if (!a) return ['semente não encontrada: ' + d.id_produto];
      if (a.tipo !== 'Semente') return ['O produto "' + a.nome + '" não é semente: é editado em Cadastros > Produtos.'];
      const s = ler('sementes', { id_produto: a.id_produto })[0];
      if (!s) return ['A semente "' + a.nome + '" não tem o cadastro de semente (cultivar, lote...). Corrija pela importação.'];
      const { erros: e, unidade } = conferirCamposProduto(d, false, ler, a);
      e.push(...conferirCamposSemente(d, false));
      if (tem(d, 'unidade_base') && unidade) e.push(...erroUnidadeSemente(unidade, ler));
      const ms = mudarSemente(d, s, ler, null);
      e.push(...ms.erros);
      if (e.length) return e;
      const mp = mudancasProduto(d, a, unidade, ler);
      if (!mp.length && !Object.keys(ms.set).length) return ['Nada mudou: não há o que gravar.'];
      if (mp.includes('unidade_base') || mp.includes('saldo_inicial')) {
        const usos = usosDoProduto(a, ler).filter((u) => !(u.tabela === 'sementes' && u.cols && u.cols.join() === 'id_produto'));
        const usoSaldo = usos.filter((u) => u.tabela !== 'saldo_inicial');
        if (mp.includes('unidade_base') && usos.length) e.push('A unidade da semente "' + a.nome + '" não pode mudar: ela já tem ' + usos.map((u) => u.texto).join(', ') + '. Para usar outra unidade, inative esta semente e cadastre outra.');
        if (mp.includes('saldo_inicial') && usoSaldo.length) e.push('O saldo inicial da semente "' + a.nome + '" está travado: ela já tem ' + usoSaldo.map((u) => u.texto).join(', ') + '. Corrija o estoque com um lançamento de ajuste.');
        else if (mp.includes('saldo_inicial') && !texto(d.motivo)) e.push('Diga o motivo da correção do saldo inicial (fica na auditoria).');
      }
      return e;
    },
    planejar(d, ler, ctx) {
      const a = ler('produtos', { id_produto: d.id_produto })[0], s = ler('sementes', { id_produto: a.id_produto })[0];
      const { unidade } = conferirCamposProduto(d, false, ler, a);
      const mp = mudancasProduto(d, a, unidade, ler), set = {};
      for (const k of mp.filter((x) => CAMPOS_PRODUTO.includes(x))) set[k] = k === 'unidade_base' ? unidade : typeof d[k] === 'string' ? (texto(d[k]) || null) : d[k];
      if (Object.prototype.hasOwnProperty.call(set, 'saldo_inicial')) {
        const mov = ler('mov_estoque', { id_produto: a.id_produto, situacao: 'Confirmada' }).reduce((x, m) => x + (Number(m.quantidade_assinada) || 0), 0);
        set.saldo_atual = redondo(set.saldo_inicial + mov);
      }
      const ms = mudarSemente(d, s, ler, ctx.agora), ops = ms.ops.slice();
      if (Object.keys(set).length) { set.atualizado_em = ctx.agora; ops.push({ op: 'atualizar', tabela: 'produtos', chave: { id_produto: a.id_produto }, set }); }
      if (Object.keys(ms.set).length) { ms.set.atualizado_em = ctx.agora; ops.push({ op: 'atualizar', tabela: 'sementes', chave: { id_semente: s.id_semente }, set: ms.set }); }
      const acao = set.situacao === 'Inativo' ? 'Inativação' : set.situacao === 'Ativo' ? 'Reativação' : set.saldo_inicial !== undefined ? 'Correção de saldo inicial' : 'Edição';
      return { operacoes: ops, idRegistro: a.id_produto, antes: resumoSemente(a, s), depois: resumoSemente(Object.assign({}, a, set), Object.assign({}, s, ms.set)),
        motivo: acao + ' de semente' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  },

  // Fase A3: aceita o tratamento da semente (AceitarTratamento do VBA). dados {id_produto (semente), tipo: 'Sem tratamento' | 'Industrial' |
  // 'On farm', nome_tratada? (so On farm: nome da semente tratada nova), itens?: [{id_produto (componente), dose, unidade_dose}], id_produto_tratada?, id_semente_tratada?}.
  // Sem tratamento: sem receita. Industrial: receita so informativa. On farm: cria o produto da semente tratada (estoque proprio) com a
  // receita; a semente base fica como esta. Receita de On farm ja usada em tratamento feito nao muda.
  aceitar_tratamento: {
    entidade: 'Semente',
    validar(d, ler) {
      const a = texto(d.id_produto) ? ler('produtos', { id_produto: d.id_produto })[0] : null;
      if (!a || a.tipo !== 'Semente') return ['Escolha uma semente cadastrada em Cadastros > Sementes.'];
      const s = ler('sementes', { id_produto: a.id_produto })[0];
      if (!s) return ['A semente "' + a.nome + '" não tem o cadastro de semente.'];
      const e = [];
      if (!TIPOS_TRATAMENTO.includes(d.tipo)) e.push('Escolha o tipo de tratamento (sem tratamento, industrial ou on farm).');
      if (d.itens !== undefined && !Array.isArray(d.itens)) return e.concat(['a receita (itens) deve ser uma lista']);
      const itens = d.itens || [], medidas = ler('medidas', {}), vistos = new Set();
      itens.forEach((it, i) => {
        const q = 'Receita, linha ' + (i + 1) + ': ';
        const c = it && texto(it.id_produto) ? ler('produtos', { id_produto: it.id_produto })[0] : null;
        if (!c) { e.push(q + 'escolha o produto.'); return; }
        if (vistos.has(c.id_produto)) e.push('Componente repetido na receita: ' + c.nome); vistos.add(c.id_produto);
        if (c.tipo === 'Semente') e.push(q + '"' + c.nome + '" é semente: componente não pode ser semente.');
        e.push(...conferirProdutoParaOperacao(c));
        if (!numOk(it.dose) || !(it.dose > 0)) e.push(q + 'a dose de "' + c.nome + '" precisa ser maior que zero.');
        const m = acharMedida(medidas, texto(it.unidade_dose));
        if (!m) e.push(q + 'unidade de dose "' + texto(it.unidade_dose) + '" não está em Medidas.');
        else if (m.tipo !== 'Dose' || m.por === 'ha') e.push(q + '"' + m.sigla + '" não serve: use uma dose por kg de semente ou por sementes (ex.: mL/100 kg).');
      });
      if (d.tipo === 'Sem tratamento' && itens.length) e.push('Sem tratamento não leva receita.');
      if (d.tipo === 'On farm' && !itens.length) e.push('Tratamento on farm precisa de pelo menos um produto na receita.');
      if (s.origem_tratamento === 'On farm' && d.tipo !== 'On farm') e.push('Esta já é uma semente tratada on farm. Para outro tratamento, escolha a semente base.');
      if (d.tipo === 'On farm' && s.origem_tratamento !== 'On farm') {
        const nome = texto(d.nome_tratada);
        if (!nome) e.push('Diga o nome da semente tratada (ela vira um produto novo, com estoque próprio).');
        else if (nome.length > 120) e.push('nome da semente tratada passa de 120 letras');
        else { const igual = ler('produtos', {}).find((p) => chaveNome(p.nome) === chaveNome(nome)); if (igual) e.push('Já existe um produto chamado "' + igual.nome + '". Use outro nome para a semente tratada.'); }
        if (d.id_produto_tratada !== undefined && d.id_produto_tratada !== null && !ehIdValido(d.id_produto_tratada, 'PRO')) e.push('id_produto_tratada inválido');
      } else if (s.origem_tratamento === 'On farm' && ler('tratamentos', { id_semente_tratada: a.id_produto, situacao: 'Confirmado' }).length) {
        e.push('Esta semente tratada já tem tratamento registrado: a receita não muda. Crie outra a partir da semente base.');
      }
      return e;
    },
    planejar(d, ler, ctx) {
      const a = ler('produtos', { id_produto: d.id_produto })[0], s = ler('sementes', { id_produto: a.id_produto })[0];
      const medidas = ler('medidas', {}), itens = (d.itens || []).map((it, i) => ({ id_componente: it.id_produto, dose: it.dose, unidade_dose: acharMedida(medidas, texto(it.unidade_dose)).sigla, ordem: i + 1 }));
      const ops = [];
      let alvo = a.id_produto, depois;
      if (d.tipo === 'On farm' && s.origem_tratamento !== 'On farm') {
        alvo = d.id_produto_tratada || novoId('PRO');
        const { itens: g } = resolverVinculos(['Semente'], RELACOES_PRODUTO.grupos, ler), o = opsVinculos(alvo, g, RELACOES_PRODUTO.grupos, ler, ctx.agora);
        const p = { id_produto: alvo, nome: texto(d.nome_tratada), tipo: 'Semente', grupo: textoDosVinculos(['Semente']), principios_ativos: null, unidade_base: a.unidade_base, saldo_inicial: 0,
          estoque_minimo: null, situacao: 'Ativo', observacoes: 'Tratada on farm de ' + a.nome, saldo_atual: 0, criado_em: ctx.agora, atualizado_em: ctx.agora };
        const n = { id_semente: d.id_semente_tratada || novoId('SEM'), id_produto: alvo, id_codigo: s.id_codigo, cultivar: s.cultivar, codigo: s.codigo, lote: s.lote, germinacao: s.germinacao, vigor: s.vigor,
          pms: s.pms, peneira: s.peneira, origem_tratamento: 'On farm', id_semente_base: a.id_produto, situacao_tratamento: 'Aceito', observacoes: null, criado_em: ctx.agora, atualizado_em: ctx.agora };
        ops.push({ op: 'inserir', tabela: 'produtos', valores: p }, ...o.cat, ...o.ins, { op: 'inserir', tabela: 'sementes', valores: n });
        depois = 'On farm: nova semente tratada "' + p.nome + '" (de ' + a.nome + ')';
      } else {
        ops.push({ op: 'atualizar', tabela: 'sementes', chave: { id_semente: s.id_semente }, set: { origem_tratamento: d.tipo, situacao_tratamento: 'Aceito', atualizado_em: ctx.agora } });
        depois = d.tipo + ' (aceito) para "' + a.nome + '"';
      }
      for (const x of ler('tratamento_itens', { id_semente: alvo })) ops.push({ op: 'excluir', tabela: 'tratamento_itens', chave: { id_semente: alvo, id_componente: x.id_componente } });
      for (const it of itens) ops.push({ op: 'inserir', tabela: 'tratamento_itens', valores: Object.assign({ id_semente: alvo }, it) });
      return { operacoes: ops, idRegistro: alvo, antes: s.origem_tratamento + ' (' + s.situacao_tratamento + ')', depois: depois + (itens.length ? ' | receita com ' + itens.length + ' produto(s)' : ''),
        motivo: 'Tratamento aceito' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  },

  // Fase A3: catalogo de cultivares (Soja, Milho...). dados {cultivar, id_cultivar? (CUL)}. Nome unico (sem caixa/acento/espaco).
  cadastrar_cultivar: {
    entidade: 'Cultivar',
    validar(d, ler) {
      const e = [], nome = texto(d.cultivar);
      if (typeof d.cultivar !== 'string' || !nome) e.push('falta o nome da cultivar (ex.: Soja, Milho)');
      else if (nome.length > 80) e.push('nome da cultivar passa de 80 letras');
      else { const igual = ler('cultivares', {}).find((c) => chaveNome(c.cultivar) === chaveNome(nome)); if (igual) e.push('Já existe a cultivar "' + igual.cultivar + '"' + (igual.situacao === 'Ativa' ? '' : ' (inativa)') + '.'); }
      if (d.id_cultivar !== undefined && d.id_cultivar !== null && !ehIdValido(d.id_cultivar, 'CUL')) e.push('id_cultivar inválido');
      else if (d.id_cultivar && ler('cultivares', { id_cultivar: d.id_cultivar }).length) e.push('Já existe uma cultivar com este ID.');
      return e;
    },
    planejar(d, ler, ctx) {
      const v = { id_cultivar: d.id_cultivar || novoId('CUL'), cultivar: texto(d.cultivar), situacao: 'Ativa', criado_em: ctx.agora };
      return { operacoes: [{ op: 'inserir', tabela: 'cultivares', valores: v }], idRegistro: v.id_cultivar, antes: null, depois: 'Cultivar ' + v.cultivar + ' / Ativa', motivo: 'Cadastro de cultivar' };
    }
  },
  // dados {id_cultivar, cultivar?, situacao?: 'Ativa'|'Inativa', motivo?}. Semente e parte de safra guardam a copia do nome (D-030): renomear nao muda o que ja foi gravado.
  editar_cultivar: {
    entidade: 'Cultivar',
    validar(d, ler) {
      const a = texto(d.id_cultivar) ? ler('cultivares', { id_cultivar: d.id_cultivar })[0] : null;
      if (!a) return ['cultivar não encontrada'];
      const e = [];
      if (tem(d, 'cultivar')) {
        const nome = texto(d.cultivar);
        if (!nome) e.push('falta o nome da cultivar'); else if (nome.length > 80) e.push('nome da cultivar passa de 80 letras');
        else { const igual = ler('cultivares', {}).find((c) => c.id_cultivar !== a.id_cultivar && chaveNome(c.cultivar) === chaveNome(nome)); if (igual) e.push('Já existe a cultivar "' + igual.cultivar + '". Use um nome diferente.'); }
      }
      if (tem(d, 'situacao') && !['Ativa', 'Inativa'].includes(d.situacao)) e.push('situação deve ser Ativa ou Inativa');
      if (e.length) return e;
      if ((!tem(d, 'cultivar') || texto(d.cultivar) === a.cultivar) && (!tem(d, 'situacao') || d.situacao === a.situacao)) return ['Nada mudou: não há o que gravar.'];
      return e;
    },
    planejar(d, ler) {
      const a = ler('cultivares', { id_cultivar: d.id_cultivar })[0], set = {};
      if (tem(d, 'cultivar') && texto(d.cultivar) !== a.cultivar) set.cultivar = texto(d.cultivar);
      if (tem(d, 'situacao') && d.situacao !== a.situacao) set.situacao = d.situacao;
      const acao = set.situacao === 'Inativa' ? 'Inativação' : set.situacao === 'Ativa' ? 'Reativação' : 'Edição';
      const rot = (x) => x.cultivar + ' / ' + x.situacao;
      return { operacoes: [{ op: 'atualizar', tabela: 'cultivares', chave: { id_cultivar: a.id_cultivar }, set }], idRegistro: a.id_cultivar, antes: rot(a), depois: rot(Object.assign({}, a, set)),
        motivo: acao + ' de cultivar' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  },
  // Codigo de fabricante (ex.: XB970), sempre de uma cultivar. dados {id_cultivar, codigo, observacoes?, id_codigo? (CVR)}. Unico dentro da cultivar.
  cadastrar_codigo: {
    entidade: 'Codigo',
    validar(d, ler) {
      const e = [], c = texto(d.id_cultivar) ? ler('cultivares', { id_cultivar: d.id_cultivar })[0] : null, cod = texto(d.codigo);
      if (!c) e.push('escolha a cultivar do código'); else if (c.situacao !== 'Ativa') e.push('A cultivar "' + c.cultivar + '" está inativa: reative-a antes.');
      if (typeof d.codigo !== 'string' || !cod) e.push('falta o código (ex.: XB970)'); else if (cod.length > 60) e.push('código passa de 60 letras');
      else if (c) { const igual = ler('codigos', { id_cultivar: c.id_cultivar }).find((x) => chaveNome(x.codigo) === chaveNome(cod)); if (igual) e.push('A cultivar "' + c.cultivar + '" já tem o código "' + igual.codigo + '".'); }
      if (d.observacoes !== undefined && d.observacoes !== null && typeof d.observacoes !== 'string') e.push('observações deve ser texto');
      else if (typeof d.observacoes === 'string' && d.observacoes.length > 2000) e.push('observações passa de 2000 letras');
      if (d.id_codigo !== undefined && d.id_codigo !== null && !ehIdValido(d.id_codigo, 'CVR')) e.push('id_codigo inválido');
      else if (d.id_codigo && ler('codigos', { id_codigo: d.id_codigo }).length) e.push('Já existe um código com este ID.');
      return e;
    },
    planejar(d, ler, ctx) {
      const c = ler('cultivares', { id_cultivar: d.id_cultivar })[0];
      const v = { id_codigo: d.id_codigo || novoId('CVR'), id_cultivar: c.id_cultivar, codigo: texto(d.codigo), observacoes: texto(d.observacoes) || null, situacao: 'Ativa', criado_em: ctx.agora };
      return { operacoes: [{ op: 'inserir', tabela: 'codigos', valores: v }], idRegistro: v.id_codigo, antes: null, depois: 'Código ' + v.codigo + ' da cultivar ' + c.cultivar + ' / Ativa', motivo: 'Cadastro de código' };
    }
  },
  // dados {id_codigo, codigo?, observacoes?, situacao?, motivo?}
  editar_codigo: {
    entidade: 'Codigo',
    validar(d, ler) {
      const a = texto(d.id_codigo) ? ler('codigos', { id_codigo: d.id_codigo })[0] : null;
      if (!a) return ['código não encontrado'];
      const e = [];
      if (tem(d, 'codigo')) {
        const cod = texto(d.codigo);
        if (!cod) e.push('falta o código'); else if (cod.length > 60) e.push('código passa de 60 letras');
        else { const igual = ler('codigos', { id_cultivar: a.id_cultivar }).find((x) => x.id_codigo !== a.id_codigo && chaveNome(x.codigo) === chaveNome(cod)); if (igual) e.push('Já existe o código "' + igual.codigo + '" nesta cultivar.'); }
      }
      if (tem(d, 'observacoes') && d.observacoes !== null && typeof d.observacoes !== 'string') e.push('observações deve ser texto');
      else if (typeof d.observacoes === 'string' && d.observacoes.length > 2000) e.push('observações passa de 2000 letras');
      if (tem(d, 'situacao') && !['Ativa', 'Inativa'].includes(d.situacao)) e.push('situação deve ser Ativa ou Inativa');
      if (e.length) return e;
      const set = mudancasCodigo(d, a);
      return Object.keys(set).length ? e : ['Nada mudou: não há o que gravar.'];
    },
    planejar(d, ler) {
      const a = ler('codigos', { id_codigo: d.id_codigo })[0], set = mudancasCodigo(d, a);
      const acao = set.situacao === 'Inativa' ? 'Inativação' : set.situacao === 'Ativa' ? 'Reativação' : 'Edição';
      const rot = (x) => x.codigo + ' / ' + x.situacao + (x.observacoes ? ' / obs.: ' + x.observacoes : '');
      return { operacoes: [{ op: 'atualizar', tabela: 'codigos', chave: { id_codigo: a.id_codigo }, set }], idRegistro: a.id_codigo, antes: rot(a), depois: rot(Object.assign({}, a, set)),
        motivo: acao + ' de código' + (texto(d.motivo) ? ': ' + texto(d.motivo) : '') };
    }
  }
});
function mudancasCodigo(d, a) {
  const set = {};
  if (tem(d, 'codigo') && texto(d.codigo) !== a.codigo) set.codigo = texto(d.codigo);
  if (tem(d, 'observacoes') && (texto(d.observacoes) || null) !== vazioNulo(a.observacoes)) set.observacoes = texto(d.observacoes) || null;
  if (tem(d, 'situacao') && d.situacao !== a.situacao) set.situacao = d.situacao;
  return set;
}

// ---------- Safra em partes (Fase A5; D-021, D-031, D-032, P-37) ----------
// Safra = area + ano-numero (ex.: 2026-1). Ate UMA Aberta por area. Partes: cada uma com cultivar, semente opcional (so produto Tipo
// Semente com tratamento ACEITO), proporcao (%) e hectares; as partes somam 100% e os hectares somam a area (avaliarSafra, conferida
// dentro da transacao). Hectares ou proporcao: um deles basta; com os dois, valem os hectares. So safra Aberta muda; parte usada em
// ficha nao sai (mas pode mudar). Encerrar pede motivo. Area Inativa nao abre safra (conferirAreaParaOperacao).
// entrada [{hectares?, proporcao?}] -> [{hectares, proporcao}] (null se faltar os dois). Se TODAS vierem em % e somarem 100, a ultima
// parte fica com o resto para os hectares fecharem a area exata.
export function calcularPartes(areaHa, entrada) {
  const todasProp = entrada.every((p) => !numOk(p.hectares) && numOk(p.proporcao));
  const somaProp = entrada.reduce((s, p) => s + (numOk(p.proporcao) ? p.proporcao : 0), 0);
  let soma = 0;
  return entrada.map((p, i) => {
    let ha = null, pr = null;
    if (numOk(p.hectares)) { ha = p.hectares; pr = r4(ha / areaHa * 100); }
    else if (numOk(p.proporcao)) { pr = p.proporcao; ha = todasProp && i === entrada.length - 1 && Math.abs(somaProp - 100) <= 0.01 ? r4(areaHa - soma) : r4(areaHa * pr / 100); }
    if (ha !== null) soma += ha;
    return { hectares: ha, proporcao: pr };
  });
}
const textoCultivaresSafra = (partes) => partes.reduce((r, p) => (r.some((x) => chaveNome(x) === chaveNome(p.cultivar)) ? r : r.concat([p.cultivar])), []).join('; ');
// Confere a lista de partes do comando e calcula hectares/proporcao. Devolve {erros, partes: [{id_cultivo, ordem, cultivar, id_codigo, id_produto, proporcao, hectares, dose, unidade_dose, observacoes}]}.
function conferirPartes(lista, area, ler) {
  const erros = [];
  if (!Array.isArray(lista) || !lista.length) return { erros: ['Informe pelo menos uma parte (cultivar e hectares ou %).'], partes: [] };
  if (lista.length > 30) return { erros: ['Partes demais (no máximo 30).'], partes: [] };
  const medidas = ler('medidas', {}), brutas = [];
  lista.forEach((p, i) => {
    const q = 'Parte ' + (i + 1) + ': ';
    if (!p || typeof p !== 'object' || Array.isArray(p)) { erros.push(q + 'formato errado'); brutas.push({}); return; }
    const b = { id_cultivo: texto(p.id_cultivo) || null, cultivar: texto(p.cultivar), id_codigo: null, id_produto: texto(p.id_produto) || null, observacoes: texto(p.observacoes) || null, dose: null, unidade_dose: null };
    if (b.id_cultivo && !ehIdValido(b.id_cultivo, 'SCU')) erros.push(q + 'id_cultivo inválido');
    if (b.id_produto) {
      const prod = ler('produtos', { id_produto: b.id_produto })[0];
      if (!prod) erros.push(q + 'produto não encontrado');
      else if (prod.tipo !== 'Semente') erros.push(q + 'o produto "' + prod.nome + '" não é uma Semente: a parte só aceita produto do tipo Semente.');
      else {
        erros.push(...conferirProdutoParaOperacao(prod).map((m) => q + m));
        const sem = ler('sementes', { id_produto: prod.id_produto })[0];
        if (!sem) erros.push(q + 'a semente "' + prod.nome + '" não tem o cadastro de semente.');
        else if (sem.situacao_tratamento !== 'Aceito') erros.push(q + 'a semente "' + prod.nome + '" está com o tratamento em rascunho: aceite o tratamento (Cadastros > Sementes) antes de usá-la na safra.');
        else if (!b.cultivar) { b.cultivar = sem.cultivar; b.id_codigo = sem.id_codigo || null; }
        else if (chaveNome(b.cultivar) !== chaveNome(sem.cultivar)) erros.push(q + 'a semente "' + prod.nome + '" é da cultivar ' + sem.cultivar + ', não ' + b.cultivar + '.');
        else { b.cultivar = sem.cultivar; b.id_codigo = sem.id_codigo || null; }
      }
    }
    if (!b.cultivar) erros.push(q + 'falta a cultivar (ex.: Soja).'); else if (b.cultivar.length > 80) erros.push(q + 'cultivar passa de 80 letras');
    if (p.hectares !== undefined && p.hectares !== null) { if (numOk(p.hectares) && p.hectares > 0) b.hectares = p.hectares; else erros.push(q + 'hectares deve ser um número maior que zero.'); }
    if (p.proporcao !== undefined && p.proporcao !== null) { if (numOk(p.proporcao) && p.proporcao > 0 && p.proporcao <= 100) b.proporcao = p.proporcao; else erros.push(q + 'a proporção deve ficar entre 0 e 100 (%).'); }
    if (b.hectares === undefined && b.proporcao === undefined) erros.push(q + 'informe os hectares ou a proporção (%).');
    const temDose = p.dose !== undefined && p.dose !== null, temUn = texto(p.unidade_dose) !== '';
    if (temDose !== temUn) erros.push(q + 'dose e unidade da dose andam juntas: preencha as duas ou nenhuma.');
    else if (temDose) {
      const m = acharMedida(medidas, texto(p.unidade_dose));
      if (!numOk(p.dose) || !(p.dose > 0)) erros.push(q + 'a dose deve ser maior que zero.');
      else if (!m) erros.push(q + 'unidade da dose "' + texto(p.unidade_dose) + '" não está em Medidas.');
      else if (m.tipo !== 'Dose' || m.por !== 'ha') erros.push(q + '"' + m.sigla + '" não serve: a dose da parte é por hectare (ex.: kg/ha).');
      else { b.dose = p.dose; b.unidade_dose = m.sigla; }
    }
    if (b.observacoes && b.observacoes.length > 500) erros.push(q + 'observações passa de 500 letras');
    brutas.push(b);
  });
  if (erros.length) return { erros, partes: [] };
  const calc = calcularPartes(area.hectares, brutas);
  const partes = brutas.map((b, i) => ({ id_cultivo: b.id_cultivo, ordem: i + 1, cultivar: b.cultivar, id_codigo: b.id_codigo, id_produto: b.id_produto, proporcao: calc[i].proporcao, hectares: calc[i].hectares,
    dose: b.dose, unidade_dose: b.unidade_dose, observacoes: b.observacoes }));
  return { erros, partes };
}
const resumoPartesSafra = (partes) => partes.map((p) => p.cultivar + ' ' + numBR(p.hectares) + ' ha (' + numBR(p.proporcao) + '%)').join('; ');
const camposParte = (p) => ({ ordem: p.ordem, cultivar: p.cultivar, id_codigo: p.id_codigo, id_produto: p.id_produto, proporcao: p.proporcao, hectares: p.hectares, dose: p.dose, unidade_dose: p.unidade_dose, observacoes: p.observacoes });

Object.assign(COMANDOS, {
  // Fase A5: abre a safra de uma area. dados {id_area, ano, numero, partes: [{cultivar?, id_produto? (semente), hectares?, proporcao?, dose?, unidade_dose?, observacoes?,
  // id_cultivo? (SCU)}], id_safra? (SAF), motivo?}. Recusa: area inativa, outra safra Aberta na area, rotulo repetido, soma fora de 100%/area, semente em rascunho.
  abrir_safra: {
    entidade: 'Safra',
    validar(d, ler) {
      const area = texto(d.id_area) ? ler('areas', { id_area: d.id_area })[0] : null;
      if (!area) return ['área não encontrada'];
      const e = conferirAreaParaOperacao(area);
      if (!Number.isInteger(d.ano) || d.ano < 2000 || d.ano > 2100) e.push('ano deve ser um número inteiro entre 2000 e 2100');
      if (!Number.isInteger(d.numero) || d.numero < 1 || d.numero > 99) e.push('número da safra deve ser um inteiro de 1 a 99');
      if (d.id_safra !== undefined && d.id_safra !== null && !ehIdValido(d.id_safra, 'SAF')) e.push('id_safra inválido');
      else if (d.id_safra && ler('safras', { id_safra: d.id_safra }).length) e.push('Já existe uma safra com este ID.');
      const rotulo = d.ano + '-' + d.numero;
      if (!e.some((m) => /^ano|^número/.test(m))) {
        const da = ler('safras', { id_area: area.id_area });
        const aberta = da.find((s) => s.situacao === 'Aberta'), igual = da.find((s) => s.safra === rotulo);
        if (aberta) e.push('A área "' + area.nome + '" já tem a safra ' + aberta.safra + ' aberta: encerre-a antes de abrir outra.');
        if (igual && igual !== aberta) e.push('A área "' + area.nome + '" já teve a safra ' + rotulo + ' (encerrada). Use outro número.');
      }
      const { erros, partes } = conferirPartes(d.partes, area, ler);
      e.push(...erros);
      if (!erros.length) e.push(...avaliarSafra({ safra: rotulo, areaNome: area.nome, areaHa: area.hectares, partes }));
      return e;
    },
    planejar(d, ler, ctx) {
      const area = ler('areas', { id_area: d.id_area })[0], { partes } = conferirPartes(d.partes, area, ler);
      const id = d.id_safra || novoId('SAF'), rotulo = d.ano + '-' + d.numero;
      const ops = [{ op: 'inserir', tabela: 'safras', valores: { id_safra: id, id_area: area.id_area, ano: d.ano, numero: d.numero, safra: rotulo, cultivar: textoCultivaresSafra(partes), situacao: 'Aberta', criado_em: ctx.agora, atualizado_em: ctx.agora } }];
      for (const p of partes) ops.push({ op: 'inserir', tabela: 'safra_cultivos', valores: Object.assign({ id_cultivo: p.id_cultivo || novoId('SCU'), id_safra: id }, camposParte(p), { criado_em: ctx.agora }) });
      return { operacoes: ops, idRegistro: id, antes: null, depois: 'Safra ' + rotulo + ' / ' + area.nome + ' (' + fmtHa(area.hectares) + ') / Aberta / partes: ' + resumoPartesSafra(partes),
        motivo: 'Abertura de safra' + (texto(d.motivo) ? ': ' + texto(d.motivo) : ''), conferir: ['safra'], safras: [id] };
    }
  },

  // Fase A5: troca a lista de partes de uma safra ABERTA. dados {id_safra, partes: [lista COMPLETA nova; id_cultivo nas que ja existem], motivo?}.
  // Parte que ja esta em ficha nao pode sair (D-032), mas pode mudar.
  editar_safra: {
    entidade: 'Safra',
    validar(d, ler) {
      const sf = texto(d.id_safra) ? ler('safras', { id_safra: d.id_safra })[0] : null;
      if (!sf) return ['safra não encontrada'];
      if (sf.situacao !== 'Aberta') return ['A safra ' + sf.safra + ' está encerrada: só safra aberta pode ser editada.'];
      const area = ler('areas', { id_area: sf.id_area })[0];
      const { erros: e, partes } = conferirPartes(d.partes, area, ler);
      if (e.length) return e;
      const atuais = ler('safra_cultivos', { id_safra: sf.id_safra }), vistos = new Set();
      for (const p of partes) {
        if (p.id_cultivo) {
          if (!atuais.some((x) => x.id_cultivo === p.id_cultivo)) e.push('Parte ' + p.ordem + ': não pertence a esta safra.');
          if (vistos.has(p.id_cultivo)) e.push('Parte ' + p.ordem + ': repetida na lista.'); vistos.add(p.id_cultivo);
        }
      }
      for (const x of atuais.filter((y) => !vistos.has(y.id_cultivo))) {
        const usos = ler('aplicacao_areas', { id_cultivo: x.id_cultivo }).length + ler('historico_aplicacoes', { id_cultivo: x.id_cultivo }).length;
        if (usos) e.push(rotuloParteSafra(x, sf.safra, area.nome) + ' já foi usada em ficha: não pode ser removida (pode mudar).');
      }
      if (e.length) return e;
      e.push(...avaliarSafra({ safra: sf.safra, areaNome: area.nome, areaHa: area.hectares, partes }));
      if (e.length) return e;
      const igual = atuais.length === partes.length && partes.every((p) => { const x = atuais.find((y) => y.id_cultivo === p.id_cultivo); return x && Object.entries(camposParte(p)).every(([k, v]) => (typeof v === 'number' && typeof x[k] === 'number' ? Math.abs(v - x[k]) < 1e-9 : vazioNulo(v) === vazioNulo(x[k]))); });
      return igual ? ['Nada mudou: não há o que gravar.'] : e;
    },
    planejar(d, ler, ctx) {
      const sf = ler('safras', { id_safra: d.id_safra })[0], area = ler('areas', { id_area: sf.id_area })[0], { partes } = conferirPartes(d.partes, area, ler);
      const atuais = ler('safra_cultivos', { id_safra: sf.id_safra }).sort((a, b) => a.ordem - b.ordem), final = new Set(partes.map((p) => p.id_cultivo).filter(Boolean));
      const ops = [];
      for (const x of atuais.filter((y) => !final.has(y.id_cultivo))) ops.push({ op: 'excluir', tabela: 'safra_cultivos', chave: { id_cultivo: x.id_cultivo } });
      atuais.filter((y) => final.has(y.id_cultivo)).forEach((x, i) => ops.push({ op: 'atualizar', tabela: 'safra_cultivos', chave: { id_cultivo: x.id_cultivo }, set: { ordem: -(i + 1) } })); // livra a ordem (indice unico)
      for (const p of partes) {
        if (p.id_cultivo) ops.push({ op: 'atualizar', tabela: 'safra_cultivos', chave: { id_cultivo: p.id_cultivo }, set: camposParte(p) });
        else ops.push({ op: 'inserir', tabela: 'safra_cultivos', valores: Object.assign({ id_cultivo: novoId('SCU'), id_safra: sf.id_safra }, camposParte(p), { criado_em: ctx.agora }) });
      }
      ops.push({ op: 'atualizar', tabela: 'safras', chave: { id_safra: sf.id_safra }, set: { cultivar: textoCultivaresSafra(partes), atualizado_em: ctx.agora } });
      return { operacoes: ops, idRegistro: sf.id_safra, antes: 'Safra ' + sf.safra + ' / partes: ' + resumoPartesSafra(atuais), depois: 'Safra ' + sf.safra + ' / partes: ' + resumoPartesSafra(partes),
        motivo: 'Edição das partes da safra ' + sf.safra + ' (' + area.nome + ')' + (texto(d.motivo) ? ': ' + texto(d.motivo) : ''), conferir: ['safra'], safras: [sf.id_safra] };
    }
  },

  // Fase A5: encerra a safra Aberta (nada se apaga). dados {id_safra, motivo (obrigatorio)}
  encerrar_safra: {
    entidade: 'Safra',
    validar(d, ler) {
      const sf = texto(d.id_safra) ? ler('safras', { id_safra: d.id_safra })[0] : null;
      if (!sf) return ['safra não encontrada'];
      const e = [];
      if (sf.situacao !== 'Aberta') e.push('A safra ' + sf.safra + ' já está encerrada.');
      if (!texto(d.motivo)) e.push('Diga o motivo do encerramento (fica na auditoria).');
      return e;
    },
    planejar(d, ler, ctx) {
      const sf = ler('safras', { id_safra: d.id_safra })[0], area = ler('areas', { id_area: sf.id_area })[0];
      return { operacoes: [{ op: 'atualizar', tabela: 'safras', chave: { id_safra: sf.id_safra }, set: { situacao: 'Encerrada', atualizado_em: ctx.agora } }], idRegistro: sf.id_safra,
        antes: 'Safra ' + sf.safra + ' / ' + (area ? area.nome : '') + ' / Aberta', depois: 'Safra ' + sf.safra + ' / ' + (area ? area.nome : '') + ' / Encerrada', motivo: 'Encerramento de safra: ' + texto(d.motivo) };
    }
  }
});

// Para testes e para fases futuras: registrar um tipo novo sem editar este arquivo
export function registrarComando(tipo, def) { COMANDOS[tipo] = def; }

// ---------- Fase B: emissao de ficha (B) e PDF ----------
// R3: UMA area por ficha. R6: emitir NAO baixa estoque. R7: tudo que a ficha mostra e copiado (snapshot) e nenhum comando o altera depois.
// dados {id_area, id_cultivo? (obrigatorio se a safra tem varias partes), hectares, data_emissao, data_prevista?, alvo?, responsavel_tecnico?, observacoes?,
//        itens:[{id_produto, dose, unidade_dose}]}.  Numero = MAX+1; saidas 0001-S01, 0001-S02... na ordem dos itens (R9, D-075).
// Data AAAA-MM-DD que existe no calendario (revisao 0.0.19 achado 1: 2026-02-31 nao passa; Date.parse rolava para 3 de marco)
export function dataOk(t) {
  const m = typeof t === 'string' ? t.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (!m) return false;
  const a = Number(m[1]), me = Number(m[2]), di = Number(m[3]), d = new Date(Date.UTC(a, me - 1, di));
  return a >= 1900 && a <= 2200 && d.getUTCFullYear() === a && d.getUTCMonth() === me - 1 && d.getUTCDate() === di;
}
const numeroFicha4 = (n) => String(n).padStart(4, '0');
const virg = (n) => String(n).replace('.', ',');
// Confere a ficha e calcula tudo. Devolve {erros, area, safra, parte, cultivar, itens:[{produto, grupo, dose, unidade_dose, quantidade, unidade}]}.
function conferirFicha(d, ler) {
  const erros = [];
  if (Array.isArray(d.id_area)) return { erros: ['Uma ficha vale para uma área só (R3). Emita uma ficha por área.'] };
  const area = texto(d.id_area) ? ler('areas', { id_area: d.id_area })[0] : null;
  if (!area) return { erros: ['área não encontrada'] };
  erros.push(...conferirAreaParaOperacao(area));
  const safra = ler('safras', { id_area: area.id_area }).find((s) => s.situacao === 'Aberta');
  if (!safra) return { erros: erros.concat(['A área "' + area.nome + '" não tem safra aberta: abra a safra antes de emitir a ficha.']) };
  const partes = ler('safra_cultivos', { id_safra: safra.id_safra }).sort((a, b) => a.ordem - b.ordem);
  let parte = null;
  if (texto(d.id_cultivo)) {
    parte = partes.find((p) => p.id_cultivo === d.id_cultivo);
    if (!parte) erros.push('A parte escolhida não é da safra aberta da área "' + area.nome + '".');
  } else if (partes.length === 1) parte = partes[0];
  else erros.push('A área "' + area.nome + '" tem ' + partes.length + ' partes na safra ' + safra.safra + ': escolha a parte da ficha.');
  const limite = parte ? parte.hectares : area.hectares;
  if (!numOk(d.hectares) || !(d.hectares > 0)) erros.push('Informe os hectares a aplicar (maior que zero).');
  else if (d.hectares > limite + 1e-9) erros.push('Hectares a aplicar (' + virg(d.hectares) + ') passam do que a ' + (parte && partes.length > 1 ? 'parte tem' : 'área tem') + ' (' + virg(limite) + ' ha).');
  if (!dataOk(d.data_emissao)) erros.push('Data de emissão inválida (use AAAA-MM-DD).');
  if (d.data_prevista !== undefined && d.data_prevista !== null && d.data_prevista !== '' && !dataOk(d.data_prevista)) erros.push('Data prevista inválida (use AAAA-MM-DD).');
  for (const k of ['alvo', 'responsavel_tecnico', 'observacoes']) if (d[k] !== undefined && d[k] !== null && (typeof d[k] !== 'string' || d[k].length > 500)) erros.push(k.replace(/_/g, ' ') + ': texto de até 500 letras');
  const itens = [];
  if (!Array.isArray(d.itens) || !d.itens.length) erros.push('Escolha pelo menos um produto.');
  else if (d.itens.length > 30) erros.push('Produtos demais na ficha (no máximo 30).');
  else {
    const medidas = ler('medidas', {}), vistos = new Set();
    d.itens.forEach((it, i) => {
      const q = 'Produto ' + (i + 1) + ': ';
      const produto = it && texto(it.id_produto) ? ler('produtos', { id_produto: it.id_produto })[0] : null;
      if (!produto) { erros.push(q + 'produto não encontrado'); return; }
      const nome = produto.nome;
      if (vistos.has(produto.id_produto)) { erros.push('Produto repetido na ficha: "' + nome + '". Junte as doses num produto só.'); return; }
      vistos.add(produto.id_produto);
      const pe = conferirProdutoParaOperacao(produto); if (pe.length) { erros.push(...pe); return; }
      if (!numOk(it.dose) || !(it.dose > 0)) { erros.push('"' + nome + '": informe a dose (maior que zero).'); return; }
      if (!texto(it.unidade_dose)) { erros.push('"' + nome + '": informe a unidade da dose.'); return; }
      if (!numOk(d.hectares) || !(d.hectares > 0)) return;
      const sem = ler('sementes', { id_produto: produto.id_produto })[0];
      const medida = acharMedida(medidas, it.unidade_dose);
      try {
        const quantidade = doseParaBase(it.dose, it.unidade_dose, d.hectares, produto.unidade_base, { medidas, pms: sem ? sem.pms : null });
        if (!(quantidade > 0)) throw new Error('a quantidade deu zero');
        itens.push({ produto, grupo: textosDoProduto(produto.id_produto, ler).grupo || produto.grupo || null, dose: it.dose, unidade_dose: medida ? medida.sigla : it.unidade_dose, quantidade, unidade: produto.unidade_base });
      } catch (x) {
        const m = String(x.message);
        erros.push('"' + nome + '": ' + (/não converte/.test(m) ? 'dose incompatível com o produto (' + m + ')' : m));
      }
    });
  }
  return { erros, area, safra, parte, cultivar: parte ? parte.cultivar : safra.cultivar, itens };
}
// Aviso (nao bloqueia, R6): produtos cuja quantidade passa do saldo atual. Usado na conferencia da tela. itens: [{nome, quantidade, unidade, saldo}]
export function avisoEstoqueFicha(itens) {
  return (itens || []).filter((i) => numOk(i.saldo) && i.quantidade > i.saldo + 1e-9).map((i) => 'Estoque insuficiente de "' + i.nome + '": a ficha pede ' + virg(i.quantidade) + ' ' + i.unidade + ' e há ' + virg(i.saldo) + ' ' + i.unidade + '. A ficha pode ser emitida; o estoque só cai na execução.');
}
// Ficha de plantio: a parte da safra (semente + dose) vira os dados do emitir_ficha. Lanca erro em portugues se faltar semente ou dose.
export function dadosFichaPlantio({ parte, id_area }) {
  if (!parte || !parte.id_produto) throw new Error('A parte "' + ((parte && parte.cultivar) || '?') + '" não tem semente escolhida: edite a safra antes.');
  if (!numOk(parte.dose) || !(parte.dose > 0) || !parte.unidade_dose) throw new Error('A parte "' + parte.cultivar + '" não tem dose de semente: edite a safra antes.');
  return { id_area, id_cultivo: parte.id_cultivo, hectares: parte.hectares, itens: [{ id_produto: parte.id_produto, dose: parte.dose, unidade_dose: parte.unidade_dose }] };
}
// Conferencia para a tela (so leitura): devolve {erros, itens:[{nome, grupo, dose, unidade_dose, quantidade, unidade}]}
export function conferirFichaParaTela(d, ler) {
  const c = conferirFicha(d, ler);
  return { erros: c.erros, safra: c.safra ? c.safra.safra : null, cultivar: c.cultivar || null, itens: c.itens.map((i) => ({ id_produto: i.produto.id_produto, nome: i.produto.nome, grupo: i.grupo, dose: i.dose, unidade_dose: i.unidade_dose, quantidade: i.quantidade, unidade: i.unidade })) };
}

registrarComando('emitir_ficha', {
  entidade: 'Aplicacao',
  validar(d, ler) { return conferirFicha(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirFicha(d, ler);
    const numero = ler('aplicacoes', {}).reduce((m, a) => Math.max(m, a.numero), 0) + 1;
    const id = novoId('APL'), cod = numeroFicha4(numero);
    const ops = [{ op: 'inserir', tabela: 'aplicacoes', valores: {
      id_aplicacao: id, numero, fazenda: c.area.fazenda, produtor: null, safra: c.safra.safra, data_emissao: d.data_emissao.slice(0, 10), data_prevista: texto(d.data_prevista) ? d.data_prevista.slice(0, 10) : null,
      data_efetiva: null, cultivar: c.cultivar, estagio_cultura: null, alvo: texto(d.alvo) || null, responsavel_tecnico: texto(d.responsavel_tecnico) || null, observacoes: texto(d.observacoes) || null,
      situacao: 'Recomendada', area_total_ha: d.hectares, caminho_pdf: null, pdf_em: null, pdf_versao: null, criado_por: ctx.usuario, criado_em: ctx.agora, atualizado_em: ctx.agora, email_envio: null, status_envio: null } },
    { op: 'inserir', tabela: 'aplicacao_areas', valores: { id_aplicacao_area: novoId('APA'), id_aplicacao: id, id_area: c.area.id_area, fazenda: c.area.fazenda, area_nome: c.area.nome, safra: c.safra.safra,
      cultivar: c.cultivar, id_cultivo: c.parte ? c.parte.id_cultivo : null, parte: c.parte ? 'Parte ' + c.parte.ordem : null, hectares: d.hectares, ordem: 1, observacoes: null } }];
    c.itens.forEach((it, i) => {
      const idItem = novoId('ITM');
      ops.push({ op: 'inserir', tabela: 'aplicacao_itens', valores: { id_item: idItem, id_aplicacao: id, id_produto: it.produto.id_produto, produto_nome: it.produto.nome, grupo: it.grupo, dose: it.dose, unidade_dose: it.unidade_dose,
        area_ref_ha: d.hectares, quantidade: it.quantidade, unidade_quantidade: it.unidade, alvo_especifico: null, observacoes: null, conferencia: null, quantidade_efetiva: null, status_item: null, escopo_area: null } });
      ops.push({ op: 'inserir', tabela: 'aplicacao_saidas', valores: { id_saida: novoId('SAI'), id_aplicacao: id, numero, codigo: cod + '-S' + String(i + 1).padStart(2, '0'), id_item: idItem, id_area: c.area.id_area, fazenda: c.area.fazenda,
        area_nome: c.area.nome, id_produto: it.produto.id_produto, produto_nome: it.produto.nome, grupo: it.grupo, dose: it.dose, unidade_dose: it.unidade_dose, hectares: d.hectares, quantidade: it.quantidade,
        unidade_quantidade: it.unidade, ordem: i + 1, observacoes: null, situacao: 'Recomendada', criado_em: ctx.agora } });
    });
    return { operacoes: ops, idRegistro: id, antes: null, depois: 'Ficha ' + cod + ' / ' + c.area.nome + ' / ' + virg(d.hectares) + ' ha / safra ' + c.safra.safra + ' / ' + c.itens.map((i) => i.produto.nome + ' ' + virg(i.dose) + ' ' + i.unidade_dose + ' = ' + virg(i.quantidade) + ' ' + i.unidade).join('; '),
      motivo: 'Emissão de ficha (estoque não muda)' };
  }
});

// Guarda onde o PDF foi salvo. Cada chamada e uma nova versao do PDF (1, 2, ...); o numero e a ficha nao mudam (reimpressao).
registrarComando('registrar_pdf_ficha', {
  entidade: 'Aplicacao',
  validar(d, ler) {
    const e = [];
    if (!texto(d.id_aplicacao) || !ler('aplicacoes', { id_aplicacao: d.id_aplicacao }).length) e.push('ficha não encontrada');
    if (!texto(d.caminho_pdf) || d.caminho_pdf.length > 300) e.push('informe onde o PDF foi salvo (até 300 letras)');
    if (!dataOk(d.pdf_em)) e.push('data do PDF inválida');
    return e;
  },
  planejar(d, ler, ctx) {
    const f = ler('aplicacoes', { id_aplicacao: d.id_aplicacao })[0], v = (f.pdf_versao || 0) + 1;
    return { operacoes: [{ op: 'atualizar', tabela: 'aplicacoes', chave: { id_aplicacao: f.id_aplicacao }, set: { caminho_pdf: texto(d.caminho_pdf), pdf_em: d.pdf_em, pdf_versao: v, atualizado_em: ctx.agora } }],
      idRegistro: f.id_aplicacao, antes: 'PDF versão ' + (f.pdf_versao || 'nenhuma'), depois: 'PDF versão ' + v + ' em ' + texto(d.caminho_pdf), motivo: 'PDF da ficha ' + numeroFicha4(f.numero) };
  }
});

// ---------- Fase C (C1 + C2): execucao da ficha e estoque (D-076) ----------
// Estoque so cai na execucao confirmada (R6): 1 movimento "Saida por aplicacao" Confirmada por linha de execucao (1-1).
// Saldo = saldo_inicial + soma de quantidade_assinada dos movimentos Confirmada (nunca digitado); produtos.saldo_atual acompanha
// na mesma transacao. Saldo negativo so COM MOTIVO (D-055: autoriza_negativo + motivo_autorizacao, vai para a auditoria).
// Estorno = movimento inverso com motivo, 1 por movimento; nada se apaga. Movimento de tratamento so por "Estornar tratamento" (C3).
export const TIPOS_LANCAMENTO = ['Entrada', 'Ajuste positivo', 'Ajuste negativo'];
// Saldo de um produto pela formula da conferencia contra a planilha (so movimentos Confirmada).
export function saldoDoProduto(idProduto, ler) {
  const p = ler('produtos', { id_produto: idProduto })[0];
  if (!p) return null;
  return redondo(Number(p.saldo_inicial) + ler('mov_estoque', { id_produto: idProduto, situacao: 'Confirmada' }).reduce((s, m) => s + (Number(m.quantidade_assinada) || 0), 0));
}
// Para a tela do Galpao: saldo de todos os produtos de uma vez (produtos e movimentos ja lidos). Map id_produto -> saldo.
export function calcularSaldos(produtos, movimentos) {
  const soma = new Map();
  for (const m of movimentos || []) if (m.situacao === 'Confirmada') soma.set(m.id_produto, (soma.get(m.id_produto) || 0) + (Number(m.quantidade_assinada) || 0));
  return new Map((produtos || []).map((p) => [p.id_produto, redondo(Number(p.saldo_inicial) + (soma.get(p.id_produto) || 0))]));
}
// Abaixo do minimo (destaque no Galpao): so quando o produto tem estoque minimo informado.
export const abaixoDoMinimo = (saldo, minimo) => minimo !== null && minimo !== undefined && Number(minimo) > 0 && Number(saldo) < Number(minimo) - 1e-9;
// Codigo da saida digitado do jeito que vier ("1-s1", "0001 S01", "0001-S01") -> "0001-S01"; null se nao der.
export function normalizarCodigoSaida(t) {
  const m = String(t === null || t === undefined ? '' : t).trim().match(/^(\d{1,6})\s*-?\s*[sS]\s*(\d{1,3})$/);
  return m ? numeroFicha4(Number(m[1])) + '-S' + String(Number(m[2])).padStart(2, '0') : null;
}
// D-055: confere o saldo de cada produto depois das mudancas (delta por produto). Devolve {erros, negativos:Set}.
function conferirNegativo(deltas, d, ler, acao) {
  const erros = [], negativos = new Set();
  for (const [id, delta] of deltas) {
    if (!(delta < 0)) continue;
    const saldo = saldoDoProduto(id, ler), depois = redondo(saldo + delta);
    if (depois < -1e-9) {
      negativos.add(id);
      const p = ler('produtos', { id_produto: id })[0];
      if (d.autoriza_negativo !== true) erros.push('Estoque insuficiente de "' + p.nome + '": há ' + virg(saldo) + ' ' + p.unidade_base + ' e ' + acao + ' ' + virg(-delta) + ' ' + p.unidade_base + ' (o saldo ficaria ' + virg(depois) + '). Nada foi gravado. Para gravar mesmo assim, marque "estoque negativo" e escreva o motivo.');
    }
  }
  if (negativos.size && d.autoriza_negativo === true && !texto(d.motivo_autorizacao)) erros.push('Escreva o motivo para deixar o estoque negativo (fica registrado na auditoria).');
  else if (negativos.size && d.autoriza_negativo === true && d.motivo_autorizacao.length > 500) erros.push('Motivo do estoque negativo: até 500 letras.');
  return { erros, negativos };
}
// Operacoes que poem produtos.saldo_atual igual a formula depois das mudancas (mesma transacao).
function opsSaldoAtual(deltas, ler, agora) {
  return [...deltas.keys()].map((id) => ({ op: 'atualizar', tabela: 'produtos', chave: { id_produto: id }, set: { saldo_atual: redondo(saldoDoProduto(id, ler) + deltas.get(id)), atualizado_em: agora } }));
}
const somarDelta = (deltas, id, q) => deltas.set(id, redondo((deltas.get(id) || 0) + q));
const negativoTexto = (d) => (d.autoriza_negativo === true && texto(d.motivo_autorizacao) ? texto(d.motivo_autorizacao) : null);

// Hectares ja tratados de uma saida (execucoes Confirmada da mesma ficha, item e area)
const execucoesDaSaida = (s, ler) => ler('execucao_itens', { id_aplicacao: s.id_aplicacao, id_item: s.id_item, id_area: s.id_area, situacao: 'Confirmada' });
const haTratados = (s, ler) => redondo(execucoesDaSaida(s, ler).reduce((t, e) => t + Number(e.hectares_tratados), 0));

// Confere a execucao e calcula tudo (so leitura). dados {data_efetiva, responsavel, linhas:[{id_saida | codigo, hectares_tratados, quantidade_efetiva, unidade?}],
// autoriza_negativo?, motivo_autorizacao?}. Devolve {erros, linhas:[{saida, ficha, produto, ha, antes, recomendada, efetiva, informado}], deltas, negativos}.
function conferirExecucao(d, ler) {
  const erros = [], linhas = [], deltas = new Map();
  if (!dataOk(d.data_efetiva)) erros.push('Data da aplicação inválida (use AAAA-MM-DD).');
  if (!texto(d.responsavel)) erros.push('Informe o responsável pela aplicação.');
  else if (d.responsavel.length > 200) erros.push('Responsável: até 200 letras.');
  if (!Array.isArray(d.linhas) || !d.linhas.length) return { erros: erros.concat(['Escolha pelo menos uma saída da ficha para executar.']), linhas, deltas, negativos: new Set() };
  if (d.linhas.length > 60) return { erros: erros.concat(['Linhas demais numa execução (no máximo 60).']), linhas, deltas, negativos: new Set() };
  const medidas = ler('medidas', {}), vistas = new Set();
  d.linhas.forEach((l, i) => {
    let s = null;
    if (l && texto(l.id_saida)) s = ler('aplicacao_saidas', { id_saida: l.id_saida })[0];
    else if (l && texto(l.codigo)) { const c = normalizarCodigoSaida(l.codigo); s = c ? ler('aplicacao_saidas', { codigo: c })[0] : null; }
    const q = 'Linha ' + (i + 1) + ': ';
    if (!s) { erros.push(q + 'saída não encontrada' + (l && texto(l.codigo) ? ' (' + l.codigo + ')' : '') + '. Confira o código, ex.: 0001-S01.'); return; }
    const nome = s.codigo + ' (' + s.produto_nome + ')';
    if (vistas.has(s.id_saida)) { erros.push('A saída ' + s.codigo + ' aparece duas vezes: junte numa linha só.'); return; }
    vistas.add(s.id_saida);
    const ficha = ler('aplicacoes', { id_aplicacao: s.id_aplicacao })[0];
    if (!ficha) { erros.push(nome + ': a ficha desta saída não existe.'); return; }
    if (ficha.situacao === 'Cancelada' || s.situacao === 'Cancelada') { erros.push(nome + ': a ficha ' + numeroFicha4(ficha.numero) + ' está cancelada e não pode ser executada (808).'); return; }
    // a saida pertence a ficha, a area e ao produto (810-812)
    const item = ler('aplicacao_itens', { id_item: s.id_item })[0];
    if (!item || item.id_aplicacao !== s.id_aplicacao || item.id_produto !== s.id_produto) { erros.push(nome + ': o produto da saída não confere com a ficha (811).'); return; }
    if (!ler('aplicacao_areas', { id_aplicacao: s.id_aplicacao, id_area: s.id_area }).length) { erros.push(nome + ': a área da saída não confere com a ficha (810).'); return; }
    const produto = ler('produtos', { id_produto: s.id_produto })[0];
    if (!produto) { erros.push(nome + ': produto não encontrado (812).'); return; }
    const antes = haTratados(s, ler), resta = redondo(s.hectares - antes);
    if (resta <= 1e-9) { erros.push(nome + ': já foi executada (' + virg(antes) + ' de ' + virg(s.hectares) + ' ha). Nada baixa de novo (801).'); return; }
    if (!numOk(l.hectares_tratados) || !(l.hectares_tratados > 0)) { erros.push(nome + ': informe os hectares tratados (maior que zero).'); return; }
    if (l.hectares_tratados > resta + 1e-9) { erros.push(nome + ': hectares tratados (' + virg(l.hectares_tratados) + ') passam do que falta (' + virg(resta) + ' de ' + virg(s.hectares) + ' ha).'); return; }
    if (!numOk(l.quantidade_efetiva) || !(l.quantidade_efetiva > 0)) { erros.push(nome + ': informe a quantidade real usada (maior que zero).'); return; }
    const sem = ler('sementes', { id_produto: produto.id_produto })[0];
    const unidade = texto(l.unidade) || s.unidade_quantidade;
    let efetiva;
    try { efetiva = unidade === produto.unidade_base ? l.quantidade_efetiva : quantidadeParaBase(l.quantidade_efetiva, unidade, produto.unidade_base, { medidas, pms: sem ? sem.pms : null }); }
    catch (x) { erros.push(nome + ': ' + x.message); return; }
    if (!(efetiva > 0)) { erros.push(nome + ': a quantidade real deu zero na unidade do produto.'); return; }
    // achado 5 (0.0.19): a recomendada vai para o banco na unidade base do produto (a saida pode ter vindo em outra unidade)
    let qtdSaida = Number(s.quantidade);
    if (s.unidade_quantidade && s.unidade_quantidade !== produto.unidade_base) {
      try { qtdSaida = quantidadeParaBase(qtdSaida, s.unidade_quantidade, produto.unidade_base, { medidas, pms: sem ? sem.pms : null }); }
      catch (x) { erros.push(nome + ': quantidade recomendada da ficha em "' + s.unidade_quantidade + '" não converte para "' + produto.unidade_base + '" (' + x.message + ')'); return; }
    }
    const recomendada = redondo(qtdSaida * l.hectares_tratados / s.hectares);
    const m = acharMedida(medidas, unidade);
    linhas.push({ saida: s, ficha, produto, ha: l.hectares_tratados, antes, recomendada, efetiva, informado: unidade === produto.unidade_base ? null : virg(l.quantidade_efetiva) + ' ' + (m ? m.sigla : unidade) });
    somarDelta(deltas, produto.id_produto, -efetiva);
  });
  if (erros.length) return { erros, linhas, deltas, negativos: new Set() };
  const n = conferirNegativo(deltas, d, ler, 'a execução baixa');
  return { erros: n.erros, linhas, deltas, negativos: n.negativos };
}
// Para a tela (so leitura): erros, se falta saldo (precisa de motivo) e o que vai baixar.
export function conferirExecucaoParaTela(d, ler) {
  const c = conferirExecucao(Object.assign({}, d, { autoriza_negativo: d.autoriza_negativo === true }), ler);
  const faltaSaldo = [...c.negativos].map((id) => { const p = ler('produtos', { id_produto: id })[0]; return { nome: p.nome, unidade: p.unidade_base, saldo: saldoDoProduto(id, ler), baixa: -c.deltas.get(id) }; });
  return { erros: c.erros, faltaSaldo, linhas: c.linhas.map((l) => ({ codigo: l.saida.codigo, produto: l.produto.nome, unidade: l.produto.unidade_base, ha: l.ha, haAntes: l.antes, haPrevistos: l.saida.hectares,
    recomendada: l.recomendada, efetiva: l.efetiva, informado: l.informado, situacao: l.antes + l.ha >= l.saida.hectares - 1e-9 ? 'Executada' : 'Parcialmente executada' })) };
}

registrarComando('confirmar_execucao', {
  entidade: 'Execucao',
  validar(d, ler) { return conferirExecucao(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirExecucao(d, ler), ops = [], idEtapa = novoId('ETA'), data = d.data_efetiva.slice(0, 10), resp = texto(d.responsavel), autor = negativoTexto(d);
    const tratadosNovos = new Map(); // id_saida -> hectares desta execucao
    const hist = []; // resumo para a auditoria
    const grupos = new Map(); // ficha|area|produto -> {l, idExe, novas}
    for (const l of c.linhas) {
      const s = l.saida, idExe = novoId('EXE'), idMov = novoId('MOV'), num = numeroFicha4(s.numero);
      const neg = c.negativos.has(l.produto.id_produto) && autor;
      ops.push({ op: 'inserir', tabela: 'mov_estoque', valores: { id_movimentacao: idMov, data, id_produto: l.produto.id_produto, produto_nome: l.produto.nome, quantidade: l.efetiva, unidade_base: l.produto.unidade_base,
        tipo: 'Saida por aplicacao', documento: 'Aplicacao ' + num + ' ' + s.codigo, id_aplicacao: s.id_aplicacao, id_area: s.id_area, id_execucao: idExe, id_movimentacao_revertida: null, id_tratamento: null,
        responsavel: resp, observacoes: l.informado ? 'Informado: ' + l.informado : null, quantidade_assinada: -l.efetiva, situacao: 'Confirmada', autoriza_negativo: neg ? 'Sim' : null, motivo_autorizacao: neg ? autor : null, criado_em: ctx.agora } });
      ops.push({ op: 'inserir', tabela: 'execucao_itens', valores: { id_execucao: idExe, id_etapa: idEtapa, id_aplicacao: s.id_aplicacao, numero: s.numero, id_area: s.id_area, area_nome: s.area_nome, id_item: s.id_item,
        id_produto: s.id_produto, produto_nome: s.produto_nome, dose: s.dose, unidade_dose: s.unidade_dose, hectares_previstos: s.hectares, hectares_tratados: l.ha, quantidade_recomendada: l.recomendada,
        quantidade_efetiva: l.efetiva, unidade_quantidade: l.produto.unidade_base, data_efetiva: data, responsavel: resp, conferencia: null, observacoes: l.informado ? 'Informado: ' + l.informado : null,
        situacao: 'Confirmada', id_movimentacao: idMov, confirmado_em: ctx.agora } });
      tratadosNovos.set(s.id_saida, l.ha);
      const total = redondo(l.antes + l.ha), sit = total >= s.hectares - 1e-9 ? 'Executada' : 'Parcialmente executada';
      // historico: junta por ficha x area x produto (achado 4 da 0.0.19: 2 saidas do mesmo produto na mesma execucao = 1 linha)
      const k = s.id_aplicacao + '|' + s.id_area + '|' + s.id_produto;
      if (!grupos.has(k)) grupos.set(k, { l, idExe, novas: [] });
      grupos.get(k).novas.push(l);
      if (s.situacao !== sit) ops.push({ op: 'atualizar', tabela: 'aplicacao_saidas', chave: { id_saida: s.id_saida }, set: { situacao: sit } });
      hist.push(s.codigo + ' ' + s.produto_nome + ': ' + virg(l.ha) + ' ha, recomendado ' + virg(l.recomendada) + ', real ' + virg(l.efetiva) + ' ' + l.produto.unidade_base + ' (' + sit + ')');
    }
    // historico consolidado (1 linha por ficha x area x produto): soma das etapas de todas as saidas do grupo, recriavel da execucao
    for (const g of grupos.values()) {
      const s = g.l.saida, l = g.l;
      const ex = ler('execucao_itens', { id_aplicacao: s.id_aplicacao, id_area: s.id_area, id_produto: s.id_produto, situacao: 'Confirmada' });
      const recTot = redondo(ex.reduce((t, e) => t + Number(e.quantidade_recomendada), 0) + g.novas.reduce((t, x) => t + x.recomendada, 0));
      const efTot = redondo(ex.reduce((t, e) => t + Number(e.quantidade_efetiva), 0) + g.novas.reduce((t, x) => t + x.efetiva, 0));
      const sds = ler('aplicacao_saidas', { id_aplicacao: s.id_aplicacao, id_area: s.id_area, id_produto: s.id_produto }).filter((x) => x.situacao !== 'Cancelada');
      const feitos = sds.map((x) => redondo(haTratados(x, ler) + (tratadosNovos.get(x.id_saida) || 0)));
      const total = Math.max(...feitos), previstos = Math.max(...sds.map((x) => Number(x.hectares)));
      const sit = sds.every((x, i) => feitos[i] >= x.hectares - 1e-9) ? 'Executada' : 'Parcialmente executada';
      const h = ler('historico_aplicacoes', { id_aplicacao: s.id_aplicacao, id_area: s.id_area, id_produto: s.id_produto })[0];
      if (h) ops.push({ op: 'atualizar', tabela: 'historico_aplicacoes', chave: { id_historico: h.id_historico }, set: { hectares_tratados: total, quantidade_recomendada: recTot, quantidade_efetiva: efTot, data_efetiva: data, mes: data.slice(0, 7), responsavel: resp, situacao: sit } });
      else {
        const ap = ler('aplicacao_areas', { id_aplicacao: s.id_aplicacao, id_area: s.id_area })[0];
        ops.push({ op: 'inserir', tabela: 'historico_aplicacoes', valores: { id_historico: novoId('HIS'), id_aplicacao: s.id_aplicacao, numero: s.numero, fazenda: l.ficha.fazenda, safra: l.ficha.safra, cultivar: ap.cultivar || l.ficha.cultivar,
          id_area: s.id_area, area_nome: s.area_nome, id_cultivo: ap.id_cultivo || null, parte: ap.parte || null, hectares_previstos: previstos, hectares_tratados: total, id_produto: s.id_produto, produto_nome: s.produto_nome,
          tipo_produto: l.produto.tipo, grupo: s.grupo || null, dose: s.dose, unidade_dose: s.unidade_dose, quantidade_recomendada: recTot, quantidade_efetiva: efTot, unidade_quantidade: l.produto.unidade_base,
          data_recomendacao: l.ficha.data_emissao, data_efetiva: data, mes: data.slice(0, 7), alvo: l.ficha.alvo || null, observacoes: null, conferencia: null, responsavel: resp, situacao: sit, id_execucao_origem: g.idExe } });
      }
    }
    // situacao da ficha pela soma de hectares de todas as saidas
    for (const idAp of new Set(c.linhas.map((l) => l.saida.id_aplicacao))) {
      const f = ler('aplicacoes', { id_aplicacao: idAp })[0];
      const sds = ler('aplicacao_saidas', { id_aplicacao: idAp }).filter((s) => s.situacao !== 'Cancelada');
      const feito = sds.map((s) => redondo(haTratados(s, ler) + (tratadosNovos.get(s.id_saida) || 0)));
      const sit = sds.every((s, i) => feito[i] >= s.hectares - 1e-9) ? 'Executada' : 'Parcialmente executada';
      ops.push({ op: 'atualizar', tabela: 'aplicacoes', chave: { id_aplicacao: idAp }, set: { situacao: sit, data_efetiva: data, atualizado_em: ctx.agora } });
    }
    ops.push(...opsSaldoAtual(c.deltas, ler, ctx.agora));
    return { operacoes: ops, idRegistro: idEtapa, antes: null, depois: 'Execução em ' + data + ' por ' + resp + ': ' + hist.join('; '),
      motivo: 'Execução de ficha (baixa de estoque)' + (c.negativos.size && autor ? '; estoque negativo autorizado: ' + autor : '') };
  }
});

// Entrada ou ajuste de estoque. dados {id_produto, quantidade, unidade, tipo ('Entrada'|'Ajuste positivo'|'Ajuste negativo'), data, responsavel,
// documento?, motivo? (obrigatorio no ajuste), autoriza_negativo?, motivo_autorizacao?}. A quantidade vira a unidade base do produto (2 gl 20 L = 40 L).
function conferirLancamento(d, ler) {
  const erros = [];
  const tipo = texto(d.tipo) || 'Entrada';
  if (!TIPOS_LANCAMENTO.includes(tipo)) erros.push('Tipo de lançamento inválido: use Entrada, Ajuste positivo ou Ajuste negativo.');
  const produto = texto(d.id_produto) ? ler('produtos', { id_produto: d.id_produto })[0] : null;
  if (!produto) return { erros: erros.concat(['Escolha o produto.']) };
  erros.push(...conferirProdutoParaOperacao(produto));
  if (!dataOk(d.data)) erros.push('Data inválida (use AAAA-MM-DD).');
  if (!texto(d.responsavel)) erros.push('Informe o responsável.');
  if (d.documento !== undefined && d.documento !== null && (typeof d.documento !== 'string' || d.documento.length > 200)) erros.push('Documento: texto de até 200 letras.');
  if (tipo !== 'Entrada' && !texto(d.motivo)) erros.push('Ajuste precisa de motivo (ex.: contagem do galpão).');
  if (typeof d.motivo === 'string' && d.motivo.length > 500) erros.push('Motivo: até 500 letras.');
  if (!numOk(d.quantidade) || !(d.quantidade > 0)) return { erros: erros.concat(['Informe a quantidade (maior que zero).']), produto };
  const medidas = ler('medidas', {}), sem = ler('sementes', { id_produto: produto.id_produto })[0];
  const unidade = texto(d.unidade) || produto.unidade_base;
  let base;
  try { base = unidade === produto.unidade_base ? d.quantidade : quantidadeParaBase(d.quantidade, unidade, produto.unidade_base, { medidas, pms: sem ? sem.pms : null }); }
  catch (x) { return { erros: erros.concat([x.message]), produto }; }
  if (!(base > 0)) erros.push('A quantidade deu zero na unidade do produto.');
  if (erros.length) return { erros, produto };
  const m = acharMedida(medidas, unidade), sinal = tipo === 'Ajuste negativo' ? -1 : 1;
  const deltas = new Map([[produto.id_produto, sinal * base]]);
  const n = conferirNegativo(deltas, d, ler, 'o ajuste tira');
  return { erros: n.erros, produto, tipo, base, sinal, deltas, negativos: n.negativos, informado: unidade === produto.unidade_base ? null : virg(d.quantidade) + ' ' + (m ? m.sigla : unidade) };
}
export function conferirLancamentoParaTela(d, ler) {
  const c = conferirLancamento(Object.assign({}, d, { autoriza_negativo: d.autoriza_negativo === true }), ler);
  if (!c.produto || !c.deltas) return { erros: c.erros, faltaSaldo: [] };
  const saldo = saldoDoProduto(c.produto.id_produto, ler);
  return { erros: c.erros, faltaSaldo: c.negativos.size ? [{ nome: c.produto.nome, unidade: c.produto.unidade_base, saldo, baixa: c.base }] : [], base: c.base, unidade: c.produto.unidade_base, informado: c.informado, saldoAntes: saldo, saldoDepois: redondo(saldo + c.sinal * c.base) };
}
registrarComando('registrar_entrada_estoque', {
  entidade: 'Movimentacao',
  validar(d, ler) { return conferirLancamento(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirLancamento(d, ler), p = c.produto, id = novoId('MOV'), autor = negativoTexto(d), neg = c.negativos.size && autor;
    const obs = [c.informado ? 'Informado: ' + c.informado : null, texto(d.motivo) || null].filter(Boolean).join(' | ') || null;
    const ops = [{ op: 'inserir', tabela: 'mov_estoque', valores: { id_movimentacao: id, data: d.data.slice(0, 10), id_produto: p.id_produto, produto_nome: p.nome, quantidade: c.base, unidade_base: p.unidade_base, tipo: c.tipo,
      documento: texto(d.documento) || null, id_aplicacao: null, id_area: null, id_execucao: null, id_movimentacao_revertida: null, id_tratamento: null, responsavel: texto(d.responsavel), observacoes: obs,
      quantidade_assinada: c.sinal * c.base, situacao: 'Confirmada', autoriza_negativo: neg ? 'Sim' : null, motivo_autorizacao: neg ? autor : null, criado_em: ctx.agora } }].concat(opsSaldoAtual(c.deltas, ler, ctx.agora));
    return { operacoes: ops, idRegistro: id, antes: 'saldo ' + virg(saldoDoProduto(p.id_produto, ler)) + ' ' + p.unidade_base,
      depois: c.tipo + ' de ' + virg(c.base) + ' ' + p.unidade_base + ' em "' + p.nome + '"' + (c.informado ? ' (informado ' + c.informado + ')' : '') + (texto(d.documento) ? ', doc. ' + texto(d.documento) : '') + '; saldo ' + virg(redondo(saldoDoProduto(p.id_produto, ler) + c.sinal * c.base)) + ' ' + p.unidade_base,
      motivo: (texto(d.motivo) || c.tipo + ' de estoque') + (neg ? '; estoque negativo autorizado: ' + autor : '') };
  }
});

// Estorno de movimento: cria o movimento inverso (Confirmada) com motivo; o original nao muda. 1 estorno por movimento.
// dados {id_movimentacao, motivo, data?, responsavel?, autoriza_negativo?, motivo_autorizacao?}
const TIPOS_TRATAMENTO_MOV = ['Saida por tratamento', 'Entrada por tratamento'];
function conferirEstorno(d, ler) {
  const erros = [];
  const m = texto(d.id_movimentacao) ? ler('mov_estoque', { id_movimentacao: d.id_movimentacao })[0] : null;
  if (!m) return { erros: ['Movimento não encontrado.'] };
  if (m.situacao !== 'Confirmada') erros.push('Só movimento confirmado pode ser estornado (831).');
  if (m.id_tratamento || TIPOS_TRATAMENTO_MOV.includes(m.tipo)) erros.push('Este movimento é de um tratamento de semente: use "Estornar tratamento" (estorna o tratamento inteiro).');
  if (m.tipo === 'Estorno ou reversao') erros.push('Este movimento já é um estorno: não se estorna um estorno. Se precisar, lance de novo.');
  if (m.id_nota) erros.push('Este movimento é de uma nota fiscal (' + (m.documento || 'NF') + '): estorne a nota inteira em Galpão > Notas lançadas.');
  if (ler('mov_estoque', { id_movimentacao_revertida: m.id_movimentacao }).length) erros.push('Este movimento já foi estornado (832). Cada movimento só tem um estorno.');
  if (!texto(d.motivo)) erros.push('Escreva o motivo do estorno.');
  else if (d.motivo.length > 500) erros.push('Motivo: até 500 letras.');
  if (d.data !== undefined && d.data !== null && d.data !== '' && !dataOk(d.data)) erros.push('Data inválida (use AAAA-MM-DD).');
  if (erros.length) return { erros, mov: m };
  const deltas = new Map([[m.id_produto, -Number(m.quantidade_assinada)]]);
  const n = conferirNegativo(deltas, d, ler, 'o estorno tira');
  return { erros: n.erros, mov: m, deltas, negativos: n.negativos };
}
export function conferirEstornoParaTela(d, ler) {
  const c = conferirEstorno(Object.assign({}, d, { autoriza_negativo: d.autoriza_negativo === true }), ler);
  if (!c.deltas) return { erros: c.erros, faltaSaldo: [] };
  const p = ler('produtos', { id_produto: c.mov.id_produto })[0], saldo = saldoDoProduto(p.id_produto, ler), dl = c.deltas.get(p.id_produto);
  return { erros: c.erros, faltaSaldo: c.negativos.size ? [{ nome: p.nome, unidade: p.unidade_base, saldo, baixa: -dl }] : [], saldoAntes: saldo, saldoDepois: redondo(saldo + dl), unidade: p.unidade_base };
}
registrarComando('estornar_movimento', {
  entidade: 'Movimentacao',
  validar(d, ler) { return conferirEstorno(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirEstorno(d, ler), m = c.mov, id = novoId('MOV'), autor = negativoTexto(d), neg = c.negativos.size && autor, inv = -Number(m.quantidade_assinada);
    const ops = [{ op: 'inserir', tabela: 'mov_estoque', valores: { id_movimentacao: id, data: texto(d.data) ? d.data.slice(0, 10) : ctx.agora.slice(0, 10), id_produto: m.id_produto, produto_nome: m.produto_nome,
      quantidade: Math.abs(inv), unidade_base: m.unidade_base, tipo: 'Estorno ou reversao', documento: 'Estorno de ' + (m.documento || m.tipo), id_aplicacao: m.id_aplicacao, id_area: m.id_area, id_execucao: m.id_execucao,
      id_movimentacao_revertida: m.id_movimentacao, id_tratamento: null, responsavel: texto(d.responsavel) || ctx.usuario, observacoes: texto(d.motivo), quantidade_assinada: inv, situacao: 'Confirmada',
      autoriza_negativo: neg ? 'Sim' : null, motivo_autorizacao: neg ? autor : null, criado_em: ctx.agora } }].concat(opsSaldoAtual(c.deltas, ler, ctx.agora));
    return { operacoes: ops, idRegistro: id, antes: m.tipo + ' ' + virg(m.quantidade_assinada) + ' ' + m.unidade_base + ' de "' + m.produto_nome + '" em ' + m.data + ' (' + m.id_movimentacao + ')',
      depois: 'Estorno ' + (inv > 0 ? '+' : '') + virg(inv) + ' ' + m.unidade_base + '; saldo ' + virg(redondo(saldoDoProduto(m.id_produto, ler) + inv)) + ' ' + m.unidade_base,
      motivo: texto(d.motivo) + (neg ? '; estoque negativo autorizado: ' + autor : '') };
  }
});
// Nome do tipo de movimento para a tela (o banco guarda sem acento, como a planilha)
const ROTULO_TIPO_MOV = { 'Saida por aplicacao': 'Saída por aplicação', 'Estorno ou reversao': 'Estorno ou reversão', 'Saida por tratamento': 'Saída por tratamento', 'Entrada por tratamento': 'Entrada por tratamento' };
export const rotuloTipoMov = (t) => ROTULO_TIPO_MOV[t] || t;

// ---------- Fase C3: tratamento de semente on farm (L3b, 0.0.20, D-077) ----------
// Receita = tratamento_itens da semente TRATADA (aceitar_tratamento On farm). Registrar = semente base -, cada componente -,
// semente tratada + (3+ movimentos Confirmada com o mesmo id_tratamento), tudo ou nada. Saldo insuficiente bloqueia, salvo motivo (D-055).
// Estorno so pelo tratamento inteiro (estornar_tratamento), com motivo, 1 vez: inverte todos os movimentos (RegistrarTratamento/EstornarTratamento v0.9).
// Quantidade de um componente: dose (ex.: 200 mL/100 kg ou 100 mL/60 mil sem) x semente tratada -> unidade base do componente
// (QuantidadeComponente modSementes L153). Semente em kg com dose por sementes (ou o contrario) precisa do PMS.
export function quantidadeComponente({ quantidade, unidadeSemente, pms, dose, unidadeDose, unidadeComponente, medidas }) {
  const ms = medidas || [];
  const dm = acharMedida(ms, unidadeDose), sm = acharMedida(ms, unidadeSemente), cm = acharMedida(ms, unidadeComponente);
  if (!dm) throw new Error('Medida de dose "' + unidadeDose + '" não cadastrada.');
  if (dm.tipo !== 'Dose' || dm.por === 'ha') throw new Error('"' + dm.sigla + '" não é dose de tratamento (use por kg de semente ou por sementes).');
  if (!sm) throw new Error('Unidade da semente "' + unidadeSemente + '" não cadastrada.');
  if (!cm) throw new Error('Unidade do componente "' + unidadeComponente + '" não cadastrada.');
  // semente em kg (por kg de semente) ou em sementes (por sementes)
  const grandezaBase = dm.por === 'kg de semente' ? 'Massa' : 'Sementes';
  let ref = quantidade * sm.fator;
  if (sm.grandeza !== grandezaBase) {
    if ([sm.grandeza, grandezaBase].sort().join('-') !== 'Massa-Sementes') throw new Error('A semente em "' + sm.sigla + '" não combina com a dose "' + dm.sigla + '".');
    if (typeof pms !== 'number' || !(pms > 0)) throw new Error('Para usar a dose "' + dm.sigla + '" com semente em "' + sm.sigla + '" precisa do PMS da semente.');
    ref = sm.grandeza === 'Sementes' ? ref * pms / 1e6 : ref * 1e6 / pms;
  }
  return paraBaseDeRef(dose * dm.fator / dm.quantidade_por * ref, dm, cm, pms);
}

// Confere o tratamento e calcula tudo (so leitura). dados {id_semente_tratada, quantidade, unidade?, data, responsavel, observacoes?,
// autoriza_negativo?, motivo_autorizacao?}. Devolve {erros, tratada, base, qt, qb, componentes:[{produto, dose, unidade_dose, q}], deltas, negativos}.
function conferirTratamento(d, ler) {
  const erros = [], deltas = new Map(), vazio = { erros, deltas, negativos: new Set(), componentes: [] };
  const tratada = texto(d.id_semente_tratada) ? ler('produtos', { id_produto: d.id_semente_tratada })[0] : null;
  const st = tratada ? ler('sementes', { id_produto: tratada.id_produto })[0] : null;
  if (!tratada || tratada.tipo !== 'Semente' || !st || st.origem_tratamento !== 'On farm' || !st.id_semente_base) return Object.assign(vazio, { erros: ['Escolha uma semente tratada on farm (Cadastros > Sementes > aceitar tratamento On farm).'] });
  const base = ler('produtos', { id_produto: st.id_semente_base })[0];
  if (!base) return Object.assign(vazio, { erros: ['A semente base da "' + tratada.nome + '" não existe mais.'] });
  const sb = ler('sementes', { id_produto: base.id_produto })[0];
  erros.push(...conferirProdutoParaOperacao(tratada), ...conferirProdutoParaOperacao(base));
  if (!dataOk(d.data)) erros.push('Data do tratamento inválida (use AAAA-MM-DD).');
  if (!texto(d.responsavel)) erros.push('Informe o responsável pelo tratamento.');
  else if (d.responsavel.length > 200) erros.push('Responsável: até 200 letras.');
  if (d.observacoes !== undefined && d.observacoes !== null && (typeof d.observacoes !== 'string' || d.observacoes.length > 500)) erros.push('Observações: texto de até 500 letras.');
  const receita = ler('tratamento_itens', { id_semente: tratada.id_produto }).sort((a, b) => a.ordem - b.ordem);
  if (!receita.length) erros.push('A semente "' + tratada.nome + '" não tem receita: cadastre os produtos do tratamento antes.');
  if (!numOk(d.quantidade) || !(d.quantidade > 0)) return Object.assign(vazio, { erros: erros.concat(['Informe a quantidade de semente a tratar (maior que zero).']), tratada, base });
  const medidas = ler('medidas', {}), unidade = texto(d.unidade) || tratada.unidade_base, pms = st.pms || (sb && sb.pms) || null;
  let qt, qb;
  try {
    qt = unidade === tratada.unidade_base ? d.quantidade : quantidadeParaBase(d.quantidade, unidade, tratada.unidade_base, { medidas, pms });
    qb = tratada.unidade_base === base.unidade_base ? qt : quantidadeParaBase(qt, tratada.unidade_base, base.unidade_base, { medidas, pms: (sb && sb.pms) || pms });
  } catch (x) { return Object.assign(vazio, { erros: erros.concat([x.message]), tratada, base }); }
  if (!(qt > 0) || !(qb > 0)) erros.push('A quantidade deu zero na unidade da semente.');
  const componentes = [];
  for (const it of receita) {
    const c = ler('produtos', { id_produto: it.id_componente })[0];
    if (!c) { erros.push('Produto da receita não encontrado.'); continue; }
    erros.push(...conferirProdutoParaOperacao(c));
    try {
      const q = quantidadeComponente({ quantidade: qt, unidadeSemente: tratada.unidade_base, pms, dose: Number(it.dose), unidadeDose: it.unidade_dose, unidadeComponente: c.unidade_base, medidas });
      if (!(q > 0)) erros.push('"' + c.nome + '": a quantidade deu zero.');
      componentes.push({ produto: c, dose: it.dose, unidade_dose: it.unidade_dose, q });
    } catch (x) { erros.push('"' + c.nome + '": ' + x.message); }
  }
  if (erros.length) return Object.assign(vazio, { erros, tratada, base, componentes });
  somarDelta(deltas, base.id_produto, -qb);
  for (const c of componentes) somarDelta(deltas, c.produto.id_produto, -c.q);
  somarDelta(deltas, tratada.id_produto, qt);
  const n = conferirNegativo(deltas, d, ler, 'o tratamento tira');
  return { erros: n.erros, tratada, base, qt, qb, componentes, deltas, negativos: n.negativos, informado: unidade === tratada.unidade_base ? null : virg(d.quantidade) + ' ' + unidade };
}
// Para a tela (so leitura): o que vai sair e entrar e se falta saldo
export function conferirTratamentoParaTela(d, ler) {
  const c = conferirTratamento(Object.assign({}, d, { autoriza_negativo: d.autoriza_negativo === true }), ler);
  const faltaSaldo = [...c.negativos].map((id) => { const p = ler('produtos', { id_produto: id })[0]; return { nome: p.nome, unidade: p.unidade_base, saldo: saldoDoProduto(id, ler), baixa: -c.deltas.get(id) }; });
  if (!c.tratada || c.qt === undefined) return { erros: c.erros, faltaSaldo, linhas: [] };
  const linhas = [{ nome: c.base.nome, sinal: -1, q: c.qb, unidade: c.base.unidade_base, papel: 'semente base' }]
    .concat(c.componentes.map((x) => ({ nome: x.produto.nome, sinal: -1, q: x.q, unidade: x.produto.unidade_base, papel: 'componente (' + virg(x.dose) + ' ' + x.unidade_dose + ')' })))
    .concat([{ nome: c.tratada.nome, sinal: 1, q: c.qt, unidade: c.tratada.unidade_base, papel: 'semente tratada' }]);
  return { erros: c.erros, faltaSaldo, linhas, informado: c.informado };
}
registrarComando('registrar_tratamento', {
  entidade: 'Tratamento',
  validar(d, ler) { return conferirTratamento(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirTratamento(d, ler), idT = novoId('TRT'), data = d.data.slice(0, 10), resp = texto(d.responsavel), autor = negativoTexto(d);
    const doc = 'Tratamento ' + c.tratada.nome;
    const ops = [{ op: 'inserir', tabela: 'tratamentos', valores: { id_tratamento: idT, data, id_semente_tratada: c.tratada.id_produto, id_semente_base: c.base.id_produto, quantidade: c.qt, unidade: c.tratada.unidade_base,
      responsavel: resp, situacao: 'Confirmado', motivo_estorno: null, criado_em: ctx.agora, atualizado_em: null } }];
    const mov = (p, q, tipo, obs) => {
      const neg = c.negativos.has(p.id_produto) && autor;
      ops.push({ op: 'inserir', tabela: 'mov_estoque', valores: { id_movimentacao: novoId('MOV'), data, id_produto: p.id_produto, produto_nome: p.nome, quantidade: Math.abs(q), unidade_base: p.unidade_base, tipo, documento: doc,
        id_aplicacao: null, id_area: null, id_execucao: null, id_movimentacao_revertida: null, id_tratamento: idT, responsavel: resp, observacoes: obs || null, quantidade_assinada: q, situacao: 'Confirmada',
        autoriza_negativo: neg ? 'Sim' : null, motivo_autorizacao: neg ? autor : null, criado_em: ctx.agora } });
    };
    mov(c.base, -c.qb, 'Saida por tratamento', texto(d.observacoes) || null);
    for (const x of c.componentes) mov(x.produto, -x.q, 'Saida por tratamento', 'Receita ' + virg(x.dose) + ' ' + x.unidade_dose);
    mov(c.tratada, c.qt, 'Entrada por tratamento', c.informado ? 'Informado: ' + c.informado : null);
    ops.push(...opsSaldoAtual(c.deltas, ler, ctx.agora));
    return { operacoes: ops, idRegistro: idT, antes: null,
      depois: 'Tratamento em ' + data + ' por ' + resp + ': ' + c.base.nome + ' -' + virg(c.qb) + ' ' + c.base.unidade_base + '; ' + c.componentes.map((x) => x.produto.nome + ' -' + virg(x.q) + ' ' + x.produto.unidade_base).join('; ') + '; ' + c.tratada.nome + ' +' + virg(c.qt) + ' ' + c.tratada.unidade_base,
      motivo: 'Tratamento de semente on farm' + (c.negativos.size && autor ? '; estoque negativo autorizado: ' + autor : '') };
  }
});

// Estorno do tratamento inteiro: um movimento inverso para cada movimento do tratamento; tratamento fica "Estornado" com o motivo.
// dados {id_tratamento, motivo, data?, responsavel?, autoriza_negativo?, motivo_autorizacao?}
function conferirEstornoTratamento(d, ler) {
  const erros = [];
  const t = texto(d.id_tratamento) ? ler('tratamentos', { id_tratamento: d.id_tratamento })[0] : null;
  if (!t) return { erros: ['Tratamento não encontrado.'] };
  if (t.situacao === 'Estornado') erros.push('Este tratamento já foi estornado. Cada tratamento só tem um estorno.');
  if (!texto(d.motivo)) erros.push('Escreva o motivo do estorno do tratamento.');
  else if (d.motivo.length > 500) erros.push('Motivo: até 500 letras.');
  if (d.data !== undefined && d.data !== null && d.data !== '' && !dataOk(d.data)) erros.push('Data inválida (use AAAA-MM-DD).');
  const movs = ler('mov_estoque', { id_tratamento: t.id_tratamento, situacao: 'Confirmada' }).filter((m) => TIPOS_TRATAMENTO_MOV.includes(m.tipo));
  if (!movs.length) erros.push('Os movimentos deste tratamento não foram encontrados.');
  if (movs.some((m) => ler('mov_estoque', { id_movimentacao_revertida: m.id_movimentacao }).length)) erros.push('Algum movimento deste tratamento já foi estornado (832).');
  if (erros.length) return { erros, trat: t, movs };
  const deltas = new Map();
  for (const m of movs) somarDelta(deltas, m.id_produto, -Number(m.quantidade_assinada));
  const n = conferirNegativo(deltas, d, ler, 'o estorno tira');
  return { erros: n.erros, trat: t, movs, deltas, negativos: n.negativos };
}
export function conferirEstornoTratamentoParaTela(d, ler) {
  const c = conferirEstornoTratamento(Object.assign({}, d, { autoriza_negativo: d.autoriza_negativo === true }), ler);
  if (!c.deltas) return { erros: c.erros, faltaSaldo: [], linhas: [] };
  const faltaSaldo = [...c.negativos].map((id) => { const p = ler('produtos', { id_produto: id })[0]; return { nome: p.nome, unidade: p.unidade_base, saldo: saldoDoProduto(id, ler), baixa: -c.deltas.get(id) }; });
  return { erros: c.erros, faltaSaldo, linhas: c.movs.map((m) => ({ nome: m.produto_nome, inv: -Number(m.quantidade_assinada), unidade: m.unidade_base })) };
}
registrarComando('estornar_tratamento', {
  entidade: 'Tratamento',
  validar(d, ler) { return conferirEstornoTratamento(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirEstornoTratamento(d, ler), t = c.trat, autor = negativoTexto(d), data = texto(d.data) ? d.data.slice(0, 10) : ctx.agora.slice(0, 10), motivo = texto(d.motivo);
    const ops = c.movs.map((m) => {
      const inv = -Number(m.quantidade_assinada), neg = c.negativos.has(m.id_produto) && autor;
      return { op: 'inserir', tabela: 'mov_estoque', valores: { id_movimentacao: novoId('MOV'), data, id_produto: m.id_produto, produto_nome: m.produto_nome, quantidade: Math.abs(inv), unidade_base: m.unidade_base,
        tipo: 'Estorno ou reversao', documento: 'Estorno de ' + (m.documento || m.tipo), id_aplicacao: null, id_area: null, id_execucao: null, id_movimentacao_revertida: m.id_movimentacao, id_tratamento: t.id_tratamento,
        responsavel: texto(d.responsavel) || ctx.usuario, observacoes: motivo, quantidade_assinada: inv, situacao: 'Confirmada', autoriza_negativo: neg ? 'Sim' : null, motivo_autorizacao: neg ? autor : null, criado_em: ctx.agora } };
    });
    ops.push({ op: 'atualizar', tabela: 'tratamentos', chave: { id_tratamento: t.id_tratamento }, set: { situacao: 'Estornado', motivo_estorno: motivo, atualizado_em: ctx.agora } });
    ops.push(...opsSaldoAtual(c.deltas, ler, ctx.agora));
    return { operacoes: ops, idRegistro: t.id_tratamento, antes: 'Tratamento de ' + t.data + ' (' + virg(t.quantidade) + ' ' + t.unidade + ') Confirmado',
      depois: 'Estornado: ' + c.movs.map((m) => m.produto_nome + ' ' + (-m.quantidade_assinada > 0 ? '+' : '') + virg(-m.quantidade_assinada) + ' ' + m.unidade_base).join('; '),
      motivo: motivo + (c.negativos.size && autor ? '; estoque negativo autorizado: ' + autor : '') };
  }
});

// ---------- Extrato de movimentos / kardex (t06): so leitura ----------
// Por produto: movimentos Confirmada em ordem de data, com entrada, saida, saldo apos cada um, tipo, origem e motivo.
// Periodo {de?, ate?} (AAAA-MM-DD): o saldo anterior soma o saldo inicial e os movimentos antes de "de".
// movimentos: todos os mov_estoque (ja lidos); tratamentos: para o nome da origem. Devolve {saldoAnterior, linhas, entradas, saidas, saldoFinal}.
export function extratoProduto(produto, movimentos, periodo) {
  const de = periodo && periodo.de ? String(periodo.de).slice(0, 10) : '', ate = periodo && periodo.ate ? String(periodo.ate).slice(0, 10) : '';
  const todos = (movimentos || []).filter((m) => m.id_produto === produto.id_produto && m.situacao === 'Confirmada')
    .sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.criado_em).localeCompare(String(b.criado_em)) || String(a.id_movimentacao).localeCompare(String(b.id_movimentacao)));
  const porId = new Map((movimentos || []).map((m) => [m.id_movimentacao, m]));
  let saldo = Number(produto.saldo_inicial) || 0, saldoAnterior = null, entradas = 0, saidas = 0;
  const linhas = [];
  for (const m of todos) {
    const dia = String(m.data).slice(0, 10), q = Number(m.quantidade_assinada) || 0;
    if (ate && dia > ate) break;
    if (de && dia < de) { saldo = redondo(saldo + q); continue; }
    if (saldoAnterior === null) saldoAnterior = saldo;
    saldo = redondo(saldo + q);
    if (q > 0) entradas = redondo(entradas + q); else saidas = redondo(saidas - q);
    linhas.push({ id_movimentacao: m.id_movimentacao, data: dia, tipo: rotuloTipoMov(m.tipo), entrada: q > 0 ? q : null, saida: q < 0 ? -q : null, saldo,
      origem: origemMovimento(m, porId), motivo: [m.observacoes, m.autoriza_negativo === 'Sim' ? 'estoque negativo autorizado: ' + m.motivo_autorizacao : null].filter(Boolean).join(' | ') || '',
      responsavel: m.responsavel || '', unidade: m.unidade_base, preco_unitario: m.preco_unitario === null || m.preco_unitario === undefined ? null : Number(m.preco_unitario) });
  }
  return { saldoAnterior: saldoAnterior === null ? saldo : saldoAnterior, linhas, entradas, saidas, saldoFinal: saldo, unidade: produto.unidade_base };
}
// Origem legivel (nunca ID): ficha 0001-S01, entrada (doc.), ajuste, estorno de ..., tratamento
function origemMovimento(m, porId) {
  const cod = (doc) => { const x = String(doc || '').match(/(\d{4,}-S\d{2,})\s*$/); return x ? x[1] : null; };
  if (m.tipo === 'Saida por aplicacao') return 'Ficha ' + (cod(m.documento) || '?');
  if (m.tipo === 'Entrada' && m.id_nota) return m.documento || 'NF';
  if (m.tipo === 'Entrada') return 'Entrada' + (m.documento ? ' (' + m.documento + ')' : '');
  if (m.tipo === 'Ajuste positivo' || m.tipo === 'Ajuste negativo') return 'Ajuste' + (m.documento ? ' (' + m.documento + ')' : '');
  if (m.tipo === 'Saida por tratamento' || m.tipo === 'Entrada por tratamento') return m.documento || 'Tratamento de semente';
  if (m.tipo === 'Estorno ou reversao') {
    const o = porId.get(m.id_movimentacao_revertida);
    return 'Estorno de ' + (o ? origemMovimento(o, porId).replace(/^Ficha /, 'ficha ').replace(/^Entrada/, 'entrada').replace(/^Ajuste/, 'ajuste') + ' de ' + o.data.slice(0, 10).split('-').reverse().join('/') : 'movimento');
  }
  return m.documento || m.tipo;
}

// ======================= FASE D (L4, 0.0.21, D-078): consulta, historico e painel. SO LEITURA, funcoes puras =======================
// T = tabelas ja lidas {execucao_itens, aplicacoes, aplicacao_areas, mov_estoque, produtos, aplicacao_saidas}. Nada aqui grava.
// Mes derivado da data efetiva (nunca digitado). Execucao Pendente nao entra. Estorno de movimento NAO tira a execucao do historico
// (P-46/D-076: o estorno devolve so o estoque): a linha fica e vem com `estornadas` > 0 para a tela avisar.
export const mesDaData = (d) => { const m = /^(\d{4})-(\d{2})/.exec(String(d || '')); return m ? m[1] + '-' + m[2] : ''; };

// Historico = consolidacao ficha x area x produto so de execucao CONFIRMADA (recriavel da execucao, como o v0.9).
// Filtros f: {safra, id_area, id_produto, de, ate} ('' ou ausente = todos). Mais recente primeiro.
export function historicoConsolidado(T, f) {
  f = f || {};
  const fichas = new Map((T.aplicacoes || []).map((a) => [a.id_aplicacao, a]));
  const estornados = new Set((T.mov_estoque || []).filter((m) => m.id_movimentacao_revertida && m.situacao === 'Confirmada').map((m) => m.id_movimentacao_revertida));
  const grupos = new Map();
  for (const e of (T.execucao_itens || [])) {
    if (e.situacao !== 'Confirmada') continue;
    const k = e.id_aplicacao + '|' + e.id_area + '|' + e.id_produto;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(e);
  }
  const linhas = [];
  for (const exs of grupos.values()) {
    const e0 = exs[0], ficha = fichas.get(e0.id_aplicacao) || {};
    const porItem = new Map();
    for (const e of exs) porItem.set(e.id_item, redondo((porItem.get(e.id_item) || 0) + Number(e.hectares_tratados)));
    const tratados = Math.max(...porItem.values()), previstos = Math.max(...exs.map((e) => Number(e.hectares_previstos)));
    const ult = exs.slice().sort((a, b) => String(a.data_efetiva).localeCompare(String(b.data_efetiva)) || String(a.confirmado_em).localeCompare(String(b.confirmado_em))).pop();
    const ar = (T.aplicacao_areas || []).find((a) => a.id_aplicacao === e0.id_aplicacao && a.id_area === e0.id_area) || {};
    linhas.push({ id_aplicacao: e0.id_aplicacao, numero: e0.numero, safra: ficha.safra || '', cultivar: ar.cultivar || ficha.cultivar || '', parte: ar.parte || '',
      id_area: e0.id_area, area_nome: e0.area_nome, id_produto: e0.id_produto, produto_nome: e0.produto_nome,
      hectares_previstos: previstos, hectares_tratados: tratados,
      quantidade_recomendada: redondo(exs.reduce((t, e) => t + Number(e.quantidade_recomendada), 0)), quantidade_efetiva: redondo(exs.reduce((t, e) => t + Number(e.quantidade_efetiva), 0)),
      unidade: e0.unidade_quantidade, data_efetiva: String(ult.data_efetiva).slice(0, 10), mes: mesDaData(ult.data_efetiva), responsavel: ult.responsavel,
      situacao: tratados >= previstos - 1e-9 ? 'Executada' : 'Parcialmente executada', etapas: new Set(exs.map((e) => e.id_etapa)).size,
      movimentos: exs.length, estornadas: exs.filter((e) => estornados.has(e.id_movimentacao)).length });
  }
  const de = f.de ? String(f.de).slice(0, 10) : '', ate = f.ate ? String(f.ate).slice(0, 10) : '';
  return linhas.filter((l) => (!f.safra || l.safra === f.safra) && (!f.id_area || l.id_area === f.id_area) && (!f.id_produto || l.id_produto === f.id_produto)
    && (!de || l.data_efetiva >= de) && (!ate || l.data_efetiva <= ate))
    .sort((a, b) => b.data_efetiva.localeCompare(a.data_efetiva) || b.numero - a.numero || String(a.produto_nome).localeCompare(String(b.produto_nome)));
}

// Painel safra x produto: quantidade aplicada (efetiva), hectares (soma das aplicacoes), n de fichas e custo.
// Custo = quantidade x preco SO quando houver preco do produto em `precos` {id_produto: preco por unidade base}; o esquema ainda nao guarda preco (null).
// f: {safra, id_produto}. Devolve {linhas, safras, produtos, estornadas}.
export function painelSafraProduto(T, f, precos) {
  f = f || {};
  const todas = historicoConsolidado(T, {});
  const grupos = new Map();
  for (const l of todas) {
    if ((f.safra && l.safra !== f.safra) || (f.id_produto && l.id_produto !== f.id_produto)) continue;
    const k = l.safra + '|' + l.id_produto + '|' + l.unidade;
    if (!grupos.has(k)) grupos.set(k, { safra: l.safra, id_produto: l.id_produto, produto_nome: l.produto_nome, unidade: l.unidade, quantidade: 0, recomendada: 0, hectares: 0, fichas: new Set(), estornadas: 0, areas: new Map() });
    const g = grupos.get(k);
    g.quantidade = redondo(g.quantidade + l.quantidade_efetiva); g.recomendada = redondo(g.recomendada + l.quantidade_recomendada);
    // hectares: cada area (e parte) conta UMA vez por safra x produto, mesmo com 2 fichas/etapas na mesma area (N3, item 8): vale o maior tratado
    const ka = l.id_area + '|' + (l.parte || ''); g.areas.set(ka, Math.max(g.areas.get(ka) || 0, l.hectares_tratados));
    g.fichas.add(l.id_aplicacao); g.estornadas += l.estornadas;
  }
  const linhas = [...grupos.values()].map((g) => { g.hectares = redondo([...g.areas.values()].reduce((t, h) => t + h, 0)); const p = precos && precos[g.id_produto]; return { safra: g.safra, id_produto: g.id_produto, produto_nome: g.produto_nome, unidade: g.unidade, quantidade: g.quantidade, recomendada: g.recomendada,
    hectares: g.hectares, fichas: g.fichas.size, estornadas: g.estornadas, custo: p === undefined || p === null ? null : redondo(g.quantidade * Number(p)) }; })
    .sort((a, b) => b.safra.localeCompare(a.safra) || String(a.produto_nome).localeCompare(String(b.produto_nome), 'pt-BR'));
  return { linhas, safras: [...new Set(todas.map((l) => l.safra))].sort().reverse(), produtos: [...new Map(todas.map((l) => [l.id_produto, l.produto_nome])).entries()].map(([id, nome]) => ({ id_produto: id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    estornadas: linhas.reduce((t, l) => t + l.estornadas, 0) };
}

// Inicio com numeros reais: fichas esperando execucao (e quanto falta), produtos abaixo do minimo, ultimas execucoes. hoje = AAAA-MM-DD.
export function resumoInicio(T, hoje) {
  const saidas = T.aplicacao_saidas || [], exs = (T.execucao_itens || []).filter((e) => e.situacao === 'Confirmada');
  const feitos = (s) => exs.filter((e) => e.id_item === s.id_item && e.id_area === s.id_area && e.id_aplicacao === s.id_aplicacao).reduce((t, e) => t + Number(e.hectares_tratados), 0);
  const fichas = (T.aplicacoes || []).filter((a) => a.situacao === 'Recomendada' || a.situacao === 'Parcialmente executada').sort((a, b) => b.numero - a.numero).map((a) => {
    const ss = saidas.filter((s) => s.id_aplicacao === a.id_aplicacao && s.situacao !== 'Cancelada');
    const areas = (T.aplicacao_areas || []).filter((x) => x.id_aplicacao === a.id_aplicacao);
    return { id_aplicacao: a.id_aplicacao, numero: a.numero, situacao: a.situacao, safra: a.safra, data_prevista: a.data_prevista || '', vencida: !!(a.data_prevista && hoje && String(a.data_prevista).slice(0, 10) < hoje),
      areas: areas.map((x) => x.area_nome + (x.parte ? ' (' + x.parte + ')' : '')).join(', '), faltam: redondo(Math.max(0, ...ss.map((s) => Number(s.hectares) - feitos(s)))) };
  });
  const sal = calcularSaldos(T.produtos || [], T.mov_estoque || []);
  const baixos = (T.produtos || []).filter((p) => p.situacao === 'Ativo' && abaixoDoMinimo(sal.get(p.id_produto), p.estoque_minimo))
    .map((p) => ({ id_produto: p.id_produto, nome: p.nome, saldo: sal.get(p.id_produto), minimo: p.estoque_minimo, unidade: p.unidade_base })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const estornados = new Set((T.mov_estoque || []).filter((m) => m.id_movimentacao_revertida && m.situacao === 'Confirmada').map((m) => m.id_movimentacao_revertida));
  const ultimas = exs.slice().sort((a, b) => String(b.data_efetiva).localeCompare(String(a.data_efetiva)) || String(b.confirmado_em).localeCompare(String(a.confirmado_em))).slice(0, 5)
    .map((e) => ({ data: String(e.data_efetiva).slice(0, 10), numero: e.numero, area_nome: e.area_nome, produto_nome: e.produto_nome, hectares: e.hectares_tratados, quantidade: e.quantidade_efetiva, unidade: e.unidade_quantidade, responsavel: e.responsavel, estornada: estornados.has(e.id_movimentacao) }));
  return { fichas, baixos, ultimas };
}

// ======================= NF-e (lote N2, 0.0.27, D-083/D-086): documento da fazenda, lancar_nota, estornar_nota =======================
// A tela le o XML com nfe.js (nada sai do aparelho), confere (validarNFe) e manda para ca so os dados ja lidos + as escolhas do usuario.
// Aqui (puro): confere de novo o que importa para gravar e planeja tudo numa transacao so (escrita.js). Nada se apaga: estorno.
const soDig = (t) => String(t === null || t === undefined ? '' : t).replace(/\D/g, '');
const r6 = (x) => Math.round(x * 1e6) / 1e6;
// CPF (11) e CNPJ (14) com digito verificador (modulo 11). Tudo repetido (111.111.111-11) nao vale.
export function documentoValido(t) {
  const d = soDig(t);
  if (/^(\d)\1+$/.test(d)) return false;
  if (d.length === 11) {
    const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
  }
  if (d.length === 14) {
    const dv = (n) => { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += Number(d[i]) * p; p = p === 2 ? 9 : p - 1; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
    return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
  }
  return false;
}
export const CONFIG_DOCUMENTO = 'documento_fazenda';
export function documentoFazenda(ler) { const c = ler('configuracoes', { chave: CONFIG_DOCUMENTO })[0]; return c && c.valor ? c.valor : ''; }
// dados {documento: '000.000.000-00' | '' | null (apaga)}
registrarComando('definir_documento_fazenda', {
  entidade: 'Configuracao',
  validar(d) {
    if (d.documento === null || d.documento === '') return [];
    if (typeof d.documento !== 'string') return ['Documento deve ser texto.'];
    const n = soDig(d.documento);
    if (n.length !== 11 && n.length !== 14) return ['Digite o CPF (11 números) ou o CNPJ (14 números) da fazenda.'];
    if (!documentoValido(n)) return ['Este ' + (n.length === 11 ? 'CPF' : 'CNPJ') + ' não é válido (dígito verificador não confere). Confira os números.'];
    return [];
  },
  planejar(d, ler, ctx) {
    const novo = soDig(d.documento) || null, atual = ler('configuracoes', { chave: CONFIG_DOCUMENTO })[0];
    const op = atual ? { op: 'atualizar', tabela: 'configuracoes', chave: { chave: CONFIG_DOCUMENTO }, set: { valor: novo, atualizado_em: ctx.agora } }
      : { op: 'inserir', tabela: 'configuracoes', valores: { chave: CONFIG_DOCUMENTO, valor: novo, atualizado_em: ctx.agora } };
    return { operacoes: [op], idRegistro: CONFIG_DOCUMENTO, antes: 'documento da fazenda: ' + ((atual && atual.valor) || 'vazio'), depois: 'documento da fazenda: ' + (novo || 'vazio'),
      motivo: 'Configuração: documento da fazenda (CPF ou CNPJ) para conferir notas fiscais' };
  }
});

// Fator da nota para a unidade do produto: conv = NFe.unidadeDaNota(...) (fator para L, kg ou un). Ex.: GL 20 L e produto em L -> 20;
// produto em "gl 20 L" -> 1. null = nao deu (o usuario informa o fator uma vez; fica em produto_codigos).
export function fatorParaProduto(conv, unidadeProduto, medidas) {
  if (!conv || !conv.reconhecida || !(conv.fator > 0)) return null;
  if (conv.unidadeBase === unidadeProduto) return conv.fator;
  try { const f = quantidadeParaBase(conv.fator, conv.unidadeBase, unidadeProduto, { medidas }); return f > 0 ? r6(f) : null; } catch (x) { return null; }
}
// "2 GL x 20 L = 40 L" (unidade = unidade base do produto)
export function textoConversao(qCom, uCom, fator, unidade) {
  const q = Number(qCom), f = Number(fator), t = r6(q * f);
  return virg(q) + ' ' + uCom + (f === 1 && chaveNome(uCom) === chaveNome(unidade) ? '' : ' x ' + virg(f) + ' ' + unidade) + ' = ' + virg(t) + ' ' + unidade;
}
export const documentoDaNota = (n) => 'NF ' + n.numero + (n.serie !== undefined && n.serie !== null && String(n.serie) !== '' ? '/' + n.serie : '');
// Digito verificador da chave de 44 (modulo 11, pesos 2..9 da direita; resto 0 ou 1 -> 0): o mesmo do nfe.js, conferido de novo ao gravar
function dvChaveNFe(base43) { let s = 0, p = 2; for (let i = base43.length - 1; i >= 0; i--) { s += Number(base43[i]) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r < 2 ? 0 : 11 - r; }
const dataBrCurta = (t) => String(t || '').slice(0, 10).split('-').reverse().join('/');
const ACOES_ITEM = ['produto', 'novo', 'ignorar'];

// dados {nota: {chave, numero, serie, data_emissao, emitente_doc, emitente_nome?, destinatario_doc?, valor_total}, data (recebimento), responsavel,
//  itens: [{nItem, cProd, gtin?, xProd, uCom, qCom, vUnCom, vProd, acao: 'produto'|'novo'|'ignorar', id_produto? (produto), novo? {nome, unidade_base} (novo),
//           fator? (quanto da unidade base do produto vem em 1 unidade da nota)}]}
// Devolve {erros, nota, chave, lancados:[{it, produto, novo, quantidade, preco, valor, conversao}], ignorados, deltas (so produtos ja existentes)}
function conferirNota(d, ler) {
  const erros = [], n = d.nota && typeof d.nota === 'object' && !Array.isArray(d.nota) ? d.nota : null;
  if (!n) return { erros: ['Faltam os dados da nota.'] };
  const chave = soDig(n.chave);
  if (!/^\d{44}$/.test(String(n.chave || ''))) erros.push('A chave de acesso da nota precisa ter 44 números.');
  else if (dvChaveNFe(chave.slice(0, 43)) !== Number(chave[43])) erros.push('A chave de acesso está errada (dígito verificador não confere). O arquivo pode ter sido alterado.');
  else {
    const ja = ler('notas_entrada', { chave })[0];
    if (ja) return { erros: ['Esta nota já foi lançada em ' + dataBrCurta(ja.criado_em) + ' (NF ' + ja.numero + (ja.situacao === 'Estornada' ? ', depois estornada' : '') + '). Nada foi gravado.'] };
  }
  if (!/^\d{1,9}$/.test(texto(String(n.numero === undefined || n.numero === null ? '' : n.numero)))) erros.push('Número da nota inválido.');
  if (n.serie === undefined || n.serie === null || !/^\d{1,3}$/.test(String(n.serie))) erros.push('Série da nota inválida.');
  if (!dataOk(n.data_emissao)) erros.push('Data de emissão da nota inválida.');
  if (!/^(\d{11}|\d{14})$/.test(soDig(n.emitente_doc))) erros.push('Documento (CNPJ/CPF) do fornecedor inválido.');
  if (!numOk(n.valor_total) || n.valor_total < 0) erros.push('Valor total da nota inválido.');
  if (!dataOk(d.data)) erros.push('Data do recebimento inválida (use AAAA-MM-DD).');
  if (!texto(d.responsavel)) erros.push('Informe o responsável pelo recebimento.');
  else if (d.responsavel.length > 200) erros.push('Responsável: até 200 letras.');
  const itens = Array.isArray(d.itens) ? d.itens : [];
  if (!itens.length) erros.push('A nota não tem itens.');
  if (itens.length > 990) erros.push('Nota com itens demais.');
  const lancados = [], ignorados = [], deltas = new Map(), nomesNovos = new Set();
  itens.forEach((it, i) => {
    const q = 'Item ' + (it && it.nItem ? it.nItem : i + 1) + (it && texto(it.xProd) ? ' (' + texto(it.xProd) + ')' : '') + ': ';
    if (!it || typeof it !== 'object') { erros.push(q + 'formato errado.'); return; }
    if (!ACOES_ITEM.includes(it.acao)) { erros.push(q + 'escolha o produto, cadastre um novo ou ignore o item.'); return; }
    if (typeof it.xProd !== 'string' || it.xProd.length > 500 || (it.cProd !== undefined && it.cProd !== null && (typeof it.cProd !== 'string' || it.cProd.length > 60))) { erros.push(q + 'descrição ou código em formato errado.'); return; }
    if (it.acao === 'ignorar') { ignorados.push(it); return; }
    if (!numOk(it.qCom) || !(it.qCom > 0)) { erros.push(q + 'quantidade da nota inválida.'); return; }
    if (!numOk(it.vUnCom) || it.vUnCom < 0 || !numOk(it.vProd) || it.vProd < 0) { erros.push(q + 'preço ou valor do item inválido.'); return; }
    if (!numOk(it.fator) || !(it.fator > 0)) { erros.push(q + 'informe quanto vem em cada "' + (texto(it.uCom) || 'unidade') + '" da nota, na unidade do produto.'); return; }
    let produto = null, novo = false;
    if (it.acao === 'produto') {
      produto = texto(it.id_produto) ? ler('produtos', { id_produto: it.id_produto })[0] : null;
      if (!produto) { erros.push(q + 'escolha o produto do app.'); return; }
      const ep = conferirProdutoParaOperacao(produto); if (ep.length) { erros.push(q + ep[0]); return; }
    } else {
      const nv = it.novo && typeof it.novo === 'object' ? it.novo : {};
      const c = conferirCamposProduto({ nome: nv.nome, unidade_base: nv.unidade_base }, true, ler, null);
      if (c.erros.length) { erros.push(...c.erros.map((x) => q + 'produto novo: ' + x)); return; }
      const k = chaveNome(nv.nome);
      if (nomesNovos.has(k)) { erros.push(q + 'o produto novo "' + texto(nv.nome) + '" aparece em dois itens: use nomes diferentes (ou lance a nota e depois junte os produtos).'); return; }
      nomesNovos.add(k);
      produto = { nome: texto(nv.nome), unidade_base: c.unidade, gtin: null }; novo = true;
    }
    const quantidade = r6(it.qCom * it.fator);
    if (!(quantidade > 0)) { erros.push(q + 'a quantidade deu zero na unidade do produto.'); return; }
    lancados.push({ it, produto, novo, quantidade, preco: r6(it.vUnCom / it.fator), valor: Math.round(it.vProd * 100) / 100,
      conversao: textoConversao(it.qCom, texto(it.uCom) || 'un', it.fator, produto.unidade_base) });
    if (!novo) somarDelta(deltas, produto.id_produto, quantidade);
  });
  if (itens.length && !lancados.length && !erros.length) erros.push('Nenhum item para lançar: todos foram ignorados.');
  return { erros, nota: n, chave, lancados, ignorados, deltas };
}
// Para a tela (so leitura): mesma conferencia + totais (itens lancados x ignorados x total da nota)
export function conferirNotaParaTela(d, ler) {
  const c = conferirNota(d, ler);
  const soma = (xs, f) => Math.round(xs.reduce((t, x) => t + (numOk(f(x)) ? f(x) : 0), 0) * 100) / 100;
  return { erros: c.erros, lancados: c.lancados || [], ignorados: c.ignorados || [], somaLancados: soma(c.lancados || [], (l) => l.valor),
    somaIgnorados: soma(c.ignorados || [], (it) => it.vProd), valorNota: c.nota ? c.nota.valor_total : null };
}
registrarComando('lancar_nota', {
  entidade: 'Nota',
  validar(d, ler) { return conferirNota(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirNota(d, ler), n = c.nota, idNota = novoId('NFE'), data = d.data.slice(0, 10), resp = texto(d.responsavel), emit = soDig(n.emitente_doc);
    const doc = documentoDaNota({ numero: texto(String(n.numero)), serie: n.serie }), ops = [], novos = [], gtinFeito = new Set(), codFeito = new Set();
    ops.push({ op: 'inserir', tabela: 'notas_entrada', valores: { id_nota: idNota, chave: c.chave, numero: texto(String(n.numero)), serie: String(n.serie), data_emissao: n.data_emissao.slice(0, 10),
      emitente_doc: emit, emitente_nome: texto(n.emitente_nome) || null, destinatario_doc: soDig(n.destinatario_doc) || null, valor_total: n.valor_total, situacao: 'Lancada', criado_em: ctx.agora, atualizado_em: null } });
    // produtos novos: mesmo plano do comando cadastrar_produto, ja com o saldo desta entrada e o GTIN da nota
    for (const l of c.lancados) {
      if (!l.novo) continue;
      const id = novoId('PRO'), cad = COMANDOS.cadastrar_produto.planejar({ nome: l.produto.nome, unidade_base: l.produto.unidade_base, saldo_inicial: 0, id_produto: id }, ler, ctx);
      const linha = cad.operacoes[0].valores;
      linha.gtin = texto(l.it.gtin) || null; linha.saldo_atual = l.quantidade; linha.observacoes = 'Cadastrado pela ' + doc + ' de ' + (texto(n.emitente_nome) || emit);
      ops.push(...cad.operacoes);
      l.produto = Object.assign({}, l.produto, { id_produto: id }); novos.push(l.produto.nome);
    }
    for (const l of c.lancados) {
      const p = l.produto, it = l.it;
      ops.push({ op: 'inserir', tabela: 'mov_estoque', valores: { id_movimentacao: novoId('MOV'), data, id_produto: p.id_produto, produto_nome: p.nome, quantidade: l.quantidade, unidade_base: p.unidade_base, tipo: 'Entrada',
        documento: doc, id_aplicacao: null, id_area: null, id_execucao: null, id_movimentacao_revertida: null, id_tratamento: null, responsavel: resp,
        observacoes: ('Nota: ' + l.conversao + ' | item ' + (it.nItem || '?') + ' "' + texto(it.xProd) + '"' + (texto(it.cProd) ? ' cód. ' + texto(it.cProd) : '')).slice(0, 500),
        quantidade_assinada: l.quantidade, situacao: 'Confirmada', autoriza_negativo: null, motivo_autorizacao: null, criado_em: ctx.agora, preco_unitario: l.preco, valor: l.valor, id_nota: idNota } });
      // codigo do fornecedor -> produto (a proxima nota deste fornecedor casa sozinha, com o mesmo fator)
      const cod = texto(it.cProd);
      if (cod && !codFeito.has(cod)) {
        codFeito.add(cod);
        const ja = ler('produto_codigos', { emitente_doc: emit, codigo_fornecedor: cod })[0];
        const v = { id_produto: p.id_produto, unidade_nota: texto(it.uCom) || null, fator_para_base: it.fator, gtin: texto(it.gtin) || null };
        if (ja) ops.push({ op: 'atualizar', tabela: 'produto_codigos', chave: { id_produto_codigo: ja.id_produto_codigo }, set: Object.assign(v, { atualizado_em: ctx.agora }) });
        else ops.push({ op: 'inserir', tabela: 'produto_codigos', valores: Object.assign({ id_produto_codigo: novoId('PCD'), emitente_doc: emit, codigo_fornecedor: cod }, v, { criado_em: ctx.agora, atualizado_em: null }) });
      }
      // GTIN do produto ja existente: preenche so se estiver vazio
      if (!l.novo && texto(it.gtin) && !texto(p.gtin) && !gtinFeito.has(p.id_produto)) {
        gtinFeito.add(p.id_produto);
        ops.push({ op: 'atualizar', tabela: 'produtos', chave: { id_produto: p.id_produto }, set: { gtin: texto(it.gtin), atualizado_em: ctx.agora } });
      }
    }
    ops.push(...opsSaldoAtual(c.deltas, ler, ctx.agora));
    return { operacoes: ops, idRegistro: idNota, antes: null,
      depois: doc + ' de ' + (texto(n.emitente_nome) || emit) + ' (chave ' + c.chave + ', total R$ ' + virg(n.valor_total) + '): '
        + c.lancados.map((l) => l.produto.nome + ' +' + virg(l.quantidade) + ' ' + l.produto.unidade_base + ' a R$ ' + virg(l.preco) + '/' + l.produto.unidade_base).join('; ')
        + (c.ignorados.length ? ' | ignorados: ' + c.ignorados.map((it) => texto(it.xProd)).join('; ') : '') + (novos.length ? ' | produtos novos: ' + novos.join('; ') : ''),
      motivo: 'Entrada por nota fiscal (XML) recebida em ' + data + ' por ' + resp };
  }
});

// Estorno da nota inteira: um movimento inverso para cada entrada da nota; nota fica "Estornada". 1 vez so.
// dados {id_nota, motivo, data?, responsavel?, autoriza_negativo?, motivo_autorizacao?}
function conferirEstornoNota(d, ler) {
  const erros = [];
  const nota = texto(d.id_nota) ? ler('notas_entrada', { id_nota: d.id_nota })[0] : null;
  if (!nota) return { erros: ['Nota não encontrada.'] };
  if (nota.situacao === 'Estornada') return { erros: ['Esta nota já foi estornada. Cada nota só tem um estorno.'], nota };
  if (!texto(d.motivo)) erros.push('Escreva o motivo do estorno da nota.');
  else if (d.motivo.length > 500) erros.push('Motivo: até 500 letras.');
  if (d.data !== undefined && d.data !== null && d.data !== '' && !dataOk(d.data)) erros.push('Data inválida (use AAAA-MM-DD).');
  const movs = ler('mov_estoque', { id_nota: nota.id_nota, situacao: 'Confirmada' }).filter((m) => m.tipo === 'Entrada');
  if (!movs.length) erros.push('Os movimentos desta nota não foram encontrados.');
  if (movs.some((m) => ler('mov_estoque', { id_movimentacao_revertida: m.id_movimentacao }).length)) erros.push('Algum movimento desta nota já foi estornado (832).');
  if (erros.length) return { erros, nota, movs };
  const deltas = new Map();
  for (const m of movs) somarDelta(deltas, m.id_produto, -Number(m.quantidade_assinada));
  const ng = conferirNegativo(deltas, d, ler, 'o estorno tira');
  return { erros: ng.erros, nota, movs, deltas, negativos: ng.negativos };
}
export function conferirEstornoNotaParaTela(d, ler) {
  const c = conferirEstornoNota(Object.assign({}, d, { autoriza_negativo: d.autoriza_negativo === true }), ler);
  if (!c.deltas) return { erros: c.erros, faltaSaldo: [], linhas: [] };
  const faltaSaldo = [...c.negativos].map((id) => { const p = ler('produtos', { id_produto: id })[0]; return { nome: p.nome, unidade: p.unidade_base, saldo: saldoDoProduto(id, ler), baixa: -c.deltas.get(id) }; });
  return { erros: c.erros, faltaSaldo, linhas: c.movs.map((m) => ({ nome: m.produto_nome, inv: -Number(m.quantidade_assinada), unidade: m.unidade_base })) };
}
registrarComando('estornar_nota', {
  entidade: 'Nota',
  validar(d, ler) { return conferirEstornoNota(d, ler).erros; },
  planejar(d, ler, ctx) {
    const c = conferirEstornoNota(d, ler), nt = c.nota, autor = negativoTexto(d), data = texto(d.data) ? d.data.slice(0, 10) : ctx.agora.slice(0, 10), motivo = texto(d.motivo);
    const ops = c.movs.map((m) => {
      const inv = -Number(m.quantidade_assinada), neg = c.negativos.has(m.id_produto) && autor;
      return { op: 'inserir', tabela: 'mov_estoque', valores: { id_movimentacao: novoId('MOV'), data, id_produto: m.id_produto, produto_nome: m.produto_nome, quantidade: Math.abs(inv), unidade_base: m.unidade_base,
        tipo: 'Estorno ou reversao', documento: 'Estorno de ' + (m.documento || 'NF'), id_aplicacao: null, id_area: null, id_execucao: null, id_movimentacao_revertida: m.id_movimentacao, id_tratamento: null,
        responsavel: texto(d.responsavel) || ctx.usuario, observacoes: motivo, quantidade_assinada: inv, situacao: 'Confirmada', autoriza_negativo: neg ? 'Sim' : null, motivo_autorizacao: neg ? autor : null,
        criado_em: ctx.agora, preco_unitario: null, valor: null, id_nota: nt.id_nota } };
    });
    ops.push({ op: 'atualizar', tabela: 'notas_entrada', chave: { id_nota: nt.id_nota }, set: { situacao: 'Estornada', atualizado_em: ctx.agora } });
    ops.push(...opsSaldoAtual(c.deltas, ler, ctx.agora));
    return { operacoes: ops, idRegistro: nt.id_nota, antes: 'NF ' + nt.numero + '/' + nt.serie + ' (chave ' + nt.chave + ') lançada',
      depois: 'Estornada: ' + c.movs.map((m) => m.produto_nome + ' ' + virg(-m.quantidade_assinada) + ' ' + m.unidade_base).join('; '),
      motivo: motivo + (c.negativos.size && autor ? '; estoque negativo autorizado: ' + autor : '') };
  }
});
// Da leitura do nfe.js (lerNFe) para os dados do comando lancar_nota (tela e testes usam os mesmos)
export const notaParaComando = (c) => ({ chave: c.chave, numero: c.numero, serie: c.serie, data_emissao: String(c.dataEmissao || '').slice(0, 10), emitente_doc: c.emitente.doc,
  emitente_nome: c.emitente.nome || null, destinatario_doc: (c.destinatario && c.destinatario.doc) || null, valor_total: c.totais ? c.totais.vNF : null });
export const itemParaComando = (it, escolha) => Object.assign({ nItem: it.nItem, cProd: it.cProd || null, gtin: it.gtin || null, xProd: it.xProd || '', uCom: it.uCom || '', qCom: it.qCom, vUnCom: it.vUnCom, vProd: it.vProd }, escolha);
