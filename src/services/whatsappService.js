'use strict';
// Официальные подключения WhatsApp: Meta Cloud API, песочницы 360dialog и Vonage.
const crypto = require('crypto');
const cfg = require('../config');

async function post(url, headers, body) {
  const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
}
const cloudBody = (to, text) => ({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text.slice(0, 4000) } });
const send = {
  meta: (to, text) => post(`https://graph.facebook.com/v21.0/${cfg.waPhoneId}/messages`, { Authorization: `Bearer ${cfg.waToken}` }, cloudBody(to, text)),
  d360: (to, text) => post('https://waba-sandbox.360dialog.io/v1/messages', { 'D360-API-KEY': cfg.d360Key }, cloudBody(to, text)),
  vonage: (to, text, from) => post('https://messages-sandbox.nexmo.com/v1/messages', { Authorization: `Basic ${Buffer.from(`${cfg.vonageKey}:${cfg.vonageSecret}`).toString('base64')}` }, { from, to, channel: 'whatsapp', message_type: 'text', text: text.slice(0, 4000) }),
};

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const validSignature = (raw, header) => !!cfg.waSecret && !!raw && same(header || '', `sha256=${crypto.createHmac('sha256', cfg.waSecret).update(raw).digest('hex')}`);

const cloudMessages = (b) => (b?.entry || []).flatMap((e) => e.changes || []).flatMap((c) => c.value?.messages || [])
  .map((m) => ({ id: m.id, from: m.from, text: m.text?.body || m.button?.text || m.interactive?.button_reply?.title || null }));

// WhatsApp может прислать одно сообщение дважды
const seen = new Set();
function isNew(id) {
  if (!id || seen.has(id)) return false;
  seen.add(id);
  if (seen.size > 5000) seen.delete(seen.values().next().value);
  return true;
}
module.exports = { send, validSignature, cloudMessages, isNew, same };
