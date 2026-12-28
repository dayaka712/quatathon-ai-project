'use strict';
// Приводим текст к «русской раскладке без специальных букв»: әғқңөұүіһ -> агкноууих.
// Замена строго символ-в-символ, поэтому индексы совпадают с исходной строкой.
const MAP = { ә: 'а', ғ: 'г', қ: 'к', ң: 'н', ө: 'о', ұ: 'у', ү: 'у', і: 'и', һ: 'х', ё: 'е' };
const fold = (s) => Array.from(String(s), (c) => {
  const l = c.toLowerCase();
  return l.length === c.length ? (MAP[l] || l) : c;
}).join('');

// Пунктуация -> пробел (тоже символ-в-символ); «:» и «.» остаются только между цифрами.
const clean = (s) => fold(s).replace(/[^a-zа-я0-9:.%+\s]/g, (c) => ' '.repeat(c.length))
  .replace(/(?<!\d)[.:]|[.:](?!\d)/g, ' ').replace(/\s/g, ' ');

const words = (s) => clean(s).split(/[ .:%+]+/).filter(Boolean);

const ENDINGS = /(?:иями|ями|ами|ого|его|ому|ему|ыми|ими|ую|юю|ая|яя|ое|ее|ые|ие|ый|ий|ой|ей|ом|ем|ам|ям|ах|ях|ов|ев|ых|их|ы|и|а|я|у|ю|е|о|ь)$/;
const stem = (w) => {
  const r = w.replace(ENDINGS, '');
  return r.length >= 3 ? r : w;
};

function lev1(a, b) { // расстояние Левенштейна не больше 1
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

// Одно и то же слово с точностью до окончания и одной опечатки
function sameWord(a, b) {
  if (a === b) return true;
  const x = stem(a), y = stem(b);
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (s.length >= 4 && l.startsWith(s) && l.length - s.length <= 3) return true;
  return s.length >= 6 && lev1(x, y);
}

const money = (n) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₸`;
module.exports = { fold, clean, words, stem, lev1, sameWord, money };
