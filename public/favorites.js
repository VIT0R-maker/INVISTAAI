import { escapeHTML as esc, money } from './charts.js';

const perUnit = new Intl.NumberFormat('pt-BR', {
    style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 8,
});
const percent = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brazil = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', month: '2-digit', year: 'numeric' });
const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const typeLabels = { acoes: 'Ação', fiis: 'FII' };
const dateBR = date => date.split('-').reverse().join('/');

export function rankFavorites(entries, filter = 'todos', period = 'last') {
    const rows = entries.filter(item => filter === 'todos' || item.tipo === filter).map(item => {
        const payment = period === 'last' ? item.provento : item.meses?.[period];
        const valid = !item.error && !item.loading && Number.isFinite(item.cotacao) && item.cotacao > 0
            && Number.isFinite(payment?.valor) && payment.valor > 0;
        const ratio = valid ? payment.valor / item.cotacao * 100 : null;
        return { ...item, payment, yieldPct: Number.isFinite(ratio) ? ratio : null };
    });
    rows.sort((a, b) => ((b.yieldPct ?? -1) - (a.yieldPct ?? -1)) || a.ticker.localeCompare(b.ticker));
    const peak = rows[0]?.yieldPct;
    return rows.map(row => ({
        ...row, leader: row.yieldPct !== null && Math.abs(peak - row.yieldPct) < 1e-10,
        bar: row.yieldPct === null ? 0 : Math.min(100, row.yieldPct / peak * 100),
    }));
}

function renderRow(row, period, busy) {
    const { ticker, tipo, cotacao, payment, yieldPct, error, loading } = row;
    const best = row.leader && !busy;
    const label = error ? 'Falha na consulta' : loading ? 'Consultando…'
        : period === 'last' ? 'Sem pagamento identificado' : 'Sem pagamento no mês';
    const note = yieldPct === null ? label : period === 'last'
        ? `${dateBR(payment.data)} · ${payment.tipos.join(' + ')}`
        : `${payment.pagamentos} ${payment.pagamentos === 1 ? 'data de pagamento' : 'datas de pagamento'}`;
    const pct = yieldPct === null ? '—' : yieldPct < 0.005 ? '< 0,01%' : `${percent.format(yieldPct)}%`;
    return `<li class="favorite-row${best ? ' is-leader' : ''}" data-ticker="${esc(ticker)}">
        <button type="button" class="favorite-open" title="Abrir análise de ${esc(ticker)}">
            <span class="favorite-symbol"><strong>${esc(ticker)}</strong><span>${typeLabels[tipo] || 'Ativo'}</span></span>
            <span class="favorite-price"><span class="favorite-mobile-label">Cotação</span>${Number.isFinite(cotacao) ? money(cotacao) : '—'}</span>
            <span class="favorite-distribution"><span class="favorite-mobile-label">${period === 'last' ? 'Último provento' : 'Total do mês'}</span><b>${yieldPct === null ? '—' : perUnit.format(payment.valor)}</b><small>${esc(note)}</small></span>
            <span class="favorite-figure"><strong class="favorite-yield">${esc(pct)}</strong>
                ${yieldPct !== null ? `<span class="favorite-track" aria-hidden="true"><span style="width:${row.bar.toFixed(3)}%"></span></span>` : ''}
            </span>
        </button>
        <button type="button" class="favorite-remove" aria-label="Remover ${esc(ticker)} dos favoritos" title="Remover dos favoritos" ${row.removing ? 'disabled' : ''}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
        </button>
    </li>`;
}

export function mountFavorites(container, { tickers, types, apiBase, onOpen, onRemove }) {
    const items = tickers.map(ticker => ({
        ticker, tipo: types[ticker] || (ticker.endsWith('11') ? null : 'acoes'), loading: true,
    }));
    const current = brazil.format(new Date());
    const [year, month] = current.split('-').map(Number);
    const previous = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
    const monthLabel = key => monthName.format(new Date(key + '-01T12:00:00Z'));
    let filter = 'todos';
    let period = 'last';
    let disposed = false;
    const controller = new AbortController();
    container.innerHTML = `<section class="favorites-explorer" aria-busy="true" aria-labelledby="favorites-heading">
        <header class="favorites-header">
            <div><span class="eyebrow">MINHA LISTA</span><h1 id="favorites-heading">Favoritos</h1></div>
            <button class="favorites-refresh" type="button" disabled>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></svg>Atualizar
            </button>
        </header>
        <div class="favorites-panel">
            <div class="favorites-tools">
                <div class="favorites-filters" role="group" aria-label="Filtrar por tipo">
                    ${[['todos','Todos'], ['fiis','FIIs'], ['acoes','Ações']].map(([type, label]) => `<button type="button" data-type="${type}" class="favorite-filter" aria-pressed="${type === 'todos'}">${label}</button>`).join('')}
                </div>
                <label>Comparar por<select class="favorites-period">
                    <option value="last">Último pagamento</option>
                    <option value="${current}">Total de ${monthLabel(current)}</option>
                    <option value="${previous}">Total de ${monthLabel(previous)}</option>
                </select></label>
            </div>
            <div class="favorites-summary" role="status" aria-live="polite"></div>
            <div class="favorites-columns" aria-hidden="true"><span>Ativo</span><span>Cotação</span><span class="favorites-payment-label"></span><span>% da cotação</span></div>
            <ul class="favorites-list" aria-label="Favoritos por percentual da cotação"></ul>
            <div class="favorites-feedback" role="alert"></div>
            <div class="favorites-info"></div>
        </div>
        <p class="favorites-method">Usamos dividendos, rendimentos e juros sobre capital próprio (JCP) pagos, sem descontar impostos. O percentual é o valor por ação ou cota dividido pela cotação consultada. Os pagamentos podem ter frequências diferentes e não garantem renda futura.</p>
    </section>`;
    const root = container.querySelector('.favorites-explorer');
    const get = selector => root.querySelector(selector);
    const list = get('.favorites-list');
    const refresh = get('.favorites-refresh');
    const feedback = get('.favorites-feedback');
    const redraw = () => {
        if (disposed) return;
        const busy = items.some(item => item.loading);
        refresh.disabled = busy;
        root.setAttribute('aria-busy', String(busy));
        const rows = rankFavorites(items, filter, period);
        const ready = rows.filter(row => row.yieldPct !== null);
        const failures = items.filter(item => item.error);
        const leaders = ready.filter(row => row.leader);
        const heading = period === 'last' ? 'Último provento' : 'Total pago no mês';
        get('.favorites-payment-label').textContent = heading;
        const summary = get('.favorites-summary');
        if (busy) {
            summary.textContent = `Consultando proventos · ${items.filter(item => !item.loading).length} de ${items.length} ativos`;
        } else if (leaders.length) {
            const best = leaders[0];
            const leaderLabel = leaders.map(row => esc(row.ticker)).join(' e ');
            const pct = best.yieldPct < .005 ? '&lt; 0,01%' : `${percent.format(best.yieldPct)}%`;
            summary.innerHTML = `<div><span>${ready.length === 1 ? 'Único percentual disponível' : leaders.length > 1 ? 'Empate no maior percentual' : 'Maior percentual da cotação'}</span>
                <strong>${leaderLabel}</strong></div><div><b>${pct}</b><span>${ready.length} de ${rows.length} com dados</span></div>`;
        } else {
            summary.textContent = rows.length ? 'Nenhum pagamento identificado neste recorte.' : 'Nenhum favorito deste tipo.';
        }
        const focus = document.activeElement;
        const focusedTicker = focus?.closest('.favorite-row')?.dataset.ticker;
        list.innerHTML = rows.map(row => renderRow(row, period, busy)).join('');
        if (focusedTicker && rows.some(row => row.ticker === focusedTicker)) {
            const button = focus.classList.contains('favorite-remove') ? '.favorite-remove' : '.favorite-open';
            list.querySelector(`[data-ticker="${CSS.escape(focusedTicker)}"] ${button}`)?.focus({ preventScroll: true });
        }
        const failed = failures.length ? `<div class="favorites-failures">Falha ao consultar ${failures.map(item => esc(item.ticker)).join(', ')}.
            <button class="favorites-retry" type="button" ${busy ? 'disabled' : ''}>Tentar novamente</button></div>` : '';
        const last = period === 'last';
        get('.favorites-info').innerHTML = `${failed}<p>${last
            ? 'Somamos os proventos da última data de pagamento de cada ativo. Escolha um mês para comparar o mesmo período.'
            : 'Somamos os pagamentos do mês selecionado até a data da consulta.'} Dados do Investidor10, com cache de até 5 minutos.</p>`;
    };

    async function load(queue) {
        if (disposed || !queue.length) return;
        for (const item of queue) { item.loading = true; item.error = false; }
        redraw();
        async function worker() {
            while (queue.length && !disposed) {
                const item = queue.shift();
                const timeout = AbortSignal.timeout(32000);
                try {
                    const response = await fetch(`${apiBase}/api/favoritos/provento`, {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ticker: item.ticker, tipo: item.tipo ?? undefined }),
                        signal: AbortSignal.any([controller.signal, timeout]),
                    });
                    if (!response.ok) throw new Error('Consulta indisponível');
                    const data = await response.json();
                    if (data.ticker !== item.ticker || !Object.hasOwn(typeLabels, data.tipo)
                        || !(Number.isFinite(data.cotacao) && data.cotacao > 0)) throw new Error('Dados inválidos');
                    if (disposed) return;
                    item.tipo = data.tipo;
                    types[item.ticker] = data.tipo;
                    item.cotacao = data.cotacao;
                    item.provento = data.provento;
                    item.meses = data.meses;
                } catch {
                    if (disposed) return;
                    item.error = true;
                    item.cotacao = null;
                    item.provento = null;
                    item.meses = null;
                }
                item.loading = false;
                redraw();
            }
        }
        await Promise.all(Array.from({ length: Math.min(3, queue.length) }, () => worker()));
    }

    get('.favorites-period').addEventListener('change', event => {
        period = event.target.value;
        redraw();
    });
    root.addEventListener('click', async event => {
        const button = event.target.closest('button');
        if (!button || disposed) return;
        if (button.matches('.favorite-filter')) {
            filter = button.dataset.type;
            root.querySelectorAll('.favorite-filter').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
            redraw();
        } else if (button === refresh) {
            load([...items]);
        } else if (button.matches('.favorites-retry')) {
            load(items.filter(item => item.error));
        } else {
            const ticker = button.closest('.favorite-row')?.dataset.ticker;
            const item = items.find(item => item.ticker === ticker);
            if (!item) return;
            if (button.matches('.favorite-open')) return onOpen(ticker, item.tipo);
            if (!button.matches('.favorite-remove') || item.removing) return;
            item.removing = true;
            button.disabled = true;
            feedback.textContent = '';
            try {
                await onRemove(ticker);
                if (disposed) return;
                items.splice(items.indexOf(item), 1);
                redraw();
            } catch {
                item.removing = false;
                if (disposed) return;
                feedback.textContent = `Não foi possível remover ${ticker}. Tente novamente.`;
                redraw();
            }
        }
    });
    load([...items]);
    return () => { disposed = true; controller.abort(); };
}
