export function normalizeSalePaymentMethods(rawMethods) {
  const raw = Array.isArray(rawMethods) ? rawMethods : [];
  return raw
    .map((m) => {
      const rawAmount = String(m?.amount ?? '0');
      const cleanAmount = rawAmount.replace(/[^0-9]/g, '');
      const amount = Math.round(Number(cleanAmount) || 0);
      return {
        method: String(m?.method || '').trim(),
        amount,
        accountId: m?.accountId ? String(m.accountId) : null,
        creditHouse: String(m?.creditHouse || '').trim().toUpperCase(),
        creditTermDays: m?.creditTermDays == null || m?.creditTermDays === ''
          ? null
          : Math.round(Number(m.creditTermDays) || 0)
      };
    })
    .filter((m) => m.method && m.amount > 0);
}

export function salePaymentMethodsKey(methods) {
  return normalizeSalePaymentMethods(methods)
    .map((m) => `${m.method.toUpperCase()}|${m.amount}|${m.accountId || ''}|${m.creditHouse || ''}|${m.creditTermDays || ''}`)
    .join(';');
}

export function salePaymentMethodsChanged(before, after) {
  return salePaymentMethodsKey(before) !== salePaymentMethodsKey(after);
}

export function isCreditMethod(method) {
  const value = String(method || '').trim().toUpperCase();
  return value === 'CREDITO' || value === 'CRÉDITO';
}

export function prepareSalePaymentMethods(rawMethods) {
  const cleaned = normalizeSalePaymentMethods(rawMethods);
  for (const method of cleaned) {
    if (!isCreditMethod(method.method)) {
      method.creditHouse = '';
      method.creditTermDays = null;
      continue;
    }
    method.accountId = null;
    if (method.creditHouse !== 'CASA_RENAULT' && method.creditHouse !== 'CASA_DUSTER') {
      method.creditHouse = '';
      method.creditTermDays = null;
    } else if (method.creditHouse !== 'CASA_RENAULT') {
      method.creditTermDays = null;
    }
  }
  return cleaned;
}

export function assertCreditHouses(methods) {
  for (const method of methods) {
    if (!isCreditMethod(method.method)) continue;
    if (method.creditHouse !== 'CASA_RENAULT' && method.creditHouse !== 'CASA_DUSTER') {
      throw new Error('El crédito debe indicar Casa Renault o Casa Duster');
    }
    if (method.creditHouse === 'CASA_RENAULT' && (!Number.isFinite(method.creditTermDays) || method.creditTermDays < 1)) {
      throw new Error('Casa Renault necesita el plazo en días');
    }
  }
}

export function creditReceivableFields(creditMethod, creditAmount) {
  const house = String(creditMethod?.creditHouse || '').toUpperCase();
  const isDuster = house === 'CASA_DUSTER';
  const days = Math.round(Number(creditMethod?.creditTermDays || 0));
  const dueDate = !isDuster && days > 0 ? new Date(Date.now() + days * 86400000) : null;
  return {
    totalAmount: Number(creditAmount),
    creditHouse: house,
    creditTermDays: !isDuster && days > 0 ? days : null,
    dueDate,
    includeInPending: !isDuster
  };
}
