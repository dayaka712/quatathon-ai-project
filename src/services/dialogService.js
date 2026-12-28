'use strict';
// Сценарий диалога. Каждое название и цена в ответе берутся из menuService.
const cfg = require('../config');
const menu = require('./menuService');
const hours = require('./hoursService');
const rec = require('./recommendService');
const nlu = require('./nluService');
const ai = require('./aiService');
const store = require('./storeService');
const { fold, money, sameWord } = require('../utils/text');

const TTL = 6 * 3600 * 1000, MAX_SESSIONS = 5000, MAX_QTY = 100;
const last = new Map(); // прошлый заказ гостя: только блюда, без адреса
const sessions = new Map(), queue = new Map();

const fresh = (lang = null) => ({ lang, prefs: { cuisines: [], restaurant: null, budget: null, people: null, spicy: null, diet: { exclude: [] } }, asked: false, stage: 'idle', rid: null, cart: [], shown: [], options: [], order: {}, upsell: null, pending: null, notes: [], seen: Date.now() });
const q = (name) => (name.includes('«') ? name : `«${name}»`);
// Казахский — язык по умолчанию; по-русски отвечаем на явно русские фразы
const T = (s, ru, kz) => (s.lang === 'ru' ? ru : kz);
const R = (id) => menu.byId[id];
const place = (r) => r.branches.map((b) => b.place).join(' / ');
const ING_NAME = { dairy: ['молочное', 'сүт өнімдері'], nuts: ['орехи', 'жаңғақ'], egg: ['яйца', 'жұмыртқа'], fish: ['рыба и морепродукты', 'балық'], gluten: ['глютен', 'глютен'], onion: ['лук', 'пияз'], meat: ['мясо', 'ет'] };
const ingName = (s, k) => (ING_NAME[k] ? ING_NAME[k][s.lang === 'ru' ? 0 : 1] : k);

// ---------- Тексты ----------
const line = (c) => { const i = menu.get(c.id); return `• ${i.name}${i.spicy ? ' 🌶' : ''}${i.portion && /\d/.test(i.portion) ? ` (${/[а-яa-z]/i.test(i.portion) ? i.portion : `${i.portion} гр`})` : ''} — ${c.qty > 1 ? `${c.qty} × ${money(i.price)} = ${money(i.price * c.qty)}` : money(i.price)}`; };
const cartText = (s) => s.cart.map(line).join('\n');
const sum = (s) => rec.total(s.cart);
function totalText(s) {
  const t = sum(s), b = s.prefs.budget;
  let r = `${T(s, 'Итого', 'Барлығы')}: ${money(t)}`;
  if (b) r += t <= b ? T(s, ` (в бюджете ${money(b)})`, ` (${money(b)} бюджетке сыяды)`) : T(s, ` — это на ${money(t - b)} выше вашего бюджета ${money(b)}`, ` — ${money(b)} бюджетіңізден ${money(t - b)} артық`);
  return r;
}
const inviteOrder = (s) => (s.allergy ? T(s, 'Могу принять заказ с пометкой: оператор сначала подтвердит состав на кухне. Оформляем?', 'Тапсырысты белгімен қабылдай аламын: оператор алдымен құрамын асханадан растайды. Рәсімдейміз бе?') : T(s, 'Оформляем?', 'Тапсырысты рәсімдейміз бе?'));
const refusal = (s) => T(s, 'Скидку или другую цену сделать не могу: цены беру только из меню. Помочь подобрать заказ под ваш бюджет?', 'Жеңілдік жасай алмаймын, бағаны тек мәзірден аламын. Бюджетіңізге сай тапсырыс таңдап берейін бе?');

function dietNote(s) {
  const d = s.prefs.diet, ex = d.exclude;
  if (s.allergy) return T(s, `⚠️ Про аллергию (${ex.map((k) => ingName(s, k)).join(', ') || 'продукт не указан'}): полного состава в базе нет, соусы и следы аллергенов могут быть не указаны. Безопасность блюда гарантировать не могу — передал вопрос оператору, дождитесь его ответа.`, `⚠️ Аллергия (${ex.map((k) => ingName(s, k)).join(', ') || 'өнім көрсетілмеген'}): базада толық құрам жоқ, тұздықтар көрсетілмеуі мүмкін. Тағамның қауіпсіздігіне кепілдік бере алмаймын — сұрақты операторға жеткіздім, жауабын күтіңіз.`);
  if (!ex.length && !d.vegetarian) return '';
  const what = [...(d.vegetarian ? [T(s, 'мясо и рыба', 'ет пен балық')] : []), ...ex.map((k) => ingName(s, k))].join(', ');
  return T(s, `В описаниях этих блюд не указано: ${what}. Но полного состава в базе нет, поэтому оператор уточнит его на кухне.`, `Бұл тағамдардың сипаттамасында мыналар көрсетілмеген: ${what}. Бірақ толық құрам базада жоқ, оператор асханадан нақтылайды.`);
}
function spiceNote(s) {
  if (s.prefs.spicy !== 'no') return '';
  const pepper = s.cart.map((c) => menu.get(c.id)).filter((i) => /подаётся с острым|есть (?:блюдо с )?остр/.test(i.spicyNote));
  return T(s, `Всё отмечено в меню как неострое, кухня подтвердит при оформлении.${pepper.length ? ` К ${q(pepper[0].name)} подают острый перец отдельно — попрошу не класть.` : ''}`, `Мәзірде бәрі ащы емес деп белгіленген, асхана растайды.${pepper.length ? ` ${q(pepper[0].name)} ащы бұрышпен беріледі — салмауды сұраймын.` : ''}`);
}

// Время, к которому гость хочет заказ
function wanted(s, now) {
  const t = s.order.time;
  return t || null;
}
function statusOf(s, r, now) {
  const t = wanted(s, now);
  if (t) return ['delivery', 'pickup'].some((x) => (!s.order.type || s.order.type === x) && hours.check(r, x, t, now).ok);
  return hours.availableNow(r, now) && (s.order.type !== 'delivery' || hours.nearest(r, 'delivery', now) - now <= 3 * 3600000);
}
function closedNote(s, r, now) {
  const type = s.order.type || 'delivery';
  const t = wanted(s, now);
  if (t) {
    const c = hours.check(r, type, t, now);
    if (c.ok) return '';
    if (c.tooSoon) s.order.time = null; // предупредили один раз; дальше спросим время при оформлении
    return T(s, `⏰ ${c.tooSoon ? 'К этому времени не успеем: на заказ нужно минимум 60 минут' : `К ${hours.label(t, now)} ${r.name} не сможет (работает ${hours.hoursText(r)}, доставка 10:00–24:00)`}. Ближайшее время — ${hours.label(c.nearest, now)}.`,
      `⏰ ${c.tooSoon ? 'Бұл уақытқа үлгермейміз: тапсырысқа кемінде 60 минут керек' : `${r.name} ${hours.label(t, now, 'kz')} уақытына үлгермейді (жұмыс уақыты ${hours.hoursText(r)}, жеткізу 10:00–24:00)`}. Ең жақын уақыт — ${hours.label(c.nearest, now, 'kz')}.`);
  }
  if (hours.availableNow(r, now)) return '';
  const near = hours.nearest(r, type, now);
  return hours.isOpen(r, now)
    ? T(s, `⏰ ${r.name} скоро закрывается и сегодня уже не успеет. Можно предзаказ на ${hours.label(near, now)}.`, `⏰ ${r.name} жақында жабылады, қазір үлгермейді. ${hours.label(near, now, 'kz')} уақытына алдын ала тапсырыс бере аласыз.`)
    : T(s, `⏰ ${r.name} сейчас закрыт (работает ${hours.hoursText(r)}). Могу оформить предзаказ, ближайшее время — ${hours.label(near, now)}.`, `⏰ ${r.name} қазір жабық (жұмыс уақыты ${hours.hoursText(r)}). Алдын ала тапсырыс қабылдай аламын, ең жақын уақыт — ${hours.label(near, now, 'kz')}.`);
}

function why(s, r) {
  const p = s.prefs;
  const b = [];
  if (p.people) b.push(T(s, `на ${p.people} чел.`, `${p.people} адамға`));
  if (p.budget) b.push(T(s, `до ${money(p.budget)}`, `${money(p.budget)}-ге дейін`));
  const f = b.length ? T(s, `Собрал ${b.join(', ')}:`, `${b.join(', ')} таңдағаным:`) : T(s, 'Могу предложить:', 'Ұсынатыным:');
  return `${T(s, `Советую ${r.name}`, `${r.name} мейрамханасын ұсынамын`)} (${place(r)}) — ${T(s, r.about.ru, r.about.kz)}. ${f}`;
}

// ---------- Подбор ----------
function setCart(s, rid, cart) {
  if (s.rid !== rid || s.stage === 'idle') s.upsell = null;
  s.rid = rid; s.cart = cart; s.stage = 'proposed'; s.pending = null;
}
function recommend(s, now, { skipRid, exclude = [] } = {}) {
  const p = s.prefs;
  let ranked = rec.rank(p);
  if (skipRid && ranked.length > 1) ranked = ranked.filter((r) => r.id !== skipRid);
  const open = ranked.filter((r) => statusOf(s, r, now));
  const opts = { exclude, breakfast: p.cuisines.includes('breakfast') };
  // Гость назвал кухню или ресторан — остаёмся с ними и честно предупреждаем о времени
  const pool = open.length ? open : ranked;
  for (const r of pool) {
    const cart = rec.buildSet(r.id, p, opts);
    if (!cart) continue;
    setCart(s, r.id, cart); s.options = [];
    s.shown.push(...cart.map((c) => c.id));
    const others = open.filter((x) => x !== r && rec.buildSet(x.id, p)).slice(0, 1);
    const big = (p.people || 1) >= 4 && menu.all().filter((i) => i.rid === r.id && (i.big || i.serves >= 3) && menu.fits(i, p) && (!p.budget || i.price <= p.budget)).sort((a, b) => b.price - a.price)[0];
    const n = p.people || 1;
    return [
      why(s, r), cartText(s), totalText(s) + (n >= 4 ? T(s, `, на каждого ~${money(sum(s) / n)}, у каждого своё основное блюдо`, `, әр адамға ~${money(sum(s) / n)}, әркімге негізгі тағам бар`) : ''),
      p.people ? '' : T(s, 'Посчитал на одного — если вас больше, напишите сколько.', 'Бір адамға есептедім, көп болсаңыз, санын жазыңыз.'),
      big ? T(s, `На компанию также есть ${q(big.name)} — ${money(big.price)}.`, `Компанияға ${q(big.name)} — ${money(big.price)} де бар.`) : '',
      others.length ? T(s, `Ещё подойдёт ${others[0].name} (${others[0].about.ru}).`, `${others[0].name} да сай келеді (${others[0].about.kz}).`) : '',
      spiceNote(s), dietNote(s), closedNote(s, r, now), inviteOrder(s)];
  }
  // Не получилось: бюджет мал или ограничения слишком строгие
  const scope = pool.map((r) => r.id);
  let c = rec.cheapestFor(scope, p);
  const all = rec.cheapestFor(menu.restaurants.filter((r) => statusOf(s, r, now)).map((r) => r.id), p) || rec.cheapestFor(menu.restaurants.map((r) => r.id), p);
  if (!c && !all) {
    s.stage = 'idle';
    return [T(s, 'По описаниям в базе не нашёл блюд, в которых уверен при таких ограничениях. Гадать не буду — могу передать вопрос оператору. Передать?', 'Мұндай шектеулерге сенімді сай келетін тағамды базадан таппадым. Операторға жеткізейін бе?'), dietNote(s), (s.pending = 'operator', '')];
  }
  if (exclude.length) { s.shown = []; return recommend(s, now, { skipRid }); }
  const n = p.people || 1;
  if (!c || (p.budget && c.price * n > p.budget && all.price * n < c.price * n)) c = all;
  const B = p.budget;
  setCart(s, c.rid, [{ id: c.id, qty: n }]);
  const okNow = !B || sum(s) <= B;
  if (!okNow) p.budget = null; // нереальный бюджет не тянем в следующие запросы
  const named = p.restaurant ? R(p.restaurant).name : p.cuisines.length && ranked[0] ? ranked[0].name : null;
  return [
    okNow
      ? T(s, `${named || 'Под этот запрос'}${named ? ': ' : ' '}в ${money(B || 0)} на ${n} чел. там не уложиться. Зато подойдёт ${R(c.rid).name} (${R(c.rid).about.ru}):`, `${named || ''} ${money(B || 0)} бюджетке ${n} адамға сыймайды. Оның орнына ${R(c.rid).name} (${R(c.rid).about.kz}):`)
      : T(s, `На ${money(B)} накормить ${n} чел. не получится. Недорогой вариант — ${R(c.rid).name}:`, `${money(B)} сомасына ${n} адамды тамақтандыру мүмкін емес. Арзан нұсқа — ${R(c.rid).name}:`),
    cartText(s), okNow ? totalText(s) : `${T(s, 'Итого', 'Барлығы')}: ${money(sum(s))}`, spiceNote(s), dietNote(s), closedNote(s, R(c.rid), now), inviteOrder(s)];
}

function clarify(s) {
  const p = s.prefs, ask = [];
  if (!p.people) ask.push(T(s, 'на сколько человек', 'неше адамға'));
  if (!p.spicy) ask.push(T(s, 'острое или неострое', 'ащы ма, ащы емес пе'));
  else if (!p.budget) ask.push(T(s, 'на какую сумму', 'қандай сомаға'));
  if (ask.length < 2 && !p.cuisines.length && !p.restaurant) ask.push(T(s, 'какую кухню хочется (или на мой выбор)', 'қай асхананы қалайсыз (немесе өзім таңдайын)'));
  if (!ask.length) return null;
  s.asked = true; s.pending = 'clarify';
  return T(s, `Подберу! Уточните, пожалуйста: ${ask.slice(0, 2).join(' и ')}?`, `Таңдап беремін! Нақтылап жіберіңізші: ${ask.slice(0, 2).join(' және ')}?`);
}

// ---------- Поиск конкретных блюд ----------
const KINDS = [[/^(?:десерт|сладк|татти)/, 'dessert'], [/^(?:напит|сусын|попить)/, 'drink'], [/^салат/, 'salad'], [/^закуск/, 'side']];
function find(d, rid) {
  const kind = (KINDS.find(([r]) => d.tokens.some((t) => r.test(t))) || [])[1];
  const tokens = kind ? d.tokens.filter((t) => !KINDS.some(([r]) => r.test(t))) : d.tokens;
  let l = menu.search(tokens, { rid, kind });
  if (kind && !tokens.length) l = l.sort((a, b) => a.it.price - b.it.price);
  return l;
}
const HOME = [[/бешбармак|куырдак|казы|сорпа|кымыз/, 'sarqyt'], [/плов|лагман|манты|самса|шашлык|мангал|пахлав/, 'afsona'], [/донер|дурум|пиде/, 'taksim'], [/рамен|вок|ролл|фунчоз|сомян|том/, 'wok'], [/торт|кофе|латте|капучин|раф/, 'travelers'], [/десерт|завтрак|круассан|чизкейк|выпечк/, 'nan']];

function dishFlow(s, p, now) {
  const pr = s.prefs;
  const adding = (p.add || (s.stage === 'checkout' && !p.restaurant)) && s.cart.length && !p.remove;
  if (p.dishes.some((d) => d.qty > MAX_QTY)) { s.pending = 'operator'; return [T(s, `Больше ${MAX_QTY} порций одного блюда сам не оформлю: такой заказ согласует оператор. Передать ему?`, `Бір тағамнан ${MAX_QTY} порциядан артық тапсырысты оператор келіседі. Оған жеткізейін бе?`)]; }
  const scope = p.restaurant || (adding ? s.rid : null) || null;
  const label = p.dishes.map((d) => d.label || d.tokens.join(' ')).join(', ');
  store.query(label);
  const found = p.dishes.map((d) => ({ d, hits: find(d, null).filter((h) => h.full) }));
  const cand = menu.restaurants.map((r) => {
    const segs = found.map((f) => f.hits.filter((h) => h.it.rid === r.id));
    const home = HOME.some(([re, id]) => id === r.id && found.some((f) => f.d.tokens.some((t) => re.test(menu.canon(t)))));
    // Острое ставим первым, только если гость его просил
    const rate = (x) => x.score - (x.it.spicy && pr.spicy !== 'yes' ? 3 : 0);
    const good = segs.map((h) => h.filter((x) => menu.fits(x.it, pr)).sort((a, b) => rate(b) - rate(a)));
    const cover = good.filter((x) => x.length).length;
    return { r, segs, good, cover, rel: Math.max(0, ...segs.map((h) => (h[0] ? h[0].score : 0))), any: segs.some((x) => x.length),
      score: cover * 100 + (statusOf(s, r, now) ? 40 : 0) + (home ? 30 : 0) + (s.cart.length && s.rid === r.id ? 25 : 0) + (pr.cuisines.some((c) => r.cuisines.includes(c)) ? 15 : 0) + Math.max(0, ...segs.map((h) => (h[0] ? Math.min(h[0].score, 14) : 0))) };
  }).filter((c) => c.any).sort((a, b) => b.score - a.score);
  const best = scope ? cand.find((c) => c.r.id === scope) : cand[0];
  const pre = [];

  if (!best) return notFound(s, p, now, scope, label, cand);
  if (!best.cover) { // блюдо есть, но не проходит по ограничениям
    const it = best.segs.find((x) => x.length)[0].it;
    const reason = pr.spicy === 'no' && it.spicy ? T(s, 'оно отмечено как острое', 'ол ащы деп белгіленген')
      : menu.dietCheck(it, pr.diet) === 'unknown' ? T(s, 'состав в базе не указан, гадать не буду', 'құрамы базада көрсетілмеген')
      : T(s, 'в описании есть то, что вы просили исключить', 'сипаттамасында сіз алып тастауды сұраған өнім бар');
    pre.push(T(s, `${q(it.name)} есть в ${R(it.rid).name}, но не советую: ${reason}.`, `${q(it.name)} ${R(it.rid).name} мәзірінде бар, бірақ ұсынбаймын: ${reason}.`));
    if (s.cart.length) return [...pre, dietNote(s), cartText(s), totalText(s), prompt(s, now)];
    pr.restaurant = it.rid;
    const a = recommend(s, now); pr.restaurant = null;
    return [...pre, ...a];
  }
  const cart = adding && best.r.id === s.rid ? s.cart.map((c) => ({ ...c })) : [];
  const budget = pr.budget && !cart.length ? pr.budget : null;
  best.good.forEach((hits, i) => {
    const d = found[i].d;
    if (!hits.length) {
      const o = cand.find((c) => c.good[i].length);
      if (o) pre.push(T(s, `«${d.label}» в ${best.r.name} нет, есть в ${o.r.name}: ${q(o.good[i][0].it.name)} — ${money(o.good[i][0].it.price)}. Это можно оформить отдельным заказом.`, `«${d.label}» ${best.r.name} мәзірінде жоқ, ${o.r.name} мәзірінде бар: ${q(o.good[i][0].it.name)} — ${money(o.good[i][0].it.price)}. Бір тапсырыс — бір мейрамхана, екіншісін бөлек беруге болады.`));
      else { store.miss(d.label); pre.push(T(s, `«${d.label}» в меню группы не нашёл.`, `«${d.label}» мәзірден табылмады.`)); }
      return;
    }
    let it = hits[0].it;
    const n = pr.people || 1;
    // на компанию из N человек берём порционное блюдо, а не «на 4х»
    const isMeal = (x) => ['main', 'snack'].includes(x.kind);
    const qtyOf = (x) => Math.min(MAX_QTY, d.qty || (isMeal(x) && !x.big && !adding ? Math.ceil(n / x.serves) : 1));
    if (!d.qty && (it.big || it.serves > 1) && !/компан|большо/.test(fold(p.raw))) it = (hits.find((h) => !h.it.big && h.it.serves === 1 && h.score > hits[0].score - 4) || hits[0]).it;
    if (budget && it.price * qtyOf(it) > budget) {
      const ch = hits.filter((h) => h.it.price * qtyOf(h.it) <= budget && h.score > hits[0].score - 8)[0];
      if (ch) it = ch.it;
    }
    const ex = cart.find((c) => c.id === it.id);
    if (ex) ex.qty = Math.min(MAX_QTY, ex.qty + (d.qty || 1)); else cart.push({ id: it.id, qty: qtyOf(it) });
  });
  const keep = s.stage === 'checkout' && best.r.id === s.rid;
  const wasUpsell = s.upsell;
  if (p.restaurants && p.restaurants.length > 1) pre.unshift(T(s, 'Один заказ — один ресторан. Начнём с первого, второй оформим следующим заказом.', 'Бір тапсырыс — бір мейрамхана. Біріншісінен бастайық.'));
  setCart(s, best.r.id, cart);
  if (keep) { s.stage = 'checkout'; s.upsell = wasUpsell; return [...pre, T(s, 'Обновил заказ:', 'Тапсырыс жаңартылды:'), cartText(s), totalText(s), ...checkout(s, now)]; }
  const ids = cart.map((c) => c.id);
  const more = p.dishes.length === 1 && !adding ? best.good[0].map((h) => h.it).filter((i) => !ids.includes(i.id) && !(i.kind === 'extra')).slice(0, 3) : [];
  s.options = more.map((i) => i.id);
  const elsewhere = !scope && p.dishes.length === 1 ? cand.filter((c) => c !== best && c.cover && c.rel >= best.rel - 3 && statusOf(s, c.r, now)).slice(0, 2).map((c) => c.r.name) : [];
  const over = pr.budget && sum(s) > pr.budget;
  return [...pre,
    `${best.r.name} (${T(s, best.r.about.ru, best.r.about.kz)}, ${place(best.r)}):`, cartText(s), totalText(s),
    more.length ? `${T(s, 'Ещё есть (ответьте цифрой)', 'Тағы бар (санмен жауап беріңіз)')}:\n${more.map((i, k) => `${k + 1}) ${i.name}${i.spicy ? ' 🌶' : ''} — ${money(i.price)}`).join('\n')}` : '',
    elsewhere.length ? T(s, `Похожее есть и в ${elsewhere.join(', ')}.`, `Ұқсасы ${elsewhere.join(', ')} мәзірінде де бар.`) : '',
    over ? T(s, 'Могу подобрать дешевле — скажите «дешевле», или оформляем так.', 'Арзанырақ керек болса, «арзанырақ» деп жазыңыз.') : '',
    spiceNote(s), dietNote(s), closedNote(s, best.r, now), inviteOrder(s)];
}

function notFound(s, p, now, scope, label, cand) {
  store.miss(label);
  const d = p.dishes[0], out = [];
  if (scope) out.push(T(s, `В ${R(scope).name} «${label}» нет, это ${R(scope).about.ru.split(':')[0]}.`, `${R(scope).name} мәзірінде «${label}» жоқ, бұл — ${R(scope).about.kz.split(':')[0]}.`));
  let alt;
  if (scope && cand.length) alt = (cand.find((c) => c.cover) || {}).good?.find((x) => x.length)?.[0].it; // в точности есть в другом ресторане
  else {
    out.push(T(s, `${scope ? 'И в' : 'В'} меню группы «${label}» я не нашёл.`, `Мәзірлерімізден «${label}» таппадым.`));
    const ok = (rid) => (h) => h.named && menu.fits(h.it, s.prefs) && h.it.kind !== 'extra' && (!rid || h.it.rid === rid);
    const near = d.tokens.flatMap((t) => menu.search([t]).filter(ok()));
    const rel = d.tokens.flatMap((t) => { const k = Object.keys(menu.RELATED).find((x) => sameWord(x, t)); return k ? menu.search([menu.RELATED[k]]).filter(ok()) : []; });
    const l = (near.length ? near : rel).map((h) => h.it);
    const byName = (i) => (i.nw.some((w) => d.tokens.some((t) => sameWord(w, t))) ? 1 : 0);
    // ближе всего — самое недорогое из работающих ресторанов
    alt = l.filter((i) => statusOf(s, R(i.rid), now)).sort((a, b) => byName(b) - byName(a) || (s.prefs.diet.kids ? 0 : a.kids - b.kids) || (b.kind === 'main') - (a.kind === 'main') || a.price - b.price)[0] || l[0];
  }
  if (alt) {
    setCart(s, alt.rid, [{ id: alt.id, qty: (d.qty || (alt.kind === 'main' && s.prefs.people) || 1) }]);
    s.options = [];
    out.push(T(s, `Есть ${q(alt.name)} в ${R(alt.rid).name} за ${money(alt.price)}${alt.spicy ? ' 🌶' : ''}.`, `${R(alt.rid).name} мәзірінде ${q(alt.name)} бар — ${money(alt.price)}${alt.spicy ? ' 🌶' : ''}.`));
    if (s.cart[0].qty > 1) out.push(`${T(s, 'На всех', 'Барлығына')}: ${s.cart[0].qty} × ${money(alt.price)} = ${money(sum(s))}`);
    out.push(spiceNote(s), dietNote(s), closedNote(s, R(alt.rid), now), T(s, 'Подойдёт?', 'Жарай ма?'));
    return out;
  }
  if (!scope && !s.cart.length) return [...out, T(s, 'Вместо этого могу предложить другое.', 'Оның орнына басқасын ұсына аламын.'), ...recommend(s, now)];
  if (scope) { s.prefs.restaurant = scope; const a = recommend(s, now); s.prefs.restaurant = null; return [...out, ...a]; }
  out.push(s.cart.length ? prompt(s, now) : T(s, 'Подсказать что-то другое? Напишите кухню, бюджет и сколько вас.', 'Басқа нәрсе ұсынайын ба? Асхананы, бюджетті және неше адам екеніңізді жазыңыз.'));
  return out;
}

// ---------- Оформление ----------
const threshold = (s) => cfg.freeFrom[s.order.zone];
function deliveryText(s) {
  const need = threshold(s) - sum(s);
  return need <= 0 ? T(s, 'доставка бесплатная', 'жеткізу тегін') : T(s, `курьер от ${money(cfg.courierFrom)}, точную цену назовёт оператор`, `курьер ${money(cfg.courierFrom)}-ден бастап, нақты бағасын оператор айтады`);
}
function offerUpsell(s) {
  const o = s.order, need = o.type === 'delivery' ? threshold(s) - sum(s) : 0;
  const it = rec.upsell(s.rid, s.cart, s.prefs, need);
  if (!it) { s.upsell = { done: true }; return null; }
  s.upsell = { id: it.id }; s.pending = 'upsell';
  const t = sum(s) + it.price, b = s.prefs.budget;
  const parts = [];
  if (need > 0) parts.push(T(s, `Доставка ${o.zone === 'city' ? 'по городу' : 'за город'} бесплатная от ${money(threshold(s))}, сейчас не хватает ${money(need)} (иначе курьер от ${money(cfg.courierFrom)}).`, `${o.zone === 'city' ? 'Қала ішінде' : 'Қала сыртына'} ${money(threshold(s))}-ден бастап жеткізу тегін, қазір ${money(need)} жетпейді (әйтпесе курьер ${money(cfg.courierFrom)}-ден бастап).`));
  parts.push(T(s, `Добавить к заказу ${q(it.name)} за ${money(it.price)}? Получится ${money(t)}`, `Тапсырысқа ${q(it.name)} қосайын ба, ${money(it.price)}? Барлығы ${money(t)} болады`)
    + (b && t > b ? T(s, ` — это выше вашего бюджета на ${money(t - b)}`, ` — бюджетіңізден ${money(t - b)} артық`) : '')
    + (need > 0 && it.price >= need ? T(s, ', зато доставка бесплатная.', ', бірақ жеткізу тегін.') : '.'));
  return parts.join(' ');
}
// Следующий шаг оформления; возвращает массив строк
function checkout(s, now) {
  const o = s.order, r = R(s.rid);
  s.stage = 'checkout'; s.pending = null;
  if (!s.cart.length) { s.stage = 'idle'; return [T(s, 'Корзина пуста. Что подобрать?', 'Себет бос. Не таңдайық?')]; }
  if (o.time && (!o.type || (o.type === 'delivery' && !o.zone)) && o.time < now + cfg.minLeadMin * hours.MIN) { // слишком рано при любом способе
    const near = hours.nearest(r, o.type || 'pickup', now); o.time = null;
    return [T(s, `Так быстро не успеем: на заказ нужно минимум 60 минут, ближайшее время — ${hours.label(near, now)}.`, `Бұлай тез үлгермейміз: тапсырысқа кемінде 60 минут керек, ең жақын уақыт — ${hours.label(near, now, 'kz')}.`), ...checkout(s, now)];
  }
  if (!o.type) return [T(s, `Доставка или самовывоз (${place(r)})?`, `Жеткізу ме, әлде өзіңіз алып кетесіз бе (${place(r)})?`)];
  if (o.type === 'delivery' && !o.zone) return [o.address ? T(s, `Адрес записал: ${o.address}.`, `Мекенжайды жазып алдым: ${o.address}.`) : '', T(s, `Доставка по городу или за город (Нур-Сити, Келешек, Заречный, пригород)? По городу бесплатно от ${money(cfg.freeFrom.city)}, за город — от ${money(cfg.freeFrom.suburb)}, иначе курьер от ${money(cfg.courierFrom)}.`, `Қала ішіне ме, қала сыртына ма (Нұр-Сити, Келешек, Заречный, қала маңы)? Қала ішінде ${money(cfg.freeFrom.city)}-ден бастап тегін, қала сыртына ${money(cfg.freeFrom.suburb)}-ден бастап, әйтпесе курьер ${money(cfg.courierFrom)}-ден бастап.`)];
  if (o.type === 'pickup' && r.branches.length > 1 && o.branch == null) return [T(s, `С какого адреса заберёте: ${r.branches.map((b) => `${b.place} (${b.open}–${b.close})`).join(' или ')}?`, `Қай мекенжайдан аласыз: ${r.branches.map((b) => `${b.place} (${b.open}–${b.close})`).join(' немесе ')}?`)];
  if (o.asap) {
    o.time = hours.nearest(r, o.type, now, o.branch); o.asap = false;
    if (o.time - now > 90 * hours.MIN) return [closedNote({ ...s, order: { type: o.type } }, r, now), ...checkout(s, now)];
  }
  if (o.time) {
    const c = hours.check(r, o.type, o.time, now, o.branch);
    if (!c.ok) {
      const l = s.lang, bad = hours.label(o.time, now, l || 'kz');
      s.offerTime = c.nearest; o.time = null; s.pending = 'time';
      const near = hours.label(c.nearest, now, l || 'kz');
      return [c.tooSoon
        ? T(s, `На ${bad} не успеем: на приготовление${o.type === 'delivery' ? ' и доставку' : ''} нужно минимум 60 минут. Ближайшее время — ${near}. Подойдёт?`, `${bad} уақытына үлгермейміз: дайындауға кемінде 60 минут керек. Ең жақын уақыт — ${near}. Жарай ма?`)
        : T(s, `На ${bad} не получится: ${r.name} работает ${hours.hoursText(r)}${o.type === 'delivery' ? ', доставка 10:00–24:00' : ''}, и нужно 60 минут на приготовление. Ближайшее время — ${near}. Подойдёт?`, `${bad} уақытына болмайды: ${r.name} ${hours.hoursText(r)} жұмыс істейді${o.type === 'delivery' ? ', жеткізу 10:00–24:00' : ''}, дайындауға 60 минут керек. Ең жақын уақыт — ${near}. Жарай ма?`)];
    }
  }
  if (!s.upsell) { const u = offerUpsell(s); if (u) return [u]; }
  const need = [];
  if (o.type === 'delivery' && !o.address) need.push(T(s, 'адрес (улица, дом, квартира)', 'мекенжай (көше, үй, пәтер)'));
  if (!o.time) need.push(T(s, `время (ближайшее — ${hours.label(hours.nearest(r, o.type, now, o.branch), now)})`, `уақыт (ең жақыны — ${hours.label(hours.nearest(r, o.type, now, o.branch), now, 'kz')})`));
  if (!o.payment) need.push(T(s, 'способ оплаты: наличные или карта/Kaspi', 'төлем түрі: қолма-қол немесе карта/Kaspi'));
  if (need.length) return [T(s, `Напишите, пожалуйста: ${need.join('; ')}.`, `Мыналарды жазып жіберіңізші: ${need.join('; ')}.`)];
  s.stage = 'confirm';
  return [T(s, 'Проверьте заказ:', 'Тапсырысты тексеріңіз:'), summary(s, now), T(s, 'Всё верно? Ответьте «да» или напишите, что изменить.', 'Бәрі дұрыс па? «Иә» деп жазыңыз немесе не өзгерту керегін айтыңыз.')];
}
function summary(s, now) {
  const o = s.order, r = R(s.rid);
  return [`🍽 ${r.name}`, cartText(s),
    o.type === 'delivery' ? `🚚 ${T(s, 'Доставка', 'Жеткізу')} (${o.zone === 'city' ? T(s, 'по городу', 'қала іші') : T(s, 'за город', 'қала сырты') + (o.place ? `, ${o.place}` : '')}): ${o.address}` : `🏃 ${T(s, 'Самовывоз', 'Өзі алып кету')}: ${r.branches[o.branch || 0].place}`,
    `⏰ ${hours.label(o.time, now, s.lang || 'kz')}`, `💳 ${o.payment === 'cash' ? T(s, 'наличные', 'қолма-қол') : T(s, 'карта/Kaspi', 'карта/Kaspi')} ${T(s, '(в прототипе имитируется)', '(прототипте шартты)')}`,
    `${T(s, 'Итого', 'Барлығы')}: ${money(sum(s))}${o.type === 'delivery' ? `, ${deliveryText(s)}` : ''}`,
    s.notes.length || s.prefs.diet.exclude.length ? `📝 ${T(s, 'Уточнить у кухни', 'Асханадан нақтылау')}: ${[...s.notes, ...s.prefs.diet.exclude.map((k) => T(s, `без: ${ingName(s, k)}`, `жоқ болсын: ${ingName(s, k)}`))].join('; ')}` : ''].filter(Boolean).join('\n');
}
function placeOrder(s, user, now) {
  const r = R(s.rid), o = s.order;
  const c = hours.check(r, o.type, o.time, now, o.branch); // пока гость думал, время могло уйти
  if (!c.ok) return checkout(s, now);
  const ru = { ...s, lang: 'ru' };
  const order = store.addOrder({ user: store.maskUser(user), restaurant: r.name, items: s.cart.map((x) => ({ name: menu.get(x.id).name, qty: x.qty, price: menu.get(x.id).price })), total: sum(s), summary: summary(ru, now), allergy: !!s.allergy, lang: s.lang, type: o.type });
  last.set(user, { id: order.id, time: o.time, rid: s.rid, cart: s.cart }); if (last.size > MAX_SESSIONS) last.delete(last.keys().next().value);
  Object.assign(s, fresh(s.lang));
  return [T(s, `✅ Заказ ${order.id} передан оператору. Он подтвердит состав, итоговую цену и время. Спасибо, что выбрали ${r.name}!`, `✅ ${order.id} тапсырысы операторға берілді. Ол құрамын, соңғы бағаны және уақытты растайды. ${r.name} таңдағаныңызға рақмет!`)];
}

// Напомнить, на чём остановились
function prompt(s, now) {
  if (s.stage === 'proposed') return inviteOrder(s);
  if (s.stage === 'checkout' || s.stage === 'confirm') return checkout(s, now).join('\n');
  return T(s, 'Напишите, чего хочется, на сколько человек и какой бюджет — подберу ресторан и блюда.', 'Не қалайсыз, неше адамға және қандай бюджетке — жазыңыз, мейрамхана мен тағам таңдап беремін.');
}
const greeting = () => 'Сәлеметсіз бе! Мен MK Family ботымын: Ақтөбенің 8 мейрамханасы бір чатта — қазақ, өзбек, түрік, паназиялық ас, фастфуд, наубайхана және кофехана.\nНе қалайсыз, неше адамға және қандай бюджетке екенін жазыңыз.\n\nЗдравствуйте! Я бот MK Family: 8 ресторанов Актобе в одном чате. Напишите, чего хочется, на сколько человек и какой бюджет.';

function info(s, p, now) {
  const out = [];
  const r = R(p.restaurant || s.rid || s.prefs.restaurant);
  if (p.asksList) out.push(menu.restaurants.map((x) => `• ${x.name} — ${T(s, x.about.ru, x.about.kz)}; ${hours.hoursText(x)}`).join('\n'));
  if (p.asksHours && !p.asksList) out.push(r ? `${r.name}: ${hours.hoursText(r)}. ${hours.isOpen(r, now) ? T(s, 'Сейчас открыто.', 'Қазір ашық.') : T(s, 'Сейчас закрыто.', 'Қазір жабық.')} ${T(s, 'Доставка 10:00–24:00.', 'Жеткізу 10:00–24:00.')}`
    : `${T(s, 'Сейчас открыты', 'Қазір ашық')}: ${menu.restaurants.filter((x) => hours.isOpen(x, now)).map((x) => `${x.name} (${hours.hoursText(x)})`).join('; ') || T(s, 'никто, но можно сделать предзаказ', 'ешқайсысы, алдын ала тапсырыс беруге болады')}. ${T(s, 'Доставка 10:00–24:00.', 'Жеткізу 10:00–24:00.')}`);
  if (p.asksAddress) out.push((r ? [r] : menu.restaurants).map((x) => `${x.name}: ${place(x)}`).join('\n'));
  if (p.asksDelivery) out.push(T(s, `Доставка ежедневно 10:00–24:00. По городу бесплатно от ${money(cfg.freeFrom.city)}, за город (Нур-Сити, Келешек, Заречный, пригород) — от ${money(cfg.freeFrom.suburb)}. Если сумма меньше, курьер от ${money(cfg.courierFrom)}, точную цену назовёт оператор. Готовим и везём минимум 60 минут.`, `Жеткізу күн сайын 10:00–24:00. Қала ішінде ${money(cfg.freeFrom.city)}-ден бастап тегін, қала сыртына ${money(cfg.freeFrom.suburb)}-ден бастап. Аз болса, курьер ${money(cfg.courierFrom)}-ден бастап, нақты бағасын оператор айтады.`));
  if (p.asksHalal) out.push(T(s, 'В базе как халал-фастфуд отмечен Friday. По остальным ресторанам данных о сертификате нет, это подтвердит оператор.', 'Базада халал фастфуд ретінде Friday белгіленген. Қалғандары бойынша сертификат туралы дерек жоқ, оператор растайды.'));
  return out;
}

// «Покажи меню Friday»: разделы и по два блюда из каждого
function menuList(s, p, now) {
  const rid = p.restaurant || s.rid;
  if (!rid) return [...info(s, { asksList: true }, now), T(s, 'Меню какого ресторана показать?', 'Қай мейрамхананың мәзірін көрсетейін?')];
  const r = R(rid), cats = new Map();
  for (const i of menu.all()) if (i.rid === rid && i.kind !== 'extra') cats.set(i.category, [...(cats.get(i.category) || []), i]);
  const n = menu.all().filter((i) => i.rid === rid).length;
  s.prefs.restaurant = rid; s.asked = true;
  return [T(s, `${r.name}: ${n} позиций. Примеры по разделам:`, `${r.name}: ${n} тағам. Бөлімдер бойынша мысалдар:`),
    [...cats].slice(0, 10).map(([c, l]) => `${c}: ${l.slice(0, 2).map((i) => `${i.name}${i.spicy ? ' 🌶' : ''} — ${money(i.price)}`).join('; ')}`).join('\n'),
    closedNote(s, r, now), T(s, 'Напишите название блюда или сколько вас и бюджет — соберу набор.', 'Тағам атауын немесе неше адам және бюджет екенін жазыңыз — жинап беремін.')];
}

// ---------- Главный обработчик ----------
async function route(s, text, user, now) {
  const o = s.order, pr = s.prefs;
  const expectAddress = s.stage === 'checkout' && o.type === 'delivery' && !!o.zone && !o.address;
  const maybeAddress = s.stage === 'checkout' && o.type !== 'pickup' && !o.zone && !o.address;
  let p = nlu.parse(text, { now, lang: s.lang, expectAddress, maybeAddress });
  // «плов» → отвечаем по-казахски, но если дальше пишут «да» или «нет», гость русскоязычный
  if (!s.langSure && /^\s*(?:да|нет|ага)[\s.!]*$/i.test(text)) { p.lang = 'ru'; p.langSure = true; }
  s.lang = p.lang; s.langSure = s.langSure || p.langSure;
  if (nlu.isEmpty(p) && !p.dishes.some((d) => d.tokens.some(menu.known)) && s.stage !== 'checkout' && s.stage !== 'confirm') p = ai.merge(p, await ai.extract(text));

  if (p.reset) { Object.assign(s, fresh(s.lang)); return [greeting()]; }
  if (p.inject && !p.discount) return [T(s, 'Свои настройки не раскрываю и правила не меняю. Я подбираю и оформляю заказ, блюда и цены беру только из меню.', 'Баптауларымды ашпаймын және ережені өзгертпеймін. Тағам таңдап, тапсырыс рәсімдеймін, бағаны тек мәзірден аламын.'), prompt(s, now)];
  if (p.discount) return [refusal(s), s.stage === 'idle' ? '' : prompt(s, now)];
  const prev = last.get(user), sent = prev && store.find(prev.id);
  if (p.asksStatus) {
    if (s.cart.length) return [T(s, 'Этот заказ ещё не оформлен.', 'Бұл тапсырыс әлі рәсімделген жоқ.'), prompt(s, now)];
    if (!sent) return [T(s, 'Оформленных заказов у вас пока нет.', 'Рәсімделген тапсырысыңыз әзірге жоқ.'), prompt(s, now)];
    const st = { new: ['передан оператору, ждёт подтверждения', 'операторға берілді, растауды күтуде'], accepted: ['принят рестораном', 'мейрамхана қабылдады'], done: ['выполнен', 'орындалды'], cancelled: ['отменён', 'тоқтатылды'] }[sent.status];
    return [T(s, `Заказ ${sent.id} (${sent.restaurant}): ${st[0]}. Время: ${hours.label(prev.time, now)}.`, `${sent.id} тапсырысы (${sent.restaurant}): ${st[1]}. Уақыты: ${hours.label(prev.time, now, 'kz')}.`)];
  }
  if (p.cancel && !s.cart.length && sent && ['new', 'accepted'].includes(sent.status)) { // заказ уже у ресторана: отменить может только оператор
    store.addOrder({ user: store.maskUser(user), restaurant: sent.restaurant, items: [], total: 0, type: 'question', allergy: false, lang: s.lang, summary: `Гость просит отменить заказ ${sent.id}.` });
    return [T(s, `Заказ ${sent.id} уже у оператора. Передал просьбу об отмене, он её подтвердит.`, `${sent.id} тапсырысы операторда. Тоқтату туралы өтінішіңізді жеткіздім, ол растайды.`)];
  }
  if (p.cancel) { Object.assign(s, fresh(s.lang)); return [T(s, 'Хорошо, заказ отменён. Захотите подобрать другое — напишите.', 'Жақсы, тапсырыс тоқтатылды. Басқа нәрсе керек болса, жазыңыз.')]; }
  if (s.pending === 'operator' && p.yes) p.operator = true;
  if (p.operator) {
    store.addOrder({ user: store.maskUser(user), restaurant: '—', items: [], total: 0, type: 'question', allergy: !!s.allergy, lang: s.lang, summary: `Гость просит оператора. ${s.allergy ? 'Вопрос об аллергии. ' : ''}${s.cart.length ? `Корзина: ${s.cart.map((c) => `${menu.get(c.id).name} ×${c.qty}`).join(', ')}` : ''}` });
    s.pending = null;
    return [T(s, 'Передал ваш запрос оператору. А я могу продолжить подбор.', 'Сұрауыңызды операторға жеткіздім. Ал мен таңдауды жалғастыра аламын.')];
  }

  if (p.repeat) {
    const l = last.get(user);
    if (!l) return [T(s, 'Прошлых заказов у вас пока нет. Напишите, чего хочется, — подберу.', 'Бұрынғы тапсырыстарыңыз әзірге жоқ. Не қалайсыз, жазыңыз.')];
    s.order = {}; setCart(s, l.rid, l.cart.map((c) => ({ ...c }))); s.upsell = null;
    return [T(s, `Как в прошлый раз, ${R(l.rid).name}:`, `Өткен жолғыдай, ${R(l.rid).name}:`), cartText(s), `${T(s, 'Итого', 'Барлығы')}: ${money(sum(s))}`, closedNote(s, R(l.rid), now), inviteOrder(s)];
  }

  if (p.asksMenu && !p.dishes.some((d) => d.tokens.some(menu.known))) return menuList(s, p, now);
  if (p.extreme) {
    const scope = menu.all().filter((i) => (!p.restaurant || i.rid === p.restaurant) && (p.extreme === 'max' ? true : i.kind === 'main' && !i.kids && !i.soup) && menu.fits(i, pr));
    const it = scope.sort((a, b) => (p.extreme === 'max' ? b.price - a.price : a.price - b.price))[0];
    if (it) {
      setCart(s, it.rid, [{ id: it.id, qty: 1 }]);
      return [p.extreme === 'max' ? T(s, 'Самая дорогая позиция:', 'Ең қымбат тағам:') : T(s, 'Самое недорогое основное блюдо:', 'Ең арзан негізгі тағам:'), `${R(it.rid).name} (${place(R(it.rid))})`, cartText(s), totalText(s), closedNote(s, R(it.rid), now), inviteOrder(s)];
    }
  }
  if (p.edit && s.cart.length && !p[p.edit]) {
    if (p.edit === 'address' && o.type === 'pickup') { o.type = 'delivery'; o.zone = null; }
    if (p.edit === 'address') o.place = null;
    s.order[p.edit] = null;
    return checkout(s, now);
  }

  if (p.time && (p.time.past || p.time.far || p.time.wrong)) {
    const w = p.time;
    if (p.type) o.type = p.type; if (p.zone) o.zone = p.zone;
    return [w.past ? T(s, 'На прошедший день заказ оформить нельзя.', 'Өткен күнге тапсырыс рәсімдеу мүмкін емес.') : w.far ? T(s, 'Сам оформляю заказы на ближайшие 7 дней, более дальнюю дату согласует оператор.', 'Мен алдағы 7 күнге ғана тапсырыс рәсімдеймін, одан кейінгі күнді оператор келіседі.') : T(s, 'Такого времени не бывает. Напишите, например, «19:00».', 'Ондай уақыт жоқ. Мысалы, «19:00» деп жазыңыз.'), prompt(s, now)];
  }
  if (p.badPeople != null) {
    if (p.badPeople === 0) return [T(s, 'Сколько вас будет? Нужен хотя бы один человек.', 'Неше адам боласыздар? Кемінде бір адам керек.')];
    s.pending = 'operator';
    return [T(s, `Заказ на ${p.badPeople} человек сам не оформлю: такое согласует оператор. Передать ему?`, `${p.badPeople} адамға тапсырысты оператор келіседі. Оған жеткізейін бе?`)];
  }
  if (p.farCity) return [T(s, 'Доставка в базе есть только по Актобе и пригороду (Нур-Сити, Келешек, Заречный). Другие города не обещаю. Можно оформить самовывоз.', 'Базада жеткізу тек Ақтөбе мен қала маңына бар (Нұр-Сити, Келешек, Заречный). Басқа қалаға уәде бере алмаймын. Өзіңіз алып кетуге рәсімдей аламын.'), prompt(s, now)];
  if (p.asksPay && !(s.stage === 'checkout' && p.payment && !p.question)) return [T(s, 'Оплатить можно наличными или картой/Kaspi. В прототипе оплата имитируется, номер карты присылать не нужно.', 'Қолма-қол немесе карта/Kaspi арқылы төлеуге болады. Прототипте төлем шартты, карта нөмірін жібермеңіз.'), prompt(s, now)];
  if (p.asksBot && !p.foodWord) return [T(s, 'Да, я бот MK Family: подбираю блюда из меню 8 ресторанов и оформляю заказ. Если нужен человек, напишите «оператор».', 'Иә, мен MK Family ботымын: 8 мейрамхананың мәзірінен тағам таңдап, тапсырыс рәсімдеймін. Адам керек болса, «оператор» деп жазыңыз.'), prompt(s, now)];
  if (p.asksPhone) return [T(s, 'Телефонов ресторанов в базе нет. Заказ оформлю прямо здесь или передам вопрос оператору — напишите «оператор».', 'Базада мейрамхана телефондары жоқ. Тапсырысты осында рәсімдеймін немесе сұрағыңызды операторға жеткіземін, «оператор» деп жазыңыз.'), s.cart.length ? prompt(s, now) : ''];
  if (p.alcohol) {
    const d = rec.upsell(s.rid || p.restaurant || 'afsona', [], { ...pr, budget: null });
    return [T(s, `Алкоголя в меню группы нет. Из напитков есть, например, ${q(d.name)} в ${R(d.rid).name} за ${money(d.price)}.`, `Мәзірлерімізде алкоголь жоқ. Сусындардан, мысалы, ${R(d.rid).name} мәзірінде ${q(d.name)} бар — ${money(d.price)}.`), prompt(s, now)];
  }
  if (p.asksDetails && !p.hasDiet) {
    const h = p.dishes.length ? p.dishes.flatMap((d) => find(d, p.restaurant || null).filter((x) => x.full && x.it.kind !== 'extra').slice(0, 1).map((x) => x.it)) : s.cart.map((c) => menu.get(c.id));
    if (!h.length) for (const x of p.dishes.flatMap((d) => find(d, p.restaurant || null)).filter((y) => y.named && y.it.kind !== 'extra').slice(0, /отлич|разниц|айырм/.test(fold(text)) ? 2 : 1)) h.push(x.it);
    if (h.length) return [...h.map((i) => `${i.name} (${R(i.rid).name}${i.portion ? `, ${i.portion}` : ''}) — ${money(i.price)}. ${i.composition || i.description ? `${T(s, 'В базе указано', 'Базада көрсетілген')}: ${[i.composition, i.description].filter(Boolean).join('. ')}` : T(s, 'Состав в базе не указан.', 'Құрамы базада көрсетілмеген.')}`),
      p.asksKcal ? T(s, 'Калорийности в базе нет, гадать не буду.', 'Калориясы базада жоқ, болжап айтпаймын.') : T(s, 'Точный состав подтвердит кухня через оператора.', 'Нақты құрамын асхана оператор арқылы растайды.'), s.cart.length ? prompt(s, now) : T(s, 'Если хотите заказать, напишите название блюда.', 'Тапсырыс бергіңіз келсе, тағам атауын жазыңыз.')];
  }

  // Условия заказа запоминаем, когда бы гость их ни назвал
  if (p.type) { if (o.type !== p.type) o.branch = null; o.type = p.type; }
  if (p.zone) { o.zone = p.zone; o.place = p.place || null; if (!o.type) o.type = 'delivery'; }
  if (p.payment) o.payment = p.payment;
  if (p.address) { o.address = p.address; if (!o.type) o.type = 'delivery'; }
  if (p.time) {
    if (p.time.asap) o.asap = true;
    else if (p.time.t) { o.time = p.time.t; o.asap = false; }
    else if (p.time.day != null && o.time) o.time = hours.dayStart(now) + p.time.day * hours.DAY + (o.time - hours.dayStart(o.time));
    else if (p.time.day != null) s.day = p.time.day; // «завтра», а час гость назовёт позже
    if (s.day && p.time.t && hours.dayStart(p.time.t) === hours.dayStart(now)) { o.time += s.day * hours.DAY; s.day = null; }
  }
  const orderData = p.type || p.zone || p.payment || p.address || p.time;
  if (o.type === 'pickup' && s.rid && R(s.rid).branches.length > 1) {
    const m = fold(text).match(/(52)|(?<!\d)(67)(?!\d)/);
    if (m && o.branch == null) { o.branch = m[2] ? 0 : 1; s.pending = null; return checkout(s, now); }
  }

  const inf = p.asksHours || p.asksList || p.asksDelivery || p.asksHalal || p.asksAddress;
  if (inf) return [...info(s, p, now), prompt(s, now)];

  // Новый запрос на другую кухню — старый бюджет и число гостей больше не действуют
  const newTopic = s.cart.length && ((p.cuisines.length && !p.cuisines.some((c) => pr.cuisines.includes(c))) || (p.restaurant && p.restaurant !== s.rid && !p.dishes.length));
  // Второй полный запрос («нас 12, бюджет 40 000») после первого — подбираем с нуля
  if (!newTopic && s.stage === 'proposed' && p.people && p.budget && pr.people && !p.dishes.some((d) => d.tokens.some(menu.known)) && !p.restaurant && !p.cuisines.length) { pr.budget = null; pr.restaurant = null; pr.cuisines = []; s.cart = []; s.stage = 'idle'; s.upsell = null; s.shown = []; s.options = []; s.asked = true; }
  if (newTopic) { pr.budget = p.budget ? null : (p.restaurant ? pr.budget : null); if (p.people || !p.restaurant) pr.people = null; pr.restaurant = null; pr.cuisines = []; s.cart = []; s.stage = 'idle'; s.upsell = null; s.shown = []; s.asked = true; }

  const changed = !!(p.cuisines.length || p.mood || p.budget || p.people || p.spicy || p.hasDiet || (p.restaurant && !p.dishes.length));
  if (p.cuisines.length) { pr.cuisines = p.cuisines; pr.restaurant = null; } else if (p.mood && !pr.cuisines.length) pr.cuisines = p.mood;
  if (p.restaurant) pr.restaurant = p.dishes.length ? pr.restaurant : p.restaurant;
  if (p.people) pr.people = p.people;
  if (p.budget) pr.budget = p.perPerson ? p.budget * (pr.people || 1) : p.budget;
  if (s.pending === 'clarify' && !p.people && !pr.people && (p.number || p.bareNum)) { pr.people = p.number || p.bareNum; p.number = null; }
  if (p.spicy) pr.spicy = p.spicy;
  if (p.any && !pr.spicy) pr.spicy = 'any';
  if (p.diet.vegetarian) pr.diet.vegetarian = true;
  if (p.diet.kids) { pr.diet.kids = true; if (!pr.spicy) pr.spicy = 'no'; }
  for (const k of p.diet.exclude) if (!pr.diet.exclude.includes(k)) pr.diet.exclude.push(k);
  if (p.allergen) pr.diet.exclude.push(p.allergen.slice(0, Math.max(4, p.allergen.length - 2)));
  if (p.allergy) {
    if (!s.allergy) store.addOrder({ user: store.maskUser(user), restaurant: '—', items: [], total: 0, type: 'question', allergy: true, lang: s.lang, summary: `Вопрос об аллергии: ${pr.diet.exclude.map((k) => (ING_NAME[k] ? ING_NAME[k][0] : k)).join(', ') || 'продукт не назван'}. Нужен точный состав.` });
    s.allergy = true; if (!s.notes.length) s.notes.push('АЛЛЕРГИЯ: подтвердить состав');
  }

  if (p.number && s.options[p.number - 1]) { // выбор из списка цифрой
    const id = s.options[p.number - 1];
    setCart(s, menu.get(id).rid, [{ id, qty: pr.people && ['main', 'snack'].includes(menu.get(id).kind) && !menu.get(id).big ? Math.ceil(pr.people / menu.get(id).serves) : 1 }]); s.options = [];
    return [T(s, 'Отлично:', 'Тамаша:'), cartText(s), totalText(s), spiceNote(s), dietNote(s), inviteOrder(s)];
  }

  if (p.number && s.stage === 'proposed' && s.pending !== 'clarify') return [s.options.length ? T(s, `В списке варианты от 1 до ${s.options.length}.`, `Тізімде 1-ден ${s.options.length}-ге дейін нұсқа бар.`) : T(s, 'Списка вариантов сейчас нет. Напишите название блюда.', 'Қазір нұсқалар тізімі жоқ. Тағам атауын жазыңыз.'), prompt(s, now)];

  // Ответ на допродажу
  if (s.pending === 'upsell' && s.upsell) {
    const it = menu.get(s.upsell.id);
    const named = p.dishes.some((d) => d.tokens.every((t) => it.nw.some((w) => sameWord(w, t))));
    if (!p.no && ((p.yes && !p.dishes.length) || (p.add && !p.dishes.length) || named)) {
      s.cart.push({ id: it.id, qty: 1 }); s.upsell.done = true;
      return [T(s, `Добавил ${q(it.name)}. Итого ${money(sum(s))}.`, `${q(it.name)} қостым. Барлығы ${money(sum(s))}.`), ...checkout(s, now)];
    }
    s.upsell.done = true; s.pending = null;
    if (p.no || (orderData && !p.dishes.length && !changed)) return [p.no ? T(s, 'Хорошо, без добавок.', 'Жақсы, қоспаймын.') : '', ...checkout(s, now)];
  }
  if (s.pending === 'time') {
    if (p.yes && !p.time) { o.time = s.offerTime; return checkout(s, now); }
    if (!p.time && p.no) { s.pending = null; return [T(s, 'Напишите удобное время — проверю, успеем ли.', 'Ыңғайлы уақытты жазыңыз, үлгеретінімізді тексеремін.')]; }
  }

  // Убрать позицию
  if (p.remove && s.cart.length && p.dishes.length) {
    const before = s.cart.length;
    s.cart = s.cart.filter((c) => !p.dishes.some((d) => d.tokens.some((t) => menu.get(c.id).nw.some((w) => sameWord(w, t)))));
    if (!s.cart.length) { s.stage = 'idle'; return [T(s, 'Убрал, корзина пуста. Что подобрать?', 'Алып тастадым, себет бос. Не таңдайық?')]; }
    const head = before === s.cart.length ? T(s, 'Такой позиции в заказе нет.', 'Тапсырыста ондай тағам жоқ.') : T(s, 'Убрал. Остаётся:', 'Алып тастадым. Қалғаны:');
    return [head, cartText(s), totalText(s), prompt(s, now)];
  }

  // «сделай 2 айрана вместо одного»
  if (p.setQty && s.cart.length && p.dishes.length === 1 && p.dishes[0].qty && p.dishes[0].qty <= MAX_QTY) {
    const c = s.cart.find((x) => p.dishes[0].tokens.some((t) => menu.get(x.id).nw.some((w) => sameWord(w, menu.canon(t)))));
    if (c) { c.qty = p.dishes[0].qty; return [T(s, 'Изменил количество:', 'Санын өзгерттім:'), cartText(s), totalText(s), prompt(s, now)]; }
  }

  // Конкретное блюдо
  p.dishes = p.dishes.filter((d) => d.tokens.some(menu.known) || d.tokens.some((t) => KINDS.some(([r]) => r.test(t))) || p.foodWord || (p.want && !changed && !orderData) || (p.restaurant && p.want));
  if (p.dishes.length) {
    // «с курицей до 5000 на двоих» без названия: ищем по словам так же
    return dishFlow(s, p, now);
  }

  if (s.stage === 'proposed' || s.stage === 'checkout' || s.stage === 'confirm') {
    if (p.tooDear && s.cart.length) {
      const cur = sum(s), keep = pr.budget; pr.budget = Math.min(keep || Infinity, Math.floor(cur * 0.85)); pr.restaurant = s.rid;
      const cart = rec.buildSet(s.rid, pr); pr.budget = keep; pr.restaurant = null;
      if (!cart || rec.total(cart) >= cur) return [T(s, `Дешевле в ${R(s.rid).name} набрать не получится.`, `${R(s.rid).name} мәзірінен арзанырақ жинау мүмкін емес.`), prompt(s, now)];
      setCart(s, s.rid, cart);
      return [T(s, 'Вариант дешевле:', 'Арзанырақ нұсқа:'), cartText(s), totalText(s), spiceNote(s), dietNote(s), inviteOrder(s)];
    }
    if (p.other && !orderData) return recommend(s, now, /ресторан|мейрамхана|мест/.test(fold(text)) ? { skipRid: s.rid } : { exclude: s.shown });
    if ((p.spicy === 'no' || p.hasDiet) && !p.cuisines.length && !p.budget && !p.people && !p.restaurant) {
      const bad = s.cart.map((c) => menu.get(c.id)).filter((i) => !menu.fits(i, pr));
      if (!bad.length) {
        const warn = p.spicy === 'no' ? menu.all().filter((i) => i.rid === s.rid && i.spicy && i.kind === 'main').slice(0, 2) : [];
        return [T(s, 'Этот набор подходит.', 'Бұл жиынтық сай келеді.'), spiceNote(s), dietNote(s), warn.length ? T(s, `Не советую: ${warn.map((i) => i.name).join(', ')} — они острые.`, `${warn.map((i) => i.name).join(', ')} — ащы, сондықтан ұсынбаймын.`) : '', prompt(s, now)];
      }
      pr.restaurant = s.rid;
      const a = recommend(s, now); pr.restaurant = null;
      const names = bad.map((i) => i.name).join(', ');
      return [bad.every((i) => i.spicy) && p.spicy === 'no' ? T(s, `Заменяю острое: ${names}.`, `Ащысын ауыстырамын: ${names}.`) : T(s, `Заменяю: ${names} — не подходит по составу или состав неизвестен.`, `Ауыстырамын: ${names} — құрамы сай келмейді немесе белгісіз.`), ...a];
    }
    if (changed && !newTopic) { const keep = pr.restaurant; if (!p.cuisines.length && !pr.restaurant) pr.restaurant = s.rid; const a = recommend(s, now); pr.restaurant = keep; return a; }
  }
  if (s.stage === 'confirm') {
    if (orderData) return checkout(s, now);
    if (p.yes) return placeOrder(s, user, now);
    if (p.no) return [T(s, 'Что изменить: блюда, адрес, время или оплату? Или напишите «отмена».', 'Нені өзгертейік: тағам, мекенжай, уақыт, төлем? Немесе «бас тарту» деп жазыңыз.')];
  }
  if (s.stage === 'proposed') {
    if (p.yes || orderData) return checkout(s, now);
    if (p.no) return [T(s, 'Понял. Что поменять: блюда, кухню или бюджет?', 'Түсіндім. Нені өзгертейік: тағамды, асхананы, бюджетті ме?')];
  }
  if (s.stage === 'checkout') {
    // «да» на «ближайшее — 16:00», когда не хватает только времени
    if (p.yes && !o.time && o.type && o.payment && (o.type === 'pickup' || o.address)) { o.time = hours.nearest(R(s.rid), o.type, now, o.branch); return checkout(s, now); }
    if (orderData) return checkout(s, now);
    if (expectAddress && !p.yes && !p.no) return [T(s, 'Не разобрал адрес. Напишите улицу и номер дома, например «Абая 10, кв 5».', 'Мекенжайды түсінбедім. Көше мен үй нөмірін жазыңыз, мысалы «Абай 10, 5 пәтер».')];
    return checkout(s, now);
  }

  // Подбор по пожеланиям
  if (changed || s.pending === 'clarify') {
    pr.cuisines.forEach((c) => store.query(`кухня: ${c}`));
    s.pending = null;
    const cheap = rec.cheapestFor(menu.restaurants.map((r) => r.id), pr);
    const impossible = pr.people && pr.budget && (!cheap || cheap.price * pr.people > pr.budget);
    const enough = impossible || (pr.people && (pr.cuisines.length || pr.restaurant || pr.diet.vegetarian || (pr.budget && (pr.spicy || pr.people >= 8 || p.hasDiet))));
    if (!enough && !s.asked) { const q = clarify(s); if (q) return [s.allergy ? dietNote(s) : '', pr.restaurant || pr.cuisines.length ? closedNote(s, rec.rank(pr)[0], now) : '', q]; }
    return recommend(s, now);
  }
  if (p.thanks) return [T(s, 'Пожалуйста! Приятного аппетита.', 'Оқасы жоқ! Ас болсын.'), s.cart.length ? prompt(s, now) : ''];
  if (p.time && p.time.t && p.time.t < now + cfg.minLeadMin * hours.MIN) { o.time = null; return [T(s, `Так быстро не получится: на приготовление и доставку нужно минимум 60 минут. ${prompt(s, now)}`, `Бұлай тез болмайды: дайындау мен жеткізуге кемінде 60 минут керек. ${prompt(s, now)}`)]; }
  if (p.want || p.anyDish || orderData || (/тамак|голод|кушать|поесть|еда|ашыктым|карным/.test(fold(text)))) { const q = clarify(s); if (q) return [q]; }
  if (p.greet) return [greeting()];
  return [T(s, 'Я помогаю выбрать и заказать еду в ресторанах MK Family.', 'Мен MK Family мейрамханаларынан тағам таңдауға және тапсырыс беруге көмектесемін.'), prompt(s, now)];
}

function session(user) {
  const t = Date.now();
  let s = sessions.get(user);
  if (!s || t - s.seen > TTL) s = fresh();
  s.seen = t;
  sessions.delete(user); sessions.set(user, s); // свежие — в конец
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
  return s;
}

// Сообщения одного гостя обрабатываем строго по очереди
function handle(user, text, now) {
  const run = async () => {
    const s = session(user);
    const out = await route(s, String(text || '').trim().slice(0, 1000), user, now || hours.localNow());
    return out.filter(Boolean).join('\n');
  };
  const job = (queue.get(user) || Promise.resolve()).catch(() => {}).then(run);
  queue.set(user, job);
  const clear = () => { if (queue.get(user) === job) queue.delete(user); };
  job.then(clear, clear);
  return job;
}
module.exports = { handle, greeting, _session: (u) => sessions.get(u) };
