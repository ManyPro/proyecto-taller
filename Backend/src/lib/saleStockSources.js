import mongoose from 'mongoose';
import Item from '../models/Item.js';
import StockEntry from '../models/StockEntry.js';
import { parseInventoryQrPayload } from './inventoryQr.js';

function objectIdOrNull(value) {
  const text = value == null ? '' : String(value).trim();
  return text && mongoose.Types.ObjectId.isValid(text) ? text : null;
}

export function identityFromSaleCode(code) {
  const text = String(code || '').trim();
  if (!text) return { sku: '', itemId: null };
  if (text.toUpperCase().startsWith('IT:')) {
    const parsed = parseInventoryQrPayload(text);
    return {
      sku: parsed?.sku ? String(parsed.sku).toUpperCase() : '',
      itemId: parsed?.itemId || null
    };
  }
  const onlyId = objectIdOrNull(text);
  if (onlyId && text.length === 24) return { sku: '', itemId: onlyId };
  return { sku: text.toUpperCase().replace(/^CP-/, ''), itemId: null };
}

export async function findItemForSaleCode({ companyFilter, code, itemId, sku }) {
  const fromCode = identityFromSaleCode(code);
  const id = objectIdOrNull(itemId) || fromCode.itemId;
  const wantedSku = String(sku || fromCode.sku || '').trim().toUpperCase().replace(/^CP-/, '');
  if (wantedSku) {
    const bySku = await Item.findOne({ sku: wantedSku, companyId: companyFilter });
    if (bySku) return bySku;
  }
  if (id) {
    const byId = await Item.findOne({ _id: id, companyId: companyFilter });
    if (byId) return byId;
  }
  return null;
}

function investorNameOf(entry) {
  const fromEntry = entry?.investorId && typeof entry.investorId === 'object' ? entry.investorId.name : '';
  const fromPurchase = entry?.purchaseId && typeof entry.purchaseId === 'object'
    ? entry.purchaseId.investorId?.name
    : '';
  return String(fromEntry || fromPurchase || '').trim();
}

function purchaseDateOf(entry) {
  if (entry?.purchaseId && typeof entry.purchaseId === 'object' && entry.purchaseId.purchaseDate) {
    return entry.purchaseId.purchaseDate;
  }
  return entry?.entryDate || null;
}

export async function listSaleStockSources(item, context = {}) {
  let entries = await StockEntry.find({
    companyId: item.companyId,
    itemId: item._id,
    qty: { $gte: 0 }
  })
    .populate('investorId', 'name')
    .populate({
      path: 'purchaseId',
      select: 'purchaseDate notes investorId',
      populate: { path: 'investorId', select: 'name' }
    })
    .sort({ entryDate: 1, _id: 1 });

  const { undeductedHolds, deductedHoldForLine } = await import('./saleStockHold.js');
  const heldElsewhere = await undeductedHolds(item, context);
  const heldHere = await deductedHoldForLine(item, context.saleId, context.saleItemId);
  entries = entries
    .map((entry) => {
      const available = Math.max(0, (Number(entry.qty) || 0) - (heldElsewhere.get(String(entry._id)) || 0));
      entry.availableQty = available + (heldHere.get(String(entry._id)) || 0);
      return entry;
    })
    .filter((entry) => Number(entry.availableQty) > 0);

  if (entries.length === 0 && Number(item.stock) > 0) {
    const created = await StockEntry.create({
      companyId: item.companyId,
      itemId: item._id,
      qty: Number(item.stock) || 0,
      entryPrice: item.entryPrice || null,
      entryDate: item.createdAt || new Date(),
      meta: { note: 'Stock sin entrada específica - GENERAL', supplier: '', purchaseOrder: '' }
    });
    entries = [created];
  }

  return entries.map((entry) => {
    const investorId = entry.investorId?._id || entry.investorId || entry.purchaseId?.investorId?._id || entry.purchaseId?.investorId || null;
    const investorName = investorNameOf(entry);
    const purchaseDate = purchaseDateOf(entry);
    return {
      entryId: String(entry._id),
      qty: Number(entry.availableQty ?? entry.qty) || 0,
      investorId: investorId ? String(investorId) : null,
      investorName: investorName || 'Inventario general',
      general: !investorId,
      purchaseId: entry.purchaseId?._id ? String(entry.purchaseId._id) : (entry.purchaseId ? String(entry.purchaseId) : null),
      purchaseDate,
      supplierId: entry.supplierId ? String(entry.supplierId._id || entry.supplierId) : null
    };
  });
}

export function normalizeAllocations(raw) {
  const merged = new Map();
  for (const row of Array.isArray(raw) ? raw : []) {
    const entryId = objectIdOrNull(row?.entryId);
    const qty = Math.round(Number(row?.qty) || 0);
    if (!entryId || qty <= 0) continue;
    merged.set(entryId, (merged.get(entryId) || 0) + qty);
  }
  return [...merged.entries()].map(([entryId, qty]) => ({ entryId, qty }));
}

export function allocationsCoverQty(meta, qty) {
  const allocations = normalizeAllocations(meta?.allocations);
  const total = allocations.reduce((sum, row) => sum + row.qty, 0);
  return allocations.length > 0 && total === Math.round(Number(qty) || 0);
}

export async function buildSaleAllocations(item, qty, rawAllocations, context = {}) {
  const needed = Math.round(Number(qty) || 0);
  const allocations = normalizeAllocations(rawAllocations);
  const total = allocations.reduce((sum, row) => sum + row.qty, 0);
  if (!allocations.length || total !== needed) {
    const err = new Error(`Elige inversor y compra para ${item.sku || item.name} hasta completar ${needed} unidad(es).`);
    err.status = 400;
    throw err;
  }

  const built = [];
  for (const row of allocations) {
    const entry = await StockEntry.findOne({
      _id: row.entryId,
      companyId: item.companyId,
      itemId: item._id
    })
      .populate('investorId', 'name')
      .populate({
        path: 'purchaseId',
        select: 'purchaseDate investorId',
        populate: { path: 'investorId', select: 'name' }
      });
    const { availableEntryQty } = await import('./saleStockHold.js');
    const available = entry ? await availableEntryQty(item, entry, context) : 0;
    if (!entry || available < row.qty) {
      const err = new Error(`La compra elegida para ${item.sku || item.name} ya no tiene ${row.qty} unidad(es). Vuelve a elegir.`);
      err.status = 400;
      throw err;
    }
    const investorId = entry.investorId?._id || entry.investorId || null;
    built.push({
      entryId: String(entry._id),
      qty: row.qty,
      investorId: investorId ? String(investorId) : null,
      investorName: investorNameOf(entry) || 'Inventario general',
      purchaseId: entry.purchaseId?._id ? String(entry.purchaseId._id) : (entry.purchaseId ? String(entry.purchaseId) : null),
      purchaseDate: purchaseDateOf(entry),
      supplierId: entry.supplierId ? String(entry.supplierId) : null
    });
  }
  return built;
}
