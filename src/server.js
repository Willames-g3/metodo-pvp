const express = require('express');
const cookieSession = require('cookie-session');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { db, log } = require('./db');
const { TOOLS, initialRows, blankRow, evaluate, num } = require('./tools');
const { html, raw, layout, progressBar, STATUS, PRIO, ROLE, fmtDate } = require('./html');
const { generateTrail } = require('./ai');

const app = express();
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use(cookieSession({ name: 'pvp', secret: process.env.SESSION_SECRET || 'troque-este-segredo', maxAge: 30 * 864e5, sameSite: 'lax' }));

// ---------------- helpers ----------------
const q = {
  user: db.prepare('SELECT * FROM users WHERE id=?'),
  company: db.prepare('SELECT * FROM companies WHERE id=?'),
  members: db.prepare('SELECT * FROM users WHERE company_id=? ORDER BY role, name'),
  tasks: db.prepare(`SELECT t.*, u.name owner_name FROM tasks t LEFT JOIN users u ON u.id=t.owner_id WHERE t.company_id=? ORDER BY t.position, t.id`),
  forms: db.prepare('SELECT * FROM forms ORDER BY id'),
  form: db.prepare('SELECT * FROM forms WHERE id=?'),
  tool: db.prepare('SELECT * FROM tool_data WHERE company_id=? AND tool_key=?'),
};
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const token = () => crypto.randomBytes(18).toString('base64url');
const baseUrl = (req) => process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;

function phasesWithSteps() {
  const phases = db.prepare('SELECT * FROM phases ORDER BY position, id').all();
  const steps = db.prepare('SELECT s.*, f.title form_title FROM steps s LEFT JOIN forms f ON f.id=s.form_id ORDER BY position, id').all();
  return phases.map((p) => ({ ...p, steps: steps.filter((s) => s.phase_id === p.id) }));
}
function toolRows(cid, key) {
  const r = q.tool.get(cid, key);
  return r ? JSON.parse(r.rows) : initialRows(TOOLS[key]);
}
function flash(req, text, type = '') { req.session.flash = text && text.s !== undefined ? { html: text.s, type } : { text, type }; }
function render(req, res, title, body, extra = {}) {
  const user = req.user;
  const nav = !user ? [] : user.role === 'consultant'
    ? [['/consultor', 'Clientes'], ['/metodo', 'Método'], ['/formularios', 'Formulários']]
    : user.role === 'company_admin' ? [[`/empresas/${user.company_id}`, 'Painel'], ['/minhas', 'Minhas tarefas']] : [['/minhas', 'Minhas tarefas']];
  const f = req.session.flash; req.session.flash = null;
  res.send(layout({ title, user, body, nav, flash: f, ...extra }));
}

app.use((req, res, next) => {
  req.user = req.session.uid ? q.user.get(req.session.uid) : null;
  next();
});
function deny(req, res) { res.status(403); render(req, res, 'Acesso negado', html`<div class="card empty"><h2>Acesso negado</h2><p>Você não tem permissão para ver esta página.</p><a href="/">Voltar ao início</a></div>`); }
const auth = (req, res, next) => (req.user ? next() : res.redirect('/entrar'));
const consultant = (req, res, next) => (req.user?.role === 'consultant' ? next() : deny(req, res));
// consultor ou administrador da própria empresa
function companyAccess(req, res, next) {
  const cid = Number(req.params.cid);
  const u = req.user;
  if (u.role === 'consultant' || (u.role === 'company_admin' && u.company_id === cid)) {
    req.company = q.company.get(cid);
    return req.company ? next() : res.status(404).send('Empresa não encontrada');
  }
  deny(req, res);
}
const isConsultant = (req) => req.user.role === 'consultant';

// ---------------- auth ----------------
app.get('/entrar', (req, res) => render(req, res, 'Entrar', html`
<div class="auth card"><h1>Entrar</h1>
<form method="post"><label>E-mail<input name="email" type="email" required autofocus></label>
<label>Senha<input name="password" type="password" required></label><button>Entrar</button></form></div>`));

app.post('/entrar', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(req.body.email?.trim());
  if (!u || !u.password_hash || !bcrypt.compareSync(req.body.password || '', u.password_hash)) {
    flash(req, 'E-mail ou senha inválidos.', 'err'); return res.redirect('/entrar');
  }
  req.session.uid = u.id; res.redirect('/');
});
app.post('/sair', (req, res) => { req.session = null; res.redirect('/entrar'); });

app.get('/convite/:token', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE invite_token=?').get(req.params.token);
  if (!u) return render(req, res, 'Convite', html`<div class="auth card"><h1>Convite inválido</h1><p>Este link já foi usado ou expirou.</p></div>`);
  const c = q.company.get(u.company_id);
  render(req, res, 'Criar senha', html`<div class="auth card"><h1>Bem-vindo(a), ${u.name}</h1>
  <p class="muted">Você foi convidado(a) para o projeto de consultoria da <b>${c?.name}</b>. Crie sua senha de acesso.</p>
  <form method="post"><label>E-mail<input value="${u.email}" disabled></label>
  <label>Nova senha<input name="password" type="password" minlength="6" required></label><button>Criar acesso</button></form></div>`);
});
app.post('/convite/:token', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE invite_token=?').get(req.params.token);
  if (!u || (req.body.password || '').length < 6) return res.redirect(`/convite/${req.params.token}`);
  db.prepare('UPDATE users SET password_hash=?, invite_token=NULL WHERE id=?').run(bcrypt.hashSync(req.body.password, 10), u.id);
  log(u.company_id, u.id, `${u.name} ativou o acesso`);
  req.session.uid = u.id; res.redirect('/');
});

app.get('/', auth, (req, res) => {
  const u = req.user;
  res.redirect(u.role === 'consultant' ? '/consultor' : u.role === 'company_admin' ? `/empresas/${u.company_id}` : '/minhas');
});

// ---------------- consultor: clientes ----------------
app.get('/consultor', auth, consultant, (req, res) => {
  const companies = db.prepare(`SELECT c.*,
    (SELECT COUNT(*) FROM tasks WHERE company_id=c.id) total,
    (SELECT COUNT(*) FROM tasks WHERE company_id=c.id AND status='concluida') done,
    (SELECT COUNT(*) FROM tasks WHERE company_id=c.id AND status!='concluida' AND due_date < date('now')) late,
    (SELECT COUNT(*) FROM users WHERE company_id=c.id) people
    FROM companies c ORDER BY c.created_at DESC`).all();
  render(req, res, 'Clientes', html`
<div class="head"><h1>Clientes</h1></div>
<div class="grid2">
  <div>
  ${companies.length ? companies.map((c) => html`
    <a class="card company" href="/empresas/${c.id}">
      <div class="row"><h3>${c.name}</h3><span class="muted">${c.segment}</span></div>
      ${progressBar(c.done, c.total)}
      <div class="chips"><span>${c.people} pessoa(s)</span>${c.late ? html`<span class="late">${c.late} atrasada(s)</span>` : ''}
      ${!c.total ? html`<span class="warn">Sem trilha ainda</span>` : ''}</div>
    </a>`) : html`<div class="card empty">Nenhum cliente ainda. Cadastre o primeiro ao lado.</div>`}
  </div>
  <form class="card" method="post" action="/empresas">
    <h3>Novo cliente</h3>
    <label>Empresa<input name="name" required></label>
    <label>Segmento<input name="segment" placeholder="Ex.: Indústria de alimentos, B2B"></label>
    <label>Início do projeto<input name="start_date" type="date" value="${today()}"></label>
    <h4>Administrador da empresa</h4>
    <label>Nome<input name="admin_name" required></label>
    <label>E-mail<input name="admin_email" type="email" required></label>
    <label>Cargo<input name="admin_cargo" placeholder="Ex.: Diretor Comercial"></label>
    <button>Cadastrar cliente</button>
  </form>
</div>`);
});

app.post('/empresas', auth, consultant, (req, res) => {
  const b = req.body;
  if (db.prepare('SELECT 1 FROM users WHERE lower(email)=lower(?)').get(b.admin_email)) { flash(req, 'Já existe um usuário com esse e-mail.', 'err'); return res.redirect('/consultor'); }
  const cid = db.prepare('INSERT INTO companies (name, segment, start_date) VALUES (?,?,?)').run(b.name, b.segment, b.start_date || today()).lastInsertRowid;
  const t = token();
  db.prepare("INSERT INTO users (name,email,role,company_id,cargo,invite_token) VALUES (?,?, 'company_admin', ?,?,?)").run(b.admin_name, b.admin_email.trim(), cid, b.admin_cargo, t);
  log(cid, req.user.id, `Projeto criado para ${b.name}`);
  flash(req, html`Cliente criado. Envie o link de acesso para o administrador: <code>${baseUrl(req)}/convite/${t}</code>`);
  res.redirect(`/empresas/${cid}/trilha`);
});

// ---------------- painel da empresa ----------------
function companyTabs(req, active) {
  const c = req.company; const tabs = [['', 'Painel'], ['/trilha', 'Trilha de ação'], ['/ferramentas', 'Ferramentas'], ['/formularios', 'Formulários'], ['/equipe', 'Equipe']];
  return html`<div class="head"><div><h1>${c.name}</h1><span class="muted">${c.segment || ''}${c.start_date ? ` · início ${fmtDate(c.start_date)}` : ''}</span></div></div>
  <nav class="tabs">${tabs.map(([p, l]) => html`<a class="${active === p ? 'on' : ''}" href="/empresas/${c.id}${p}">${l}</a>`)}</nav>`;
}

function radar(rows) {
  const pts = rows.map((r) => num(r.nota) || 0); const n = pts.length; const R = 90, C = 120;
  const xy = (i, v) => { const a = (Math.PI * 2 * i) / n - Math.PI / 2; return [C + Math.cos(a) * R * (v / 5), C + Math.sin(a) * R * (v / 5)]; };
  const ring = (v) => rows.map((_, i) => xy(i, v).join(',')).join(' ');
  return raw(`<svg viewBox="0 0 240 240" class="radar">${[1, 2, 3, 4, 5].map((v) => `<polygon points="${ring(v)}" class="ring"/>`).join('')}
  <polygon points="${pts.map((v, i) => xy(i, v).join(',')).join(' ')}" class="area"/>
  ${rows.map((r, i) => { const [x, y] = xy(i, 6.1); return `<text x="${x}" y="${y}" text-anchor="middle">${String(r.pilar).replace(/&/g, '&amp;').replace(/</g, '&lt;')} (${pts[i] || '–'})</text>`; }).join('')}</svg>`);
}

app.get('/empresas/:cid', auth, companyAccess, (req, res) => {
  const c = req.company; const tasks = q.tasks.all(c.id); const phases = phasesWithSteps();
  const done = tasks.filter((t) => t.status === 'concluida').length;
  const doing = tasks.filter((t) => t.status === 'em_andamento');
  const late = tasks.filter((t) => t.status !== 'concluida' && t.due_date && t.due_date < today());
  const next = tasks.filter((t) => t.status !== 'concluida' && !(t.due_date && t.due_date < today())).sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9')).slice(0, 6);
  const members = q.members.all(c.id);
  const cforms = db.prepare(`SELECT cf.*, f.title, (SELECT COUNT(*) FROM responses r WHERE r.company_form_id=cf.id) answered FROM company_forms cf JOIN forms f ON f.id=cf.form_id WHERE cf.company_id=?`).all(c.id);
  const target = (cf) => members.filter((m) => !cf.department || m.departamento === cf.department).length;
  const ansTotal = cforms.reduce((s, cf) => s + cf.answered, 0); const ansExp = cforms.reduce((s, cf) => s + target(cf), 0);
  const mat = evaluate('maturidade', toolRows(c.id, 'maturidade')); const gut = evaluate('gut', toolRows(c.id, 'gut'));
  const phaseStats = phases.map((p) => { const ts = tasks.filter((t) => t.phase === p.title); return { title: p.title, total: ts.length, done: ts.filter((t) => t.status === 'concluida').length }; }).filter((p) => p.total);
  const byOwner = {}; tasks.forEach((t) => { const k = t.owner_name || t.department || 'Sem responsável'; byOwner[k] = byOwner[k] || { total: 0, done: 0 }; byOwner[k].total++; if (t.status === 'concluida') byOwner[k].done++; });
  const acts = db.prepare('SELECT a.*, u.name FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.company_id=? ORDER BY a.id DESC LIMIT 10').all(c.id);
  const current = phaseStats.find((p) => p.done < p.total);
  const taskLi = (t) => html`<li><span class="dot ${t.status}"></span><div><b>${t.title}</b><small class="muted">${t.phase} · ${t.owner_name || t.department || 'sem responsável'}${t.due_date ? ` · ${fmtDate(t.due_date)}` : ''}</small></div></li>`;

  render(req, res, c.name, html`${companyTabs(req, '')}
<div class="kpis">
  <div class="kpi"><small>Trilha concluída</small><b>${tasks.length ? Math.round((done / tasks.length) * 100) : 0}%</b><span class="muted">${done} de ${tasks.length} tarefas</span></div>
  <div class="kpi"><small>Fase atual</small><b class="sm">${current ? current.title.split('—')[0] : tasks.length ? 'Concluído' : '—'}</b><span class="muted">${current ? current.title.split('—')[1] || '' : ''}</span></div>
  <div class="kpi ${late.length ? 'bad' : ''}"><small>Atrasadas</small><b>${late.length}</b><span class="muted">${doing.length} em andamento</span></div>
  <div class="kpi"><small>Formulários respondidos</small><b>${ansExp ? Math.round((ansTotal / ansExp) * 100) : 0}%</b><span class="muted">${ansTotal} de ${ansExp} respostas</span></div>
  <div class="kpi"><small>Maturidade comercial</small><b>${mat.summary.score != null ? mat.summary.score.toFixed(1).replace('.', ',') : '—'}</b><span class="muted">${mat.summary.label || 'não avaliada'}</span></div>
</div>
${!tasks.length ? html`<div class="card empty">A trilha de ação ainda não foi criada. ${isConsultant(req) ? html`<a href="/empresas/${c.id}/trilha">Escrever objetivos e gerar trilha →</a>` : 'O consultor vai publicá-la em breve.'}</div>` : ''}
${c.trail_summary ? html`<div class="card"><h3>Estratégia da trilha</h3><p>${c.trail_summary}</p></div>` : ''}
<div class="grid2">
  <div class="card"><h3>Progresso por fase</h3>${phaseStats.map((p) => html`<div class="phase-line"><span>${p.title}</span>${progressBar(p.done, p.total)}</div>`)}
  ${!phaseStats.length ? html`<p class="muted">Sem tarefas.</p>` : ''}</div>
  <div class="card"><h3>Atrasadas</h3>${late.length ? html`<ul class="tasks">${late.map(taskLi)}</ul>` : html`<p class="muted">Nenhuma tarefa atrasada. 👏</p>`}
  <h3>Próximas</h3>${next.length ? html`<ul class="tasks">${next.map(taskLi)}</ul>` : html`<p class="muted">—</p>`}</div>
</div>
<div class="grid3">
  <div class="card"><h3>Maturidade comercial</h3>${mat.rows.some((r) => r.nota) ? radar(mat.rows) : html`<p class="muted">Grid de Maturidade ainda não aplicado.</p>`}</div>
  <div class="card"><h3>Problemas prioritários (GUT)</h3>${gut.summary.top.length ? html`<ol class="gut">${gut.summary.top.map((g) => html`<li><b>${g.problema}</b><small class="muted">${g.pilar} · score ${g.score}</small></li>`)}</ol>` : html`<p class="muted">Matriz GUT ainda não preenchida.</p>`}</div>
  <div class="card"><h3>Por responsável</h3>${Object.entries(byOwner).map(([k, v]) => html`<div class="phase-line"><span>${k}</span>${progressBar(v.done, v.total)}</div>`)}</div>
</div>
<div class="grid2">
  <div class="card"><h3>Formulários</h3>${cforms.length ? cforms.map((cf) => html`<div class="phase-line"><span>${cf.title}${cf.department ? ` · ${cf.department}` : ''}</span>${progressBar(cf.answered, target(cf))}</div>`) : html`<p class="muted">Nenhum formulário enviado.</p>`}</div>
  <div class="card"><h3>Atividade recente</h3><ul class="feed">${acts.map((a) => html`<li><small class="muted">${fmtDate(a.created_at)}</small> ${a.text}</li>`)}</ul></div>
</div>`);
});

// ---------------- trilha ----------------
app.get('/empresas/:cid/trilha', auth, companyAccess, (req, res) => {
  const c = req.company; const tasks = q.tasks.all(c.id); const members = q.members.all(c.id); const phases = phasesWithSteps();
  const groups = phases.map((p) => ({ title: p.title, tasks: tasks.filter((t) => t.phase === p.title) }));
  const other = tasks.filter((t) => !phases.some((p) => p.title === t.phase)); if (other.length) groups.push({ title: 'Outras', tasks: other });
  const cons = isConsultant(req);
  const sel = (name, opts, val) => html`<select name="${name}" onchange="this.form.submit()">${opts.map(([v, l]) => html`<option value="${v}" ${String(v) === String(val ?? '') ? 'selected' : ''}>${l}</option>`)}</select>`;
  const ownerOpts = [['', '— responsável —'], ...members.map((m) => [m.id, m.name])];

  render(req, res, `Trilha · ${c.name}`, html`${companyTabs(req, '/trilha')}
${cons ? html`<form class="card ai" method="post" action="/empresas/${c.id}/objetivos">
  <h3>Objetivos da empresa → Trilha personalizada com IA</h3>
  <p class="muted">Escreva os principais objetivos, dores e contexto do cliente. A IA monta a trilha de ação dentro do Método PVP, usando também o que já estiver preenchido nas ferramentas (maturidade, GUT, etc.).</p>
  <textarea name="objectives" rows="6" placeholder="Ex.: Aumentar o faturamento em 30% em 12 meses; o time de 8 vendedores externos não usa o CRM; queremos criar uma área de pré-vendas (SDR) e reduzir o ciclo de venda de 60 para 40 dias...">${c.objectives || ''}</textarea>
  <div class="row gap">
    <button name="action" value="ai" class="primary" data-loading="Gerando trilha… pode levar até 1 minuto">✨ Gerar trilha com IA</button>
    <button name="action" value="save" class="ghost">Só salvar objetivos</button>
    <button name="action" value="default" class="ghost" onclick="return confirm('Criar a trilha com todas as etapas padrão do método? Tarefas não concluídas serão substituídas.')">Usar método padrão (sem IA)</button>
  </div>
  ${tasks.length ? html`<small class="muted">Gerar uma nova trilha substitui as tarefas que ainda não foram concluídas.</small>` : ''}
</form>` : ''}
${groups.filter((g) => g.tasks.length).map((g) => html`
<section class="card phase"><h3>${g.title}</h3>
<table class="tt"><thead><tr><th>Tarefa</th><th>Prioridade</th><th>Responsável</th><th>Prazo</th><th>Status</th>${cons ? html`<th></th>` : ''}</tr></thead><tbody>
${g.tasks.map((t) => html`<tr class="${t.status} ${t.status !== 'concluida' && t.due_date && t.due_date < today() ? 'is-late' : ''}">
  <td><b>${t.title}</b>${t.description ? html`<p>${t.description}</p>` : ''}${t.rationale ? html`<p class="why">💡 ${t.rationale}</p>` : ''}
    <div class="chips">${t.department ? html`<span>${t.department}</span>` : ''}${t.tool_key ? html`<a href="/empresas/${c.id}/ferramentas/${t.tool_key}">🧰 ${TOOLS[t.tool_key]?.title}</a>` : ''}${t.form_id ? html`<a href="/empresas/${c.id}/formularios">📝 formulário</a>` : ''}</div></td>
  <td><span class="prio ${t.priority}">${PRIO[t.priority] || t.priority}</span></td>
  <td><form method="post" action="/tarefas/${t.id}">${sel('owner_id', ownerOpts, t.owner_id)}</form></td>
  <td><form method="post" action="/tarefas/${t.id}"><input type="date" name="due_date" value="${t.due_date || ''}" onchange="this.form.submit()"></form></td>
  <td><form method="post" action="/tarefas/${t.id}">${sel('status', Object.entries(STATUS), t.status)}</form></td>
  ${cons ? html`<td><form method="post" action="/tarefas/${t.id}/excluir" onsubmit="return confirm('Excluir tarefa?')"><button class="link">✕</button></form></td>` : ''}
</tr>`)}</tbody></table></section>`)}
${cons || req.user.role === 'company_admin' ? html`<form class="card" method="post" action="/empresas/${c.id}/tarefas"><h3>Adicionar tarefa</h3>
<div class="row gap wrap"><select name="phase">${phases.map((p) => html`<option>${p.title}</option>`)}</select>
<input name="title" placeholder="Título da tarefa" required class="grow"><input type="date" name="due_date">
<select name="priority"><option value="media">Média</option><option value="alta">Alta</option><option value="baixa">Baixa</option></select><button>Adicionar</button></div>
<input name="description" placeholder="Descrição (opcional)"></form>` : ''}`);
});

function insertTasks(cid, items) {
  const c = q.company.get(cid); const start = c.start_date || today();
  const ins = db.prepare('INSERT INTO tasks (company_id,phase,step_id,title,description,rationale,priority,department,form_id,tool_key,due_date,position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  db.transaction(() => {
    db.prepare("DELETE FROM tasks WHERE company_id=? AND status!='concluida'").run(cid);
    items.forEach((t, i) => ins.run(cid, t.phase, t.step_id, t.title, t.description, t.rationale, t.priority, t.department, t.form_id, t.tool_key, t.week ? addDays(start, t.week * 7 - 1) : null, i));
  })();
}

app.post('/empresas/:cid/objetivos', auth, consultant, companyAccess, async (req, res) => {
  const c = req.company; const action = req.body.action;
  db.prepare('UPDATE companies SET objectives=? WHERE id=?').run(req.body.objectives, c.id);
  const phases = phasesWithSteps(); const back = `/empresas/${c.id}/trilha`;
  if (action === 'save') { flash(req, 'Objetivos salvos.'); return res.redirect(back); }
  if (action === 'default') {
    insertTasks(c.id, phases.flatMap((p) => p.steps.map((s) => ({ phase: p.title, step_id: s.id, title: s.title, description: s.description, rationale: s.deliverable ? `Entregável: ${s.deliverable}` : null, priority: 'media', form_id: s.form_id, tool_key: s.tool_key, week: s.week }))));
    db.prepare('UPDATE companies SET trail_summary=NULL WHERE id=?').run(c.id);
    log(c.id, req.user.id, 'Trilha criada com o método padrão'); flash(req, 'Trilha padrão do método criada.'); return res.redirect(back);
  }
  if (!req.body.objectives?.trim()) { flash(req, 'Escreva os objetivos antes de gerar a trilha.', 'err'); return res.redirect(back); }
  try {
    const company = q.company.get(c.id);
    const toolData = Object.keys(TOOLS).map((key) => ({ key, rows: toolRows(c.id, key) }));
    const out = await generateTrail({ company, phases, members: q.members.all(c.id), toolRows: toolData });
    const stepById = Object.fromEntries(phases.flatMap((p) => p.steps.map((s) => [s.id, s])));
    insertTasks(c.id, out.tarefas.map((t) => {
      const s = stepById[t.step_id];
      return { phase: phases.find((p) => p.title === t.fase)?.title || (s && phases.find((p) => p.id === s.phase_id)?.title) || t.fase, step_id: s ? s.id : null, title: t.titulo, description: t.descricao, rationale: t.porque, priority: t.prioridade, department: t.departamento, form_id: s?.form_id || null, tool_key: s?.tool_key || null, week: t.semana };
    }));
    db.prepare('UPDATE companies SET trail_summary=? WHERE id=?').run(out.resumo, c.id);
    log(c.id, req.user.id, `Trilha personalizada gerada com IA (${out.tarefas.length} tarefas)`);
    flash(req, `Trilha personalizada criada com ${out.tarefas.length} tarefas. Revise, ajuste responsáveis e prazos.`);
  } catch (e) {
    console.error(e);
    const msg = /api[_ -]?key|auth|credential/i.test(String(e.message)) ? 'A chave da API da Anthropic não está configurada (variável ANTHROPIC_API_KEY).' : e.message;
    flash(req, `Não foi possível gerar a trilha: ${msg}`, 'err');
  }
  res.redirect(back);
});

app.post('/empresas/:cid/tarefas', auth, companyAccess, (req, res) => {
  const b = req.body; const max = db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM tasks WHERE company_id=?').get(req.company.id).p;
  db.prepare('INSERT INTO tasks (company_id,phase,title,description,priority,due_date,position) VALUES (?,?,?,?,?,?,?)').run(req.company.id, b.phase, b.title, b.description, b.priority, b.due_date || null, max);
  log(req.company.id, req.user.id, `${req.user.name} adicionou a tarefa "${b.title}"`);
  res.redirect(`/empresas/${req.company.id}/trilha`);
});

app.post('/tarefas/:id', auth, (req, res) => {
  const t = db.prepare('SELECT * FROM tasks WHERE id=?').get(req.params.id); const u = req.user;
  if (!t) return res.sendStatus(404);
  const full = u.role === 'consultant' || (u.role === 'company_admin' && u.company_id === t.company_id);
  const own = u.company_id === t.company_id && t.owner_id === u.id;
  if (!full && !own) return res.sendStatus(403);
  const b = req.body;
  if ('status' in b && STATUS[b.status]) {
    db.prepare("UPDATE tasks SET status=?, updated_at=datetime('now') WHERE id=?").run(b.status, t.id);
    if (b.status !== t.status) log(t.company_id, u.id, `${u.name} marcou "${t.title}" como ${STATUS[b.status].toLowerCase()}`);
  }
  if (full && 'owner_id' in b) db.prepare('UPDATE tasks SET owner_id=? WHERE id=?').run(b.owner_id || null, t.id);
  if (full && 'due_date' in b) db.prepare('UPDATE tasks SET due_date=? WHERE id=?').run(b.due_date || null, t.id);
  res.redirect(req.get('Referer') || '/');
});
app.post('/tarefas/:id/excluir', auth, consultant, (req, res) => {
  db.prepare('DELETE FROM tasks WHERE id=?').run(req.params.id); res.redirect(req.get('Referer') || '/');
});

// ---------------- ferramentas ----------------
app.get('/empresas/:cid/ferramentas', auth, companyAccess, (req, res) => {
  const c = req.company; const phases = phasesWithSteps();
  const byPhase = {}; Object.entries(TOOLS).forEach(([k, t]) => { (byPhase[t.phase] = byPhase[t.phase] || []).push([k, t]); });
  render(req, res, `Ferramentas · ${c.name}`, html`${companyTabs(req, '/ferramentas')}
${Object.entries(byPhase).map(([ph, tools]) => html`<h3 class="sec">${phases[ph]?.title || `Fase ${ph}`}</h3><div class="grid3">
${tools.map(([k, t]) => { const r = q.tool.get(c.id, k); const ev = evaluate(k, r ? JSON.parse(r.rows) : initialRows(t));
    return html`<a class="card tool" href="/empresas/${c.id}/ferramentas/${k}"><h4>${t.title}</h4><p class="muted">${ev.summary.text}</p><small class="muted">${r ? `Atualizado em ${fmtDate(r.updated_at)}` : 'Não iniciado'}</small></a>`; })}
</div>`)}`);
});

function toolEditable(req, key) { return isConsultant(req) || (req.user.role === 'company_admin' && TOOLS[key].clientEditable); }

app.get('/empresas/:cid/ferramentas/:key', auth, companyAccess, (req, res) => {
  const c = req.company; const key = req.params.key; const tool = TOOLS[key]; if (!tool) return res.sendStatus(404);
  const { rows, summary } = evaluate(key, toolRows(c.id, key)); const edit = toolEditable(req, key);
  const cell = (col, r, i) => {
    const v = r[col.key] ?? ''; const name = `rows[${i}][${col.key}]`;
    if (col.type === 'computed') return html`<td class="calc">${v}</td>`;
    if (!edit || col.readonly) return html`<td>${v}${col.readonly ? html`<input type="hidden" name="${name}" value="${v}">` : ''}</td>`;
    if (col.type === 'select') return html`<td><select name="${name}">${col.options.map((o) => html`<option ${String(o) === String(v) ? 'selected' : ''}>${o}</option>`)}</select></td>`;
    return html`<td class="${col.wide ? 'wide' : ''}"><input name="${name}" value="${v}" ${col.type === 'number' ? 'inputmode="decimal"' : ''}></td>`;
  };
  const extra = edit && !tool.fixedRows ? [blankRow(tool), blankRow(tool)] : [];
  render(req, res, tool.title, html`${companyTabs(req, '/ferramentas')}
<div class="card"><div class="row"><h2>${tool.title}</h2><a href="/empresas/${c.id}/ferramentas">← ferramentas</a></div>
<p class="muted">${tool.help}</p><div class="summary">${summary.text}</div>
${key === 'maturidade' && rows.some((r) => r.nota) ? html`<div class="radar-wrap">${radar(rows)}</div>` : ''}
${key === 'ninebox' ? nineBoxGrid(rows) : ''}
${key === 'asis' || key === 'tobe' ? funnelBars(key, rows) : ''}
<form method="post"><div class="scroll"><table class="sheet"><thead><tr>${tool.columns.map((col) => html`<th>${col.label}</th>`)}</tr></thead>
<tbody>${[...rows, ...extra].map((r, i) => html`<tr>${tool.columns.map((col) => cell(col, r, i))}</tr>`)}</tbody></table></div>
${edit ? html`<div class="row gap">${!tool.fixedRows ? html`<button type="button" class="ghost" data-add-row>+ Linha</button>` : ''}<button class="primary">Salvar e calcular</button></div>` : html`<p class="muted">Somente leitura — preenchido pelo consultor.</p>`}
</form></div>`);
});

function nineBoxGrid(rows) {
  const cells = [];
  ['Alto', 'Médio', 'Baixo'].forEach((pot) => ['Baixo', 'Médio', 'Alto'].forEach((des) => {
    cells.push({ pot, des, people: rows.filter((r) => r.pot === pot && r.desemp === des && r.nome).map((r) => r.nome) });
  }));
  return html`<div class="ninebox"><div class="axis-y">Potencial ↑</div><div class="nb">${cells.map((c) => html`<div class="nbc nb-${c.pot}-${c.des}"><small>${c.des} desemp. / ${c.pot} pot.</small>${c.people.map((p) => html`<span>${p}</span>`)}</div>`)}</div><div class="axis-x">Desempenho →</div></div>`;
}
function funnelBars(key, rows) {
  const vals = rows.map((r) => ({ etapa: r.etapa, a: num(r.qtd ?? r.atual), b: key === 'tobe' && r.proj !== '' ? Number(r.proj) : null })).filter((r) => r.etapa && (r.a != null || r.b != null));
  if (!vals.length) return '';
  const max = Math.max(...vals.map((v) => Math.max(v.a || 0, v.b || 0)), 1);
  return html`<div class="funnel">${vals.map((v) => html`<div class="fl"><span>${v.etapa}</span><div><i class="as" style="width:${((v.a || 0) / max) * 100}%">${v.a ?? ''}</i>${key === 'tobe' ? html`<i class="to" style="width:${((v.b || 0) / max) * 100}%">${v.b ?? ''}</i>` : ''}</div></div>`)}
  ${key === 'tobe' ? html`<small class="muted"><i class="lg as"></i> AS IS <i class="lg to"></i> TO BE</small>` : ''}</div>`;
}

app.post('/empresas/:cid/ferramentas/:key', auth, companyAccess, (req, res) => {
  const key = req.params.key; const tool = TOOLS[key]; if (!tool || !toolEditable(req, key)) return res.sendStatus(403);
  const editable = tool.columns.filter((c) => c.type !== 'computed').map((c) => c.key);
  let rows = Object.values(req.body.rows || {}).map((r) => Object.fromEntries(editable.map((k) => [k, String(r[k] ?? '').trim()])));
  if (!tool.fixedRows) rows = rows.filter((r) => Object.values(r).some(Boolean));
  db.prepare(`INSERT INTO tool_data (company_id, tool_key, rows, updated_at) VALUES (?,?,?,datetime('now'))
    ON CONFLICT(company_id, tool_key) DO UPDATE SET rows=excluded.rows, updated_at=excluded.updated_at`).run(req.company.id, key, JSON.stringify(rows));
  log(req.company.id, req.user.id, `${req.user.name} atualizou ${tool.title}`);
  flash(req, 'Salvo e recalculado.'); res.redirect(req.originalUrl);
});

// ---------------- formulários (por empresa) ----------------
app.get('/empresas/:cid/formularios', auth, companyAccess, (req, res) => {
  const c = req.company; const members = q.members.all(c.id);
  const cforms = db.prepare(`SELECT cf.*, f.title, f.description FROM company_forms cf JOIN forms f ON f.id=cf.form_id WHERE cf.company_id=? ORDER BY cf.id DESC`).all(c.id);
  const answeredBy = db.prepare('SELECT user_id FROM responses WHERE company_form_id=?');
  const deps = [...new Set(members.map((m) => m.departamento).filter(Boolean))];
  render(req, res, `Formulários · ${c.name}`, html`${companyTabs(req, '/formularios')}
<form class="card" method="post"><h3>Enviar formulário para a equipe</h3><div class="row gap wrap">
<select name="form_id" required>${q.forms.all().map((f) => html`<option value="${f.id}">${f.title}</option>`)}</select>
<select name="department"><option value="">Todos os colaboradores</option>${deps.map((d) => html`<option>${d}</option>`)}</select>
<label class="inline">Prazo <input type="date" name="due_date"></label><button>Enviar</button></div>
<small class="muted">Os colaboradores veem o formulário ao entrar no sistema.</small></form>
${cforms.map((cf) => { const target = members.filter((m) => !cf.department || m.departamento === cf.department); const ans = new Set(answeredBy.all(cf.id).map((r) => r.user_id));
    return html`<div class="card"><div class="row"><h3>${cf.title}</h3><span class="muted">${cf.department || 'Todos'}${cf.due_date ? ` · prazo ${fmtDate(cf.due_date)}` : ''}</span></div>
  ${progressBar(target.filter((m) => ans.has(m.id)).length, target.length)}
  <div class="chips">${target.map((m) => html`<span class="${ans.has(m.id) ? 'ok' : ''}">${ans.has(m.id) ? '✓' : '○'} ${m.name}</span>`)}</div>
  <div class="row gap"><a href="/empresas/${c.id}/formularios/${cf.id}">Ver respostas →</a>
  <form method="post" action="/empresas/${c.id}/formularios/${cf.id}/excluir" onsubmit="return confirm('Remover formulário e respostas?')"><button class="link">remover</button></form></div></div>`; })}
${!cforms.length ? html`<div class="card empty">Nenhum formulário enviado ainda.</div>` : ''}`);
});
app.post('/empresas/:cid/formularios', auth, companyAccess, (req, res) => {
  const f = q.form.get(req.body.form_id); if (!f) return res.sendStatus(400);
  db.prepare('INSERT INTO company_forms (company_id, form_id, department, due_date) VALUES (?,?,?,?)').run(req.company.id, f.id, req.body.department || null, req.body.due_date || null);
  log(req.company.id, req.user.id, `Formulário "${f.title}" enviado para ${req.body.department || 'todos'}`);
  flash(req, 'Formulário enviado.'); res.redirect(`/empresas/${req.company.id}/formularios`);
});
app.post('/empresas/:cid/formularios/:cfid/excluir', auth, companyAccess, (req, res) => {
  db.prepare('DELETE FROM company_forms WHERE id=? AND company_id=?').run(req.params.cfid, req.company.id); res.redirect(`/empresas/${req.company.id}/formularios`);
});
app.get('/empresas/:cid/formularios/:cfid', auth, companyAccess, (req, res) => {
  const cf = db.prepare('SELECT cf.*, f.title, f.fields FROM company_forms cf JOIN forms f ON f.id=cf.form_id WHERE cf.id=? AND cf.company_id=?').get(req.params.cfid, req.company.id);
  if (!cf) return res.sendStatus(404);
  const fields = JSON.parse(cf.fields);
  const resp = db.prepare('SELECT r.*, u.name, u.cargo, u.departamento FROM responses r JOIN users u ON u.id=r.user_id WHERE company_form_id=?').all(cf.id).map((r) => ({ ...r, a: JSON.parse(r.answers) }));
  render(req, res, cf.title, html`${companyTabs(req, '/formularios')}<div class="card"><div class="row"><h2>${cf.title}</h2><a href="/empresas/${req.company.id}/formularios">← voltar</a></div>
  <p class="muted">${resp.length} resposta(s)</p>
  ${fields.map((f, i) => { const vals = resp.map((r) => r.a[i]).filter((v) => v !== '' && v != null);
    const avg = f.type === 'scale' && vals.length ? (vals.reduce((s, v) => s + Number(v), 0) / vals.length).toFixed(1).replace('.', ',') : null;
    return html`<div class="answer"><h4>${i + 1}. ${f.label}${avg ? html` <span class="pill">média ${avg}</span>` : ''}</h4>
    ${resp.map((r) => html`<p><b>${r.name}</b> <small class="muted">${[r.cargo, r.departamento].filter(Boolean).join(' · ')}</small><br>${r.a[i] ?? '—'}</p>`)}</div>`; })}</div>`);
});

// ---------------- colaborador: tarefas + responder ----------------
app.get('/minhas', auth, (req, res) => {
  const u = req.user; if (u.role === 'consultant') return res.redirect('/consultor');
  const tasks = db.prepare("SELECT * FROM tasks WHERE owner_id=? ORDER BY status='concluida', due_date").all(u.id);
  const pend = db.prepare(`SELECT cf.*, f.title, f.description, (SELECT 1 FROM responses r WHERE r.company_form_id=cf.id AND r.user_id=?) done
    FROM company_forms cf JOIN forms f ON f.id=cf.form_id WHERE cf.company_id=? AND (cf.department IS NULL OR cf.department=?) ORDER BY done, cf.id DESC`).all(u.id, u.company_id, u.departamento);
  const c = q.company.get(u.company_id);
  render(req, res, 'Minhas tarefas', html`<div class="head"><div><h1>Olá, ${u.name.split(' ')[0]}</h1><span class="muted">Projeto de consultoria · ${c?.name}</span></div></div>
<div class="grid2">
<div class="card"><h3>Formulários para responder</h3>${pend.length ? html`<ul class="tasks">${pend.map((f) => html`<li><span class="dot ${f.done ? 'concluida' : 'a_fazer'}"></span><div>
  ${f.done ? html`<b>${f.title}</b><small class="muted">Respondido ✓ · <a href="/responder/${f.id}">editar</a></small>` : html`<a href="/responder/${f.id}"><b>${f.title}</b></a><small class="muted">${f.due_date ? `Prazo ${fmtDate(f.due_date)}` : 'Pendente'}</small>`}</div></li>`)}</ul>` : html`<p class="muted">Nada pendente.</p>`}</div>
<div class="card"><h3>Minhas tarefas</h3>${tasks.length ? html`<ul class="tasks">${tasks.map((t) => html`<li><span class="dot ${t.status}"></span><div class="grow"><b>${t.title}</b><small class="muted">${t.phase}${t.due_date ? ` · ${fmtDate(t.due_date)}` : ''}</small>${t.description ? html`<p>${t.description}</p>` : ''}</div>
  <form method="post" action="/tarefas/${t.id}"><select name="status" onchange="this.form.submit()">${Object.entries(STATUS).map(([v, l]) => html`<option value="${v}" ${v === t.status ? 'selected' : ''}>${l}</option>`)}</select></form></li>`)}</ul>` : html`<p class="muted">Nenhuma tarefa atribuída a você.</p>`}</div>
</div>`);
});

function loadCf(req) {
  const cf = db.prepare('SELECT cf.*, f.title, f.description, f.fields FROM company_forms cf JOIN forms f ON f.id=cf.form_id WHERE cf.id=?').get(req.params.cfid);
  if (!cf || cf.company_id !== req.user.company_id || (cf.department && cf.department !== req.user.departamento)) return null;
  return cf;
}
app.get('/responder/:cfid', auth, (req, res) => {
  const cf = loadCf(req); if (!cf) return deny(req, res);
  const prev = db.prepare('SELECT answers FROM responses WHERE company_form_id=? AND user_id=?').get(cf.id, req.user.id);
  const a = prev ? JSON.parse(prev.answers) : [];
  const input = (f, i) => {
    const n = `a[${i}]`; const v = a[i] ?? '';
    if (f.type === 'textarea') return html`<textarea name="${n}" rows="4">${v}</textarea>`;
    if (f.type === 'scale') return html`<div class="scale">${[1, 2, 3, 4, 5].map((x) => html`<label><input type="radio" name="${n}" value="${x}" ${String(v) === String(x) ? 'checked' : ''}><span>${x}</span></label>`)}</div>`;
    if (f.type === 'select') return html`<select name="${n}"><option value="">Selecione…</option>${(f.options || []).map((o) => html`<option ${o === v ? 'selected' : ''}>${o}</option>`)}</select>`;
    return html`<input name="${n}" value="${v}">`;
  };
  render(req, res, cf.title, html`<form class="card form-fill" method="post"><h1>${cf.title}</h1><p class="muted">${cf.description}</p>
  ${JSON.parse(cf.fields).map((f, i) => html`<div class="q"><label>${i + 1}. ${f.label}</label>${input(f, i)}</div>`)}
  <button class="primary">${prev ? 'Atualizar respostas' : 'Enviar respostas'}</button></form>`);
});
app.post('/responder/:cfid', auth, (req, res) => {
  const cf = loadCf(req); if (!cf) return res.sendStatus(403);
  const n = JSON.parse(cf.fields).length; const a = Array.from({ length: n }, (_, i) => String((req.body.a || {})[i] ?? '').trim());
  db.prepare(`INSERT INTO responses (company_form_id, user_id, answers) VALUES (?,?,?) ON CONFLICT(company_form_id,user_id) DO UPDATE SET answers=excluded.answers, submitted_at=datetime('now')`).run(cf.id, req.user.id, JSON.stringify(a));
  log(cf.company_id, req.user.id, `${req.user.name} respondeu "${cf.title}"`);
  flash(req, 'Obrigado! Respostas enviadas.'); res.redirect('/minhas');
});

// ---------------- equipe ----------------
app.get('/empresas/:cid/equipe', auth, companyAccess, (req, res) => {
  const c = req.company; const members = q.members.all(c.id); const base = baseUrl(req);
  render(req, res, `Equipe · ${c.name}`, html`${companyTabs(req, '/equipe')}
<div class="card"><h3>Colaboradores (${members.length})</h3><div class="scroll"><table class="tt"><thead><tr><th>Nome</th><th>E-mail</th><th>Cargo</th><th>Função</th><th>Departamento</th><th>Perfil</th><th>Acesso</th><th></th></tr></thead><tbody>
${members.map((m) => html`<tr><td><b>${m.name}</b></td><td>${m.email}</td><td>${m.cargo}</td><td>${m.funcao}</td><td>${m.departamento}</td><td>${ROLE[m.role]}</td>
<td>${m.invite_token ? html`<button type="button" class="ghost sm" data-copy="${base}/convite/${m.invite_token}">Copiar link de convite</button>` : html`<span class="ok">ativo</span>`}</td>
<td>${m.id !== req.user.id ? html`<form method="post" action="/empresas/${c.id}/equipe/${m.id}/excluir" onsubmit="return confirm('Remover este colaborador?')"><button class="link">✕</button></form>` : ''}</td></tr>`)}
</tbody></table></div></div>
<form class="card" method="post"><h3>Cadastrar colaborador</h3><div class="grid-form">
<label>Nome<input name="name" required></label><label>E-mail<input name="email" type="email" required></label>
<label>Cargo<input name="cargo" placeholder="Ex.: Executivo de Vendas"></label><label>Função<input name="funcao" placeholder="Ex.: Hunter, Closer, SDR, CS"></label>
<label>Departamento<input name="departamento" list="deps" placeholder="Ex.: Comercial, Pré-Vendas"></label>
<label>Perfil<select name="role"><option value="member">Colaborador</option><option value="company_admin">Administrador da empresa</option></select></label></div>
<datalist id="deps">${[...new Set(members.map((m) => m.departamento).filter(Boolean))].map((d) => html`<option>${d}</option>`)}</datalist>
<button>Cadastrar e gerar convite</button>
<small class="muted">Um link de convite é gerado para a pessoa criar a senha. Copie e envie por e-mail ou WhatsApp.</small></form>`);
});
app.post('/empresas/:cid/equipe', auth, companyAccess, (req, res) => {
  const b = req.body; const back = `/empresas/${req.company.id}/equipe`;
  if (db.prepare('SELECT 1 FROM users WHERE lower(email)=lower(?)').get(b.email.trim())) { flash(req, 'Já existe um usuário com esse e-mail.', 'err'); return res.redirect(back); }
  const t = token(); const role = b.role === 'company_admin' ? 'company_admin' : 'member';
  db.prepare('INSERT INTO users (name,email,role,company_id,cargo,funcao,departamento,invite_token) VALUES (?,?,?,?,?,?,?,?)').run(b.name, b.email.trim(), role, req.company.id, b.cargo, b.funcao, b.departamento, t);
  log(req.company.id, req.user.id, `${b.name} foi cadastrado(a) na equipe`);
  flash(req, html`Colaborador cadastrado. Link de convite: <code>${baseUrl(req)}/convite/${t}</code>`); res.redirect(back);
});
app.post('/empresas/:cid/equipe/:uid/excluir', auth, companyAccess, (req, res) => {
  db.prepare("DELETE FROM users WHERE id=? AND company_id=? AND role!='consultant'").run(req.params.uid, req.company.id);
  res.redirect(`/empresas/${req.company.id}/equipe`);
});

// ---------------- consultor: método ----------------
app.get('/metodo', auth, consultant, (req, res) => {
  const phases = phasesWithSteps(); const forms = q.forms.all();
  const toolOpts = [['', '— ferramenta —'], ...Object.entries(TOOLS).map(([k, t]) => [k, t.title])];
  const formOpts = [['', '— formulário —'], ...forms.map((f) => [f.id, f.title])];
  const opt = (opts, v) => opts.map(([k, l]) => html`<option value="${k}" ${String(k) === String(v ?? '') ? 'selected' : ''}>${l}</option>`);
  render(req, res, 'Método', html`<div class="head"><div><h1>Método PVP</h1><span class="muted">Passo a passo aplicado a cada cliente. A IA usa este método como base para montar as trilhas.</span></div></div>
${phases.map((p) => html`<section class="card phase">
<form method="post" action="/metodo/fase/${p.id}" class="row gap"><input name="title" value="${p.title}" class="h3 grow"><button class="ghost sm">Salvar fase</button></form>
<form method="post" action="/metodo/fase/${p.id}"><input name="description" value="${p.description}" class="muted-input" onchange="this.form.submit()"></form>
<ol class="steps">${p.steps.map((s) => html`<li><form method="post" action="/metodo/etapa/${s.id}" class="step">
  <input name="title" value="${s.title}" class="b"><input name="description" value="${s.description}" placeholder="Descrição">
  <div class="row gap wrap"><input name="deliverable" value="${s.deliverable}" placeholder="Entregável"><label class="inline">Semana <input name="week" type="number" min="1" value="${s.week}" class="xs"></label>
  <select name="tool_key">${opt(toolOpts, s.tool_key)}</select><select name="form_id">${opt(formOpts, s.form_id)}</select>
  <button class="ghost sm">Salvar</button><button class="link" formaction="/metodo/etapa/${s.id}/excluir" onclick="return confirm('Excluir etapa?')">excluir</button></div></form></li>`)}</ol>
<form method="post" action="/metodo/fase/${p.id}/etapa" class="row gap"><input name="title" placeholder="Nova etapa…" required class="grow"><button class="ghost sm">+ Etapa</button></form>
</section>`)}
<form class="card row gap" method="post" action="/metodo/fase"><input name="title" placeholder="Nova fase (ex.: Fase 6 — Expansão)" required class="grow"><button>+ Fase</button></form>`);
});
app.post('/metodo/fase', auth, consultant, (req, res) => { const p = db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM phases').get().p; db.prepare('INSERT INTO phases (position,title) VALUES (?,?)').run(p, req.body.title); res.redirect('/metodo'); });
app.post('/metodo/fase/:id', auth, consultant, (req, res) => {
  const p = db.prepare('SELECT * FROM phases WHERE id=?').get(req.params.id);
  if ('title' in req.body) { db.prepare('UPDATE tasks SET phase=? WHERE phase=?').run(req.body.title, p.title); db.prepare('UPDATE phases SET title=? WHERE id=?').run(req.body.title, p.id); }
  if ('description' in req.body) db.prepare('UPDATE phases SET description=? WHERE id=?').run(req.body.description, p.id);
  res.redirect('/metodo');
});
app.post('/metodo/fase/:id/etapa', auth, consultant, (req, res) => { const p = db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM steps WHERE phase_id=?').get(req.params.id).p; db.prepare('INSERT INTO steps (phase_id,position,title) VALUES (?,?,?)').run(req.params.id, p, req.body.title); res.redirect('/metodo'); });
app.post('/metodo/etapa/:id', auth, consultant, (req, res) => {
  const b = req.body; db.prepare('UPDATE steps SET title=?, description=?, deliverable=?, week=?, tool_key=?, form_id=? WHERE id=?').run(b.title, b.description, b.deliverable, b.week || null, b.tool_key || null, b.form_id || null, req.params.id);
  res.redirect('/metodo');
});
app.post('/metodo/etapa/:id/excluir', auth, consultant, (req, res) => { db.prepare('DELETE FROM steps WHERE id=?').run(req.params.id); res.redirect('/metodo'); });

// ---------------- consultor: biblioteca de formulários ----------------
const TYPES = { text: 'Texto curto', textarea: 'Texto longo', scale: 'Escala 1-5', select: 'Múltipla escolha' };
app.get('/formularios', auth, consultant, (req, res) => {
  render(req, res, 'Formulários', html`<div class="head"><h1>Biblioteca de formulários</h1><a class="btn" href="/formularios/novo">+ Novo formulário</a></div>
  <div class="grid3">${q.forms.all().map((f) => html`<a class="card tool" href="/formularios/${f.id}"><h4>${f.title}</h4><p class="muted">${f.description}</p><small class="muted">${JSON.parse(f.fields).length} perguntas</small></a>`)}</div>`);
});
app.get('/formularios/:id', auth, consultant, (req, res) => {
  const f = req.params.id === 'novo' ? { id: 'novo', title: '', description: '', fields: '[]' } : q.form.get(req.params.id);
  if (!f) return res.sendStatus(404);
  const fields = JSON.parse(f.fields); while (fields.length < 3 || req.params.id === 'novo' && fields.length < 5) fields.push({ label: '', type: 'text' });
  render(req, res, f.title || 'Novo formulário', html`<form class="card" method="post"><div class="row"><h2>${f.title || 'Novo formulário'}</h2><a href="/formularios">← voltar</a></div>
  <label>Título<input name="title" value="${f.title}" required></label><label>Descrição / instruções<textarea name="description" rows="2">${f.description}</textarea></label>
  <h4>Perguntas</h4><div id="fields">${fields.map((x, i) => html`<div class="field-row"><input name="fields[${i}][label]" value="${x.label}" placeholder="Pergunta" class="grow">
  <select name="fields[${i}][type]">${Object.entries(TYPES).map(([k, l]) => html`<option value="${k}" ${k === x.type ? 'selected' : ''}>${l}</option>`)}</select>
  <input name="fields[${i}][options]" value="${(x.options || []).join('; ')}" placeholder="Opções separadas por ; (múltipla escolha)"></div>`)}</div>
  <div class="row gap"><button type="button" class="ghost" data-add-field>+ Pergunta</button><button class="primary">Salvar formulário</button></div>
  <small class="muted">Deixe a pergunta em branco para removê-la.</small></form>`);
});
app.post('/formularios/:id', auth, consultant, (req, res) => {
  const fields = Object.values(req.body.fields || {}).filter((x) => x.label?.trim()).map((x) => ({ label: x.label.trim(), type: TYPES[x.type] ? x.type : 'text', ...(x.type === 'select' ? { options: String(x.options || '').split(';').map((s) => s.trim()).filter(Boolean) } : {}) }));
  if (req.params.id === 'novo') {
    const id = db.prepare('INSERT INTO forms (title, description, fields) VALUES (?,?,?)').run(req.body.title, req.body.description, JSON.stringify(fields)).lastInsertRowid;
    return res.redirect(`/formularios/${id}`);
  }
  db.prepare('UPDATE forms SET title=?, description=?, fields=? WHERE id=?').run(req.body.title, req.body.description, JSON.stringify(fields), req.params.id);
  flash(req, 'Formulário salvo. Atenção: alterar a ordem das perguntas afeta respostas já enviadas.'); res.redirect(`/formularios/${req.params.id}`);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Método PVP rodando em http://localhost:${PORT}`));
