import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSalePaymentMethods,
  salePaymentMethodsChanged
} from './salePaymentMethods.js';

test('el mismo pago con ObjectId y texto no cuenta como cambio', () => {
  const before = [{
    _id: 'abc',
    method: 'EFECTIVO',
    amount: 150000,
    accountId: { toString: () => '64f000000000000000000001' }
  }];
  const after = [{
    method: 'efectivo',
    amount: '150000',
    accountId: '64f000000000000000000001'
  }];
  assert.equal(salePaymentMethodsChanged(before, after), false);
});

test('cambiar monto, metodo o cuenta si cuenta como cambio', () => {
  const base = [{ method: 'EFECTIVO', amount: 150000, accountId: '64f000000000000000000001' }];
  assert.equal(salePaymentMethodsChanged(base, [{ method: 'EFECTIVO', amount: 140000, accountId: '64f000000000000000000001' }]), true);
  assert.equal(salePaymentMethodsChanged(base, [{ method: 'TRANSFERENCIA', amount: 150000, accountId: '64f000000000000000000001' }]), true);
  assert.equal(salePaymentMethodsChanged(base, [{ method: 'EFECTIVO', amount: 150000, accountId: '64f000000000000000000002' }]), true);
});

test('normaliza montos y descarta lineas vacias', () => {
  const cleaned = normalizeSalePaymentMethods([
    { method: ' NEQUI ', amount: '$80.000', accountId: 'acc-1' },
    { method: '', amount: 10 },
    { method: 'EFECTIVO', amount: 0 }
  ]);
  assert.deepEqual(cleaned, [{ method: 'NEQUI', amount: 80000, accountId: 'acc-1' }]);
});
