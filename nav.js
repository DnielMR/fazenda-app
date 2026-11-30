// Navegacao por tela (L0, 0.0.15): uma tela visivel por vez, escolhida pelo endereco (#/talhoes etc.); F5 volta na mesma tela.
// Nao muda regra nem comando: so mostra/esconde as telas que o index.html ja traz. Tambem preenche a tela Inicio.
(function (raiz) {
  'use strict';
  const ROTAS = ['inicio', 'fichas', 'safras', 'aplicar', 'galpao', 'mais', 'talhoes', 'produtos', 'sementes', 'cultivares', 'medidas', 'importar', 'banco', 'historico', 'consulta'];
  const NA_BARRA = ['inicio', 'fichas', 'aplicar', 'galpao', 'mais'];
  // telas ainda nao feitas: aparecem como "Em breve" (a rota existe, mas o index.html so mostra o aviso)
  const BREVES = { aplicar: 1, galpao: 1 };

  function rotaAtual() {
    const r = String(location.hash || '').replace(/^#\/?/, '').split(/[/?]/)[0];
    return ROTAS.indexOf(r) >= 0 ? r : 'inicio';
  }
  function mostrar() {
    const r = rotaAtual();
    document.querySelectorAll('.tela').forEach((t) => { t.hidden = t.getAttribute('data-tela') !== r; });
    const marca = (a) => {
      const alvo = a.getAttribute('data-rota');
      const ativo = a.closest('.barra') ? (alvo === r || (alvo === 'mais' && NA_BARRA.indexOf(r) < 0)) : alvo === r;
      if (ativo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    };
    document.querySelectorAll('[data-rota]').forEach(marca);
    const h = document.querySelector('.tela[data-tela="' + r + '"] h1');
    document.title = (h ? h.textContent + ' - ' : '') + 'Gestão Agrícola ' + ((raiz.APP_CONFIG || {}).VERSAO || '');
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', mostrar);

  const dataBR = (q) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(q || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : String(q || ''); };
  const $ = (id) => document.getElementById(id);
  const mil = (n) => Number(n || 0).toLocaleString('pt-BR');

  // Chamado pelo app.js sempre que o banco muda: tabelas = [{nome, linhas}], chamar = chamada ao worker
  async function atualizar(chamar, tabelas) {
    const n = (nome) => { const t = (tabelas || []).find((x) => x.nome === nome); return t ? t.linhas : 0; };
    $('nTalhoes').textContent = mil(n('areas')); $('nProdutos').textContent = mil(n('produtos')); $('nMedidas').textContent = mil(n('medidas'));
    const f = $('faixaCopia');
    try {
      const cs = (await chamar('copias')) || [];
      const ultima = cs.map((c) => String(c.quando || '')).sort().pop();
      f.textContent = ultima ? 'Última cópia de segurança: ' + dataBR(ultima) : 'Ainda não há cópia de segurança. O app guarda 1 por dia, na primeira gravação do dia.';
      f.className = 'faixa' + (ultima ? '' : ' aviso');
    } catch (e) { f.textContent = 'Cópia de segurança: não consegui ler.'; f.className = 'faixa aviso'; }
  }

  raiz.Nav = { atualizar, mostrar, rotaAtual, BREVES };
  mostrar();
})(window);
