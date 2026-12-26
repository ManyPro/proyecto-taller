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
  const summary = rows.map((row) => {
    const who = row.investorName || 'Inventario general';
    const when = formatDate(row.purchaseDate);
    return `${who}${when ? ' · ' + when : ''}: ${row.qty}`;
  }).join(' · ');
  return item?.meta?.stockDeducted ? `${summary} · Descontado, parcialmente` : summary;
}

export async function loadSaleStockSources({ code = '', itemId = '', sku = '', saleId = '', saleItemId = '' } = {}) {
  const params = new URLSearchParams();
  if (code) params.set('code', code);
  if (itemId) params.set('itemId', itemId);
  if (sku) params.set('sku', sku);
  if (saleId) params.set('saleId', saleId);
  if (saleItemId) params.set('saleItemId', saleItemId);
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
    node.className = 'stock-allocation-modal';
    node.innerHTML = `
      <h3>Elegir inversor y compra</h3>
      <p class="stock-allocation-lead">${item?.name || item?.sku || 'Producto'} · ${item?.sku || ''} · hay que cubrir <strong>${needed}</strong></p>
      <div id="stock-source-list"></div>
      <p id="stock-source-msg"></p>
      <div class="stock-allocation-actions">
        <button type="button" id="stock-source-cancel" class="secondary">Cancelar</button>
        <button type="button" id="stock-source-ok" class="sales-main-btn">Confirmar</button>
      </div>
    `;

    const list = node.querySelector('#stock-source-list');
    if (!sources.length) {
      list.innerHTML = '<p>Este producto no tiene compras con stock disponible.</p>';
    }
    for (const source of sources) {
      const row = document.createElement('div');
      row.className = 'stock-allocation-row';
      const when = formatDate(source.purchaseDate);
      const currentQty = previous.get(String(source.entryId)) || 0;
      row.innerHTML = `
        <div class="stock-allocation-info">
          <strong>${source.investorName || 'Inventario general'}</strong>
          <span>${when ? 'Compra ' + when + ' · ' : ''}Quedan ${source.qty}</span>
        </div>
        <div class="stock-allocation-stepper">
          <button type="button" data-step="-1" aria-label="Quitar una unidad">−</button>
          <input data-entry="${source.entryId}" data-max="${source.qty}" type="number" inputmode="numeric" min="0" max="${source.qty}" step="1" value="${currentQty}" />
          <button type="button" data-step="1" aria-label="Agregar una unidad">+</button>
        </div>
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
    node.querySelectorAll('.stock-allocation-stepper button').forEach((button) => {
      button.addEventListener('click', () => {
        const input = button.parentElement.querySelector('input');
        const max = Number(input.getAttribute('data-max') || 0);
        const next = Math.max(0, Math.min(max, (Math.round(Number(input.value) || 0) + Number(button.getAttribute('data-step') || 0))));
        input.value = String(next);
        refresh();
      });
    });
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

export async function pickAllocationsForCode(code, qty, currentAllocations = [], context = {}) {
  const data = await loadSaleStockSources({ code, ...context });
  return chooseStockAllocations({
    item: data.item,
    sources: data.sources || [],
    qty,
    currentAllocations
  }).then((allocations) => allocations ? { item: data.item, allocations } : null);
}

export async function pickAllocationsForItem(itemId, qty, currentAllocations = [], context = {}) {
  const data = await loadSaleStockSources({ itemId, ...context });
  const allocations = await chooseStockAllocations({
    item: data.item,
    sources: data.sources || [],
    qty,
    currentAllocations
  });
  return allocations ? { item: data.item, allocations } : null;
}
