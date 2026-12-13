const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'consultoria.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  segment TEXT,
  objectives TEXT,
  trail_summary TEXT,
  start_date TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('consultant','company_admin','member')),
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  funcao TEXT, cargo TEXT, departamento TEXT,
  invite_token TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS phases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  position INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  description TEXT,
  deliverable TEXT,
  form_id INTEGER REFERENCES forms(id) ON DELETE SET NULL,
  tool_key TEXT,
  week INTEGER
);

CREATE TABLE IF NOT EXISTS forms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  fields TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  phase TEXT,
  step_id INTEGER REFERENCES steps(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  rationale TEXT,
  priority TEXT DEFAULT 'media',
  department TEXT,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  form_id INTEGER REFERENCES forms(id) ON DELETE SET NULL,
  tool_key TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'a_fazer' CHECK (status IN ('a_fazer','em_andamento','concluida')),
  position INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS company_forms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  department TEXT,
  due_date TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_form_id INTEGER NOT NULL REFERENCES company_forms(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answers TEXT NOT NULL,
  submitted_at TEXT DEFAULT (datetime('now')),
  UNIQUE (company_form_id, user_id)
);

CREATE TABLE IF NOT EXISTS tool_data (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  tool_key TEXT NOT NULL,
  rows TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (company_id, tool_key)
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  text TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

function log(companyId, userId, text) {
  db.prepare('INSERT INTO activity (company_id, user_id, text) VALUES (?,?,?)').run(companyId, userId, text);
}

// ---------- Seed: consultor + método exemplo (substitua pelo seu) ----------
function seed() {
  const hasConsultant = db.prepare("SELECT 1 FROM users WHERE role='consultant'").get();
  if (!hasConsultant) {
    const email = process.env.ADMIN_EMAIL || 'consultor@exemplo.com';
    const pass = process.env.ADMIN_PASSWORD || 'trocar123';
    db.prepare("INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?, 'consultant')")
      .run('Consultor', email, bcrypt.hashSync(pass, 10));
    console.log(`Consultor criado: ${email} / ${pass}  (troque a senha!)`);
  }

  if (db.prepare('SELECT COUNT(*) c FROM phases').get().c > 0) return;

  const addForm = db.prepare('INSERT INTO forms (title, description, fields) VALUES (?,?,?)');
  const f = (title, desc, fields) => addForm.run(title, desc, JSON.stringify(fields)).lastInsertRowid;
  const fEntrevista = f('Entrevista estruturada — Time comercial',
    'Pré-entrevista do Diagnóstico 360°. Responda com sinceridade: não existe resposta certa, o objetivo é entender como a operação funciona na prática.', [
    { label: 'Descreva, passo a passo, como você conduz uma venda hoje (do primeiro contato ao fechamento).', type: 'textarea' },
    { label: 'Existe um processo comercial documentado que você segue?', type: 'select', options: ['Sim, e sigo na prática', 'Existe, mas não sigo', 'Não existe', 'Não sei'] },
    { label: 'Qual ferramenta você usa para registrar oportunidades?', type: 'select', options: ['CRM', 'Planilha', 'Caderno / WhatsApp', 'Nenhuma'] },
    { label: 'De 1 a 5, quanto você usa o CRM no dia a dia?', type: 'scale' },
    { label: 'Quais indicadores (metas, KPIs) você acompanha? Com que frequência?', type: 'textarea' },
    { label: 'De 1 a 5, quão claras são suas metas e como você é cobrado?', type: 'scale' },
    { label: 'Com que frequência você recebe feedback ou coaching do seu gestor?', type: 'select', options: ['Semanal', 'Mensal', 'Raramente', 'Nunca'] },
    { label: 'Quais são os 3 maiores obstáculos para vender mais hoje?', type: 'textarea' },
    { label: 'Se você pudesse mudar uma coisa na área comercial, o que seria?', type: 'textarea' },
  ]);
  const fColeta = f('Checklist de coleta documental',
    'Para a liderança: indique quais materiais existem e envie/descreva onde estão.', [
    { label: 'CRM utilizado (nome) e há quanto tempo', type: 'text' },
    { label: 'Existem planilhas de controle comercial? Quais?', type: 'textarea' },
    { label: 'Existem scripts de abordagem / prospecção?', type: 'select', options: ['Sim, documentados', 'Informais', 'Não'] },
    { label: 'Existe política comercial (descontos, comissão, prazos)?', type: 'select', options: ['Sim, documentada', 'Informal', 'Não'] },
    { label: 'Estrutura do time (quantas pessoas, funções, interno/externo/representantes)', type: 'textarea' },
    { label: 'Faturamento anual aproximado', type: 'select', options: ['Até R$ 5 milhões', 'R$ 5 – 30 milhões', 'Acima de R$ 30 milhões'] },
    { label: 'Links ou local dos documentos (drive, pasta, CRM)', type: 'textarea' },
  ]);
  const fComp = f('Autoavaliação de competências',
    'De 1 (inexistente) a 5 (domínio total), avalie seu nível atual. Alimenta a Matriz de Competências (Fase 2).', [
    { label: 'Prospecção ativa', type: 'scale' },
    { label: 'Qualificação de leads', type: 'scale' },
    { label: 'Diagnóstico / descoberta de necessidades', type: 'scale' },
    { label: 'Apresentação e proposta de valor', type: 'scale' },
    { label: 'Negociação e contorno de objeções', type: 'scale' },
    { label: 'Uso do CRM e organização do pipeline', type: 'scale' },
    { label: 'Pós-venda e relacionamento', type: 'scale' },
    { label: 'Em quais temas você gostaria de ser treinado?', type: 'textarea' },
  ]);

  // [fase, descrição, [[etapa, descrição, entregável, form_id, tool_key, semana]]]
  const method = [
    ['Fase 0 — Diagnóstico Comercial 360°', 'Raio-X da operação comercial em 2 semanas, antes de qualquer mudança estrutural.', [
      ['Kickoff do projeto', 'Alinhar expectativas, escopo, cronograma, interlocutores e acessos.', 'Ata de kickoff', null, null, 1],
      ['Coleta documental', 'Levantar CRM, planilhas, scripts e políticas comerciais existentes.', 'Inventário documental', fColeta, null, 1],
      ['Entrevistas estruturadas', 'Entrevistar liderança e principais pessoas do time comercial.', 'Registro das entrevistas', fEntrevista, null, 1],
      ['Observação de campo (shadowing)', 'Acompanhar reuniões, ligações ou visitas reais.', 'Notas de campo', null, null, 1],
      ['Grid de Maturidade Comercial', 'Avaliar de 1 a 5 os 5 pilares: Processo, Pessoas, Tecnologia/CRM, Indicadores, Liderança.', 'Radar de maturidade', null, 'maturidade', 2],
      ['Matriz GUT', 'Listar e priorizar objetivamente os problemas encontrados.', 'Ranking de problemas', null, 'gut', 2],
      ['Relatório de Diagnóstico 360°', 'Consolidar achados com plano de ação preliminar.', 'Relatório 360°', null, null, 2],
      ['Reunião de devolutiva', 'Apresentar resultados e próximos passos (proposta do projeto PVP completo).', 'Apresentação de devolutiva', null, null, 2],
    ]],
    ['Fase 1 — Processos', 'Entender o processo comercial real (AS IS) e quem é dono de cada atividade.', [
      ['Mapeamento do funil AS IS', 'Uma linha por etapa real do funil: responsável, ferramenta, tempo, volume e gargalos.', 'Funil AS IS', null, 'asis', 3],
      ['Matriz RACI', 'Definir R/A/C/I por atividade e identificar atividades órfãs ou duplicadas.', 'RACI do processo', null, 'raci', 3],
      ['Levar gargalos para a GUT', 'Gargalos e atividades sem dono entram na Matriz GUT antes do desenho TO BE.', 'GUT atualizada', null, 'gut', 4],
    ]],
    ['Fase 2 — Pessoas', 'Avaliar competências, desempenho e potencial do time comercial.', [
      ['Autoavaliação de competências', 'Cada colaborador avalia seu nível atual nas competências comerciais.', 'Autoavaliações', fComp, null, 4],
      ['Matriz de Competências', 'Comparar nível exigido x atual por pessoa e competência; gaps altos viram treinamento.', 'Mapa de gaps', null, 'competencias', 5],
      ['Nine Box', 'Classificar cada pessoa em Desempenho x Potencial.', 'Nine Box do time', null, 'ninebox', 5],
      ['Perfil comportamental (DISC)', 'Aplicar perfil comportamental para apoiar o fit de função na Fase 3.', 'Perfis DISC', null, null, 5],
    ]],
    ['Fase 3 — Blueprint do Processo (TO BE)', 'Desenhar o novo processo comercial: funil, funções e indicadores.', [
      ['Funil TO BE', 'Definir etapas do novo funil e metas de conversão; comparar AS IS x TO BE.', 'Funil TO BE', null, 'tobe', 6],
      ['Mapa de Funções × Pessoas', 'Alocar as pessoas certas nas funções redesenhadas (Hunter, Closer, SDR, CS, Gestor).', 'Mapa de funções', null, 'funcoes', 6],
      ['Indicadores por Etapa', 'Definir KPIs oficiais, metas, forma de medir e frequência.', 'Lista de KPIs', null, 'kpis', 7],
      ['Playbooks PVP', 'Documentar playbooks de Pré-Vendas, Vendas e Pós-Vendas.', 'Playbooks', null, null, 7],
    ]],
    ['Fase 4 — Implementação', 'Colocar o novo processo para rodar.', [
      ['Plano de treinamento', 'Transformar os gaps de competência em trilhas de treinamento.', 'Plano de treinamento', null, null, 8],
      ['Configurar funil no CRM', 'Refletir as etapas TO BE e campos obrigatórios no CRM.', 'CRM configurado', null, null, 8],
      ['Realocações de função', 'Executar as ações do Mapa de Funções × Pessoas.', 'Time realocado', null, null, 9],
      ['Implantação dos playbooks', 'Treinar o time nos playbooks e acompanhar a adesão em campo.', 'Adesão aos playbooks', null, null, 10],
    ]],
    ['Fase 5 — Governança', 'Acompanhar resultados com cadência e corrigir a rota.', [
      ['Dashboard de governança', 'Acompanhar os KPIs da Fase 3 com metas e valores atuais.', 'Dashboard ativo', null, 'kpis', 11],
      ['Rituais de gestão comercial', 'Reuniões semanais de pipeline, forecast mensal e 1:1 de coaching.', 'Agenda de rituais', null, null, 11],
      ['Revisão de resultados e encerramento', 'Comparar antes x depois e transferir autonomia para a liderança.', 'Relatório final', null, null, 12],
    ]],
  ];
  const addPhase = db.prepare('INSERT INTO phases (position,title,description) VALUES (?,?,?)');
  const addStep = db.prepare('INSERT INTO steps (phase_id,position,title,description,deliverable,form_id,tool_key,week) VALUES (?,?,?,?,?,?,?,?)');
  method.forEach(([t, d, steps], i) => {
    const pid = addPhase.run(i, t, d).lastInsertRowid;
    steps.forEach((s, j) => addStep.run(pid, j, ...s));
  });
}
seed();

module.exports = { db, log };
