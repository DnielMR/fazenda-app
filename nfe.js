// Leitor e validador PURO de NF-e (lote N1, D-083). Sem tela, sem banco, sem rede: recebe o TEXTO do XML e devolve dados.
// Funciona no navegador (window.NFe) e no Node (testes/app/nfe.test.js). Leitor de XML proprio e minimo: o app e offline e
// nao usa biblioteca; o mesmo codigo roda nos dois lugares. Nada aqui grava: a tela (lote N2) decide o que fazer com o resultado.
// Layout de referencia: NF-e 4.00 (publico). Ainda NAO testado com nota real (so XML sintetico).
(function (raiz) {
  'use strict';

  // ---------- 1. Leitor de XML minimo ----------
  // Devolve a arvore {nome, attrs, filhos, texto}. Nomes SEM prefixo de namespace. Lanca Error('XML') se mal formado.
  const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const decodificar = (t) => t.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : m;
  });
  const semPrefixo = (n) => n.replace(/^.*:/, '');
  function lerXml(texto) {
    let s = String(texto === null || texto === undefined ? '' : texto).replace(/^﻿/, '');
    let i = 0;
    const raizNo = { nome: '#raiz', attrs: {}, filhos: [], texto: '' };
    const pilha = [raizNo];
    const falha = () => { throw new Error('XML'); };
    while (i < s.length) {
      const lt = s.indexOf('<', i);
      if (lt < 0) { const resto = s.slice(i); if (resto.trim()) falha(); break; }
      const txt = s.slice(i, lt);
      if (txt.trim() && pilha.length === 1) falha(); // texto solto fora da raiz
      if (txt) pilha[pilha.length - 1].texto += decodificar(txt);
      if (s.startsWith('<!--', lt)) { const f = s.indexOf('-->', lt + 4); if (f < 0) falha(); i = f + 3; continue; }
      if (s.startsWith('<![CDATA[', lt)) { const f = s.indexOf(']]>', lt); if (f < 0) falha(); pilha[pilha.length - 1].texto += s.slice(lt + 9, f); i = f + 3; continue; }
      if (s.startsWith('<?', lt)) { const f = s.indexOf('?>', lt); if (f < 0) falha(); i = f + 2; continue; }
      if (s.startsWith('<!', lt)) { const f = s.indexOf('>', lt); if (f < 0) falha(); i = f + 1; continue; } // DOCTYPE: ignorado
      if (s[lt + 1] === '/') {
        const f = s.indexOf('>', lt); if (f < 0) falha();
        const nome = semPrefixo(s.slice(lt + 2, f).trim());
        const topo = pilha.pop();
        if (pilha.length === 0 || topo.nome !== nome) falha();
        i = f + 1; continue;
      }
      // tag de abertura: acha o '>' fora de aspas
      let j = lt + 1, aspa = '';
      while (j < s.length) { const c = s[j]; if (aspa) { if (c === aspa) aspa = ''; } else if (c === '"' || c === "'") aspa = c; else if (c === '>') break; j++; }
      if (j >= s.length) falha();
      let corpo = s.slice(lt + 1, j), fechada = false;
      if (corpo.endsWith('/')) { fechada = true; corpo = corpo.slice(0, -1); }
      const m = /^([^\s/>]+)([\s\S]*)$/.exec(corpo);
      if (!m) falha();
      const no = { nome: semPrefixo(m[1]), attrs: {}, filhos: [], texto: '' };
      const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g; let a;
      while ((a = re.exec(m[2]))) no.attrs[semPrefixo(a[1])] = decodificar(a[3] !== undefined ? a[3] : a[4]);
      pilha[pilha.length - 1].filhos.push(no);
      if (!fechada) pilha.push(no);
      i = j + 1;
    }
    if (pilha.length !== 1 || raizNo.filhos.length !== 1) falha();
    return raizNo.filhos[0];
  }
  // Busca por caminho ("infNFe/ide/nNF") a partir de um no; devolve o no ou null. `todos` devolve a lista.
  function filhosDe(no, nome) { return no ? no.filhos.filter((f) => f.nome === nome) : []; }
  function achar(no, caminho) {
    let atuais = [no];
    for (const parte of caminho.split('/')) { const prox = []; atuais.forEach((n) => prox.push(...filhosDe(n, parte))); atuais = prox; if (!atuais.length) return null; }
    return atuais[0];
  }
  const textoDe = (no, caminho) => { const n = caminho ? achar(no, caminho) : no; return n ? n.texto.trim() : ''; };
  const numero = (t) => { if (t === '' || t === null || t === undefined) return null; const n = Number(String(t).replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const num = (no, caminho) => numero(textoDe(no, caminho));
  // Procura em profundidade o primeiro no com esse nome (raiz pode vir dentro de envelopes)
  function buscar(no, nome) {
    if (no.nome === nome) return no;
    for (const f of no.filhos) { const r = buscar(f, nome); if (r) return r; }
    return null;
  }

  // ---------- 2. lerNFe ----------
  const recusa = (erro) => ({ ok: false, erro });
  const soDigitos = (t) => String(t || '').replace(/\D/g, '');
  function lerNFe(textoXml) {
    let raizXml;
    try { raizXml = lerXml(textoXml); } catch (e) { return recusa('Este arquivo não é um XML legível. Escolha o arquivo .xml da nota enviado pelo fornecedor.'); }
    if (buscar(raizXml, 'resNFe') && !buscar(raizXml, 'infNFe')) return recusa('A SEFAZ mandou só o resumo da nota, sem os itens. Peça o XML completo ao fornecedor.');
    const inf = buscar(raizXml, 'infNFe');
    if (!inf) return recusa('Este XML não é uma NF-e (não tem o bloco de nota fiscal). Confira se escolheu o arquivo certo.');
    const ide = achar(inf, 'ide'), emit = achar(inf, 'emit');
    if (!ide || !emit) return recusa('Este XML de NF-e está incompleto (faltam dados de identificação ou do emitente).');
    const modelo = textoDe(ide, 'mod');
    if (modelo === '65') return recusa('Esta é uma NFC-e (nota de consumidor, modelo 65). Só a NF-e modelo 55 de compra entra no app.');
    if (modelo !== '55') return recusa('Modelo de nota não aceito (' + (modelo || 'sem modelo') + '). Só a NF-e modelo 55 entra no app.');
    const tipo = textoDe(ide, 'tpNF');
    // tpNF e do ponto de vista de quem EMITE: a nota de venda do fornecedor para a fazenda traz tpNF=1 (saida dele) e e a nota
    // normal de compra. Por isso a nota de SAIDA da propria fazenda (emitente = documento da fazenda) e recusada em validarNFe.
    const id = String(inf.attrs.Id || ''), chaveId = soDigitos(id.replace(/^NFe/, ''));
    const prot = buscar(raizXml, 'infProt');
    const tot = achar(inf, 'total/ICMSTot');
    const dest = achar(inf, 'dest');
    const docDe = (n) => (n ? (textoDe(n, 'CNPJ') || textoDe(n, 'CPF')) : '');
    const itens = filhosDe(inf, 'det').map((det) => {
      const p = achar(det, 'prod') || { nome: 'prod', attrs: {}, filhos: [], texto: '' };
      const gtin = textoDe(p, 'cEAN');
      return {
        nItem: Number(det.attrs.nItem) || null, cProd: textoDe(p, 'cProd'),
        gtin: /^\d{8,14}$/.test(gtin) ? gtin : '', // "SEM GTIN" e vazio viram ''
        xProd: textoDe(p, 'xProd'), ncm: textoDe(p, 'NCM'), cfop: textoDe(p, 'CFOP'), uCom: textoDe(p, 'uCom'),
        qCom: num(p, 'qCom'), vUnCom: num(p, 'vUnCom'), vProd: num(p, 'vProd'), vDesc: num(p, 'vDesc') || 0,
        vFrete: num(p, 'vFrete') || 0, vSeg: num(p, 'vSeg') || 0, vOutro: num(p, 'vOutro') || 0
      };
    });
    if (!itens.length) return recusa('Esta NF-e não tem itens. Peça o XML completo ao fornecedor.');
    const totais = tot ? {
      vProd: num(tot, 'vProd'), vDesc: num(tot, 'vDesc') || 0, vFrete: num(tot, 'vFrete') || 0, vSeg: num(tot, 'vSeg') || 0,
      vOutro: num(tot, 'vOutro') || 0, vII: num(tot, 'vII') || 0, vIPI: num(tot, 'vIPI') || 0, vST: num(tot, 'vST') || 0,
      vFCPST: num(tot, 'vFCPST') || 0, vICMSDeson: num(tot, 'vICMSDeson') || 0, vIPIDevol: num(tot, 'vIPIDevol') || 0, vNF: num(tot, 'vNF')
    } : null;
    const cabecalho = {
      chave: chaveId, versao: inf.attrs.versao || '', modelo, serie: textoDe(ide, 'serie'), numero: textoDe(ide, 'nNF'),
      dataEmissao: textoDe(ide, 'dhEmi') || textoDe(ide, 'dEmi'), sentidoDoEmitente: tipo === '0' ? 'entrada' : 'saida', tpNF: tipo, // tpNF=1 (saida DO FORNECEDOR) e a nota normal de compra
      tpEmis: textoDe(ide, 'tpEmis'), cUF: textoDe(ide, 'cUF'),
      emitente: { doc: docDe(emit), nome: textoDe(emit, 'xNome') },
      destinatario: { doc: docDe(dest), nome: textoDe(dest, 'xNome') },
      totais,
      protocolo: prot ? { nProt: textoDe(prot, 'nProt'), cStat: textoDe(prot, 'cStat'), chNFe: textoDe(prot, 'chNFe') } : null
    };
    return { ok: true, cabecalho, itens };
  }

  // ---------- 3. validarNFe ----------
  // Digito verificador da chave: modulo 11, pesos 2..9 da direita para a esquerda; resto 0 ou 1 -> 0
  function dvChave(base43) {
    let soma = 0, peso = 2;
    for (let i = base43.length - 1; i >= 0; i--) { soma += Number(base43[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  }
  const cent = (x) => Math.round(x * 100);
  const BRL = (x) => 'R$ ' + (Math.round(x * 100) / 100).toFixed(2).replace('.', ',');
  function validarNFe(nota, contexto) {
    const ctx = contexto || {}, c = nota.cabecalho, r = [];
    const ok = (mensagem) => r.push({ ok: true, nivel: 'erro', mensagem });
    const falha = (nivel, mensagem) => r.push({ ok: false, nivel, mensagem });
    // chave
    const ch = c.chave;
    if (!/^\d{44}$/.test(ch)) falha('erro', 'A chave de acesso não tem 44 números.');
    else {
      if (dvChave(ch.slice(0, 43)) === Number(ch[43])) ok('Chave de acesso com dígito verificador correto.');
      else falha('erro', 'A chave de acesso está errada (dígito verificador não confere). O arquivo pode ter sido alterado.');
      const doc14 = soDigitos(c.emitente.doc).padStart(14, '0');
      const pares = [
        ['UF', ch.slice(0, 2), c.cUF], ['data (ano e mês)', ch.slice(2, 6), aamm(c.dataEmissao)], ['CNPJ/CPF do emitente', ch.slice(6, 20), doc14],
        ['modelo', ch.slice(20, 22), c.modelo], ['série', ch.slice(22, 25), String(c.serie).padStart(3, '0')],
        ['número', ch.slice(25, 34), String(c.numero).padStart(9, '0')], ['tipo de emissão', ch.slice(34, 35), c.tpEmis]
      ];
      const erradas = pares.filter((p) => p[2] !== undefined && p[1] !== p[2]).map((p) => p[0]);
      if (erradas.length) falha('erro', 'A chave não bate com os dados da nota: ' + erradas.join(', ') + '.');
      else ok('A chave bate com UF, data, emitente, modelo, série, número e tipo de emissão da nota.');
    }
    // destinatario
    const doc = soDigitos(ctx.docFazenda);
    if (doc && soDigitos(c.emitente.doc) === doc) falha('erro', 'Esta nota foi emitida pela própria fazenda (nota de saída/venda). Só nota de compra, emitida pelo fornecedor, dá entrada no Galpão.');
    if (!doc) falha('aviso', 'Configure o documento (CPF ou CNPJ) da fazenda para conferir o destinatário da nota.');
    else if (soDigitos(c.destinatario.doc) === doc) ok('Destinatário é o documento da fazenda.');
    else falha('aviso', 'O destinatário da nota (' + (c.destinatario.doc || 'sem documento') + ') não é o documento da fazenda configurado. Confira se a nota é mesmo da fazenda.');
    // data
    const agora = ctx.agora ? new Date(ctx.agora).getTime() : Date.now(), em = Date.parse(c.dataEmissao);
    if (!Number.isFinite(em)) falha('erro', 'A data de emissão da nota está ausente ou inválida.');
    else if (em > agora + 5 * 60000) falha('erro', 'A data de emissão da nota está no futuro.');
    else ok('Data de emissão válida.');
    // itens e totais
    const t = c.totais;
    let itensOk = true;
    nota.itens.forEach((it) => {
      if (it.qCom === null || it.vUnCom === null || it.vProd === null) { itensOk = false; falha('erro', 'Item ' + it.nItem + ' (' + it.xProd + '): falta quantidade, preço ou valor.'); return; }
      if (Math.abs(it.qCom * it.vUnCom - it.vProd) > Math.max(0.01, it.vProd * 1e-6) + 1e-9) {
        itensOk = false; falha('erro', 'Item ' + it.nItem + ' (' + it.xProd + '): quantidade x preço (' + BRL(it.qCom * it.vUnCom) + ') não bate com o valor do item (' + BRL(it.vProd) + ').');
      }
    });
    if (itensOk) ok('Em todos os itens, quantidade x preço bate com o valor do item.');
    if (!t || t.vProd === null || t.vNF === null) falha('erro', 'A nota não traz os totais.');
    else {
      const soma = nota.itens.reduce((a, it) => a + (it.vProd || 0), 0);
      if (Math.abs(cent(soma) - cent(t.vProd)) > 1) falha('erro', 'A soma dos itens (' + BRL(soma) + ') não bate com o total dos produtos da nota (' + BRL(t.vProd) + ').');
      else ok('A soma dos itens bate com o total dos produtos.');
      // layout 4.00: vNF = vProd - vDesc - vICMSDeson + vST + vFCPST + vFrete + vSeg + vOutro + vII + vIPI + vIPIDevol
      const esperado = t.vProd - t.vDesc - t.vICMSDeson + t.vST + t.vFCPST + t.vFrete + t.vSeg + t.vOutro + t.vII + t.vIPI + t.vIPIDevol;
      if (Math.abs(cent(esperado) - cent(t.vNF)) > 1) falha('erro', 'O total da nota (' + BRL(t.vNF) + ') não bate com produtos, descontos, frete e impostos (' + BRL(esperado) + ').');
      else ok('O total da nota bate com produtos, descontos, frete e impostos.');
    }
    // protocolo
    const p = c.protocolo;
    if (!p) falha('aviso', 'Sem prova de autorização: o XML não traz o protocolo da SEFAZ (arquivo da nota sem o "protNFe").');
    else if (p.cStat !== '100') falha('aviso', 'O protocolo da SEFAZ não é de nota autorizada (código ' + (p.cStat || 'vazio') + ', o esperado é 100).');
    else if (p.chNFe !== ch) falha('erro', 'A chave do protocolo da SEFAZ é diferente da chave da nota.');
    else ok('Protocolo da SEFAZ presente: nota autorizada na emissão.');
    // ja lancada
    const lancadas = ctx.chavesLancadas || [];
    if ((lancadas.has ? lancadas.has(ch) : lancadas.includes(ch))) falha('erro', 'Esta nota já foi lançada no app.');
    else ok('Nota ainda não lançada.');
    if (c.versao && c.versao !== '4.00') falha('aviso', 'Versão do layout da nota é ' + c.versao + ' (o app foi feito para 4.00). Confira os valores.');
    r.push({ ok: false, nivel: 'aviso', fixo: true, mensagem: 'Cancelamento posterior só a SEFAZ confirma: o app só prova que a nota foi autorizada na emissão. Em caso de dúvida, consulte a chave no portal da NF-e.' });
    return r;
  }
  function aamm(dh) { const m = /^(\d{4})-(\d{2})/.exec(dh || ''); return m ? m[1].slice(2) + m[2] : undefined; }
  const temErro = (conferencias) => conferencias.some((x) => !x.ok && x.nivel === 'erro');

  // ---------- 4. unidadeDaNota ----------
  // Base: L (volume), kg (massa), un. Reconhece a unidade comercial (LT, KG...) e embalagens (GL, SC, BD, CX...) com o tamanho
  // lido do proprio texto ("GL 20L", "SC 60KG", "CX 12x1L"). Sem tamanho legivel: nao chuta -> perguntar ao usuario.
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const GRANDE = { L: ['L', 1], LT: ['L', 1], LTS: ['L', 1], LITRO: ['L', 1], LITROS: ['L', 1], ML: ['L', 0.001], KG: ['kg', 1], KGS: ['kg', 1], QUILO: ['kg', 1], G: ['kg', 0.001], GR: ['kg', 0.001], T: ['kg', 1000], TON: ['kg', 1000] };
  const SIMPLES = { UN: 1, UND: 1, UNID: 1, UNIDADE: 1, PC: 1, PCA: 1, PECA: 1, PCS: 1 };
  const EMBALAGENS = ['GL', 'GAL', 'GALAO', 'BD', 'BB', 'BOMBONA', 'SC', 'SACO', 'SC60', 'CX', 'CAIXA', 'FR', 'FRASCO', 'TB', 'TAMBOR', 'BG', 'BAG', 'PT', 'PCT', 'PACOTE', 'LA', 'LATA', 'GR'];
  const UNIDADE_RE = '(LITROS?|LTS?|L|ML|KGS?|QUILOS?|GR|G|TON|T)';
  const fmtN = (n) => String(Math.round(n * 1e6) / 1e6).replace('.', ',');
  const naoSei = (uCom, motivo) => ({ reconhecida: false, uCom, perguntar: true, motivo, mensagem: 'Não reconheci a unidade "' + uCom + '": perguntar ao usuário quanto vem em cada unidade.' });
  function monta(uCom, qtdPor, vezes, base, fatorUnidade, opc) {
    const fator = qtdPor * vezes * fatorUnidade; // quanto da unidade base vem em 1 unidade da nota
    const medidas = (opc && opc.medidas) || [];
    const grand = base === 'L' ? 'Volume' : base === 'kg' ? 'Massa' : 'Unidade';
    const m = medidas.find((x) => x.tipo === 'Quantidade' && x.situacao !== 'Inativa' && x.grandeza === grand && Math.abs(x.fator - fator) < 1e-9);
    const texto = (qCom) => { const q = Number(qCom), tot = Math.round(q * fator * 1e6) / 1e6; return fmtN(q) + ' ' + uCom + (fator === 1 ? '' : ' x ' + fmtN(fator) + ' ' + base) + ' = ' + fmtN(tot) + ' ' + base; };
    return { reconhecida: true, perguntar: false, uCom, unidadeBase: base, fator, siglaApp: m ? m.sigla : null, texto, converter: (qCom) => Math.round(Number(qCom) * fator * 1e6) / 1e6, precoPorBase: (vUn) => vUn / fator };
  }
  function unidadeDaNota(uCom, xProd, opc) {
    const u = semAcento(uCom).trim().replace(/\s+/g, ' ');
    if (!u) return naoSei(uCom || '', 'sem unidade');
    const xp = semAcento(xProd);
    const [primeira, ...resto] = u.split(' ');
    const emU = resto.join(' ');
    // 1) unidade simples (LT, KG, UN...), sem embalagem
    if (!resto.length && GRANDE[primeira]) return monta(uCom.trim(), 1, 1, GRANDE[primeira][0], GRANDE[primeira][1], opc);
    if (!resto.length && SIMPLES[primeira]) return monta(uCom.trim(), 1, 1, 'un', 1, opc);
    // 2) embalagem: tamanho no proprio uCom ("GL 20L", "SC 60KG", "CX 12X1L") ou no xProd
    const emb = EMBALAGENS.includes(primeira.replace(/\d+.*$/, '')) || /^(GL|SC|BD|CX|BB|FR|GAL)\d/.test(primeira);
    if (!emb && !GRANDE[primeira] && !SIMPLES[primeira]) return naoSei(uCom, 'unidade desconhecida');
    const texto = (u + ' | ' + xp).replace(/,/g, '.');
    const multi = new RegExp('(\\d+)\\s*X\\s*(\\d+(?:\\.\\d+)?)\\s*' + UNIDADE_RE + '(?![A-Z])').exec(texto);
    const so = new RegExp('(\\d+(?:\\.\\d+)?)\\s*' + UNIDADE_RE + '(?![A-Z])').exec(texto);
    // tamanho dito na propria unidade tem prioridade sobre o do nome do produto
    const doU = new RegExp('(\\d+(?:\\.\\d+)?)\\s*' + UNIDADE_RE + '(?![A-Z])').exec(u.replace(/,/g, '.'));
    const doUMulti = new RegExp('(\\d+)\\s*X\\s*(\\d+(?:\\.\\d+)?)\\s*' + UNIDADE_RE + '(?![A-Z])').exec(u.replace(/,/g, '.'));
    const mm = doUMulti || (doU ? null : multi);
    if (mm) { const g = GRANDE[mm[3]]; return g ? monta(uCom.trim(), Number(mm[2]), Number(mm[1]), g[0], g[1], opc) : naoSei(uCom, 'tamanho ilegível'); }
    const s1 = doU || so;
    if (s1) { const g = GRANDE[s1[2]]; return g ? monta(uCom.trim(), Number(s1[1]), 1, g[0], g[1], opc) : naoSei(uCom, 'tamanho ilegível'); }
    return naoSei(uCom, 'embalagem sem tamanho' + (emU ? '' : ''));
  }

  // ---------- 5. sugerirProduto ----------
  // codigos: [{emitente_doc, cProd (ou codigo), id_produto}], produtos: [{id_produto, nome, gtin?}]. So SUGERE; quem confirma e o usuario.
  const chaveNome = (t) => String(t === null || t === undefined ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '');
  const palavras = (t) => new Set(String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2));
  function sugerirProduto(item, produtos, codigos, emitenteDoc) {
    const doc = soDigitos(emitenteDoc || item.emitenteDoc), lista = produtos || [];
    const existe = (id) => lista.find((p) => p.id_produto === id);
    const visto = (codigos || []).find((c) => soDigitos(c.emitente_doc) === doc && String(c.cProd !== undefined ? c.cProd : c.codigo) === String(item.cProd) && existe(c.id_produto));
    if (visto) return { origem: 'codigo', id_produto: visto.id_produto, confianca: 1, texto: 'Já comprado deste fornecedor com este código.' };
    if (item.gtin) {
      const g = lista.find((p) => p.gtin && String(p.gtin) === String(item.gtin));
      if (g) return { origem: 'gtin', id_produto: g.id_produto, confianca: 0.95, texto: 'Mesmo código de barras (GTIN).' };
    }
    const kn = chaveNome(item.xProd), pa = palavras(item.xProd);
    let melhor = null;
    lista.forEach((p) => {
      const kp = chaveNome(p.nome); if (!kp || !kn) return;
      let nota = 0;
      if (kp === kn) nota = 0.9;
      else if (kn.includes(kp) || kp.includes(kn)) nota = 0.75;
      else { const pb = palavras(p.nome); if (pb.size && pa.size) { let comum = 0; pb.forEach((w) => { if (pa.has(w)) comum++; }); const j = comum / Math.max(pb.size, pa.size); if (j >= 0.5) nota = 0.4 + j * 0.3; } }
      if (nota && (!melhor || nota > melhor.confianca)) melhor = { origem: 'nome', id_produto: p.id_produto, confianca: Math.round(nota * 100) / 100, texto: 'Nome parecido: sugestão, confira antes de aceitar.' };
    });
    return melhor || { origem: 'novo', id_produto: null, confianca: 0, texto: 'Produto novo: cadastrar.' };
  }

  const NFe = { lerNFe, validarNFe, temErro, unidadeDaNota, sugerirProduto, dvChave, lerXml };
  if (typeof module !== 'undefined' && module.exports) module.exports = NFe;
  else raiz.NFe = NFe;
})(typeof window !== 'undefined' ? window : this);
