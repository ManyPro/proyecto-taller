// Frontend/assets/js/clientes.js
// Gestión de clientes: lista por placa, historial imprimible, planilla y qué ve el cliente
// IMPORTANTE: Este archivo NO usa import/export - se carga como script normal

(function() {
  'use strict';

  const PAGE_SIZE = 100;

  const PORTAL_OPTIONS = [
    { key: 'showHistory', title: 'Historial de servicios', desc: 'El cliente ve las remisiones cerradas de su vehículo.' },
    { key: 'showPrices', title: 'Precios y totales', desc: 'Muestra el valor de cada servicio y el total de cada remisión.' },
    { key: 'showTechnician', title: 'Técnico que atendió', desc: 'Muestra el nombre del técnico en cada remisión.' },
    { key: 'showDiagnostics', title: 'Hojas de diagnóstico', desc: 'Permite descargar los diagnósticos publicados por la empresa.' }
  ];

  const state = {
    companyName: '',
    customers: [],
    total: 0,
    allPlatesTotal: 0,
    page: 1,
    search: '',
    history: null,
    portal: null,
    dxPage: 1,
    dxSearch: ''
  };

  let searchTimeout = null;

  function getAPI() {
    if (window.API) return window.API;
    throw new Error('API no está disponible. Asegúrate de que api.js se cargue antes que clientes.js');
  }

  async function init() {
    try {
      const me = await getAPI().companyMe();
      state.companyName = me?.company?.name || me?.name || '';
      try { await getAPI().companyRefresh?.(); } catch {}
    } catch (error) {
      console.error('Error obteniendo empresa:', error);
      if (!getAPI().token?.get?.()) {
        window.location.href = 'index.html';
        return;
      }
    }

    setupTabs();
    setupEvents();
    watchPending();
    if (location.hash === '#diagnosticos') document.getElementById('tabDiagnosticos')?.click();
    await loadCustomers({ reset: true });
  }

  // ===== Tabs =====
  function setupTabs() {
    const buttons = Array.from(document.querySelectorAll('.tab-button[data-tab]'));
    const panels = {
      clientes: document.getElementById('clientesTab'),
      planilla: document.getElementById('planillaTab'),
      portal: document.getElementById('portalTab'),
      diagnosticos: document.getElementById('diagnosticosTab')
    };

    function switchTab(tab) {
      buttons.forEach((btn) => {
        const active = btn.dataset.tab === tab;
        btn.classList.toggle('bg-blue-600', active);
        btn.classList.toggle('text-slate-300', active);
        btn.classList.toggle('text-slate-400', !active);
        btn.classList.toggle('hover:text-slate-300', !active);
      });
      Object.entries(panels).forEach(([name, panel]) => {
        if (panel) panel.classList.toggle('hidden', name !== tab);
      });
      if (tab === 'portal' && !state.portal) loadPortalConfig();
      if (tab === 'diagnosticos') loadDiagnoses();
    }

    buttons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        switchTab(btn.dataset.tab);
      });
    });
  }

  function setupEvents() {
    const searchPlateBtn = document.getElementById('searchPlateBtn');
    const searchPlate = document.getElementById('searchPlate');
    searchPlateBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      handleSearchPlate();
    });
    searchPlate?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSearchPlate();
      }
    });

    const searchCustomer = document.getElementById('searchCustomer');
    searchCustomer?.addEventListener('input', () => {
      if (searchTimeout) clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => loadCustomers({ reset: true }), 400);
    });
    searchCustomer?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (searchTimeout) clearTimeout(searchTimeout);
        loadCustomers({ reset: true });
      }
    });

    document.getElementById('refreshCustomersBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      loadCustomers({ reset: true });
    });
    document.getElementById('loadMoreCustomersBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      loadCustomers({ reset: false });
    });

    document.getElementById('customersList')?.addEventListener('click', (e) => {
      const row = e.target.closest('[data-plate]');
      if (row) openHistory(row.dataset.plate);
    });

    document.getElementById('historyCloseBtn')?.addEventListener('click', closeHistory);
    document.getElementById('historyModalClose')?.addEventListener('click', closeHistory);
    document.getElementById('historyPrintBtn')?.addEventListener('click', printHistory);
    document.getElementById('historyModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'historyModal') closeHistory();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeHistory();
    });

    document.getElementById('refreshDiagnosesBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      loadDiagnoses();
    });
    document.getElementById('diagnosisPlateSearch')?.addEventListener('input', (e) => {
      state.dxSearch = e.target.value || '';
      state.dxPage = 1;
      if (searchTimeout) clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => loadDiagnoses(), 300);
    });
    document.getElementById('diagnosesPages')?.addEventListener('click', (e) => {
      const button = e.target.closest('[data-dx-page]');
      if (!button) return;
      state.dxPage = Number(button.dataset.dxPage) || 1;
      loadDiagnoses();
    });
    document.getElementById('diagnosesList')?.addEventListener('click', (e) => {
      const pdf = e.target.closest('[data-pdf]');
      const publish = e.target.closest('[data-publish]');
      const sendBack = e.target.closest('[data-return]');
      const quote = e.target.closest('[data-quote]');
      if (pdf) openReviewPdf(pdf.dataset.pdf);
      if (publish) reviewDiagnosis(publish.dataset.publish, 'publish');
      if (quote) openQuoteFromDiagnosis(quote.dataset.quote, quote.dataset.plate);
      if (sendBack) {
        const note = window.prompt('Nota para el técnico', '') || '';
        reviewDiagnosis(sendBack.dataset.return, 'return', note);
      }
    });

    document.getElementById('portalSettings')?.addEventListener('change', (e) => {
      const input = e.target.closest('input[data-portal-key]');
      if (input) savePortalOption(input.dataset.portalKey, input.checked, input);
    });
  }

  // ===== Lista de clientes =====
  async function loadCustomers({ reset }) {
    const search = (document.getElementById('searchCustomer')?.value || '').trim();
    if (reset) {
      state.page = 1;
      state.customers = [];
      state.search = search;
    } else {
      state.page += 1;
    }
    hideError('customersError');

    try {
      const data = await getAPI().get('/api/v1/customers/list', {
        search: state.search || undefined,
        limit: PAGE_SIZE,
        page: state.page
      });
      state.customers = state.customers.concat(data.customers || []);
      state.total = data.pagination?.total || 0;
      if (!state.search) state.allPlatesTotal = state.total;
      renderCustomers();
    } catch (error) {
      console.error('Error cargando clientes:', error);
      showError('customersError', error.message || 'Error al cargar clientes');
    }
  }

  function renderCustomers() {
    const list = document.getElementById('customersList');
    const empty = document.getElementById('noCustomers');
    const count = document.getElementById('customersCount');
    const info = document.getElementById('customersSearchInfo');
    const loadMore = document.getElementById('loadMoreCustomersBtn');
    if (!list) return;

    if (count) {
      count.textContent = `${formatNumber(state.allPlatesTotal)} ${state.allPlatesTotal === 1 ? 'placa' : 'placas'}`;
    }
    if (info) {
      info.textContent = state.search
        ? `${formatNumber(state.total)} resultado(s) para "${state.search}"`
        : `Mostrando ${formatNumber(state.customers.length)} de ${formatNumber(state.total)}. Toca un cliente para ver su historial.`;
      info.classList.remove('hidden');
    }
    if (loadMore) loadMore.classList.toggle('hidden', state.customers.length >= state.total);

    if (state.customers.length === 0) {
      list.innerHTML = '';
      empty?.classList.remove('hidden');
      return;
    }
    empty?.classList.add('hidden');

    list.innerHTML = state.customers.map((c) => {
      const vehicle = [c.vehicle?.brand, c.vehicle?.line, c.vehicle?.engine].filter(Boolean).join(' ');
      return `
        <div class="cl-customer-row bg-slate-900/50 rounded-lg p-4 border border-slate-700/50 transition-all" data-plate="${escapeHtml(c.plate || '')}">
          <div class="flex items-center justify-between gap-4">
            <div class="flex-1">
              <h4 class="text-lg font-bold text-white mb-1">${escapeHtml(c.plate || 'Sin placa')}</h4>
              <div class="text-sm text-slate-400 space-y-1">
                <p><span class="font-medium">Cliente:</span> ${escapeHtml(c.customer?.name || 'Sin nombre')}</p>
                <p><span class="font-medium">Teléfono:</span> ${escapeHtml(c.customer?.phone || '-')}</p>
                <p><span class="font-medium">Vehículo:</span> ${escapeHtml(vehicle || '-')}</p>
              </div>
            </div>
            <div class="text-right text-sm text-slate-400">
              <p>Último km</p>
              <p class="text-lg font-bold text-white">${c.vehicle?.mileage ? `${formatNumber(c.vehicle.mileage)} km` : '-'}</p>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  // ===== Historial =====
  async function openHistory(plate) {
    if (!plate) return;
    const modal = document.getElementById('historyModal');
    const body = document.getElementById('historyBody');
    const title = document.getElementById('historyTitle');
    if (!modal || !body) return;

    state.history = null;
    if (title) title.textContent = `Historial ${plate}`;
    body.innerHTML = '<p class="text-slate-400 text-center py-8">Cargando historial...</p>';
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    try {
      const data = await getAPI().get(`/api/v1/customers/${encodeURIComponent(plate)}/history`);
      state.history = data;
      body.innerHTML = renderHistoryBody(data);
    } catch (error) {
      body.innerHTML = `<div class="p-3 bg-red-500/20 border border-red-500/50 rounded-lg text-red-300 text-sm text-center">${escapeHtml(error.message || 'Error al cargar historial')}</div>`;
    }
  }

  function closeHistory() {
    const modal = document.getElementById('historyModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function statCard(label, value) {
    return `
      <div class="bg-slate-900/50 rounded-lg p-3 border border-slate-700/50">
        <p class="text-xs text-slate-400 mb-1">${escapeHtml(label)}</p>
        <p class="text-lg font-bold text-white">${escapeHtml(value)}</p>
      </div>
    `;
  }

  function renderHistoryBody(h) {
    const v = h.vehicle || {};
    const c = h.customer || {};
    const s = h.summary || {};

    const sales = (h.sales || []).map((sale) => `
      <div class="bg-slate-900/50 rounded-lg p-4 border border-slate-700/50">
        <div class="flex flex-col md:flex-row md:justify-between gap-2 mb-3">
          <div>
            <h5 class="text-lg font-bold text-white">Remisión #${escapeHtml(String(sale.number ?? '-'))}</h5>
            <p class="text-sm text-slate-400">${formatDate(sale.date)}${sale.mileage ? ` · ${formatNumber(sale.mileage)} km` : ''}${sale.technician ? ` · Técnico: ${escapeHtml(sale.technician)}` : ''}</p>
          </div>
          <p class="text-xl font-bold text-white">${formatMoney(sale.total)}</p>
        </div>
        <table class="cl-sale-items text-slate-300">
          <thead><tr><th>Ítem</th><th class="num">Cant.</th><th class="num">Valor</th></tr></thead>
          <tbody>
            ${(sale.items || []).map((it) => `
              <tr class="${it.isComboChild ? 'combo-child' : ''}">
                <td>${escapeHtml(it.name || it.sku || '-')}</td>
                <td class="num">${formatNumber(it.qty)}</td>
                <td class="num">${it.isComboChild ? '' : formatMoney(it.total)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        ${[sale.notes, ...(sale.specialNotes || [])].filter(Boolean).map((n) => `<p class="text-sm text-slate-400 mt-2 italic">${escapeHtml(n)}</p>`).join('')}
      </div>
    `).join('');

    const notes = (h.notes || []).map((n) => `
      <div class="bg-slate-900/50 rounded-lg p-3 border border-slate-700/50">
        <p class="text-xs text-slate-400 mb-1">${formatDate(n.date)} · ${escapeHtml(n.type === 'PAGO' ? 'Pago' : 'Nota')}${n.responsible ? ` · ${escapeHtml(n.responsible)}` : ''}${n.type === 'PAGO' && n.amount ? ` · ${formatMoney(n.amount)}` : ''}</p>
        <p class="text-sm text-white">${escapeHtml(n.text || '-')}</p>
      </div>
    `).join('');

    return `
      <div class="cl-stat-grid">
        ${statCard('Cliente', c.name || '-')}
        ${statCard('Teléfono', c.phone || '-')}
        ${statCard('Vehículo', [v.brand, v.line, v.engine].filter(Boolean).join(' ') || '-')}
        ${statCard('Modelo', v.year ? String(v.year) : '-')}
        ${statCard('Último km', v.lastMileage ? `${formatNumber(v.lastMileage)} km` : '-')}
      </div>
      <div class="cl-stat-grid">
        ${statCard('Visitas', formatNumber(s.totalVisits || 0))}
        ${statCard('Total facturado', formatMoney(s.totalAmount || 0))}
        ${statCard('Primera visita', s.firstVisit ? formatDate(s.firstVisit) : '-')}
        ${statCard('Última visita', s.lastVisit ? formatDate(s.lastVisit) : '-')}
      </div>
      <div>
        <h4 class="text-lg font-bold text-white mb-3">Remisiones cerradas</h4>
        <div class="space-y-3">${sales || '<p class="text-slate-400 text-sm">Sin remisiones cerradas.</p>'}</div>
      </div>
      <div>
        <h4 class="text-lg font-bold text-white mb-3">Notas</h4>
        <div class="space-y-3">${notes || '<p class="text-slate-400 text-sm">Sin notas.</p>'}</div>
      </div>
    `;
  }

  function printHistory() {
    const h = state.history;
    if (!h) return;
    const v = h.vehicle || {};
    const c = h.customer || {};
    const s = h.summary || {};

    const salesHtml = (h.sales || []).map((sale) => `
      <section class="sale">
        <div class="sale-head">
          <div>
            <strong>Remisión #${escapeHtml(String(sale.number ?? '-'))}</strong>
            <div class="muted">${formatDate(sale.date)}${sale.mileage ? ` · ${formatNumber(sale.mileage)} km` : ''}${sale.technician ? ` · Técnico: ${escapeHtml(sale.technician)}` : ''}</div>
          </div>
          <strong>${formatMoney(sale.total)}</strong>
        </div>
        <table>
          <thead><tr><th>Ítem</th><th class="num">Cant.</th><th class="num">Valor</th></tr></thead>
          <tbody>
            ${(sale.items || []).map((it) => `
              <tr class="${it.isComboChild ? 'child' : ''}">
                <td>${escapeHtml(it.name || it.sku || '-')}</td>
                <td class="num">${formatNumber(it.qty)}</td>
                <td class="num">${it.isComboChild ? '' : formatMoney(it.total)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        ${[sale.notes, ...(sale.specialNotes || [])].filter(Boolean).map((n) => `<p class="muted"><em>${escapeHtml(n)}</em></p>`).join('')}
      </section>
    `).join('') || '<p class="muted">Sin remisiones cerradas.</p>';

    const notesHtml = (h.notes || []).map((n) => `
      <tr>
        <td>${formatDate(n.date)}</td>
        <td>${n.type === 'PAGO' ? 'Pago' : 'Nota'}</td>
        <td>${escapeHtml(n.text || '-')}</td>
        <td class="num">${n.type === 'PAGO' && n.amount ? formatMoney(n.amount) : ''}</td>
      </tr>
    `).join('');

    const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8" />
<title>Historial ${escapeHtml(h.plate)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 24px; font-size: 12px; }
  h1 { font-size: 20px; margin: 0; }
  h2 { font-size: 15px; margin: 20px 0 8px; border-bottom: 2px solid #111; padding-bottom: 4px; }
  .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #111; padding-bottom: 8px; margin-bottom: 12px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px 16px; }
  .grid div span { display: block; color: #555; font-size: 10px; text-transform: uppercase; }
  .muted { color: #555; }
  .sale { border: 1px solid #ccc; border-radius: 6px; padding: 8px 10px; margin-bottom: 10px; page-break-inside: avoid; }
  .sale-head { display: flex; justify-content: space-between; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 3px 4px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
  th { font-size: 10px; text-transform: uppercase; color: #555; }
  .num { text-align: right; white-space: nowrap; }
  tr.child td { padding-left: 16px; color: #666; }
  @media print { body { margin: 10mm; } }
</style></head>
<body>
  <div class="head">
    <div>
      <h1>Historial del vehículo ${escapeHtml(h.plate)}</h1>
      <div class="muted">${escapeHtml(state.companyName)}</div>
    </div>
    <div class="muted">Generado: ${formatDate(new Date())}</div>
  </div>
  <div class="grid">
    <div><span>Cliente</span>${escapeHtml(c.name || '-')}</div>
    <div><span>Teléfono</span>${escapeHtml(c.phone || '-')}</div>
    <div><span>Identificación</span>${escapeHtml(c.idNumber || '-')}</div>
    <div><span>Correo</span>${escapeHtml(c.email || '-')}</div>
    <div><span>Vehículo</span>${escapeHtml([v.brand, v.line, v.engine].filter(Boolean).join(' ') || '-')}</div>
    <div><span>Modelo</span>${escapeHtml(v.year ? String(v.year) : '-')}</div>
    <div><span>Último km</span>${v.lastMileage ? `${formatNumber(v.lastMileage)} km` : '-'}</div>
    <div><span>Visitas</span>${formatNumber(s.totalVisits || 0)} · ${formatMoney(s.totalAmount || 0)}</div>
  </div>
  <h2>Remisiones cerradas</h2>
  ${salesHtml}
  ${notesHtml ? `<h2>Notas</h2><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th class="num">Valor</th></tr></thead><tbody>${notesHtml}</tbody></table>` : ''}
  <script>window.onload = function () { window.focus(); window.print(); };<\/script>
</body></html>`;

    const win = window.open('', '_blank');
    if (!win) {
      alert('El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para este sitio.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  }

  // ===== Qué ve el cliente =====
  async function loadPortalConfig() {
    hideError('portalError');
    const container = document.getElementById('portalSettings');
    if (container) container.innerHTML = '<p class="text-slate-400 text-sm">Cargando...</p>';
    try {
      const data = await getAPI().get('/api/v1/company/customer-portal');
      state.portal = data.customerPortal || {};
      renderPortalConfig();
    } catch (error) {
      if (container) container.innerHTML = '';
      showError('portalError', error.message || 'Error al cargar la configuración');
    }
  }

  function renderPortalConfig() {
    const container = document.getElementById('portalSettings');
    if (!container || !state.portal) return;
    container.innerHTML = PORTAL_OPTIONS.map((opt) => `
      <label class="cl-switch-row">
        <div>
          <p class="text-white font-semibold">${escapeHtml(opt.title)}</p>
          <p class="text-sm text-slate-400">${escapeHtml(opt.desc)}</p>
        </div>
        <span class="cl-switch">
          <input type="checkbox" data-portal-key="${opt.key}" ${state.portal[opt.key] !== false ? 'checked' : ''} />
          <span></span>
        </span>
      </label>
    `).join('');
  }

  async function savePortalOption(key, value, input) {
    hideError('portalError');
    input.disabled = true;
    try {
      const data = await getAPI().patch('/api/v1/company/customer-portal', { [key]: value });
      state.portal = data.customerPortal || state.portal;
      showSuccess('Configuración guardada');
    } catch (error) {
      input.checked = !value;
      showError('portalError', error.message || 'Error al guardar');
    } finally {
      input.disabled = false;
    }
  }

  function renderDiagnosisPages(page, pages) {
    const box = document.getElementById('diagnosesPages');
    if (!box) return;
    if (pages <= 1) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = Array.from({ length: pages }, (_, index) => {
      const number = index + 1;
      const on = number === page;
      return `<button type="button" data-dx-page="${number}" class="px-3 py-1.5 rounded-lg text-sm font-semibold ${on ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'}">${number}</button>`;
    }).join('');
  }

  async function loadDiagnoses() {
    const list = document.getElementById('diagnosesList');
    if (!list) return;
    hideError('diagnosesError');
    const plate = state.dxSearch.trim();
    const params = new URLSearchParams({ page: String(state.dxPage || 1) });
    if (plate) params.set('plate', plate);
    try {
      const data = await getAPI().get(`/api/v1/technician-reviews?${params.toString()}`);
      const rows = data.diagnoses || [];
      state.dxPage = data.page || 1;
      renderDiagnosisPages(state.dxPage, data.pages || 1);
      if (!rows.length) {
        list.innerHTML = `<p class="text-slate-400 text-sm">${plate ? 'No hay diagnósticos con esa placa.' : 'No hay diagnósticos enviados.'}</p>`;
        return;
      }
      list.innerHTML = rows.map((row) => {
        const pending = row.status === 'submitted';
        const when = formatDate(row.publishedAt || row.submittedAt);
        const km = Number.isFinite(Number(row.mileage)) ? `${Number(row.mileage).toLocaleString('es-CO')} km` : '';
        const meta = [row.technicianName, km, when].filter(Boolean).join(' · ');
        return `
          <article class="bg-slate-900/50 rounded-lg px-4 py-3 border border-slate-700/50 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <h4 class="text-lg font-bold text-white">${escapeHtml(row.plate || 'Sin placa')}</h4>
              <p class="text-sm text-slate-400">${escapeHtml(meta)} · ${pending ? 'Pendiente de revisión' : 'Publicado'}</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="px-3 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-sm font-semibold" data-pdf="${row.id}">PDF</button>
              <button type="button" class="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-semibold" data-quote="${row.id}" data-plate="${escapeHtml(row.plate || '')}">Cotizar</button>
              ${pending ? `<button type="button" class="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold" data-publish="${row.id}">Publicar</button>
              <button type="button" class="px-3 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-sm font-semibold" data-return="${row.id}">Devolver</button>` : ''}
            </div>
          </article>
        `;
      }).join('');
    } catch (error) {
      list.innerHTML = '';
      renderDiagnosisPages(1, 1);
      showError('diagnosesError', error.message || 'Error al cargar diagnósticos');
    }
  }

  function paintPending(count) {
    const badge = document.getElementById('dxPendingBadge');
    if (!badge) return;
    const total = Number(count) || 0;
    badge.textContent = String(total);
    badge.hidden = total < 1;
  }

  function openQuoteFromDiagnosis(id, plate) {
    const params = new URLSearchParams();
    const cleanPlate = String(plate || '').trim().toUpperCase();
    if (cleanPlate) params.set('plate', cleanPlate);
    if (id) params.set('diagnosisId', id);
    window.location.href = 'cotizaciones.html?' + params.toString();
  }

  async function openReviewPdf(id) {
    try {
      const token = getAPI().token?.get?.() || '';
      const base = getAPI().base || '';
      const response = await fetch(`${base}/api/v1/technician-reviews/${encodeURIComponent(id)}/pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!response.ok) throw new Error('No se pudo abrir el PDF');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      showError('diagnosesError', error.message || 'No se pudo abrir el PDF');
    }
  }

  function watchPending() {
    getAPI().get('/api/v1/technician-reviews/pending')
      .then((data) => paintPending(data?.pending))
      .catch(() => {});
    const token = getAPI().token?.get?.() || '';
    if (!token || watchPending.stream) return;
    let base = getAPI().base || window.location.origin;
    if (!String(base).startsWith('http')) base = window.location.origin;
    const url = new URL('/api/v1/sales/stream', base);
    url.searchParams.set('token', token);
    const stream = new EventSource(url.toString());
    watchPending.stream = stream;
    const applyPending = (event) => {
      try {
        const data = JSON.parse(event.data);
        paintPending(data.pending);
        const panel = document.getElementById('diagnosticosTab');
        if (panel && !panel.classList.contains('hidden')) loadDiagnoses();
      } catch { /* el conteo se vuelve a pedir al abrir la pestaña */ }
    };
    stream.addEventListener('diagnosis.pending', applyPending);
    stream.addEventListener('notification', () => {
      getAPI().get('/api/v1/technician-reviews/pending').then((data) => paintPending(data?.pending)).catch(() => {});
    });
    setInterval(() => {
      getAPI().get('/api/v1/technician-reviews/pending').then((data) => paintPending(data?.pending)).catch(() => {});
    }, 3000);
  }

  async function reviewDiagnosis(id, action, note) {
    hideError('diagnosesError');
    try {
      const path = action === 'publish'
        ? `/api/v1/technician-reviews/${encodeURIComponent(id)}/publish`
        : `/api/v1/technician-reviews/${encodeURIComponent(id)}/return`;
      await getAPI().post(path, action === 'return' ? { note } : {});
      showSuccess(action === 'publish' ? 'Diagnóstico publicado' : 'Devuelto al técnico');
      await loadDiagnoses();
    } catch (error) {
      showError('diagnosesError', error.message || 'No se pudo actualizar');
    }
  }

  // ===== Planilla =====
  async function handleSearchPlate() {
    const plate = (document.getElementById('searchPlate')?.value || '').trim().toUpperCase();
    if (!plate) {
      showError('planillaError', 'Por favor ingresa una placa');
      return;
    }
    hideError('planillaError');

    try {
      const data = await getAPI().get(`/api/v1/customers/${encodeURIComponent(plate)}/schedule`);
      renderVehicleInfo(data.vehicle);
      renderSchedule(data.schedule);
    } catch (error) {
      console.error('Error buscando planilla:', error);
      showError('planillaError', error.message || 'Error al buscar planilla');
      document.getElementById('vehicleInfoCard')?.classList.add('hidden');
      document.getElementById('scheduleCard')?.classList.add('hidden');
    }
  }

  function renderVehicleInfo(vehicle) {
    const card = document.getElementById('vehicleInfoCard');
    const content = document.getElementById('vehicleInfoContent');
    if (!vehicle || !card || !content) return;

    content.innerHTML = [
      ['Placa', vehicle.plate],
      ['Marca', vehicle.brand],
      ['Línea', vehicle.line],
      ['Motor', vehicle.engine]
    ].map(([label, value]) => `
      <div class="bg-slate-800/50 rounded-lg p-3 border border-slate-700/50">
        <p class="text-xs text-slate-400 mb-1">${label}</p>
        <p class="text-lg font-bold text-white">${escapeHtml(value || '-')}</p>
      </div>
    `).join('');
    card.classList.remove('hidden');
  }

  function renderSchedule(schedule) {
    const card = document.getElementById('scheduleCard');
    const list = document.getElementById('scheduleList');
    const empty = document.getElementById('noSchedule');
    const currentMileage = document.getElementById('scheduleCurrentMileage');
    const updatedAt = document.getElementById('scheduleUpdatedAt');
    if (!card) return;

    if (!schedule || !schedule.services || schedule.services.length === 0) {
      if (list) list.innerHTML = '';
      empty?.classList.remove('hidden');
      card.classList.remove('hidden');
      return;
    }
    empty?.classList.add('hidden');

    if (currentMileage) {
      currentMileage.textContent = schedule.currentMileage ? `${formatNumber(schedule.currentMileage)} km` : '-';
    }
    if (updatedAt) {
      updatedAt.textContent = schedule.mileageUpdatedAt ? formatDate(schedule.mileageUpdatedAt) : '-';
    }

    const statusColors = {
      pending: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/50',
      due: 'bg-red-500/20 text-red-400 border-red-500/50',
      completed: 'bg-green-500/20 text-green-400 border-green-500/50',
      upcoming: 'bg-blue-500/20 text-blue-400 border-blue-500/50'
    };
    const statusText = { pending: 'Pendiente', due: 'Vencido', completed: 'Completado', upcoming: 'Próximo' };

    if (list) {
      list.innerHTML = schedule.services.map((service) => {
        const status = service.status || 'pending';
        return `
          <div class="bg-slate-900/50 rounded-lg p-4 border border-slate-700/50 hover:border-slate-600/50 transition-all">
            <div class="flex items-start justify-between mb-2">
              <div class="flex-1">
                <h4 class="text-lg font-bold text-white mb-1">${escapeHtml(service.serviceName || 'Servicio')}</h4>
                <p class="text-sm text-slate-400">${escapeHtml(service.system || 'General')}</p>
              </div>
              <span class="px-3 py-1 rounded-full text-xs font-semibold border ${statusColors[status] || statusColors.pending}">
                ${statusText[status] || 'Pendiente'}
              </span>
            </div>
            <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3 text-sm">
              <div>
                <p class="text-slate-400 text-xs">Intervalo</p>
                <p class="text-white font-medium">${service.mileageInterval ? `${formatNumber(service.mileageInterval)} km` : '-'}</p>
              </div>
              <div>
                <p class="text-slate-400 text-xs">Último realizado</p>
                <p class="text-white font-medium">${service.lastPerformedMileage ? `${formatNumber(service.lastPerformedMileage)} km` : 'Nunca'}</p>
              </div>
              <div>
                <p class="text-slate-400 text-xs">Próximo</p>
                <p class="text-white font-medium">${service.nextDueMileage ? `${formatNumber(service.nextDueMileage)} km` : '-'}</p>
              </div>
              <div>
                <p class="text-slate-400 text-xs">Fecha último</p>
                <p class="text-white font-medium">${service.lastPerformedDate ? formatDate(service.lastPerformedDate) : '-'}</p>
              </div>
            </div>
            ${service.notes ? `<p class="text-xs text-slate-500 mt-2 italic">${escapeHtml(service.notes)}</p>` : ''}
          </div>
        `;
      }).join('');
    }
    card.classList.remove('hidden');
  }

  // ===== Utilidades =====
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML;
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('es-CO');
  }

  function formatMoney(n) {
    return Number(n || 0).toLocaleString('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
  }

  function formatDate(d) {
    if (!d) return '-';
    const date = new Date(d);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'America/Bogota' });
  }

  function showError(elementId, message) {
    const el = document.getElementById(elementId);
    if (el) {
      el.textContent = message;
      el.classList.remove('hidden');
    }
  }

  function hideError(elementId) {
    document.getElementById(elementId)?.classList.add('hidden');
  }

  function showSuccess(message) {
    const notification = document.createElement('div');
    notification.className = 'fixed top-4 right-4 bg-green-600 text-white px-6 py-3 rounded-lg shadow-lg z-50 fade-in';
    notification.textContent = message;
    document.body.appendChild(notification);
    setTimeout(() => {
      notification.classList.add('opacity-0');
      setTimeout(() => notification.remove(), 300);
    }, 2500);
  }

  function start() {
    if (window.API) {
      init().catch((error) => console.error('Error en init:', error));
      return;
    }
    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      if (window.API) {
        clearInterval(timer);
        init().catch((error) => console.error('Error en init:', error));
      } else if (attempts >= 50) {
        clearInterval(timer);
        alert('Error: No se pudo cargar la API. Por favor, recarga la página.');
      }
    }, 100);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
