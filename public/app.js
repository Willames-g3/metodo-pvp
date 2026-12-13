// Botões com estado de carregamento (ex.: geração de trilha com IA)
document.querySelectorAll('[data-loading]').forEach((b) => b.form.addEventListener('submit', (e) => {
  if (e.submitter !== b) return;
  const h = document.createElement('input'); h.type = 'hidden'; h.name = b.name; h.value = b.value; b.form.appendChild(h);
  setTimeout(() => { b.disabled = true; b.textContent = b.dataset.loading; });
}));
// Copiar link de convite
document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copiado ✓'; } catch { prompt('Copie o link:', b.dataset.copy); }
}));
// Nova linha nas ferramentas (clona a última linha, renumerando os índices)
function cloneRow(container, rowSel, re) {
  const rows = container.querySelectorAll(rowSel); const last = rows[rows.length - 1]; const idx = rows.length;
  const n = last.cloneNode(true);
  n.querySelectorAll('[name]').forEach((el) => { el.name = el.name.replace(re, `$1${idx}$2`); if (el.tagName === 'SELECT') el.selectedIndex = 0; else el.value = ''; });
  n.querySelectorAll('td.calc').forEach((td) => (td.textContent = ''));
  last.after(n);
}
document.querySelectorAll('[data-add-row]').forEach((b) => b.addEventListener('click', () => cloneRow(b.form.querySelector('tbody'), 'tr', /^(rows\[)\d+(\])/)));
document.querySelectorAll('[data-add-field]').forEach((b) => b.addEventListener('click', () => cloneRow(document.getElementById('fields'), '.field-row', /^(fields\[)\d+(\])/)));
