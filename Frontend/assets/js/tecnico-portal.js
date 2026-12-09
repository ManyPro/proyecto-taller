(function () {
  'use strict';

  const API_BASE = window.BACKEND_URL || window.API_BASE || '';
  const TOKEN_KEY = 'taller.tech.token';
  const EMAIL_KEY = 'taller.tech.email';

  const state = { sale: null, diagnosis: null, checklist: [], jobsView: false, jobsSignature: '' };
  let jobsTimer = null;

  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
  }
  function setToken(value) {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  }

  async function api(path, options = {}) {
    const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
    if (token()) headers.Authorization = `Bearer ${token()}`;
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    if (res.status === 401) {
      setToken('');
      if (document.body.dataset.page !== 'tech-login') window.location.href = 'tecnico-login.html';
    }
    const isPdf = (res.headers.get('content-type') || '').includes('pdf');
    if (isPdf) {
      if (!res.ok) throw new Error('No se pudo abrir el comprobante');
      return res.blob();
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || body.message || `HTTP ${res.status}`);
    return body;
  }

  function money(n) {
    return Number(n || 0).toLocaleString('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
  }
  function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  }
  function dateLabel(value) {
    if (!value) return '-';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '-' : date.toLocaleDateString('es-CO', { timeZone: 'America/Bogota' });
  }

  const page = document.body.dataset.page;
  if (page === 'tech-login') setupLogin();
  if (page === 'tech-home') setupHome();

  function setupLogin() {
    const form = document.getElementById('techLoginForm');
    const feedback = document.getElementById('techLoginFeedback');
    const saved = localStorage.getItem(EMAIL_KEY) || '';
    const emailInput = document.getElementById('techEmail');
    if (emailInput && saved) emailInput.value = saved;
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = document.getElementById('techLoginButton');
      button.disabled = true;
      feedback.className = 'tp-feedback';
      feedback.textContent = '';
      try {
        const email = document.getElementById('techEmail').value.trim();
        const data = await api('/api/v1/auth/company/technician/login', {
          method: 'POST',
          body: JSON.stringify({
            email,
            username: document.getElementById('techUsername').value.trim(),
            pin: document.getElementById('techPin').value.trim()
          })
        });
        setToken(data.token);
        localStorage.setItem(EMAIL_KEY, email);
        window.location.href = 'tecnico.html';
      } catch (err) {
        feedback.className = 'tp-feedback error';
        feedback.textContent = err.message || 'No se pudo entrar';
      } finally {
        button.disabled = false;
      }
    });
  }

  async function setupHome() {
    if (!token()) {
      window.location.href = 'tecnico-login.html';
      return;
    }
    document.getElementById('techLogout')?.addEventListener('click', () => {
      setToken('');
      window.location.href = 'tecnico-login.html';
    });
    document.getElementById('techBack')?.addEventListener('click', () => showTab('jobs'));
    document.body.classList.add('theme-light');
    document.body.dataset.theme = 'light';
    document.getElementById('tabJobs')?.addEventListener('click', () => showTab('jobs'));
    document.getElementById('tabLabor')?.addEventListener('click', () => showTab('labor'));
    try {
      const me = await api('/api/v1/technician/me');
      document.getElementById('techHello').textContent = me.technician?.name || 'Técnico';
      document.getElementById('techCompany').textContent = me.company?.name || '';
      await loadJobs();
    } catch (err) {
      document.getElementById('jobsPanel').textContent = err.message || 'No se pudo cargar el portal';
    }
  }

  function showTab(name) {
    document.getElementById('jobsPanel')?.classList.toggle('hidden', name !== 'jobs');
    document.getElementById('laborPanel')?.classList.toggle('hidden', name !== 'labor');
    document.getElementById('tabJobs')?.classList.toggle('tp-btn-primary', name === 'jobs');
    document.getElementById('tabJobs')?.classList.toggle('tp-btn-secondary', name !== 'jobs');
    document.getElementById('tabLabor')?.classList.toggle('tp-btn-primary', name === 'labor');
    document.getElementById('tabLabor')?.classList.toggle('tp-btn-secondary', name !== 'labor');
    if (name === 'jobs') loadJobs();
    if (name === 'labor') {
      state.jobsView = false;
      setBackVisible(true);
      loadLabor();
    }
  }

  function setBackVisible(show) {
    document.getElementById('techBack')?.classList.toggle('hidden', !show);
  }

  function watchJobs() {
    if (jobsTimer) return;
    jobsTimer = setInterval(() => {
      if (state.jobsView) loadJobs(true);
    }, 7000);
  }

  async function loadJobs(silent) {
    const panel = document.getElementById('jobsPanel');
    state.jobsView = true;
    watchJobs();
    const data = await api('/api/v1/technician/sales/open');
    if (!state.jobsView) return;
    const sales = data.sales || [];
    const signature = sales.map((sale) => `${sale.id}:${sale.progress || 'none'}`).join('|');
    if (silent === true && signature === state.jobsSignature) return;
    setBackVisible(false);
    state.jobsSignature = signature;
    if (!sales.length) {
      panel.innerHTML = '<p>No hay ventas abiertas.</p>';
      return;
    }
    panel.innerHTML = `
      <p class="tp-legend"><span><i style="background:#ef4444"></i>Sin empezar</span><span><i style="background:#f97316"></i>Borrador</span><span><i style="background:#22c55e"></i>Reporte listo</span></p>
      <div class="tp-bubbles">${sales.map((sale) => `
      <button type="button" class="tp-bubble ${bubbleClass(sale.progress)}" data-sale="${sale.id}">
        <strong>${escapeHtml(sale.plate)}</strong>
      </button>
    `).join('')}</div>`;
    panel.querySelectorAll('[data-sale]').forEach((button) => {
      button.addEventListener('click', () => openSale(button.dataset.sale));
    });
  }

  function bubbleClass(progress) {
    if (progress === 'done') return 'tp-done';
    if (progress === 'draft') return 'tp-draft';
    return 'tp-empty';
  }

  function statusLabel(status) {
    if (status === 'draft') return 'Borrador';
    if (status === 'submitted') return 'En revisión';
    if (status === 'published') return 'Publicado';
    return 'Sin planilla';
  }

  async function openSale(saleId) {
    state.jobsView = false;
    const panel = document.getElementById('jobsPanel');
    panel.innerHTML = '<p>Cargando planilla...</p>';
    const data = await api(`/api/v1/technician/diagnosis?saleId=${encodeURIComponent(saleId)}`);
    state.sale = data.sale;
    state.diagnosis = data.diagnosis;
    state.checklist = data.checklist || [];
    renderSheet();
  }

  function sectionValue(id) {
    return (state.diagnosis?.sections || []).find((section) => section.id === id) || {};
  }

  function renderSheet() {
    const panel = document.getElementById('jobsPanel');
    const locked = state.diagnosis?.status && state.diagnosis.status !== 'draft';
    const sale = state.sale || {};
    setBackVisible(true);
    panel.innerHTML = `
      <div class="tp-sheet">
      <h2 style="margin: 0 0 4px;">${escapeHtml(sale.plate || '')}</h2>
      <p style="margin: 0 0 12px;">${escapeHtml(sale.customer || '')} ${escapeHtml(sale.vehicle || '')}</p>
      ${state.diagnosis?.reviewNote ? `<p class="tp-feedback error">La empresa devolvió la planilla: ${escapeHtml(state.diagnosis.reviewNote)}</p>` : ''}
      <label class="tp-label">Kilometraje
        <input id="sheetMileage" class="tp-input" type="number" min="0" ${locked ? 'disabled' : ''} value="${state.diagnosis?.mileage ?? sale.mileage ?? ''}" />
      </label>
      ${state.checklist.map((section) => {
        const current = sectionValue(section.id);
        return `<div class="tp-section">
          <strong>${escapeHtml(section.title)}</strong>
          <div class="tp-rates">
            ${['bien', 'regular', 'mal'].map((rating) => `
              <label><input type="radio" name="rate-${section.id}" value="${rating}" ${current.rating === rating ? 'checked' : ''} ${locked ? 'disabled' : ''}/> ${rating[0].toUpperCase()}${rating.slice(1)}</label>
            `).join('')}
          </div>
          <textarea class="tp-input tp-note" data-note="${section.id}" maxlength="500" ${locked ? 'disabled' : ''} placeholder="Nota de este apartado">${escapeHtml(current.note || '')}</textarea>
        </div>`;
      }).join('')}
      <div class="tp-extra">
        <strong>Anotaciones</strong>
        <p style="margin:4px 0 0;font-size:.85rem;color:#64748b;">Algo que no entra en la lista.</p>
        <textarea id="sheetGeneralNote" class="tp-input tp-extra-note" maxlength="1000" ${locked ? 'disabled' : ''} placeholder="Notas libres del vehículo">${escapeHtml(state.diagnosis?.generalNote || '')}</textarea>
      </div>
      </div>
      <div id="reportBox"></div>
      <div id="sheetFeedback" class="tp-feedback"></div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top: 12px;">
        ${locked ? '' : '<button type="button" id="saveDraft" class="tp-btn tp-btn-secondary">Guardar borrador</button>'}
        ${locked ? '' : '<button type="button" id="makeReport" class="tp-btn tp-btn-secondary">Generar reporte</button>'}
        ${locked ? '' : '<button type="button" id="sendSheet" class="tp-btn tp-btn-primary">Enviar a la empresa</button>'}
        <button type="button" id="printReport" class="tp-btn tp-btn-secondary">Imprimir reporte</button>
      </div>
    `;
    renderReport(state.diagnosis?.report);
    document.getElementById('saveDraft')?.addEventListener('click', () => persist(false));
    document.getElementById('sendSheet')?.addEventListener('click', () => persist(true));
    document.getElementById('makeReport')?.addEventListener('click', makeReport);
    document.getElementById('printReport')?.addEventListener('click', printReport);
  }

  function collectSections() {
    return state.checklist.map((section) => ({
      id: section.id,
      rating: document.querySelector(`input[name="rate-${section.id}"]:checked`)?.value || '',
      note: document.querySelector(`[data-note="${section.id}"]`)?.value || ''
    }));
  }

  async function persist(submit) {
    const feedback = document.getElementById('sheetFeedback');
    feedback.className = 'tp-feedback';
    feedback.textContent = submit ? 'Enviando...' : 'Guardando...';
    try {
      const data = await api('/api/v1/technician/diagnosis', {
        method: 'PUT',
        body: JSON.stringify({
          saleId: state.sale.id,
          mileage: document.getElementById('sheetMileage')?.value,
          generalNote: document.getElementById('sheetGeneralNote')?.value || '',
          sections: collectSections(),
          submit
        })
      });
      state.diagnosis = data.diagnosis;
      feedback.textContent = submit ? 'Enviado. La empresa lo revisa antes de publicarlo.' : 'Borrador guardado.';
      if (submit) renderSheet();
    } catch (err) {
      feedback.className = 'tp-feedback error';
      feedback.textContent = err.message || 'No se pudo guardar';
    }
  }

  async function makeReport() {
    const feedback = document.getElementById('sheetFeedback');
    feedback.className = 'tp-feedback';
    feedback.textContent = 'Guardando y generando el reporte...';
    try {
      const saved = await api('/api/v1/technician/diagnosis', {
        method: 'PUT',
        body: JSON.stringify({
          saleId: state.sale.id,
          mileage: document.getElementById('sheetMileage')?.value,
          generalNote: document.getElementById('sheetGeneralNote')?.value || '',
          sections: collectSections(),
          submit: false
        })
      });
      const data = await api(`/api/v1/technician/diagnosis/${saved.diagnosis.id}/report`, { method: 'POST' });
      state.diagnosis = data.diagnosis;
      renderReport(state.diagnosis.report);
      feedback.textContent = 'Reporte listo. Revísalo y luego envíalo a la empresa.';
    } catch (err) {
      feedback.className = 'tp-feedback error';
      feedback.textContent = err.message || 'No se pudo generar el reporte';
    }
  }

  function renderReport(report) {
    const box = document.getElementById('reportBox');
    if (!box) return;
    if (!report) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `
      <div class="tp-section">
        <h3 style="margin-top:0;">${escapeHtml(report.headline || 'Informe')}</h3>
        <p>${escapeHtml(report.vehicleLine || '')}</p>
        ${(report.sections || []).map((section) => `<p><strong>${escapeHtml(section.title)} · ${escapeHtml(section.rating)}</strong><br>${escapeHtml(section.text || '')}</p>`).join('')}
        <p><strong>Resumen</strong><br>${escapeHtml(report.summary || '')}</p>
        ${(report.recommendations || []).length ? `<p><strong>Recomendaciones</strong></p><ul>${report.recommendations.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
      </div>
    `;
  }

  async function printReport() {
    if (!state.diagnosis?.report || !state.diagnosis?.id) {
      alert('Todavía no hay un reporte generado.');
      return;
    }
    try {
      const blob = await api(`/api/v1/technician/diagnosis/${state.diagnosis.id}/pdf`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      alert(err.message || 'No se pudo abrir el PDF');
    }
  }

  async function loadLabor() {
    const panel = document.getElementById('laborPanel');
    panel.innerHTML = '<p>Cargando mano de obra...</p>';
    try {
      const data = await api('/api/v1/technician/labor');
      const period = data.period
        ? `${dateLabel(data.period.startDate)} – ${dateLabel(data.period.endDate)}`
        : 'Sin período abierto';
      const lines = (data.lines || []).map((line) => `<div class="tp-labor-row"><div>${escapeHtml(line.plate)} · #${escapeHtml(line.number || line.saleNumber || '-')} · ${escapeHtml(line.kind || line.itemName || '')}</div><strong>${money(line.share)}</strong></div>`).join('');
      const payments = (data.payments || []).map((payment) => `<div class="tp-labor-row"><div>${dateLabel(payment.startDate)} – ${dateLabel(payment.endDate)} · ${escapeHtml(payment.status)}</div><strong>${money(payment.netTotal)}</strong><div style="margin-top:8px;"><button type="button" class="tp-btn tp-btn-secondary" data-pdf="${payment.id}">Ver comprobante</button></div></div>`).join('');
      panel.innerHTML = `
        <div class="tp-sheet">
          <h2 style="margin-top:0;">Período actual</h2>
          <p>${escapeHtml(period)} · Acumulado de ventas cerradas: <strong>${money(data.total)}</strong></p>
          ${lines || '<p>Todavía no hay mano de obra cerrada en este período.</p>'}
          <h2 style="margin-top:22px;">Pagos anteriores</h2>
          ${payments || '<p>No hay pagos anteriores.</p>'}
        </div>
      `;
      panel.querySelectorAll('[data-pdf]').forEach((button) => {
        button.addEventListener('click', () => openPdf(button.dataset.pdf));
      });
    } catch (err) {
      panel.innerHTML = `<p>${escapeHtml(err.message || 'No se pudo cargar la mano de obra')}</p>`;
    }
  }

  async function openPdf(id) {
    const blob = await api(`/api/v1/technician/settlements/${encodeURIComponent(id)}/pdf`);
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
  }
})();
