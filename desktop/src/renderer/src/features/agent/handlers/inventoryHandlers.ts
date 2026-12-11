import { stockStatus } from '@/features/inventory';
import { formatMoney } from '@/lib/format';
import { matchInventoryProducts } from '../candidates';
import {
  dollarsToMinor,
  makeBadge,
  readBoolean,
  readNumber,
  readString,
  type AgentToolHandler,
} from '../toolTypes';

const DAY_MS = 86_400_000;
const EXPIRY_WINDOW_DAYS = 7;

interface MutableRestockInput {
  itemId: string;
  quantity: number;
  expiresOn?: string | null;
  note?: string;
}

export const handleInventoryGetSummary: AgentToolHandler = (ctx, args, now) => {
  const query = readString(args, 'query') ?? '';
  const alertFilter = readString(args, 'alert_filter') ?? 'all';

  if (readBoolean(args, 'navigate') === true) {
    ctx.navigation.setActivePage('inventory');
  }

  if (query) {
    ctx.navigation.setInventorySearchQuery(query);
  }

  const items = ctx.inventory.items;
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const isExpiring = (expiresOn: string | null): boolean => {
    if (expiresOn === null) return false;
    const [y, m, d] = expiresOn.split('-').map(Number);
    const days = Math.round((new Date(y ?? 0, (m ?? 1) - 1, d ?? 1).getTime() - startToday) / DAY_MS);

    return days <= EXPIRY_WINDOW_DAYS;
  };

  const lowItems = items.filter((item) => stockStatus(item) === 'low');
  const outItems = items.filter((item) => stockStatus(item) === 'out');
  const expiringItems = items.filter((item) => isExpiring(item.expiresOn));

  let subset = items;

  if (query) subset = matchInventoryProducts(items, query).matches;

  if (alertFilter === 'low') subset = subset.filter((item) => stockStatus(item) === 'low');

  if (alertFilter === 'out') subset = subset.filter((item) => stockStatus(item) === 'out');

  if (alertFilter === 'expiring') subset = subset.filter((item) => isExpiring(item.expiresOn));

  const preview = subset
    .slice(0, 6)
    .map((item) => `${item.name} (${String(item.quantity)} ${item.unit}, ${formatMoney(item.priceCents)})`)
    .join('; ');

  const overview = `Inventory tracks ${String(items.length)} products: ${String(lowItems.length)} low stock, ${String(outItems.length)} out of stock, and ${String(expiringItems.length)} expiring within 7 days.`;
  const details = subset.length > 0 ? ` Matching items: ${preview}.` : ' No items matched that filter.';

  return {
    ok: true,
    message: `${overview}${details}`,
    payload: {
      ok: true,
      totalTracked: items.length,
      lowStockCount: lowItems.length,
      outOfStockCount: outItems.length,
      expiringCount: expiringItems.length,
      items: subset.slice(0, 8).map((item) => ({
        name: item.name,
        category: item.category,
        price: formatMoney(item.priceCents),
        quantity: item.quantity,
        unit: item.unit,
        status: stockStatus(item),
      })),
    },
    badge: makeBadge('Checked Inventory', 'neutral'),
  };
};

export const handleInventoryAddProduct: AgentToolHandler = (ctx, args) => {
  const name = readString(args, 'name') ?? '';
  const sku = readString(args, 'sku');
  const barcode = readString(args, 'barcode');
  const category = readString(args, 'category') ?? 'Pantry';
  const priceDollars = readNumber(args, 'price_dollars');
  const quantityRaw = readNumber(args, 'quantity');
  const unitRaw = readString(args, 'unit');
  const unit = unitRaw !== undefined && unitRaw !== '' ? unitRaw : 'pcs';
  const reorderRaw = readNumber(args, 'reorder_level');
  const expiresRaw = readString(args, 'expires_on');

  if (!name || priceDollars === undefined || priceDollars < 0 || quantityRaw === undefined || quantityRaw < 0) {
    return {
      ok: false,
      message: 'To add an inventory product, provide name, category, price in dollars, and initial stock quantity.',
      payload: { ok: false },
    };
  }

  const priceCents = dollarsToMinor(priceDollars);
  const quantity = Math.trunc(quantityRaw);
  const reorderLevel = reorderRaw !== undefined && reorderRaw >= 0 ? Math.trunc(reorderRaw) : 10;

  const expiresOn =
    expiresRaw !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(expiresRaw) ? expiresRaw : null;

  ctx.inventory.addItem({
    sku,
    barcode: barcode ?? null,
    name,
    category,
    priceCents,
    quantity,
    unit,
    reorderLevel,
    expiresOn,
    imageUrl: null,
  });

  return {
    ok: true,
    message: `Added "${name}" (${category}) to Inventory at ${formatMoney(priceCents)} with ${String(quantity)} ${unit} in stock (reorder at ${String(reorderLevel)}).`,
    payload: { ok: true, name, category, price: formatMoney(priceCents), quantity, unit },
    badge: makeBadge(`Added ${name} · ${formatMoney(priceCents)}`, 'lime'),
  };
};

export const handleInventoryRestockProduct: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';
  const quantityRaw = readNumber(args, 'quantity');
  const expiresRaw = readString(args, 'expires_on');
  const note = readString(args, 'note');

  if (!query || quantityRaw === undefined || quantityRaw < 1) {
    return {
      ok: false,
      message: 'Provide the product name and a positive quantity to restock.',
      payload: { ok: false },
    };
  }

  const found = matchInventoryProducts(ctx.inventory.items, query);
  const target = found.exact ?? found.matches[0];

  if (target === undefined) {
    return {
      ok: false,
      message: `No Inventory product matched "${query}".`,
      payload: { ok: false },
    };
  }

  const quantity = Math.trunc(quantityRaw);
  const previousQuantity = target.quantity;
  const resultingQuantity = previousQuantity + quantity;

  const expiresOn =
    expiresRaw !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(expiresRaw) ? expiresRaw : undefined;

  const restockInput: MutableRestockInput = {
    itemId: target.id,
    quantity,
  };

  if (expiresOn !== undefined) restockInput.expiresOn = expiresOn;

  if (note !== undefined && note !== '') restockInput.note = note;
  ctx.inventory.restockItem(restockInput);

  return {
    ok: true,
    message: `Restocked ${target.name} by +${String(quantity)} ${target.unit} (${String(previousQuantity)} → ${String(resultingQuantity)} ${target.unit}).`,
    payload: {
      ok: true,
      product: target.name,
      addedQuantity: quantity,
      previousQuantity,
      resultingQuantity,
      unit: target.unit,
    },
    badge: makeBadge(`Restocked ${target.name} +${String(quantity)}`, 'lime'),
  };
};

export const handleInventorySetStock: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';
  const quantityRaw = readNumber(args, 'quantity');
  const expiresRaw = readString(args, 'expires_on');
  const note = readString(args, 'note');

  if (!query || quantityRaw === undefined || quantityRaw < 0) {
    return {
      ok: false,
      message: 'Provide the product name and the exact stock count (0 or higher).',
      payload: { ok: false },
    };
  }

  const found = matchInventoryProducts(ctx.inventory.items, query);
  const target = found.exact ?? found.matches[0];

  if (target === undefined) {
    return {
      ok: false,
      message: `No Inventory product matched "${query}".`,
      payload: { ok: false },
    };
  }

  const nextQuantity = Math.trunc(quantityRaw);
  const previousQuantity = target.quantity;
  const delta = nextQuantity - previousQuantity;

  const expiresOn =
    expiresRaw !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(expiresRaw) ? expiresRaw : undefined;

  const setInput: MutableRestockInput = {
    itemId: target.id,
    quantity: nextQuantity,
  };

  if (expiresOn !== undefined) setInput.expiresOn = expiresOn;

  if (note !== undefined && note !== '') setInput.note = note;
  ctx.inventory.setStockCount(setInput);

  const deltaLabel = delta >= 0 ? `+${String(delta)}` : String(delta);

  return {
    ok: true,
    message: `Updated ${target.name} stock count to ${String(nextQuantity)} ${target.unit} (was ${String(previousQuantity)}, ${deltaLabel}).`,
    payload: {
      ok: true,
      product: target.name,
      previousQuantity,
      resultingQuantity: nextQuantity,
      delta,
      unit: target.unit,
    },
    badge: makeBadge(`${target.name} · ${String(nextQuantity)} ${target.unit}`, 'blue'),
  };
};

export const handleInventoryGetProductHistory: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';
  const openModal = readBoolean(args, 'open_modal') ?? false;

  if (!query) {
    return {
      ok: false,
      message: 'Specify which Inventory product to view history for.',
      payload: { ok: false },
    };
  }

  const found = matchInventoryProducts(ctx.inventory.items, query);
  const target = found.exact ?? found.matches[0];

  if (target === undefined) {
    return {
      ok: false,
      message: `No Inventory product matched "${query}".`,
      payload: { ok: false },
    };
  }

  if (openModal) {
    ctx.navigation.setActivePage('inventory');
    ctx.inventory.setHistoryModalItemId(target.id);
  }

  const entries = ctx.inventory.getItemHistory(target.id);

  const activeRestockTotal = entries.reduce(
    (sum, entry) =>
      entry.kind === 'restock' && entry.resettable
        ? sum + Math.max(0, entry.quantityDelta)
        : sum,
    0,
  );

  const recentSummary = entries
    .slice(0, 4)
    .map(
      (entry) =>
        `${entry.kind.replace('_', ' ')} ${entry.quantityDelta >= 0 ? '+' : ''}${String(entry.quantityDelta)} ${target.unit} (${String(entry.previousQuantity)} → ${String(entry.resultingQuantity)})`,
    )
    .join('; ');

  return {
    ok: true,
    message: `${target.name} currently has ${String(target.quantity)} ${target.unit} in stock (+${String(activeRestockTotal)} ${target.unit} active restocked) across ${String(entries.length)} history event${entries.length === 1 ? '' : 's'}${recentSummary !== '' ? `: ${recentSummary}.` : '.'}`,
    payload: {
      ok: true,
      product: target.name,
      currentQuantity: target.quantity,
      unit: target.unit,
      activeRestockTotal,
      entries: entries.slice(0, 10),
    },
    badge: makeBadge(`History · ${target.name}`, 'blue'),
  };
};

export const handleInventoryResetRestock: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';

  if (!query) {
    return {
      ok: false,
      message: 'Specify which Inventory product to reset restock on.',
      payload: { ok: false },
    };
  }

  const found = matchInventoryProducts(ctx.inventory.items, query);
  const target = found.exact ?? found.matches[0];

  if (target === undefined) {
    return {
      ok: false,
      message: `No Inventory product matched "${query}".`,
      payload: { ok: false },
    };
  }

  const result = ctx.inventory.resetRestock(target.id);

  if (!result.ok) {
    return {
      ok: false,
      message: result.reason ?? `No active restocks to reset on ${target.name}.`,
      payload: { ok: false, product: target.name },
    };
  }

  return {
    ok: true,
    message: `Reset restock on ${target.name} (-${String(result.revertedQuantity)} ${target.unit}). Current stock is now ${String(result.resultingQuantity)} ${target.unit}.`,
    payload: {
      ok: true,
      product: target.name,
      revertedQuantity: result.revertedQuantity,
      resultingQuantity: result.resultingQuantity,
      unit: target.unit,
    },
    badge: makeBadge(`Reset restock · ${target.name}`, 'amber'),
  };
};

export const handleInventoryDeleteProduct: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';
  const confirmed = readBoolean(args, 'confirmed') === true;

  if (!query) {
    return {
      ok: false,
      message: 'Specify the Inventory product name to delete.',
      payload: { ok: false },
    };
  }

  const found = matchInventoryProducts(ctx.inventory.items, query);
  const target = found.exact ?? found.matches[0];

  if (target === undefined) {
    return {
      ok: false,
      message: `No Inventory product matched "${query}".`,
      payload: { ok: false },
    };
  }

  if (!confirmed) {
    return {
      ok: true,
      message: `Please confirm deleting "${target.name}" (${String(target.quantity)} ${target.unit} in stock at ${formatMoney(target.priceCents)}) from Inventory.`,
      payload: {
        ok: true,
        needsConfirmation: true,
        product: target.name,
        quantity: target.quantity,
        unit: target.unit,
      },
    };
  }

  ctx.posCart.removeLine(target.id);
  ctx.inventory.deleteItem(target.id);

  return {
    ok: true,
    message: `Deleted "${target.name}" from Inventory and removed it from the POS catalog.`,
    payload: { ok: true, deleted: target.name },
    badge: makeBadge(`Deleted ${target.name}`, 'rose'),
  };
};
