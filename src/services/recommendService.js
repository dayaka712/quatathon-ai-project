'use strict';
// Подбор: ресторан, набор блюд в бюджет, допродажа. Только позиции и цены из базы.
const menu = require('./menuService');
const hours = require('./hoursService');
const { fold } = require('../utils/text');

const total = (cart) => cart.reduce((s, c) => s + menu.get(c.id).price * c.qty, 0);
const median = (a) => a[Math.floor((a.length - 1) / 2)];

// Блюда, которыми реально можно наесться
function mains(rid, prefs, { exclude = [], breakfast = false } = {}) {
  const base = menu.all().filter((i) => i.rid === rid && i.kind === 'main' && !i.big && i.serves === 1 && !exclude.includes(i.id) && menu.fits(i, prefs));
  const kids = prefs.diet.kids ? base.filter((i) => i.kids) : [];
  if (kids.length && (prefs.people || 1) === 1) return kids;
  const adult = base.filter((i) => !i.kids && !i.soup && !/комбо на/.test(fold(i.name)) && (breakfast || !i.breakfast));
  if (breakfast && adult.some((i) => i.breakfast)) return adult.filter((i) => i.breakfast);
  return adult.length ? adult : base.filter((i) => !i.kids);
}

const SIGN = { taksim: /донер|дурум|пиде|чопшиш|кебаб/, wok: /воккер|рамен|роллы/, friday: /чикен|ролл/, nan: /основн|паста|бургер|пицц|боулы/, afsona: /плов|лагман|манты|люля|шашлык/, afsona_family: /плов|лагман|манты|бешбармак|шашлык/, sarqyt: /бешбармак|куырдак|кабырга/, travelers: /паста|горячие|спешл/ };
const firstWord = (i) => fold(i.name).split(/[\s-]/)[0];
const cheapest = (l) => l.reduce((a, b) => (a && a.price <= b.price ? a : b), null);

/**
 * Каждому гостю — основное блюдо, 1–4 разных вида; компаниям от 4 — общие салаты и напитки, если хватает бюджета.
 * Возвращает null, если в бюджет не уложиться.
 */
function buildSet(rid, prefs, opts = {}) {
  const n = prefs.people || 1, B = prefs.budget || null;
  let pool = mains(rid, prefs, opts);
  // Острое само по себе не предлагаем: только если гость попросил
  if (prefs.spicy === 'yes' ? pool.some((i) => i.spicy) : pool.some((i) => !i.spicy)) pool = pool.filter((i) => i.spicy === (prefs.spicy === 'yes'));
  if (!pool.length) return null;
  const per = B ? B / n : median(pool.map((i) => i.price).sort((a, b) => a - b)) * 1.1;
  pool = pool.filter((i) => i.price <= per);
  if (!pool.length) return null;
  const target = per * (n >= 4 ? 0.72 : 0.92);
  // Сначала фирменное для этого ресторана, затем — ближе к целевой цене на гостя
  const dist = (i) => Math.abs(i.price - target) + (SIGN[rid].test(fold(`${i.category} ${i.name}`)) ? 0 : per * 0.5);
  pool.sort((a, b) => dist(a) - dist(b) || a.price - b.price);
  const want = n === 1 ? 1 : n <= 4 ? 2 : n <= 8 ? 3 : 4;
  const picked = [];
  if (prefs.diet.kids && n > 1) { // для семьи — одно детское блюдо
    const k = menu.all().filter((i) => i.rid === rid && i.kids && i.kind === 'main' && !i.spicy && i.price <= per && menu.fits(i, prefs));
    if (k.length) picked.push(k[0]);
  }
  for (const i of pool) if (picked.length < want && !picked.some((p) => firstWord(p) === firstWord(i))) picked.push(i);
  for (const i of pool) if (picked.length < want && !picked.includes(i)) picked.push(i);
  const cart = picked.map((i) => ({ id: i.id, qty: 0 }));
  for (let k = 0; k < n; k++) {
    let c = cart[k % cart.length];
    if (menu.get(c.id).kids && c.qty && cart.length > 1) c = cart[1 + (k % (cart.length - 1))];
    c.qty++;
  }
  if (n >= 4 && B) {
    const add = (kind, qty) => {
      const left = B - total(cart);
      const l = menu.all().filter((i) => i.rid === rid && i.kind === kind && !i.spicy && menu.fits(i, prefs) && i.price * qty <= left).sort((a, b) => a.price - b.price);
      const i = l[Math.floor(l.length / 3)];
      if (i) cart.push({ id: i.id, qty });
    };
    add('salad', Math.ceil(n / 4));
    const litre = menu.all().filter((i) => i.rid === rid && i.kind === 'drink' && menu.fits(i, prefs) && /1 ?л/.test(fold(`${i.name} ${i.portion}`)));
    const q = Math.ceil(n / 4), l = cheapest(litre);
    if (l && l.price * q <= B - total(cart)) cart.push({ id: l.id, qty: q }); else add('drink', n);
  }
  return cart;
}

// Самый недорогой способ накормить всех: одно блюдо × число гостей
function cheapestFor(rids, prefs) {
  return cheapest(rids.flatMap((r) => mains(r, prefs)));
}

// Какие рестораны подходят по пожеланиям, от самого подходящего
function rank(prefs) {
  const c = prefs.restaurant ? [] : prefs.cuisines;
  if (prefs.restaurant) return [menu.byId[prefs.restaurant]];
  if (c.length) {
    const l = menu.restaurants.filter((r) => r.cuisines.some((x) => c.includes(x)));
    const score = (r) => c.reduce((s, x) => s + (r.cuisines.includes(x) ? 10 - r.cuisines.indexOf(x) : 0), 0);
    return l.sort((a, b) => score(b) - score(a));
  }
  const per = prefs.budget ? prefs.budget / (prefs.people || 1) : 4000;
  const order = prefs.diet.kids ? ['afsona_family', 'nan', 'taksim', 'wok']
    : prefs.diet.vegetarian ? ['nan', 'travelers', 'wok', 'taksim', 'afsona']
    : per < 3500 ? ['taksim', 'wok', 'friday', 'travelers', 'afsona', 'afsona_family', 'nan']
    : per < 7500 ? ['afsona', 'wok', 'afsona_family', 'nan', 'taksim', 'friday', 'travelers', 'sarqyt'] : ['sarqyt', 'afsona', 'afsona_family', 'nan', 'wok'];
  return order.map((id) => menu.byId[id]);
}

const DRINK_FOR = { taksim: ['айран', 'кола'], friday: ['кола'], wok: ['фьюз', 'кола'], nan: ['лимонад'], afsona: ['чай', 'айс-ти ташкент', 'компот', 'айран'], afsona_family: ['чай', 'компот', 'айран'], sarqyt: ['чай', 'айран', 'компот', 'морс'], travelers: ['чай', 'капучино'] };
// Одна допродажа из того же ресторана. need — сколько не хватает до бесплатной доставки
function upsell(rid, cart, prefs, need = 0) {
  const inCart = cart.map((c) => menu.get(c.id));
  const has = (k) => inCart.some((i) => i.kind === k || (k === 'drink' && i.combo));
  const meal = inCart.some((i) => i.kind === 'main' || i.kind === 'snack' || i.kind === 'salad');
  let kinds = (meal ? ['drink', 'dessert', 'salad', 'side'] : ['drink', 'dessert']).filter((k) => !has(k));
  if (!kinds.length) kinds = ['dessert'];
  const left = prefs.budget ? prefs.budget - total(cart) : Infinity;
  const l = menu.all().filter((i) => i.rid === rid && kinds.includes(i.kind) && !i.big && !i.spicy && !inCart.includes(i) && menu.fits(i, prefs) && !/вода|бонаква|bon aqua|туран|ред булл|хлеб|лепешк/.test(fold(i.name)));
  if (!l.length) return null;
  const pref = DRINK_FOR[rid];
  const score = (i) => {
    let s = kinds.indexOf(i.kind) * 10;
    if (i.kind === 'drink') { const k = pref.findIndex((w) => fold(i.name).includes(w)); s += k < 0 ? 8 : k; }
    return s;
  };
  const by = (a, b) => score(a) - score(b) || a.price - b.price;
  const inBudget = l.filter((i) => i.price <= left);
  if (need > 0 && need <= total(cart) * 0.7) { // закрыть порог бесплатной доставки, если это не сильно дороже недостающей суммы
    const close = (x) => x.filter((i) => i.price >= need && i.price <= need + 1200).sort(by);
    const c = close(inBudget)[0] || close(l).filter((i) => i.price <= Math.max(1500, left + 1500))[0];
    if (c) return c;
  }
  const small = (x) => x.filter((i) => i.price <= Math.max(1200, total(cart) * 0.45));
  return small(inBudget).sort(by)[0] || inBudget.sort(by)[0] || cheapest(l.filter((i) => i.kind === kinds[0])) || cheapest(l);
}

module.exports = { total, buildSet, cheapestFor, rank, upsell, mains, hours };
