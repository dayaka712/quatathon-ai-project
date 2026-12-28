'use strict';
// npm run check:menu — что бот увидел в базе: сколько позиций, что пропущено, как определены типы блюд
const menu = require('./services/menuService');
const i = menu.init();
console.log(i.sample ? 'ВНИМАНИЕ: полной базы нет, загружен только пример из условия кейса' : 'Загружена полная база');
console.log(`Позиций: ${i.items}, ресторанов: ${i.restaurants}, острых: ${menu.all().filter((x) => x.spicy).length}`);
if (i.skipped.length) console.log('Пропущены строки:', i.skipped.slice(0, 20));
const t = {};
for (const x of menu.all()) { const k = `${menu.byId[x.rid].name} / ${x.category}`; (t[k] ||= {})[x.kind] = ((t[k] ||= {})[x.kind] || 0) + 1; }
for (const [k, v] of Object.entries(t)) console.log(k, v);
