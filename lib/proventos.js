import { normalizeKey, parseForMath } from './format.js';

const calendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});
const kinds = new Map([
  ['dividendo', 'Dividendos'], ['dividendos', 'Dividendos'],
  ['rendimento', 'Rendimentos'], ['rendimentos', 'Rendimentos'],
  ['jscp', 'JCP'], ['jcp', 'JCP'], ['jurossobrecapitalproprio', 'JCP'],
  ['jurossobreocapitalproprio', 'JCP'],
]);

function paymentDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : null;
}

// Extract once from the same HTML used by the scanner. A data-com or an
// announcement can precede the actual payment by several months.
export function readPayouts($, now = new Date()) {
  const today = calendar.format(now);
  const dates = new Map();
  $('#table-dividends-history tbody tr').each((_, row) => {
    const cells = $(row).children('td');
    const kind = kinds.get(normalizeKey(cells.eq(0).text()));
    const date = paymentDate(cells.eq(2).text().trim());
    if (!kind || !date || date > today) return;
    const raw = cells.eq(3).text().trim();
    if (!/^(?:R\$\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(raw)) return;
    const value = parseForMath(raw);
    if (!(value > 0)) return;
    const day = dates.get(date) || { data: date, valor: 0, tipos: [] };
    day.valor += value;
    if (!day.tipos.includes(kind)) day.tipos.push(kind);
    dates.set(date, day);
  });
  const payments = [...dates.values()].sort((a, b) => b.data.localeCompare(a.data));
  // Include the last payment even if the asset distributes only once a year.
  // Monthly totals are kept separately so the two comparisons stay distinct.
  const monthly = {};
  for (const day of payments) {
    const month = day.data.slice(0, 7);
    if (!monthly[month] && Object.keys(monthly).length === 4) break;
    const total = monthly[month] ??= { valor: 0, tipos: [], pagamentos: 0 };
    total.valor += day.valor;
    total.pagamentos++;
    for (const kind of day.tipos) if (!total.tipos.includes(kind)) total.tipos.push(kind);
  }
  return { provento: payments[0] ?? null, meses: monthly };
}
