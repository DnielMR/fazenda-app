// Sincronizacao automatica do banco com o Google Drive (0.0.25, D-082). Sem botoes no dia a dia:
//  - ao abrir (com acesso valido) compara o fazenda.db do Drive com o deste aparelho e decide sozinho (decidir, funcao pura);
//  - depois de cada gravacao envia sozinho (espera ~5 s para juntar gravacoes seguidas; uma de cada vez);
//  - antes de enviar confere se o Drive mudou (outro aparelho): se mudou e aqui tambem, e CONFLITO e a pessoa escolhe;
//  - sem internet ou com o acesso vencido (dura ~1 h) fica "pendente" e envia ao voltar / ao reconectar.
// Nada se apaga sem copia: antes de trazer do Drive, copia de seguranca local (D-068); no conflito, o banco que perde vira copia.
// Escopo continua drive.file. Roda tambem no Node (module.exports) para os testes, com fetch falso.
(function (raiz) {
  'use strict';
  const API = 'https://www.googleapis.com/drive/v3/files';
  const UP = 'https://www.googleapis.com/upload/drive/v3/files';
  const CAMPOS = 'id,name,modifiedTime,version,md5Checksum,size';
  const ESPERA_MS = 5000; // junta gravacoes seguidas num envio so

  // "Impressao digital" do arquivo no Drive: muda quando o conteudo muda
  const assinatura = (m) => (m ? String(m.md5Checksum || (m.version !== undefined && m.version !== null ? 'v' + m.version : m.modifiedTime || '')) : '');
  const resumoMeta = (m) => (m ? { id: m.id, assinatura: assinatura(m), modificado: m.modifiedTime || null } : null);

  // ---------- Decisao (funcao pura) ----------
  // e = { acesso: 'ok'|'vencido'|'nunca', online: bool, ultima: {id, assinatura}|null (Drive na ultima sincronizacao),
  //       pendente: bool (mudanca local nao enviada), aparelhoVazio: bool }
  // meta = undefined (Drive ainda nao consultado) | null (Drive sem o arquivo) | {id, md5Checksum, version, modifiedTime}
  // Devolve: 'desligado' | 'reconectar' | 'sem-internet' | 'consultar' | 'enviar' | 'trazer' | 'conflito' | 'nada'
  function decidir(e, meta) {
    if (e.acesso === 'nunca') return 'desligado';
    if (e.acesso !== 'ok') return 'reconectar';
    if (!e.online) return 'sem-internet';
    if (meta === undefined) return 'consultar';
    if (meta === null) return e.aparelhoVazio ? 'nada' : 'enviar';                // (e) Drive sem arquivo -> envia
    if (e.aparelhoVazio) return 'trazer';                                          // (f) aparelho vazio -> traz
    const driveMudou = !e.ultima || e.ultima.id !== meta.id || e.ultima.assinatura !== assinatura(meta);
    const aqui = !!e.pendente || !e.ultima; // nunca sincronizou e tem dados: conta como mudado aqui (nao sobrescreve as cegas)
    if (driveMudou && aqui) return 'conflito';                                     // (d)
    if (driveMudou) return 'trazer';                                               // (a)
    if (aqui) return 'enviar';                                                     // (b)
    return 'nada';                                                                 // (c)
  }

  // ---------- Textos (portugues simples) ----------
  const p2 = (n) => String(n).padStart(2, '0');
  const hora = (d) => { const x = new Date(d); return isNaN(x) ? '' : p2(x.getHours()) + ':' + p2(x.getMinutes()); };
  const diaHora = (d) => { const x = new Date(d); return isNaN(x) ? '' : p2(x.getDate()) + '/' + p2(x.getMonth() + 1) + ' às ' + hora(x); };
  // s = situacao do sincronizador
  function textoSituacao(s) {
    switch (s.tipo) {
      case 'sincronizado': return s.ultimaSinc ? 'Sincronizado às ' + hora(s.ultimaSinc) : 'Sincronizado';
      case 'esperando': return 'Enviando em instantes...';
      case 'verificando': return 'Conferindo o Drive...';
      case 'enviando': return 'Enviando...';
      case 'recebendo': return 'Trazendo do Drive...';
      case 'sem-internet': return s.pendente ? 'Pendente: sem internet' : 'Sem internet';
      case 'reconectar': return 'Reconectar ao Google';
      case 'conflito': return 'Escolha qual banco manter';
      case 'erro': return s.pendente ? 'Pendente: o Drive não respondeu' : 'O Drive não respondeu';
      case 'atualizar': return 'Atualize o app (Ctrl+F5): o banco do Drive é de versão mais nova';
      case 'desligado': return 'Drive não conectado';
      default: return 'Drive';
    }
  }
  // As duas opcoes do conflito, para a tela
  function textoConflito(c) {
    return {
      aparelho: 'O deste aparelho' + (c.localEm ? ', alterado às ' + diaHora(c.localEm) : ' (com alterações ainda não enviadas)'),
      drive: 'O do Drive' + (c.driveEm ? ', alterado às ' + diaHora(c.driveEm) : '')
    };
  }

  // ---------- Cliente do Drive (fetch injetado: no teste e falso) ----------
  // o = { fetch, token: async () => texto, pasta: 'Gestao Agricola', arquivo: 'fazenda.db' }
  function clienteDrive(o) {
    let pastaId = null;
    async function pedir(url, opc) {
      const t = await o.token();
      let r;
      try {
        r = await o.fetch(url, Object.assign({}, opc, { headers: Object.assign({ Authorization: 'Bearer ' + t }, (opc && opc.headers) || {}) }));
      } catch (e) { const x = new Error('Sem internet: não consegui falar com o Google Drive.'); x.codigo = 'SEM_INTERNET'; throw x; }
      if (!r.ok) {
        let det = ''; try { det = (await r.json()).error.message; } catch (e) { /* sem corpo */ }
        const x = new Error('Drive respondeu ' + r.status + (det ? ': ' + det : '')); x.status = r.status; x.codigo = r.status === 401 ? 'ACESSO' : 'DRIVE';
        throw x;
      }
      return r;
    }
    async function achar(nome, paiId) {
      const q = "name='" + nome.replace(/'/g, "\\'") + "' and trashed=false" + (paiId ? " and '" + paiId + "' in parents" : " and mimeType='application/vnd.google-apps.folder'");
      const r = await pedir(API + '?fields=' + encodeURIComponent('files(' + CAMPOS + ')') + '&q=' + encodeURIComponent(q));
      return (await r.json()).files[0] || null;
    }
    async function pasta() {
      if (pastaId) return pastaId;
      let f = await achar(o.pasta, null);
      if (!f) {
        const r = await pedir(API + '?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: o.pasta, mimeType: 'application/vnd.google-apps.folder' }) });
        f = await r.json();
      }
      return (pastaId = f.id);
    }
    // existente = metadados do arquivo (PATCH) ou null (cria). Devolve os metadados novos.
    async function subirArquivo(nome, bytes, existente) {
      if (existente) return (await pedir(UP + '/' + existente.id + '?uploadType=media&fields=' + CAMPOS, { method: 'PATCH', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })).json();
      const pai = await pasta(), lim = 'fazenda' + Date.now();
      const corpo = new Blob(['--' + lim + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name: nome, parents: [pai] }) + '\r\n',
        '--' + lim + '\r\nContent-Type: application/octet-stream\r\n\r\n', bytes, '\r\n--' + lim + '--']);
      return (await pedir(UP + '?uploadType=multipart&fields=' + CAMPOS, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + lim }, body: corpo })).json();
    }
    return {
      meta: async () => achar(o.arquivo, await pasta()),
      baixar: async (id) => (await pedir(API + '/' + id + '?alt=media')).arrayBuffer(),
      subir: (bytes, meta) => subirArquivo(o.arquivo, bytes, meta),
      // Copia DENTRO do Drive (o banco do Drive que perdeu no conflito fica guardado com outro nome)
      copiar: async (id, nome) => (await pedir(API + '/' + id + '/copy?fields=id,name', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nome, parents: [await pasta()] }) })).json(),
      enviarArquivo: async (nome, bytes) => subirArquivo(nome, bytes, await achar(nome, await pasta())),
      baixarArquivo: async (nome) => { const m = await achar(nome, await pasta()); if (!m) throw new Error('O arquivo ' + nome + ' ainda não existe no Drive.'); return (await pedir(API + '/' + m.id + '?alt=media')).arrayBuffer(); }
    };
  }

  // ---------- Sincronizador ----------
  // o = { drive (clienteDrive), banco: { exportar(), importar(bytes), vazio(), copia(motivo, origem 'trazer'|'conflito') },
  //       guardar: { ler(), gravar(obj) } (localStorage no app), acesso: () => 'ok'|'vencido'|'nunca', online: () => bool,
  //       agora: () => Date, timer: { por(fn, ms), tirar(h) }, aoMudar(situacao), espera (ms) }
  function criar(o) {
    const timer = o.timer || { por: (f, ms) => setTimeout(f, ms), tirar: (h) => clearTimeout(h) };
    const agora = () => (o.agora ? o.agora() : new Date());
    const espera = o.espera === undefined ? ESPERA_MS : o.espera;
    let reg = Object.assign({ ultima: null, pendente: false, mudouEm: null, ultimaSinc: null }, (o.guardar && o.guardar.ler()) || {});
    let situacao = { tipo: 'desligado' }, conflito = null, correndo = null, deNovo = false, h = null, mudancas = 0;
    const salvar = () => { if (o.guardar) o.guardar.gravar(reg); };
    function marcar(tipo, extra) {
      situacao = Object.assign({ tipo, pendente: reg.pendente, ultimaSinc: reg.ultimaSinc }, extra || {});
      situacao.texto = textoSituacao(situacao);
      if (o.aoMudar) o.aoMudar(situacao);
    }
    const estado = async () => ({ acesso: o.acesso(), online: o.online(), ultima: reg.ultima, pendente: reg.pendente, aparelhoVazio: await o.banco.vazio() });
    function sincronizou(meta) { reg.ultima = resumoMeta(meta); reg.ultimaSinc = agora().toISOString(); salvar(); }

    // Revisao 0.0.25 (achados 1 e 2): o contador de mudancas e lido ANTES de olhar o banco e o Drive; se qualquer gravacao
    // comecar ou terminar enquanto se espera o Drive, a decisao e refeita (nunca importa por cima de gravacao nova), e o
    // Drive e consultado de novo logo antes de enviar (outro aparelho enviou nesse meio -> refaz a decisao: conflito).
    const mudouDrive = (a, b) => (a ? a.id : null) !== (b ? b.id : null) || assinatura(a) !== assinatura(b);
    async function umaVez() {
      const n0 = mudancas;
      const e = await estado();
      let acao = decidir(e, undefined);
      if (acao !== 'consultar') { marcar(acao); return acao; }
      if (conflito) { marcar('conflito'); return 'conflito'; } // espera a escolha da pessoa
      marcar('verificando');
      const meta = await o.drive.meta();
      if (n0 !== mudancas) { deNovo = true; return 'adiado'; } // gravou aqui durante a consulta: decide de novo com o estado novo
      acao = decidir(e, meta);
      if (acao === 'trazer' && gravando) { retomar = true; marcar('esperando'); return 'adiado'; } // gravacao no meio: tenta quando ela acabar
      if (acao === 'enviar') {
        marcar('enviando');
        const bytes = await o.banco.exportar();
        const agoraDrive = await o.drive.meta(); // o Drive nao trava o arquivo (sem If-Match): confere de novo logo antes do envio
        if (mudouDrive(meta, agoraDrive)) { deNovo = true; return 'adiado'; }
        const nova = await o.drive.subir(bytes, meta);
        if (n0 === mudancas) reg.pendente = false; // gravou mais algo durante o envio: continua pendente e envia de novo
        sincronizou(nova);
        if (reg.pendente) deNovo = true;
      } else if (acao === 'trazer') {
        if (recusada && recusada === assinatura(meta)) { marcar('atualizar', { erro: recusadaMsg }); return 'atualizar'; } // D-084: ja recusado nesta abertura (sem copia de novo)
        marcar('recebendo');
        await o.banco.copia('trazer o banco do Drive (alterado em outro aparelho)', 'trazer');
        const bytes = await o.drive.baixar(meta.id);
        if (n0 !== mudancas || gravando) { if (gravando) { retomar = true; marcar('esperando'); } else deNovo = true; return 'adiado'; } // gravou aqui enquanto baixava: decide de novo (vira conflito)
        try { await o.banco.importar(bytes); } // nenhum await entre a conferencia acima e o pedido de importar
        catch (e) { if (versaoNova(e)) { recusada = assinatura(meta); recusadaMsg = String(e.message || e); } throw e; }
        reg.pendente = false; sincronizou(meta);
      } else if (acao === 'conflito') {
        await o.banco.copia('conflito com o Drive: banco deste aparelho', 'conflito');
        conflito = { meta, localEm: reg.mudouEm, driveEm: meta.modifiedTime || null, mudancas: n0 };
        marcar('conflito', { conflito: textoConflito(conflito) });
        return 'conflito';
      } else if (acao === 'nada' && !reg.ultimaSinc) { reg.ultimaSinc = agora().toISOString(); salvar(); }
      marcar('sincronizado');
      return acao;
    }
    // D-084: banco do Drive gravado por app mais novo -> o worker recusa (nada gravado). Nao envia nada por cima: so avisa.
    let recusada = null, recusadaMsg = null;
    const versaoNova = (e) => /versão mais nova do app/.test(String((e && e.message) || e));
    function falhou(e) {
      if (versaoNova(e)) marcar('atualizar', { erro: String(e.message || e) });
      else if (e && e.codigo === 'SEM_INTERNET') marcar('sem-internet');
      else if (e && e.codigo === 'ACESSO') marcar('reconectar');
      else marcar('erro', { erro: String((e && e.message) || e) });
    }
    // Uma sincronizacao de cada vez: pedido durante outra -> roda de novo no fim
    function sincronizar() {
      timer.tirar(h); h = null;
      if (correndo) { deNovo = true; return correndo; }
      correndo = (async () => {
        let r;
        try { do { deNovo = false; r = await umaVez(); } while (deNovo && !conflito); }
        catch (e) { falhou(e); r = 'falhou'; }
        finally { correndo = null; }
        return r;
      })();
      return correndo;
    }
    // Chamado ANTES de gravar (executarComandos): uma sincronizacao em andamento nao traz o Drive por cima desta gravacao
    // acabouGravar: chamado SEMPRE no fim (deu certo ou nao); se uma sincronizacao esperou por ela, roda de novo
    let gravando = 0, retomar = false;
    function vaiGravar() { mudancas++; gravando++; }
    function acabouGravar() {
      gravando = Math.max(0, gravando - 1);
      if (!gravando && retomar) { retomar = false; timer.tirar(h); h = timer.por(() => { h = null; sincronizar(); }, espera); }
    }
    // Chamado depois de cada gravacao/importacao/restauracao que deu certo
    function mudou() {
      mudancas++; reg.pendente = true; reg.mudouEm = agora().toISOString(); salvar();
      const pre = decidir({ acesso: o.acesso(), online: o.online() }, undefined);
      if (pre !== 'consultar') { marcar(pre); return; }
      if (conflito) { marcar('conflito', { conflito: textoConflito(conflito) }); return; }
      marcar('esperando');
      timer.tirar(h); h = timer.por(() => { h = null; sincronizar(); }, espera);
    }
    // Resposta do conflito: 'aparelho' ou 'drive'. O que perde vira copia (nada se apaga).
    // forcado (botoes do bloco Avancado): faz a troca mesmo sem conflito, com as mesmas copias antes
    async function escolher(qual, forcado) {
      if (!conflito && !forcado) return null;
      const anterior = conflito, c = conflito || { mudancas: -1 };
      try {
        const meta = await o.drive.meta(); // o mais novo do Drive (pode ter mudado de novo)
        if (qual === 'aparelho') {
          if (meta) await o.drive.copiar(meta.id, 'fazenda_guardado_do_drive_' + agora().toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.db');
          marcar('enviando');
          const n = mudancas, nova = await o.drive.subir(await o.banco.exportar(), meta);
          if (n === mudancas) reg.pendente = false;
          sincronizou(nova);
        } else {
          if (mudancas !== c.mudancas) await o.banco.copia('conflito com o Drive: banco deste aparelho (mudou depois do aviso)', 'conflito');
          if (!meta) throw new Error('O banco do Drive não está mais lá; nada foi trocado.');
          marcar('recebendo');
          await o.banco.importar(await o.drive.baixar(meta.id));
          reg.pendente = false; sincronizou(meta);
        }
        conflito = null;
        marcar('sincronizado');
        if (reg.pendente) return sincronizar().then(() => qual);
        return qual;
      } catch (e) { conflito = anterior; falhou(e); if (conflito) marcar('conflito', { conflito: textoConflito(conflito) }); throw e; }
    }
    // Esquecer o vinculo (botao Sair): o proximo login compara do zero (vira conflito se os dois tiverem dados)
    function esquecer() {
      conflito = null; reg = { ultima: null, pendente: reg.pendente, mudouEm: reg.mudouEm, ultimaSinc: null }; salvar();
      const pre = decidir({ acesso: o.acesso(), online: o.online() }, undefined);
      marcar(pre === 'consultar' ? 'desligado' : pre);
    }
    return {
      sincronizar, mudou, vaiGravar, acabouGravar, esquecer,
      escolher: (qual) => escolher(qual),
      forcar: (qual) => escolher(qual, true),
      situacao: () => situacao,
      registro: () => Object.assign({}, reg),
      conflito: () => (conflito ? textoConflito(conflito) : null),
      // atualiza o indicador sem consultar o Drive (ex.: acesso venceu, internet caiu)
      conferir: () => { const pre = decidir({ acesso: o.acesso(), online: o.online() }, undefined); if (pre !== 'consultar') marcar(pre); else if (conflito) marcar('conflito', { conflito: textoConflito(conflito) }); return pre; }
    };
  }

  const Sincronizar = { decidir, assinatura, textoSituacao, textoConflito, clienteDrive, criar, ESPERA_MS };
  raiz.Sincronizar = Sincronizar;
  if (typeof module !== 'undefined' && module.exports) module.exports = Sincronizar;
})(typeof window !== 'undefined' ? window : globalThis);
