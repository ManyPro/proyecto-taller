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
        accountId: m?.accountId ? String(m.accountId) : null
      };
    })
    .filter((m) => m.method && m.amount > 0);
}

export function salePaymentMethodsKey(methods) {
  return normalizeSalePaymentMethods(methods)
    .map((m) => `${m.method.toUpperCase()}|${m.amount}|${m.accountId || ''}`)
    .join(';');
}

export function salePaymentMethodsChanged(before, after) {
  return salePaymentMethodsKey(before) !== salePaymentMethodsKey(after);
}
