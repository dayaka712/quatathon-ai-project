'use strict';
const express = require('express');
const cfg = require('../config');
const wa = require('../services/whatsappService');
const dialog = require('../services/dialogService');
const router = express.Router();

const ONLY_TEXT = 'Әзірге тек мәтінді түсінемін. Хабарламамен жазып жіберіңізші.\nПока понимаю только текст. Напишите, пожалуйста, сообщением.';
async function process(m, send) {
  if (!m.from || !wa.isNew(m.id)) return;
  // В лог пишем только факт: без текста и номера гостя
  console.log('WhatsApp: получено сообщение');
  try { await send(m.from, m.text ? await dialog.handle(String(m.from), m.text) : ONLY_TEXT, m.to); console.log('WhatsApp: ответ принят к отправке'); } catch (e) { console.error('WhatsApp:', e.message); }
}
// Сначала отвечаем 200, потом обрабатываем: иначе WhatsApp пришлёт сообщение повторно
const ack = (res, messages, send) => { res.sendStatus(200); messages.forEach((m) => process(m, send)); };

// Meta Cloud API
router.get('/webhook', (req, res) => {
  const q = req.query;
  if (cfg.waVerify && q['hub.mode'] === 'subscribe' && wa.same(q['hub.verify_token'] || '', cfg.waVerify)) return res.type('text').send(String(q['hub.challenge'] || ''));
  return res.sendStatus(403);
});
router.post('/webhook', (req, res) => {
  if (!wa.validSignature(req.rawBody, req.get('x-hub-signature-256'))) return res.sendStatus(403);
  return ack(res, wa.cloudMessages(req.body), wa.send.meta);
});

// Песочницы подпись не присылают, поэтому адрес webhook содержит секрет WEBHOOK_SECRET
const secret = (req, res, next) => (cfg.webhookSecret && wa.same(req.params.secret, cfg.webhookSecret) ? next() : (console.warn('WhatsApp: неверный WEBHOOK_SECRET в адресе'), res.sendStatus(403)));
router.post('/d360/:secret', secret, (req, res) => ack(res, wa.cloudMessages(req.body), wa.send.d360));
router.post('/vonage/:secret', secret, (req, res) => {
  const b = req.body || {};
  return ack(res, b.message_uuid ? [{ id: b.message_uuid, from: b.from, to: b.to, text: b.message_type === 'text' ? b.text : null }] : [], wa.send.vonage);
});
router.post('/status', (req, res) => {
  const b = req.body || {};
  if (b.status) console.log('WhatsApp: статус', String(b.status).slice(0, 20), String(b.error?.title || b.error?.detail || '').slice(0, 150));
  res.sendStatus(200);
});
module.exports = router;
