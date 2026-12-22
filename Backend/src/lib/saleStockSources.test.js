import test from 'node:test';
import assert from 'node:assert/strict';
import { identityFromSaleCode, normalizeAllocations, allocationsCoverQty } from './saleStockSources.js';

test('el QR de inventario entrega solo SKU e item, sin usar la entrada', () => {
  const identity = identityFromSaleCode('IT:aaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbb:BUJI03:cccccccccccccccccccccccc:dddddddddddddddddddddddd:eeeeeeeeeeeeeeeeeeeeeeee:Pffffffffffffffffffffffff');
  assert.equal(identity.sku, 'BUJI03');
  assert.equal(identity.itemId, 'bbbbbbbbbbbbbbbbbbbbbbbb');
});

test('un SKU escrito a mano queda igual', () => {
  assert.deepEqual(identityFromSaleCode('cp-buji03'), { sku: 'BUJI03', itemId: null });
});

test('el reparto suma compras distintas hasta la cantidad', () => {
  const allocations = normalizeAllocations([
    { entryId: 'aaaaaaaaaaaaaaaaaaaaaaaa', qty: 2 },
    { entryId: 'bbbbbbbbbbbbbbbbbbbbbbbb', qty: 3 },
    { entryId: 'aaaaaaaaaaaaaaaaaaaaaaaa', qty: 0 }
  ]);
  assert.equal(allocations.length, 2);
  assert.equal(allocationsCoverQty({ allocations }, 5), true);
  assert.equal(allocationsCoverQty({ allocations }, 4), false);
});
