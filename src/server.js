'use strict';
const path = require('path');
const express = require('express');
const cfg = require('./config');
const menu = require('./services/menuService');
const dialog = require('./services/dialogService');
const store = require('./services/storeService');
const wa = require('./services/whatsappService');

const info = menu.init();
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '200kb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); next(); });
app.use(express.static(path.join(__dirname, '../public'), { extensions: ['html'] }));
app.use(require('./routes/webhook'));

app.get('/health', (req, res) => res.json({ ok: true, menuItems: info.items, sampleMenu: info.sample }));

// Веб-чат: не больше 40 сообщений в минуту с одного IP
const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();
app.post('/api/chat', async (req, res) => {
  const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
  if (n > 40) return res.status(429).json({ reply: 'Хабарлама тым көп, бір минут күтіңіз. / Слишком много сообщений, подождите минуту.' });
  const { sessionId, text } = req.body || {};
  if (typeof text !== 'string' || !text.trim() || typeof sessionId !== 'string' || !/^[\w-]{8,64}$/.test(sessionId)) return res.status(400).json({ reply: 'Хабарлама бос. / Пустое сообщение.' });
  try { return res.json({ reply: await dialog.handle(`web-${sessionId}`, text) }); } catch (e) {
    console.error('chat:', e);
    return res.status(500).json({ reply: 'Қате шықты, қайта жазып көріңізші. / Что-то пошло не так, напишите ещё раз.' });
  }
});

// Панель ресторана
const admin = (req, res, next) => (cfg.adminToken && wa.same((req.get('authorization') || '').replace(/^Bearer /, ''), cfg.adminToken) ? next() : res.sendStatus(401));
app.get('/api/admin/stats', admin, (req, res) => res.json(store.stats()));
app.post('/api/admin/orders/:id', admin, (req, res) => (store.setStatus(req.params.id, req.body?.status) ? res.json({ ok: true }) : res.sendStatus(400)));

if (cfg.operatorPhone && cfg.waToken) store.onOrder((o) => wa.send.meta(cfg.operatorPhone, `${o.type === 'question' ? 'Вопрос гостя' : 'Новый заказ'} ${o.id}\n${o.summary}`));

app.use((err, req, res, next) => (res.headersSent ? next(err) : res.sendStatus(err.status || 500)));
if (require.main === module) app.listen(cfg.port, '0.0.0.0', () => console.log(`Бот: http://localhost:${cfg.port} · позиций меню: ${info.items}${info.sample ? ' (ПРИМЕР, нет полной базы!)' : ''}${info.skipped.length ? ` · пропущено строк: ${info.skipped.length}` : ''}`));
module.exports = app;
