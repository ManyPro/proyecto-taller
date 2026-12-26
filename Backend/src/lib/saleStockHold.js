import Item from '../models/Item.js';
import Sale from '../models/Sale.js';
import StockEntry from '../models/StockEntry.js';
import { normalizeAllocations } from './saleStockSources.js';

function holdError(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function lineMatchesItem(line, item) {
  if (String(line?.source || '') !== 'inventory') return false;
  if (line.refId && String(line.refId) === String(item._id)) return true;
  const sku = String(line.sku || '').trim().toUpperCase().replace(/^CP-/, '');
  return sku && sku === String(item.sku || '').trim().toUpperCase();
}

export async function undeductedHolds(item, { saleId = '', saleItemId = '' } = {}) {
  const held = new Map();
  const drafts = await Sale.find({
    status: 'draft',
    'items.source': 'inventory',
    'items.refId': item._id
  }).select('items').lean();

  for (const sale of drafts) {
    for (const line of sale.items || []) {
      if (!lineMatchesItem(line, item)) continue;
      if (line.meta?.stockDeducted) continue;
      if (saleId && saleItemId && String(sale._id) === String(saleId) && String(line._id) === String(saleItemId)) continue;
      for (const row of normalizeAllocations(line.meta?.allocations)) {
        held.set(row.entryId, (held.get(row.entryId) || 0) + row.qty);
      }
    }
  }
  return held;
}

export async function deductedHoldForLine(item, saleId, saleItemId) {
  const held = new Map();
  if (!saleId || !saleItemId) return held;
  const sale = await Sale.findOne({ _id: saleId, status: 'draft' }).select('items').lean();
  const line = (sale?.items || []).find((row) => String(row._id) === String(saleItemId));
  if (!line || !lineMatchesItem(line, item) || !line.meta?.stockDeducted) return held;
  for (const row of normalizeAllocations(line.meta?.allocations)) {
    held.set(row.entryId, (held.get(row.entryId) || 0) + row.qty);
  }
  return held;
}

export async function availableEntryQty(item, entry, context = {}) {
  const held = await undeductedHolds(item, context);
  const reserved = held.get(String(entry._id)) || 0;
  return Math.max(0, (Number(entry.qty) || 0) - reserved);
}

export async function deductSaleAllocations(item, allocations, context = {}) {
  const rows = normalizeAllocations(allocations);
  const total = rows.reduce((sum, row) => sum + row.qty, 0);
  if (!rows.length || total <= 0) throw holdError('Elige inversor y compra antes de asegurar el stock.');

  for (const row of rows) {
    const entry = await StockEntry.findOne({ _id: row.entryId, companyId: item.companyId, itemId: item._id });
    const available = entry ? await availableEntryQty(item, entry, context) : 0;
    if (!entry || available < row.qty) {
      throw holdError(`La compra elegida para ${item.sku || item.name} ya no tiene ${row.qty} unidad(es). Vuelve a elegir.`);
    }
  }

  const itemUpdate = await Item.updateOne(
    { _id: item._id, companyId: item.companyId, stock: { $gte: total } },
    { $inc: { stock: -total } }
  );
  if (!itemUpdate.matchedCount) {
    throw holdError(`Stock insuficiente para ${item.sku || item.name}.`);
  }

  const deducted = [];
  try {
    for (const row of rows) {
      const updated = await StockEntry.findOneAndUpdate(
        { _id: row.entryId, companyId: item.companyId, itemId: item._id, qty: { $gte: row.qty } },
        { $inc: { qty: -row.qty } },
        { new: true }
      );
      if (!updated) {
        throw holdError(`La compra elegida para ${item.sku || item.name} ya no tiene ${row.qty} unidad(es). Vuelve a elegir.`);
      }
      deducted.push(row);
    }
  } catch (err) {
    await restoreSaleAllocations(item, deducted);
    await Item.updateOne({ _id: item._id }, { $inc: { stock: total - deducted.reduce((sum, row) => sum + row.qty, 0) } });
    throw err;
  }
  return rows;
}

export async function restoreSaleAllocations(item, allocations) {
  const rows = normalizeAllocations(allocations);
  const total = rows.reduce((sum, row) => sum + row.qty, 0);
  if (!rows.length || total <= 0) return;
  for (const row of rows) {
    await StockEntry.updateOne(
      { _id: row.entryId, companyId: item.companyId, itemId: item._id },
      { $inc: { qty: row.qty } }
    );
  }
  await Item.updateOne({ _id: item._id, companyId: item.companyId }, { $inc: { stock: total } });
}

export async function restoreDeductedLine(line) {
  if (!line?.meta?.stockDeducted || String(line.source) !== 'inventory' || !line.refId) return;
  const item = await Item.findById(line.refId);
  if (!item) return;
  await restoreSaleAllocations(item, line.meta.allocations);
  line.meta = { ...(line.meta || {}), stockDeducted: false };
}

export async function restoreSaleStock(sale) {
  for (const line of sale?.items || []) {
    await restoreDeductedLine(line);
  }
}
