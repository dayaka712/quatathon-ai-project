'use strict';
const fs = require('fs');
const cfg = require('../config');
const { fold, words, sameWord, stem, lev1 } = require('../utils/text');
const restaurants = require('../../data/restaurants.json');
const byId = Object.fromEntries(restaurants.map((r) => [r.id, r]));

function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const head = text.slice(0, text.search(/\r?\n/));
  const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += c; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// Возможные заголовки: сначала точное совпадение, затем вхождение
const COLS = {
  restaurant: ['restaurant', 'restaurant_name', 'ресторан'], name: ['name', 'dish', 'dish_name', 'item', 'item_name', 'position', 'название', 'блюдо', 'позиция'],
  price: ['price', 'price_kzt', 'price_tenge', 'цена'], category: ['category', 'категория'], portion: ['portion', 'weight', 'size', 'порция', 'вес'],
  composition: ['composition', 'состав'], description: ['description', 'описание'], spiciness: ['spiciness'], note: ['spiciness_note'],
};
function mapHeader(h) {
  const n = h.map((x) => x.trim().toLowerCase());
  const m = {};
  for (const [k, names] of Object.entries(COLS)) {
    let i = n.findIndex((x) => names.includes(x));
    if (i < 0 && !['spiciness', 'note'].includes(k)) i = n.findIndex((x) => names.some((y) => x.startsWith(y)) && !Object.values(m).includes(n.indexOf(x)));
    m[k] = i;
  }
  const miss = ['restaurant', 'name', 'price', 'spiciness'].filter((k) => m[k] < 0);
  if (miss.length) throw new Error(`В CSV меню нет колонок: ${miss.join(', ')}. Найдены: ${h.join(', ')}`);
  return m;
}

function findRestaurant(name) {
  const f = ` ${words(name).join(' ')}`;
  return restaurants.find((r) => r.match.some((m) => f.includes(` ${m}`)));
}

const K = (s) => new RegExp(`(?<![a-zа-я])(?:${s})`);
const KIND = {
  extra: K('соус|добавк|дополнит|топпинг|хлеб|лепешк|упаковк|контейнер|прибор|имбир|васаби|сироп|кетчуп|майонез'),
  drink: K('напит|ча[йия](?![а-я])|кофе|лимонад|сок(?:и|а)?(?![а-я])|морс|айран|кока|кол[аы](?![а-я])|cola|coca|pepsi|пепси|fanta|фанта|sprite|спрайт|fuse|вод[аы](?![а-я])|латте|капучино|американо|эспрессо|раф(?![а-я])|какао|коктейл|смузи|компот|фреш|пив|вин[оа](?![а-я])|матча|милкшейк|кумыс|шубат(?![а-я])'),
  dessert: K('десерт|торт(?!иль)|пирож|чизкейк|морожен|пахлав|сладк|круассан|кекс|маффин|печень|кондитер|тирамису|эклер|макарон(?:с|ы?$)|cake|синнабон|пончик|донат'),
  salad: K('салат'),
  side: K('гарнир|картофель(?:ное)? (?:фри|пюре|по)|картошка|фри(?![а-я])|закуск|снек'),
};
// Полноценное блюдо, даже если лежит в «Закусках» или «Круассан сэндвич»
const MEAL = K('бургер|чизбургер|сэндвич|бриошь|дурум|кебаб|шницел|чипс|кесадиль|ролл|завтрак|круассан (?:с (?:лосос|семг|куриц|авокадо)|.?бенедикт|франкфурт)');
// Перекус: можно заказать по названию, но в набор «чтобы наесться» бот его сам не положит
const SNACK = K('онигири|вулкан|самса|баурсак|бауырсак|чебурек|гуштли|чуду|борек|нан.дастархан|таба нан|стрипс|наггетс|поп корн|палочки|пудинг|чучвара|балиш|нан шелпек|якитори');
function kindOf(cat, name) {
  const c = fold(cat), n = fold(name), first = n.split(/\s+/).slice(0, 2).join(' ');
  if (/айс.ти|боржоми|бонаква|ред булл/.test(n)) return 'drink';
  if (/шоколад дубай|дубайский шоколад|шоколад angel|сладости|вафли(?! из каб)|ассорти из орех|круассан миндал|улитка/.test(n) && !/сэндвич/.test(n)) return 'dessert';
  if (!KIND.drink.test(c) && !KIND.extra.test(c) && !/соус/.test(first) && MEAL.test(n)) return 'main';
  if (/^выпечк|детск/.test(c) && !KIND.extra.test(n)) return /детск/.test(c) ? 'main' : 'snack';
  if (SNACK.test(first) && !/лагман|манты/.test(n) && !/комбо|суп|завтрак/.test(c)) return 'snack';
  for (const k of ['extra', 'drink', 'dessert', 'salad', 'side']) if (KIND[k].test(c)) return k;
  for (const k of ['extra', 'drink', 'dessert', 'salad', 'side']) if (KIND[k].test(k === 'side' ? n : first)) return k;
  return 'main';
}

// «ПИЦЦА ПЕПЕРОНИ» -> «Пицца пеперони»: меняем только регистр
const pretty = (n) => { n = n.replace(/\s+/g, ' '); return n === n.toUpperCase() && /[А-Я]{4}/.test(n) ? n[0] + n.slice(1).toLowerCase() : n; };

function load(file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const m = mapHeader(rows[0]);
  const get = (r, k) => (m[k] < 0 ? '' : (r[m[k]] || '').trim());
  const skipped = [];
  const items = rows.slice(1).flatMap((r, i) => {
    const rest = findRestaurant(get(r, 'restaurant'));
    const price = Number(get(r, 'price').replace(/[^\d.,]/g, '').replace(',', '.'));
    const name = get(r, 'name');
    if (!rest || !name || !(price > 0)) { skipped.push({ line: i + 2, restaurant: get(r, 'restaurant'), name, price: get(r, 'price') }); return []; }
    const category = get(r, 'category'), portion = get(r, 'portion');
    const composition = get(r, 'composition'), description = get(r, 'description');
    const details = [composition, description].filter(Boolean).join('. ');
    const fn = fold(name);
    const sv = /двоих/.test(fn) ? 2 : Number((fn.match(/(?:на|от) (\d+)(?:\s*[-–]\s*\d+)?\s*(?:х|чел|персон)/) || [])[1]) || 1;
    const category0 = fold(category);
    return [{
      id: i + 1, rid: rest.id, name: pretty(name), price, category, portion, details, composition, description,
      spicy: !/^не/.test(fold(get(r, 'spiciness'))), spicyNote: get(r, 'note'),
      kind: kindOf(category, name), serves: sv,
      big: sv === 1 && (price >= 12000 || /компани/.test(fn + category0)), // большое блюдо, число персон в базе не указано
      soup: /суп/.test(category0), breakfast: /завтрак|брекфест/.test(category0 + fn), combo: /комбо/.test(category0),
      kids: /детск|(?<![а-я])дет(?:и|ям)|kids/.test(fold(`${category} ${name}`)),
      nw: words(name), cw: words(category), dw: words(details),
    }];
  });
  return { items, skipped };
}

let items = [], sample = false, skipped = [];
function init(file) {
  sample = !file && !fs.existsSync(cfg.menuPath);
  ({ items, skipped } = load(file || (sample ? cfg.samplePath : cfg.menuPath)));
  return info();
}
const info = () => ({ items: items.length, sample, skipped, restaurants: new Set(items.map((i) => i.rid)).size });
const get = (id) => items.find((i) => i.id === id);

// ---------- Ограничения по питанию ----------
const ING = {
  dairy: 'молок|молоч|сливк|сливоч|сыр(?!о)|творо|йогурт|айран|сметан|кефир|моцарел|пармезан|чеддер|фета|брынз|каймак|курт(?![а-я])|шубат|кумыс|латте|капучино|раф(?![а-я])|морожен|чизкейк|тирамису|бешамел|маскарпоне|филадельф|cheese|чиз',
  nuts: 'песто|халв|ореш|миндал|фисташ|арахис|кешью|фундук|пекан|пахлав|нутелл|пралине|марципан',
  egg: 'бенедикт|голландез|скрамбл|шакшук|менемен|сырник|блин|яйц|яиц|яичн|омлет|глазун|майонез|меренг|безе',
  fish: 'рыб|лосос|семг|тунец|тунц|кревет|кальмар|мидии|краб|угор|угр[ея]|икр[аы]|морепрод|анчоус|осьминог|форел|судак|сельд|сазан|осетр|треск|форель|балык|тобико|масаго|филадельф|устри|уха|сибас|дорад|сом(?![а-я])|том.ям',
  gluten: 'мук[аи](?![а-я])|тест|хлеб|булоч|лапш|паст[аы]|спагет|лаваш|пшен|багет|тортил|лепешк|печень|торт|круассан|пицц|пельмен|мант|лагман|сухар|паниров|манн|пиде|пита|донер|дурум|бургер|сэндвич|бриош|самса|чебурек|хачапур|блин|сырник|вафл|пирог|пирож|кекс|маффин|рамен|сомян|воккер|удон|соба|багет|бурек|борек|баурсак|бауырсак|наггетс|нагет|шницел|стрипс|темпура|бешбармак|кеспе|бисквит|чизкейк|наполеон|медовик|пахлав|эклер|тирамису|кесадил|соев|булгур|перлов|кускус|нан(?![а-я])|пицце',
  onion: 'лук(?:а|ом|у|е|ов[а-я]*)?(?![а-я])',
  meat: 'мяс|куриц|курин|цыпл|говя|телят|баран|ягнят|конин|казы|свини|бекон|ветчин|колбас|сосис|пепперон|салями|индей|утк|утин|фарш|донер|дурум|шашлык|кебаб|стейк|котлет|шницел|нагет|бургер|плов|мант|лагман|бешбармак|куырдак|кабоб|люля|язык|печен[ьи](?!е)|ребр|крыл|самса|бульон|chicken|beef|стрипс|митбол|ростбиф|болонь|долм|мастав|суджук|сучук|чикен|рамен|шурп|шорп|сорп|кеспе|чучвар|тушпар|нарын|рулет.кебаб|кофте|кефте|биф|жая|жал(?![а-я])|курдюк|панчетт|прошутто|кролик|товук|тавук|цезар|пилав|бефстроган|гуляш|карбонар|том.ям|пицца(?! .?маргарит)',
};
const rx = Object.fromEntries(Object.entries(ING).map(([k, v]) => [k, K(v)]));
const contains = (it, ing) => (rx[ing] || K(ing)).test(fold(`${it.name}. ${it.details}`));
// ok: 'yes' — запрет в описании не упомянут; 'no' — упомянут; 'unknown' — описания нет
function dietCheck(it, diet) {
  const ex = [...(diet.exclude || []), ...(diet.vegetarian ? ['meat', 'fish'] : [])];
  if (!ex.length) return 'yes';
  if (ex.some((x) => contains(it, x))) return 'no';
  // у комбо перечислены блюда, а не ингредиенты
  return it.description && !it.combo ? 'yes' : 'unknown';
}
const fits = (it, prefs) => !(prefs.spicy === 'no' && it.spicy) && dietCheck(it, prefs.diet) === 'yes';

// ---------- Поиск ----------
const SYN = { палау: 'плов', шай: 'чай', тауык: 'курица', тауыкпен: 'курица', курицей: 'курица', сиыр: 'говядина', балык: 'рыба', нагыз: '', сорпа: 'суп', коже: 'суп', бургеры: 'бургер', кола: 'кола', мантылар: 'манты', манти: 'манты', беш: 'бешбармак', бесбармак: 'бешбармак', бешпармак: 'бешбармак', биш: 'бешбармак', бишбармак: 'бешбармак', етти: 'мясо', етпен: 'мясо', донерка: 'донер', шаурма: 'шаурма', картошка: 'картофель' };
const hit = (list, w) => list.some((x) => sameWord(x, w));
function search(tokens, { rid, kind } = {}) {
  const q = tokens.map((t) => SYN[t] || t);
  const out = [];
  for (const it of items) {
    if (rid && it.rid !== rid) continue;
    if (kind && it.kind !== kind) continue;
    let score = 0, n = 0;
    q.forEach((w, i) => {
      const s = hit(it.nw, w) ? 6 : hit(it.cw, w) ? 4 : it.dw.some((x) => x === w || stem(x) === stem(w)) ? 1 : 0;
      if (s) { n++; score += s * (i === 0 ? 2 : 1); }
    });
    if (q.length && !n) continue;
    // блюдо «найдено», только если запрос есть в названии или категории, а не лишь упомянут в описании
    const named = !q.length || q.some((w) => hit(it.nw, w) || hit(it.cw, w));
    const full = n === q.length && named;
    if (q.length && sameWord(it.nw[0], q[0])) score += 2;
    // допы и соусы — в конец; при равенстве выигрывает более дешёвое
    out.push({ it, full, score: score - (it.kind === 'extra' ? 5 : 0) - (it.combo ? 1 : 0), named });
  }
  return out.sort((a, b) => (b.full - a.full) || (b.score - a.score) || (a.it.price - b.it.price));
}
// Чего нет в меню буквально, но есть близкое
const RELATED = { суши: 'ролл', суш: 'ролл', сушу: 'ролл', шаурма: 'донер', шаурму: 'донер', шаверма: 'донер', хинкали: 'манты', торт: 'чизкейк', кофе: 'капучино', пельмени: 'манты', шашлык: 'кебаб', чай: 'компот', хотдог: 'донер', вареники: 'манты' };
const known = (w) => { const x = SYN[w] || w; return items.some((i) => hit(i.nw, x) || hit(i.cw, x)); };

// Одна опечатка в названии популярного блюда: «плоф» → «плов», «пица» → «пицца»
const COMMON = ['плов', 'лагман', 'манты', 'донер', 'дурум', 'пицца', 'бургер', 'рамен', 'роллы', 'бешбармак', 'куырдак', 'самса', 'баурсак', 'айран', 'салат', 'шашлык', 'кебаб', 'борщ', 'десерт', 'паста', 'чизкейк', 'пельмени', 'картошка', 'курица', 'говядина'];
const fixTypo = (w) => (w.length < 4 || SYN[w] || RELATED[w] || known(w) ? w : COMMON.find((c) => c[0] === w[0] && lev1(stem(c), stem(w))) || w);
const canon = (w) => SYN[w] || w;
module.exports = { RELATED, canon, fixTypo, init, info, load, get, search, known, contains, dietCheck, fits, findRestaurant, restaurants, byId, all: () => items };
