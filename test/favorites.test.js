import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from 'cheerio';
import axios from 'axios';
import { readPayouts } from '../lib/proventos.js';
import { buscarFii, getFavoritePayout } from '../lib/scraper.js';
import { rankFavorites } from '../public/favorites.js';

const history = rows => `<table id="table-dividends-history"><tbody>${rows.map(([kind, date, value]) =>
  `<tr><td>${kind}</td><td>01/01/2025</td><td>${date}</td><td>${value}</td></tr>`).join('')}</tbody></table>`;

test('uses São Paulo payment day, sums same-day cash, excludes future payments and noncash events', () => {
  const $ = load(history([
    ['Dividendos', '16/09/2026', '4,50'], ['Dividendos', '02/09/2026', 'R$ 0,10'],
    ['JSCP', '15/09/2026', '0,10245644'], ['JSCP', '15/09/2026', '0,03450628'],
    ['Dividendos', '15/09/2026', '0,05'], ['Rend. Trib.', '15/09/2026', '0,002814'],
    ['Bonificação', '15/09/2026', '10,00'], ['Dividendos', '31/02/2026', '5,00'],
    ['Dividendos', '15/09/2026', '-'], ['Dividendos', '10/08/2026', 'R$ 0,21'],
  ]));
  const { provento, meses } = readPayouts($, new Date('2026-09-16T02:30:00Z'));
  assert.equal(provento.data, '2026-09-15');
  assert.deepEqual(provento.tipos, ['JCP', 'Dividendos']);
  assert.ok(Math.abs(provento.valor - .18696272) < 1e-12);
  assert.ok(Math.abs(meses['2026-09'].valor - .28696272) < 1e-12);
  assert.equal(meses['2026-09'].pagamentos, 2);
  assert.equal(meses['2026-08'].valor, .21);
  assert.equal(readPayouts($, new Date('2026-09-16T03:00:00Z')).provento.valor, 4.5);
});

test('missing history does not become a payout based on annual DY, future announcements or amortizations', () => {
  const $ = load(history([['Dividendos', '20/09/2026', '0,41'], ['Amortização', '01/01/2026', '1,00']]));
  assert.deepEqual(readPayouts($, new Date('2026-09-15T15:00:00Z')), { provento: null, meses: {} });
});

test('rank by percentage, not nominal dividend, choosing type, shared top yield and calendar month', () => {
  const data = [
    { ticker: 'HCTR11', tipo: 'fiis', cotacao: 12.89, provento: { valor: .21 }, meses: { '2026-09': { valor: .21 } } },
    { ticker: 'BBAS3', tipo: 'acoes', cotacao: 100, provento: { valor: 1 }, meses: { '2026-09': { valor: 2 } } },
    { ticker: 'ABCD3', tipo: 'acoes', cotacao: 0, provento: { valor: 1 } },
    { ticker: 'VAGO11', tipo: 'fiis', cotacao: 1, provento: null },
    { ticker: 'FAIL3', tipo: 'acoes', error: true, cotacao: 2, provento: { valor: 1 } },
  ];
  const rows = rankFavorites(data);
  assert.equal(rows[0].ticker, 'HCTR11');
  assert.equal(rows[0].yieldPct.toFixed(2), '1.63');
  assert.equal(rows[0].bar, 100);
  assert.equal(rows.filter(row => row.leader).length, 1);
  assert.equal(rows.filter(row => row.yieldPct === null).length, 3);
  assert.equal(rankFavorites(data, 'acoes')[0].ticker, 'BBAS3');
  assert.equal(rankFavorites(data, 'todos', '2026-09')[0].ticker, 'BBAS3');
  assert.ok(rankFavorites(data, 'todos', '2026-08').every(row => !row.leader));
  assert.equal(rankFavorites([...data, { ticker: 'TIE3', cotacao: 25.78, provento: { valor: .42 } }]).filter(row => row.leader).length, 2);
});

test('uses a single cached page per symbol and resolves legacy units without retrying blocked sources', async t => {
  const quotes = '<div class="value">R$ 12,89</div><div class="cell"><span class="name">P/VP</span><span class="value">0,85</span></div>';
  const data = quotes + history([['Dividendos', '01/01/2021', 'R$ 0,21']]);
  const calls = [];
  t.mock.method(axios, 'get', async url => {
    calls.push(url);
    if (url.includes('/fiis/sanb11/')) throw Object.assign(new Error('Gone'), { response: { status: 410 } });
    if (url.includes('/fiis/fail11/')) throw Object.assign(new Error('Blocked'), { response: { status: 429 } });
    return { data };
  });
  const [result] = await Promise.all([getFavoritePayout('MXRF11'), buscarFii('MXRF11')]);
  assert.equal(result.provento.valor, .21);
  assert.equal(result.cotacao, 12.89);
  assert.equal(calls.length, 1);
  assert.equal((await getFavoritePayout('SANB11')).tipo, 'acoes');
  assert.equal(calls.length, 3);
  await assert.rejects(getFavoritePayout('FAIL11'));
  await assert.rejects(getFavoritePayout('../MXRF11'));
  await assert.rejects(getFavoritePayout('MXRF11', 'invalid'));
  assert.equal(calls.length, 4);
});
