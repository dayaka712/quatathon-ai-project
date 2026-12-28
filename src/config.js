'use strict';
const path = require('path');
require('dotenv').config();
const root = path.join(__dirname, '..');
const e = process.env;

module.exports = {
  port: Number(e.PORT) || 3000,
  menuPath: path.resolve(root, e.MENU_CSV_PATH || 'data/MK_Family_menu_database.csv'),
  samplePath: path.join(root, 'data/menu.sample.csv'),
  openaiKey: e.OPENAI_API_KEY || '',
  openaiModel: e.OPENAI_MODEL || 'gpt-4o-mini',
  waToken: e.WHATSAPP_TOKEN || '',
  waPhoneId: e.WHATSAPP_PHONE_NUMBER_ID || '',
  waVerify: e.VERIFY_TOKEN || '',
  waSecret: e.WHATSAPP_APP_SECRET || '',
  d360Key: e.D360_KEY || '',
  vonageKey: e.VONAGE_API_KEY || '',
  vonageSecret: e.VONAGE_API_SECRET || '',
  webhookSecret: e.WEBHOOK_SECRET || '',
  operatorPhone: e.OPERATOR_PHONE || '',
  adminToken: e.ADMIN_TOKEN || '',
  // Правила кейса
  minLeadMin: 60,
  freeFrom: { city: 7000, suburb: 15000 },
  courierFrom: 600,
};
