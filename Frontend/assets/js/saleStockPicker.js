import { API } from './api.esm.js';

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function allocationsCover(item) {
  if (!item || item.source !== 'inventory') return true;
  const rows = Array.isArray(item.meta?.allocations) ? item.meta.allocations : [];
  const total = rows.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  return rows.length > 0 && total === (Number(item.qty) || 0);
}

export function allocationSummary(item) {
  const rows = Array.isArray(item?.meta?.allocations) ? item.meta.allocations : [];
  if (!rows.length) return '';
  return rows.map((row) => {
    const who = row.investorName || 'Inventario general';
    const when = formatDate(row.purchaseDate);
    return `${who}${when ? ' · ' + when : ''}: ${row.qty}`;
  }).join(' · ');
}

export async function loadSaleStockSources({ code = '', itemId = '', sku = '' } = {}) {
  const params = new URLSearchParams();
  if (code) params.set('code', code);
  if (itemId) params.set('itemId', itemId);
  if (sku) params.set('sku', sku);
  return API.inventory.saleSources(params.toString());
}

export function chooseStockAllocations({ item, sources, qty, currentAllocations = [] }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal');
    const slot = document.getElementById('modalBody');
    if (!modal || !slot) {
      resolve(null);
      return;
    }

    const needed = Math.max(1, Number(qty) || 1);
    const previous = new Map((currentAllocations || []).map((row) => [String(row.entryId), Number(row.qty) || 0]));
    const node = document.createElement('div');
    node.className = 'w-full max-w-xl mx-auto rounded-2xl border border-slate-600 bg-slate-900 text-white p-4';
    node.innerHTML = `
      <h3 style="font-size:18px;font-weight:800;margin-bottom:6px;">Elegir inversor y compra</h3>
      <p style="font-size:13px;opacity:.85;margin-bottom:12px;">${item?.name || item?.sku || 'Producto'} · ${item?.sku || ''} · hay que cubrir <strong>${needed}</strong></p>
      <div id="stock-source-list" style="display:flex;flex-direction:column;gap:8px;max-height:50vh;overflow:auto;"></div>
      <p id="stock-source-msg" style="font-size:13px;margin-top:10px;"></p>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
        <button type="button" id="stock-source-cancel" class="secondary" style="padding:8px 12px;border-radius:8px;">Cancelar</button>
        <button type="button" id="stock-source-ok" class="sales-main-btn" style="padding:8px 12px;border-radius:8px;font-weight:800;">Confirmar</button>
      </div>
    `;

    const list = node.querySelector('#stock-source-list');
    if (!sources.length) {
      list.innerHTML = '<p style="font-size:13px;">Este producto no tiene compras con stock disponible.</p>';
    }
    for (const source of sources) {
      const row = document.createElement('label');
      row.style.cssText = 'display:grid;grid-template-columns:1fr 88px;gap:8px;align-items:center;padding:10px;border:1px solid rgba(148,163,184,.35);border-radius:10px;';
      const when = formatDate(source.purchaseDate);
      row.innerHTML = `
        <span>
          <strong>${source.investorName || 'Inventario general'}</strong><br>
          <span style="font-size:12px;opacity:.8;">${when ? 'Compra ' + when + ' · ' : ''}Quedan ${source.qty}</span>
        </span>
        <input data-entry="${source.entryId}" data-max="${source.qty}" type="number" min="0" max="${source.qty}" step="1" value="${previous.get(String(source.entryId)) || 0}" style="width:100%;padding:8px;border-radius:8px;border:1px solid #64748b;background:#0f172a;color:white;" />
      `;
      list.appendChild(row);
    }

    const msg = node.querySelector('#stock-source-msg');
    const close = (value) => {
      modal.classList.add('hidden');
      resolve(value);
    };
    const readAllocations = () => [...node.querySelectorAll('input[data-entry]')].map((input) => ({
      entryId: input.getAttribute('data-entry'),
      qty: Math.max(0, Math.round(Number(input.value) || 0)),
      max: Number(input.getAttribute('data-max') || 0)
    })).filter((row) => row.qty > 0);

    const refresh = () => {
      const rows = readAllocations();
      const total = rows.reduce((sum, row) => sum + row.qty, 0);
      const over = rows.find((row) => row.qty > row.max);
      if (over) msg.textContent = 'Una compra no tiene esa cantidad disponible.';
      else if (total !== needed) msg.textContent = `Van ${total} de ${needed}. Reparte la cantidad entre las compras.`;
      else msg.textContent = 'Cantidad completa.';
      return !over && total === needed;
    };

    node.querySelectorAll('input[data-entry]').forEach((input) => input.addEventListener('input', refresh));
    node.querySelector('#stock-source-cancel').onclick = () => close(null);
    node.querySelector('#stock-source-ok').onclick = () => {
      if (!refresh()) return;
      close(readAllocations().map(({ entryId, qty }) => ({ entryId, qty })));
    };

    slot.replaceChildren(node);
    modal.classList.remove('hidden');
    refresh();
  });
}

export async function pickAllocationsForCode(code, qty, currentAllocations = []) {
  const data = await loadSaleStockSources({ code });
  return chooseStockAllocations({
    item: data.item,
    sources: data.sources || [],
    qty,
    currentAllocations
  }).then((allocations) => allocations ? { item: data.item, allocations } : null);
}

export async function pickAllocationsForItem(itemId, qty, currentAllocations = []) {
  const data = await loadSaleStockSources({ itemId });
  const allocations = await chooseStockAllocations({
    item: data.item,
    sources: data.sources || [],
    qty,
    currentAllocations
  });
  return allocations ? { item: data.item, allocations } : null;
}
