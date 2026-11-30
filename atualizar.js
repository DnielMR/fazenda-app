// Atualizacao central das telas (0.0.22, D-079): depois de gravar em qualquer tela, as OUTRAS telas se recarregam do banco
// quando a pessoa entra nelas (troca de rota). A tela que a pessoa esta usando NAO e mexida (nao pisca, nao perde o que esta digitando).
//   const a = Atualizador.criar({ rota: carregadorDaRota, ... })   carregadorDaRota() -> recarrega aquela tela do banco
//   a.gravou(rotaAtual)   chamado por Tela.gravar depois de gravar com sucesso: a versao do banco sobe
//   a.entrou(rota)        chamado a cada troca de rota: recarrega a tela se ela esta com dado de antes da ultima gravacao
//   a.tudoAtual()         chamado quando o app inteiro foi recarregado (mostrarTabelas)
// Roda tambem no Node (module.exports), como tela.js.
(function (raiz) {
  'use strict';
  function criar(carregadores, aoErro) {
    let versao = 0;
    const visto = {}; // rota -> versao do banco que a tela ja mostra
    function entrou(rota) {
      const f = carregadores[rota];
      if (!f || (visto[rota] || 0) === versao) return Promise.resolve(false);
      visto[rota] = versao;
      return Promise.resolve().then(f).then(() => true, (e) => { visto[rota] = -1; if (aoErro) aoErro(e); return false; });
    }
    return {
      gravou() { versao++; },
      entrou,
      tudoAtual() { Object.keys(carregadores).forEach((r) => { visto[r] = versao; }); },
      versao: () => versao
    };
  }
  const Atualizador = { criar };
  raiz.Atualizador = Atualizador;
  if (typeof module !== 'undefined' && module.exports) module.exports = Atualizador;
})(typeof window !== 'undefined' ? window : globalThis);
