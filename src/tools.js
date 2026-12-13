// Ferramentas do Método PVP — cada planilha do kit vira uma ferramenta com colunas e cálculos.
// type: text | number | select | computed. "computed" é calculado no servidor (não editável).

const num = (v) => (v === '' || v == null || isNaN(Number(String(v).replace(',', '.'))) ? null : Number(String(v).replace(',', '.')));
const pct = (v) => (v == null ? '' : `${(v * 100).toFixed(1).replace('.', ',')}%`);

const maturityLabel = (n) => n == null ? '' : n <= 1 ? 'Inicial' : n <= 2 ? 'Básico' : n <= 3 ? 'Em desenvolvimento' : n <= 4 ? 'Estruturado' : 'Excelência';
const LMH = ['Baixo', 'Médio', 'Alto'];
const NINE = {
  'Baixo-Baixo': ['Risco', 'Plano de ação imediato ou desligamento'],
  'Baixo-Médio': ['Enigma', 'Investigar causa: fit de função ou falta de suporte'],
  'Baixo-Alto': ['Aposta Arriscada', 'Redirecionar para função com melhor fit'],
  'Médio-Baixo': ['Mantenedor Limitado', 'Manter na função, sem investimento adicional por ora'],
  'Médio-Médio': ['Mantenedor Sólido', 'Desenvolver com plano estruturado de médio prazo'],
  'Médio-Alto': ['Forte Potencial', 'Priorizar desenvolvimento e dar mais desafios'],
  'Alto-Baixo': ['Especialista Eficaz', 'Manter engajado; considerar mentor técnico'],
  'Alto-Médio': ['Alto Desempenho', 'Preparar para maior responsabilidade'],
  'Alto-Alto': ['Estrela / Sucessor', 'Reter, acelerar desenvolvimento e plano de sucessão'],
};
const FASES_PVP = ['Pré-Vendas', 'Vendas', 'Pós-Vendas'];
const ETAPAS = [
  ['Prospecção', 'Pré-Vendas'], ['Qualificação', 'Pré-Vendas'], ['Diagnóstico / Reunião', 'Vendas'], ['Proposta', 'Vendas'],
  ['Negociação', 'Vendas'], ['Fechamento', 'Vendas'], ['Onboarding', 'Pós-Vendas'], ['Retenção / Expansão', 'Pós-Vendas'],
];
const RACI = ['', 'R', 'A', 'C', 'I'];

const TOOLS = {
  maturidade: {
    title: 'Grid de Maturidade Comercial', phase: 0, clientEditable: false,
    help: 'Avalie de 1 (inicial) a 5 (excelência) cada pilar. Nota final = média ponderada.',
    fixedRows: true,
    columns: [
      { key: 'pilar', label: 'Pilar', type: 'text', readonly: true },
      { key: 'nota', label: 'Nota (1-5)', type: 'select', options: ['', '1', '2', '3', '4', '5'] },
      { key: 'peso', label: 'Peso', type: 'number' },
      { key: 'ponderada', label: 'Nota ponderada', type: 'computed' },
      { key: 'diag', label: 'Diagnóstico', type: 'computed' },
      { key: 'obs', label: 'Observações', type: 'text', wide: true },
    ],
    defaultRows: [
      ['Processo', 'Existência, documentação e adesão real ao processo comercial (funil, etapas, playbooks)'],
      ['Pessoas', 'Competências, papéis definidos, performance e desenvolvimento do time'],
      ['Tecnologia / CRM', 'Ferramenta usada, taxa de adoção pelo time e qualidade dos dados'],
      ['Indicadores', 'KPIs acompanhados, forecast confiável, cadência de reporte'],
      ['Liderança Comercial', 'Gestão de pipeline, cadência de reuniões, coaching do time'],
    ].map(([pilar, obs]) => ({ pilar, nota: '', peso: '1', obs })),
    compute(rows) {
      let sw = 0, sp = 0, filled = 0;
      rows.forEach((r) => {
        const n = num(r.nota), w = num(r.peso) ?? 1;
        r.ponderada = n == null ? '' : n * w;
        r.diag = maturityLabel(n);
        if (n != null) { filled++; sw += w; sp += n * w; }
      });
      const score = filled === rows.length && sw ? sp / sw : null;
      return { score, label: maturityLabel(score), text: score == null ? 'Preencha todos os pilares' : `Nota final: ${score.toFixed(2).replace('.', ',')} — ${maturityLabel(score)}` };
    },
  },

  gut: {
    title: 'Matriz GUT — Priorização de Problemas', phase: 0, clientEditable: false,
    help: 'Gravidade × Urgência × Tendência (1 a 5 cada). Score máximo 125 — quanto maior, mais urgente.',
    columns: [
      { key: 'problema', label: 'Problema identificado', type: 'text', wide: true },
      { key: 'pilar', label: 'Pilar relacionado', type: 'select', options: ['', 'Processo', 'Pessoas', 'Tecnologia / CRM', 'Indicadores', 'Liderança Comercial'] },
      { key: 'g', label: 'G', type: 'select', options: ['', '1', '2', '3', '4', '5'] },
      { key: 'u', label: 'U', type: 'select', options: ['', '1', '2', '3', '4', '5'] },
      { key: 't', label: 'T', type: 'select', options: ['', '1', '2', '3', '4', '5'] },
      { key: 'score', label: 'Score', type: 'computed' },
      { key: 'rank', label: 'Prioridade', type: 'computed' },
    ],
    compute(rows) {
      rows.forEach((r) => {
        const g = num(r.g), u = num(r.u), t = num(r.t);
        r.score = g && u && t ? g * u * t : '';
      });
      const scores = rows.map((r) => r.score).filter((s) => s !== '').sort((a, b) => b - a);
      rows.forEach((r) => { r.rank = r.score === '' ? '' : `${scores.indexOf(r.score) + 1}º`; });
      const top = rows.filter((r) => r.score !== '').sort((a, b) => b.score - a.score).slice(0, 3);
      return { top, text: top.length ? `Top prioridade: ${top[0].problema} (score ${top[0].score})` : 'Nenhum problema pontuado' };
    },
  },

  asis: {
    title: 'Mapeamento do Funil — AS IS', phase: 1, clientEditable: true,
    help: 'Uma linha por etapa real do funil. A conversão é calculada a partir da quantidade de oportunidades da etapa anterior.',
    columns: [
      { key: 'etapa', label: 'Etapa', type: 'text' },
      { key: 'fase', label: 'Fase PVP', type: 'select', options: ['', ...FASES_PVP] },
      { key: 'resp', label: 'Responsável', type: 'text' },
      { key: 'ferramenta', label: 'Ferramenta usada', type: 'text' },
      { key: 'tempo', label: 'Tempo médio (dias)', type: 'number' },
      { key: 'qtd', label: 'Qtd. oportunidades', type: 'number' },
      { key: 'conv', label: 'Conversão', type: 'computed' },
      { key: 'obs', label: 'Observações / gargalos', type: 'text', wide: true },
    ],
    defaultRows: ETAPAS.map(([etapa, fase]) => ({ etapa, fase })),
    compute(rows) {
      let prev = null;
      rows.forEach((r, i) => {
        const q = num(r.qtd);
        r.conv = q == null ? '' : i === 0 ? '100%' : prev ? pct(q / prev) : '';
        prev = q;
      });
      const qs = rows.map((r) => num(r.qtd));
      const first = qs[0], last = [...qs].reverse().find((q) => q != null);
      const e2e = first && last != null ? last / first : null;
      return { e2e, text: e2e == null ? 'Preencha as quantidades' : `Conversão ponta a ponta: ${pct(e2e)}` };
    },
  },

  raci: {
    title: 'Matriz RACI — Processo Comercial', phase: 1, clientEditable: true,
    help: 'R = Responsável, A = Aprovador, C = Consultado, I = Informado. Mais de um R = duplicidade; nenhum R = atividade órfã.',
    columns: [
      { key: 'atividade', label: 'Atividade', type: 'text', wide: true },
      { key: 'sdr', label: 'SDR', type: 'select', options: RACI },
      { key: 'vendedor', label: 'Vendedor', type: 'select', options: RACI },
      { key: 'gestor', label: 'Gestor Comercial', type: 'select', options: RACI },
      { key: 'mkt', label: 'Marketing', type: 'select', options: RACI },
      { key: 'cs', label: 'Pós-Vendas / CS', type: 'select', options: RACI },
      { key: 'alerta', label: 'Alerta', type: 'computed' },
      { key: 'obs', label: 'Observações', type: 'text' },
    ],
    defaultRows: ['Prospectar novos leads', 'Qualificar lead (BANT/critério do cliente)', 'Conduzir diagnóstico / reunião de descoberta',
      'Elaborar e enviar proposta', 'Negociar condições comerciais', 'Fechar e registrar venda no CRM', 'Conduzir onboarding do cliente',
      'Acompanhar satisfação, recompra e expansão'].map((atividade) => ({ atividade })),
    compute(rows) {
      let orf = 0, dup = 0;
      rows.forEach((r) => {
        const vals = ['sdr', 'vendedor', 'gestor', 'mkt', 'cs'].map((k) => r[k]);
        if (!vals.some(Boolean)) { r.alerta = ''; return; }
        const rs = vals.filter((v) => v === 'R').length;
        r.alerta = rs === 0 ? '⚠ Órfã (sem R)' : rs > 1 ? '⚠ R duplicado' : '✓';
        if (rs === 0) orf++; if (rs > 1) dup++;
      });
      return { orf, dup, text: `${orf} atividade(s) órfã(s) · ${dup} com responsabilidade duplicada` };
    },
  },

  competencias: {
    title: 'Matriz de Competências', phase: 2, clientEditable: false,
    help: 'Uma linha por Pessoa + Competência. Gap = Nível exigido − Nível atual (1 a 5). Gap ≥ 2 = prioridade alta.',
    columns: [
      { key: 'nome', label: 'Nome', type: 'text' },
      { key: 'funcao', label: 'Função', type: 'text' },
      { key: 'comp', label: 'Competência', type: 'text', wide: true },
      { key: 'tipo', label: 'Tipo', type: 'select', options: ['', 'Hard Skill', 'Soft Skill'] },
      { key: 'exigido', label: 'Exigido', type: 'select', options: ['', '1', '2', '3', '4', '5'] },
      { key: 'atual', label: 'Atual', type: 'select', options: ['', '1', '2', '3', '4', '5'] },
      { key: 'gap', label: 'Gap', type: 'computed' },
      { key: 'prio', label: 'Prioridade', type: 'computed' },
    ],
    compute(rows) {
      let alta = 0;
      rows.forEach((r) => {
        const e = num(r.exigido), a = num(r.atual);
        r.gap = e != null && a != null ? e - a : '';
        r.prio = r.gap === '' ? '' : r.gap <= 0 ? 'Sem gap' : r.gap <= 1 ? 'Baixa' : 'Alta';
        if (r.prio === 'Alta') alta++;
      });
      return { alta, text: `${alta} gap(s) de prioridade alta → viram plano de treinamento na Fase 4` };
    },
  },

  ninebox: {
    title: 'Nine Box — Desempenho × Potencial', phase: 2, clientEditable: false,
    help: 'Desempenho = resultado entregue hoje. Potencial = capacidade de crescer. Quadrante e recomendação são automáticos.',
    columns: [
      { key: 'nome', label: 'Nome', type: 'text' },
      { key: 'funcao', label: 'Função', type: 'text' },
      { key: 'desemp', label: 'Desempenho', type: 'select', options: ['', ...LMH] },
      { key: 'pot', label: 'Potencial', type: 'select', options: ['', ...LMH] },
      { key: 'quad', label: 'Quadrante', type: 'computed' },
      { key: 'rec', label: 'Recomendação', type: 'computed' },
      { key: 'obs', label: 'Observações', type: 'text', wide: true },
    ],
    compute(rows) {
      rows.forEach((r) => {
        const q = NINE[`${r.desemp}-${r.pot}`];
        r.quad = q ? q[0] : ''; r.rec = q ? q[1] : '';
      });
      const risco = rows.filter((r) => ['Risco', 'Enigma', 'Aposta Arriscada'].includes(r.quad)).length;
      return { risco, text: `${risco} pessoa(s) em quadrante de atenção — cruzar com gargalos da Fase 1 antes de decidir` };
    },
  },

  tobe: {
    title: 'Funil Comercial — TO BE', phase: 3, clientEditable: false,
    help: 'Quantidade atual (da Fase 1) e meta de conversão por etapa. A quantidade projetada é calculada em cascata.',
    columns: [
      { key: 'etapa', label: 'Etapa', type: 'text' },
      { key: 'fase', label: 'Fase PVP', type: 'select', options: ['', ...FASES_PVP] },
      { key: 'funcao', label: 'Responsável / função', type: 'text' },
      { key: 'atual', label: 'Qtd. atual (AS IS)', type: 'number' },
      { key: 'meta', label: 'Meta conversão (%)', type: 'number' },
      { key: 'proj', label: 'Qtd. projetada', type: 'computed' },
      { key: 'entregavel', label: 'Entregável', type: 'text' },
      { key: 'kpi', label: 'Indicador-chave', type: 'text' },
    ],
    defaultRows: ETAPAS.map(([etapa, fase]) => ({ etapa, fase })),
    compute(rows) {
      let prev = null;
      rows.forEach((r, i) => {
        const m = num(r.meta); const base = i === 0 ? num(r.atual) : prev;
        const mm = m == null ? null : m > 1 ? m / 100 : m;
        r.proj = base != null && mm != null ? Math.round(base * mm) : '';
        prev = r.proj === '' ? null : r.proj;
      });
      const first = num(rows[0]?.atual); const lastAs = num(rows[rows.length - 1]?.atual); const lastTo = rows[rows.length - 1]?.proj;
      return { text: first ? `Ponta a ponta — AS IS: ${lastAs != null ? pct(lastAs / first) : '—'} · TO BE: ${lastTo !== '' && lastTo != null ? pct(lastTo / first) : '—'}` : 'Preencha a quantidade da 1ª etapa' };
    },
  },

  funcoes: {
    title: 'Mapa de Funções × Pessoas', phase: 3, clientEditable: false,
    help: 'Uma linha por função do novo processo. Use o Nine Box e o perfil comportamental (Fase 2) para avaliar o fit.',
    columns: [
      { key: 'funcao', label: 'Função (PVP)', type: 'text' },
      { key: 'pessoa', label: 'Pessoa alocada', type: 'text' },
      { key: 'disc', label: 'Perfil DISC', type: 'select', options: ['', 'D', 'I', 'S', 'C'] },
      { key: 'nine', label: 'Nine Box', type: 'select', options: ['', ...Object.values(NINE).map((v) => v[0])] },
      { key: 'fit', label: 'Fit com a função', type: 'select', options: ['', 'Alto', 'Médio', 'Baixo'] },
      { key: 'acao', label: 'Ação recomendada', type: 'text', wide: true },
    ],
    defaultRows: ['Hunter', 'Closer / Especialista', 'SDR', 'Customer Success / Pós-Vendas', 'Gestor Comercial'].map((funcao) => ({ funcao })),
    compute(rows) {
      const baixo = rows.filter((r) => r.fit === 'Baixo').length;
      const vazias = rows.filter((r) => r.funcao && !r.pessoa).length;
      return { text: `${vazias} função(ões) sem pessoa · ${baixo} com fit baixo` };
    },
  },

  kpis: {
    title: 'Indicadores por Etapa (KPIs do PVP)', phase: 3, clientEditable: true,
    help: 'KPIs oficiais por macro-etapa. Esta lista alimenta o painel de governança da Fase 5 (coluna "Valor atual").',
    columns: [
      { key: 'fase', label: 'Fase PVP', type: 'select', options: ['', ...FASES_PVP] },
      { key: 'kpi', label: 'KPI', type: 'text' },
      { key: 'meta', label: 'Meta', type: 'text' },
      { key: 'como', label: 'Como medir', type: 'text', wide: true },
      { key: 'freq', label: 'Frequência', type: 'select', options: ['', 'Diária', 'Semanal', 'Quinzenal', 'Mensal'] },
      { key: 'atual', label: 'Valor atual', type: 'text' },
    ],
    defaultRows: [
      ['Pré-Vendas', 'Volume de leads gerados'], ['Pré-Vendas', 'SLA de resposta ao lead'], ['Vendas', 'Taxa de conversão do funil'],
      ['Vendas', 'Ciclo médio de venda'], ['Vendas', 'Ticket médio'], ['Vendas', 'Forecast accuracy'],
      ['Pós-Vendas', 'NPS / CSAT'], ['Pós-Vendas', 'Churn'], ['Pós-Vendas', 'Taxa de recompra / expansão'],
    ].map(([fase, kpi]) => ({ fase, kpi })),
    compute(rows) {
      const def = rows.filter((r) => r.kpi && r.meta).length;
      return { text: `${def} de ${rows.filter((r) => r.kpi).length} KPIs com meta definida` };
    },
  },
};

function blankRow(tool) {
  return Object.fromEntries(tool.columns.map((c) => [c.key, '']));
}

function initialRows(tool) {
  const rows = (tool.defaultRows || []).map((r) => ({ ...blankRow(tool), ...r }));
  if (!tool.fixedRows) while (rows.length < Math.max(5, rows.length)) rows.push(blankRow(tool));
  return rows;
}

function evaluate(key, rows) {
  const tool = TOOLS[key];
  const copy = rows.map((r) => ({ ...r }));
  const summary = tool.compute(copy);
  return { rows: copy, summary };
}

module.exports = { TOOLS, initialRows, blankRow, evaluate, num };
