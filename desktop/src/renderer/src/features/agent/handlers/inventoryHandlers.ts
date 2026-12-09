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
  const category = readString(args, 'category') ?? 'Mains';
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
