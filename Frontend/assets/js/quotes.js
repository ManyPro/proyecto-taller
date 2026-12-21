import { API } from "./api.esm.js";
import { normalizeText, matchesSearch } from "./search-utils.js";
import { setupNumberInputPasteHandler, setupNumberInputsPasteHandler } from "./number-utils.js";
import { priceTemplatePickerHtml, oneTimeSaveToggleHtml, bindPriceTemplatePicker, bindSaveToListToggle, isSaveToListEnabled, fillStandardPriceFields, applyLinkedProductUI, normalizeComboProduct } from "./priceCreateExtras.js";

// Función para restaurar variables Handlebars acortadas antes de enviar al backend
function isNestedComboQuoteItem(item) {
  if (!item) return false;
  if (item.comboParent) return true;
  return String(item.sku || '').toUpperCase().startsWith('CP-');
}

function billableQuoteAmountFromItems(items = [], discount = null, ivaEnabled = false) {
  let subtotal = 0;
  (items || []).forEach((item) => {
    if (isNestedComboQuoteItem(item)) return;
    const qty = Number(item.qty);
    const multiplier = Number.isFinite(qty) && qty > 0 ? qty : 1;
    const unitPrice = Number(item.unitPrice || item.price || 0) || 0;
    subtotal += multiplier * unitPrice;
  });
  let afterDiscount = subtotal;
  if (discount && Number(discount.value) > 0) {
    afterDiscount = discount.type === 'percent'
      ? subtotal - (subtotal * Number(discount.value) / 100)
      : subtotal - Number(discount.value);
  }
  afterDiscount = Math.max(0, afterDiscount);
  if (ivaEnabled) afterDiscount = afterDiscount * 1.19;
  return afterDiscount;
}

function restoreHandlebarsVarsForPreview(html) {
  if (!html) return html;
  
    // Restaurar variables acortadas a su forma completa
    const replacements = [
      // Variables de cliente
      { from: /\{\{C\.nombre\}\}/g, to: '{{sale.customer.name}}' },
      { from: /\{\{C\.email\}\}/g, to: '{{sale.customer.email}}' },
      { from: /\{\{C\.tel\}\}/g, to: '{{sale.customer.phone}}' },
      { from: /\{\{C\.dir\}\}/g, to: '{{sale.customer.address}}' },
      // Variables de venta
      // IMPORTANTE: Restaurar expresión completa ANTES que variables individuales
      { from: /\{\{#if S\.nº\}\}\{\{S\.nº\}\}\{\{else\}\}\[Sin nº\]\{\{\/if\}\}/g, to: '{{#if sale.formattedNumber}}{{sale.formattedNumber}}{{else}}{{#if sale.number}}{{pad sale.number}}{{else}}[Sin número]{{/if}}{{/if}}' },
      { from: /\{\{pad S\.nº\}\}/g, to: '{{pad sale.number}}' },
      { from: /\{\{S\.nº\}\}/g, to: '{{sale.formattedNumber}}' }, // Restaurar S.nº a formattedNumber, no a number
      { from: /\{\{S\.total\}\}/g, to: '{{sale.total}}' },
      { from: /\{\{\$ S\.total\}\}/g, to: '{{money sale.total}}' },
      { from: /\{\{S\.fecha\}\}/g, to: '{{sale.date}}' },
      { from: /\{\{date S\.fecha\}\}/g, to: '{{date sale.date}}' },
      // Variables de empresa
      { from: /\{\{E\.nombre\}\}/g, to: '{{company.name}}' },
      { from: /\{\{E\.email\}\}/g, to: '{{company.email}}' },
      { from: /\{\{E\.logo\}\}/g, to: '{{company.logoUrl}}' },
      // Variables de agrupación
      { from: /\{\{#if S\.P\}\}/g, to: '{{#if sale.itemsGrouped.hasProducts}}' },
      { from: /\{\{#if S\.S\}\}/g, to: '{{#if sale.itemsGrouped.hasServices}}' },
      { from: /\{\{#if S\.C\}\}/g, to: '{{#if sale.itemsGrouped.hasCombos}}' },
      { from: /\{\{#each S\.P\}\}/g, to: '{{#each sale.itemsGrouped.products}}' },
      { from: /\{\{#each S\.S\}\}/g, to: '{{#each sale.itemsGrouped.services}}' },
      { from: /\{\{#each S\.C\}\}/g, to: '{{#each sale.itemsGrouped.combos}}' },
      // Variables de items
      { from: /\{\{nom\}\}/g, to: '{{name}}' },
      { from: /\{\{cant\}\}/g, to: '{{qty}}' },
      { from: /\{\{precio\}\}/g, to: '{{unitPrice}}' },
      { from: /\{\{\$ precio\}\}/g, to: '{{money unitPrice}}' },
      { from: /\{\{tot\}\}/g, to: '{{total}}' },
      { from: /\{\{\$ tot\}\}/g, to: '{{money total}}' },
    // Variables de vehículo
    { from: /\{\{V\.placa\}\}/g, to: '{{sale.vehicle.plate}}' },
    { from: /\{\{V\.marca\}\}/g, to: '{{sale.vehicle.brand}}' },
    { from: /\{\{V\.modelo\}\}/g, to: '{{sale.vehicle.model}}' },
    { from: /\{\{V\.año\}\}/g, to: '{{sale.vehicle.year}}' },
    // Variables de cotización
    { from: /\{\{\$ Q\.total\}\}/g, to: '{{money quote.total}}' },
    { from: /\{\{Q\.total\}\}/g, to: '{{quote.total}}' },
    { from: /\{\{Q\.nº\}\}/g, to: '{{quote.number}}' },
    { from: /\{\{date Q\.fecha\}\}/g, to: '{{date quote.date}}' },
    { from: /\{\{date Q\.válida\}\}/g, to: '{{date quote.validUntil}}' },
    { from: /\{\{Q\.fecha\}\}/g, to: '{{quote.date}}' },
    { from: /\{\{Q\.válida\}\}/g, to: '{{quote.validUntil}}' },
    { from: /\{\{Q\.C\.nombre\}\}/g, to: '{{quote.customer.name}}' },
    { from: /\{\{Q\.C\.email\}\}/g, to: '{{quote.customer.email}}' },
    { from: /\{\{Q\.C\.tel\}\}/g, to: '{{quote.customer.phone}}' },
    { from: /\{\{Q\.V\.placa\}\}/g, to: '{{quote.vehicle.plate}}' },
    { from: /\{\{Q\.V\.marca\}\}/g, to: '{{quote.vehicle.brand}}' },
    { from: /\{\{Q\.V\.modelo\}\}/g, to: '{{quote.vehicle.model}}' },
    { from: /\{\{Q\.V\.año\}\}/g, to: '{{quote.vehicle.year}}' },
    // Restaurar detalles de tabla
    { from: /\{\{#if sku\}\}\[\{\{sku\}\}\] \{\{\/if\}\}\{\{nom\}\}/g, to: '{{#if sku}}[{{sku}}] {{/if}}{{name}}' },
    // Variables de agrupación negativas
    { from: /\{\{#unless S\.P\}\}/g, to: '{{#unless sale.itemsGrouped.hasProducts}}' },
    { from: /\{\{#unless S\.S\}\}/g, to: '{{#unless sale.itemsGrouped.hasServices}}' },
    { from: /\{\{#unless S\.C\}\}/g, to: '{{#unless sale.itemsGrouped.hasCombos}}' },
  ];
  
  let result = html;
  replacements.forEach(({ from, to }) => {
    result = result.replace(from, to);
  });
  
  return result;
}

export function initQuotes({ getCompanyEmail }) {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  let inited = false;
  let emailScope = '';
  let currentQuoteId = null;
  let currentDiscount = { type: null, value: 0 };
  let ivaEnabled = false;
  const dirty = {
    clientName:false, clientPhone:false, clientEmail:false,
    brand:false, line:false, year:false, cc:false
  };
  function markDirty(key){ if(dirty.hasOwnProperty(key)) dirty[key]=true; }
  function clearDirtyFlags(){ Object.keys(dirty).forEach(k=>dirty[k]=false); }

  const KEYS = (window.QUOTES_KEYS || {
    lastNumber: 'quotes:lastNumber',
    draft: 'quotes:current',
  });

  const tab = $('#tab-cotizaciones');
  if(!tab) return;

  const iNumber = $('#q-number');
  const iNumberBig = $('#q-number-big');
  const iDatetime = $('#q-datetime');
  const iClientName  = $('#q-client-name');
  const iClientPhone = $('#q-client-phone');
  const iClientEmail = $('#q-client-email');
  const iPlate = $('#q-plate');
  const iBrand = $('#q-brand');
  const iLine  = $('#q-line');
  const iYear  = $('#q-year');
  const iCc    = $('#q-cc');
  const iMileage = $('#q-mileage');
  const iVehicleSearch = $('#q-vehicle-search');
  const iVehicleId = $('#q-vehicle-id');
  const iVehicleDropdown = $('#q-vehicle-dropdown');
  const iVehicleSelected = $('#q-vehicle-selected');
  const iYearWarning = $('#q-year-warning');
  let selectedQuoteVehicle = null;
  let quoteVehicleSearchTimeout = null;
  const iValidDays = $('#q-valid-days');
  const iSpecialNotesList = $('#q-special-notes-list');
  const iAddSpecialNote = $('#q-add-special-note');
  const btnClear   = $('#q-clearAll');
  const btnWA      = $('#q-sendWhatsApp');
  const btnPDF     = $('#q-exportPdf');
  const btnSaveBackend = $('#q-saveBackend');
  const rowsBox = $('#q-rows');
  const rowTemplate = $('#q-row-template');
  const btnAddUnified = $('#q-add-unified');
  const lblSubtotalProducts = $('#q-subtotal-products');
  const lblSubtotalServices = $('#q-subtotal-services');
  const lblTotal = $('#q-total');
  const discountSection = $('#q-discount-section');
  const discountAmount = $('#q-discount-amount');
  const btnDiscountPercent = $('#q-discount-percent');
  const btnDiscountFixed = $('#q-discount-fixed');
  const btnDiscountClear = $('#q-discount-clear');
  const ivaSection = $('#q-iva-section');
  const ivaAmount = $('#q-iva-amount');
  const btnIvaToggle = $('#q-iva-toggle');
  const previewWA = $('#q-whatsappPreview');
  const hideTotalWA = $('#q-hide-total-wa');
  const copyWaBtn = $('#q-copy-wa');
  const hideTotalIcon = $('#q-hide-total-icon');
  const hideTotalText = $('#q-hide-total-text');
  let hideTotalState = false;
  const qData = $('#q-data');
  const qSummary = $('#q-summary');
  const qhText = $('#qh-text');
  const qhFrom = $('#qh-from');
  const qhTo   = $('#qh-to');
  const qhApply= $('#qh-apply');
  const qhClear= $('#qh-clear');
  const qhList = $('#q-history-list');

  const pad5 = (n) => String(n).padStart(5,'0');
  const money = (n)=>'$'+Math.round(Number(n||0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g,'.');
  const parseMoney = (s)=>Number((s||'').replace(/\D+/g,'')||0);
  const todayIso = () => {
    try {
      return (window.dayjs ? window.dayjs() : new Date()).format
        ? window.dayjs().format('YYYY-MM-DD HH:mm')
        : new Date().toLocaleString();
    } catch { return new Date().toLocaleString(); }
  };
  const toast = (m)=>console.log(m);
  const kLast  = ()=>`${KEYS.lastNumber}:${emailScope}`;
  const kDraft = ()=>`${KEYS.draft}:${emailScope}`;

  async function searchVehiclesForQuote(query) {
    if (!query || query.trim().length < 1) {
      if (iVehicleDropdown) iVehicleDropdown.style.display = 'none';
      return;
    }
    try {
      const r = await API.vehicles.search({ q: query.trim(), limit: 30 });
      const vehicles = Array.isArray(r?.items) ? r.items : [];
      if (!iVehicleDropdown) return;
      if (vehicles.length === 0) {
        iVehicleDropdown.innerHTML = '<div class="p-3 text-center text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">No se encontraron vehículos</div>';
        iVehicleDropdown.style.display = 'block';
        return;
      }
      iVehicleDropdown.replaceChildren(...vehicles.map(v => {
        const div = document.createElement('div');
        div.className = 'p-2 px-3 cursor-pointer border-b border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 hover:bg-slate-700/20 dark:hover:bg-slate-700/20 theme-light:hover:bg-slate-50 transition-colors';
        div.innerHTML = `
          <div class="font-semibold text-white dark:text-white theme-light:text-slate-900">${v.make} ${v.line}</div>
          <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Cilindraje: ${v.displacement}${v.modelYear ? ` | Modelo: ${v.modelYear}` : ''}</div>
        `;
        div.addEventListener('click', () => {
          selectedQuoteVehicle = v;
          if (iVehicleId) iVehicleId.value = v._id;
          if (iVehicleSearch) iVehicleSearch.value = `${v.make} ${v.line} ${v.displacement}`;
          if (iVehicleSelected) {
            iVehicleSelected.innerHTML = `
              <span class="text-green-500 dark:text-green-400 theme-light:text-green-600">✓</span> 
              <strong class="text-white dark:text-white theme-light:text-slate-900">${v.make} ${v.line}</strong> - Cilindraje: ${v.displacement}${v.modelYear ? ` | Modelo: ${v.modelYear}` : ''}
            `;
          }
          if (iVehicleDropdown) iVehicleDropdown.style.display = 'none';
          if (iBrand) iBrand.value = v.make || '';
          if (iLine) iLine.value = v.line || '';
          if (iCc) iCc.value = v.displacement || '';
          if (iYear && iYear.value) {
            validateQuoteYear();
          }
        });
        div.addEventListener('mouseenter', () => {
          div.classList.add('bg-slate-700/20', 'dark:bg-slate-700/20', 'theme-light:bg-slate-50');
        });
        div.addEventListener('mouseleave', () => {
          div.classList.remove('bg-slate-700/20', 'dark:bg-slate-700/20', 'theme-light:bg-slate-50');
        });
        return div;
      }));
      iVehicleDropdown.style.display = 'block';
    } catch (err) {
      console.error('Error al buscar vehículos:', err);
    }
  }
  
  async function validateQuoteYear() {
    if (!selectedQuoteVehicle || !iYear || !iYear.value) {
      if (iYearWarning) iYearWarning.style.display = 'none';
      return;
    }
    const yearNum = Number(iYear.value);
    if (!Number.isFinite(yearNum)) {
      if (iYearWarning) iYearWarning.style.display = 'none';
      return;
    }
    try {
      const validation = await API.vehicles.validateYear(selectedQuoteVehicle._id, yearNum);
      if (!validation.valid) {
        if (iYearWarning) {
          iYearWarning.textContent = validation.message || 'Año fuera de rango';
          iYearWarning.style.display = 'block';
        }
      } else {
        if (iYearWarning) iYearWarning.style.display = 'none';
      }
    } catch (err) {
      console.error('Error al validar año:', err);
    }
  }

  async function ensureInit(){
    if(inited) return; inited = true;

  emailScope = (getCompanyEmail?.()||API.getActiveCompany?.()||'').trim().toLowerCase();

    // Obtener el último número del backend para mantener continuidad
    const lastNumber = await getLastQuoteNumber();
    iNumber.value = pad5(Number(lastNumber.replace(/^0+/, '') || '0') + 1);
    iNumberBig.textContent = iNumber.value;
    iDatetime.value = todayIso();

    // Leer parámetros URL para prellenar desde chat u otra fuente
    const urlParams = new URLSearchParams(window.location.search);
    const customerName = urlParams.get('customerName');
    const customerPhone = urlParams.get('customerPhone');
    const plateParam = String(urlParams.get('plate') || '').trim().toUpperCase();
    const diagnosisId = String(urlParams.get('diagnosisId') || '').trim();
    const vehicleId = urlParams.get('vehicleId');
    const year = urlParams.get('year');
    const context = urlParams.get('context');
    
    if (customerName && iClientName) {
      iClientName.value = customerName;
      markDirty('clientName');
    }
    if (customerPhone && iClientPhone) {
      iClientPhone.value = customerPhone;
      markDirty('clientPhone');
    }
    if (year && iYear) {
      iYear.value = year;
      markDirty('year');
    }
    if (context && iSpecialNotesList) {
      // Agregar contexto como nota especial
      if (!specialNotes.includes(context)) {
        specialNotes.push(context);
        renderSpecialNotes();
      }
    }
    
    // Si hay vehicleId, cargar el vehículo y prellenar campos
    if (vehicleId && iVehicleId) {
      try {
        const vehicle = await API.vehicles.get(vehicleId);
        if (vehicle) {
          selectedQuoteVehicle = vehicle;
          iVehicleId.value = vehicle._id;
          if (iVehicleSearch) iVehicleSearch.value = `${vehicle.make} ${vehicle.line} ${vehicle.displacement}`;
          if (iVehicleSelected) {
            iVehicleSelected.innerHTML = `
              <span class="text-green-500 dark:text-green-400 theme-light:text-green-600">✓</span> 
              <strong class="text-white dark:text-white theme-light:text-slate-900">${vehicle.make} ${vehicle.line}</strong> - Cilindraje: ${vehicle.displacement}${vehicle.modelYear ? ` | Modelo: ${vehicle.modelYear}` : ''}
            `;
          }
          if (iBrand) {
            iBrand.value = vehicle.make || '';
            markDirty('brand');
          }
          if (iLine) {
            iLine.value = vehicle.line || '';
            markDirty('line');
          }
          if (iCc) {
            iCc.value = vehicle.displacement || '';
            markDirty('cc');
          }
          if (iYear && !iYear.value) {
            // Solo si no se estableció desde URL
            if (vehicle.modelYear) {
              const yearMatch = vehicle.modelYear.match(/^(\d{4})/);
              if (yearMatch) {
                iYear.value = yearMatch[1];
                markDirty('year');
              }
            }
          }
          // Validar año si existe
          if (iYear && iYear.value) {
            validateQuoteYear();
          }
          // Limpiar parámetros URL después de leerlos
          const newUrl = window.location.pathname;
          window.history.replaceState({}, '', newUrl);
          // Recargar para actualizar UI con el vehículo seleccionado
          recalcAll();
        }
      } catch (err) {
        console.warn('[quotes] Error cargando vehículo desde URL:', err);
      }
    }

    clearRows(); addRow();
    if (plateParam) {
      if (iPlate) iPlate.value = plateParam;
    } else {
      loadDraft();
    }
    recalcAll();
    bindUI();
    
    // Configurar handlers para pegar números con formato de miles en todos los campos numéricos
    setupNumberInputsPasteHandler('input[type="number"]', tab);

    syncSummaryHeight();
    window.addEventListener('resize', syncSummaryHeight);

    loadHistory();
    
    if (iVehicleSearch) {
      iVehicleSearch.addEventListener('input', (e) => {
        clearTimeout(quoteVehicleSearchTimeout);
        const query = e.target.value.trim();
        if (query.length >= 1) {
          quoteVehicleSearchTimeout = setTimeout(() => {
            searchVehiclesForQuote(query);
          }, 150);
        } else {
          if (iVehicleDropdown) iVehicleDropdown.style.display = 'none';
        }
      });
      iVehicleSearch.addEventListener('focus', () => {
        if (iVehicleSearch.value.trim().length >= 1) {
          searchVehiclesForQuote(iVehicleSearch.value.trim());
        }
      });
    }
    
    if (iYear) {
      iYear.addEventListener('input', () => {
        if (selectedQuoteVehicle) {
          validateQuoteYear();
        }
      });
    }
    
    document.addEventListener('click', (e) => {
      if (iVehicleSearch && !iVehicleSearch.contains(e.target) && iVehicleDropdown && !iVehicleDropdown.contains(e.target)) {
        if (iVehicleDropdown) iVehicleDropdown.style.display = 'none';
      }
    });
  }

  function openModal(node){
    const modal = document.getElementById('modal');
    const slot  = document.getElementById('modalBody');
    const x     = document.getElementById('modalClose');
    if(!modal||!slot||!x) return;
    slot.replaceChildren(node);
    modal.classList.remove('hidden');
    
    const closeModalHandler = () => {
      modal.classList.add('hidden');
      document.removeEventListener('keydown', escHandler);
      modal.removeEventListener('click', backdropHandler);
    };
    
    const escHandler = (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        closeModalHandler();
      }
    };
    
    const backdropHandler = (e) => {
      if (e.target === modal) {
        closeModalHandler();
      }
    };
    
    document.addEventListener('keydown', escHandler);
    modal.addEventListener('click', backdropHandler);
    x.onclick = closeModalHandler;
  }
  function closeModal(){ const m=document.getElementById('modal'); if(m) m.classList.add('hidden'); }

  async function showPriceConfirmationModal({ price, vehicleId }) {
    const basePrice = Math.round(Number(price?.total || price?.price || 0) || 0);
    let lastInfo = null;
    if (vehicleId && price?._id) {
      try {
        lastInfo = await API.prices.lastForVehicle(price._id, vehicleId);
      } catch {
        lastInfo = null;
      }
    }
    const lastPrice = (lastInfo && lastInfo.lastPrice != null) ? Number(lastInfo.lastPrice) : null;
    const suggestedText = lastPrice != null
      ? `Último precio usado para este vehículo: ${money(lastPrice)}`
      : 'Sin precio anterior para este vehículo';

    const comboProducts = Array.isArray(price?.comboProducts) ? price.comboProducts : [];
    const isCombo = price?.type === 'combo' && comboProducts.length > 0;

    const node = document.createElement('div');
    node.className = 'p-6 bg-slate-800/90 dark:bg-slate-800/90 theme-light:bg-white rounded-2xl border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 w-full max-w-3xl';
    node.innerHTML = `
      <div class="flex items-start justify-between gap-4 mb-4">
        <div>
          <h2 class="text-lg font-semibold text-white dark:text-white theme-light:text-slate-900">Confirmar precio</h2>
          <p class="text-sm text-slate-400 dark:text-slate-400 theme-light:text-slate-600">${price?.name || 'Item'} (${String(price?.type || '').toUpperCase()})</p>
        </div>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
        <div>
          <label class="block text-xs font-medium text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Precio a asignar</label>
          <input id="pcq-price" type="number" step="1" min="0" class="w-full px-4 py-2 bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-sky-50 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent" value="${basePrice}" />
          <p class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mt-2">${suggestedText}</p>
        </div>
        <div class="bg-slate-900/30 dark:bg-slate-900/30 theme-light:bg-slate-50 rounded-lg border border-slate-700/30 dark:border-slate-700/30 theme-light:border-slate-200 p-3">
          <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Precio de lista</div>
          <div class="text-lg font-semibold text-white dark:text-white theme-light:text-slate-900 mt-1">${money(basePrice)}</div>
        </div>
      </div>
      ${isCombo ? `
      <div class="mb-5">
        <div class="flex items-center justify-between mb-2">
          <h3 class="text-sm font-semibold text-white dark:text-white theme-light:text-slate-900">Productos del combo</h3>
          <span class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Marca los que se incluirán</span>
        </div>
        <div class="space-y-2 max-h-64 overflow-auto custom-scrollbar" id="pcq-combo-list">
          ${comboProducts.map((cp, idx) => `
            <label class="flex items-center gap-3 p-2 rounded-lg border border-slate-700/40 dark:border-slate-700/40 theme-light:border-slate-200 bg-slate-900/40 dark:bg-slate-900/40 theme-light:bg-slate-50">
              <input type="checkbox" data-idx="${idx}" class="h-4 w-4 accent-blue-500" checked />
              <div class="flex-1">
                <div class="text-sm text-white dark:text-white theme-light:text-slate-900">${cp?.name || 'Producto'}</div>
                <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Cant: ${cp?.qty || 1} · ${money(cp?.unitPrice || 0)}${cp?.isOpenSlot ? ' · Slot abierto' : ''}</div>
              </div>
            </label>
          `).join('')}
        </div>
      </div>` : ''}
      <div class="flex items-center justify-end gap-2">
        <button id="pcq-cancel" class="q-btn-secondary px-4 py-2 rounded-lg font-semibold transition">Cancelar</button>
        <button id="pcq-confirm" class="q-main-btn px-4 py-2 rounded-lg font-semibold transition">Confirmar</button>
      </div>
    `;

    return await new Promise((resolve) => {
      openModal(node);
      const confirmBtn = node.querySelector('#pcq-confirm');
      const cancelBtn = node.querySelector('#pcq-cancel');
      const priceInput = node.querySelector('#pcq-price');

      let resolved = false;
      const finish = (value) => {
        if (resolved) return;
        resolved = true;
        closeModal();
        resolve(value);
      };

      cancelBtn.onclick = () => finish(null);
      confirmBtn.onclick = () => {
        const rawPrice = String(priceInput.value ?? '').trim();
        const priceValue = rawPrice === '' ? 0 : Math.round(Number(rawPrice));
        if (!Number.isFinite(priceValue) || priceValue < 0) {
          priceInput.focus();
          return;
        }
        let customComboProducts = null;
        if (isCombo) {
          const checks = Array.from(node.querySelectorAll('#pcq-combo-list input[type="checkbox"]'));
          const selected = checks
            .filter(ch => ch.checked)
            .map(ch => comboProducts[Number(ch.dataset.idx)])
            .filter(Boolean)
            .map(cp => ({
              name: String(cp?.name || '').trim(),
              qty: Number(cp?.qty || 1) || 1,
              unitPrice: Number(cp?.unitPrice || 0) || 0,
              itemId: cp?.itemId || null,
              isOpenSlot: Boolean(cp?.isOpenSlot)
            }))
            .filter(cp => cp.name);
          if (!selected.length) {
            return;
          }
          customComboProducts = selected;
        }
        finish({ price: priceValue, customComboProducts });
      };
    });
  }

  function nextNumber(){
    const raw = localStorage.getItem(kLast());
    let n = Number(raw||0); n = isNaN(n)?0:n;
    return pad5(n+1);
  }
  
  // Obtener el último número de cotización del backend
  async function getLastQuoteNumber(){
    try {
      // Obtener las últimas cotizaciones ordenadas por seq descendente
      // Pedir más de 1 para asegurar que obtenemos la más reciente incluso si hay problemas de ordenamiento
      // El backend acepta sort=-seq para ordenar por seq descendente
      const res = await API.quotesListRaw('?limit=50&sort=-seq');
      const quotes = Array.isArray(res) ? res : (res?.items || res?.data || []);
      
      if (quotes && quotes.length > 0) {
        // Ordenar por seq descendente para obtener la más reciente (por si acaso el backend no ordenó correctamente)
        const sortedQuotes = [...quotes].sort((a, b) => {
          const seqA = a.seq || 0;
          const seqB = b.seq || 0;
          return seqB - seqA;
        });
        
        const lastQuote = sortedQuotes[0];
        
        // Si tiene seq, usarlo directamente (más confiable)
        if (typeof lastQuote.seq === 'number' && lastQuote.seq > 0) {
          localStorage.setItem(kLast(), String(lastQuote.seq));
          return pad5(lastQuote.seq);
        }
        
        // Si no tiene seq, intentar extraer del number
        if (lastQuote?.number) {
          const numStr = String(lastQuote.number);
          const num = Number(numStr.replace(/^0+/, '') || '0');
          if (!isNaN(num) && num > 0) {
            localStorage.setItem(kLast(), String(num));
            return pad5(num);
          }
        }
      }
    } catch (err) {
      console.warn('[getLastQuoteNumber] Error obteniendo último número:', err);
    }
    // Fallback: usar localStorage
    const raw = localStorage.getItem(kLast());
    let n = Number(raw||0); 
    n = isNaN(n)?0:n;
    return pad5(n);
  }
  function advanceNumber(){
    const shown = Number(iNumber.value||'1');
    localStorage.setItem(kLast(), String(shown));
  }

  function getDraftData(){
    return {
      number:iNumber.value, datetime:iDatetime.value,
      clientName:iClientName.value, clientPhone:iClientPhone.value, clientEmail:iClientEmail.value,
      plate:iPlate.value, brand:iBrand.value, line:iLine.value, year:iYear.value, cc:iCc.value, mileage:iMileage.value,
      validDays:iValidDays.value, specialNotes:specialNotes, rows:readRows()
    };
  }
  function saveDraft(){
    localStorage.setItem(kDraft(), JSON.stringify(getDraftData()));
    toast('Borrador guardado.');
  }
  function loadDraft(){
    const raw = localStorage.getItem(kDraft()); if(!raw) return;
    try{
      const d = JSON.parse(raw);
      iNumber.value = d.number || iNumber.value;
      iNumberBig.textContent = iNumber.value;
      iDatetime.value = d.datetime || iDatetime.value;
      iClientName.value  = d.clientName  || '';
      iClientPhone.value = d.clientPhone || '';
      iClientEmail.value = d.clientEmail || '';
      iPlate.value = d.plate || ''; iBrand.value = d.brand || ''; iLine.value = d.line || '';
      iYear.value  = d.year  || ''; iCc.value   = d.cc   || ''; iMileage.value = d.mileage || '';
      iValidDays.value = d.validDays || '';
      specialNotes = d.specialNotes || [];
      renderSpecialNotes();
      clearRows(); (d.rows||[]).forEach(addRowFromData);
      clearDirtyFlags();
      // Llamar recalcAll después de cargar los datos para actualizar el preview
      recalcAll();
    }catch(e){
      console.error('[loadDraft] Error cargando borrador:', e);
    }
  }
  function clearDraft(){ localStorage.removeItem(kDraft()); }

  let specialNotes = [];
  
  function addSpecialNote() {
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 dark:bg-black/60 theme-light:bg-black/40 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="relative bg-slate-800 dark:bg-slate-800 theme-light:bg-white rounded-2xl shadow-2xl border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300/50 max-w-lg w-full overflow-hidden">
        <div class="p-6">
          <h3 class="text-lg font-semibold text-white dark:text-white theme-light:text-slate-900 mb-4">Agregar Nota Especial</h3>
          <textarea id="special-note-input" placeholder="Escribe tu nota especial aquí..." class="w-full h-24 p-3 mb-4 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"></textarea>
          <div class="flex justify-end gap-2">
            <button id="cancel-note" class="q-btn-secondary px-4 py-2 font-semibold rounded-lg transition-all duration-200">Cancelar</button>
            <button id="save-note" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200">Agregar Nota</button>
          </div>
        </div>
      </div>
    `;
    
    document.body.appendChild(modal);
    
    const input = modal.querySelector('#special-note-input');
    const saveBtn = modal.querySelector('#save-note');
    const cancelBtn = modal.querySelector('#cancel-note');
    
    input.focus();
    
    const closeModal = () => {
      modal.remove();
    };
    
    const handleBackdropClick = (e) => {
      if (e.target === modal) closeModal();
    };
    
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        closeModal();
        document.removeEventListener('keydown', handleEsc);
        modal.removeEventListener('click', handleBackdropClick);
      }
    };
    
    saveBtn.onclick = () => {
      const note = input.value.trim();
      if (note) {
        specialNotes.push(note);
        renderSpecialNotes();
        recalcAll();
        closeModal();
      }
    };
    
    cancelBtn.onclick = closeModal;
    
    document.addEventListener('keydown', handleEsc);
    modal.addEventListener('click', handleBackdropClick);
  }
  
  function removeSpecialNote(index) {
    if (confirm('¿Eliminar esta nota especial?')) {
      specialNotes.splice(index, 1);
      renderSpecialNotes();
      recalcAll();
    }
  }
  
  window.removeSpecialNote = removeSpecialNote;
  
  function renderSpecialNotes() {
    if (!iSpecialNotesList) return;
    iSpecialNotesList.innerHTML = '';
    specialNotes.forEach((note, index) => {
      const noteDiv = document.createElement('div');
      noteDiv.className = 'flex items-center gap-3 mb-3 p-3 bg-gradient-to-r from-slate-800/50 to-slate-700/50 dark:from-slate-800/50 dark:to-slate-700/50 theme-light:from-slate-100 theme-light:to-slate-50 rounded-lg border-l-4 border-blue-500 shadow-sm transition-all duration-200';
      noteDiv.innerHTML = `
        <div class="flex-1 flex items-center gap-2">
          <span class="text-base">•</span>
          <span class="flex-1 leading-relaxed text-white dark:text-white theme-light:text-slate-900">${note}</span>
        </div>
        <button type="button" onclick="removeSpecialNote(${index})" class="text-xs px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white border-0 cursor-pointer transition-colors duration-200 whitespace-nowrap">Eliminar</button>
      `;
      iSpecialNotesList.appendChild(noteDiv);
    });
  }

  function clearRows(){ rowsBox.innerHTML=''; }
  function addRowFromData(r){
    const row = cloneRow();
    // Determinar el tipo: usar r.type si está disponible, o inferir desde r.kind
    let itemType = r.type;
    if (!itemType && r.kind) {
      const kindUpper = String(r.kind).toUpperCase();
      if (kindUpper === 'SERVICIO') itemType = 'SERVICIO';
      else if (kindUpper === 'COMBO') itemType = 'COMBO';
      else itemType = 'PRODUCTO';
    }
    // Si tiene comboParent, es un item anidado de combo, asegurar que el tipo sea COMBO
    if (r.comboParent) {
      itemType = 'COMBO';
    }
    row.querySelector('select').value = itemType || 'PRODUCTO';
    row.querySelectorAll('input')[0].value = r.desc  || '';
    row.querySelectorAll('input')[1].value = r.qty   || '';
    row.querySelectorAll('input')[2].value = r.price || '';
    
    
    // Metadata origen (inventario / lista precios)
    if(r.source) row.dataset.source = r.source;
    if(r.refId)  row.dataset.refId = r.refId;
    if(r.sku)    row.dataset.sku = r.sku;
    if(r.comboParent) row.dataset.comboParent = r.comboParent;
    updateRowSubtotal(row); rowsBox.appendChild(row);
  }
  function addRow(){ rowsBox.appendChild(cloneRow()); }
  function cloneRow(){
    const n = rowTemplate.cloneNode(true);
    n.classList.remove('hidden'); n.removeAttribute('id'); n.removeAttribute('data-template');
    n.querySelectorAll('input,select').forEach(el=>{
      el.addEventListener('input',()=>{ updateRowSubtotal(n); recalcAll(); });
      // Configurar handler para pegar números con formato de miles
      if (el.type === 'number') {
        setupNumberInputPasteHandler(el);
      }
    });
    const removeBtn = n.querySelector('button');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        n.remove(); 
        recalcAll();
      });
    }
    return n;
  }
  // Función optimizada para leer filas (sin logs de debug innecesarios)
  function readRows(){
    const rows=[]; 
    const allRows = rowsBox.querySelectorAll('.tr:not([data-template]), .q-row-card:not([data-template])');
    
    allRows.forEach((r) => {
      const type = r.querySelector('select')?.value || 'PRODUCTO';
      const desc = r.querySelectorAll('input')[0]?.value?.trim() || '';
      const qtyRaw = r.querySelectorAll('input')[1]?.value;
      const qty = qtyRaw === '' || qtyRaw === null || qtyRaw === undefined ? null : Number(qtyRaw);
      const price = Number(r.querySelectorAll('input')[2]?.value||0);
      
      // Solo filtrar si realmente está vacío (sin descripción Y sin precio Y sin cantidad)
      if(!desc && !price && (!qty || qty === 0)) return;
      
      let refId = r.dataset.refId;
      if (refId && typeof refId === 'string' && refId.includes('[object Object]')) {
        refId = undefined;
      } else if (refId) {
        refId = String(refId).trim() || undefined;
      }
      
      // Si tiene comboParent, es un item anidado de combo, asegurar que el tipo sea COMBO
      const hasComboParent = r.dataset.comboParent;
      const finalType = hasComboParent ? 'COMBO' : type;
      
      rows.push({
        type: finalType,
        desc, qty, price,
        kind: finalType,
        source: r.dataset.source || undefined,
        refId: refId,
        sku: r.dataset.sku || undefined,
        comboParent: r.dataset.comboParent || undefined
      });
    }); 
    
    return rows;
  }
  
  function updateRowSubtotal(r){
    const qty=Number(r.querySelectorAll('input')[1].value||0);
    const price=Number(r.querySelectorAll('input')[2].value||0);
    const subtotal=(qty>0?qty:1)*(price||0);
    r.querySelectorAll('input')[3].value = money(subtotal);
  }

  // Función optimizada para recalcular totales (sin logs innecesarios)
  function recalcAll(){
    const rows = readRows(); 
    
    let subP = 0, subS = 0;
    rows.forEach(({type, qty, price, comboParent, sku}) => {
      // No sumar ítems internos de combo (comboParent o SKU CP-); solo el combo principal
      if (isNestedComboQuoteItem({ comboParent, sku })) {
        return;
      }
      
      const q = qty > 0 ? qty : 1;
      const st = q * (price || 0);
      if ((type || 'PRODUCTO') === 'PRODUCTO') subP += st;
      else subS += st;
    });
    
    const subtotal = subP + subS;
    let discountValue = 0;
    if (currentDiscount.type && currentDiscount.value > 0) {
      discountValue = currentDiscount.type === 'percent' 
        ? (subtotal * currentDiscount.value) / 100
        : currentDiscount.value;
    }
    
    const subtotalAfterDiscount = subtotal - discountValue;
    
    // Calcular IVA (19% del subtotal después de descuento)
    let ivaValue = 0;
    if (ivaEnabled) {
      ivaValue = subtotalAfterDiscount * 0.19;
    }
    
    const total = subtotalAfterDiscount + ivaValue;
    
    // Actualizar UI de manera eficiente
    if (lblSubtotalProducts) lblSubtotalProducts.textContent = money(subP);
    if (lblSubtotalServices) lblSubtotalServices.textContent = money(subS);
    
    if (discountSection) {
      if (discountValue > 0) {
        discountSection.style.display = 'block';
        if (discountAmount) discountAmount.textContent = money(discountValue);
        if (btnDiscountClear) btnDiscountClear.style.display = 'inline-block';
      } else {
        discountSection.style.display = 'none';
        if (btnDiscountClear) btnDiscountClear.style.display = 'none';
      }
    }
    
    if (ivaSection) {
      if (ivaEnabled && ivaValue > 0) {
        ivaSection.style.display = 'flex';
        if (ivaAmount) ivaAmount.textContent = money(ivaValue);
      } else {
        ivaSection.style.display = 'none';
      }
    }
    
    if (lblTotal) lblTotal.textContent = money(total);
    
    // Actualizar preview de WhatsApp
    if (previewWA) {
      const hideTotal = hideTotalState;
      const previewText = buildWhatsAppText(rows, subP, subS, subtotalAfterDiscount, total, hideTotal);
      previewWA.textContent = previewText;
    }
    
    syncSummaryHeight();
  }

  function buildWhatsAppText(rows, subP, subS, subtotalAfterDiscount, total, hideTotal = false) {
    // NOTA: subP/subS se reciben por compatibilidad, pero aquí se recalculan
    // para mostrar productos/servicios/combos de forma clara (y sin sumar items internos de combos).

    const safe = (v, fallback = '-') => {
      const s = String(v ?? '').trim();
      return s ? s : fallback;
    };

    const upper = (v) => String(v ?? '').trim().toUpperCase();

    const qtyMultiplier = (qty) => {
      const n = Number(qty);
      return Number.isFinite(n) && n > 0 ? n : 1;
    };

    const lineTotal = (row) => qtyMultiplier(row?.qty) * (Number(row?.price || 0) || 0);

    const fmtDateTime = (v) => {
      const s = String(v ?? '').trim();
      if (!s) return '';
      const d = new Date(s);
      if (!Number.isFinite(d.getTime())) return s;
      try {
        return d.toLocaleString('es-CO', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        });
      } catch {
        return s;
      }
    };

    const num = safe(iNumber?.value, '00000');
    const fecha = fmtDateTime(iDatetime?.value);
    const cliente = safe(iClientName?.value);

    const placa = safe(iPlate?.value);
    const cc = safe(iCc?.value);
    const mileage = safe(iMileage?.value);
    const veh = [iBrand?.value, iLine?.value, iYear?.value].map(s => String(s ?? '').trim()).filter(Boolean).join(' ') || '—';
    const validezDias = String(iValidDays?.value ?? '').trim();

    const lines = [];

    // ===== Encabezado (indicadores ASCII - compatibilidad máxima) =====
    lines.push(`*[COTIZACION ${num}]*`);
    if (fecha) lines.push(`Fecha: ${fecha}`);
    lines.push(`Cliente: *${cliente}*`);
    lines.push(`Vehículo: ${veh}`);
    lines.push(`Placa: *${placa}* | Cilindraje: ${cc} | Km: ${mileage}`);
    if (validezDias) lines.push(`Validez: ${validezDias} día(s)`);

    // ===== Ítems =====
    lines.push('');
    lines.push('--------------------');
    lines.push('*[DETALLE]*');

    // 1) Identificar items internos de combo por comboParent
    const childrenByParentId = new Map(); // comboParent -> [childRows]
    const orphanChildren = [];

    (rows || []).forEach(row => {
      if (!row) return;
      const parentId = String(row.comboParent || '').trim();
      if (!parentId) return;
      if (!childrenByParentId.has(parentId)) childrenByParentId.set(parentId, []);
      childrenByParentId.get(parentId).push(row);
    });

    // 2) Clasificar encabezados (combos) y items normales (sin comboParent)
    const comboEntries = []; // { main, children[] }
    const regularEntries = []; // rows sin comboParent y no combo con hijos

    (rows || []).forEach(row => {
      if (!row) return;
      if (isNestedComboQuoteItem(row)) return; // se listan bajo su combo

      const refId = row.refId ? String(row.refId).trim() : '';
      const hasChildren = !!(refId && childrenByParentId.has(refId));
      const isComboByType = upper(row.type) === 'COMBO';
      const isComboByChildren = row.source === 'price' && !!refId && hasChildren;

      if (isComboByType || isComboByChildren) {
        comboEntries.push({ main: row, children: hasChildren ? (childrenByParentId.get(refId) || []) : [] });
      } else {
        regularEntries.push(row);
      }
    });

    // 3) Detectar children huérfanos (tienen comboParent pero no se encontró el encabezado)
    if (childrenByParentId.size > 0) {
      const mainRefIds = new Set(
        (rows || [])
          .filter(r => r && !r.comboParent && r.refId)
          .map(r => String(r.refId).trim())
          .filter(Boolean)
      );

      childrenByParentId.forEach((items, parentId) => {
        if (!mainRefIds.has(parentId)) {
          items.forEach(it => orphanChildren.push(it));
        }
      });
    }

    // 4) Render de Combos
    if (comboEntries.length > 0) {
      lines.push('');
      lines.push('*[COMBOS]*');
      comboEntries.forEach((entry, idx) => {
        const main = entry.main || {};
        const q = qtyMultiplier(main.qty);
        const st = lineTotal(main);
        const qtySuffix = (main.qty && Number(main.qty) > 0) ? ` x${q}` : '';

        // El precio del COMBO sí suma al total
        lines.push(`${idx + 1}) *${safe(main.desc, 'Combo')}${qtySuffix}*  =>  *${money(st)}*`);

        // Detalle interno del combo: solo listado (la nota va al final).
        const children = Array.isArray(entry.children) ? entry.children : [];
        if (children.length > 0) {
          lines.push(`   Incluye:`);
          children.forEach(ch => {
            const chQ = qtyMultiplier(ch.qty);
            const chQtySuffix = (ch.qty && Number(ch.qty) > 0) ? ` x${chQ}` : '';
            const chSt = lineTotal(ch);
            const chPrice = chSt > 0 ? ` (${money(chSt)})` : '';
            lines.push(`   - ${safe(ch.desc, 'Item')}${chQtySuffix}${chPrice}`);
          });
        }
      });
    }

    // 5) Render de Servicios/Productos (no-combo)
    const services = regularEntries.filter(r => upper(r?.type) === 'SERVICIO');
    const products = regularEntries.filter(r => upper(r?.type) !== 'SERVICIO');

    if (services.length > 0) {
      lines.push('');
      lines.push('*[SERVICIOS]*');
      services.forEach(r => {
        const q = qtyMultiplier(r.qty);
        const st = lineTotal(r);
        const qtySuffix = (r.qty && Number(r.qty) > 0) ? ` x${q}` : '';
        lines.push(`- ${safe(r.desc, 'Servicio')}${qtySuffix}  =>  *${money(st)}*`);
      });
    }

    if (products.length > 0) {
      lines.push('');
      lines.push('*PRODUCTOS*');
      products.forEach(r => {
        const q = qtyMultiplier(r.qty);
        const st = lineTotal(r);
        const qtySuffix = (r.qty && Number(r.qty) > 0) ? ` x${q}` : '';
        lines.push(`- ${safe(r.desc, 'Producto')}${qtySuffix}  =>  *${money(st)}*`);
      });
    }

    // 6) Si hay huérfanos, mostrarlos sin confundir
    if (orphanChildren.length > 0) {
      lines.push('');
      lines.push('*DETALLE ADICIONAL (REFERENCIA)*');
      orphanChildren.forEach(ch => {
        const chQ = qtyMultiplier(ch.qty);
        const chQtySuffix = (ch.qty && Number(ch.qty) > 0) ? ` x${chQ}` : '';
        const chSt = lineTotal(ch);
        const chPrice = chSt > 0 ? ` (${money(chSt)})` : '';
        lines.push(`- ${safe(ch.desc, 'Item')}${chQtySuffix}${chPrice}`);
      });
    }

    // ===== Resumen =====
    if (!hideTotal) {
      const baseRows = (rows || []).filter(r => r && !isNestedComboQuoteItem(r));
      let subServicios = 0;
      let subProductos = 0;
      let subCombos = 0;

      baseRows.forEach(r => {
        const st = lineTotal(r);
        const t = upper(r.type);

        // Detectar combo incluso si no viene type=COMBO pero tiene hijos asociados
        const refId = r.refId ? String(r.refId).trim() : '';
        const isComboByChildren = r.source === 'price' && !!refId && childrenByParentId.has(refId);
        const isCombo = t === 'COMBO' || isComboByChildren;

        if (isCombo) subCombos += st;
        else if (t === 'SERVICIO') subServicios += st;
        else subProductos += st;
      });

      const billableSubtotal = subProductos + subServicios + subCombos;
      let discountValue = 0;
      if (currentDiscount && Number(currentDiscount.value) > 0) {
        discountValue = currentDiscount.type === 'percent'
          ? billableSubtotal * Number(currentDiscount.value) / 100
          : Number(currentDiscount.value);
      } else {
        discountValue = Math.max(0, billableSubtotal - (Number(subtotalAfterDiscount) || billableSubtotal));
      }
      if (discountValue > billableSubtotal) discountValue = billableSubtotal;
      const afterDiscount = Math.max(0, billableSubtotal - discountValue);
      const ivaVal = ivaEnabled ? afterDiscount * 0.19 : 0;
      const computedTotal = afterDiscount + ivaVal;

      lines.push('');
      lines.push('--------------------');
      lines.push('*[RESUMEN]*');
      lines.push(`Subtotal productos: ${money(subProductos)}`);
      lines.push(`Subtotal servicios: ${money(subServicios)}`);
      if (subCombos > 0) lines.push(`Subtotal combos: ${money(subCombos)}`);
      if (discountValue > 0) lines.push(`Descuento: -${money(discountValue)}`);
      if (ivaEnabled) lines.push(`IVA (19%): ${money(ivaVal)}`);
      lines.push(`*TOTAL: ${money(computedTotal)}*`);
    }

    // ===== Notas especiales =====
    if (typeof specialNotes !== 'undefined' && Array.isArray(specialNotes) && specialNotes.length > 0) {
      lines.push('');
      lines.push('*[NOTAS]*');
      specialNotes.forEach(note => {
        const s = String(note ?? '').trim();
        if (s) lines.push(`- ${s}`);
      });
    }

    // ===== Aclaración IVA =====
    lines.push('');
    if (ivaEnabled) {
      lines.push('Precios con IVA incluido.');
    } else {
      lines.push('Precios sin IVA (IVA excluido).');
    }

    // ===== Aclaración combos =====
    // Importante para evitar confusión: los precios internos NO suman al total.
    lines.push(`NOTA: Los valores dentro de "Incluye" son de referencia y *NO* se suman al total.`);

    return lines.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  // ===== Helpers para logo =====
  function loadImage(src){
    return new Promise((resolve,reject)=>{
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = ()=>resolve(img);
      img.onerror = ()=>reject(new Error('No se pudo cargar el logo: '+src));
      img.src = src;
    });
  }
  async function addPdfLogo(d, pageW, right){
    try{
      const src = window.RENAULT_LOGO_URL || 'assets/img/renault_logo.png';
      const img = await loadImage(src);
      // Escalado proporcional ~40px alto
      const targetH = 40;
      const ratio = img.width / img.height || 1;
      const targetW = Math.round(targetH * ratio);
      const x = pageW - right - targetW;
      const y = 45;
      d.addImage(img, 'PNG', x, y, targetW, targetH, undefined, 'FAST');
    }catch(e){
      console.warn(e?.message || e);
    }
  }

  // ====== PDF (desde UI) ======
  async function exportPDF(){
    // Función fallback simple si no hay plantilla
    function fallback(){
      const number = iNumber.value || '00001';
      const linesOut = [
        'Cotización',
        '',
        '# ' + number + '  Total: ' + (lblTotal.textContent || '$0'),
        '',
        'Cliente: ' + (iClientName.value || ''),
        'Vehículo: ' + (iPlate.value || '') + ' - ' + (iBrand.value || '') + ' ' + (iLine.value || ''),
        '',
        'Items:'
      ];
      (window._tempModalReadRows ? window._tempModalReadRows() : readRows()).forEach(r => {
        linesOut.push('- ' + (r.qty || 0) + ' x ' + (r.desc || '') + ' (' + money((r.qty>0?r.qty:1)*(r.price||0)) + ')');
      });
      const txt = linesOut.join('\n');
      const win = window.open('', '_blank');
      if (!win) { alert('No se pudo abrir ventana de impresión'); return; }
      const modalScript = `
        <script>
          (function() {
            function showModal() {
              if (!document.body) {
                setTimeout(showModal, 50);
                return;
              }
              
              const pageSize = 'MEDIA CARTA (5.5" x 8.5")';
              const modal = document.createElement('div');
              modal.id = 'page-size-modal';
              modal.style.cssText = 'position: fixed; inset: 0; z-index: 99999; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.6); backdrop-filter: blur(4px);';
              modal.innerHTML = \`
                <div style="background: linear-gradient(to bottom right, #1e293b, #0f172a); border: 1px solid rgba(148, 163, 184, 0.5); border-radius: 1rem; padding: 2rem; max-width: 28rem; width: 100%; margin: 1rem; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5); transform: scale(0.95); transition: transform 0.2s ease-in-out;">
                  <div style="text-align: center; margin-bottom: 1.5rem;">
                    <div style="display: inline-flex; align-items: center; justify-content: center; width: 4rem; height: 4rem; background: rgba(59, 130, 246, 0.2); border-radius: 9999px; margin-bottom: 1rem;">
                      <svg style="width: 2rem; height: 2rem; color: #60a5fa;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
                      </svg>
                    </div>
                    <h3 style="font-size: 1.5rem; font-weight: 700; color: white; margin-bottom: 0.5rem;">Tamaño de Hoja Requerido</h3>
                  </div>
                  <div style="background: rgba(51, 65, 85, 0.3); border: 1px solid rgba(100, 116, 139, 0.3); border-radius: 0.5rem; padding: 1.5rem; margin-bottom: 1.5rem;">
                    <div style="text-align: center;">
                      <div style="font-size: 1.875rem; font-weight: 700; color: #60a5fa; margin-bottom: 0.5rem;">\${pageSize}</div>
                      <p style="font-size: 0.875rem; color: #cbd5e1; margin-top: 0.5rem;">
                        Asegúrate de configurar tu impresora con este tamaño antes de imprimir.
                      </p>
                    </div>
                  </div>
                  <div style="display: flex; gap: 0.75rem;">
                    <button id="page-size-cancel" style="flex: 1; padding: 0.75rem 1rem; background: rgba(51, 65, 85, 0.5); border: 1px solid rgba(100, 116, 139, 0.5); border-radius: 0.5rem; color: white; font-weight: 600; cursor: pointer; transition: all 0.2s;">
                      Cancelar
                    </button>
                    <button id="page-size-accept" style="flex: 1; padding: 0.75rem 1rem; background: linear-gradient(to right, #2563eb, #1d4ed8); border: none; border-radius: 0.5rem; color: white; font-weight: 600; cursor: pointer; box-shadow: 0 10px 15px -3px rgba(0,0,0,0.1); transition: all 0.2s;">
                      Aceptar
                    </button>
                  </div>
                </div>
              \`;
              document.body.appendChild(modal);
              const modalContent = modal.querySelector('div > div');
              const acceptBtn = document.getElementById('page-size-accept');
              const cancelBtn = document.getElementById('page-size-cancel');
              const closeModal = () => {
                modal.style.opacity = '0';
                if (modalContent) modalContent.style.transform = 'scale(0.95)';
                setTimeout(() => modal.remove(), 200);
              };
              acceptBtn.onclick = () => {
                closeModal();
                setTimeout(() => window.print(), 100);
              };
              cancelBtn.onclick = () => {
                closeModal();
                window.close();
              };
              setTimeout(() => {
                modal.style.opacity = '1';
                if (modalContent) modalContent.style.transform = 'scale(1)';
              }, 10);
            }
            
            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', showModal);
            } else {
              setTimeout(showModal, 100);
            }
          })();
        </script>
      `;
      win.document.write(`<!doctype html><html><head><meta charset='utf-8'>${modalScript}</head><body><pre>${txt}</pre></body></html>`);
      win.document.close(); win.focus();
    }
    
    // Intentar usar plantilla activa (quote) -> abrir ventana/imprimir (igual que en ventas)
    if(API?.templates?.active){
      API.templates.active('quote')
        .then(tpl=>{
          console.log('[exportPDF] Template activo recibido:', {
            hasTemplate: !!tpl,
            hasContentHtml: !!(tpl?.contentHtml),
            contentHtmlLength: tpl?.contentHtml?.length || 0,
            hasContentCss: !!(tpl?.contentCss),
            templateId: tpl?._id,
            templateName: tpl?.name
          });
          if(!tpl || !tpl.contentHtml){ 
            console.warn('[exportPDF] No hay template activo o contentHtml está vacío, usando fallback');
            fallback(); 
            return; 
          }
          console.log('[exportPDF] Usando template guardado:', tpl.name || tpl._id);
          
          // Restaurar variables acortadas antes de enviar al preview
          const restoredHtml = restoreHandlebarsVarsForPreview(tpl.contentHtml);
          
          // Preparar datos de la cotización desde la UI
          // Si hay datos temporales del modal, usarlos; sino usar datos de la UI principal
          const quoteData = window._tempModalQuoteData || {
            number: iNumber.value || '',
            date: iDatetime.value || todayIso(),
            customer: {
              name: iClientName.value || '',
              phone: iClientPhone.value || '',
              email: iClientEmail.value || ''
            },
            vehicle: {
              plate: iPlate.value || '',
              make: iBrand.value || '',
              line: iLine.value || '',
              modelYear: iYear.value || '',
              displacement: iCc.value || ''
            },
            validity: iValidDays.value || '',
            items: (window._tempModalReadRows ? window._tempModalReadRows() : readRows()).map(r => ({
              description: r.desc || '',
              qty: r.qty === null || r.qty === undefined || r.qty === '' ? null : Number(r.qty),
              unitPrice: Number(r.price || 0),
              subtotal: (r.qty > 0 ? r.qty : 1) * (r.price || 0),
              sku: r.sku || '',
              kind: r.type || 'SERVICIO',
              source: r.source || undefined,
              refId: r.refId || undefined,
              comboParent: r.comboParent || undefined
            })),
            totals: {
              total: parseMoney(lblTotal.textContent) || 0
            },
            ivaEnabled: ivaEnabled || false,
            discount: currentDiscount.type && currentDiscount.value > 0 ? {
              type: currentDiscount.type,
              value: currentDiscount.value
            } : null
          };
          
          // Si hay una cotización guardada, usar su ID para obtener datos reales
          const sampleId = currentQuoteId || undefined;
          
          // Log para debugging
          console.log('[exportPDF] Enviando datos al preview:', {
            sampleId: sampleId || 'none',
            quoteDataItemsCount: (quoteData.items || []).length,
            quoteDataItems: (quoteData.items || []).slice(0, 3).map(i => ({ desc: i.description, qty: i.qty, price: i.unitPrice })),
            quoteDataTotal: quoteData.totals?.total,
            hasQuoteData: !!quoteData
          });
          
          // Enviar a endpoint preview con datos de la UI
          return API.templates.preview({ 
            type:'quote', 
            contentHtml: restoredHtml, 
            contentCss: tpl.contentCss || '', 
            sampleId,
            quoteData: quoteData // Siempre pasar quoteData para que se use si los items de la BD están vacíos
          })
          .then(r=>{
            console.log('[exportPDF] ===== PREVIEW RECIBIDO =====');
            console.log('[exportPDF] Has rendered:', !!r.rendered);
            console.log('[exportPDF] Rendered length:', r.rendered?.length || 0);
            
            const win = window.open('', '_blank');
            if(!win){ fallback(); return; }
            const css = r.css ? `<style>${r.css}</style>`:'';
            
            // Función para mostrar modal de tamaño de hoja en la ventana de impresión
            const modalScript = `
              <script>
                (function() {
                  function showModal() {
                    if (!document.body) {
                      setTimeout(showModal, 50);
                      return;
                    }
                    
                    const pageSize = 'CARTA (8.5" x 11")';
                    
                    const modal = document.createElement('div');
                    modal.id = 'page-size-modal';
                    modal.style.cssText = 'position: fixed; inset: 0; z-index: 99999; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.6); backdrop-filter: blur(4px);';
                    modal.innerHTML = \`
                    <div style="background: linear-gradient(to bottom right, #1e293b, #0f172a); border: 1px solid rgba(148, 163, 184, 0.5); border-radius: 1rem; padding: 2rem; max-width: 28rem; width: 100%; margin: 1rem; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5); transform: scale(0.95); transition: transform 0.2s ease-in-out;">
                      <div style="text-align: center; margin-bottom: 1.5rem;">
                        <div style="display: inline-flex; align-items: center; justify-content: center; width: 4rem; height: 4rem; background: rgba(59, 130, 246, 0.2); border-radius: 9999px; margin-bottom: 1rem;">
                          <svg style="width: 2rem; height: 2rem; color: #60a5fa;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
                          </svg>
                        </div>
                        <h3 style="font-size: 1.5rem; font-weight: 700; color: white; margin-bottom: 0.5rem;">Tamaño de Hoja Requerido</h3>
                      </div>
                      <div style="background: rgba(51, 65, 85, 0.3); border: 1px solid rgba(100, 116, 139, 0.3); border-radius: 0.5rem; padding: 1.5rem; margin-bottom: 1.5rem;">
                        <div style="text-align: center;">
                          <div style="font-size: 1.875rem; font-weight: 700; color: #60a5fa; margin-bottom: 0.5rem;">\${pageSize}</div>
                          <p style="font-size: 0.875rem; color: #cbd5e1; margin-top: 0.5rem;">
                            Asegúrate de configurar tu impresora con este tamaño antes de imprimir.
                          </p>
                        </div>
                      </div>
                      <div style="display: flex; gap: 0.75rem;">
                        <button id="page-size-cancel" style="flex: 1; padding: 0.75rem 1rem; background: rgba(51, 65, 85, 0.5); border: 1px solid rgba(100, 116, 139, 0.5); border-radius: 0.5rem; color: white; font-weight: 600; cursor: pointer; transition: all 0.2s;">
                          Cancelar
                        </button>
                        <button id="page-size-accept" style="flex: 1; padding: 0.75rem 1rem; background: linear-gradient(to right, #2563eb, #1d4ed8); border: none; border-radius: 0.5rem; color: white; font-weight: 600; cursor: pointer; box-shadow: 0 10px 15px -3px rgba(0,0,0,0.1); transition: all 0.2s;">
                          Aceptar
                        </button>
                      </div>
                    </div>
                  \`;
                  document.body.appendChild(modal);
                  
                  const modalContent = modal.querySelector('div > div');
                  const acceptBtn = document.getElementById('page-size-accept');
                  const cancelBtn = document.getElementById('page-size-cancel');
                  
                  const closeModal = () => {
                    modal.style.opacity = '0';
                    if (modalContent) {
                      modalContent.style.transform = 'scale(0.95)';
                    }
                    setTimeout(() => {
                      modal.remove();
                    }, 200);
                  };
                  
                  acceptBtn.onclick = () => {
                    closeModal();
                    setTimeout(() => {
                      window.print();
                    }, 100);
                  };
                  
                  cancelBtn.onclick = () => {
                    closeModal();
                    window.close();
                  };
                  
                    // Animación de entrada
                    setTimeout(() => {
                      modal.style.opacity = '1';
                      if (modalContent) {
                        modalContent.style.transform = 'scale(1)';
                      }
                    }, 10);
                  }
                  
                  if (document.readyState === 'loading') {
                    document.addEventListener('DOMContentLoaded', showModal);
                  } else {
                    setTimeout(showModal, 100);
                  }
                })();
              </script>
            `;
            
            win.document.write(`<!doctype html><html><head><meta charset='utf-8'>${css}${modalScript}
              <style>
                /* Estilos base para mejor uso del espacio */
                body {
                  margin: 0;
                  padding: 10mm;
                  font-family: Arial, sans-serif;
                  font-size: 12px;
                  line-height: 1.4;
                  color: #000;
                }
                
                /* Aumentar tamaño de fuente para mejor legibilidad en carta */
                h1, h2, h3 {
                  font-size: 1.5em !important;
                  margin: 0.5em 0 !important;
                }
                
                table {
                  width: 100%;
                  border-collapse: collapse;
                  font-size: 11px;
                }
                
                table:not(.quote-table) th,
                table:not(.quote-table) td {
                  padding: 8px 6px;
                  border: 1px solid #000;
                }
                
                table:not(.quote-table) th {
                  font-weight: bold;
                  background: #f0f0f0;
                }

                table.quote-table {
                  table-layout: fixed !important;
                  width: 100% !important;
                  border-collapse: collapse !important;
                }
                table.quote-table th,
                table.quote-table td {
                  box-sizing: border-box !important;
                  width: auto !important;
                  padding: 2px 4px !important;
                  font-size: 11px !important;
                  overflow-wrap: anywhere;
                }
                
                @page {
                  size: letter;
                  margin: 10mm;
                }
                
                /* Estilos específicos para impresión */
                @media print {
                  body {
                    margin: 0 !important;
                    padding: 8mm !important;
                    font-size: 12px !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                  }
                  
                  table:not(.quote-table) {
                    font-size: 11px !important;
                  }
                  
                  table:not(.quote-table) th,
                  table:not(.quote-table) td {
                    padding: 6px 4px !important;
                  }

                  table.quote-table tr {
                    background: inherit;
                  }
                  
                  .tpl-total-line,
                  .tpl-total-box {
                    position: absolute !important;
                    display: block !important;
                    visibility: visible !important;
                    opacity: 1 !important;
                    page-break-inside: avoid !important;
                    page-break-after: avoid !important;
                  }
                  .tpl-total-box {
                    border: 2px solid #000 !important;
                    background: white !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                    font-size: 14px !important;
                    font-weight: bold !important;
                  }
                  /* Asegurar que las tablas no se corten */
                  table.quote-table,
                  table.remission-table {
                    page-break-inside: auto !important;
                  }
                  table.quote-table tr,
                  table.remission-table tr {
                    page-break-inside: avoid !important;
                  }
                }
              </style>
            </head><body>${r.rendered}</body></html>`);
            win.document.close(); 
            
            // Función para detectar si el contenido cabe en media carta y ajustar tamaño de página
            const detectAndSetPageSize = () => {
              let pageSizeStyle = win.document.getElementById('dynamic-page-size');
              if (!pageSizeStyle) {
                pageSizeStyle = win.document.createElement('style');
                pageSizeStyle.id = 'dynamic-page-size';
                win.document.head.appendChild(pageSizeStyle);
              }
              
              pageSizeStyle.textContent = `
                @page {
                  size: letter;
                  margin: 10mm;
                }
              `;
            };
            
            // Función robusta para ajustar posición del total
            const stabilizeQuoteTable = () => {
              const table = win.document.querySelector('table.quote-table');
              if (!table || table.querySelector('colgroup')) return;
              const group = win.document.createElement('colgroup');
              [46, 16, 19, 19].forEach((width) => {
                const col = win.document.createElement('col');
                col.style.width = width + '%';
                group.appendChild(col);
              });
              table.insertBefore(group, table.firstChild);
            };

            const adjustTotalPosition = () => {
              stabilizeQuoteTable();
              const table = win.document.querySelector('table.quote-table, table.remission-table');
              const totalLine = win.document.querySelector('.tpl-total-line');
              const totalBox = win.document.querySelector('.tpl-total-box');
              
              if (!table) {
                console.log('[exportPDF] Tabla no encontrada aún, reintentando...');
                return false;
              }
              
              if (!totalLine && !totalBox) {
                console.log('[exportPDF] Total no encontrado aún, reintentando...');
                return false;
              }
              
              detectAndSetPageSize();
              
              const tableRect = table.getBoundingClientRect();
              const scrollTop = win.pageYOffset || win.document.documentElement.scrollTop || win.document.body.scrollTop || 0;
              const scrollLeft = win.pageXOffset || win.document.documentElement.scrollLeft || win.document.body.scrollLeft || 0;
              const tableTop = tableRect.top + scrollTop;
              const tableLeft = tableRect.left + scrollLeft;
              const tableWidth = Math.max(
                table.offsetWidth || 0,
                table.scrollWidth || 0,
                tableRect.width || 0,
                table.clientWidth || 0
              );
              const tableHeight = Math.max(
                table.offsetHeight || 0,
                table.scrollHeight || 0,
                tableRect.height || 0,
                table.clientHeight || 0
              );
              // Pegar el total directamente a la tabla (sin espacio)
              const newTop = tableTop + tableHeight;
              
              const body = win.document.body;
              const html = win.document.documentElement;
              const contentHeight = Math.max(
                body.scrollHeight, body.offsetHeight, html.clientHeight, html.scrollHeight, html.offsetHeight
              );
              const mediaCartaMaxHeight = 800;
              const maxTop = contentHeight <= mediaCartaMaxHeight ? 700 : 1100;
              const finalTop = Math.min(newTop, maxTop);
              
              if (totalLine) {
                totalLine.style.top = `${finalTop}px`;
                totalLine.style.left = `${tableLeft}px`;
                totalLine.style.width = `${tableWidth}px`;
                totalLine.style.position = 'absolute';
                totalLine.style.zIndex = '1000';
                totalLine.style.display = 'block';
                totalLine.style.visibility = 'visible';
              }
              if (totalBox) {
                totalBox.style.top = `${finalTop + 1}px`;
                totalBox.style.left = `${tableLeft}px`;
                totalBox.style.width = `${tableWidth}px`;
                totalBox.style.position = 'absolute';
                totalBox.style.zIndex = '1000';
                totalBox.style.display = 'block';
                totalBox.style.visibility = 'visible';
              }
              
              return true;
            };
            
            // Ajustar posición del total dinámicamente después de que se renderice la tabla
            win.addEventListener('DOMContentLoaded', () => {
              setTimeout(() => {
                if (!adjustTotalPosition()) {
                  setTimeout(() => {
                    if (!adjustTotalPosition()) {
                      setTimeout(adjustTotalPosition, 500);
                    }
                  }, 300);
                }
              }, 100);
              
              setTimeout(adjustTotalPosition, 500);
              setTimeout(adjustTotalPosition, 1000);
              setTimeout(adjustTotalPosition, 2000);
            });
            
            win.addEventListener('load', () => {
              setTimeout(adjustTotalPosition, 100);
              setTimeout(adjustTotalPosition, 500);
            });
            
            // CRÍTICO: Ajustar justo antes de imprimir
            win.addEventListener('beforeprint', () => {
              console.log('[exportPDF] Evento beforeprint - ajustando total...');
              adjustTotalPosition();
            });
            
            // El modal ya está en la página de impresión, solo necesitamos ajustar y detectar tamaño
            win.focus();
            
            // Esperar a que se cargue y ajuste todo
            setTimeout(() => {
              adjustTotalPosition();
              
              setTimeout(() => {
                adjustTotalPosition();
                detectAndSetPageSize();
              }, 500);
            }, 1000);
          })
          .catch((err)=>{
            console.error('[exportPDF] Error en preview:', err);
            fallback();
          });
      })
      .catch((err)=>{
        console.error('[exportPDF] Error obteniendo template activo:', err);
        fallback();
      });
    } else {
      fallback();
    }
    
    syncSummaryHeight();
  }

  async function exportPDFFromData(doc){
    const rows = (doc.items || []).map(it => {
      const k = String(it.kind || 'Producto').trim().toUpperCase();
      let kindLabel = 'Producto';
      if (k === 'SERVICIO') kindLabel = 'Servicio';
      else if (k === 'COMBO') kindLabel = 'Combo';
      return [
        kindLabel,
        it.description || '',
        it.qty && it.qty > 0 ? it.qty : 1,
        money(it.unitPrice || 0),
        money(it.subtotal || ((it.qty || 1) * (it.unitPrice || 0)))
      ];
    });
    // Calcular subtotales por tipo (Productos, Servicios, Combos)
    const subP = (doc.items||[]).filter(i=>{
      const k = String(i.kind||'Producto').trim().toUpperCase();
      return k !== 'SERVICIO' && k !== 'COMBO';
    }).reduce((a,i)=>a+(i.subtotal||0),0);
    const subS = (doc.items||[]).filter(i=>{
      const k = String(i.kind||'Producto').trim().toUpperCase();
      return k === 'SERVICIO';
    }).reduce((a,i)=>a+(i.subtotal||0),0);
    const subC = (doc.items||[]).filter(i=>{
      const k = String(i.kind||'Producto').trim().toUpperCase();
      return k === 'COMBO';
    }).reduce((a,i)=>a+(i.subtotal||0),0);
    const subtotal = subP + subS + subC;
    
    // Calcular descuento si existe
    let discountValue = 0;
    if (doc.discount && doc.discount.value > 0) {
      discountValue = doc.discount.value;
    }
    
    const subtotalAfterDiscount = subtotal - discountValue;
    
    // Calcular IVA (19% del subtotal después de descuento)
    let ivaValue = 0;
    if (doc.ivaEnabled) {
      ivaValue = subtotalAfterDiscount * 0.19;
    }
    
    const tot = subtotalAfterDiscount + ivaValue;

  // === DETECCIÓN CORRECTA (UMD) ===
    const jsPDFClass = window.jspdf?.jsPDF;
  if(!jsPDFClass){ alert('No se encontró jsPDF.'); return; }
    const d = new jsPDFClass('p','pt','a4');
  if(typeof d.autoTable!=='function'){ alert('No se encontró AutoTable.'); return; }

  // ====== Márgenes y ancho ======
    const pageW = d.internal.pageSize.getWidth();
    const pageH = d.internal.pageSize.getHeight();
    const left = 60;
    const right = 60;
    const contentW = pageW - left - right;

    // ====== Encabezado (sin recuadro) ======
    const gold = '#d4c389';
    d.setFont('helvetica','bold'); d.setTextColor(gold); d.setFontSize(26);
    d.text('CASA RENAULT H&H', left, 70);

  // Logo Renault (opción B)
    await addPdfLogo(d, pageW, right);

  // Título centrado
    d.setFontSize(18); d.setTextColor('#000'); d.setFont('helvetica','bold');
  d.text('COTIZACIÓN', pageW/2, 140, { align:'center' });

    // ====== Bloque de datos ======
    d.setFont('helvetica','normal'); d.setFontSize(10);
    d.text('CASA RENAULT H&H — Servicio Automotriz', left, 165);
  d.text('Nit: 901717790-7 • Bogotá D.C', left, 179);

    d.text(`Fecha: ${doc.datetime || todayIso()}`, pageW - right, 165, { align:'right' });
  d.text(`Tel: ${doc.customer?.clientPhone || 'XXX XXX XXXX'} • Email: ${doc.customer?.email || 'email.contacto@gmail.com'}`, pageW - right, 179, { align:'right' });

    d.setFont('helvetica','normal');
  d.text(`No. Cotización: ${doc.number || '—'}`, left, 203);
  d.text(`Cliente: ${doc.customer?.name || '—'}`, left, 217);

    const veh = [doc.vehicle?.make, doc.vehicle?.line, doc.vehicle?.modelYear].filter(Boolean).join(' ');
  d.text(`Vehículo: ${veh || '—'}  —  Placa: ${doc.vehicle?.plate || '—'} —`, left, 231);
  d.text(`Cilindraje: ${doc.vehicle?.displacement || '—'} — Kilometraje: ${doc.vehicle?.mileage || '—'}`, left, 245);

    // ====== Marca de agua ======
    const supportsOpacity = !!(d.saveGraphicsState && d.setGState && d.GState);
    if(supportsOpacity){
      d.saveGraphicsState();
      d.setGState(new d.GState({ opacity: 0.06 }));
      d.setFont('helvetica','bold'); d.setFontSize(120); d.setTextColor('#000');
      d.text('RENAULT', pageW/2, 420, { angle:-12, align:'center' });
      d.restoreGraphicsState();
    }else{
      d.setFont('helvetica','bold'); d.setFontSize(110); d.setTextColor(220);
      d.text('RENAULT', pageW/2, 420, { angle:-12, align:'center' });
      d.setTextColor('#000');
    }

    // ====== Tabla ======
    d.autoTable({
      startY: 270,
  head: [['Tipo','Descripción','Cant.','Precio unit.','Subtotal']],
      body: rows,
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 6, lineColor: [180,180,180], lineWidth: 0.25 },
      headStyles: { fillColor: [242,242,242], textColor: 0, lineColor: [150,150,150], lineWidth: 0.4 },
      columnStyles: {
        0: { cellWidth: 90 },
        1: { cellWidth: contentW - (90 + 55 + 95 + 95), valign: 'middle' },
        2: { cellWidth: 55, halign:'right' },
        3: { cellWidth: 95, halign:'right' },
        4: { cellWidth: 95, halign:'right' }
      },
      margin: { left, right }
    });

    // ====== Totales y notas ======
    // Pegar el total directamente a la tabla (sin espacio)
    let y = d.lastAutoTable.finalY + 2;
    
    // Notas especiales
    if (doc.specialNotes && doc.specialNotes.length > 0) {
      d.setFont('helvetica','normal'); d.setFontSize(10);
      doc.specialNotes.forEach(note => {
        d.text(`• ${note}`, left, y);
        y += 12;
      });
      y += 8;
    }
    
    d.setFont('helvetica','italic'); d.setFontSize(10);
    d.text('Valores con iva excluido', left, y); y += 14;
  if(doc.validity) d.text(`Validez: ${doc.validity} días`, left, y);

    // Mostrar descuento si existe (pegado a la tabla)
    let totalY = d.lastAutoTable.finalY + 2;
    if (discountValue > 0) {
      d.setFont('helvetica','normal'); d.setFontSize(10);
      d.text(`Descuento: ${money(discountValue)}`, pageW - right, totalY, { align:'right' });
      totalY += 14;
    }
    
    // Mostrar IVA si está habilitado
    if (doc.ivaEnabled && ivaValue > 0) {
      d.setFont('helvetica','normal'); d.setFontSize(10);
      d.text(`IVA (19%): ${money(ivaValue)}`, pageW - right, totalY, { align:'right' });
      totalY += 14;
    }

    d.setFont('helvetica','bold'); d.setFontSize(11);
    d.text(`TOTAL: ${money(tot)}`, pageW - right, totalY, { align:'right' });

    const footY = (doc.validity ? y + 28 : d.lastAutoTable.finalY + 36);
    d.setFont('helvetica','normal'); d.setFontSize(9);
  d.text('Calle 69º No. 87-39 • Cel: 301 205 9320 • Bogotá D.C • Contacto: HUGO MANRIQUE 311 513 1603', left, footY);

    d.save(`cotizacion_${doc.number || 'sin_numero'}.pdf`);
  }

  // ===== WhatsApp Helper =====
  // Función helper para formatear número de teléfono y abrir WhatsApp
  // Esta función asegura que el número siempre tenga el formato correcto (+57) y que el mensaje aparezca en el chat
  function openWhatsAppWithPhone(phone, text) {
    if (!text || !text.trim()) {
      alert('No hay contenido para enviar por WhatsApp');
      return false;
    }
    
    if (!phone || !phone.trim()) {
      alert('Debes ingresar un número de teléfono');
      return false;
    }
    
    // Limpiar el número (remover espacios, guiones, paréntesis, +, etc.)
    // IMPORTANTE: Remover TODO excepto dígitos
    let cleanPhone = phone.trim().replace(/\D/g, '');
    
    if (!cleanPhone) {
      alert('El número de teléfono no es válido');
      return false;
    }
    
    // Formatear para WhatsApp (agregar código de país 57 si no tiene)
    // CRÍTICO: Siempre agregar 57 si el número tiene 10 dígitos (Colombia)
    // Si ya tiene 57 y 12 dígitos, usar tal cual
    // Si tiene menos de 10 dígitos, es inválido
    if (cleanPhone.length === 10) {
      // Número colombiano sin código de país (10 dígitos), agregar 57
      cleanPhone = '57' + cleanPhone;
    } else if (cleanPhone.length === 12 && cleanPhone.startsWith('57')) {
      // Ya tiene código de país 57 (12 dígitos), usar tal cual
      // No hacer nada
    } else if (cleanPhone.length === 11 && cleanPhone.startsWith('57')) {
      // Tiene 57 pero solo 11 dígitos totales, podría estar incompleto
      // Usar tal cual pero validar
    } else if (cleanPhone.length < 10) {
      alert('El número de teléfono debe tener al menos 10 dígitos');
      return false;
    } else if (cleanPhone.length > 12) {
      // Número muy largo, podría tener código de país diferente
      // Si no empieza con 57, podría ser otro país, usar tal cual
      // Si empieza con 57 pero tiene más de 12 dígitos, podría tener un error
      if (cleanPhone.startsWith('57') && cleanPhone.length > 12) {
        // Truncar a 12 dígitos si es muy largo y empieza con 57
        cleanPhone = cleanPhone.substring(0, 12);
      }
    }
    
    // Validar que el número final tenga el formato correcto
    if (cleanPhone.length < 12 || !cleanPhone.startsWith('57')) {
      // Si después de todo el procesamiento no tiene 12 dígitos o no empieza con 57,
      // intentar agregar 57 si tiene 10 dígitos
      if (cleanPhone.length === 10) {
        cleanPhone = '57' + cleanPhone;
      } else {
        console.warn('[openWhatsAppWithPhone] Número con formato inesperado:', cleanPhone);
      }
    }
    
    // Limpiar el texto (remover espacios al inicio y final)
    const cleanText = text.trim();
    
    // Codificar el mensaje correctamente para WhatsApp
    // encodeURIComponent codifica correctamente todos los caracteres especiales, incluyendo saltos de línea
    // WhatsApp automáticamente convierte %0A a saltos de línea en el mensaje
    const encodedText = encodeURIComponent(cleanText);
    
    // Construir URL de WhatsApp
    // CRÍTICO: wa.me requiere:
    // 1. El número SIN el símbolo + (solo dígitos)
    // 2. El mensaje codificado con encodeURIComponent
    // 3. El formato: https://wa.me/NUMERO?text=MENSAJE_CODIFICADO
    const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodedText}`;
    
    // Log para debugging (solo en desarrollo)
    if (window.DEBUG) {
      console.log('[openWhatsAppWithPhone] Abriendo WhatsApp', {
        phoneOriginal: phone,
        phoneFormatted: cleanPhone,
        textLength: cleanText.length,
        urlLength: whatsappUrl.length,
        url: whatsappUrl.substring(0, 100) + '...'
      });
    }
    
    // Abrir WhatsApp en nueva pestaña
    // Usar window.open para abrir en nueva pestaña/ventana
    window.open(whatsappUrl, '_blank');
    
    return true;
  }
  
  // ===== WhatsApp =====
  function openWhatsApp(){
    const text = previewWA.textContent || '';
    const phone = iClientPhone.value?.trim() || '';
    
    if (openWhatsAppWithPhone(phone, text)) {
      syncSummaryHeight();
    }
  }
  
  // Event listener para el botón de ocultar total (toggle)
  if (hideTotalWA) {
    hideTotalWA.addEventListener('click', () => {
      hideTotalState = !hideTotalState;
      updateHideTotalButton();
      recalcAll();
    });
    // Inicializar estado del botón
    updateHideTotalButton();
  }

  if (copyWaBtn) {
    copyWaBtn.addEventListener('click', async () => {
      const text = previewWA?.textContent || '';
      if (!text.trim()) {
        alert('No hay vista previa para copiar.');
        return;
      }
      try {
        let copied = false;
        if (navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(text);
            copied = true;
          } catch {}
        }
        if (!copied) {
          const area = document.createElement('textarea');
          area.value = text;
          area.setAttribute('readonly', '');
          area.style.position = 'fixed';
          area.style.left = '-9999px';
          document.body.appendChild(area);
          area.select();
          copied = document.execCommand('copy');
          area.remove();
        }
        if (!copied) throw new Error('copy failed');
        const previous = copyWaBtn.textContent;
        copyWaBtn.textContent = 'Copiado';
        setTimeout(() => { copyWaBtn.textContent = previous || 'Copiar'; }, 1500);
      } catch (error) {
        alert('No se pudo copiar la vista previa.');
      }
    });
  }

  // Event listener para el botón toggle de IVA
  if (btnIvaToggle) {
    btnIvaToggle.addEventListener('click', () => {
      ivaEnabled = !ivaEnabled;
      updateIvaButton();
      recalcAll();
    });
    // Inicializar estado del botón
    updateIvaButton();
  }

  function updateIvaButton() {
    if (!btnIvaToggle) return;
    if (ivaEnabled) {
      btnIvaToggle.classList.remove('bg-slate-700/50', 'dark:bg-slate-700/50', 'theme-light:bg-sky-200', 'theme-light:text-slate-700');
      btnIvaToggle.classList.add('bg-gradient-to-r', 'from-green-600', 'to-green-700', 'dark:from-green-600', 'dark:to-green-700', 'theme-light:from-green-500', 'theme-light:to-green-600', 'hover:from-green-700', 'hover:to-green-800', 'dark:hover:from-green-700', 'dark:hover:to-green-800', 'theme-light:hover:from-green-600', 'theme-light:hover:to-green-700', 'text-white', 'shadow-md', 'hover:shadow-lg');
    } else {
      btnIvaToggle.classList.remove('bg-gradient-to-r', 'from-green-600', 'to-green-700', 'dark:from-green-600', 'dark:to-green-700', 'theme-light:from-green-500', 'theme-light:to-green-600', 'hover:from-green-700', 'hover:to-green-800', 'dark:hover:from-green-700', 'dark:hover:to-green-800', 'theme-light:hover:from-green-600', 'theme-light:hover:to-green-700', 'text-white', 'shadow-md', 'hover:shadow-lg');
      btnIvaToggle.classList.add('bg-slate-700/50', 'dark:bg-slate-700/50', 'hover:bg-slate-700', 'dark:hover:bg-slate-700', 'text-white', 'dark:text-white', 'theme-light:bg-sky-200', 'theme-light:text-slate-700', 'theme-light:hover:bg-slate-300', 'theme-light:hover:text-slate-900');
    }
  }
  
  function updateHideTotalButton() {
    if (!hideTotalWA || !hideTotalIcon || !hideTotalText) return;
    if (hideTotalState) {
      hideTotalIcon.textContent = '🚫';
      hideTotalText.textContent = 'Mostrar totales';
      hideTotalWA.classList.remove('from-purple-600', 'to-purple-700', 'dark:from-purple-600', 'dark:to-purple-700', 'theme-light:from-purple-500', 'theme-light:to-purple-600');
      hideTotalWA.classList.add('from-green-600', 'to-green-700', 'dark:from-green-600', 'dark:to-green-700', 'theme-light:from-green-500', 'theme-light:to-green-600');
    } else {
      hideTotalIcon.textContent = '👁️';
      hideTotalText.textContent = 'Ocultar totales';
      hideTotalWA.classList.remove('from-green-600', 'to-green-700', 'dark:from-green-600', 'dark:to-green-700', 'theme-light:from-green-500', 'theme-light:to-green-600');
      hideTotalWA.classList.add('from-purple-600', 'to-purple-700', 'dark:from-purple-600', 'dark:to-purple-700', 'theme-light:from-purple-500', 'theme-light:to-purple-600');
    }
  }

  // ===== Backend (crear / actualizar) =====
  function payloadFromUI(){
    const items=readRows().map(r=>{
      // Usar el tipo del rowData (que viene del select), o el kind si está disponible
      // El tipo viene como 'COMBO', 'PRODUCTO', 'SERVICIO' (mayúsculas)
      // El backend lo normalizará a 'Combo', 'Producto', 'Servicio'
      const itemKind = r.kind || r.type || 'PRODUCTO';
      const base={
        kind: itemKind, // Enviar el tipo tal cual viene del select (COMBO, PRODUCTO, SERVICIO)
        description:r.desc || '',
        qty:r.qty === null || r.qty === undefined || r.qty === '' ? null : Number(r.qty),
        unitPrice:Number(r.price||0)
      };
      
      // Asegurar que description no sea vacío si hay precio o cantidad
      if(!base.description && (base.unitPrice > 0 || (base.qty && base.qty > 0))) {
        base.description = 'Item sin descripción';
      }
      if(r.source){ base.source=r.source; }
      // Asegurar que refId sea un string válido (no "[object Object]")
      if(r.refId && typeof r.refId === 'string' && !r.refId.includes('[object Object]')){
        base.refId = r.refId.trim();
      }
      if(r.sku){ base.sku=r.sku; }
      // Incluir comboParent si existe para identificar items anidados de combos
      if(r.comboParent && typeof r.comboParent === 'string' && !r.comboParent.includes('[object Object]')){
        base.comboParent = r.comboParent.trim();
      }
      return base;
    }).filter(item => {
      // Filtrar solo items completamente vacíos (sin descripción, sin precio, sin cantidad)
      return item.description || item.unitPrice > 0 || (item.qty && item.qty > 0);
    });
    return {
      customer:{ name:iClientName.value||'', phone:iClientPhone.value||'', email:iClientEmail.value||'' },
      vehicle:{ 
        vehicleId: iVehicleId?.value || null,
        plate:iPlate.value||'', 
        make:iBrand.value||'', 
        line:iLine.value||'', 
        modelYear:iYear.value||'', 
        displacement:iCc.value||'', 
        mileage:iMileage.value||'' 
      },
      validity:iValidDays.value||'',
      specialNotes:specialNotes,
      items,
      discount: currentDiscount.type && currentDiscount.value > 0 ? currentDiscount : null,
      ivaEnabled: ivaEnabled
    };
  }

  let saveInProgress = false;
  async function saveToBackend(){
    if (saveInProgress) return;
    try{
      saveInProgress = true;
      if (btnSaveBackend) btnSaveBackend.disabled = true;
      const creating = !currentQuoteId;
      const payload = payloadFromUI();
      
      // Preparar payload para guardar
      
      // Validar que haya al menos un item o datos del cliente
      if (!payload.items || payload.items.length === 0) {
        if (!payload.customer?.name && !payload.vehicle?.plate) {
          alert('⚠️ La cotización está vacía. Agrega al menos un item o datos del cliente/vehículo.');
          saveInProgress = false;
          if (btnSaveBackend) btnSaveBackend.disabled = false;
          return;
        }
      }
      
      let doc;
      if(creating){ doc = await API.quoteCreate(payload); }
      else        { doc = await API.quotePatch(currentQuoteId, payload); }

      // Log para verificar qué se guardó
      console.log('[saveToBackend] Respuesta del backend:', {
        docId: doc?._id,
        itemsCount: doc?.items?.length || 0,
        items: doc?.items,
        customer: doc?.customer,
        vehicle: doc?.vehicle
      });

      if(doc?.number){
        iNumber.value = doc.number;
        iNumberBig.textContent = doc.number;
        if(typeof doc.seq==='number'){ localStorage.setItem(kLast(), String(doc.seq)); }
      }
      currentQuoteId = doc?._id || currentQuoteId;
      toast('Cotización guardada en historial.');
      loadHistory();

      if(creating) resetQuoteForm();
    }catch(e){
      console.error('[saveToBackend] Error:', e);
      alert(e?.message || 'Error guardando la cotización');
    } finally {
      saveInProgress = false;
      if (btnSaveBackend) btnSaveBackend.disabled = false;
    }
  }

  // ===== Historial =====
  function buildQuery(){
    const qs=new URLSearchParams();
    const t=(qhText.value||'').trim(); if(t) qs.set('q',t);
    if(qhFrom.value) qs.set('from',qhFrom.value);
    if(qhTo.value)   qs.set('to',qhTo.value);
    const s=qs.toString(); return s?`?${s}`:'';
  }

  async function loadHistory(){
    try{
      qhList.innerHTML='<div class="p-6 text-center text-slate-400 dark:text-slate-400 theme-light:text-slate-600 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-50 rounded-lg border border-slate-700/30 dark:border-slate-700/30 theme-light:border-slate-300">Cargando...</div>';
      const q = buildQuery();
      let attempt = 0; let lastErr;
      let res;
      while(attempt < 2){
        try {
          attempt++;
          console.debug(`[quotes] fetching /api/v1/quotes${q} (attempt ${attempt})`);
          res = await API.quotesListRaw(q);
          break;
        } catch(e){
          lastErr = e; console.warn('[quotes] attempt failed', e?.message || e);
          if(attempt>=2) throw e;
        }
      }
      const rows = Array.isArray(res) ? res : (res?.items || res?.data || []);
      try { console.debug('[quotes] raw response:', res); } catch {}
      if(res?.metadata){ console.debug('[quotes] metadata:', res.metadata); }
      if(!rows.length){
        if(res?.metadata && res.metadata.total>0){
          qhList.innerHTML=`<div class="p-6 text-center text-slate-400 dark:text-slate-400 theme-light:text-slate-600 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-50 rounded-lg border border-slate-700/30 dark:border-slate-700/30 theme-light:border-slate-300">Sin items en esta página (total ${res.metadata.total}).</div>`;
        } else {
          qhList.innerHTML='<div class="p-6 text-center text-slate-400 dark:text-slate-400 theme-light:text-slate-600 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-50 rounded-lg border border-slate-700/30 dark:border-slate-700/30 theme-light:border-slate-300">No hay cotizaciones aún.</div>';
        }
        return;
      }
      renderHistory(rows);
    }catch(e){
      qhList.innerHTML=`<div class="p-6 text-center text-red-400 dark:text-red-400 theme-light:text-red-600 bg-red-900/20 dark:bg-red-900/20 theme-light:bg-red-50 rounded-lg border border-red-800/50 dark:border-red-800/50 theme-light:border-red-300">Error: ${e?.message || 'No se pudo cargar'}</div>`;
      try { console.error('[quotes] loadHistory error', e); } catch {}
    }
  }

  function renderHistory(rows){
    if(!rows.length){ 
      qhList.innerHTML=`<div class="p-6 text-center text-slate-400 dark:text-slate-400 theme-light:text-slate-600 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-50 rounded-lg border border-slate-700/30 dark:border-slate-700/30 theme-light:border-slate-300">Sin resultados.</div>`; 
      return; 
    }
    qhList.innerHTML='';
    qhList.className = 'space-y-3 custom-scrollbar';
    rows.forEach(d=>{
      const el=document.createElement('div');
      el.className='bg-slate-800/55 dark:bg-slate-800/55 theme-light:bg-white rounded-xl shadow-lg border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-200 p-5 hover:shadow-xl transition-all duration-200';
      const date=d.createdAt?new Date(d.createdAt).toLocaleString():'';
      const vehicleInfo = [d.vehicle?.make,d.vehicle?.line,d.vehicle?.modelYear].filter(Boolean).join(' ')||'—';
      el.innerHTML=`
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div class="flex-1 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <div class="text-xs font-medium text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Cotización</div>
              <div class="text-lg font-bold text-blue-400 dark:text-blue-400 theme-light:text-blue-600">#${(d.number||'').toString().padStart(5,'0')}</div>
              <div class="text-xs text-slate-500 dark:text-slate-500 theme-light:text-slate-500 mt-1">${date}</div>
            </div>
            <div>
              <div class="text-xs font-medium text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Cliente</div>
              <div class="text-sm font-semibold text-white dark:text-white theme-light:text-slate-900">${d.customer?.name||'—'}</div>
              <div class="text-xs text-slate-500 dark:text-slate-500 theme-light:text-slate-500 mt-1">${vehicleInfo}</div>
            </div>
            <div>
              <div class="text-xs font-medium text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Placa</div>
              <div class="text-sm font-medium text-white dark:text-white theme-light:text-slate-900">${d.vehicle?.plate||'—'}</div>
            </div>
            <div>
              <div class="text-xs font-medium text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Total</div>
              <div class="text-lg font-bold text-green-400 dark:text-green-400 theme-light:text-green-600">${money(billableQuoteAmountFromItems(d.items || [], d.discount || null, !!d.ivaEnabled))}</div>
            </div>
          </div>
          <div class="flex flex-wrap gap-2 md:flex-col md:items-end">
            <button data-act="edit" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200 text-sm whitespace-nowrap">Ver/Editar</button>
            <button data-act="wa" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200 text-sm whitespace-nowrap">WhatsApp</button>
            <button data-act="pdf" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200 text-sm whitespace-nowrap">🖨️ Imprimir</button>
            <button data-act="del" class="px-4 py-2 bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-300 dark:text-red-300 hover:text-red-200 dark:hover:text-red-200 font-medium rounded-lg transition-all duration-200 border border-red-600/30 dark:border-red-600/30 theme-light:bg-red-50 theme-light:text-red-600 theme-light:hover:bg-red-100 theme-light:border-red-300 text-sm whitespace-nowrap">Eliminar</button>
          </div>
        </div>`;
      const editBtn = el.querySelector('[data-act="edit"]');
      const waBtn = el.querySelector('[data-act="wa"]');
      const pdfBtn = el.querySelector('[data-act="pdf"]');
      if (editBtn) editBtn.style.background = 'linear-gradient(90deg, #2563eb, #1d4ed8)';
      if (waBtn) waBtn.style.background = 'linear-gradient(90deg, #16a34a, #15803d)';
      if (pdfBtn) pdfBtn.style.background = 'linear-gradient(90deg, #7c3aed, #6d28d9)';
      editBtn?.addEventListener('click',()=>openQuoteModal(d));
      waBtn?.addEventListener('click',()=>openWAFromDoc(d));
      pdfBtn?.addEventListener('click',()=>exportPDFFromDoc(d));
      el.querySelector('[data-act="del"]')?.addEventListener('click',async ()=>{
        if(!confirm('¿Eliminar cotización?')) return;
        try{ await API.quoteDelete(d._id); loadHistory(); }catch(e){ alert(e?.message||'Error al eliminar'); }
      });
      qhList.appendChild(el);
    });
  }

  // ===== Editor en modal (aislado) =====
  function openQuoteModal(doc){
    const root = document.createElement('div');
    root.innerHTML = `
      <div class="bg-slate-800/50 dark:bg-slate-800/50 theme-light:bg-slate-100 rounded-lg border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 p-6 mb-6">
        <div class="mb-4 rounded-xl bg-gradient-to-r from-blue-600/20 via-indigo-600/20 to-violet-600/20 dark:from-blue-600/20 dark:via-indigo-600/20 dark:to-violet-600/20 theme-light:from-blue-100 theme-light:via-indigo-100 theme-light:to-violet-100 border border-blue-400/35 dark:border-blue-400/35 theme-light:border-blue-200 px-4 py-3">
          <h3 class="text-xl font-extrabold text-white dark:text-white theme-light:text-slate-900 flex items-center gap-2"><span aria-hidden="true">📝</span><span>Ver/Editar cotización</span></h3>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <div>
            <label class="block text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">N.º cotización</label>
            <input id="m-number" disabled class="w-full px-3 py-2 bg-slate-700/30 dark:bg-slate-700/30 theme-light:bg-slate-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm cursor-not-allowed" />
          </div>
          <div>
            <label class="block text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">Fecha y hora</label>
            <input id="m-datetime" disabled class="w-full px-3 py-2 bg-slate-700/30 dark:bg-slate-700/30 theme-light:bg-slate-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm cursor-not-allowed" />
          </div>
        </div>
        <div class="mb-4">
          <label class="block text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">Cliente</label>
          <input id="m-client-name" placeholder="Nombre del cliente" class="w-full px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <input id="m-client-phone" placeholder="Teléfono (opcional)" class="px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <input id="m-client-email" placeholder="Correo (opcional)" class="px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <div class="mb-4">
          <input id="m-client-id" placeholder="Identificación (opcional)" class="w-full px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <div class="mb-4">
          <label class="block text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">Placa</label>
          <input id="m-plate" placeholder="ABC123" class="w-full px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <div class="relative mb-4">
          <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1 font-medium">Vehículo (opcional)</label>
          <input id="m-vehicle-search" placeholder="Buscar vehículo (marca, línea, cilindraje)..." class="w-full px-3 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <div id="m-vehicle-dropdown" class="hidden absolute z-[1000] bg-slate-800 dark:bg-slate-800 theme-light:bg-white border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg max-h-[200px] overflow-y-auto mt-1 shadow-lg w-full"></div>
          <input type="hidden" id="m-vehicle-id" />
          <div id="m-vehicle-selected" class="mt-1 text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600"></div>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <input id="m-brand" placeholder="Marca" readonly class="px-3 py-2 bg-slate-700/30 dark:bg-slate-700/30 theme-light:bg-slate-100 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm cursor-not-allowed" />
          <input id="m-line" placeholder="Línea/Modelo" readonly class="px-3 py-2 bg-slate-700/30 dark:bg-slate-700/30 theme-light:bg-slate-100 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm cursor-not-allowed" />
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <input id="m-year" placeholder="Año" class="px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <input id="m-cc" placeholder="Cilindraje" readonly class="px-3 py-2 bg-slate-700/30 dark:bg-slate-700/30 theme-light:bg-slate-100 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm cursor-not-allowed" />
        </div>
        <div id="m-year-warning" class="hidden text-xs text-red-500 dark:text-red-400 theme-light:text-red-600 mt-1 mb-4"></div>
        <div class="mb-4">
          <input id="m-mileage" placeholder="Kilometraje" type="number" min="0" step="1" class="w-full px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <div class="mb-4">
          <label class="block text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">Validez (días, opcional)</label>
          <input id="m-valid-days" type="number" min="0" step="1" placeholder="p. ej. 8" class="w-full px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
      </div>

      <div class="bg-slate-800/50 dark:bg-slate-800/50 theme-light:bg-slate-100 rounded-lg border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 p-6">
        <h3 class="text-xl font-bold text-white dark:text-white theme-light:text-slate-900 mb-4">Ítems</h3>
        <div id="m-rows" class="q-grid-2cols mb-4">
          <div class="tr q-row-card hidden" id="m-row-template" data-template>
            <div>
              <label class="sr-only">Tipo</label>
              <select class="w-full px-2 py-1.5 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded text-white dark:text-white theme-light:text-slate-900 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500">
                <option value="PRODUCTO">Producto</option>
                <option value="SERVICIO">Servicio</option>
                <option value="COMBO">Combo</option>
              </select>
            </div>
            <div>
              <label class="sr-only">Descripción</label>
              <input placeholder="Descripción" class="w-full px-2 py-1.5 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded text-white dark:text-white theme-light:text-slate-900 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500" />
            </div>
            <div class="small">
              <label class="sr-only">Cant.</label>
              <input type="number" min="0" step="1" placeholder="Cant." class="w-full px-2 py-1.5 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded text-white dark:text-white theme-light:text-slate-900 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500" />
            </div>
            <div class="small">
              <label class="sr-only">Precio</label>
              <input type="number" min="0" step="0.01" placeholder="Precio" class="w-full px-2 py-1.5 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded text-white dark:text-white theme-light:text-slate-900 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500" />
            </div>
            <div class="small">
              <label class="sr-only">Subtotal</label>
              <input disabled placeholder="$0" class="w-full px-2 py-1.5 bg-slate-700/30 dark:bg-slate-700/30 theme-light:bg-slate-100 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded text-white dark:text-white theme-light:text-slate-900 text-xs cursor-not-allowed" />
            </div>
            <div class="small">
              <button class="w-full px-3 py-1.5 text-xs bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-400 dark:text-red-400 hover:text-red-300 dark:hover:text-red-300 font-medium rounded transition-all duration-200 border border-red-600/30 dark:border-red-600/30 theme-light:bg-red-50 theme-light:text-red-600 theme-light:hover:bg-red-100 theme-light:border-red-300">Quitar</button>
            </div>
          </div>
        </div>
        <div class="flex flex-wrap gap-3 mb-4">
          <button id="m-add-unified" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200">➕ Agregar</button>
          <button id="m-addRow" class="q-btn-secondary px-4 py-2 font-semibold rounded-lg transition-colors duration-200">+ Agregar línea manual</button>
        </div>
        
        <!-- Panel integrado para agregar items -->
        <div id="m-add-items-panel" class="hidden mb-4 bg-gradient-to-br from-slate-800/80 to-slate-900/80 dark:from-slate-800/80 dark:to-slate-900/80 theme-light:from-slate-100 theme-light:to-slate-50 rounded-xl border-2 border-blue-500/50 dark:border-blue-500/50 theme-light:border-blue-300 shadow-2xl overflow-hidden transition-all duration-300">
          <div class="p-4 border-b border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300">
            <div class="flex justify-between items-center">
              <h4 class="text-lg font-bold text-white dark:text-white theme-light:text-slate-900">Agregar Items</h4>
              <button id="m-close-add-panel" class="w-8 h-8 flex items-center justify-center bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-400 dark:text-red-400 hover:text-red-300 dark:hover:text-red-300 rounded-lg transition-all duration-200 text-xl font-bold">×</button>
            </div>
            <div class="flex gap-2 mt-3">
              <button id="m-add-qr-btn-inline" class="q-main-btn flex-1 px-4 py-3 rounded-lg text-sm font-semibold flex flex-col items-center gap-2 border-none cursor-pointer transition-all duration-200 shadow-lg hover:shadow-xl">
                <span class="text-3xl">📷</span>
                <span>Agregar QR</span>
              </button>
              <button id="m-add-manual-btn-inline" class="q-btn-secondary flex-1 px-4 py-3 rounded-lg text-sm font-semibold flex flex-col items-center gap-2 border-none cursor-pointer transition-all duration-200 shadow-lg hover:shadow-xl">
                <span class="text-3xl">✏️</span>
                <span>Agregar Manual</span>
              </button>
            </div>
          </div>
          <div id="m-add-items-content" class="p-4 max-h-[60vh] overflow-y-auto custom-scrollbar">
            <!-- Contenido dinámico: QR scanner o lista manual -->
          </div>
        </div>
        <div class="bg-slate-900/30 dark:bg-slate-900/30 theme-light:bg-slate-50 rounded-lg p-4 mb-4 space-y-2">
          <div class="flex justify-between text-sm text-white dark:text-white theme-light:text-slate-900">
            <span>Subtotal Productos:</span>
            <strong id="m-subP">$0</strong>
          </div>
          <div class="flex justify-between text-sm text-white dark:text-white theme-light:text-slate-900">
            <span>Subtotal Servicios:</span>
            <strong id="m-subS">$0</strong>
          </div>
          <div id="m-discount-section" class="hidden flex justify-between text-sm text-red-400 dark:text-red-400 theme-light:text-red-600">
            <span>Descuento:</span>
            <strong id="m-discount-amount">$0</strong>
          </div>
          <div class="flex justify-between text-base font-bold text-white dark:text-white theme-light:text-slate-900 border-t border-slate-700/30 dark:border-slate-700/30 theme-light:border-slate-300 pt-2 mt-2">
            <span>Total:</span>
            <strong id="m-total">$0</strong>
          </div>
        </div>
        
        <!-- Botones de descuento -->
        <div class="flex flex-wrap gap-2 mb-4">
          <button id="m-discount-percent" class="px-3 py-1.5 text-xs bg-green-600 dark:bg-green-600 theme-light:bg-green-500 hover:bg-green-700 dark:hover:bg-green-700 theme-light:hover:bg-green-600 text-white font-semibold rounded-lg transition-all duration-200">Descuento %</button>
          <button id="m-discount-fixed" class="px-3 py-1.5 text-xs bg-blue-600 dark:bg-blue-600 theme-light:bg-blue-500 hover:bg-blue-700 dark:hover:bg-blue-700 theme-light:hover:bg-blue-600 text-white font-semibold rounded-lg transition-all duration-200">Descuento $</button>
          <button id="m-discount-clear" class="hidden px-3 py-1.5 text-xs bg-red-600 dark:bg-red-600 theme-light:bg-red-500 hover:bg-red-700 dark:hover:bg-red-700 theme-light:hover:bg-red-600 text-white font-semibold rounded-lg transition-all duration-200">Quitar descuento</button>
        </div>
        <div class="flex flex-wrap gap-3 mb-4">
          <button id="m-save" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200">Guardar cambios</button>
          <button id="m-wa" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200">WhatsApp</button>
          <button id="m-pdf" class="q-main-btn px-4 py-2 font-semibold rounded-lg transition-all duration-200">🖨️ Imprimir PDF</button>
          <button id="m-close" class="q-btn-secondary px-4 py-2 font-semibold rounded-lg transition-colors duration-200">Cerrar</button>
        </div>
        <div class="mb-4">
          <label class="block text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">Vista previa WhatsApp</label>
          <pre id="m-wa-prev" class="w-full min-h-[160px] p-3 bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-xs whitespace-pre-wrap font-mono overflow-auto"></pre>
        </div>
        
        <!-- Sección de notas especiales -->
        <div id="m-special-notes-section" class="mt-4">
          <label class="block text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">Notas especiales</label>
          <div id="m-special-notes-list" class="mb-2"></div>
          <button id="m-add-special-note" class="px-3 py-1.5 text-xs bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white font-semibold rounded-lg transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">+ Agregar nota especial</button>
        </div>
      </div>
    `;

    // ---- refs ----
    const q = (s)=>root.querySelector(s);
    const iNumber   = q('#m-number');
    const iDatetime = q('#m-datetime');
    const iName  = q('#m-client-name');
    const iPhone = q('#m-client-phone');
    const iEmail = q('#m-client-email');
    const iClientId = q('#m-client-id');
    const iPlate = q('#m-plate');
    const iBrand = q('#m-brand');
    const iLine  = q('#m-line');
    const iYear  = q('#m-year');
    const iCc    = q('#m-cc');
    const iValid = q('#m-valid-days');
    const rowsBox = q('#m-rows');
    const rowTpl  = q('#m-row-template');
    const btnAdd  = q('#m-addRow');
    const lblP    = q('#m-subP');
    const lblS    = q('#m-subS');
    const lblT    = q('#m-total');
    const prevWA  = q('#m-wa-prev');
    
    // Notas especiales en modal
    const mSpecialNotesList = q('#m-special-notes-list');
    const mAddSpecialNote = q('#m-add-special-note');
    let modalSpecialNotes = [];
    
    // Función para agregar nota especial en modal
    function addModalSpecialNote() {
      const modal = document.createElement('div');
      modal.className = 'fixed inset-0 z-[10001] flex items-center justify-center p-4 bg-black/60 dark:bg-black/60 theme-light:bg-black/40 backdrop-blur-sm';
      modal.innerHTML = `
        <div class="relative bg-slate-800 dark:bg-slate-800 theme-light:bg-white rounded-2xl shadow-2xl border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300/50 max-w-lg w-full overflow-hidden">
          <div class="p-6">
            <h3 class="text-lg font-semibold text-white dark:text-white theme-light:text-slate-900 mb-4">Agregar Nota Especial</h3>
            <textarea id="modal-special-note-input" placeholder="Escribe tu nota especial aquí..." class="w-full h-24 p-3 mb-4 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"></textarea>
            <div class="flex justify-end gap-2">
              <button id="modal-note-cancel" class="px-4 py-2 bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white font-semibold rounded-lg transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">Cancelar</button>
              <button id="modal-note-add" class="px-4 py-2 bg-gradient-to-r from-green-600 to-green-700 dark:from-green-600 dark:to-green-700 theme-light:from-green-500 theme-light:to-green-600 hover:from-green-700 hover:to-green-800 dark:hover:from-green-700 dark:hover:to-green-800 theme-light:hover:from-green-600 theme-light:hover:to-green-700 text-white font-semibold rounded-lg shadow-md hover:shadow-lg transition-all duration-200">Agregar</button>
            </div>
          </div>
        </div>
      `;
      
      document.body.appendChild(modal);
      
      const input = modal.querySelector('#modal-special-note-input');
      const addBtn = modal.querySelector('#modal-note-add');
      const cancelBtn = modal.querySelector('#modal-note-cancel');
      
      input.focus();
      
      const closeModal = () => {
        modal.remove();
      };
      
      const handleBackdropClick = (e) => {
        if (e.target === modal) closeModal();
      };
      
      addBtn.onclick = () => {
        const note = input.value.trim();
        if (note) {
          modalSpecialNotes.push(note);
          renderModalSpecialNotes();
          recalc();
          closeModal();
        }
      };
      
      cancelBtn.onclick = closeModal;
      
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          addBtn.click();
        } else if (e.key === 'Escape') {
          closeModal();
        }
      });
      
      modal.addEventListener('click', handleBackdropClick);
    }
    
    // Función para eliminar nota especial en modal
    function removeModalSpecialNote(index) {
      if (confirm('¿Eliminar esta nota especial?')) {
        modalSpecialNotes.splice(index, 1);
        renderModalSpecialNotes();
        recalc();
      }
    }
    
    // Función para renderizar notas especiales en modal
    function renderModalSpecialNotes() {
      if (!mSpecialNotesList) return;
      mSpecialNotesList.innerHTML = '';
      modalSpecialNotes.forEach((note, index) => {
        const noteDiv = document.createElement('div');
        noteDiv.className = 'p-3 my-2 bg-slate-800/50 dark:bg-slate-800/50 theme-light:bg-slate-100 rounded-lg flex justify-between items-center gap-3';
        noteDiv.innerHTML = `
          <div class="flex-1 break-words text-white dark:text-white theme-light:text-slate-900">${note}</div>
          <button type="button" onclick="window.removeModalSpecialNote(${index})" class="text-xs px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white border-0 cursor-pointer transition-colors duration-200 whitespace-nowrap">Eliminar</button>
        `;
        mSpecialNotesList.appendChild(noteDiv);
      });
    }
    
    // Exponer función globalmente para los botones onclick
    window.removeModalSpecialNote = removeModalSpecialNote;
    
    // Selector de vehículo en modal
    const mVehicleSearch = q('#m-vehicle-search');
    const mVehicleId = q('#m-vehicle-id');
    const mVehicleDropdown = q('#m-vehicle-dropdown');
    const mVehicleSelected = q('#m-vehicle-selected');
    const mYearWarning = q('#m-year-warning');
    let selectedModalVehicle = null;
    let modalVehicleSearchTimeout = null;
    
    // Elementos de descuento
    const discountSection = q('#m-discount-section');
    const discountAmount = q('#m-discount-amount');
    const btnDiscountPercent = q('#m-discount-percent');
    const btnDiscountFixed = q('#m-discount-fixed');
    const btnDiscountClear = q('#m-discount-clear');
    
    // Variable para almacenar el descuento
    let currentDiscount = { type: null, value: 0 };
    
    // Función para mostrar mensaje de éxito elegante
    function showSuccessMessage(message) {
      const notification = document.createElement('div');
      notification.className = 'fixed top-5 right-5 bg-gradient-to-br from-green-500 to-green-600 text-white px-6 py-4 rounded-xl shadow-lg z-[10001] font-semibold text-sm flex items-center gap-3 animate-[slideInRight_0.3s_ease-out] max-w-[300px]';
      notification.innerHTML = `
        <div class="text-xl">✅</div>
        <div>${message}</div>
      `;
      
      // Agregar animación CSS
      const style = document.createElement('style');
      style.textContent = `
        @keyframes slideInRight {
          from {
            transform: translateX(100%);
            opacity: 0;
          }
          to {
            transform: translateX(0);
            opacity: 1;
          }
        }
      `;
      document.head.appendChild(style);
      
      document.body.appendChild(notification);
      
      // Remover después de 3 segundos
      setTimeout(() => {
        notification.style.animation = 'slideInRight 0.3s ease-out reverse';
        setTimeout(() => {
          notification.remove();
          style.remove();
        }, 300);
      }, 3000);
    }
    
    // Función para abrir modal de descuento elegante
    function openDiscountModal(type) {
      const isPercent = type === 'percent';
      const title = isPercent ? 'Descuento por Porcentaje' : 'Descuento por Monto Fijo';
      const placeholder = isPercent ? 'Ej: 15 para 15%' : 'Ej: 50000';
      const currentValue = currentDiscount.type === type ? currentDiscount.value : '';
      
      const modal = document.createElement('div');
      modal.className = 'fixed inset-0 z-[10001] flex items-center justify-center p-4 bg-black/60 dark:bg-black/60 theme-light:bg-black/40 backdrop-blur-sm';
      modal.innerHTML = `
        <div class="relative bg-slate-800 dark:bg-slate-800 theme-light:bg-white rounded-2xl shadow-2xl border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300/50 max-w-md w-full overflow-hidden text-center">
          <div class="p-6">
            <h3 class="m-0 mb-4 text-lg font-semibold text-white dark:text-white theme-light:text-slate-900">${title}</h3>
            <p class="m-0 mb-4 text-sm text-slate-300 dark:text-slate-300 theme-light:text-slate-600">
              ${isPercent ? 'Ingrese el porcentaje de descuento' : 'Ingrese el monto de descuento'}
            </p>
            <input 
              id="discount-input" 
              type="number" 
              placeholder="${placeholder}"
              value="${currentValue}"
              class="w-full mb-4 text-center text-base p-3 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              min="0"
              ${isPercent ? 'max="100"' : ''}
              step="${isPercent ? '0.01' : '1'}"
            />
            <div class="flex justify-center gap-3">
              <button id="discount-cancel" class="px-4 py-2 bg-slate-600 hover:bg-slate-700 text-white border-0 rounded-lg transition-colors duration-200 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">
                Cancelar
              </button>
              <button id="discount-apply" class="px-4 py-2 ${isPercent ? 'bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800' : 'bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800'} text-white border-0 rounded-lg shadow-md hover:shadow-lg transition-all duration-200 font-semibold theme-light:from-blue-500 theme-light:to-blue-600 theme-light:hover:from-blue-600 theme-light:hover:to-blue-700">
                Aplicar Descuento
              </button>
            </div>
          </div>
        </div>
      `;
      
      document.body.appendChild(modal);
      
      const input = modal.querySelector('#discount-input');
      const applyBtn = modal.querySelector('#discount-apply');
      const cancelBtn = modal.querySelector('#discount-cancel');
      
      input.focus();
      input.select();
      
      const closeModal = () => {
        modal.remove();
      };
      
      const handleBackdropClick = (e) => {
        if (e.target === modal) closeModal();
      };
      
      const applyDiscount = () => {
        const value = parseFloat(input.value);
        if (!isNaN(value) && value > 0) {
          if (isPercent && value > 100) {
            alert('El porcentaje no puede ser mayor a 100%');
            return;
          }
          currentDiscount = { type, value };
          recalc();
          closeModal();
        } else {
          alert('Por favor ingrese un valor válido');
        }
      };
      
      applyBtn.onclick = applyDiscount;
      cancelBtn.onclick = closeModal;
      
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyDiscount();
        } else if (e.key === 'Escape') {
          closeModal();
        }
      });
      
      modal.addEventListener('click', handleBackdropClick);
    }

    function cloneRow(){
      const n = rowTpl.cloneNode(true);
      n.classList.remove('hidden'); n.removeAttribute('id'); n.removeAttribute('data-template');
      n.querySelectorAll('input,select').forEach(el=>{
        el.addEventListener('input',()=>{ updateRowSubtotal(n); recalc(); });
      });
      // Botón de quitar - más específico para evitar conflictos
      const removeBtn = n.querySelector('button');
      if (removeBtn) {
        removeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          n.remove(); 
          recalc();
        });
      }
      return n;
    }
    function addRow(){ rowsBox.appendChild(cloneRow()); }
    function addRowFromData(r){
      const row = cloneRow();
      // Determinar el tipo: usar r.type si está disponible, o inferir desde r.kind
      let itemType = r.type;
      if (!itemType && r.kind) {
        const kindUpper = String(r.kind).toUpperCase();
        if (kindUpper === 'SERVICIO') itemType = 'SERVICIO';
        else if (kindUpper === 'COMBO') itemType = 'COMBO';
        else itemType = 'PRODUCTO';
      }
      // Si tiene comboParent, es un item anidado de combo, asegurar que el tipo sea COMBO
      if (r.comboParent) {
        itemType = 'COMBO';
      }
      row.querySelector('select').value = itemType || 'PRODUCTO';
      row.querySelectorAll('input')[0].value = r.desc  ?? r.description ?? '';
      row.querySelectorAll('input')[1].value = r.qty   ?? '';
      row.querySelectorAll('input')[2].value = r.price ?? r.unitPrice ?? '';
      if(r.source) row.dataset.source = r.source;
      if(r.refId)  row.dataset.refId = r.refId;
      if(r.sku)    row.dataset.sku = r.sku;
      if(r.comboParent) row.dataset.comboParent = r.comboParent;
      updateRowSubtotal(row); rowsBox.appendChild(row);
    }
    function readRows(){
      const rows=[]; 
      if (!rowsBox) {
        console.warn('[readRows modal] rowsBox no encontrado');
        return rows;
      }
      rowsBox.querySelectorAll('.tr:not([data-template]), .q-row-card:not([data-template])').forEach(r=>{
        const type=r.querySelector('select')?.value || 'PRODUCTO';
        const descInput = r.querySelectorAll('input')[0];
        const qtyInput = r.querySelectorAll('input')[1];
        const priceInput = r.querySelectorAll('input')[2];
        const desc = descInput ? descInput.value.trim() : '';
        const qtyRaw = qtyInput ? qtyInput.value : '';
        const qty = qtyRaw === '' || qtyRaw === null || qtyRaw === undefined ? null : Number(qtyRaw);
        const price = priceInput ? Number(priceInput.value||0) : 0;
        // Solo filtrar si realmente está vacío (sin descripción Y sin precio Y sin cantidad)
        if(!desc && !price && (!qty || qty === 0)) return;
        rows.push({
          type,desc,qty,price,
          source:r.dataset.source||undefined,
          refId:r.dataset.refId||undefined,
          sku:r.dataset.sku||undefined,
          comboParent:r.dataset.comboParent||undefined
        });
      }); 
      return rows;
    }
    function updateRowSubtotal(r){
      const qty=Number(r.querySelectorAll('input')[1].value||0);
      const price=Number(r.querySelectorAll('input')[2].value||0);
      const subtotal=(qty>0?qty:1)*(price||0);
      r.querySelectorAll('input')[3].value = money(subtotal);
    }
    function buildWAText() {
      const safe = (v, fallback = '-') => {
        const s = String(v ?? '').trim();
        return s ? s : fallback;
      };
      const upper = (v) => String(v ?? '').trim().toUpperCase();
      const qtyMultiplier = (qty) => {
        const n = Number(qty);
        return Number.isFinite(n) && n > 0 ? n : 1;
      };
      const lineTotal = (row) => qtyMultiplier(row?.qty) * (Number(row?.price || 0) || 0);

      const rows = readRows();

      // --- Combos: children por comboParent ---
      const childrenByParentId = new Map();
      const orphanChildren = [];
      rows.forEach(row => {
        if (!row?.comboParent) return;
        const parentId = String(row.comboParent).trim();
        if (!parentId) return;
        if (!childrenByParentId.has(parentId)) childrenByParentId.set(parentId, []);
        childrenByParentId.get(parentId).push(row);
      });

      // --- Clasificar combos vs items regulares ---
      const comboEntries = [];   // { main, children[] }
      const regularEntries = []; // rows sin comboParent y no combo con hijos

      rows.forEach(row => {
        if (!row) return;
        if (isNestedComboQuoteItem(row)) return;
        const refId = row.refId ? String(row.refId).trim() : '';
        const hasChildren = !!(refId && childrenByParentId.has(refId));
        const isComboByType = upper(row.type) === 'COMBO';
        const isComboByChildren = row.source === 'price' && !!refId && hasChildren;
        if (isComboByType || isComboByChildren) {
          comboEntries.push({ main: row, children: hasChildren ? (childrenByParentId.get(refId) || []) : [] });
        } else {
          regularEntries.push(row);
        }
      });

      // Children huérfanos
      if (childrenByParentId.size > 0) {
        const mainRefIds = new Set(
          rows
            .filter(r => r && !r.comboParent && r.refId)
            .map(r => String(r.refId).trim())
            .filter(Boolean)
        );
        childrenByParentId.forEach((items, parentId) => {
          if (!mainRefIds.has(parentId)) items.forEach(it => orphanChildren.push(it));
        });
      }

      // --- Totales (sin sumar children) ---
      const baseRows = rows.filter(r => r && !isNestedComboQuoteItem(r));
      let subServicios = 0, subProductos = 0, subCombos = 0;
      baseRows.forEach(r => {
        const st = lineTotal(r);
        const t = upper(r.type);
        const refId = r.refId ? String(r.refId).trim() : '';
        const isComboByChildren = r.source === 'price' && !!refId && childrenByParentId.has(refId);
        const isCombo = t === 'COMBO' || isComboByChildren;
        if (isCombo) subCombos += st;
        else if (t === 'SERVICIO') subServicios += st;
        else subProductos += st;
      });
      const subtotal = subProductos + subServicios + subCombos;

      // Calcular descuento (modal)
      let discountValue = 0;
      if (currentDiscount.type === 'percent' && currentDiscount.value > 0) {
        discountValue = (subtotal * currentDiscount.value) / 100;
      } else if (currentDiscount.type === 'fixed' && currentDiscount.value > 0) {
        discountValue = currentDiscount.value;
      }
      const total = subtotal - discountValue;

      // --- Encabezado ---
      const lines = [];
      const veh = [iBrand?.value, iLine?.value, iYear?.value].map(s => String(s ?? '').trim()).filter(Boolean).join(' ') || '—';
      const validezDias = String(iValid?.value ?? '').trim();

      // Indicadores ASCII - compatibilidad máxima (sin emojis)
      lines.push(`*[COTIZACION ${safe(iNumber?.value)}]*`);
      if (String(iDatetime?.value || '').trim()) lines.push(`Fecha: ${String(iDatetime.value).trim()}`);
      lines.push(`Cliente: *${safe(iName?.value)}*`);
      lines.push(`Vehículo: ${veh}`);
      lines.push(`Placa: *${safe(iPlate?.value)}* | Cilindraje: ${safe(iCc?.value)} | Km: ${safe(iMileage?.value)}`);
      if (validezDias) lines.push(`Validez: ${validezDias} día(s)`);

      // --- Detalle ---
      lines.push('');
      lines.push('--------------------');
      lines.push('*[DETALLE]*');

      if (comboEntries.length > 0) {
        lines.push('');
        lines.push('*[COMBOS]*');
        comboEntries.forEach((entry, idx) => {
          const main = entry.main || {};
          const q = qtyMultiplier(main.qty);
          const st = lineTotal(main);
          const qtySuffix = (main.qty && Number(main.qty) > 0) ? ` x${q}` : '';
          lines.push(`${idx + 1}) *${safe(main.desc, 'Combo')}${qtySuffix}*  =>  *${money(st)}*`);
          const children = Array.isArray(entry.children) ? entry.children : [];
          if (children.length > 0) {
            lines.push('   Incluye:');
            children.forEach(ch => {
              const chQ = qtyMultiplier(ch.qty);
              const chQtySuffix = (ch.qty && Number(ch.qty) > 0) ? ` x${chQ}` : '';
              const chSt = lineTotal(ch);
              const chPrice = chSt > 0 ? ` (${money(chSt)})` : '';
              lines.push(`   - ${safe(ch.desc, 'Item')}${chQtySuffix}${chPrice}`);
            });
          }
        });
      }

      const services = regularEntries.filter(r => upper(r?.type) === 'SERVICIO');
      const products = regularEntries.filter(r => upper(r?.type) !== 'SERVICIO');

      if (services.length > 0) {
        lines.push('');
        lines.push('*[SERVICIOS]*');
        services.forEach(r => {
          const q = qtyMultiplier(r.qty);
          const st = lineTotal(r);
          const qtySuffix = (r.qty && Number(r.qty) > 0) ? ` x${q}` : '';
          lines.push(`- ${safe(r.desc, 'Servicio')}${qtySuffix}  =>  *${money(st)}*`);
        });
      }

      if (products.length > 0) {
        lines.push('');
        lines.push('*PRODUCTOS*');
        products.forEach(r => {
          const q = qtyMultiplier(r.qty);
          const st = lineTotal(r);
          const qtySuffix = (r.qty && Number(r.qty) > 0) ? ` x${q}` : '';
          lines.push(`- ${safe(r.desc, 'Producto')}${qtySuffix}  =>  *${money(st)}*`);
        });
      }

      if (orphanChildren.length > 0) {
        lines.push('');
        lines.push('*DETALLE ADICIONAL (REFERENCIA)*');
        orphanChildren.forEach(ch => {
          const chQ = qtyMultiplier(ch.qty);
          const chQtySuffix = (ch.qty && Number(ch.qty) > 0) ? ` x${chQ}` : '';
          const chSt = lineTotal(ch);
          const chPrice = chSt > 0 ? ` (${money(chSt)})` : '';
          lines.push(`- ${safe(ch.desc, 'Item')}${chQtySuffix}${chPrice}`);
        });
      }

      // --- Resumen ---
      lines.push('');
      lines.push('--------------------');
      lines.push('*[RESUMEN]*');
      lines.push(`Subtotal productos: ${money(subProductos)}`);
      lines.push(`Subtotal servicios: ${money(subServicios)}`);
      if (subCombos > 0) lines.push(`Subtotal combos: ${money(subCombos)}`);
      if (discountValue > 0) lines.push(`Descuento: -${money(discountValue)}`);
      lines.push(`*TOTAL: ${money(total)}*`);

      // --- Notas especiales (modal) ---
      if (Array.isArray(modalSpecialNotes) && modalSpecialNotes.length > 0) {
        lines.push('');
        lines.push('*[NOTAS]*');
        modalSpecialNotes.forEach(note => {
          const s = String(note ?? '').trim();
          if (s) lines.push(`- ${s}`);
        });
      }

      // --- IVA y aclaración combos (modal no usa IVA por diseño) ---
      lines.push('');
      lines.push('Precios sin IVA (IVA excluido).');
      lines.push(`NOTA: Los valores dentro de "Incluye" son de referencia y *NO* se suman al total.`);

      return lines.join('\n').replace(/\n{3,}/g, '\n\n');
    }
    function recalc(){
      const rows=readRows(); 
      console.log('[recalc modal] Rows leídos:', rows.length, rows);
      let subP=0, subS=0;
      rows.forEach(({type,qty,price,comboParent,sku})=>{
        // No sumar ítems internos de combo (solo referencia en "Incluye")
        if (isNestedComboQuoteItem({ comboParent, sku })) return;
        const q=qty>0?qty:1; const st=q*(price||0);
        if((type||'PRODUCTO')==='PRODUCTO') subP+=st; else subS+=st;
      });
      const subtotal=subP+subS;
      
      // Calcular descuento
      let discountValue = 0;
      if (currentDiscount.type === 'percent' && currentDiscount.value > 0) {
        discountValue = (subtotal * currentDiscount.value) / 100;
      } else if (currentDiscount.type === 'fixed' && currentDiscount.value > 0) {
        discountValue = currentDiscount.value;
      }
      
      const total = subtotal - discountValue;
      
      if (lblP) lblP.textContent=money(subP);
      if (lblS) lblS.textContent=money(subS);
      
      // Mostrar/ocultar sección de descuento
      if (discountSection) {
        if (discountValue > 0) {
          discountSection.style.display = 'block';
          if (discountAmount) discountAmount.textContent = money(discountValue);
          if (btnDiscountClear) btnDiscountClear.style.display = 'inline-block';
        } else {
          discountSection.style.display = 'none';
          if (btnDiscountClear) btnDiscountClear.style.display = 'none';
        }
      }
      
      if (lblT) lblT.textContent=money(total);
      if (prevWA) prevWA.textContent = buildWAText();
    }

    // ---- cargar datos ----
    // Asegurar que el número se muestre correctamente (usar el número del documento si existe, sino usar el siguiente)
    if (doc?.number) {
      // Si el número viene como string, usarlo directamente; si viene como número, formatearlo
      const numStr = typeof doc.number === 'string' ? doc.number : String(doc.number);
      iNumber.value = numStr.padStart(5, '0');
    } else {
      // Si no hay número, usar el siguiente número disponible
      iNumber.value = nextNumber();
    }
    iDatetime.value = doc?.createdAt ? new Date(doc.createdAt).toLocaleString() : todayIso();
    iName.value  = doc?.customer?.name  || '';
    iPhone.value = doc?.customer?.phone || '';
    iEmail.value = doc?.customer?.email || '';
    if (iClientId) iClientId.value = doc?.customer?.idNumber || '';
    iPlate.value = doc?.vehicle?.plate || '';
    iBrand.value = doc?.vehicle?.make || '';
    iLine.value  = doc?.vehicle?.line || '';
    iYear.value  = doc?.vehicle?.modelYear || '';
    iCc.value    = doc?.vehicle?.displacement || '';
    iMileage.value = doc?.vehicle?.mileage || '';
    iValid.value = doc?.validity || '';
    
    // Cargar vehículo si existe vehicleId en el modal
    if (doc?.vehicle?.vehicleId && mVehicleId) {
      mVehicleId.value = doc.vehicle.vehicleId;
      API.vehicles.get(doc.vehicle.vehicleId).then(vehicle => {
        if (vehicle) {
          selectedModalVehicle = vehicle;
          if (mVehicleSearch) mVehicleSearch.value = `${vehicle.make} ${vehicle.line} ${vehicle.displacement}`;
          if (mVehicleSelected) {
            mVehicleSelected.innerHTML = `
              <span class="text-green-500 dark:text-green-400 theme-light:text-green-600">✓</span> 
              <strong class="text-white dark:text-white theme-light:text-slate-900">${vehicle.make} ${vehicle.line}</strong> - Cilindraje: ${vehicle.displacement}${vehicle.modelYear ? ` | Modelo: ${vehicle.modelYear}` : ''}
            `;
          }
          if (iBrand) iBrand.value = vehicle.make || '';
          if (iLine) iLine.value = vehicle.line || '';
          if (iCc) iCc.value = vehicle.displacement || '';
        }
      }).catch(() => {});
    } else if (doc?.vehicle?.make && doc?.vehicle?.line && doc?.vehicle?.displacement) {
      // Si no tiene vehicleId pero tiene datos, buscar
      API.vehicles.search({ 
        q: `${doc.vehicle.make} ${doc.vehicle.line} ${doc.vehicle.displacement}`, 
        limit: 1 
      }).then(result => {
        if (result?.items?.length > 0) {
          const vehicle = result.items[0];
          selectedModalVehicle = vehicle;
          if (mVehicleId) mVehicleId.value = vehicle._id;
          if (mVehicleSearch) mVehicleSearch.value = `${vehicle.make} ${vehicle.line} ${vehicle.displacement}`;
          if (mVehicleSelected) {
            mVehicleSelected.innerHTML = `
              <span class="text-green-500 dark:text-green-400 theme-light:text-green-600">✓</span> 
              <strong class="text-white dark:text-white theme-light:text-slate-900">${vehicle.make} ${vehicle.line}</strong> - Cilindraje: ${vehicle.displacement}${vehicle.modelYear ? ` | Modelo: ${vehicle.modelYear}` : ''}
            `;
          }
        }
      }).catch(() => {});
    }
    
    // Búsqueda de vehículos para modal
    async function searchVehiclesForModal(query) {
      if (!query || query.trim().length < 1) {
        if (mVehicleDropdown) mVehicleDropdown.style.display = 'none';
        return;
      }
      try {
        const r = await API.vehicles.search({ q: query.trim(), limit: 30 });
        const vehicles = Array.isArray(r?.items) ? r.items : [];
        if (!mVehicleDropdown) return;
        if (vehicles.length === 0) {
          mVehicleDropdown.innerHTML = '<div class="p-3 text-center text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">No se encontraron vehículos</div>';
          mVehicleDropdown.style.display = 'block';
          return;
        }
        mVehicleDropdown.replaceChildren(...vehicles.map(v => {
          const div = document.createElement('div');
          div.className = 'p-2 px-3 cursor-pointer border-b border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 hover:bg-slate-700/20 dark:hover:bg-slate-700/20 theme-light:hover:bg-slate-50 transition-colors';
          div.innerHTML = `
            <div class="font-semibold text-white dark:text-white theme-light:text-slate-900">${v.make} ${v.line}</div>
            <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Cilindraje: ${v.displacement}${v.modelYear ? ` | Modelo: ${v.modelYear}` : ''}</div>
          `;
          div.addEventListener('click', () => {
            selectedModalVehicle = v;
            if (mVehicleId) mVehicleId.value = v._id;
            if (mVehicleSearch) mVehicleSearch.value = `${v.make} ${v.line} ${v.displacement}`;
            if (mVehicleSelected) {
              mVehicleSelected.innerHTML = `
                <span class="text-green-500 dark:text-green-400 theme-light:text-green-600">✓</span> 
                <strong class="text-white dark:text-white theme-light:text-slate-900">${v.make} ${v.line}</strong> - Cilindraje: ${v.displacement}${v.modelYear ? ` | Modelo: ${v.modelYear}` : ''}
              `;
            }
            if (mVehicleDropdown) mVehicleDropdown.style.display = 'none';
            if (iBrand) iBrand.value = v.make || '';
            if (iLine) iLine.value = v.line || '';
            if (iCc) iCc.value = v.displacement || '';
            // Validar año si ya está ingresado
            if (iYear && iYear.value) {
              validateModalYear();
            }
          });
          div.addEventListener('mouseenter', () => {
            div.classList.add('bg-slate-700/20', 'dark:bg-slate-700/20', 'theme-light:bg-slate-50');
          });
          div.addEventListener('mouseleave', () => {
            div.classList.remove('bg-slate-700/20', 'dark:bg-slate-700/20', 'theme-light:bg-slate-50');
          });
          return div;
        }));
        mVehicleDropdown.style.display = 'block';
      } catch (err) {
        console.error('Error al buscar vehículos:', err);
      }
    }
    
    // Validar año contra rango del vehículo en modal
    async function validateModalYear() {
      if (!selectedModalVehicle || !iYear || !iYear.value) {
        if (mYearWarning) mYearWarning.style.display = 'none';
        return;
      }
      const yearNum = Number(iYear.value);
      if (!Number.isFinite(yearNum)) {
        if (mYearWarning) mYearWarning.style.display = 'none';
        return;
      }
      try {
        const validation = await API.vehicles.validateYear(selectedModalVehicle._id, yearNum);
        if (!validation.valid) {
          if (mYearWarning) {
            mYearWarning.textContent = validation.message || 'Año fuera de rango';
            mYearWarning.style.display = 'block';
          }
        } else {
          if (mYearWarning) mYearWarning.style.display = 'none';
        }
      } catch (err) {
        console.error('Error al validar año:', err);
      }
    }
    
    // Event listeners para selector de vehículo en modal
    if (mVehicleSearch) {
      mVehicleSearch.addEventListener('input', (e) => {
        clearTimeout(modalVehicleSearchTimeout);
        const query = e.target.value.trim();
        if (query.length >= 1) {
          modalVehicleSearchTimeout = setTimeout(() => {
            searchVehiclesForModal(query);
          }, 150);
        } else {
          if (mVehicleDropdown) mVehicleDropdown.style.display = 'none';
        }
      });
      mVehicleSearch.addEventListener('focus', () => {
        if (mVehicleSearch.value.trim().length >= 1) {
          searchVehiclesForModal(mVehicleSearch.value.trim());
        }
      });
    }
    
    if (iYear) {
      iYear.addEventListener('input', () => {
        if (selectedModalVehicle) {
          validateModalYear();
        }
      });
    }
    
    // Cerrar dropdown al hacer click fuera
    const modalClickHandler = (e) => {
      if (mVehicleSearch && !mVehicleSearch.contains(e.target) && mVehicleDropdown && !mVehicleDropdown.contains(e.target)) {
        if (mVehicleDropdown) mVehicleDropdown.style.display = 'none';
      }
    };
    document.addEventListener('click', modalClickHandler);
    
    // Limpiar listener al cerrar modal
    q('#m-close')?.addEventListener('click', () => {
      document.removeEventListener('click', modalClickHandler);
    });
    
    // Cargar descuento si existe
    if (doc?.discount && doc.discount.value > 0) {
      currentDiscount = {
        type: doc.discount.type,
        value: doc.discount.value
      };
    } else {
      currentDiscount = { type: null, value: 0 };
    }
    
    // Cargar notas especiales
    modalSpecialNotes = doc?.specialNotes ? [...doc.specialNotes] : [];
    renderModalSpecialNotes();
    
    rowsBox.innerHTML='';
    (doc?.items||[]).forEach(it=>{
      const k=String(it.kind||'Producto').trim().toUpperCase();
      let itemType = 'PRODUCTO';
      if (k === 'SERVICIO') itemType = 'SERVICIO';
      else if (k === 'COMBO') itemType = 'COMBO';
      const refId = it.refId ? String(it.refId) : undefined;
      const comboParent = it.comboParent ? String(it.comboParent) : undefined;
      addRowFromData({ type: itemType, desc:it.description||'', qty:it.qty??'', price:it.unitPrice||0, source:it.source, refId, sku:it.sku, comboParent });
    });
    if(!(doc?.items||[]).length) addRow();
    recalc();

    // ---- acciones ----
    btnAdd?.addEventListener('click',()=>{ addRow(); recalc(); });
    
    // Panel integrado para agregar items
    const addItemsPanel = q('#m-add-items-panel');
    const addItemsContent = q('#m-add-items-content');
    const closeAddPanel = q('#m-close-add-panel');
    const btnAddQRInline = q('#m-add-qr-btn-inline');
    const btnAddManualInline = q('#m-add-manual-btn-inline');
    
    // Guardar contexto del modal para usar en las funciones de agregar
    window._modalQuoteContext = {
      rowsBox,
      cloneRow,
      updateRowSubtotal,
      recalc,
      vehicleId: mVehicleId?.value || null
    };
    
    // Botón agregar unificado (QR/Manual) - ahora muestra panel integrado
    const btnAddUnified = q('#m-add-unified');
    if (btnAddUnified) {
      btnAddUnified.addEventListener('click', () => {
        // Mostrar panel integrado
        if (addItemsPanel) {
          addItemsPanel.classList.remove('hidden');
          // Limpiar contenido previo
          if (addItemsContent) {
            addItemsContent.innerHTML = '<div class="text-center py-8 text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Selecciona una opción para agregar items</div>';
          }
        }
      });
    }
    
    // Cerrar panel de agregar items
    if (closeAddPanel) {
      closeAddPanel.addEventListener('click', () => {
        if (addItemsPanel) {
          addItemsPanel.classList.add('hidden');
          if (addItemsContent) {
            addItemsContent.innerHTML = '';
          }
        }
      });
    }
    
    // Botón QR inline
    if (btnAddQRInline) {
      btnAddQRInline.addEventListener('click', () => {
        renderQRScannerInline(addItemsContent);
      });
    }
    
    // Botón Manual inline
    if (btnAddManualInline) {
      btnAddManualInline.addEventListener('click', () => {
        renderManualViewInline(addItemsContent, mVehicleId?.value || null);
      });
    }
    
    // Notas especiales
    if (mAddSpecialNote) {
      mAddSpecialNote.addEventListener('click', addModalSpecialNote);
    }
    
    q('#m-close')?.addEventListener('click',()=> {
      // Limpiar contexto del modal
      if (window._modalQuoteContext) {
        delete window._modalQuoteContext;
      }
      closeModal();
    });
    
    // Event listeners para descuentos
    btnDiscountPercent?.addEventListener('click', () => {
      openDiscountModal('percent');
    });
    
    btnDiscountFixed?.addEventListener('click', () => {
      openDiscountModal('fixed');
    });
    
    btnDiscountClear?.addEventListener('click', () => {
      currentDiscount = { type: null, value: 0 };
      recalc();
    });
    q('#m-wa')?.addEventListener('click',()=>{
      const text = buildWAText(); 
      if(!text.trim()) return;
      
      // Obtener número del cliente si está disponible
      const clientPhone = (iClientPhone?.value || '').trim();
      if (clientPhone) {
        openWhatsAppWithPhone(clientPhone, text);
      } else {
        // Si no hay teléfono, abrir WhatsApp sin número (solo con el mensaje)
        const encodedText = encodeURIComponent(text.trim());
        window.open(`https://wa.me/?text=${encodedText}`, '_blank');
      }
    });
    q('#m-pdf')?.addEventListener('click', async ()=>{
      try {
        // Preparar datos del modal para impresión
        const modalRows = readRows();
        const modalQuoteData = {
          number: iNumber.value || '',
          date: iDatetime.value || todayIso(),
          customer: {
            name: iName.value || '',
            phone: iPhone.value || '',
            email: iEmail.value || ''
          },
          vehicle: {
            plate: iPlate.value || '',
            make: iBrand.value || '',
            line: iLine.value || '',
            modelYear: iYear.value || '',
            displacement: iCc.value || ''
          },
          validity: iValid.value || '',
          items: modalRows.map(r => ({
            description: r.desc || '',
            qty: r.qty === null || r.qty === undefined || r.qty === '' ? null : Number(r.qty),
            unitPrice: Number(r.price || 0),
            subtotal: (r.qty > 0 ? r.qty : 1) * (r.price || 0),
            sku: r.sku || '',
            kind: r.type || 'SERVICIO',
            source: r.source || undefined,
            refId: r.refId || undefined,
            comboParent: r.comboParent || undefined
          })),
          totals: {
            total: parseMoney(lblT?.textContent) || 0
          },
          ivaEnabled: false,
          discount: currentDiscount.type && currentDiscount.value > 0 ? {
            type: currentDiscount.type,
            value: currentDiscount.value
          } : null
        };
        
        // Guardar contexto temporal para que exportPDF use los datos del modal
        const originalReadRows = window._tempModalReadRows;
        const originalQuoteData = window._tempModalQuoteData;
        const originalCurrentQuoteId = currentQuoteId;
        
        window._tempModalReadRows = () => modalRows;
        window._tempModalQuoteData = modalQuoteData;
        currentQuoteId = doc?._id || null;
        
        try {
          await exportPDF();
        } finally {
          // Restaurar contexto original
          if (originalReadRows !== undefined) {
            window._tempModalReadRows = originalReadRows;
          } else {
            delete window._tempModalReadRows;
          }
          if (originalQuoteData !== undefined) {
            window._tempModalQuoteData = originalQuoteData;
          } else {
            delete window._tempModalQuoteData;
          }
          currentQuoteId = originalCurrentQuoteId;
        }
      } catch(e) {
        alert(e?.message||'Error generando PDF');
      }
    });
    let modalSaveInProgress = false;
    q('#m-save')?.addEventListener('click', async ()=>{
      if (modalSaveInProgress) return;
      const saveBtn = q('#m-save');
      try{
        modalSaveInProgress = true;
        if (saveBtn) saveBtn.disabled = true;
        const rows=readRows();
        
        // Calcular descuento para guardar
        let discountValue = 0;
        const subtotal = rows.reduce((sum, r) => {
          if (r?.comboParent) return sum;
          return sum + ((r.qty>0?r.qty:1)*(r.price||0));
        }, 0);
        if (currentDiscount.type === 'percent' && currentDiscount.value > 0) {
          discountValue = (subtotal * currentDiscount.value) / 100;
        } else if (currentDiscount.type === 'fixed' && currentDiscount.value > 0) {
          discountValue = currentDiscount.value;
        }
        
        const payload = {
          customer:{ 
            name:iName.value||'', 
            phone:iPhone.value||'', 
            email:iEmail.value||'',
            idNumber: iClientId?.value || ''
          },
          vehicle:{ 
        vehicleId: mVehicleId?.value || null,
        plate:iPlate.value||'', 
        make:iBrand.value||'', 
        line:iLine.value||'',
        modelYear:iYear.value||'', 
        displacement:iCc.value||'', 
        mileage:iMileage.value||'' 
      },
          validity:iValid.value||'',
          specialNotes: modalSpecialNotes,
          discount: discountValue > 0 ? { 
            type: currentDiscount.type, 
            value: currentDiscount.value, 
            amount: discountValue 
          } : null,
          items: rows.map(r=>{
            const base={ 
              kind:r.type || 'PRODUCTO', 
              description:r.desc || '', 
              qty:r.qty === null || r.qty === undefined || r.qty === '' ? null : Number(r.qty),
              unitPrice:Number(r.price||0) 
            };
            // Asegurar que description no sea vacío si hay precio o cantidad
            if(!base.description && (base.unitPrice > 0 || (base.qty && base.qty > 0))) {
              base.description = 'Item sin descripción';
            }
            if(r.source) base.source=r.source;
            // Asegurar que refId sea un string válido (no "[object Object]")
            if(r.refId && typeof r.refId === 'string' && !r.refId.includes('[object Object]')){
              base.refId = r.refId.trim();
            }
            if(r.sku) base.sku=r.sku;
            // Incluir comboParent si existe (para items anidados de combos)
            if(r.comboParent) {
              base.comboParent = String(r.comboParent).trim();
            }
            return base;
          }).filter(item => {
            // Filtrar solo items completamente vacíos
            return item.description || item.unitPrice > 0 || (item.qty && item.qty > 0);
          })
        };
        const updatedDoc = await API.quotePatch(doc._id, payload);
        
        // Actualizar el número si el backend lo devuelve
        if (updatedDoc?.number) {
          const numStr = typeof updatedDoc.number === 'string' ? updatedDoc.number : String(updatedDoc.number);
          iNumber.value = numStr.padStart(5, '0');
        }
        
        // Mostrar mensaje de confirmación elegante
        showSuccessMessage('Cotización actualizada correctamente');
        
        // Cerrar modal después de un breve delay
        setTimeout(() => {
          closeModal();
          loadHistory();
        }, 1500);
      }catch(e){ 
        alert(e?.message||'No se pudo guardar'); 
      } finally {
        modalSaveInProgress = false;
        if (saveBtn) saveBtn.disabled = false;
      }
    });

    // Aplicar clase CSS para modal más ancho
    const modal = document.getElementById('modal');
    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) {
      modalContent.classList.add('quote-edit-modal');
    }
    
    openModal(root);
  }

  function setUIFromQuote(d){
    currentQuoteId = d?._id || null;
    // Asegurar que el número se muestre correctamente
    if (d?.number) {
      const numStr = typeof d.number === 'string' ? d.number : String(d.number);
      iNumber.value = numStr.padStart(5, '0');
    } else {
      iNumber.value = nextNumber();
    }
    iNumberBig.textContent = iNumber.value;
    // Usar formato ISO para compatibilidad con exportPDF
    if (d?.createdAt) {
      const date = new Date(d.createdAt);
      iDatetime.value = date.toISOString().slice(0, 16);
    } else {
      iDatetime.value = todayIso();
    }

    iClientName.value  = d?.customer?.name  || '';
    iClientPhone.value = d?.customer?.phone || '';
    iClientEmail.value = d?.customer?.email || '';

    iPlate.value = d?.vehicle?.plate || '';
    iBrand.value = d?.vehicle?.make || '';
    iLine.value  = d?.vehicle?.line || '';
    iYear.value  = d?.vehicle?.modelYear || '';
    iCc.value    = d?.vehicle?.displacement || '';
    iMileage.value = d?.vehicle?.mileage || '';

    iValidDays.value = d?.validity || '';
    
    // Cargar notas especiales
    specialNotes = d?.specialNotes || [];
    renderSpecialNotes();
    
    // Cargar descuento
    currentDiscount = d?.discount || { type: null, value: 0 };
    
    // Cargar estado de IVA
    ivaEnabled = d?.ivaEnabled || false;
    updateIvaButton();

    clearRows();
    (d?.items||[]).forEach(it=>{
      const k=String(it.kind||'Producto').trim().toUpperCase();
  // Heurística legacy: si es PRODUCTO y tiene refId o sku de item y no trae source, asumir inventory
      let source = it.source;
      if(!source && k==='PRODUCTO' && (it.refId || it.sku)) source='inventory';
      // Determinar el tipo correcto
      let itemType = 'PRODUCTO';
      if (k === 'SERVICIO') itemType = 'SERVICIO';
      else if (k === 'COMBO') itemType = 'COMBO';
      
      // Preservar el precio original del item (no recalcular)
      // Esto evita que los precios cambien al editar
      const originalPrice = it.unitPrice || 0;
      
      addRowFromData({
        type: itemType,
        desc:it.description||'',
        qty:it.qty??'',
        price:originalPrice,
        source, refId:it.refId, sku:it.sku, comboParent:it.comboParent
      });
    });
    recalcAll();
    window.scrollTo({ top: tab.offsetTop, behavior:'smooth' });
  }

  async function exportPDFFromDoc(d){
    try {
      // Log para debugging
      console.log('[exportPDFFromDoc] Documento recibido:', {
        docId: d._id,
        itemsCount: d.items?.length || 0,
        items: d.items
      });
      
      // Establecer el ID de la cotización actual
      currentQuoteId = d._id;
      
      // Cargar datos del documento en la UI usando la función existente
      setUIFromQuote(d);
      
      // Esperar un momento para que la UI se actualice
      await new Promise(resolve => setTimeout(resolve, 200));
      
      // CRÍTICO: Preparar quoteData directamente desde el documento para asegurar que los items se pasen correctamente
      // Esto es necesario porque cuando se imprime desde el historial, los items pueden no estar cargados correctamente en la UI
      const quoteDataFromDoc = {
        number: d?.number || '',
        date: d?.createdAt ? new Date(d.createdAt).toISOString().slice(0, 16) : todayIso(),
        customer: {
          name: d?.customer?.name || '',
          phone: d?.customer?.phone || '',
          email: d?.customer?.email || ''
        },
        vehicle: {
          plate: d?.vehicle?.plate || '',
          make: d?.vehicle?.make || '',
          line: d?.vehicle?.line || '',
          modelYear: d?.vehicle?.modelYear || '',
          displacement: d?.vehicle?.displacement || '',
          mileage: d?.vehicle?.mileage || ''
        },
        validity: d?.validity || '',
        items: (d?.items || []).map(item => ({
          description: item.description || '',
          qty: item.qty === null || item.qty === undefined || item.qty === '' ? null : Number(item.qty),
          unitPrice: Number(item.unitPrice || 0),
          subtotal: (item.qty > 0 ? item.qty : 1) * (item.unitPrice || 0),
          sku: item.sku || '',
          kind: item.kind || 'SERVICIO',
          source: item.source || undefined,
          refId: item.refId || undefined,
          comboParent: item.comboParent || undefined
        })),
        totals: {
          total: billableQuoteAmountFromItems(d?.items || [], d?.discount || null, false)
        },
        ivaEnabled: d?.ivaEnabled || false,
        discount: d?.discount || null
      };
      
      // Log para debugging
      console.log('[exportPDFFromDoc] QuoteData preparado desde documento:', {
        itemsCount: quoteDataFromDoc.items?.length || 0,
        items: quoteDataFromDoc.items?.slice(0, 3).map(i => ({ desc: i.description, qty: i.qty, price: i.unitPrice })),
        total: quoteDataFromDoc.totals?.total,
        docId: d._id
      });
      
      // Guardar quoteData temporalmente para que exportPDF lo use
      const originalQuoteData = window._tempModalQuoteData;
      window._tempModalQuoteData = quoteDataFromDoc;
      
      try {
        // Usar exportPDF que ya maneja templates correctamente
        await exportPDF();
      } finally {
        // Restaurar quoteData original
        if (originalQuoteData !== undefined) {
          window._tempModalQuoteData = originalQuoteData;
        } else {
          delete window._tempModalQuoteData;
        }
      }
    } catch(e) {
      console.error('[exportPDFFromDoc] Error:', e);
      alert(e?.message || 'Error generando PDF');
    }
  }

  function openWAFromDoc(d){
    // Log para debugging
    console.log('[openWAFromDoc] Documento recibido:', {
      docId: d._id,
      itemsCount: d.items?.length || 0,
      items: d.items
    });
    
    // Preparar rows con la estructura correcta para buildWhatsAppText
    const rows=(d.items||[]).map(it=>{
      // Determinar el tipo correcto - el backend usa 'Producto', 'Servicio', 'Combo' (con mayúscula inicial)
      let itemType = 'PRODUCTO';
      const kindUpper = String(it.kind || '').toUpperCase();
      if (kindUpper === 'SERVICIO') {
        itemType = 'SERVICIO';
      } else if (kindUpper === 'COMBO') {
        itemType = 'COMBO';
      }
      
      // Convertir refId y comboParent a string si son ObjectId
      const refId = it.refId ? String(it.refId) : undefined;
      const comboParent = it.comboParent ? String(it.comboParent) : undefined;
      
      return {
        type: itemType,
        desc: it.description || '', 
        qty: it.qty, 
        price: it.unitPrice || 0,
        source: it.source || undefined,
        refId: refId,
        sku: it.sku || undefined,
        comboParent: comboParent
      };
    }).filter(row => row.desc || row.price > 0 || (row.qty && row.qty > 0));
    
    // Si ningún item tiene comboParent pero hay combos principales, intentar reconstruir la relación
    // Esto es para cotizaciones antiguas que no tienen comboParent guardado
    const hasComboParent = rows.some(r => r.comboParent);
    if (!hasComboParent) {
      // Buscar combos principales (source='price', tipo='COMBO', tiene refId, sin comboParent)
      const comboMains = rows.filter(r => r.source === 'price' && r.type === 'COMBO' && r.refId && !r.comboParent);
      
      if (comboMains.length > 0) {
        // Para cada combo principal, intentar encontrar sus items anidados
        // Los items anidados vienen después del combo principal en el array
        comboMains.forEach(comboMain => {
          const comboIndex = rows.indexOf(comboMain);
          if (comboIndex >= 0) {
            // Buscar items siguientes que podrían ser parte del combo
            // Se detiene cuando encuentra otro combo principal o un item con source='price' y refId diferente
            for (let i = comboIndex + 1; i < rows.length; i++) {
              const nextItem = rows[i];
              
              // Si encontramos otro combo principal, detener
              if (nextItem.source === 'price' && nextItem.type === 'COMBO' && nextItem.refId && !nextItem.comboParent) {
                break;
              }
              
              // Si el item no es el combo principal mismo y no tiene comboParent, asignarlo
              if (nextItem !== comboMain && !nextItem.comboParent) {
                // Verificar que no sea otro combo principal
                if (!(nextItem.source === 'price' && nextItem.type === 'COMBO' && nextItem.refId)) {
                  nextItem.comboParent = comboMain.refId;
                } else {
                  // Si es otro combo principal, detener
                  break;
                }
              } else if (nextItem.comboParent) {
                // Si ya tiene comboParent, continuar (podría ser de otro combo)
                continue;
              }
            }
          }
        });
      }
    }

    let subP = 0;
    let subS = 0;
    rows.forEach((row) => {
      if (isNestedComboQuoteItem(row)) return;
      const qty = Number(row.qty);
      const st = (Number.isFinite(qty) && qty > 0 ? qty : 1) * (Number(row.price) || 0);
      if (String(row.type || '').toUpperCase() === 'SERVICIO') subS += st;
      else subP += st;
    });
    const billableItems = rows.map((row) => ({
      comboParent: row.comboParent,
      sku: row.sku,
      qty: row.qty,
      unitPrice: row.price,
      price: row.price
    }));
    const subtotalAfterDiscount = billableQuoteAmountFromItems(billableItems, d?.discount || null, false);
    const total = billableQuoteAmountFromItems(billableItems, d?.discount || null, !!d?.ivaEnabled);
    
    // Guardar valores actuales de la UI
    const currentSpecialNotes = typeof specialNotes !== 'undefined' ? specialNotes : [];
    const bak={ 
      n:iNumber.value, 
      dt:iDatetime?.value,
      c:iClientName.value, 
      b:iBrand.value, 
      l:iLine.value, 
      y:iYear.value, 
      p:iPlate.value, 
      cc:iCc.value, 
      m:iMileage.value, 
      v:iValidDays.value, 
      sn:currentSpecialNotes,
      discount: currentDiscount
    };
    
    // Cargar datos del documento en la UI temporalmente
    const numStr = d?.number ? (typeof d.number === 'string' ? d.number : String(d.number)) : '';
    iNumber.value = numStr.padStart(5, '0');
    if (iDatetime) iDatetime.value = d?.createdAt ? new Date(d.createdAt).toISOString().slice(0, 16) : '';
    iClientName.value = d.customer?.name || '';
    iBrand.value = d.vehicle?.make || ''; 
    iLine.value = d.vehicle?.line || ''; 
    iYear.value = d.vehicle?.modelYear || ''; 
    iPlate.value = d.vehicle?.plate || ''; 
    iCc.value = d.vehicle?.displacement || ''; 
    iMileage.value = d.vehicle?.mileage || ''; 
    iValidDays.value = d.validity || '';
    
    // Cargar descuento si existe
    if (d?.discount && d.discount.value > 0) {
      currentDiscount = {
        type: d.discount.type,
        value: d.discount.value
      };
    } else {
      currentDiscount = { type: null, value: 0 };
    }
    
    // Solo asignar specialNotes si está definido en el scope global
    if (typeof specialNotes !== 'undefined') {
      specialNotes = d.specialNotes || [];
    }
    
    // Log para debugging - verificar estructura de rows y agrupación de combos
    const rowsWithComboParent = rows.filter(r => r.comboParent);
    const rowsWithRefId = rows.filter(r => r.refId && r.source === 'price');
    const comboParentIds = new Set(rowsWithComboParent.map(r => String(r.comboParent).trim()));
    const refIds = new Set(rowsWithRefId.map(r => String(r.refId).trim()));
    const matchingCombos = Array.from(comboParentIds).filter(id => refIds.has(id));
    
    console.log('[openWAFromDoc] Rows preparados para buildWhatsAppText:', {
      totalRows: rows.length,
      rowsWithComboParent: rowsWithComboParent.length,
      rowsWithRefId: rowsWithRefId.length,
      comboParentIds: Array.from(comboParentIds),
      refIds: Array.from(refIds),
      matchingCombos: matchingCombos,
      sampleRows: rows.slice(0, 5).map(r => ({
        desc: r.desc?.substring(0, 30),
        type: r.type,
        comboParent: r.comboParent ? String(r.comboParent).trim() : null,
        refId: r.refId ? String(r.refId).trim() : null,
        source: r.source
      }))
    });
    
    // Usar buildWhatsAppText que ya tiene la lógica correcta para anidar combos
    const hideTotal = hideTotalState;
    // Necesitamos cargar temporalmente el estado de IVA para que buildWhatsAppText lo use
    const bakIvaEnabled = ivaEnabled;
    ivaEnabled = d?.ivaEnabled || false;
    const text = buildWhatsAppText(rows, subP, subS, subtotalAfterDiscount, total, hideTotal);
    // Restaurar estado de IVA
    ivaEnabled = bakIvaEnabled;
    
    // Restaurar valores originales de la UI
    iNumber.value = bak.n; 
    if (iDatetime && bak.dt !== undefined) iDatetime.value = bak.dt;
    iClientName.value = bak.c; 
    iBrand.value = bak.b; 
    iLine.value = bak.l; 
    iYear.value = bak.y; 
    iPlate.value = bak.p; 
    iCc.value = bak.cc; 
    iMileage.value = bak.m; 
    iValidDays.value = bak.v;
    currentDiscount = bak.discount;
    
    // Solo restaurar specialNotes si está definido en el scope global
    if (typeof specialNotes !== 'undefined') {
      specialNotes = bak.sn;
    }
    
    // Obtener número del cliente de la cotización y abrir WhatsApp
    const clientPhone = (d.customer?.phone || '').trim();
    if (clientPhone) {
      openWhatsAppWithPhone(clientPhone, text);
    } else {
      // Si no hay teléfono, abrir WhatsApp sin número (solo con el mensaje)
      // CRÍTICO: Codificar el mensaje correctamente para que aparezca en el chat
      const cleanText = text.trim();
      const encodedText = encodeURIComponent(cleanText);
      window.open(`https://wa.me/?text=${encodedText}`, '_blank');
    }
  }

  // ===== Reset de formulario (post-crear) =====
  function resetQuoteForm(){
    [iClientName,iClientPhone,iClientEmail,iPlate,iBrand,iLine,iYear,iCc,iMileage,iValidDays].forEach(i=>{ 
      if(i) {
        i.value='';
        if(i === iMileage) delete i.dataset.dirty; // Limpiar flag dirty del kilometraje
      }
    });
    specialNotes = [];
    renderSpecialNotes();
    clearRows(); addRow();
    lblSubtotalProducts.textContent='$0';
    lblSubtotalServices.textContent='$0';
    lblTotal.textContent='$0';
    previewWA.textContent='';
    iDatetime.value=todayIso();
    iNumber.value=nextNumber(); iNumberBig.textContent=iNumber.value;
    currentQuoteId=null; clearDraft(); syncSummaryHeight();
    try{ window.scrollTo({ top:qData?.offsetTop||0, behavior:'smooth' }); }catch{}
  }

  // ===== UI Bindings =====
  function bindUI(){
    // Panel integrado para agregar items en el contexto principal
    const addItemsPanel = $('#q-add-items-panel');
    const addItemsContent = $('#q-add-items-content');
    const closeAddPanel = $('#q-close-add-panel');
    const btnAddQRInline = $('#q-add-qr-btn-inline');
    const btnAddManualInline = $('#q-add-manual-btn-inline');
    
    // Botón "Agregar" principal - mostrar/ocultar panel
    btnAddUnified?.addEventListener('click', () => {
      if (addItemsPanel) {
        const isHidden = addItemsPanel.classList.contains('hidden');
        if (isHidden) {
          addItemsPanel.classList.remove('hidden');
          // Si el contenido está vacío, mostrar vista manual por defecto
          if (!addItemsContent || addItemsContent.innerHTML.trim() === '') {
            // Pasar isModal=false porque estamos en el contexto principal
            renderManualViewInline(addItemsContent, iVehicleId?.value || null);
          }
        } else {
          addItemsPanel.classList.add('hidden');
        }
      }
    });
    
    // Cerrar panel
    if (closeAddPanel) {
      closeAddPanel.addEventListener('click', () => {
        if (addItemsPanel) {
          addItemsPanel.classList.add('hidden');
        }
      });
    }
    
    // Botón QR inline
    if (btnAddQRInline) {
      btnAddQRInline.addEventListener('click', () => {
        if (addItemsContent) {
          renderQRScannerInline(addItemsContent);
        }
      });
    }
    
    // Botón Manual inline
    if (btnAddManualInline) {
      btnAddManualInline.addEventListener('click', () => {
        if (addItemsContent) {
          // La función detecta automáticamente si está en modal usando window._modalQuoteContext
          renderManualViewInline(addItemsContent, iVehicleId?.value || null);
        }
      });
    }
    btnWA?.addEventListener('click',openWhatsApp);
    btnPDF?.addEventListener('click',()=>{ exportPDF().catch(err=>alert(err?.message||err)); });
    btnSaveBackend?.addEventListener('click', async () => {
      // Asegurar que recalcAll se ejecute antes de guardar para tener los datos más actualizados
      recalcAll();
      await saveToBackend();
    });
    
    // Notas especiales
    iAddSpecialNote?.addEventListener('click', addSpecialNote);
    
    // Descuentos
    btnDiscountPercent?.addEventListener('click', () => {
      openDiscountModal('percent');
    });
    
    btnDiscountFixed?.addEventListener('click', () => {
      openDiscountModal('fixed');
    });
    
    btnDiscountClear?.addEventListener('click', () => {
      currentDiscount = { type: null, value: 0 };
      recalcAll();
    });
    
    // Kilometraje
    iMileage?.addEventListener('input', () => {
      if(iMileage) iMileage.dataset.dirty = '1';
      recalcAll();
    });
    
    btnClear?.addEventListener('click',()=>{
  if(!confirm('¿Borrar todo el contenido de la cotización actual?')) return;
      [iClientName,iClientPhone,iClientEmail,iPlate,iBrand,iLine,iYear,iCc,iMileage,iValidDays].forEach(i=>{
        if(i) {
          i.value='';
          if(i === iMileage) delete i.dataset.dirty; // Limpiar flag dirty del kilometraje
        }
      });
      specialNotes = [];
      renderSpecialNotes();
      currentDiscount = { type: null, value: 0 };
      clearRows(); addRow(); recalcAll(); clearDraft(); currentQuoteId=null;
    });

    [iClientName,iClientPhone,iClientEmail,iPlate,iBrand,iLine,iYear,iCc,iValidDays].forEach(el=>el?.addEventListener('input',recalcAll));
  // Marcar dirty (excepto placa y validez)
  iClientName?.addEventListener('input',()=>markDirty('clientName'));
  iClientPhone?.addEventListener('input',()=>markDirty('clientPhone'));
  iClientEmail?.addEventListener('input',()=>markDirty('clientEmail'));
  iBrand?.addEventListener('input',()=>markDirty('brand'));
  iLine?.addEventListener('input',()=>markDirty('line'));
  iYear?.addEventListener('input',()=>markDirty('year'));
  iCc?.addEventListener('input',()=>markDirty('cc'));

  // setupPlateAutofill is called after ensureInit

    qhApply?.addEventListener('click',loadHistory);
    qhClear?.addEventListener('click',()=>{ qhText.value=''; qhFrom.value=''; qhTo.value=''; loadHistory(); });
  }

  // ===== Función para abrir modal de descuento en formulario principal =====
  function openDiscountModal(type) {
    const isPercent = type === 'percent';
    const title = isPercent ? 'Descuento por Porcentaje' : 'Descuento por Monto Fijo';
    const placeholder = isPercent ? 'Ej: 15 para 15%' : 'Ej: 50000';
    const currentValue = currentDiscount.type === type ? currentDiscount.value : '';
    
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[10001] flex items-center justify-center p-4 bg-black/60 dark:bg-black/60 theme-light:bg-black/40 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="relative bg-slate-800 dark:bg-slate-800 theme-light:bg-white rounded-2xl shadow-2xl border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300/50 max-w-md w-full overflow-hidden text-center">
        <div class="p-6">
          <h3 class="m-0 mb-4 text-lg font-semibold text-white dark:text-white theme-light:text-slate-900">${title}</h3>
          <p class="m-0 mb-4 text-sm text-slate-300 dark:text-slate-300 theme-light:text-slate-600">
            ${isPercent ? 'Ingrese el porcentaje de descuento' : 'Ingrese el monto de descuento'}
          </p>
          <input 
            id="discount-input" 
            type="number" 
            placeholder="${placeholder}"
            value="${currentValue}"
            class="w-full mb-4 text-center text-base p-3 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            min="0"
            ${isPercent ? 'max="100"' : ''}
            step="${isPercent ? '0.01' : '1'}"
          />
          <div class="flex justify-center gap-3">
            <button id="discount-cancel" class="px-4 py-2 bg-slate-600 hover:bg-slate-700 text-white border-0 rounded-lg transition-colors duration-200 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">
              Cancelar
            </button>
            <button id="discount-apply" class="px-4 py-2 ${isPercent ? 'bg-gradient-to-r from-green-600 to-green-700 hover:from-green-700 hover:to-green-800' : 'bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800'} text-white border-0 rounded-lg shadow-md hover:shadow-lg transition-all duration-200 font-semibold theme-light:from-blue-500 theme-light:to-blue-600 theme-light:hover:from-blue-600 theme-light:hover:to-blue-700">
              Aplicar Descuento
            </button>
          </div>
        </div>
      </div>
    `;
    
    document.body.appendChild(modal);
    
    const input = modal.querySelector('#discount-input');
    const applyBtn = modal.querySelector('#discount-apply');
    const cancelBtn = modal.querySelector('#discount-cancel');
    
    input.focus();
    input.select();
    
    const closeModal = () => {
      modal.remove();
    };
    
    const handleBackdropClick = (e) => {
      if (e.target === modal) closeModal();
    };
    
    const applyDiscount = () => {
      const value = parseFloat(input.value);
      if (!isNaN(value) && value > 0) {
        if (isPercent && value > 100) {
          alert('El porcentaje no puede ser mayor a 100%');
          return;
        }
        currentDiscount = { type, value };
        recalcAll();
        closeModal();
      } else {
        alert('Por favor ingrese un valor válido');
      }
    };
    
    applyBtn.onclick = applyDiscount;
    cancelBtn.onclick = closeModal;
    
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyDiscount();
      } else if (e.key === 'Escape') {
        closeModal();
      }
    });
    
    modal.addEventListener('click', handleBackdropClick);
  }

  // ====== Pickers para agregar ítems con metadata ======
  async function openPickerInventoryForQuote(){
    // (deprecated) ya no expuesto en UI
    const node=document.createElement('div'); node.className='card';
    node.innerHTML=`<h3>Inventario</h3>
      <div class="row">
        <input id="qi-sku" placeholder="SKU" />
        <input id="qi-name" placeholder="Nombre" />
        <button id="qi-search" class="secondary">Buscar</button>
      </div>
      <div class="table-wrap" style="max-height:320px;overflow:auto;margin-top:8px;">
        <table class="table compact"><thead><tr><th>SKU</th><th>Nombre</th><th class="t-right">Precio</th><th></th></tr></thead><tbody id="qi-body"></tbody></table>
      </div>`;
    openModal(node);
    const body=node.querySelector('#qi-body');
    async function load(){
      const sku=node.querySelector('#qi-sku').value.trim();
      const name=node.querySelector('#qi-name').value.trim();
      body.innerHTML='<tr><td colspan="4">Cargando...</td></tr>';
      try{
        const items=await API.inventory.itemsList({ sku,name,limit:25 });
        body.innerHTML='';
        items.forEach(it=>{
          const tr=document.createElement('tr');
            tr.innerHTML=`<td>${it.sku||''}</td><td>${it.name||''}</td><td class="t-right">${money(it.salePrice||0)}</td><td class="t-right"><button class="secondary add">Agregar</button></td>`;
          tr.querySelector('button.add').onclick=()=>{
            const row=cloneRow();
            row.querySelector('select').value='PRODUCTO';
            row.querySelectorAll('input')[0].value=it.name||it.sku||'';
            row.querySelectorAll('input')[1].value=1;
            row.querySelectorAll('input')[2].value=Math.round(it.salePrice||0);
            row.dataset.source='inventory'; if(it._id) row.dataset.refId=it._id; if(it.sku) row.dataset.sku=it.sku;
            updateRowSubtotal(row); rowsBox.appendChild(row); recalcAll(); saveDraft();
          };
          body.appendChild(tr);
        });
        if(!items.length) body.innerHTML='<tr><td colspan="4">Sin resultados</td></tr>';
      }catch(e){ body.innerHTML=`<tr><td colspan="4">Error: ${e.message}</td></tr>`; }
    }
    node.querySelector('#qi-search').onclick=load; load();
  }

  async function openPickerPricesForQuote(){
    // (deprecated) ya no expuesto en UI
    const node=document.createElement('div'); node.className='card';
    node.innerHTML=`<h3>Lista de precios</h3>
      <div class="table-wrap" style="max-height:320px;overflow:auto;margin-top:8px;">
  <table class="table compact"><thead><tr><th>Vehículo</th><th class="t-right">Precio</th><th></th></tr></thead><tbody id="qp-body"></tbody></table>
      </div>`;
    openModal(node);
    const body=node.querySelector('#qp-body');
    
    // Obtener vehicleId de la cotización actual si existe
    const currentVehicleId = iVehicleId?.value || null;
    
    async function load(){
      body.innerHTML='<tr><td colspan="3">Cargando...</td></tr>';
      try{
        const params = { limit:25 };
        // Filtrar por vehículo de la cotización si existe
        if (currentVehicleId) {
          params.vehicleId = currentVehicleId;
        }
        const rows=await API.pricesList(params);
        body.innerHTML='';
        rows.forEach(pe=>{
          const price=Number(pe.total||pe.price||0);
          const tr=document.createElement('tr');
          const vehicleCell = document.createElement('td');
          if (pe.vehicleId && pe.vehicleId.make) {
            vehicleCell.innerHTML = `
              <div class="font-semibold text-white dark:text-white theme-light:text-slate-900">${pe.vehicleId.make} ${pe.vehicleId.line}</div>
              <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Cilindraje: ${pe.vehicleId.displacement}${pe.vehicleId.modelYear ? ` | Modelo: ${pe.vehicleId.modelYear}` : ''}</div>
            `;
          } else {
            vehicleCell.innerHTML = `
              <div>${pe.brand || ''} ${pe.line || ''}</div>
              <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">${pe.engine || ''} ${pe.year || ''}</div>
            `;
          }
          tr.appendChild(vehicleCell);
          const priceCell = document.createElement('td');
          priceCell.className = 't-right';
          priceCell.textContent = money(price);
          tr.appendChild(priceCell);
          const actionCell = document.createElement('td');
          actionCell.className = 't-right';
          const btn = document.createElement('button');
          btn.className = 'secondary add';
          btn.textContent = 'Agregar';
          btn.onclick=()=>{
            const row=cloneRow();
            // Determinar el tipo según el PriceEntry
            let itemType = 'SERVICIO';
            if (pe.type === 'combo') itemType = 'COMBO';
            else if (pe.type === 'product') itemType = 'PRODUCTO';
            row.querySelector('select').value = itemType;
            const desc = pe.vehicleId && pe.vehicleId.make 
              ? `${pe.vehicleId.make} ${pe.vehicleId.line} ${pe.vehicleId.displacement}`.trim()
              : `${pe.brand||''} ${pe.line||''} ${pe.engine||''} ${pe.year||''}`.trim();
            row.querySelectorAll('input')[0].value = desc;
            row.querySelectorAll('input')[1].value=1;
            row.querySelectorAll('input')[2].value=Math.round(price||0);
            row.dataset.source='price'; if(pe._id) row.dataset.refId=pe._id;
            updateRowSubtotal(row); rowsBox.appendChild(row); recalcAll(); saveDraft();
          };
          actionCell.appendChild(btn);
          tr.appendChild(actionCell);
          body.appendChild(tr);
        });
        if(!rows.length) body.innerHTML='<tr><td colspan="3">Sin resultados</td></tr>';
      }catch(e){ body.innerHTML=`<tr><td colspan="3">Error: ${e.message}</td></tr>`; }
    }
    load();
  }


  // Vista de Lista de precios para cotizaciones
  async function renderPricesViewForQuote(container, vehicleId, isModal = false) {
    // Obtener contexto correcto (modal o principal)
    const ctx = isModal && window._modalQuoteContext ? window._modalQuoteContext : {
      rowsBox,
      cloneRow,
      updateRowSubtotal,
      recalc: recalcAll,
      vehicleId: iVehicleId?.value || null
    };
    container.innerHTML = '<div class="text-center py-6 px-6 text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Cargando...</div>';
    
    // Ya no requerimos vehículo - los precios ahora son generales
    // Si hay vehículo, podemos usarlo para filtrar, pero no es obligatorio
    
    try {
      // Si hay vehículo, intentar obtenerlo (opcional)
      let vehicle = null;
      if (vehicleId) {
        try {
          vehicle = await API.vehicles.get(vehicleId);
        } catch (err) {
          console.warn('No se pudo obtener vehículo, continuando con precios generales:', err);
        }
      }
      
      // Variables de estado para filtros y paginación
      let currentPage = 1;
      const pageSize = 10;
      let filterType = '';
      let filterName = '';
      let totalPrices = 0;
      
      async function loadPrices() {
        try {
          // Cargar precios generales (sin vehicleId) ya que ahora son generales
          // Si hay vehicleId, se puede usar para filtrar precios específicos también
          const pricesParams = { 
            page: currentPage, 
            limit: pageSize 
          };
          // Solo agregar vehicleId si existe y queremos filtrar por vehículo específico
          // Por ahora, cargamos solo precios generales (sin vehicleId)
          // Si en el futuro queremos mostrar también precios específicos del vehículo,
          // podemos agregar: if (vehicleId) pricesParams.vehicleId = vehicleId;
          
          if (filterType) {
            pricesParams.type = filterType;
          }
          if (filterName) {
            pricesParams.name = filterName;
          }
          
          const pricesData = await API.pricesList(pricesParams);
      const prices = Array.isArray(pricesData?.items) ? pricesData.items : (Array.isArray(pricesData) ? pricesData : []);
          totalPrices = pricesData?.total || pricesData?.items?.length || prices.length;
          
          renderPricesList(prices);
          updatePagination();
        } catch (err) {
          console.error('Error loading prices:', err);
          container.querySelector('#prices-list').innerHTML = '<div class="text-center py-6 px-6 text-red-500 dark:text-red-400 theme-light:text-red-600">Error al cargar precios</div>';
        }
      }
      
      function renderPricesList(prices) {
      const pricesList = container.querySelector('#prices-list');
        if (!pricesList) return;
      
      if (prices.length === 0) {
          pricesList.innerHTML = '<div class="text-center py-6 px-6 text-slate-400 dark:text-slate-400 theme-light:text-slate-600">No hay precios que coincidan con los filtros.</div>';
          return;
        }
        
        pricesList.innerHTML = '';
        prices.forEach(pe => {
          const card = document.createElement('div');
          card.className = 'p-3 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-white border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg flex justify-between items-center';
          
          let typeBadge = '';
          if (pe.type === 'combo') {
            typeBadge = '<span class="bg-purple-600 text-white px-2 py-0.5 rounded text-xs font-semibold mr-2">COMBO</span>';
          } else if (pe.type === 'product') {
            typeBadge = '<span class="bg-blue-600 text-white px-2 py-0.5 rounded text-xs font-semibold mr-2">PRODUCTO</span>';
          } else {
            typeBadge = '<span class="bg-green-600 text-white px-2 py-0.5 rounded text-xs font-semibold mr-2">SERVICIO</span>';
          }
          
          card.innerHTML = `
            <div class="flex-1">
              ${typeBadge}
              <span class="font-semibold text-white dark:text-white theme-light:text-slate-900">${pe.name || 'Sin nombre'}</span>
            </div>
            <div class="mx-4 font-semibold text-blue-500 dark:text-blue-400 theme-light:text-blue-600">${money(pe.total || pe.price || 0)}</div>
            <button class="add-price-btn px-4 py-1.5 rounded-md border-none cursor-pointer font-semibold bg-gradient-to-r from-blue-600 to-blue-700 dark:from-blue-600 dark:to-blue-700 theme-light:from-blue-500 theme-light:to-blue-600 hover:from-blue-700 hover:to-blue-800 dark:hover:from-blue-700 dark:hover:to-blue-800 theme-light:hover:from-blue-600 theme-light:hover:to-blue-700 text-white transition-all duration-200" data-price-id="${pe._id}">Agregar</button>
          `;
          
          card.querySelector('.add-price-btn').onclick = async () => {
            // vehicleId es opcional ahora (puede ser null para precios generales)
            const confirmation = await showPriceConfirmationModal({ price: pe, vehicleId: vehicleId || null });
            if (!confirmation) return;
            const finalPrice = confirmation.price;
            const comboProductsToUse = confirmation.customComboProducts || pe.comboProducts || [];

            if (pe.type === 'combo' && comboProductsToUse.length > 0) {
              // Agregar el combo principal - tipo COMBO
              const comboRow = ctx.cloneRow();
              comboRow.querySelector('select').value = 'COMBO';
              comboRow.querySelectorAll('input')[0].value = pe.name || '';
              comboRow.querySelectorAll('input')[1].value = 1;
              comboRow.querySelectorAll('input')[2].value = Math.round(finalPrice || 0);
              comboRow.dataset.source = 'price';
              if (pe._id) comboRow.dataset.refId = String(pe._id);
              ctx.updateRowSubtotal(comboRow);
              ctx.rowsBox.appendChild(comboRow);
              
              // Agregar cada producto del combo - tipo COMBO para items anidados
              comboProductsToUse.forEach(cp => {
                const row = ctx.cloneRow();
                row.querySelector('select').value = 'COMBO'; // Items anidados del combo también son tipo COMBO
                // Para slots abiertos, solo mostrar el nombre (sin indicadores)
                row.querySelectorAll('input')[0].value = cp.name || '';
                row.querySelectorAll('input')[1].value = cp.qty || 1;
                row.querySelectorAll('input')[2].value = Math.round(cp.unitPrice || 0);
                row.dataset.source = cp.itemId ? 'inventory' : 'price';
                // Asegurar que refId sea un string (puede venir como objeto con _id)
                if (cp.itemId) {
                  const refIdValue = typeof cp.itemId === 'object' && cp.itemId._id 
                    ? String(cp.itemId._id) 
                    : String(cp.itemId || '');
                  if (refIdValue) row.dataset.refId = refIdValue;
                }
                if (cp.itemId) {
                  const skuValue = typeof cp.itemId === 'object' && cp.itemId.sku 
                    ? cp.itemId.sku 
                    : (cp.sku || '');
                  if (skuValue) row.dataset.sku = skuValue;
                }
                // Marcar como item del combo
                if (pe._id) row.dataset.comboParent = String(pe._id);
                ctx.updateRowSubtotal(row);
                ctx.rowsBox.appendChild(row);
              });
            } else {
              // Item normal (servicio o producto)
              const row = ctx.cloneRow();
              row.querySelector('select').value = pe.type === 'product' ? 'PRODUCTO' : 'SERVICIO';
              row.querySelectorAll('input')[0].value = pe.name || '';
              row.querySelectorAll('input')[1].value = 1;
              row.querySelectorAll('input')[2].value = Math.round(finalPrice || 0);
              row.dataset.source = 'price';
              if (pe._id) row.dataset.refId = String(pe._id);
              ctx.updateRowSubtotal(row);
              
              console.log('[renderPricesViewForQuote] Agregando fila desde lista de precios:', {
                name: pe.name,
                type: pe.type === 'product' ? 'PRODUCTO' : 'SERVICIO',
                price: Math.round(pe.total || pe.price || 0),
                refId: pe._id,
                className: row.className,
                hasDataTemplate: row.hasAttribute('data-template')
              });
              
              ctx.rowsBox.appendChild(row);
              
              console.log('[renderPricesViewForQuote] Fila agregada. Total de filas en rowsBox:', ctx.rowsBox.querySelectorAll('.q-row-card:not([data-template])').length);
            }
            ctx.recalc();
            if (!isModal) {
              saveDraft();
            }
            // No cerrar nada cuando estamos en el panel integrado del modal de edición
            // El panel integrado permanece abierto para agregar más items
          };
          
          pricesList.appendChild(card);
        });
      }
      
      function updatePagination() {
        const pageInfo = container.querySelector('#page-info-quote');
        const btnPrev = container.querySelector('#btn-prev-prices-quote');
        const btnNext = container.querySelector('#btn-next-prices-quote');
        const totalPages = Math.ceil(totalPrices / pageSize);
        
        if (pageInfo) {
          const start = (currentPage - 1) * pageSize + 1;
          const end = Math.min(currentPage * pageSize, totalPrices);
          pageInfo.textContent = `${start}-${end} de ${totalPrices}`;
        }
        
        if (btnPrev) btnPrev.disabled = currentPage <= 1;
        if (btnNext) btnNext.disabled = currentPage >= totalPages;
      }
      
      container.innerHTML = `
        <div class="mb-4 p-3 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-100 rounded-lg">
          <div class="font-semibold mb-1 text-white dark:text-white theme-light:text-slate-900">${vehicle?.make || ''} ${vehicle?.line || ''}</div>
          <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Cilindraje: ${vehicle?.displacement || ''}${vehicle?.modelYear ? ` | Modelo: ${vehicle.modelYear}` : ''}</div>
        </div>
        <div class="mb-3 flex gap-2 flex-wrap">
          <button id="create-service-btn" class="flex-1 min-w-[120px] px-2.5 py-2.5 rounded-lg font-semibold bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">
            ➕ Crear servicio
          </button>
          <button id="create-product-btn" class="flex-1 min-w-[120px] px-2.5 py-2.5 rounded-lg font-semibold bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">
            ➕ Crear producto
          </button>
          <button id="create-combo-btn" class="flex-1 min-w-[120px] px-2.5 py-2.5 rounded-lg font-semibold bg-purple-600 dark:bg-purple-600 theme-light:bg-purple-500 hover:bg-purple-700 dark:hover:bg-purple-700 theme-light:hover:bg-purple-600 text-white transition-all duration-200 border-none">
            🎁 Crear combo
          </button>
        </div>
        <div class="mb-3">
          <div class="flex gap-2 mb-2 flex-wrap">
            <select id="filter-type-prices-quote" class="flex-1 min-w-[120px] px-3 py-2 bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">Todos los tipos</option>
              <option value="service">Servicios</option>
              <option value="product">Productos</option>
              <option value="combo">Combos</option>
            </select>
            <input type="text" id="filter-name-prices-quote" placeholder="Buscar por nombre..." class="flex-2 min-w-[150px] px-3 py-2 bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <button id="btn-apply-filters-prices-quote" class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors font-semibold">Buscar</button>
          </div>
          <h4 class="mb-2 text-base font-semibold text-white dark:text-white theme-light:text-slate-900">Precios disponibles</h4>
          <div id="prices-list" class="grid gap-2"></div>
          <div class="flex justify-between items-center mt-3 pt-3 border-t border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300">
            <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">
              Mostrando <span id="page-info-quote">0-0</span>
            </div>
            <div class="flex gap-2">
              <button id="btn-prev-prices-quote" class="px-3 py-1.5 bg-slate-700/50 hover:bg-slate-700 text-white rounded-lg transition-colors text-sm disabled:opacity-50 disabled:cursor-not-allowed" disabled>← Anterior</button>
              <button id="btn-next-prices-quote" class="px-3 py-1.5 bg-slate-700/50 hover:bg-slate-700 text-white rounded-lg transition-colors text-sm disabled:opacity-50 disabled:cursor-not-allowed">Siguiente →</button>
            </div>
          </div>
        </div>
      `;
      
      // Event listeners para filtros
      container.querySelector('#btn-apply-filters-prices-quote')?.addEventListener('click', () => {
        filterType = container.querySelector('#filter-type-prices-quote')?.value || '';
        filterName = container.querySelector('#filter-name-prices-quote')?.value.trim() || '';
        currentPage = 1;
        loadPrices();
      });
      
      container.querySelector('#filter-name-prices-quote')?.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          filterType = container.querySelector('#filter-type-prices-quote')?.value || '';
          filterName = container.querySelector('#filter-name-prices-quote')?.value.trim() || '';
          currentPage = 1;
          loadPrices();
        }
      });
      
      // Event listeners para paginación
      container.querySelector('#btn-prev-prices-quote')?.addEventListener('click', () => {
        if (currentPage > 1) {
          currentPage--;
          loadPrices();
        }
      });
      
      container.querySelector('#btn-next-prices-quote')?.addEventListener('click', () => {
        currentPage++;
        loadPrices();
      });
      
      // Botones de crear
      // No cerrar el modal/panel aquí - createPriceFromQuote manejará el cierre si es necesario
      // y agregará automáticamente el item a la cotización después de crearlo
      container.querySelector('#create-service-btn').onclick = () => {
        createPriceFromQuote('service', vehicleId, vehicle);
      };
      
      container.querySelector('#create-product-btn').onclick = () => {
        createPriceFromQuote('product', vehicleId, vehicle);
      };
      
      container.querySelector('#create-combo-btn').onclick = () => {
        createPriceFromQuote('combo', vehicleId, vehicle);
      };
      
      // Cargar precios iniciales
      await loadPrices();
      
    } catch (err) {
      console.error('Error al cargar precios:', err);
      container.innerHTML = `
        <div class="text-center py-6 px-6 text-red-500 dark:text-red-400 theme-light:text-red-600">
          <div class="text-5xl mb-4">❌</div>
          <p class="text-white dark:text-white theme-light:text-slate-900">Error al cargar precios: ${err?.message || 'Error desconocido'}</p>
        </div>
      `;
    }
  }

  // Vista de Inventario para cotizaciones
  async function renderInventoryViewForQuote(container, isModal = false) {
    // Obtener contexto correcto (modal o principal)
    const ctx = isModal && window._modalQuoteContext ? window._modalQuoteContext : {
      rowsBox,
      cloneRow,
      updateRowSubtotal,
      recalc: recalcAll,
      vehicleId: iVehicleId?.value || null
    };
    
    container.innerHTML = '<div class="text-center py-6 px-6 text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Cargando...</div>';
    
    let page = 1;
    const limit = 10;
    let searchSku = '';
    let searchName = '';
    
    async function loadItems(reset = false) {
      if (reset) {
        page = 1;
        container.querySelector('#inventory-list')?.replaceChildren();
      }
      
      try {
        const items = await API.inventory.itemsList({ 
          sku: searchSku || '', 
          name: searchName || '', 
          page, 
          limit 
        });
        
        const listContainer = container.querySelector('#inventory-list');
        if (!listContainer) return;
        
        if (reset) {
          listContainer.innerHTML = '';
        }
        
        if (items.length === 0 && page === 1) {
          listContainer.innerHTML = '<div class="text-center py-6 px-6 text-slate-400 dark:text-slate-400 theme-light:text-slate-600">No se encontraron items.</div>';
          return;
        }
        
        items.forEach(item => {
          const card = document.createElement('div');
          card.className = 'p-3 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-white border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg flex justify-between items-center mb-2';
          
          card.innerHTML = `
            <div class="flex-1">
              <div class="font-semibold mb-1 text-white dark:text-white theme-light:text-slate-900">${item.name || 'Sin nombre'}</div>
              <div class="text-sm text-white dark:text-white theme-light:text-slate-900"><strong class="font-bold">SKU:</strong> <strong class="font-bold">${item.sku || 'N/A'}</strong> | Stock: ${item.stock || 0} | ${money(item.salePrice || 0)}</div>
            </div>
            <button class="add-inventory-btn ml-3 px-4 py-1.5 rounded-md border-none cursor-pointer font-semibold bg-gradient-to-r from-blue-600 to-blue-700 dark:from-blue-600 dark:to-blue-700 theme-light:from-blue-500 theme-light:to-blue-600 hover:from-blue-700 hover:to-blue-800 dark:hover:from-blue-700 dark:hover:to-blue-800 theme-light:hover:from-blue-600 theme-light:hover:to-blue-700 text-white transition-all duration-200" data-item-id="${item._id}">Agregar</button>
          `;
          
          card.querySelector('.add-inventory-btn').onclick = () => {
            const row = ctx.cloneRow();
            row.querySelector('select').value = 'PRODUCTO';
            row.querySelectorAll('input')[0].value = item.name || item.sku || '';
            row.querySelectorAll('input')[1].value = 1;
            row.querySelectorAll('input')[2].value = Math.round(item.salePrice || 0);
            row.dataset.source = 'inventory';
            if (item._id) row.dataset.refId = String(item._id);
            if (item.sku) row.dataset.sku = item.sku;
            ctx.updateRowSubtotal(row);
            ctx.rowsBox.appendChild(row);
            ctx.recalc();
            if (!isModal) {
              saveDraft();
            }
            // No cerrar nada cuando estamos en el panel integrado del modal de edición
            // El panel integrado permanece abierto para agregar más items
          };
          
          listContainer.appendChild(card);
        });
        
        const loadMoreBtn = container.querySelector('#load-more-inventory');
        if (loadMoreBtn) {
          loadMoreBtn.style.display = items.length >= limit ? 'block' : 'none';
        }
        
      } catch (err) {
        console.error('Error al cargar inventario:', err);
        container.querySelector('#inventory-list').innerHTML = `
          <div class="text-center py-6 px-6 text-red-500 dark:text-red-400 theme-light:text-red-600">
            <p class="text-white dark:text-white theme-light:text-slate-900">Error al cargar inventario: ${err?.message || 'Error desconocido'}</p>
          </div>
        `;
      }
    }
    
    container.innerHTML = `
      <div class="mb-4">
        <h4 class="mb-3 text-base font-semibold text-white dark:text-white theme-light:text-slate-900">Filtrar inventario</h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
          <input id="inventory-filter-sku" type="text" placeholder="Buscar por SKU..." class="px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <input id="inventory-filter-name" type="text" placeholder="Buscar por nombre..." class="px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <button id="inventory-search-btn" class="w-full px-2.5 py-2.5 rounded-md border-none font-semibold cursor-pointer bg-gradient-to-r from-blue-600 to-blue-700 dark:from-blue-600 dark:to-blue-700 theme-light:from-blue-500 theme-light:to-blue-600 hover:from-blue-700 hover:to-blue-800 dark:hover:from-blue-700 dark:hover:to-blue-800 theme-light:hover:from-blue-600 theme-light:hover:to-blue-700 text-white transition-all duration-200">🔍 Buscar</button>
      </div>
      <div id="inventory-list" class="max-h-[50vh] overflow-y-auto custom-scrollbar"></div>
      <div class="text-center mt-3">
        <button id="load-more-inventory" class="hidden px-4 py-2 bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white font-semibold rounded-lg transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">Cargar más</button>
      </div>
    `;
    
    const filterSku = container.querySelector('#inventory-filter-sku');
    const filterName = container.querySelector('#inventory-filter-name');
    const searchBtn = container.querySelector('#inventory-search-btn');
    const loadMoreBtn = container.querySelector('#load-more-inventory');
    
    let searchTimeout = null;
    
    filterSku.addEventListener('input', () => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        searchSku = filterSku.value.trim();
        loadItems(true);
      }, 500);
    });
    
    filterName.addEventListener('input', () => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        searchName = filterName.value.trim();
        loadItems(true);
      }, 500);
    });
    
    searchBtn.onclick = () => {
      searchSku = filterSku.value.trim();
      searchName = filterName.value.trim();
      loadItems(true);
    };
    
    loadMoreBtn.onclick = () => {
      page++;
      loadItems(false);
    };
    
    loadItems(true);
  }

  // Crear precio desde cotización (similar a createPriceFromSale)
  async function createPriceFromQuote(type, vehicleId, vehicle) {
    // Detectar si estamos en el modal de edición
    const isModal = !!window._modalQuoteContext;
    const quoteCtx = isModal && window._modalQuoteContext ? window._modalQuoteContext : {
      rowsBox,
      cloneRow,
      updateRowSubtotal,
      recalc: recalcAll,
      vehicleId: iVehicleId?.value || null
    };
    
    const node = document.createElement('div');
    node.className = 'card max-w-[600px] mx-auto';
    
    const isCombo = type === 'combo';
    const isProduct = type === 'product';
    const isService = type === 'service';
    
    node.innerHTML = `
      <h3 class="mt-0 mb-4 text-xl font-bold text-white dark:text-white theme-light:text-slate-900">Crear ${type === 'combo' ? 'Combo' : (type === 'service' ? 'Servicio' : 'Producto')}</h3>
      <p class="mb-4 text-sm text-slate-400 dark:text-slate-400 theme-light:text-slate-600">
        Vehículo: <strong class="text-white dark:text-white theme-light:text-slate-900">${vehicle?.make || ''} ${vehicle?.line || ''}</strong>
      </p>
      <div class="mb-4">
        ${priceTemplatePickerHtml({ type, prefix: 'price' })}
      </div>
      <div class="mb-4">
        <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1 font-medium">Nombre</label>
        <input id="price-name" placeholder="${type === 'combo' ? 'Ej: Combo mantenimiento completo' : (type === 'service' ? 'Ej: Cambio de aceite' : 'Ej: Filtro de aire')}" class="w-full px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
      </div>
      ${isProduct ? `
      <div class="mb-4">
        <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1 font-medium">Vincular con item del inventario (opcional)</label>
        <div class="flex gap-2 mb-2">
          <input id="price-item-search" placeholder="Buscar por SKU o nombre..." class="flex-1 px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <button id="price-item-qr" class="px-4 py-2 bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white font-semibold rounded-lg transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">📷 QR</button>
        </div>
        <div id="price-item-dropdown" class="hidden relative max-h-48 overflow-y-auto border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-lg bg-slate-800/50 dark:bg-slate-800/50 theme-light:bg-white mt-1 mb-2 custom-scrollbar"></div>
        <div id="price-item-selected" class="mt-2 p-2 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-100 rounded-md text-xs hidden"></div>
        <input type="hidden" id="price-item-id" />
      </div>
      ` : ''}
      ${isCombo ? `
      <div class="mb-4">
        <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1 font-medium">Productos del combo</label>
        <div id="price-combo-products" class="mb-2"></div>
        <button id="price-add-combo-product" class="w-full px-2 py-2 mb-2 bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white font-semibold rounded-lg transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">➕ Agregar producto</button>
      </div>
      ` : ''}
      ${!isCombo ? `
      <div class="mb-4">
        <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1 font-medium">Precio</label>
        <input id="price-total" type="number" step="0.01" placeholder="0" class="w-full px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
      </div>
      ` : `
      <div class="mb-4">
        <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1 font-medium">Precio total del combo</label>
        <input id="price-total" type="number" step="0.01" placeholder="0 (se calcula automáticamente)" class="w-full px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
        <p class="mt-1 text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">El precio se calcula automáticamente desde los productos, o puedes establecerlo manualmente.</p>
      </div>
      `}
      <div class="mb-4 p-3 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-100 rounded-lg border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300">
        <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-2 font-medium">Rango de años (opcional)</label>
        <p class="mb-2 text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Solo aplicar este precio si el año del vehículo está en el rango especificado. Déjalo vacío para aplicar a todos los años.</p>
        <div class="flex gap-2">
          <div class="flex-1">
            <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Desde</label>
            <input id="price-year-from" type="number" min="1900" max="2100" placeholder="Ej: 2018" class="w-full px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div class="flex-1">
            <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Hasta</label>
            <input id="price-year-to" type="number" min="1900" max="2100" placeholder="Ej: 2022" class="w-full px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
        </div>
      </div>
      ${isCombo || isProduct || isService ? `
      <div class="mb-4 p-3 bg-blue-900/20 dark:bg-blue-900/20 theme-light:bg-blue-50 rounded-lg border border-blue-700/30 dark:border-blue-700/30 theme-light:border-blue-300">
        <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-2 font-medium">Mano de obra (opcional)</label>
        <p class="mb-2 text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">Estos valores se usarán automáticamente al cerrar la venta para agregar participación técnica.</p>
        <div class="flex gap-2">
          <div class="flex-1">
            <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Valor de mano de obra</label>
            <input id="price-labor-value" type="number" min="0" step="1" placeholder="0" class="w-full px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <div class="flex-1">
            <label class="block text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mb-1">Tipo de mano de obra</label>
            <select id="price-labor-kind" class="w-full px-2 py-2 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">-- Seleccione tipo --</option>
            </select>
          </div>
        </div>
      </div>
      ` : ''}
      <div class="mb-4">
        ${oneTimeSaveToggleHtml()}
      </div>
      <div id="price-msg" class="mb-4 text-sm"></div>
      <div class="flex gap-2">
        <button id="price-save" class="flex-1 px-4 py-2.5 bg-gradient-to-r from-blue-600 to-blue-700 dark:from-blue-600 dark:to-blue-700 theme-light:from-blue-500 theme-light:to-blue-600 hover:from-blue-700 hover:to-blue-800 dark:hover:from-blue-700 dark:hover:to-blue-800 theme-light:hover:from-blue-600 theme-light:hover:to-blue-700 text-white font-semibold rounded-lg shadow-md hover:shadow-lg transition-all duration-200">💾 Guardar</button>
        <button id="price-cancel" class="flex-1 px-4 py-2.5 bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white font-semibold rounded-lg transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">Cancelar</button>
      </div>
    `;
    
    openModal(node);
    
    const nameInput = node.querySelector('#price-name');
    const totalInput = node.querySelector('#price-total');
    const msgEl = node.querySelector('#price-msg');
    const saveBtn = node.querySelector('#price-save');
    const cancelBtn = node.querySelector('#price-cancel');
    let selectedItem = null;
    
    // Cargar laborKinds en el select si existe
    if (isCombo || isProduct || isService) {
      const laborKindSelect = node.querySelector('#price-labor-kind');
      if (laborKindSelect) {
        async function loadLaborKinds() {
          try {
            const response = await API.get('/api/v1/company/tech-config');
            const config = response?.config || response || { laborKinds: [] };
            const laborKinds = config?.laborKinds || [];
            const laborKindsList = laborKinds.map(k => {
              const name = typeof k === 'string' ? k : (k?.name || '');
              return name;
            }).filter(k => k && k.trim() !== '');
            
            laborKindSelect.innerHTML = '<option value="">-- Seleccione tipo --</option>' + 
              laborKindsList.map(k => `<option value="${k}">${k}</option>`).join('');
          } catch (err) {
            console.error('Error cargando laborKinds:', err);
          }
        }
        loadLaborKinds();
      }
    }
    
    // Funcionalidad de búsqueda de items (solo para productos) - similar a prices.js
    if (isProduct) {
      const itemSearch = node.querySelector('#price-item-search');
      const itemSelected = node.querySelector('#price-item-selected');
      const itemDropdown = node.querySelector('#price-item-dropdown');
      const itemIdInput = node.querySelector('#price-item-id');
      const itemQrBtn = node.querySelector('#price-item-qr');
      
      let searchTimeout = null;
      
      // Función para limpiar la selección
      function clearSelection() {
        selectedItem = null;
        itemIdInput.value = '';
        itemSearch.value = '';
        itemSelected.classList.add('hidden');
        itemSelected.classList.remove('block');
        itemDropdown.classList.add('hidden');
        itemDropdown.classList.remove('block');
      }
      
      // Función para seleccionar un item
      function selectItem(item) {
        selectedItem = { _id: item._id, sku: item.sku, name: item.name, stock: item.stock, salePrice: item.salePrice };
        itemIdInput.value = item._id;
        itemSearch.value = `${item.sku} - ${item.name}`;
        itemDropdown.classList.add('hidden');
        itemDropdown.classList.remove('block');
        itemSelected.innerHTML = `
          <div class="flex justify-between items-center">
            <div>
              <strong class="text-white dark:text-white theme-light:text-slate-900">${item.name}</strong><br>
              <span class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600"><strong class="font-bold">SKU:</strong> <strong class="font-bold">${item.sku}</strong> | Stock: ${item.stock || 0}</span>
            </div>
            <button id="price-item-remove" class="px-2 py-1 text-xs bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-400 dark:text-red-400 hover:text-red-300 dark:hover:text-red-300 font-medium rounded-lg transition-all duration-200 border border-red-600/30 dark:border-red-600/30 theme-light:bg-red-50 theme-light:text-red-600 theme-light:hover:bg-red-100 theme-light:border-red-300">✕</button>
          </div>
        `;
        itemSelected.classList.remove('hidden');
        itemSelected.classList.add('block');
        
        // Agregar listener al botón de eliminar después de crear el HTML
        const removeBtn = itemSelected.querySelector('#price-item-remove');
        if (removeBtn) {
          removeBtn.onclick = () => {
            clearSelection();
          };
        }
        
        // Establecer el nombre del producto con el nombre del item
        if (nameInput && item.name) {
          nameInput.value = item.name;
        }
        // Establecer el precio siempre como 0 cuando se linkea a un item del inventario
        if (totalInput) {
          totalInput.value = 0;
        }
      }
      
      async function searchItems(query) {
        if (!query || query.length < 2) {
          itemDropdown.classList.add('hidden');
          itemDropdown.classList.remove('block');
          return;
        }
        
        // Si ya hay un item seleccionado, no buscar
        if (selectedItem) return;
        
        try {
          let items = [];
          try {
            items = await API.inventory.itemsList({ sku: query });
            if (items.length === 0) {
              items = await API.inventory.itemsList({ name: query });
            }
          } catch (err) {
            console.error('Error al buscar items:', err);
          }
          
          if (items && items.length > 0) {
            // Limpiar dropdown antes de agregar nuevos resultados
            itemDropdown.innerHTML = '';
            itemDropdown.replaceChildren(...items.map(item => {
              const div = document.createElement('div');
              div.className = 'px-3 py-2 cursor-pointer border-b border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 hover:bg-slate-700/30 dark:hover:bg-slate-700/30 theme-light:hover:bg-slate-200 transition-colors duration-200';
              div.innerHTML = `
                <div class="font-semibold text-white dark:text-white theme-light:text-slate-900">${item.name || item.sku}</div>
                <div class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600 mt-1">
                  <strong class="font-bold">SKU:</strong> <strong class="font-bold">${item.sku}</strong> | Stock: ${item.stock || 0} | Precio: $${(item.salePrice || 0).toLocaleString()}
                </div>
              `;
              div.addEventListener('click', () => {
                selectItem(item);
              });
              return div;
            }));
            itemDropdown.classList.remove('hidden');
            itemDropdown.classList.add('block');
          } else {
            itemDropdown.classList.add('hidden');
            itemDropdown.classList.remove('block');
          }
        } catch (err) {
          console.error('Error al buscar items:', err);
          itemDropdown.classList.add('hidden');
          itemDropdown.classList.remove('block');
        }
      }
      
      itemSearch.addEventListener('input', (e) => {
        // Si el usuario está escribiendo, limpiar la selección
        if (selectedItem) {
          clearSelection();
        }
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
          searchItems(e.target.value);
        }, 300);
      });
      
      // Permitir seleccionar con Enter si hay un solo resultado
      itemSearch.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const query = itemSearch.value.trim();
          if (!query || selectedItem) return;
          
          try {
            let items = [];
            items = await API.inventory.itemsList({ sku: query.toUpperCase() });
            if (items.length === 0) {
              const allItems = await API.inventory.itemsList({});
              items = allItems.filter(item => 
                item.sku && item.sku.toUpperCase().includes(query.toUpperCase())
              );
            }
            if (items.length === 0) {
              items = await API.inventory.itemsList({ name: query });
            }
            
            if (items && items.length > 0) {
              // Si hay un solo resultado o el primero coincide exactamente, seleccionarlo
              const item = items.find(i => i.sku && i.sku.toUpperCase() === query.toUpperCase()) || items[0];
              selectItem(item);
            }
          } catch (err) {
            console.error('Error al buscar item:', err);
          }
        }
      });
      
      itemQrBtn.onclick = async () => {
        try {
          // Importar openQRForItem desde prices.js
          const { openQRForItem } = await import('./prices.js');
          const qrCode = await openQRForItem();
          if (!qrCode) return;
          
          const normalizedCode = String(qrCode || '').trim().toUpperCase();
          let item = null;
          
          // Intentar parsear como formato IT:companyId:itemId:sku
          if (normalizedCode.startsWith('IT:')) {
            const parts = qrCode.split(':').map(p => p.trim()).filter(Boolean);
            const itemId = parts.length >= 3 ? parts[2] : null;
            if (itemId) {
              try {
                const allItems = await API.inventory.itemsList({});
                item = allItems.find(i => String(i._id) === itemId);
              } catch (err) {
                console.error('Error al buscar por itemId:', err);
              }
            }
          }
          
          // Si no se encontró por itemId, buscar por SKU exacto
          if (!item) {
            try {
              const items = await API.inventory.itemsList({ sku: normalizedCode });
              if (items && items.length > 0) {
                item = items[0];
              }
            } catch (err) {
              console.error('Error al buscar por SKU exacto:', err);
            }
          }
          
          // Si aún no se encontró, buscar por SKU parcial (case insensitive)
          if (!item) {
            try {
              const allItems = await API.inventory.itemsList({});
              item = allItems.find(i => 
                i.sku && i.sku.toUpperCase() === normalizedCode
              );
            } catch (err) {
              console.error('Error al buscar por SKU parcial:', err);
            }
          }
          
          // Si aún no se encontró, intentar buscar si el código es un ObjectId de MongoDB
          if (!item) {
            const objectIdMatch = normalizedCode.match(/^[A-F0-9]{24}$/);
            if (objectIdMatch) {
              try {
                const allItems = await API.inventory.itemsList({});
                item = allItems.find(i => String(i._id).toUpperCase() === normalizedCode);
              } catch (err) {
                console.error('Error al buscar por ObjectId:', err);
              }
            }
          }
          
          if (item) {
            selectItem(item);
          } else {
            alert(`Item no encontrado para el código: ${qrCode}`);
          }
        } catch (err) {
          // Ignorar error si el usuario canceló
          if (err?.message !== 'Cancelado por el usuario') {
            console.error('Error al leer QR:', err);
            alert('Error al leer QR: ' + (err?.message || 'Error desconocido'));
          }
        }
      };
    }
    
    let addComboProductRow = () => {};
    let updateComboTotal = () => {};
    // Funcionalidad para combos (similar a createPriceFromSale)
    if (isCombo) {
    const comboProductsContainer = node.querySelector('#price-combo-products');
    const addComboProductBtn = node.querySelector('#price-add-combo-product');
    
    addComboProductRow = function(productData = {}) {
      const isOpenSlot = Boolean(productData.isOpenSlot);
      const row = document.createElement('div');
      row.className = `combo-product-item p-3 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-100 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md mb-2 ${isOpenSlot ? 'border-l-4 border-yellow-500 dark:border-yellow-500 theme-light:border-yellow-400' : ''}`;
      row.innerHTML = `
        <div class="flex gap-2 mb-2">
          <input type="text" class="combo-product-name flex-[2] px-1.5 py-1.5 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="Nombre del producto" value="${productData.name || ''}" />
          <input type="number" class="combo-product-qty w-20 px-1.5 py-1.5 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="Cant." value="${productData.qty || 1}" min="1" />
          <input type="number" class="combo-product-price w-30 px-1.5 py-1.5 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="Precio" step="0.01" value="${productData.unitPrice || 0}" />
          <button class="combo-product-remove px-3 py-1.5 bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-400 dark:text-red-400 hover:text-red-300 dark:hover:text-red-300 font-medium rounded-lg transition-all duration-200 border border-red-600/30 dark:border-red-600/30 theme-light:bg-red-50 theme-light:text-red-600 theme-light:hover:bg-red-100 theme-light:border-red-300">✕</button>
        </div>
        <div class="flex gap-2 mb-2 items-center">
          <label class="flex items-center gap-1.5 text-xs cursor-pointer">
            <input type="checkbox" class="combo-product-open-slot w-4 h-4 cursor-pointer" ${isOpenSlot ? 'checked' : ''} />
            <span class="text-white dark:text-white theme-light:text-slate-900">Slot abierto (se completa con QR al crear venta)</span>
          </label>
        </div>
        <div class="combo-product-item-section ${isOpenSlot ? 'hidden' : ''}">
          <div class="flex gap-2">
            <input type="text" class="combo-product-item-search flex-1 px-1.5 py-1.5 border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-white text-white dark:text-white theme-light:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="Buscar item del inventario (opcional)..." />
            <button class="combo-product-item-qr px-3 py-1.5 bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-white dark:text-white font-semibold rounded-lg transition-all duration-200 border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 theme-light:bg-slate-200 theme-light:text-slate-700 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900">📷 QR</button>
          </div>
          <div class="combo-product-item-selected mt-2 p-1.5 bg-slate-800/30 dark:bg-slate-800/30 theme-light:bg-slate-100 rounded text-xs hidden"></div>
        </div>
        <input type="hidden" class="combo-product-item-id" value="${productData.itemId?._id || ''}" />
      `;
      
      const removeBtn = row.querySelector('.combo-product-remove');
      removeBtn.onclick = () => {
        row.remove();
        updateComboTotal();
      };
      
      const openSlotCheckbox = row.querySelector('.combo-product-open-slot');
      const itemSection = row.querySelector('.combo-product-item-section');
      
      openSlotCheckbox.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        if (isChecked) {
          itemSection.classList.add('hidden');
          itemSection.classList.remove('block');
          const itemIdInput = row.querySelector('.combo-product-item-id');
          const itemSearch = row.querySelector('.combo-product-item-search');
          const itemSelected = row.querySelector('.combo-product-item-selected');
          itemIdInput.value = '';
          itemSearch.value = '';
          itemSelected.classList.add('hidden');
          itemSelected.classList.remove('block');
          row.classList.add('border-l-4', 'border-yellow-500', 'dark:border-yellow-500', 'theme-light:border-yellow-400');
        } else {
          itemSection.classList.remove('hidden');
          itemSection.classList.add('block');
          row.classList.remove('border-l-4', 'border-yellow-500', 'dark:border-yellow-500', 'theme-light:border-yellow-400');
        }
        updateComboTotal();
      });
      
      const itemSearch = row.querySelector('.combo-product-item-search');
      const itemSelected = row.querySelector('.combo-product-item-selected');
      const itemIdInput = row.querySelector('.combo-product-item-id');
      const itemQrBtn = row.querySelector('.combo-product-item-qr');
      let selectedComboItem = productData.itemId ? { _id: productData.itemId._id, sku: productData.itemId.sku, name: productData.itemId.name, stock: productData.itemId.stock, salePrice: productData.itemId.salePrice } : null;
      
      if (productData.itemId) {
        itemSearch.value = `${productData.itemId.sku || ''} - ${productData.itemId.name || ''}`;
        itemSelected.innerHTML = `
          <div class="flex justify-between items-center">
            <div><strong class="text-white dark:text-white theme-light:text-slate-900">${productData.itemId.name || productData.itemId.sku}</strong> <span class="text-xs ml-2 text-slate-400 dark:text-slate-400 theme-light:text-slate-600"><strong class="font-bold">SKU:</strong> <strong class="font-bold">${productData.itemId.sku}</strong> | Stock: ${productData.itemId.stock || 0}</span></div>
            <button class="combo-product-item-remove-btn px-1.5 py-0.5 text-xs bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-400 dark:text-red-400 hover:text-red-300 dark:hover:text-red-300 font-medium rounded-lg transition-all duration-200 border border-red-600/30 dark:border-red-600/30 theme-light:bg-red-50 theme-light:text-red-600 theme-light:hover:bg-red-100 theme-light:border-red-300">✕</button>
          </div>
        `;
        itemSelected.classList.remove('hidden');
        itemSelected.classList.add('block');
      }
      
      let searchTimeout = null;
      async function searchComboItems(query) {
        if (!query || query.length < 2) return;
        try {
          let items = [];
          try {
            items = await API.inventory.itemsList({ sku: query });
            if (items.length === 0) {
              items = await API.inventory.itemsList({ name: query });
            }
          } catch (err) {
            console.error('Error al buscar items:', err);
          }
          if (!items || items.length === 0) return;
          
          // Limpiar dropdown anterior si existe antes de crear uno nuevo
          const existingDropdown = itemSearch.parentElement.querySelector('div[style*="position:absolute"]');
          if (existingDropdown) existingDropdown.remove();
          
          const dropdown = document.createElement('div');
          dropdown.className = 'absolute z-[1000] bg-slate-800/90 dark:bg-slate-800/90 theme-light:bg-white border border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 rounded-md max-h-[200px] overflow-y-auto shadow-lg w-full mt-1';
          dropdown.replaceChildren(...items.map(item => {
            const div = document.createElement('div');
            div.className = 'p-2 cursor-pointer border-b border-slate-700/30 dark:border-slate-700/30 theme-light:border-slate-200 hover:bg-slate-700/30 dark:hover:bg-slate-700/30 theme-light:hover:bg-slate-100 transition-colors';
            div.innerHTML = `
              <div class="font-semibold text-white dark:text-white theme-light:text-slate-900">${item.name || item.sku}</div>
              <div class="text-xs mt-1 text-slate-400 dark:text-slate-400 theme-light:text-slate-600"><strong class="text-sm font-bold">SKU:</strong> <strong class="text-sm font-bold">${item.sku}</strong> | Stock: ${item.stock || 0}</div>
            `;
            div.addEventListener('click', () => {
              selectedComboItem = { _id: item._id, sku: item.sku, name: item.name, stock: item.stock, salePrice: item.salePrice };
              itemIdInput.value = item._id;
              itemSearch.value = `${item.sku} - ${item.name}`;
              itemSelected.innerHTML = `
                <div class="flex justify-between items-center">
                  <div><strong class="text-white dark:text-white theme-light:text-slate-900">${item.name}</strong> <span class="text-xs ml-2 text-slate-400 dark:text-slate-400 theme-light:text-slate-600"><strong class="font-bold">SKU:</strong> <strong class="font-bold">${item.sku}</strong> | Stock: ${item.stock || 0}</span></div>
                  <button class="combo-product-item-remove-btn px-1.5 py-0.5 text-xs bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-400 dark:text-red-400 hover:text-red-300 dark:hover:text-red-300 font-medium rounded-lg transition-all duration-200 border border-red-600/30 dark:border-red-600/30 theme-light:bg-red-50 theme-light:text-red-600 theme-light:hover:bg-red-100 theme-light:border-red-300">✕</button>
                </div>
              `;
              itemSelected.classList.remove('hidden');
              itemSelected.classList.add('block');
              const removeBtn2 = itemSelected.querySelector('.combo-product-item-remove-btn');
              if (removeBtn2) {
                removeBtn2.onclick = () => {
                  selectedComboItem = null;
                  itemIdInput.value = '';
                  itemSearch.value = '';
                  itemSelected.classList.add('hidden');
                  itemSelected.classList.remove('block');
                };
              }
              dropdown.remove();
              // Establecer el nombre del combo product con el nombre del item
              const nameInput = row.querySelector('.combo-product-name');
              if (nameInput && item.name) {
                nameInput.value = item.name;
              }
              // Establecer el precio siempre como 0 cuando se linkea a un item del inventario
              const priceInput = row.querySelector('.combo-product-price');
              priceInput.value = 0;
              updateComboTotal();
            });
            return div;
          }));
          
          const searchContainer = itemSearch.parentElement;
          searchContainer.classList.add('relative');
          searchContainer.appendChild(dropdown);
          
          setTimeout(() => {
            document.addEventListener('click', function removeDropdown(e) {
              if (!searchContainer.contains(e.target)) {
                dropdown.remove();
                document.removeEventListener('click', removeDropdown);
              }
            }, { once: true });
          }, 100);
        } catch (err) {
          console.error('Error al buscar items:', err);
        }
      }
      
      itemSearch.addEventListener('input', (e) => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
          searchComboItems(e.target.value);
        }, 300);
      });
      
      itemQrBtn.onclick = async () => {
        try {
          const { openQRForItem } = await import('./prices.js');
          const qrCode = await openQRForItem();
          if (!qrCode) return;
          
          if (qrCode.toUpperCase().startsWith('IT:')) {
            const parts = qrCode.split(':').map(p => p.trim()).filter(Boolean);
            const itemId = parts.length >= 3 ? parts[2] : null;
            if (itemId) {
              const items = await API.inventory.itemsList({});
              const item = items.find(i => String(i._id) === itemId);
              if (item) {
                selectedComboItem = { _id: item._id, sku: item.sku, name: item.name, stock: item.stock, salePrice: item.salePrice };
                itemIdInput.value = item._id;
                itemSearch.value = `${item.sku} - ${item.name}`;
                itemSelected.innerHTML = `
                  <div class="flex justify-between items-center">
                    <div><strong class="text-white dark:text-white theme-light:text-slate-900">${item.name}</strong> <span class="text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600">SKU: ${item.sku} | Stock: ${item.stock || 0}</span></div>
                    <button class="combo-product-item-remove-btn px-1.5 py-0.5 text-xs bg-red-600/20 dark:bg-red-600/20 hover:bg-red-600/40 dark:hover:bg-red-600/40 text-red-400 dark:text-red-400 hover:text-red-300 dark:hover:text-red-300 font-medium rounded-lg transition-all duration-200 border border-red-600/30 dark:border-red-600/30 theme-light:bg-red-50 theme-light:text-red-600 theme-light:hover:bg-red-100 theme-light:border-red-300">✕</button>
                  </div>
                `;
                itemSelected.classList.remove('hidden');
                itemSelected.classList.add('block');
                const removeBtn2 = itemSelected.querySelector('.combo-product-item-remove-btn');
                if (removeBtn2) {
                  removeBtn2.onclick = () => {
                    selectedComboItem = null;
                    itemIdInput.value = '';
                    itemSearch.value = '';
                    itemSelected.classList.add('hidden');
                    itemSelected.classList.remove('block');
                  };
                }
                const priceInput = row.querySelector('.combo-product-price');
                if (!priceInput.value || priceInput.value === '0') {
                  priceInput.value = item.salePrice || 0;
                }
                updateComboTotal();
                return;
              }
            }
          }
          
          const items = await API.inventory.itemsList({ sku: qrCode, limit: 1 });
          if (items && items.length > 0) {
            const item = items[0];
            selectedComboItem = { _id: item._id, sku: item.sku, name: item.name, stock: item.stock, salePrice: item.salePrice };
            itemIdInput.value = item._id;
            itemSearch.value = `${item.sku} - ${item.name}`;
            itemSelected.innerHTML = `
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div><strong>${item.name}</strong> <span class="muted">SKU: ${item.sku} | Stock: ${item.stock || 0}</span></div>
                <button class="combo-product-item-remove-btn danger" style="padding:2px 6px;font-size:10px;">✕</button>
              </div>
            `;
            itemSelected.style.display = 'block';
            const removeBtn2 = itemSelected.querySelector('.combo-product-item-remove-btn');
            if (removeBtn2) {
              removeBtn2.onclick = () => {
                selectedComboItem = null;
                itemIdInput.value = '';
                itemSearch.value = '';
                itemSelected.style.display = 'none';
              };
            }
            const priceInput = row.querySelector('.combo-product-price');
            if (!priceInput.value || priceInput.value === '0') {
              priceInput.value = item.salePrice || 0;
            }
            updateComboTotal();
          } else {
            alert('Item no encontrado');
          }
        } catch (err) {
          if (err?.message !== 'Cancelado por el usuario') {
            alert('Error al leer QR: ' + (err?.message || 'Error desconocido'));
          }
        }
      };
      
      row.querySelector('.combo-product-price').addEventListener('input', updateComboTotal);
      row.querySelector('.combo-product-qty').addEventListener('input', updateComboTotal);
      
      comboProductsContainer.appendChild(row);
    }
    
    updateComboTotal = function() {
      const products = Array.from(comboProductsContainer.querySelectorAll('.combo-product-item'));
      let total = 0;
      products.forEach(prod => {
        const qty = Number(prod.querySelector('.combo-product-qty')?.value || 1);
        const price = Number(prod.querySelector('.combo-product-price')?.value || 0);
        total += qty * price;
      });
      if (totalInput && (!totalInput.value || totalInput.value === '0' || totalInput !== document.activeElement)) {
        if (totalInput !== document.activeElement) {
          totalInput.value = total;
        }
      }
    }
    
    addComboProductBtn.onclick = () => {
      addComboProductRow();
      updateComboTotal();
    };
    
    // Inicializar con un producto por defecto
    addComboProductRow();
  }

    bindSaveToListToggle(node);
    bindPriceTemplatePicker({
      node,
      type,
      prefix: 'price',
      onSelect: (tpl) => {
        fillStandardPriceFields(node, tpl, {
          nameSelector: '#price-name',
          totalSelector: '#price-total',
          yearFromSelector: '#price-year-from',
          yearToSelector: '#price-year-to',
          laborValueSelector: '#price-labor-value',
          laborKindSelector: '#price-labor-kind'
        });
        if (isProduct) {
          const linked = tpl.itemId && typeof tpl.itemId === 'object' ? tpl.itemId : null;
          if (linked?._id) {
            applyLinkedProductUI(node, linked, {
              searchSelector: '#price-item-search',
              selectedSelector: '#price-item-selected',
              hiddenSelector: '#price-item-id',
              onSelected: (item) => { selectedItem = item; }
            });
          }
        }
        if (isCombo) {
          const comboProductsContainer = node.querySelector('#price-combo-products');
          if (comboProductsContainer) {
            comboProductsContainer.innerHTML = '';
            const rows = Array.isArray(tpl.comboProducts) ? tpl.comboProducts : [];
            if (rows.length) rows.forEach((cp) => addComboProductRow(normalizeComboProduct(cp)));
            else addComboProductRow();
            updateComboTotal();
          }
        }
      }
    });
    
    saveBtn.onclick = async () => {
      const name = nameInput.value.trim();
      let total = Number(totalInput.value) || 0;
      
      if (!name) {
        msgEl.textContent = 'El nombre es requerido';
        msgEl.className = 'mb-4 text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
        return;
      }
      
      if (total < 0) {
        msgEl.textContent = 'El precio debe ser mayor o igual a 0';
        msgEl.className = 'mb-4 text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
        return;
      }
      
      // Validar combo
      if (isCombo) {
        const comboProductsContainer = node.querySelector('#price-combo-products');
        const products = Array.from(comboProductsContainer.querySelectorAll('.combo-product-item'));
        if (products.length === 0) {
          msgEl.textContent = 'Un combo debe incluir al menos un producto';
          msgEl.className = 'mb-4 text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
          return;
        }
        
        for (const prod of products) {
          const prodName = prod.querySelector('.combo-product-name')?.value.trim();
          if (!prodName) {
            msgEl.textContent = 'Todos los productos del combo deben tener nombre';
            msgEl.className = 'mb-4 text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
            return;
          }
        }
      }
      
      try {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Guardando...';
        
        const yearFromInput = node.querySelector('#price-year-from');
        const yearToInput = node.querySelector('#price-year-to');
        const yearFrom = yearFromInput?.value?.trim() || null;
        const yearTo = yearToInput?.value?.trim() || null;
        
        // IMPORTANTE: por defecto es de un solo uso (no ensucia la lista de precios).
        const payload = {
          vehicleId: null,
          isGeneral: true,
          name: name,
          type: type,
          total: total,
          yearFrom: yearFrom || null,
          yearTo: yearTo || null,
          oneTime: !isSaveToListEnabled(node)
        };
        
        if (isProduct && selectedItem) {
          payload.itemId = selectedItem._id;
        }
        
        if (isCombo) {
          const comboProductsContainer = node.querySelector('#price-combo-products');
          const products = Array.from(comboProductsContainer.querySelectorAll('.combo-product-item'));
          payload.comboProducts = products.map(prod => {
            const isOpenSlot = prod.querySelector('.combo-product-open-slot')?.checked || false;
            return {
              name: prod.querySelector('.combo-product-name')?.value.trim() || '',
              qty: Number(prod.querySelector('.combo-product-qty')?.value || 1),
              unitPrice: Number(prod.querySelector('.combo-product-price')?.value || 0),
              itemId: isOpenSlot ? null : (prod.querySelector('.combo-product-item-id')?.value || null),
              isOpenSlot: isOpenSlot
            };
          }).filter(p => p.name);
        }
        
        // Agregar campos de mano de obra si existen
        if (isCombo || isProduct || isService) {
          const laborValueInput = node.querySelector('#price-labor-value');
          const laborKindSelect = node.querySelector('#price-labor-kind');
          if (laborValueInput && laborKindSelect) {
            const laborValue = Number(laborValueInput.value || 0) || 0;
            const laborKind = laborKindSelect.value?.trim() || '';
            if (laborValue > 0 || laborKind) {
              payload.laborValue = laborValue;
              payload.laborKind = laborKind;
            }
          }
        }
        
        // Crear el precio y obtener el precio completo con comboProducts si es combo
        const newPrice = await API.priceCreate(payload);
        
        // Agregar el precio recién creado a la cotización
        // Manejar combos correctamente igual que cuando se agrega desde la lista de precios
        if (newPrice && newPrice._id) {
          if (newPrice.type === 'combo' && newPrice.comboProducts && newPrice.comboProducts.length > 0) {
            // Agregar el combo principal
            const comboRow = quoteCtx.cloneRow();
            comboRow.querySelector('select').value = 'PRODUCTO';
            comboRow.querySelectorAll('input')[0].value = newPrice.name || '';
            comboRow.querySelectorAll('input')[1].value = 1;
            comboRow.querySelectorAll('input')[2].value = Math.round(newPrice.total || newPrice.price || 0);
            comboRow.dataset.source = 'price';
            comboRow.dataset.refId = String(newPrice._id);
            quoteCtx.updateRowSubtotal(comboRow);
            quoteCtx.rowsBox.appendChild(comboRow);
            
            // Agregar cada producto del combo
            newPrice.comboProducts.forEach(cp => {
              const row = quoteCtx.cloneRow();
              row.querySelector('select').value = 'PRODUCTO';
              // Para slots abiertos, solo mostrar el nombre (sin indicadores)
              row.querySelectorAll('input')[0].value = cp.name || '';
              row.querySelectorAll('input')[1].value = cp.qty || 1;
              row.querySelectorAll('input')[2].value = Math.round(cp.unitPrice || 0);
              row.dataset.source = cp.itemId ? 'inventory' : 'price';
              // Asegurar que refId sea un string (puede venir como objeto con _id)
              if (cp.itemId) {
                const refIdValue = typeof cp.itemId === 'object' && cp.itemId._id 
                  ? String(cp.itemId._id) 
                  : String(cp.itemId || '');
                if (refIdValue) row.dataset.refId = refIdValue;
              }
              if (cp.itemId) {
                const skuValue = typeof cp.itemId === 'object' && cp.itemId.sku 
                  ? cp.itemId.sku 
                  : (cp.sku || '');
                if (skuValue) row.dataset.sku = skuValue;
              }
              // Marcar como item del combo
              row.dataset.comboParent = String(newPrice._id);
              quoteCtx.updateRowSubtotal(row);
              quoteCtx.rowsBox.appendChild(row);
            });
          } else {
            // Item normal (servicio o producto)
            const row = quoteCtx.cloneRow();
            row.querySelector('select').value = newPrice.type === 'product' ? 'PRODUCTO' : 'SERVICIO';
            row.querySelectorAll('input')[0].value = newPrice.name || '';
            row.querySelectorAll('input')[1].value = 1;
            row.querySelectorAll('input')[2].value = Math.round(newPrice.total || newPrice.price || 0);
            row.dataset.source = 'price';
            row.dataset.refId = String(newPrice._id);
            quoteCtx.updateRowSubtotal(row);
            quoteCtx.rowsBox.appendChild(row);
          }
          
          quoteCtx.recalc();
          if (!isModal) {
            saveDraft();
          }
        }
        
        // Cerrar el modal de creación siempre después de guardar exitosamente
        // El panel integrado permanecerá abierto para agregar más items
        closeModal();
      } catch(e) {
        msgEl.textContent = 'Error: ' + (e?.message || 'Error desconocido');
        msgEl.className = 'mb-4 text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 Guardar';
      }
    };
    
    cancelBtn.onclick = () => {
      // Cerrar el modal de creación (siempre, tanto en modal como en contexto principal)
      closeModal();
      // No cerrar el panel integrado - el usuario puede querer agregar más items
    };
  }

  // ===== Renderizar QR Scanner dentro del panel integrado =====
  function renderQRScannerInline(container) {
    if (!container) return;
    
    const quoteCtx = window._modalQuoteContext || {
      rowsBox,
      cloneRow,
      updateRowSubtotal,
      recalc: recalcAll,
      vehicleId: iVehicleId?.value || null
    };
    
    container.innerHTML = `
      <div class="space-y-4">
        <div class="flex gap-2 mb-4">
          <button id="qr-single-mode-inline" class="flex-1 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold transition-all duration-200">Un solo item</button>
          <button id="qr-multi-mode-inline" class="flex-1 px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-sm font-semibold transition-all duration-200">Múltiples items</button>
          <button id="qr-finish-multi-inline" class="hidden px-3 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-semibold transition-all duration-200">Finalizar</button>
        </div>
        <div class="mb-3">
          <select id="qr-cam-inline" class="w-full px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm"></select>
        </div>
        <div class="relative bg-slate-900/50 dark:bg-slate-900/50 theme-light:bg-slate-200 rounded-lg overflow-hidden" style="aspect-ratio: 4/3;">
          <video id="qr-video-inline" autoplay playsinline muted class="w-full h-full object-cover"></video>
          <canvas id="qr-canvas-inline" class="hidden"></canvas>
        </div>
        <div id="qr-msg-inline" class="text-sm text-center text-white dark:text-white theme-light:text-slate-900 min-h-[20px]"></div>
        <div class="mt-3">
          <div class="flex gap-2">
            <input id="qr-manual-inline" type="text" placeholder="Ingresar código manualmente..." class="flex-1 px-3 py-2 bg-slate-700/50 dark:bg-slate-700/50 theme-light:bg-white border border-slate-600/50 dark:border-slate-600/50 theme-light:border-slate-300 rounded-lg text-white dark:text-white theme-light:text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            <button id="qr-add-manual-inline" class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold transition-all duration-200">Agregar</button>
          </div>
        </div>
        <div class="mt-3">
          <h5 class="text-sm font-semibold text-white dark:text-white theme-light:text-slate-900 mb-2">Historial escaneado:</h5>
          <ul id="qr-history-inline" class="max-h-32 overflow-y-auto bg-slate-900/30 dark:bg-slate-900/30 theme-light:bg-slate-100 rounded-lg p-2 space-y-1 text-xs text-slate-400 dark:text-slate-400 theme-light:text-slate-600"></ul>
        </div>
      </div>
    `;
    
    const video = container.querySelector('#qr-video-inline');
    const canvas = container.querySelector('#qr-canvas-inline');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const sel = container.querySelector('#qr-cam-inline');
    const msg = container.querySelector('#qr-msg-inline');
    const list = container.querySelector('#qr-history-inline');
    const singleModeBtn = container.querySelector('#qr-single-mode-inline');
    const multiModeBtn = container.querySelector('#qr-multi-mode-inline');
    const finishMultiBtn = container.querySelector('#qr-finish-multi-inline');
    const manualInput = container.querySelector('#qr-manual-inline');
    const manualBtn = container.querySelector('#qr-add-manual-inline');
    
    let stream = null, running = false, detector = null, lastCode = '', lastTs = 0;
    let multiMode = false;
    let cameraDisabled = false;
    
    async function fillCams() {
      try {
        const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        if (isMobile) {
          const defaultOpt = document.createElement('option');
          defaultOpt.value = '';
          defaultOpt.textContent = 'Cámara trasera (automática)';
          sel.replaceChildren(defaultOpt);
          sel.value = '';
          return;
        }
        try {
          const devs = await navigator.mediaDevices.enumerateDevices();
          const cams = devs.filter(d => d.kind === 'videoinput');
          if (cams.length === 0) {
            const defaultOpt = document.createElement('option');
            defaultOpt.value = '';
            defaultOpt.textContent = 'Cámara predeterminada';
            sel.replaceChildren(defaultOpt);
            sel.value = '';
            return;
          }
          sel.replaceChildren(...cams.map((c, i) => {
            const o = document.createElement('option');
            o.value = c.deviceId;
            o.textContent = c.label || ('Cam ' + (i + 1));
            return o;
          }));
        } catch (enumErr) {
          console.warn('Error al enumerar dispositivos:', enumErr);
          const defaultOpt = document.createElement('option');
          defaultOpt.value = '';
          defaultOpt.textContent = 'Cámara predeterminada';
          sel.replaceChildren(defaultOpt);
          sel.value = '';
        }
      } catch (err) {
        console.error('Error al cargar cámaras:', err);
        const defaultOpt = document.createElement('option');
        defaultOpt.value = '';
        defaultOpt.textContent = 'Cámara predeterminada';
        sel.replaceChildren(defaultOpt);
        sel.value = '';
      }
    }
    
    function stop() {
      try {
        video.pause();
        video.srcObject = null;
      } catch {}
      try {
        (stream?.getTracks() || []).forEach(t => t.stop());
      } catch {}
      running = false;
      stream = null;
    }
    
    async function start() {
      try {
        stop();
        const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        let videoConstraints;
        if (sel.value && sel.value.trim() !== '') {
          videoConstraints = { deviceId: { exact: sel.value } };
        } else if (isMobile) {
          videoConstraints = {
            facingMode: 'environment',
            width: { ideal: 1280 },
            height: { ideal: 720 }
          };
        } else {
          videoConstraints = true;
        }
        const cs = { video: videoConstraints, audio: false };
        msg.textContent = 'Solicitando acceso a la cámara...';
        msg.className = 'text-sm text-white dark:text-white theme-light:text-slate-900';
        stream = await navigator.mediaDevices.getUserMedia(cs);
        video.setAttribute('playsinline', 'true');
        video.setAttribute('webkit-playsinline', 'true');
        video.setAttribute('x5-playsinline', 'true');
        video.muted = true;
        video.srcObject = stream;
        await new Promise((resolve, reject) => {
          video.onloadedmetadata = () => {
            video.play().then(resolve).catch(reject);
          };
          video.onerror = reject;
          setTimeout(() => {
            if (video.readyState >= 2) {
              video.play().then(resolve).catch(reject);
            } else {
              reject(new Error('Timeout esperando video'));
            }
          }, 10000);
        });
        running = true;
        if (window.BarcodeDetector) {
          detector = new BarcodeDetector({ formats: ['qr_code'] });
          tickNative();
        } else {
          tickCanvas();
        }
        msg.textContent = '';
      } catch (e) {
        console.error('Error al iniciar cámara:', e);
        let errorMsg = '';
        if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
          errorMsg = '❌ Permisos de cámara denegados.';
        } else if (e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError') {
          errorMsg = '❌ No se encontró ninguna cámara.';
        } else if (e.name === 'NotReadableError' || e.name === 'TrackStartError') {
          errorMsg = '❌ La cámara está siendo usada por otra aplicación.';
        } else {
          errorMsg = '❌ Error: ' + (e?.message || 'Error desconocido');
        }
        msg.textContent = errorMsg;
        msg.className = 'text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
        running = false;
      }
    }
    
    function accept(value) {
      if (cameraDisabled) return false;
      const normalized = String(value || '').trim().toUpperCase();
      const t = Date.now();
      if (lastCode === normalized && t - lastTs < 2000) return false;
      lastCode = normalized;
      lastTs = t;
      return true;
    }
    
    function parseInventoryCode(raw) {
      const text = String(raw || '').trim();
      if (!text) return { itemId: '', sku: '', raw: text };
      const upper = text.toUpperCase();
      if (upper.startsWith('IT:')) {
        const parts = text.split(':').map(p => p.trim()).filter(Boolean);
        return {
          companyId: parts[1] || '',
          itemId: parts[2] || '',
          sku: parts[3] || ''
        };
      }
      const match = text.match(/[a-f0-9]{24}/i);
      return { companyId: '', itemId: match ? match[0] : '', sku: '', raw: text };
    }
    
    function playConfirmSound() {
      try {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        oscillator.frequency.value = 800;
        oscillator.type = 'sine';
        gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.1);
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.1);
      } catch (err) {
        console.warn('No se pudo reproducir sonido:', err);
      }
    }
    
    function showItemAddedPopup() {
      const popup = document.createElement('div');
      popup.textContent = '✓ Item agregado!';
      popup.className = 'fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-green-500/95 text-white px-10 py-5 rounded-xl text-lg font-semibold z-[10000] shadow-lg pointer-events-none animate-[fadeInOut_1.5s_ease-in-out]';
      if (!document.getElementById('qr-popup-style')) {
        const style = document.createElement('style');
        style.id = 'qr-popup-style';
        style.textContent = `
          @keyframes fadeInOut {
            0%, 100% { opacity: 0; transform: translate(-50%, -50%) scale(0.9); }
            50% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
          }
        `;
        document.head.appendChild(style);
      }
      document.body.appendChild(popup);
      setTimeout(() => {
        popup.remove();
      }, 1500);
    }
    
    async function handleCode(raw, fromManual = false) {
      const text = String(raw || '').trim();
      if (!text) return;
      if (!fromManual && !accept(text)) return;
      
      cameraDisabled = true;
      const li = document.createElement('li');
      li.textContent = text;
      list.prepend(li);
      const parsed = parseInventoryCode(text);
      try {
        let it = null;
        if (parsed.itemId) {
          const items = await API.inventory.itemsList({});
          it = items.find(i => String(i._id) === parsed.itemId);
        } else {
          const candidate = (parsed.sku || text).toUpperCase();
          const items = await API.inventory.itemsList({ sku: candidate, limit: 1 });
          it = items[0];
        }
        if (!it) {
          msg.textContent = 'Item no encontrado en inventario.';
          msg.className = 'text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
          setTimeout(() => {
            cameraDisabled = false;
          }, 2000);
          return;
        }
        const row = quoteCtx.cloneRow();
        row.querySelector('select').value = 'PRODUCTO';
        row.querySelectorAll('input')[0].value = it.name || it.sku || text;
        row.querySelectorAll('input')[1].value = 1;
        row.querySelectorAll('input')[2].value = Math.round(it.salePrice || 0);
        row.dataset.source = 'inventory';
        if (it._id) row.dataset.refId = String(it._id);
        if (it.sku) row.dataset.sku = it.sku;
        quoteCtx.updateRowSubtotal(row);
        quoteCtx.rowsBox.appendChild(row);
        quoteCtx.recalc();
        playConfirmSound();
        showItemAddedPopup();
        if (!multiMode && !fromManual) {
          setTimeout(() => {
            stop();
          }, 1500);
        }
        setTimeout(() => {
          cameraDisabled = false;
        }, 2000);
        msg.textContent = '';
      } catch (e) {
        msg.textContent = e?.message || 'No se pudo agregar';
        msg.className = 'text-sm text-red-500 dark:text-red-400 theme-light:text-red-600';
        setTimeout(() => {
          cameraDisabled = false;
        }, 2000);
      }
    }
    
    function onCode(code) {
      handleCode(code);
    }
    
    async function tickNative() {
      if (!running || cameraDisabled) return;
      try {
        const codes = await detector.detect(video);
        if (codes?.[0]?.rawValue) onCode(codes[0].rawValue);
      } catch (e) {}
      requestAnimationFrame(tickNative);
    }
    
    function tickCanvas() {
      if (!running || cameraDisabled) return;
      try {
        const w = video.videoWidth | 0, h = video.videoHeight | 0;
        if (!w || !h) {
          requestAnimationFrame(tickCanvas);
          return;
        }
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        if (window.jsQR) {
          const qr = window.jsQR(img.data, w, h);
          if (qr && qr.data) onCode(qr.data);
        }
      } catch (e) {}
      requestAnimationFrame(tickCanvas);
    }
    
    singleModeBtn?.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      multiMode = false;
      singleModeBtn.style.display = 'none';
      multiModeBtn.style.display = 'none';
      if (finishMultiBtn) finishMultiBtn.style.display = 'none';
      msg.textContent = 'Modo un solo item. Escanea un item y se cerrará automáticamente.';
      await fillCams();
      await start();
    });
    
    multiModeBtn?.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      multiMode = true;
      singleModeBtn.style.display = 'none';
      multiModeBtn.style.display = 'none';
      if (finishMultiBtn) finishMultiBtn.style.display = 'inline-block';
      msg.textContent = 'Modo múltiples items activado. Escanea varios items seguidos.';
      await fillCams();
      await start();
    });
    
    finishMultiBtn?.addEventListener('click', () => {
      multiMode = false;
      singleModeBtn.style.display = 'inline-block';
      multiModeBtn.style.display = 'inline-block';
      if (finishMultiBtn) finishMultiBtn.style.display = 'none';
      msg.textContent = 'Modo múltiples items desactivado.';
      stop();
    });
    
    if (finishMultiBtn) finishMultiBtn.style.display = 'none';
    
    manualBtn?.addEventListener('click', () => {
      const val = manualInput?.value.trim();
      if (!val) return;
      handleCode(val, true);
      manualInput.value = '';
      manualInput.focus();
    });
    
    manualInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const val = manualInput.value.trim();
        if (val) {
          handleCode(val, true);
          manualInput.value = '';
        }
      }
    });
    
    fillCams();
  }
  
  // ===== Renderizar vista manual dentro del panel integrado =====
  function renderManualViewInline(container, vehicleId) {
    if (!container) return;
    
    const isModal = !!window._modalQuoteContext;
    // Ya no requerimos vehículo para mostrar precios - ahora son generales
    let currentView = 'prices'; // Por defecto mostrar lista de precios
    
    function renderView() {
      container.innerHTML = `
        <div class="space-y-4">
          <div class="flex gap-2 border-b-2 border-slate-700/50 dark:border-slate-700/50 theme-light:border-slate-300 pb-2">
            <button type="button" id="nav-prices-inline" class="q-quote-nav-tab flex-1 px-3 py-2 rounded-t-lg border-none font-semibold cursor-pointer transition-all duration-200 ${currentView === 'prices' ? 'q-quote-nav-tab--active bg-gradient-to-r from-blue-600 to-blue-700 dark:from-blue-600 dark:to-blue-700 theme-light:from-blue-500 theme-light:to-blue-600 text-white' : 'bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-slate-200 dark:text-slate-200 theme-light:bg-slate-200 theme-light:text-slate-800 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900'}">
              💰 Lista de precios
            </button>
            <button type="button" id="nav-inventory-inline" class="q-quote-nav-tab flex-1 px-3 py-2 rounded-t-lg border-none font-semibold cursor-pointer transition-all duration-200 ${currentView === 'inventory' ? 'q-quote-nav-tab--active bg-gradient-to-r from-blue-600 to-blue-700 dark:from-blue-600 dark:to-blue-700 theme-light:from-blue-500 theme-light:to-blue-600 text-white' : 'bg-slate-700/50 dark:bg-slate-700/50 hover:bg-slate-700 dark:hover:bg-slate-700 text-slate-200 dark:text-slate-200 theme-light:bg-slate-200 theme-light:text-slate-800 theme-light:hover:bg-slate-300 theme-light:hover:text-slate-900'}">
              📦 Inventario
            </button>
          </div>
          <div id="manual-content-inline" class="min-h-[300px] max-h-[50vh] overflow-y-auto custom-scrollbar"></div>
        </div>
      `;
      
      const navPrices = container.querySelector('#nav-prices-inline');
      const navInventory = container.querySelector('#nav-inventory-inline');
      const content = container.querySelector('#manual-content-inline');
      
      navPrices.onclick = () => {
        currentView = 'prices';
        renderView();
      };
      
      navInventory.onclick = () => {
        currentView = 'inventory';
        renderView();
      };
      
      // Renderizar contenido según la vista actual
      if (currentView === 'prices') {
        renderPricesViewForQuote(content, vehicleId, isModal);
      } else {
        renderInventoryViewForQuote(content, isModal);
      }
    }
    
    renderView();
  }


  // ===== Altura panel derecho =====
  function syncSummaryHeight(){
    if(!qData || !qSummary) return;
    const h=qData.offsetHeight; if(h){ qSummary.style.maxHeight=h+'px'; qSummary.style.overflowY='auto'; }
  }

  // ====== Auto-completar por placa ======
  function setupPlateAutofill(){
    if(!iPlate) return;
    let lastPlateFetched='';
    let timer=null;
    function normPlate(p){ return (p||'').trim().toUpperCase(); }
    async function fetchProfile(plate){
      const normalized = String(plate||'').trim().toUpperCase();
      // Solo buscar cuando la placa esté completa (6 caracteres)
      if(!normalized || normalized.length !== 6) return;
      if(normalized === lastPlateFetched) return;
      lastPlateFetched = normalized;
      try {
        let prof = await API.sales.profileByPlate(normalized);
        if(!prof) { // intento fuzzy si no encontró exacto
          prof = await API.sales.profileByPlate(normalized, { fuzzy:true });
        }
        if(!prof) return; // nada que completar
        applyProfile(prof);
      } catch(e){
        console.warn('[quotes] profile lookup error', e?.message||e);
      }
    }
    async function applyProfile(prof){
      try {
        // Campos de cliente
        if(prof.customer){
          if(!dirty.clientName && !iClientName.value) iClientName.value = prof.customer.name || iClientName.value;
          if(!dirty.clientPhone && !iClientPhone.value) iClientPhone.value = prof.customer.phone || iClientPhone.value;
          if(!dirty.clientEmail && !iClientEmail.value) iClientEmail.value = prof.customer.email || iClientEmail.value;
          const idEl = document.getElementById('q-client-id');
          if (idEl && !idEl.value && prof.customer.idNumber) idEl.value = prof.customer.idNumber;
        }
        // Campos de vehículo
        if(prof.vehicle){
          if(!dirty.brand && !iBrand.value) iBrand.value = prof.vehicle.brand || iBrand.value;
          if(!dirty.line && !iLine.value) iLine.value = prof.vehicle.line || iLine.value;
          if(!dirty.year && !iYear.value && prof.vehicle.year) iYear.value = prof.vehicle.year;
          if(!dirty.cc && !iCc.value && prof.vehicle.engine) iCc.value = prof.vehicle.engine; // engine -> cc
          
          // NO autocompletar kilometraje - solo mostrar placeholder con último kilometraje si existe
          if(iMileage) {
            // Solo limpiar si el campo no ha sido modificado manualmente
            if(!iMileage.dataset.dirty && !iMileage.value) {
              iMileage.value = '';
            }
            // Mostrar placeholder con último kilometraje si existe
            if(prof.vehicle.mileage != null && prof.vehicle.mileage !== '') {
              iMileage.placeholder = `Último: ${prof.vehicle.mileage}`;
            } else {
              iMileage.placeholder = '';
            }
          }
          
          // Si el perfil tiene vehicleId, cargar y seleccionar el vehículo
          if(prof.vehicle.vehicleId && iVehicleId) {
            try {
              const vehicle = await API.vehicles.get(prof.vehicle.vehicleId);
              if (vehicle) {
                selectedQuoteVehicle = vehicle;
                iVehicleId.value = vehicle._id;
                if (iVehicleSearch) iVehicleSearch.value = `${vehicle.make} ${vehicle.line} ${vehicle.displacement}`;
                if (iVehicleSelected) {
                  iVehicleSelected.innerHTML = `
                    <span class="text-green-500 dark:text-green-400 theme-light:text-green-600">✓</span> 
                    <strong>${vehicle.make} ${vehicle.line}</strong> - Cilindraje: ${vehicle.displacement}${vehicle.modelYear ? ` | Modelo: ${vehicle.modelYear}` : ''}
                  `;
                }
                if (!dirty.brand && !iBrand.value) iBrand.value = vehicle.make || '';
                if (!dirty.line && !iLine.value) iLine.value = vehicle.line || '';
                if (!dirty.cc && !iCc.value) iCc.value = vehicle.displacement || '';
              }
            } catch (err) {
              console.warn('[quotes] No se pudo cargar vehículo del perfil:', err);
            }
          } else if (prof.vehicle.brand && prof.vehicle.line && prof.vehicle.engine) {
            // Si no tiene vehicleId pero tiene marca/línea/cilindraje, buscar en la BD
            try {
              const searchResult = await API.vehicles.search({ 
                q: `${prof.vehicle.brand} ${prof.vehicle.line} ${prof.vehicle.engine}`, 
                limit: 1 
              });
              if (searchResult?.items?.length > 0) {
                const vehicle = searchResult.items[0];
                selectedQuoteVehicle = vehicle;
                iVehicleId.value = vehicle._id;
                if (iVehicleSearch) iVehicleSearch.value = `${vehicle.make} ${vehicle.line} ${vehicle.displacement}`;
                if (iVehicleSelected) {
                  iVehicleSelected.innerHTML = `
                    <span class="text-green-500 dark:text-green-400 theme-light:text-green-600">✓</span> 
                    <strong>${vehicle.make} ${vehicle.line}</strong> - Cilindraje: ${vehicle.displacement}${vehicle.modelYear ? ` | Modelo: ${vehicle.modelYear}` : ''}
                  `;
                }
              }
            } catch (err) {
              console.warn('[quotes] No se pudo buscar vehículo:', err);
            }
          }
        }
        recalcAll();
      } catch(err){ console.warn('[quotes] applyProfile error', err); }
    }
    function schedule(){
      clearTimeout(timer);
      const plate = normPlate(iPlate.value);
      // No programar búsqueda hasta que haya una placa completa
      if (!plate || plate.length !== 6) return;
      timer=setTimeout(()=>fetchProfile(plate), 450);
    }
    iPlate.addEventListener('input', ()=>schedule());
    iPlate.addEventListener('blur', ()=>fetchProfile(normPlate(iPlate.value)));
    iPlate.addEventListener('keydown', (e)=>{ 
      if(e.key==='Enter'){ 
        e.preventDefault(); 
        const plate = normPlate(iPlate.value);
        if (plate && plate.length === 6) {
          fetchProfile(plate);
        }
      }
    });
  }
  // ====== Auto-completar por identificación ======
  function setupIdAutofill(){
    const iId = document.getElementById('q-client-id') || null;
    if (!iId) return;
    let lastId = '';
    let timer = null;
    function schedule(){
      clearTimeout(timer);
      timer = setTimeout(fetchProfileById, 450);
    }
    async function fetchProfileById(){
      const id = String(iId.value || '').trim();
      if (!id || id === lastId) return;
      lastId = id;
      try{
        const prof = await API.profiles.byId(id);
        if (!prof) return;
        if (prof.customer){
          if(!dirty.clientName && !iClientName.value) iClientName.value = prof.customer.name || iClientName.value;
          if(!dirty.clientPhone && !iClientPhone.value) iClientPhone.value = prof.customer.phone || iClientPhone.value;
          if(!dirty.clientEmail && !iClientEmail.value) iClientEmail.value = prof.customer.email || iClientEmail.value;
        }
        if (prof.vehicle){
          if(!dirty.brand && !iBrand.value) iBrand.value = prof.vehicle.brand || iBrand.value;
          if(!dirty.line && !iLine.value) iLine.value = prof.vehicle.line || iLine.value;
          if(!dirty.year && !iYear.value && prof.vehicle.year) iYear.value = prof.vehicle.year;
          if(!dirty.cc && !iCc.value && prof.vehicle.engine) iCc.value = prof.vehicle.engine;
        }
        recalcAll();
      }catch(e){ console.warn('[quotes] lookup by ID failed', e?.message||e); }
    }
    iId.addEventListener('input', schedule);
    iId.addEventListener('blur', fetchProfileById);
    iId.addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); fetchProfileById(); }});
  }

    // Inicialización de la página
  ensureInit().then(() => {
    setupPlateAutofill();
    setupIdAutofill();
    const params = new URLSearchParams(window.location.search);
    const plateParam = String(params.get('plate') || '').trim().toUpperCase();
    const diagnosisId = String(params.get('diagnosisId') || '').trim();
    if (plateParam && iPlate) {
      iPlate.value = plateParam;
      iPlate.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (diagnosisId) loadDiagnosisNotes(diagnosisId);
  });
}

function escapeQuoteHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadDiagnosisNotes(diagnosisId) {
  const box = document.getElementById('q-dx-notes');
  const list = document.getElementById('q-dx-notes-list');
  if (!box || !list) return;
  try {
    const data = await API.get(`/api/v1/technician-reviews/${encodeURIComponent(diagnosisId)}`);
    const notes = Array.isArray(data?.notes) ? data.notes : [];
    const generalNote = String(data?.generalNote || '').trim();
    if (!notes.length && !generalNote) {
      box.classList.add('hidden');
      return;
    }
    const rows = notes.map((item) => {
      const rating = item.ratingLabel && item.ratingLabel !== 'Sin revisar' ? ` · ${escapeQuoteHtml(item.ratingLabel)}` : '';
      return `<li class="leading-snug"><span class="font-semibold">${escapeQuoteHtml(item.title || '')}</span>${rating}: ${escapeQuoteHtml(item.note || '')}</li>`;
    });
    if (generalNote) rows.push(`<li class="leading-snug"><span class="font-semibold">Anotaciones</span>: ${escapeQuoteHtml(generalNote)}</li>`);
    list.innerHTML = rows.join('');
    box.classList.remove('hidden');
  } catch (error) {
    console.warn('[quotes] diagnosis notes', error?.message || error);
    box.classList.add('hidden');
  }
}




