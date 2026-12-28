'use strict';
// Заказы и статистика для панели. Только память процесса: в прототипе персональные данные не храним на диске.
const orders = [], queries = new Map(), missed = new Map();
let seq = 100;
const bump = (m, k) => { if (!k) return; k = k.slice(0, 60); if (m.size < 2000 || m.has(k)) m.set(k, (m.get(k) || 0) + 1); };
const top = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([text, count]) => ({ text, count }));
const maskUser = (u) => (/^\d{6,}$/.test(u) ? `+${u.slice(0, 2)}•••${u.slice(-2)}` : 'веб-чат');

const listeners = [];
function addOrder(o) {
  const order = { ...o, id: `MK-${++seq}`, status: 'new', createdAt: Date.now() };
  orders.unshift(order);
  if (orders.length > 500) orders.pop();
  for (const f of listeners) Promise.resolve().then(() => f(order)).catch((e) => console.error('operator notify:', e.message));
  return order;
}
const STATUSES = ['new', 'accepted', 'done', 'cancelled'];
function setStatus(id, status) {
  const o = orders.find((x) => x.id === id);
  if (!o || !STATUSES.includes(status)) return false;
  o.status = status; return true;
}
module.exports = { find: (id) => orders.find((x) => x.id === id), addOrder, setStatus, onOrder: (f) => listeners.push(f), query: (k) => bump(queries, k), miss: (k) => bump(missed, k), maskUser,
  stats: () => ({ orders, popular: top(queries), missed: top(missed) }) };
