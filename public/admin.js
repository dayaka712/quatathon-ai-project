'use strict';
const $ = (id) => document.getElementById(id);
let token = '';
const api = (u, o = {}) => fetch(u, { ...o, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
const el = (t, text, cls) => { const e = document.createElement(t); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const NAMES = { new: 'Новый', accepted: 'Принят', done: 'Выполнен', cancelled: 'Отменён' };
function list(id, rows) { $(id).replaceChildren(...(rows.length ? rows.map((r) => el('li', `${r.text} — ${r.count}`)) : [el('p', 'Пока пусто', 'muted')])); }
async function load() {
  if (document.activeElement?.tagName === 'SELECT') return;
  const r = await api('/api/admin/stats').catch(() => null);
  if (!r || !r.ok) { $('err').textContent = r?.status === 401 ? 'Неверный пароль или панель отключена (ADMIN_TOKEN).' : 'Нет связи с сервером.'; return; }
  $('err').textContent = ''; $('login').hidden = true; $('panel').hidden = false;
  const d = await r.json();
  $('n').textContent = d.orders.length;
  $('orders').replaceChildren(...(d.orders.length ? d.orders.map((o) => {
    const c = el('article', null, 'o'), top = el('div', null, 'top'), s = el('select');
    s.setAttribute('aria-label', `Статус ${o.id}`);
    for (const [k, v] of Object.entries(NAMES)) { const op = el('option', v); op.value = k; op.selected = k === o.status; s.append(op); }
    s.onchange = async () => { await api(`/api/admin/orders/${o.id}`, { method: 'POST', body: JSON.stringify({ status: s.value }) }); s.blur(); load(); };
    top.append(el('strong', `${o.id}${o.type === 'question' ? ' · вопрос гостя' : ''}`), el('span', `${o.user} · ${new Date(o.createdAt).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Aqtobe' })}`, 'muted'), s);
    c.append(top); if (o.allergy) c.append(el('p', 'Аллергия: обязательно подтвердить состав', 'alert'));
    c.append(el('pre', o.summary)); return c;
  }) : [el('p', 'Заказов пока нет', 'muted')]));
  list('popular', d.popular); list('missed', d.missed);
}
$('login').onsubmit = (e) => { e.preventDefault(); token = $('token').value; load(); };
setInterval(() => { if (!$('panel').hidden) load(); }, 10000);
