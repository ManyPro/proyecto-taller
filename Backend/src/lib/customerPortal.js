export const CUSTOMER_PORTAL_KEYS = ['showHistory', 'showPrices', 'showTechnician', 'showDiagnostics'];

export function sanitizeCustomerPortalConfig(company) {
  const cfg = company?.customerPortal || {};
  return CUSTOMER_PORTAL_KEYS.reduce((acc, key) => {
    acc[key] = cfg[key] !== false;
    return acc;
  }, {});
}
