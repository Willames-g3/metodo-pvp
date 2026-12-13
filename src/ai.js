const Anthropic = require('@anthropic-ai/sdk');
const { betaZodOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { z } = require('zod');
const { TOOLS, evaluate } = require('./tools');

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';

const TrailSchema = z.object({
  resumo: z.string().describe('Resumo da estratégia da trilha para este cliente, em 3 a 6 frases.'),
  tarefas: z.array(z.object({
    fase: z.string().describe('Título exato da fase do método'),
    step_id: z.number().int().nullable().describe('ID da etapa do método em que a tarefa se baseia, ou null se for uma tarefa nova'),
    titulo: z.string(),
    descricao: z.string().describe('O que fazer, de forma prática e específica para este cliente'),
    porque: z.string().describe('Por que esta tarefa é importante para os objetivos deste cliente'),
    prioridade: z.enum(['alta', 'media', 'baixa']),
    departamento: z.string().nullable().describe('Departamento ou função responsável no cliente'),
    semana: z.number().int().describe('Semana do projeto em que a tarefa deve ser concluída, a partir de 1'),
  })),
});

function methodText(phases) {
  return phases.map((p) => [
    `## ${p.title}\n${p.description || ''}`,
    ...p.steps.map((s) => `- [step_id=${s.id}] ${s.title} (semana ${s.week ?? '?'}): ${s.description || ''}` +
      (s.deliverable ? ` | Entregável: ${s.deliverable}` : '') +
      (s.tool_key ? ` | Ferramenta: ${TOOLS[s.tool_key]?.title}` : '') +
      (s.form_title ? ` | Formulário para colaboradores: ${s.form_title}` : '')),
  ].join('\n')).join('\n\n');
}

function toolsText(toolRows) {
  return toolRows.map(({ key, rows }) => {
    const { rows: r, summary } = evaluate(key, rows);
    const filled = r.filter((row) => Object.entries(row).some(([k, v]) => v !== '' && v != null && !['pilar', 'etapa', 'fase', 'atividade', 'funcao', 'kpi', 'peso', 'obs'].includes(k)));
    if (!filled.length) return null;
    return `### ${TOOLS[key].title}\n${summary.text}\n${JSON.stringify(filled)}`;
  }).filter(Boolean).join('\n\n') || 'Nenhuma ferramenta preenchida ainda.';
}

async function generateTrail({ company, phases, members, toolRows }) {
  const client = new Anthropic();

  const system = `Você é o assistente do consultor comercial Willames Tenório, criador do Método PVP (Pré-Vendas, Vendas e Pós-Vendas).
Sua tarefa é montar uma trilha de ação personalizada para um cliente, SEMPRE dentro do método abaixo.

Regras:
- Use as fases e etapas do método como espinha dorsal. Mantenha as etapas essenciais de cada fase, na ordem do método.
- Personalize: adapte título e descrição de cada tarefa aos objetivos, ao segmento e ao time do cliente. Dê ênfase (prioridade alta, mais tarefas) às fases e pilares que mais servem aos objetivos.
- Você pode acrescentar tarefas específicas (step_id = null) quando o objetivo do cliente pedir, sempre encaixadas numa fase do método.
- Use dados das ferramentas já preenchidas (maturidade, GUT, etc.) para justificar prioridades.
- Distribua as tarefas em semanas realistas (o Diagnóstico 360° ocupa as semanas 1 e 2).
- Indique o departamento/função responsável usando os departamentos reais do cliente quando existirem.
- Escreva em português do Brasil, de forma objetiva e acionável. Entre 15 e 35 tarefas.

# Método PVP
${methodText(phases)}`;

  const deps = [...new Set(members.map((m) => m.departamento).filter(Boolean))];
  const user = `# Cliente: ${company.name}
Segmento: ${company.segment || 'não informado'}
Início do projeto: ${company.start_date || 'não definido'}
Departamentos cadastrados: ${deps.join(', ') || 'nenhum ainda'}
Colaboradores: ${members.map((m) => `${m.name} (${[m.cargo, m.funcao, m.departamento].filter(Boolean).join(' / ')})`).join('; ') || 'nenhum ainda'}

## Principais objetivos da empresa (escritos pelo consultor)
${company.objectives}

## Dados já levantados nas ferramentas
${toolsText(toolRows)}

Monte a trilha de ação personalizada.`;

  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: betaZodOutputFormat(TrailSchema) },
    system,
    messages: [{ role: 'user', content: user }],
  });

  if (response.stop_reason === 'refusal') throw new Error('A IA recusou este pedido. Revise o texto dos objetivos.');
  if (response.stop_reason === 'max_tokens') throw new Error('A resposta ficou longa demais. Tente objetivos mais objetivos.');
  if (!response.parsed_output) throw new Error('Não foi possível interpretar a resposta da IA.');
  return response.parsed_output;
}

module.exports = { generateTrail };
