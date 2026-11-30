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
export function copiasParaApagar(copias, max, poupar) {
  const lim = max === undefined ? MAX_COPIAS : max, todas = copias || [];
  const ord = todas.filter((c) => !poupar || c.arquivo !== poupar).sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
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
const dataOk = (t) => typeof t === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t) && !Number.isNaN(Date.parse(t.slice(0, 10)));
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
