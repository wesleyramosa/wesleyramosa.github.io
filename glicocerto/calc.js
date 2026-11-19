// Cálculos de dose e classificação de glicemia (UMD: navegador e servidor).
// Fórmulas iguais às da planilha: dose carbo = carbo / razão; correção = (glicose - alvo) / sensibilidade.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const CONFIG_PADRAO = {
    razaoCarbo: 12,      // 1 U para cada X g de carboidrato
    sensibilidade: 20,   // 1 U baixa X mg/dL
    alvo: 100,           // glicose alvo da correção
    faixaMin: 70,        // abaixo = hipoglicemia
    faixaMax: 180,       // acima = alta
    muitoAlta: 250,      // acima = muito alta
    correcaoNegativa: false, // false = abaixo do alvo a correção fica 0 (regra da planilha)
    basalNome: 'Basaglar',   // insulina lenta, 1x ao dia
    basalDose: 40,
    basalHora: '',
    nome: 'Anna'
  };

  const REFEICOES = ['Café da manhã', 'Lanche da manhã', 'Almoço', 'Lanche da tarde', 'Jantar', 'Ceia', 'Outro'];

  const r2 = n => Math.round(n * 100) / 100;
  const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);

  // Calcula as doses de um registro a partir de carbo e glicose.
  function doses(carbo, glicose, cfg) {
    cfg = Object.assign({}, CONFIG_PADRAO, cfg);
    const c = num(carbo), g = num(glicose);
    const doseCarbo = c === null ? null : r2(c / cfg.razaoCarbo);
    let doseCorrecao = g === null ? null : r2((g - cfg.alvo) / cfg.sensibilidade);
    if (doseCorrecao !== null && doseCorrecao < 0 && !cfg.correcaoNegativa) doseCorrecao = 0;
    let doseTotal = null;
    if (doseCarbo !== null && doseCorrecao !== null) doseTotal = r2(doseCarbo + doseCorrecao);
    else if (doseCarbo !== null) doseTotal = doseCarbo;
    else if (doseCorrecao !== null) doseTotal = doseCorrecao;
    return { doseCarbo, doseCorrecao, doseTotal };
  }

  // Faixa da glicose: hipo | alvo | alta | muito-alta
  function faixa(glicose, cfg) {
    cfg = Object.assign({}, CONFIG_PADRAO, cfg);
    const g = num(glicose);
    if (g === null) return null;
    if (g < cfg.faixaMin) return 'hipo';
    if (g <= cfg.faixaMax) return 'alvo';
    if (g <= cfg.muitoAlta) return 'alta';
    return 'muito-alta';
  }

  const FAIXAS = {
    'hipo': { rotulo: 'Hipoglicemia', icone: '▼' },
    'alvo': { rotulo: 'No alvo', icone: '✓' },
    'alta': { rotulo: 'Alta', icone: '▲' },
    'muito-alta': { rotulo: 'Muito alta', icone: '▲▲' }
  };

  // Resumo estatístico de uma lista de registros.
  function resumo(regs, cfg) {
    const gl = regs.map(r => num(r.glicose)).filter(v => v !== null);
    const cont = { hipo: 0, alvo: 0, alta: 0, 'muito-alta': 0 };
    gl.forEach(g => cont[faixa(g, cfg)]++);
    const soma = a => a.reduce((s, v) => s + v, 0);
    const media = gl.length ? soma(gl) / gl.length : null;
    const dp = gl.length > 1 ? Math.sqrt(soma(gl.map(g => (g - media) ** 2)) / (gl.length - 1)) : null;
    const insulina = soma(regs.map(r => Math.max(0, num(r.doseTotal) ?? num(r.doseCarbo) ?? 0)));
    const carbo = soma(regs.map(r => num(r.carbo)).filter(v => v !== null));
    const dias = new Set(regs.map(r => r.data)).size;
    return {
      medicoes: gl.length, registros: regs.length, dias,
      media: media === null ? null : Math.round(media),
      desvio: dp === null ? null : Math.round(dp),
      min: gl.length ? Math.min(...gl) : null,
      max: gl.length ? Math.max(...gl) : null,
      noAlvoPct: gl.length ? Math.round(cont.alvo / gl.length * 100) : null,
      contagem: cont,
      insulinaTotal: r2(insulina),
      insulinaDia: dias ? r2(insulina / dias) : null,
      carboTotal: r2(carbo),
      carboDia: dias ? r2(carbo / dias) : null
    };
  }

  // ---------- Contagem de carboidratos pela tabela de alimentos ----------
  // A IA/pessoa só escreve "40g pão, 25ml leite"; a conta é sempre quantidade × carbo100 / 100.
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Encontra o alimento cujo apelido (ou nome) mais longo aparece no texto, como palavra inteira.
  // Pratos preparados: o carbo depende da receita, então "torta de frango" NÃO pode virar "frango".
  const PRATOS = ['sopa', 'torta', 'almondega', 'almondegas', 'fricasse', 'bolo', 'lasanha', 'pizza', 'empada', 'coxinha', 'pastel',
    'panqueca', 'escondidinho', 'farofa', 'pure', 'vitamina', 'suco', 'risoto', 'nhoque', 'macarrao', 'sanduiche', 'lanche', 'mingau', 'pudim', 'doce'];

  // Singular palavra a palavra, para "pães"/"ovos"/"fatias" baterem com "pão"/"ovo"/"fatia".
  const singular = s => s.split(' ').map(w => w.length < 4 ? w : w.replace(/(a|o)es$/, 'ao').replace(/ns$/, 'm').replace(/([aeiou])s$/, '$1')).join(' ');
  const limpo = s => singular(norm(s).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim());

  function acharAlimento(nome, alimentos) {
    const n = ' ' + limpo(nome) + ' ';
    let melhor = null, apelido = '';
    for (const a of alimentos || []) {
      for (const ap of [a.nome, ...(a.apelidos || [])]) {
        const x = limpo(ap);
        if (x && x.length > apelido.length && new RegExp(' ' + escRe(x) + ' ').test(n)) { melhor = a; apelido = x; }
      }
    }
    // Texto fala de um prato que o apelido encontrado não cobre → desconhecido (pede cadastro da receita)
    if (melhor && PRATOS.some(p => n.includes(' ' + p + ' ') && !(' ' + apelido + ' ').includes(' ' + p + ' '))) return null;
    // "carne moída com cenoura/batata": se o que vem depois do "com" tem carbo relevante (≥ 5 g/100 g), é mistura → receita
    const resto = n.split(' com ').slice(1).join(' ');
    if (melhor && resto) {
      const extra = (alimentos || []).some(a => a !== melhor && a.carbo100 >= 5 && [a.nome, ...(a.apelidos || [])]
        .some(ap => new RegExp(' ' + escRe(limpo(ap)) + ' ').test(' ' + resto.replace(/\//g, ' ') + ' ')));
      if (extra) return null;
    }
    return melhor;
  }

  const NUMEROS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, meio: 0.5, meia: 0.5 };
  function interpretarItem(txt, alimentos) {
    const t = txt.trim();
    const base = { texto: t, qtd: null, unidade: null, alimentoId: null, nome: null, carbo100: null, carbo: null, fonte: null };
    // "Pão com 25g carboidratos" / "pão (25g carb.)": carboidrato já informado
    const direto = norm(t).match(/(\d+(?:[.,]\d+)?)\s*g\s*(?:de\s*)?carb/);
    if (direto) return Object.assign(base, { status: 'ok', nome: 'Carboidrato informado', carbo: r2(Number(direto[1].replace(',', '.'))), fonte: 'informado' });
    let m = t.match(/^(\d+(?:[.,]\d+)?)\s*(g|gr|gramas?|ml)\b\.?\s*(?:de\s+)?(.*)$/i), qtd = null, unidade = null, nome = t;
    if (m) { qtd = Number(m[1].replace(',', '.')); unidade = /ml/i.test(m[2]) ? 'ml' : 'g'; nome = m[3]; }
    else if ((m = t.match(/^(.*?)\s+(\d+(?:[.,]\d+)?)\s*(g|gr|ml)\.?$/i))) { nome = m[1]; qtd = Number(m[2].replace(',', '.')); unidade = /ml/i.test(m[3]) ? 'ml' : 'g'; }
    // Contagem em unidades/fatias ("2 pães de forma", "1 fatia de pão"): usa o peso de 1 unidade cadastrado no alimento.
    let unidades = null;
    if (qtd === null) {
      const u = norm(t).match(/^(\d+(?:[.,]\d+)?|um|uma|dois|duas|tres|quatro|cinco|meio|meia)\s+(?:(?:fatias?|unidades?|un)\b\.?\s*)?(?:de\s+)?(.+)$/);
      if (u) { unidades = NUMEROS[u[1]] ?? Number(u[1].replace(',', '.')); nome = u[2]; }
    }
    const a = acharAlimento(nome, alimentos);
    // Sem número nenhum: usa a porção de sempre cadastrada (ex.: "pão de forma integral" = 2 fatias).
    if (a && qtd === null && unidades === null && a.porcaoPadrao > 0 && (a.carboUnidade > 0 || a.gUnidade > 0)) unidades = a.porcaoPadrao;
    if (a && unidades !== null) {
      // Carboidrato de 1 unidade direto do rótulo (ex.: 2 fatias = 23 g → 11,5) vale mais que o peso.
      if (a.carboUnidade > 0) return Object.assign(base, { status: 'ok', alimentoId: a.id, nome: a.nome, carbo100: a.carbo100, fonte: a.fonte, unidades, carbo: r2(unidades * a.carboUnidade) });
      if (!(a.gUnidade > 0)) return Object.assign(base, { status: 'sem-peso', alimentoId: a.id, nome: a.nome, carbo100: a.carbo100, fonte: a.fonte, unidades });
      qtd = r2(unidades * a.gUnidade); unidade = a.unidade;
    }
    Object.assign(base, { qtd, unidade, unidades });
    if (!a) return Object.assign(base, { status: 'desconhecido' });
    Object.assign(base, { alimentoId: a.id, nome: a.nome, carbo100: a.carbo100, fonte: a.fonte });
    if (qtd === null) return Object.assign(base, { status: a.carbo100 === 0 ? 'ok' : 'sem-qtd', carbo: a.carbo100 === 0 ? 0 : null });
    return Object.assign(base, { status: 'ok', carbo: r2(qtd * a.carbo100 / 100) });
  }

  // Quebra o texto em itens (vírgula, +, ponto e vírgula, quebra de linha) e soma.
  function contarCarbo(texto, alimentos) {
    const itens = String(texto || '').split(/\s*[+,;\n]\s*/).filter(s => s.trim()).map(s => interpretarItem(s, alimentos));
    const completo = itens.length > 0 && itens.every(i => i.status === 'ok');
    const total = r2(itens.reduce((s, i) => s + (i.carbo || 0), 0));
    return { itens, total, completo };
  }

  return { CONFIG_PADRAO, REFEICOES, FAIXAS, doses, faixa, resumo, num, r2, norm, acharAlimento, contarCarbo };
});
