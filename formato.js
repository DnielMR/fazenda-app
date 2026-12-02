// Formatador unico de numeros (0.0.24, D-081): formato brasileiro COM ponto de milhar e virgula decimal (2.000; 1.000,5 ha).
// So para MOSTRAR. Campos de digitar usam Formato.campo (sem milhar, para o texto continuar sendo lido como numero).
// Nao depende do idioma do aparelho (sem toLocaleString); roda no Node (testes/app/formato.test.js) e no navegador (window.Formato).
(function (raiz) {
  'use strict';
  const vazio = (v) => v === null || v === undefined || v === '' || !isFinite(Number(v));
  // num(n, casas): arredonda em `casas` (padrao 6), tira zeros do fim, milhar com ponto, decimal com virgula. Vazio/invalido -> ''
  function num(n, casas) {
    if (vazio(n)) return '';
    const c = casas === undefined ? 6 : casas, f = Math.pow(10, c);
    let x = Math.round(Number(n) * f) / f;
    if (Object.is(x, -0)) x = 0;
    const neg = x < 0; x = Math.abs(x);
    const p = x.toFixed(c).split('.');
    const inteiro = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const dec = (p[1] || '').replace(/0+$/, '');
    return (neg ? '-' : '') + inteiro + (dec ? ',' + dec : '');
  }
  const ha = (n) => (vazio(n) ? '' : num(n) + ' ha');
  // Para preencher campo de digitar: virgula decimal, sem milhar
  function campo(n) {
    if (vazio(n)) return '';
    return String(Math.round(Number(n) * 1e6) / 1e6).replace('.', ',');
  }
  // Dinheiro: sempre 2 casas, milhar com ponto (R$ 1.234,50)
  function moeda(n) {
    if (vazio(n)) return '';
    const x = Math.round(Number(n) * 100) / 100, p = Math.abs(x).toFixed(2).split('.');
    return (x < 0 ? '-' : '') + 'R$ ' + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + p[1];
  }
  const Formato = { num, ha, campo, moeda };
  raiz.Formato = Formato;
  if (typeof module !== 'undefined' && module.exports) module.exports = Formato;
})(typeof window !== 'undefined' ? window : globalThis);
