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
  const w = add('Жазып жатыр…', 'wait');
  try {
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, text }) });
    w.textContent = (await r.json()).reply;
  } catch { w.textContent = 'Сервермен байланыс жоқ, бір минуттан кейін қайталаңыз.\nНет связи с сервером, повторите через минуту.'; }
  w.className = 'm'; busy = false; $('send').disabled = false;
  $('log').scrollTop = $('log').scrollHeight;
}
$('form').onsubmit = (e) => { e.preventDefault(); const t = $('text').value; if (!busy && t.trim()) { $('text').value = ''; send(t); } };
for (const t of ['Екі адамға қазақ тамағы', '5000 теңгеге дейін бірдеңе', 'Қандай мейрамханалар бар?', 'Өткен жолғыдай', 'Нас двое, азиатское, до 7000 ₸', 'Что-нибудь до 5000 ₸', 'Қайтадан / Заново']) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = () => send(t); $('quick').append(b);
}
// Голосовой ввод браузера: текст попадает в поле, гость проверяет его и отправляет сам
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) for (const [name, lang] of [['🎤 Русский', 'ru-RU'], ['🎤 Қазақша', 'kk-KZ']]) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = name;
  b.onclick = () => {
    const r = new Speech(); r.lang = lang; b.disabled = true; b.textContent = '🎤 …';
    r.onresult = (e) => { $('text').value = e.results[0][0].transcript; $('text').focus(); };
    r.onerror = () => add('Дауыс танылмады, мәтінмен жазыңыз. / Не расслышал, напишите текстом.');
    r.onend = () => { b.disabled = false; b.textContent = name; };
    try { r.start(); } catch { r.onend(); }
  };
  $('quick').prepend(b);
}
add('Сәлеметсіз бе! Не қалайсыз, неше адамға және қандай бюджетке екенін жазыңыз.\n\nЗдравствуйте! Напишите, чего хочется, на сколько человек и какой бюджет.');
