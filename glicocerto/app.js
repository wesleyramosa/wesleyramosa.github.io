/* GlicoCerto — frontend (HTML/CSS/JS puro + Chart.js) */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 2) => v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const dataBR = iso => iso.split('-').reverse().slice(0, 2).join('/');
const hojeISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const corFaixa = f => cssVar('--st-' + f);
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

let estado = { config: Calc.CONFIG_PADRAO, registros: [], alimentos: [], basal: [] };
let periodo = localGet('periodo') || '30';
let abaAtual = localGet('aba') || 'painel';
let graficos = {};
let editando = null;

function localGet(k) { try { return localStorage.getItem('glico.' + k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem('glico.' + k, v); } catch { } }

// API no Cloudflare Worker (não dorme). Rodando local (npm start) usa o próprio servidor.
const API = /^(localhost|127.0.0.1)$/.test(location.hostname) ? '' : 'https://glicocerto-api.cortecerto-app.workers.dev';

async function api(metodo, url, corpo) {
  const res = await fetch(API + url, { method: metodo, headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') { mostrarLogin(); throw new Error('Não autenticado'); }
  if (!res.ok) throw new Error(json.erro || 'Erro ' + res.status);
  return json;
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------- Período ---------- */
function intervalo() {
  const regs = estado.registros;
  const fim = hojeISO();
  if (periodo === 'tudo') return { ini: regs.length ? regs[0].data : fim, fim };
  if (periodo === 'mes') return { ini: fim.slice(0, 8) + '01', fim };
  const d = new Date(fim + 'T12:00'); d.setDate(d.getDate() - Number(periodo) + 1);
  return { ini: d.toISOString().slice(0, 10), fim };
}
const doPeriodo = () => { const { ini, fim } = intervalo(); return estado.registros.filter(r => r.data >= ini && r.data <= fim); };

function diasEntre(ini, fim) {
  const out = [], d = new Date(ini + 'T12:00'), f = new Date(fim + 'T12:00');
  while (d <= f) { out.push(d.toISOString().slice(0, 10)); d.setDate(d.getDate() + 1); }
  return out;
}

/* ---------- Painel ---------- */
function selo(glicose) {
  const f = Calc.faixa(glicose, estado.config);
  if (!f) return '';
  return `<span class="selo" style="--cor:${corFaixa(f)}">${Calc.FAIXAS[f].rotulo}</span>`;
}

function renderPainel() {
  const cfg = estado.config, regs = doPeriodo(), s = Calc.resumo(regs, cfg);
  const h = new Date().getHours();
  $('#saudacao').textContent = `${h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'}, ${cfg.nome} 👋`;

  const ult = [...estado.registros].reverse().find(r => r.glicose !== null);
  if (ult) {
    const f = Calc.faixa(ult.glicose, cfg);
    $('#hero').style.setProperty('--cor', corFaixa(f));
    $('#hero').innerHTML = `
      <div><div class="muted" style="font-size:13px">Última glicose</div>
        <div class="valor">${ult.glicose}<span class="unid"> mg/dL</span></div></div>
      <div class="info">${selo(ult.glicose)}
        <span class="muted">${esc(ult.refeicao)} · ${dataBR(ult.data)}${ult.hora ? ' às ' + esc(ult.hora) : ''}</span>
        ${ult.doseTotal !== null ? `<span class="muted">Dose total: <b style="color:var(--texto)">${fmt(ult.doseTotal)} U</b></span>` : ''}</div>`;
  } else {
    $('#hero').innerHTML = '<div class="vazio">Nenhuma medição ainda. Toque em “＋ Registrar”.</div>';
  }

  const tiles = [
    ['Média de glicose', s.media ?? '—', 'mg/dL', s.desvio !== null ? `variação ±${s.desvio}` : `${s.medicoes} medições`],
    ['No alvo', s.noAlvoPct !== null ? s.noAlvoPct : '—', '%', `${cfg.faixaMin}–${cfg.faixaMax} mg/dL`],
    ['Hipoglicemias', s.contagem.hipo, '', `abaixo de ${cfg.faixaMin}`],
    ['Insulina rápida/dia', fmt(s.insulinaDia, 1), 'U', `+ ${esc(cfg.basalNome)} ${fmt(cfg.basalDose, 0)} U de lenta`],
    ['Carbo por dia', fmt(s.carboDia, 0), 'g', `${s.dias} dias com registro`]
  ];
  $('#tiles').innerHTML = tiles.map(([r, n, u, d]) =>
    `<div class="tile"><div class="rot">${r}</div><div class="num">${n}${u ? ` <small>${u}</small>` : ''}</div><div class="det">${d}</div></div>`).join('');

  const ordem = ['hipo', 'alvo', 'alta', 'muito-alta'];
  const tot = s.medicoes || 1;
  $('#faixas-barra').innerHTML = s.medicoes ? ordem.filter(f => s.contagem[f]).map(f =>
    `<div style="--cor:${corFaixa(f)};flex:${s.contagem[f]}" title="${Calc.FAIXAS[f].rotulo}: ${s.contagem[f]}"></div>`).join('') : '';
  const lim = { hipo: `< ${cfg.faixaMin}`, alvo: `${cfg.faixaMin}–${cfg.faixaMax}`, alta: `${cfg.faixaMax + 1}–${cfg.muitoAlta}`, 'muito-alta': `> ${cfg.muitoAlta}` };
  $('#faixas-legenda').innerHTML = ordem.map(f =>
    `<span><i style="--cor:${corFaixa(f)}"></i>${Calc.FAIXAS[f].rotulo} <span class="muted">(${lim[f]})</span> <b>${Math.round(s.contagem[f] / tot * 100)}%</b></span>`).join('');

  renderBasal();
  const hoje = estado.registros.filter(r => r.data === hojeISO());
  $('#hoje-data').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
  $('#lista-hoje').innerHTML = hoje.length ? hoje.map(itemHTML).join('') : '<div class="vazio">Nada registrado hoje ainda.</div>';
}

// Insulina lenta: marcação de hoje + últimos 7 dias
function renderBasal() {
  const cfg = estado.config, hoje = hojeISO();
  const doDia = d => estado.basal.find(b => b.data === d);
  const b = doDia(hoje);
  const dias = diasEntre(addDias(hoje, -6), hoje);
  const semana = dias.map(d => {
    const x = doDia(d), dt = new Date(d + 'T12:00');
    return `<span class="bdia ${x ? 'ok' : ''}" title="${dataBR(d)}${x ? ` — ${fmt(x.dose, 0)} U${x.hora ? ' às ' + esc(x.hora) : ''}` : ' — não marcada'}">
      <i>${x ? '✓' : ''}</i>${DIAS_SEMANA[dt.getDay()]}</span>`;
  }).join('');
  const lembrete = cfg.basalHora ? ` · horário ${esc(cfg.basalHora)}` : '';
  $('#basal-card').innerHTML = `
    <div class="basal-topo">
      <span class="basal-ico" aria-hidden="true">💉</span>
      <div class="basal-txt"><b>Insulina lenta — ${esc(cfg.basalNome)} ${fmt(cfg.basalDose, 0)} U</b>
        <span class="muted">${b ? `Aplicada hoje${b.hora ? ' às ' + esc(b.hora) : ''} · ${fmt(b.dose, 0)} U` : `Ainda não marcada hoje${lembrete}`}</span></div>
      ${b ? `<button class="btn" id="basal-editar" type="button">Editar</button>`
          : `<button class="btn primario" id="basal-marcar" type="button">Marcar ${fmt(cfg.basalDose, 0)} U</button>`}
    </div>
    <div class="basal-semana">${semana}</div>`;
  const m = $('#basal-marcar'), e = $('#basal-editar');
  if (m) m.onclick = async () => {
    const agora = new Date().toTimeString().slice(0, 5);
    await api('POST', '/api/basal', { data: hoje, hora: agora, dose: cfg.basalDose });
    toast(`${cfg.basalNome} marcada ✓`); await carregar();
  };
  if (e) e.onclick = () => abrirBasal(b);
}

function addDias(iso, n) { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

let basalEditando = null;
function abrirBasal(b) {
  basalEditando = b || null;
  const f = $('#form-basal');
  f.reset(); $('#basal-erro').textContent = '';
  $('#basal-titulo').textContent = `${estado.config.basalNome} (insulina lenta)`;
  f.elements.data.value = b ? b.data : hojeISO();
  f.elements.hora.value = b ? b.hora : new Date().toTimeString().slice(0, 5);
  f.elements.dose.value = b ? b.dose : estado.config.basalDose;
  f.elements.obs.value = b ? b.obs || '' : '';
  $('#btn-excluir-basal').hidden = !b;
  $('#modal-basal').showModal();
}

function itemHTML(r) {
  return `<button class="item" data-id="${esc(r.id)}">
    <span class="gl">${r.glicose ?? '—'}</span>
    <span><b>${esc(r.refeicao)}</b>${r.hora ? ' · ' + esc(r.hora) : ''}<br>
      <span class="meta">${r.carbo !== null ? fmt(r.carbo, 1) + ' g carbo' : 'sem carbo'} ${selo(r.glicose)}</span>
      ${r.alimentos ? `<br><span class="meta alim-txt">🍽 ${esc(r.alimentos)}</span>` : ''}</span>
    <span class="dose">${r.doseTotal !== null ? fmt(r.doseTotal) + ' U' : ''}</span>
  </button>`;
}

/* ---------- Gráficos ---------- */
const ehCelular = () => matchMedia('(max-width: 699px)').matches;

function baseChart() {
  const cel = ehCelular();
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", sans-serif';
  Chart.defaults.font.size = cel ? 13 : 12;
  Chart.defaults.color = cssVar('--mudo');
  Chart.defaults.borderColor = cssVar('--grade');
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
    interaction: { mode: 'nearest', intersect: false },
    layout: { padding: { right: cel ? 4 : 0 } },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: cssVar('--superficie'), titleColor: cssVar('--texto'), bodyColor: cssVar('--texto-2'),
        borderColor: cssVar('--borda'), borderWidth: 1, padding: cel ? 8 : 12, cornerRadius: 10, boxPadding: 4, usePointStyle: true,
        titleFont: { size: 13, weight: '700' }, bodyFont: { size: 12 }, footerFont: { size: 12 }
      }
    },
    scales: {
      x: { grid: { display: false }, border: { color: cssVar('--eixo') }, ticks: { maxRotation: 0, autoSkipPadding: cel ? 18 : 12, maxTicksLimit: cel ? 5 : 12 } },
      y: { grid: { color: cssVar('--grade') }, border: { display: false }, beginAtZero: true, ticks: { maxTicksLimit: cel ? 5 : 8 } }
    }
  };
}

// Faixa-alvo sombreada atrás do gráfico de glicose
const pluginFaixa = {
  id: 'faixaAlvo',
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea: a, scales: { y } } = chart, cfg = estado.config;
    const y1 = y.getPixelForValue(cfg.faixaMax), y2 = y.getPixelForValue(cfg.faixaMin);
    ctx.save();
    ctx.fillStyle = cssVar('--faixa-alvo');
    ctx.fillRect(a.left, y1, a.right - a.left, y2 - y1);
    ctx.setLineDash([4, 4]); ctx.strokeStyle = corFaixa('alvo'); ctx.globalAlpha = .6; ctx.lineWidth = 1;
    [y1, y2].forEach(py => { ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke(); });
    ctx.restore();
  }
};

// No celular o balão do gráfico fica parado depois do toque e cobre o gráfico: some sozinho em 3 s.
const pluginSomeBalao = {
  id: 'someBalao',
  afterEvent(chart) {
    if (!ehCelular()) return;
    clearTimeout(chart.$someBalao);
    chart.$someBalao = setTimeout(() => {
      if (!chart.ctx) return;
      chart.tooltip.setActiveElements([], { x: 0, y: 0 });
      chart.setActiveElements([]);
      chart.update('none');
    }, 3000);
  }
};

function desenhar(id, config) {
  config.plugins = [...(config.plugins || []), pluginSomeBalao];
  if (graficos[id]) graficos[id].destroy();
  graficos[id] = new Chart(document.getElementById(id), config);
}

function renderGraficos() {
  const cfg = estado.config, regs = doPeriodo(), { ini, fim } = intervalo();
  const dias = diasEntre(ini, fim);
  const comGl = regs.filter(r => r.glicose !== null);
  const ts = r => new Date(`${r.data}T${r.hora || '12:00'}`).getTime();

  // 1. Glicose no tempo
  const o1 = baseChart();
  o1.scales.x = Object.assign(o1.scales.x, {
    type: 'linear', min: new Date(ini + 'T00:00').getTime(), max: new Date(fim + 'T23:59').getTime(),
    ticks: { maxRotation: 0, autoSkipPadding: 16, maxTicksLimit: ehCelular() ? 5 : 10, callback: v => new Date(v).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) }
  });
  o1.scales.y.suggestedMax = Math.max(300, ...comGl.map(r => r.glicose)) + 20;
  o1.plugins.tooltip.callbacks = {
    title: it => { const r = it[0].raw.r; return `${dataBR(r.data)} · ${r.refeicao}${r.hora ? ' · ' + r.hora : ''}`; },
    label: it => { const r = it.raw.r; return ` ${r.glicose} mg/dL — ${Calc.FAIXAS[Calc.faixa(r.glicose, cfg)].rotulo}`; },
    afterLabel: it => {
      const r = it.raw.r, linhas = [];
      if (r.doseTotal !== null) linhas.push(` Dose total: ${fmt(r.doseTotal)} U`);
      if (r.alimentos) linhas.push(...quebrar(' 🍽 ' + r.alimentos, 42));
      return linhas;
    }
  };
  o1.onClick = (e, els) => { if (els[0]) abrirModal(comGl[els[0].index]); };
  desenhar('g-glicose', {
    type: 'line',
    data: { datasets: [{
      data: comGl.map(r => ({ x: ts(r), y: r.glicose, r })),
      borderColor: cssVar('--serie-1'), borderWidth: 2, cubicInterpolationMode: 'monotone',
      pointRadius: ehCelular() ? 6 : 5, pointHoverRadius: 9, pointHitRadius: 14, pointBorderWidth: 2, pointBorderColor: cssVar('--superficie'),
      pointBackgroundColor: comGl.map(r => corFaixa(Calc.faixa(r.glicose, cfg)))
    }] },
    options: o1, plugins: [pluginFaixa]
  });

  // 2. Média por refeição
  const porRef = Calc.REFEICOES.map(ref => {
    const gl = comGl.filter(r => r.refeicao === ref).map(r => r.glicose);
    return { ref, n: gl.length, media: gl.length ? Math.round(gl.reduce((a, b) => a + b, 0) / gl.length) : null, min: Math.min(...gl), max: Math.max(...gl) };
  }).filter(x => x.n);
  const o2 = baseChart();
  o2.plugins.tooltip.callbacks = {
    label: it => ` Média ${it.raw} mg/dL`,
    afterLabel: it => { const x = porRef[it.dataIndex]; return ` ${x.n} medições · de ${x.min} a ${x.max}`; }
  };
  desenhar('g-refeicao', {
    type: 'bar',
    data: { labels: porRef.map(x => x.ref), datasets: [{
      data: porRef.map(x => x.media), borderRadius: 4, borderSkipped: 'start', maxBarThickness: 48,
      backgroundColor: porRef.map(x => corFaixa(Calc.faixa(x.media, cfg)))
    }] },
    options: o2, plugins: [pluginFaixa]
  });

  // 3. Insulina por dia (empilhado: lenta + refeição + correção positiva)
  const basalDe = d => { const b = estado.basal.find(x => x.data === d); return b ? b.dose : 0; };
  const diasCom = dias.filter(d => regs.some(r => r.data === d) || basalDe(d));
  const temBasal = diasCom.some(basalDe);
  const soma = (d, k, pos) => Calc.r2(regs.filter(r => r.data === d).reduce((s, r) => s + Math.max(pos ? 0 : -Infinity, r[k] ?? 0), 0));
  const o3 = baseChart();
  o3.scales.x.stacked = true; o3.scales.y.stacked = true;
  o3.interaction = { mode: 'index', intersect: false };
  o3.plugins.legend = { display: true, position: 'top', align: 'start', labels: { usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 10, color: cssVar('--texto-2') } };
  o3.plugins.tooltip.callbacks = { label: it => ` ${it.dataset.label}: ${fmt(it.raw)} U`, footer: it => `Total: ${fmt(it.reduce((s, i) => s + i.raw, 0))} U` };
  desenhar('g-insulina', {
    type: 'bar',
    data: { labels: diasCom.map(dataBR), datasets: [
      ...(temBasal ? [{ label: `Lenta (${estado.config.basalNome})`, data: diasCom.map(basalDe), backgroundColor: cssVar('--serie-3'), borderRadius: 4, borderSkipped: false, borderWidth: { top: 2 }, borderColor: cssVar('--superficie'), maxBarThickness: 28 }] : []),
      { label: 'Dose da refeição', data: diasCom.map(d => soma(d, 'doseCarbo')), backgroundColor: cssVar('--serie-1'), borderRadius: 4, borderSkipped: false, borderWidth: { top: 2 }, borderColor: cssVar('--superficie'), maxBarThickness: 28 },
      { label: 'Correção', data: diasCom.map(d => soma(d, 'doseCorrecao', true)), backgroundColor: cssVar('--serie-2'), borderRadius: 4, borderSkipped: false, borderWidth: { bottom: 2 }, borderColor: cssVar('--superficie'), maxBarThickness: 28 }
    ] },
    options: o3
  });

  // 4. Carboidratos por dia
  const o4 = baseChart();
  o4.plugins.tooltip.callbacks = { label: it => ` ${fmt(it.raw, 1)} g de carboidrato` };
  desenhar('g-carbo', {
    type: 'bar',
    data: { labels: diasCom.map(dataBR), datasets: [{ data: diasCom.map(d => soma(d, 'carbo')), backgroundColor: cssVar('--serie-1'), borderRadius: 4, borderSkipped: 'start', maxBarThickness: 28 }] },
    options: o4
  });

  renderCalendario();
}

// Calendário: um mês por vez, escolhido pelo ícone 📅 ou pelas setas (independe do filtro de período).
let calMes = null;
const nomeMes = m => { const s = new Date(m + '-15T12:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1); };
function mudarMes(m, n) { const d = new Date(m + '-15T12:00'); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 7); }

function renderCalendario() {
  const cfg = estado.config;
  if (!calMes) {
    const comDados = estado.registros.map(r => r.data.slice(0, 7)).filter(m => m <= hojeISO().slice(0, 7)).sort();
    calMes = comDados.length ? comDados[comDados.length - 1] : hojeISO().slice(0, 7);
  }
  $('#cal-mes').value = calMes;
  $('#cal-mes-nome').textContent = nomeMes(calMes);
  $('#cal-prox').disabled = calMes >= hojeISO().slice(0, 7);
  const fimMes = addDias(mudarMes(calMes, 1) + '-01', -1);
  const dias = diasEntre(calMes + '-01', fimMes);
  const regs = estado.registros.filter(r => r.data.startsWith(calMes));
  const refs = Calc.REFEICOES.filter(ref => regs.some(r => r.refeicao === ref));
  if (!regs.length) { $('#calendario').innerHTML = `<div class="vazio">Sem registros em ${nomeMes(calMes).toLowerCase()}.</div>`; return; }
  const cab = dias.map(d => { const dt = new Date(d + 'T12:00'); return `<th class="${dt.getDay() === 0 || dt.getDay() === 6 ? 'fds' : ''}">${DIAS_SEMANA[dt.getDay()][0].toUpperCase()}<br><b>${Number(d.slice(8))}</b></th>`; }).join('');
  const linhas = refs.map(ref => `<tr><th class="lin">${esc(ref)}</th>${dias.map(d => {
    const r = regs.find(x => x.data === d && x.refeicao === ref);
    if (!r) return '<td></td>';
    if (r.glicose === null) return `<td class="so-carbo" data-id="${esc(r.id)}" title="Só carboidrato: ${fmt(r.carbo, 1)} g">·</td>`;
    const f = Calc.faixa(r.glicose, cfg);
    return `<td class="tem" style="--cor:${corFaixa(f)}" data-id="${esc(r.id)}" title="${r.glicose} mg/dL — ${Calc.FAIXAS[f].rotulo}${r.alimentos ? '&#10;' + esc(r.alimentos) : ''}">${r.glicose}</td>`;
  }).join('')}</tr>`).join('');
  const lenta = `<tr><th class="lin">💉 Lenta</th>${dias.map(d => {
    const b = estado.basal.find(x => x.data === d);
    return b ? `<td class="basal-cel" title="${esc(cfg.basalNome)} ${fmt(b.dose, 0)} U${b.hora ? ' às ' + esc(b.hora) : ''}">✓</td>` : '<td></td>';
  }).join('')}</tr>`;
  $('#calendario').innerHTML = `<table><thead><tr><th></th>${cab}</tr></thead><tbody>${linhas}${estado.basal.some(b => b.data.startsWith(calMes)) ? lenta : ''}</tbody></table>`;
  // No mês atual, abre nos dias mais recentes
  $('#calendario').scrollLeft = calMes === hojeISO().slice(0, 7) ? $('#calendario').scrollWidth : 0;
}

/* ---------- Tabela ---------- */
function mesesDisponiveis() {
  const set = new Set(estado.registros.map(r => r.data.slice(0, 7)));
  set.add(hojeISO().slice(0, 7));
  return [...set].sort().reverse();
}

function renderTabela() {
  const sel = $('#filtro-mes');
  const atual = sel.value || localGet('mes') || mesesDisponiveis().find(m => estado.registros.some(r => r.data.startsWith(m)));
  sel.innerHTML = mesesDisponiveis().map(m => {
    const nome = new Date(m + '-15').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return `<option value="${m}" ${m === atual ? 'selected' : ''}>${nome[0].toUpperCase() + nome.slice(1)}</option>`;
  }).join('');
  const mes = sel.value;
  $('#btn-csv').href = API + '/api/export.csv?mes=' + mes;
  const regs = estado.registros.filter(r => r.data.startsWith(mes));
  let diaAnt = null;
  $('#tbody').innerHTML = regs.length ? regs.map(r => {
    const novo = diaAnt && diaAnt !== r.data; diaAnt = r.data;
    const n = (v, d = 2) => `<td class="n${v !== null && v < 0 ? ' neg' : ''}">${v === null ? '' : fmt(v, d)}</td>`;
    return `<tr class="${novo ? 'novo-dia' : ''}">
      <td>${dataBR(r.data)}${r.hora ? ` <span class="muted">${esc(r.hora)}</span>` : ''}</td>
      <td>${esc(r.refeicao)}${r.obs ? ' <span title="' + esc(r.obs) + '">📝</span>' : ''}</td>
      <td class="alim" title="${esc(r.alimentos)}">${esc(r.alimentos)}</td>
      ${n(r.carbo, 1)}${n(r.doseCarbo)}
      <td class="n">${r.glicose === null ? '' : `${selo(r.glicose)} <b>${r.glicose}</b>`}</td>
      ${n(r.doseCorrecao)}${n(r.doseTotal)}
      <td><button class="btn-ico" data-id="${esc(r.id)}" aria-label="Editar">✎</button></td></tr>`;
  }).join('') : '<tr><td colspan="9" class="vazio">Sem registros neste mês.</td></tr>';
  const s = Calc.resumo(regs, estado.config);
  $('#tfoot').innerHTML = regs.length ? `<tr><td colspan="3">${regs.length} registros · ${s.dias} dias</td>
    <td class="n">${fmt(s.carboTotal, 1)}</td><td></td><td class="n">média ${s.media ?? '—'}</td><td></td><td class="n">${fmt(s.insulinaTotal, 1)} U</td><td></td></tr>` : '';
  renderCartoesMes(regs, s);
}

// Celular: em vez da tabela larga, um cartão por dia (mais recente primeiro).
function renderCartoesMes(regs, s) {
  if (!regs.length) { $('#cartoes-mes').innerHTML = '<div class="vazio">Sem registros neste mês.</div>'; return; }
  const dias = [...new Set(regs.map(r => r.data))].sort().reverse();
  const resumoMes = `<div class="resumo-mes">
    <div><b>${s.media ?? '—'}</b><span>média mg/dL</span></div>
    <div><b>${s.noAlvoPct ?? '—'}%</b><span>no alvo</span></div>
    <div><b>${fmt(s.insulinaDia, 1)}</b><span>U por dia</span></div>
    <div><b>${s.dias}</b><span>dias</span></div></div>`;
  $('#cartoes-mes').innerHTML = resumoMes + dias.map(d => {
    const doDia = regs.filter(r => r.data === d);
    const ins = doDia.reduce((t, r) => t + Math.max(0, r.doseTotal ?? r.doseCarbo ?? 0), 0);
    const dt = new Date(d + 'T12:00');
    const titulo = dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
    return `<section class="dia">
      <header><b>${titulo}</b><span>${doDia.length} ${doDia.length > 1 ? 'refeições' : 'refeição'} · ${fmt(ins, 1)} U</span></header>
      ${doDia.map(r => {
        const f = Calc.faixa(r.glicose, estado.config);
        return `<button class="cartao-reg" data-id="${esc(r.id)}" ${f ? `style="--cor:${corFaixa(f)}"` : ''}>
          <span class="cr-gl ${f ? 'tem' : ''}">${r.glicose ?? '—'}<small>${r.glicose !== null ? 'mg/dL' : 'sem medição'}</small></span>
          <span class="cr-meio"><b>${esc(r.refeicao)}</b>${r.hora ? ` <span class="muted">${esc(r.hora)}</span>` : ''}
            ${r.alimentos ? `<span class="cr-alim">${esc(r.alimentos)}</span>` : ''}
            ${r.obs ? `<span class="cr-obs">📝 ${esc(r.obs)}</span>` : ''}</span>
          <span class="cr-dose"><b>${r.doseTotal !== null ? fmt(r.doseTotal) : '—'}</b><small>U</small>
            <span class="muted">${r.carbo !== null ? fmt(r.carbo, 1) + ' g' : ''}</span></span>
        </button>`;
      }).join('')}
    </section>`;
  }).join('');
}

/* ---------- Ajustes ---------- */
function renderAjustes() {
  const f = $('#form-config'), c = estado.config;
  Object.keys(c).forEach(k => { if (f.elements[k] && f.elements[k].type !== 'checkbox') f.elements[k].value = c[k]; });
  f.elements.correcaoNegativa.checked = !!c.correcaoNegativa;
  api('GET', '/api/bot/codigo').then(b => {
    $('#bot-codigo').textContent = '/start ' + b.codigo;
    $('#bot-chats').textContent = b.chats.length ? 'Ligados: ' + b.chats.map(x => x.nome || x.id).join(', ') : 'Nenhum celular ligado ainda.';
  }).catch(() => { });
  $('#formula').innerHTML = `<b>Como o app calcula</b><br>
    Dose da refeição = carboidratos ÷ <b>${c.razaoCarbo}</b><br>
    Correção = (glicose − <b>${c.alvo}</b>) ÷ <b>${c.sensibilidade}</b> &nbsp;<span class="muted">(${c.correcaoNegativa ? 'fica negativa abaixo do alvo' : 'abaixo do alvo fica 0'})</span><br>
    Dose total = dose da refeição + correção`;
}

/* ---------- Modal ---------- */
function abrirModal(reg) {
  editando = reg || null;
  const f = $('#form-reg');
  f.reset();
  $('#reg-erro').textContent = '';
  $('#modal-titulo').textContent = reg ? 'Editar registro' : 'Novo registro';
  $('#btn-excluir').hidden = !reg;
  if (reg) {
    ['data', 'hora', 'refeicao', 'alimentos', 'glicose', 'carbo', 'obs'].forEach(k => f.elements[k].value = reg[k] ?? '');
    const calc = Calc.doses(reg.carbo, reg.glicose, estado.config);
    const manual = ['doseCarbo', 'doseCorrecao', 'doseTotal'].some(k => reg[k] !== calc[k]);
    ['doseCarbo', 'doseCorrecao', 'doseTotal'].forEach(k => f.elements[k].value = manual ? (reg[k] ?? '') : '');
    f.querySelector('details').open = manual;
  } else {
    const agora = new Date();
    f.elements.data.value = hojeISO();
    f.elements.hora.value = agora.toTimeString().slice(0, 5);
    const h = agora.getHours();
    f.elements.refeicao.value = h < 10 ? 'Café da manhã' : h < 12 ? 'Lanche da manhã' : h < 15 ? 'Almoço' : h < 18 ? 'Lanche da tarde' : h < 22 ? 'Jantar' : 'Ceia';
    f.querySelector('details').open = false;
  }
  // Registro novo: carbo vem da tabela. Registro antigo: mantém o valor anotado (mostra a conta da tabela ao lado).
  f.elements.carboFonte.value = reg ? (reg.carboFonte || 'manual') : 'tabela';
  renderSugestoes();
  renderConta();
  atualizarPreview();
  $('#modal').showModal();
}

// Mostra a conta item por item e, se a origem for "tabela", preenche o campo Carboidratos.
function renderConta() {
  const f = $('#form-reg');
  const texto = f.elements.alimentos.value;
  const fonte = f.elements.carboFonte.value;
  if (!texto.trim()) {
    $('#conta-carbo').innerHTML = '';
    $('#carbo-fonte').textContent = 'g';
    if (fonte === 'tabela') f.elements.carbo.value = '';
    return;
  }
  const c = Calc.contarCarbo(texto, estado.alimentos);
  const linhas = c.itens.map(i => {
    if (i.status === 'ok') return `<li class="ok"><span>${esc(i.texto)}</span><span class="cc-nome">${esc(i.nome)}${i.carbo100 !== null ? ` · ${fmt(i.carbo100, 1)}/100` : ''}</span><b>${fmt(i.carbo, 1)} g</b></li>`;
    if (i.status === 'sem-peso') return `<li class="erro-item"><span>${esc(i.texto)}</span><span class="cc-nome">⚠ falta o peso de 1 unidade — escreva em gramas (ex.: 50g ${esc(i.nome.toLowerCase())}) ou cadastre o peso em Alimentos</span><b>?</b></li>`;
    if (i.status === 'sem-qtd') return `<li class="erro-item"><span>${esc(i.texto)}</span><span class="cc-nome">⚠ falta a quantidade (ex.: 40g ${esc(i.nome.toLowerCase())})</span><b>?</b></li>`;
    return `<li class="erro-item"><span>${esc(i.texto)}</span><span class="cc-nome">⚠ não está na tabela — cadastre em Alimentos${/\d/.test(i.texto) ? '' : ' e informe os gramas'}</span><b>?</b></li>`;
  }).join('');
  let rodape;
  if (c.completo) {
    if (fonte === 'tabela') { f.elements.carbo.value = c.total; rodape = `<div class="cc-total">Total pela tabela: <b>${fmt(c.total, 1)} g</b></div>`; }
    else {
      const anotado = Calc.num(f.elements.carbo.value);
      const dif = anotado === null ? null : Calc.r2(c.total - anotado);
      rodape = `<div class="cc-total">Tabela: <b>${fmt(c.total, 1)} g</b>${anotado !== null ? ` · digitado ${fmt(anotado, 1)} g${dif ? ` (${dif > 0 ? '+' : ''}${fmt(dif, 1)} g)` : ''}` : ''}
        <button type="button" class="btn mini" id="usar-tabela">Usar tabela</button></div>`;
    }
  } else {
    if (fonte === 'tabela') f.elements.carbo.value = '';
    rodape = `<div class="cc-total incompleto">Conta incompleta — corrija os itens marcados ou digite os carboidratos.</div>`;
  }
  $('#conta-carbo').innerHTML = `<ul>${linhas}</ul>${rodape}`;
  $('#carbo-fonte').textContent = fonte === 'tabela' && c.completo ? 'g · pela tabela' : 'g · digitado';
  const u = $('#usar-tabela');
  if (u) u.onclick = () => { f.elements.carboFonte.value = 'tabela'; renderConta(); atualizarPreview(); };
}

// Refeições que ela mais repete naquele horário: tocar preenche alimentos + carboidratos.
function renderSugestoes() {
  const f = $('#form-reg'), ref = f.elements.refeicao.value;
  const cont = new Map();
  for (const r of estado.registros) {
    if (r.refeicao !== ref || !r.alimentos || r.carbo === null) continue;
    const chave = r.alimentos.toLowerCase();
    const x = cont.get(chave) || { alimentos: r.alimentos, carbo: r.carbo, n: 0, data: '' };
    x.n++;
    if (r.data >= x.data) { x.data = r.data; x.carbo = r.carbo; x.alimentos = r.alimentos; } // usa o carbo mais recente
    cont.set(chave, x);
  }
  const top = [...cont.values()].sort((a, b) => b.n - a.n || b.data.localeCompare(a.data)).slice(0, 4);
  // Mostra o carbo recalculado pela tabela (não o que foi anotado antes)
  top.forEach(s => { const c = Calc.contarCarbo(s.alimentos, estado.alimentos); s.tabela = c.completo ? c.total : null; });
  sugestoesAtuais = top;
  $('#sugestoes').innerHTML = top.length ? `<span class="muted">Repetir ${esc(ref.toLowerCase())}:</span>` + top.map((s, i) =>
    `<button type="button" class="chip" data-sug="${i}" title="${esc(s.alimentos)}">${esc(s.alimentos)} <b>${s.tabela !== null ? fmt(s.tabela, 1) + ' g' : '⚠ ver itens'}</b>${s.n > 1 ? ` <small>${s.n}×</small>` : ''}</button>`).join('') : '';
}
let sugestoesAtuais = [];

// Quebra texto longo em linhas para o tooltip do gráfico.
function quebrar(txt, max) {
  const out = []; let linha = '';
  for (const p of txt.split(' ')) {
    if ((linha + ' ' + p).length > max && linha) { out.push(linha); linha = '  ' + p; }
    else linha = linha ? linha + ' ' + p : p;
  }
  if (linha) out.push(linha);
  return out;
}

function atualizarPreview() {
  const f = $('#form-reg'), cfg = estado.config;
  const d = Calc.doses(f.elements.carbo.value, f.elements.glicose.value, cfg);
  const fx = Calc.faixa(f.elements.glicose.value, cfg);
  f.elements.doseCarbo.placeholder = d.doseCarbo ?? '';
  f.elements.doseCorrecao.placeholder = d.doseCorrecao ?? '';
  f.elements.doseTotal.placeholder = d.doseTotal ?? '';
  let aviso = '';
  const semCarbo = f.elements.alimentos.value.trim() && f.elements.carbo.value === '';
  if (fx === 'hipo') aviso = `<div class="aviso">▼ Glicose abaixo de ${cfg.faixaMin} mg/dL — hipoglicemia. Siga a orientação médica para tratar a hipo.</div>`;
  else if (semCarbo) aviso = `<div class="aviso">⚠ Carboidratos ainda não calculados — o total acima é <b>só a correção</b>, sem a dose da refeição.</div>`;
  else if (d.doseTotal !== null && d.doseTotal <= 0) aviso = `<div class="aviso">A correção negativa zerou a dose total (${fmt(d.doseTotal)} U).</div>`;
  else if (fx && cfg.faixaMin <= Number(f.elements.glicose.value) && Number(f.elements.glicose.value) < cfg.alvo && !cfg.correcaoNegativa) aviso = `<div class="aviso" style="background:var(--superficie-2)">Glicose abaixo do alvo (${cfg.alvo}) — correção fica 0.</div>`;
  $('#calc-preview').innerHTML = `
    <div><div class="rot">Dose refeição</div><div class="v">${fmt(d.doseCarbo)}</div></div>
    <div><div class="rot">Correção</div><div class="v">${fmt(d.doseCorrecao)}</div></div>
    <div class="total"><div class="rot">Total (U)</div><div class="v">${fmt(d.doseTotal)}</div></div>${aviso}`;
}

async function salvarRegistro(e) {
  e.preventDefault();
  const f = $('#form-reg');
  const corpo = Object.fromEntries(new FormData(f));
  try {
    if (editando) await api('PUT', '/api/registros/' + editando.id, corpo);
    else await api('POST', '/api/registros', corpo);
    $('#modal').close();
    toast(editando ? 'Registro atualizado' : 'Registro salvo ✓');
    await carregar();
  } catch (err) { $('#reg-erro').textContent = err.message; }
}

async function excluirRegistro() {
  if (!editando || !confirm('Excluir este registro?')) return;
  await api('DELETE', '/api/registros/' + editando.id);
  $('#modal').close();
  toast('Registro excluído');
  await carregar();
}

/* ---------- Navegação ---------- */
function irPara(aba) {
  abaAtual = aba; localSet('aba', aba);
  $$('.aba').forEach(s => s.classList.toggle('ativa', s.id === 'aba-' + aba));
  $$('.nav button').forEach(b => b.classList.toggle('ativo', b.dataset.aba === aba));
  $('.periodo').style.visibility = (aba === 'painel' || aba === 'graficos') ? 'visible' : 'hidden';
  render();
}

function render() {
  if (abaAtual === 'painel') renderPainel();
  if (abaAtual === 'graficos') renderGraficos();
  if (abaAtual === 'tabela') renderTabela();
  if (abaAtual === 'alimentos') { renderAlimentos(); renderTesteConta(); }
  if (abaAtual === 'ajustes') renderAjustes();
}

/* ---------- Alimentos ---------- */
function renderAlimentos() {
  const q = Calc.norm($('#busca-alimento').value);
  const lista = [...estado.alimentos]
    .filter(a => !q || Calc.norm([a.nome, ...(a.apelidos || [])].join(' ')).includes(q))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  $('#lista-alimentos').innerHTML = lista.length ? lista.map(a => `
    <button class="alimento" data-alimento="${esc(a.id)}" type="button">
      <span class="al-nome"><b>${esc(a.nome)}</b><small>${esc(a.fonte || '')}</small></span>
      <span class="al-carbo"><b>${fmt(a.carbo100, 1)} g</b><small>por 100 ${esc(a.unidade)}${a.carboUnidade ? ` · 1 un = ${fmt(a.carboUnidade, 1)} g carb` : ''}${a.gUnidade ? ` · 1 un = ${fmt(a.gUnidade, 0)} ${esc(a.unidade)}` : ''}</small></span>
    </button>`).join('') : '<div class="vazio">Nenhum alimento encontrado.</div>';
}

function renderTesteConta() {
  const t = $('#teste-conta').value;
  if (!t.trim()) { $('#teste-resultado').innerHTML = ''; return; }
  const c = Calc.contarCarbo(t, estado.alimentos);
  const d = Calc.doses(c.completo ? c.total : null, null, estado.config);
  $('#teste-resultado').innerHTML = `<ul>${c.itens.map(i => `<li class="${i.status === 'ok' ? 'ok' : 'erro-item'}"><span>${esc(i.texto)}</span>
    <span class="cc-nome">${i.status === 'ok' ? esc(i.nome) : i.status === 'sem-qtd' ? '⚠ falta a quantidade' : i.status === 'sem-peso' ? '⚠ falta o peso de 1 unidade' : '⚠ não está na tabela'}</span>
    <b>${i.carbo !== null ? fmt(i.carbo, 1) + ' g' : '?'}</b></li>`).join('')}</ul>
    <div class="cc-total">${c.completo ? `Total: <b>${fmt(c.total, 1)} g</b> → dose da refeição <b>${fmt(d.doseCarbo)} U</b>` : 'Conta incompleta'}</div>`;
}

let alimentoEditando = null;
function abrirAlimento(a) {
  alimentoEditando = a || null;
  const f = $('#form-alimento');
  f.reset(); $('#alimento-erro').textContent = '';
  $('#alimento-titulo').textContent = a ? 'Editar alimento' : 'Novo alimento';
  $('#btn-excluir-alimento').hidden = !a;
  if (a) {
    f.elements.nome.value = a.nome; f.elements.carbo100.value = a.carbo100; f.elements.unidade.value = a.unidade;
    f.elements.fonte.value = a.fonte || ''; f.elements.apelidos.value = (a.apelidos || []).join(', ');
    f.elements.gUnidade.value = a.gUnidade || ''; f.elements.carboUnidade.value = a.carboUnidade || ''; f.elements.porcaoPadrao.value = a.porcaoPadrao || '';
  }
  $('#modal-alimento').showModal();
}

async function carregar() {
  estado = await api('GET', '/api/estado');
  render();
}

function mostrarLogin() { $('#app').hidden = true; $('#tela-login').hidden = false; $('#pin').focus(); }

async function iniciar() {
  $('#sel-refeicao').innerHTML = Calc.REFEICOES.map(r => `<option>${r}</option>`).join('');
  $$('.periodo button').forEach(b => {
    b.classList.toggle('ativo', b.dataset.periodo === periodo);
    b.onclick = () => { periodo = b.dataset.periodo; localSet('periodo', periodo); $$('.periodo button').forEach(x => x.classList.toggle('ativo', x === b)); render(); };
  });
  $$('.nav button').forEach(b => b.onclick = () => irPara(b.dataset.aba));
  $('#btn-novo').onclick = () => abrirModal();
  $('#fechar').onclick = () => $('#modal').close();
  $('#form-reg').addEventListener('submit', salvarRegistro);
  $('#form-reg').addEventListener('input', e => { if (['carbo', 'glicose'].includes(e.target.name)) atualizarPreview(); });
  $('#sel-refeicao').addEventListener('change', renderSugestoes);
  $('#sugestoes').addEventListener('click', e => {
    const b = e.target.closest('[data-sug]'); if (!b) return;
    const s = sugestoesAtuais[b.dataset.sug], f = $('#form-reg');
    f.elements.alimentos.value = s.alimentos;
    f.elements.carboFonte.value = 'tabela';
    renderConta();
    atualizarPreview();
  });
  // Digitou nos alimentos → refaz a conta; digitou no carbo → vira valor manual
  $('#form-reg').elements.alimentos.addEventListener('input', () => { renderConta(); atualizarPreview(); });
  $('#form-reg').elements.carbo.addEventListener('input', () => { $('#form-reg').elements.carboFonte.value = 'manual'; renderConta(); });

  // Calendário: mês
  const irMes = m => { calMes = m; renderCalendario(); };
  $('#cal-ant').onclick = () => irMes(mudarMes(calMes, -1));
  $('#cal-prox').onclick = () => irMes(mudarMes(calMes, 1));
  $('#cal-mes').onchange = e => { if (e.target.value) irMes(e.target.value); };
  $('.mes-btn').addEventListener('click', e => { try { $('#cal-mes').showPicker(); e.preventDefault(); } catch { } });

  // Alimentos
  $('#btn-novo-alimento').onclick = () => abrirAlimento();
  $('#busca-alimento').oninput = renderAlimentos;
  $('#teste-conta').oninput = renderTesteConta;
  $('#lista-alimentos').addEventListener('click', e => {
    const el = e.target.closest('[data-alimento]');
    if (el) abrirAlimento(estado.alimentos.find(a => a.id === el.dataset.alimento));
  });
  $('#form-alimento').addEventListener('submit', async e => {
    e.preventDefault();
    const corpo = Object.fromEntries(new FormData(e.target));
    try {
      if (alimentoEditando) await api('PUT', '/api/alimentos/' + alimentoEditando.id, corpo);
      else await api('POST', '/api/alimentos', corpo);
      $('#modal-alimento').close(); toast('Alimento salvo ✓'); await carregar();
    } catch (err) { $('#alimento-erro').textContent = err.message; }
  });
  $('#btn-excluir-alimento').onclick = async () => {
    if (!alimentoEditando || !confirm(`Excluir "${alimentoEditando.nome}" da tabela?`)) return;
    await api('DELETE', '/api/alimentos/' + alimentoEditando.id);
    $('#modal-alimento').close(); toast('Alimento excluído'); await carregar();
  };

  // Insulina lenta
  $('#form-basal').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('POST', '/api/basal', Object.fromEntries(new FormData(e.target)));
      $('#modal-basal').close(); toast('Insulina lenta salva ✓'); await carregar();
    } catch (err) { $('#basal-erro').textContent = err.message; }
  });
  $('#btn-excluir-basal').onclick = async () => {
    if (!basalEditando) return;
    await api('DELETE', '/api/basal/' + basalEditando.id);
    $('#modal-basal').close(); toast('Marcação removida'); await carregar();
  };
  $$('[data-fechar]').forEach(b => b.onclick = () => b.closest('dialog').close());
  $('#btn-excluir').onclick = excluirRegistro;
  $('#filtro-mes').onchange = () => { localSet('mes', $('#filtro-mes').value); renderTabela(); };
  // Abrir registro ao tocar em item/célula/linha
  document.addEventListener('click', e => {
    const el = e.target.closest('.item[data-id], .calendario td[data-id], .btn-ico[data-id], .cartao-reg[data-id]');
    if (el) abrirModal(estado.registros.find(r => r.id === el.dataset.id));
  });
  $('#form-config').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const corpo = Object.fromEntries(new FormData(e.target));
      corpo.correcaoNegativa = e.target.elements.correcaoNegativa.checked;
      estado.config = await api('PUT', '/api/config', corpo);
      renderAjustes(); $('#config-ok').textContent = 'Salvo ✓'; setTimeout(() => $('#config-ok').textContent = '', 2000);
    } catch (err) { $('#config-ok').textContent = err.message; }
  });
  $('#form-login').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('POST', '/api/login', { pin: $('#pin').value }); $('#tela-login').hidden = true; $('#app').hidden = false; await carregar(); }
    catch (err) { $('#login-erro').textContent = err.message; }
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
  matchMedia('(max-width: 699px)').addEventListener('change', render); // girou o celular / mudou o tamanho

  const sessao = await api('GET', '/api/sessao');
  if (!sessao.logado) return mostrarLogin();
  $('#app').hidden = false;
  irPara(abaAtual);
  await carregar();
}

iniciar();
