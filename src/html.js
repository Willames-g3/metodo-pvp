// Mini templating: html`...` escapa valores automaticamente; raw() marca HTML confiável.
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const flat = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(flat).join('') : v === false || v == null ? '' : esc(v));
function html(strings, ...vals) {
  return raw(strings.reduce((out, s, i) => out + s + (i < vals.length ? flat(vals[i]) : ''), ''));
}

const STATUS = { a_fazer: 'A fazer', em_andamento: 'Em andamento', concluida: 'Concluída' };
const PRIO = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const ROLE = { consultant: 'Consultor', company_admin: 'Administrador', member: 'Colaborador' };

const fmtDate = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');

function layout({ title, user, body, nav = [], flash }) {
  return html`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Método PVP</title><link rel="stylesheet" href="/style.css"></head>
<body>
<header class="top">
  <a class="brand" href="/">Método <b>PVP</b></a>
  ${user ? html`<nav>${nav.map(([href, label]) => html`<a href="${href}">${label}</a>`)}</nav>
  <div class="me">${user.name} · <span class="muted">${ROLE[user.role]}</span>
    <form method="post" action="/sair"><button class="link">Sair</button></form></div>` : ''}
</header>
<main>
${flash ? html`<div class="flash ${flash.type || ''}">${flash.html ? raw(flash.html) : flash.text}</div>` : ''}
${body}
</main>
<script src="/app.js"></script>
</body></html>`.s;
}

function progressBar(done, total) {
  const p = total ? Math.round((done / total) * 100) : 0;
  return html`<div class="bar"><span style="width:${p}%"></span></div><small class="muted">${done}/${total} · ${p}%</small>`;
}

module.exports = { html, raw, esc, layout, progressBar, STATUS, PRIO, ROLE, fmtDate };
