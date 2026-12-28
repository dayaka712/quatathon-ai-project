'use strict';
const $ = (id) => document.getElementById(id);
const make = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
let sessionId = make();
try { sessionId = localStorage.getItem('mk-session') || sessionId; localStorage.setItem('mk-session', sessionId); } catch { /* приватный режим */ }

function add(text, cls = '') {
  const d = document.createElement('div');
  d.className = `m ${cls}`; d.textContent = text;
  $('log').append(d); $('log').scrollTop = $('log').scrollHeight;
  return d;
}
let busy = false;
async function send(text) {
  if (busy || !text.trim()) return;
  busy = true; $('send').disabled = true;
  add(text, 'me');
  const w = add('Печатает…', 'wait');
  try {
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, text }) });
    w.textContent = (await r.json()).reply;
  } catch { w.textContent = 'Нет связи с сервером. Если он только просыпается, повторите через минуту.'; }
  w.className = 'm'; busy = false; $('send').disabled = false;
  $('log').scrollTop = $('log').scrollHeight;
}
$('form').onsubmit = (e) => { e.preventDefault(); const t = $('text').value; if (!busy && t.trim()) { $('text').value = ''; send(t); } };
for (const t of ['Нас двое, азиатское, до 7000 ₸', 'Екі адамға қазақ тамағы', 'Что-нибудь до 5000 ₸', 'Какие рестораны есть?', 'Как в прошлый раз', 'Заново']) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = () => send(t); $('quick').append(b);
}
add('Здравствуйте! Сәлеметсіз бе!\nНапишите, чего хочется, на сколько человек и какой бюджет.\nНе қалайсыз, неше адамға және қандай бюджетке екенін жазыңыз.');
