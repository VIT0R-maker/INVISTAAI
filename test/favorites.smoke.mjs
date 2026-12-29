// Optional Playwright regression test. Run with the local app and PLAYWRIGHT_MODULE
// if Playwright is provided outside the project. All user and asset data are fixtures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 320, height: 800 }, hasTouch: true, isMobile: true });
const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000');
const fixtures = {
  MXRF11: ['fiis', 10, .09], HCTR11: ['fiis', 12.89, .21], BBAS3: ['acoes', 100, 1],
  SANB11: ['acoes', 30, null], FAIL3: ['acoes', 25, .55],
};
const firebaseMocks = {
  'firebase-app.js': 'export const initializeApp = () => ({});',
  'firebase-auth.js': `
    export const getAuth = () => ({});
    export const signOut = async () => {};
    export const onAuthStateChanged = (_auth, notify) => notify({uid:'fixture', email:'fixture@example.test'});
  `,
  'firebase-firestore.js': `
    export const getFirestore = () => ({});
    export const doc = () => ({});
    export const getDoc = async () => ({exists: () => true, data: () => ({favoritos: ${JSON.stringify(Object.keys(fixtures))}})});
    export const arrayRemove = ticker => ({remove: ticker});
    export const arrayUnion = ticker => ({add: ticker});
    export const setDoc = async (_ref, update) => { window.mockFavoriteUpdates.push(update); };
  `,
};
const calls = [], errors = [], opened = [];
let holdRequests = false;
const blocked = Promise.withResolvers();
const started = Promise.withResolvers();
await page.addInitScript(() => { window.mockFavoriteUpdates = []; });
page.on('pageerror', error => errors.push(error.message));
page.on('dialog', dialog => dialog.accept());
await page.route('**/*', async route => {
  const req = route.request();
  const url = new URL(req.url());
  const module = firebaseMocks[url.pathname.split('/').pop()];
  if (url.hostname === 'www.gstatic.com' && module) {
    return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: module });
  }
  if (url.pathname === '/api/favoritos/provento' && req.method() === 'POST') {
    const { ticker } = req.postDataJSON();
    calls.push(ticker);
    const [tipo, cotacao, valor] = fixtures[ticker];
    if (holdRequests) {
      started.resolve();
      await blocked.promise;
    }
    if (ticker === 'FAIL3' && calls.filter(t => t === ticker).length === 1) {
      return route.fulfill({ status: 502, json: { error: 'Fonte indisponível.' } });
    }
    const provento = valor === null ? null : { valor, data: '2026-09-15', tipos: ['Dividendos'] };
    const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date());
    const meses = ticker === 'BBAS3' ? { [month]: { valor: 2.75, pagamentos: 2, tipos: ['Dividendos'] } } : {};
    return route.fulfill({ json: { ticker, tipo, cotacao, provento, meses, metadata: { updatedAt: new Date().toISOString() } } });
  }
  if (['/api/acoes', '/api/fiis'].includes(url.pathname)) {
    opened.push([url.pathname, req.postDataJSON().ticker]);
    return route.fulfill({ status: 503, json: { error: 'Fim da consulta simulada.' } });
  }
  // Never contact a real Firebase account or write to any backend.
  if (url.origin !== base.origin || url.pathname.startsWith('/api/') || req.method() !== 'GET') return route.abort();
  return route.continue();
});
const done = page.locator('.favorites-explorer[aria-busy="false"]');
const rows = page.locator('.favorite-row[data-ticker]:visible');
const row = ticker => page.locator('.favorite-row[data-ticker="' + ticker + '"]');
const order = () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.ticker));
const filter = type => page.locator('.favorite-filter[data-type="' + type + '"]').click();
const fit = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
try {
  await mkdir('artifacts', { recursive: true });
  await page.goto(base.href);
  await page.getByRole('button', { name: 'Sair' }).waitFor();
  await page.locator('#btn-favoritos').tap();
  await done.waitFor();
  assert.deepEqual([...new Set(calls)].sort(), Object.keys(fixtures).sort());
  assert.deepEqual((await order()).slice(0, 3), ['HCTR11', 'BBAS3', 'MXRF11']);
  assert.match(await row('HCTR11').locator('.favorite-yield').innerText(), /1,63\s*%/);
  assert.match(await row('HCTR11').innerText(), /0,21/);
  assert.doesNotMatch(await row('SANB11').innerText(), /0,00\s*%/);
  assert.equal(await page.locator('.favorite-row.is-leader').getAttribute('data-ticker'), 'HCTR11');
  await fit();
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
  await page.screenshot({ path: 'artifacts/favorites-320.png', fullPage: true });
  await page.locator('.favorites-period').selectOption({ index: 1 });
  assert.equal((await order())[0], 'BBAS3');
  assert.match(await row('BBAS3').innerText(), /2,75%/);
  assert.match(await row('BBAS3').innerText(), /2 datas de pagamento/);
  assert.doesNotMatch(await row('HCTR11').innerText(), /1,63%/);
  await page.locator('.favorites-period').selectOption('last');
  assert.equal(calls.length, 5, 'switching periods should not repeat the requests');
  await filter('fiis');
  assert.deepEqual(await order(), ['HCTR11', 'MXRF11']);
  await filter('acoes');
  assert.ok((await order()).includes('SANB11'), 'a unit ending in 11 must stay in Ações');
  assert.equal((await order())[0], 'BBAS3');
  await filter('todos');
  await page.locator('.favorites-retry').first().click();
  await done.waitFor();
  assert.equal((await order())[0], 'FAIL3');
  assert.equal(await page.locator('.favorite-row.is-leader').getAttribute('data-ticker'), 'FAIL3');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fit();
  await page.screenshot({ path: 'artifacts/favorites-desktop.png', fullPage: true });
  await row('FAIL3').locator('.favorite-remove').click();
  await row('FAIL3').waitFor({ state: 'detached' });
  assert.ok(await page.evaluate(() => window.mockFavoriteUpdates.some(update => update.favoritos?.remove === 'FAIL3')));
  await done.waitFor();
  assert.equal((await order())[0], 'HCTR11');
  await row('SANB11').locator('.favorite-open').click();
  await page.getByText('Fim da consulta simulada.').waitFor();
  assert.deepEqual(opened.at(-1), ['/api/acoes', 'SANB11']);
  // A late response must not replace the tab chosen while Favorites was loading.
  holdRequests = true;
  await page.reload();
  await page.getByRole('button', { name: 'Sair' }).waitFor();
  await page.locator('#btn-favoritos').click();
  await Promise.race([started.promise, page.waitForTimeout(3000).then(() => { throw Error('No favorite requested'); })]);
  await page.locator('#btn-comparar').click();
  blocked.resolve();
  await page.locator('.compare-form').waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.favorites-explorer').count(), 0);
  assert.equal(await page.locator('.compare-form').count(), 1);
  assert.deepEqual(errors, []);
  console.log('Favorites passed: ranking, yields, filters, retries, simulated removal, units, mobile layout and navigation.');
} finally {
  blocked.resolve();
  await browser.close();
}
