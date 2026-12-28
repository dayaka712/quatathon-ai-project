'use strict';
const { minLeadMin } = require('../config');
// Актобе: UTC+5. «Местное» время храним как мс, поля читаем через getUTC*.
const MIN = 60000, DAY = 86400000, LEAD = minLeadMin * MIN;
const DELIVERY = [10 * 60, 24 * 60];

const localNow = () => Date.now() + 5 * 60 * MIN;
const dayStart = (t) => Math.floor(t / DAY) * DAY;
const mins = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const window = (b) => { const o = mins(b.open); let c = mins(b.close); if (c <= o) c += 1440; return [o, c]; };
const ceil5 = (t) => Math.ceil(t / (5 * MIN)) * 5 * MIN;

const isOpen = (r, t) => r.branches.some((b) => [-1, 0].some((d) => {
  const [o, c] = window(b), s = dayStart(t) + d * DAY;
  return t >= s + o * MIN && t < s + c * MIN;
}));

// Интервалы, когда заказ реально можно получить: готовим не раньше открытия, минимум 60 минут.
function slots(r, type, now, branch) {
  const out = [];
  const bs = branch == null ? r.branches : [r.branches[branch]];
  for (let d = -1; d <= 8; d++) for (const b of bs) {
    const s = dayStart(now) + d * DAY;
    let [o, c] = window(b);
    let from = s + o * MIN + LEAD, to = s + c * MIN;
    if (type === 'delivery') { from = Math.max(from, s + DELIVERY[0] * MIN); to = Math.min(to, s + DELIVERY[1] * MIN); }
    from = Math.max(from, ceil5(now + LEAD));
    if (from <= to) out.push([from, to]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

// Можно ли получить заказ ко времени t; если нет — ближайшее реальное время.
function check(r, type, t, now, branch) {
  const all = slots(r, type, now, branch);
  const tooSoon = t < now + LEAD;
  if (!tooSoon && all.some(([a, b]) => t >= a && t <= b)) return { ok: true };
  const next = all.find(([, b]) => b >= t);
  return { ok: false, tooSoon, nearest: Math.max(next[0], tooSoon ? 0 : Math.min(t, next[1])) };
}
const nearest = (r, type, now, branch) => slots(r, type, now, branch)[0][0];
// Ресторан открыт сейчас и успеет приготовить до закрытия
const availableNow = (r, now) => isOpen(r, now) && isOpen(r, now + LEAD - MIN);

const hhmm = (t) => new Date(t).toISOString().slice(11, 16);
function label(t, now, lang) {
  const d = Math.round((dayStart(t) - dayStart(now)) / DAY);
  const kz = lang === 'kz';
  if (d === 0) return `${kz ? 'бүгін' : 'сегодня'} ${hhmm(t)}`;
  if (d === 1) return `${kz ? 'ертең' : 'завтра'} ${hhmm(t)}`;
  return `${new Date(t).toISOString().slice(8, 10)}.${new Date(t).toISOString().slice(5, 7)} ${hhmm(t)}`;
}
const hoursText = (r) => r.branches.map((b) => `${r.branches.length > 1 ? b.place + ': ' : ''}${b.open}–${b.close}`).join('; ');
module.exports = { localNow, dayStart, isOpen, check, nearest, availableNow, label, hoursText, MIN, DAY };
