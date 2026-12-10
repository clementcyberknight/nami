import type { InventoryItem } from './types';

/**
 * SAMPLE DATA ONLY. Replace with a typed IPC call to the core process
 * (SQLite `products` + `stock_levels`) once local persistence lands.
 */

/** Minimal neutral SVG product tile so sample items have crisp, lightweight artwork offline. */
function sampleArtwork(initials: string, bg: string, fg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="${bg}"/><circle cx="80" cy="80" r="46" fill="${fg}" fill-opacity="0.09"/><text x="80" y="88" text-anchor="middle" font-family="system-ui,sans-serif" font-size="26" font-weight="600" fill="${fg}" letter-spacing="-0.5">${initials}</text></svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

interface SeedProduct {
  readonly id: string;
  readonly sku: string;
  readonly barcode: string;
  readonly name: string;
  readonly category: string;
  readonly priceCents: number;
  readonly quantity: number;
  readonly unit: string;
  readonly reorderLevel: number;
  readonly initials: string;
  readonly bg: string;
  readonly fg: string;
}

const ITEMS: readonly SeedProduct[] = [
  { id: 'i1', sku: 'DRY-101', barcode: '8901012001014', name: 'Organic Whole Milk 1L', category: 'Dairy & Fresh', priceCents: 449, quantity: 24, unit: 'cartons', reorderLevel: 8, initials: 'WM', bg: '#F4F6FA', fg: '#1E293B' },
  { id: 'i2', sku: 'DRY-102', barcode: '8901012001021', name: 'Greek Yogurt 500g', category: 'Dairy & Fresh', priceCents: 529, quantity: 6, unit: 'tubs', reorderLevel: 8, initials: 'GY', bg: '#F6F5F2', fg: '#292524' },
  { id: 'i3', sku: 'DRY-103', barcode: '8901012001038', name: 'Artisan Sourdough Loaf', category: 'Dairy & Fresh', priceCents: 599, quantity: 4, unit: 'loaves', reorderLevel: 6, initials: 'SL', bg: '#F7F4F3', fg: '#3F2E2A' },
  { id: 'i4', sku: 'BEV-201', barcode: '8901012002011', name: 'Cold Brew Coffee 330ml', category: 'Beverages', priceCents: 399, quantity: 48, unit: 'cans', reorderLevel: 15, initials: 'CB', bg: '#F3F6FB', fg: '#1E3A5F' },
  { id: 'i5', sku: 'BEV-202', barcode: '8901012002028', name: 'Sparkling Mineral Water 6pk', category: 'Beverages', priceCents: 649, quantity: 19, unit: 'packs', reorderLevel: 10, initials: 'SW', bg: '#F2F7F4', fg: '#1F4732' },
  { id: 'i6', sku: 'BEV-203', barcode: '8901012002035', name: 'Pressed Orange Juice 1L', category: 'Beverages', priceCents: 499, quantity: 14, unit: 'btl', reorderLevel: 8, initials: 'OJ', bg: '#F7F6F0', fg: '#423D1E' },
  { id: 'i7', sku: 'SNK-301', barcode: '8901012003018', name: 'Sea Salt Kettle Chips 150g', category: 'Snacks', priceCents: 349, quantity: 36, unit: 'bags', reorderLevel: 12, initials: 'KC', bg: '#F8F4F2', fg: '#4A251D' },
  { id: 'i8', sku: 'SNK-302', barcode: '8901012003025', name: 'Roasted Almond Trail Mix', category: 'Snacks', priceCents: 549, quantity: 28, unit: 'packs', reorderLevel: 10, initials: 'TM', bg: '#F5F5F4', fg: '#27272A' },
  { id: 'i9', sku: 'PNT-401', barcode: '8901012004015', name: 'Extra Virgin Olive Oil 500ml', category: 'Pantry', priceCents: 1_199, quantity: 15, unit: 'btl', reorderLevel: 5, initials: 'OO', bg: '#F3F7F4', fg: '#23422E' },
  { id: 'i10', sku: 'PNT-402', barcode: '8901012004022', name: 'Jasmine Rice 2kg', category: 'Pantry', priceCents: 699, quantity: 22, unit: 'bags', reorderLevel: 8, initials: 'JR', bg: '#F5F3F5', fg: '#3B2838' },
  { id: 'i11', sku: 'HSH-501', barcode: '8901012005012', name: 'Recycled Paper Towels 6pk', category: 'Household', priceCents: 899, quantity: 0, unit: 'packs', reorderLevel: 6, initials: 'PT', bg: '#F6F5F2', fg: '#3F3A2E' },
  { id: 'i12', sku: 'PCR-601', barcode: '8901012006019', name: 'Botanical Hand Soap 300ml', category: 'Personal Care', priceCents: 479, quantity: 18, unit: 'btl', reorderLevel: 6, initials: 'HS', bg: '#F2F5F9', fg: '#1E2F4D' },
];

/** Days from today until each perishable item expires; missing entries do not expire. */
const EXPIRY_DAYS = new Map<string, number>([
  ['i1', 2],
  ['i2', 1],
  ['i3', 0],
  ['i6', 3],
  ['i8', 5],
]);

function addDays(now: Date, days: number): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${String(date.getFullYear())}-${month}-${day}`;
}

export function getSampleInventory(now: Date): readonly InventoryItem[] {
  return ITEMS.map(({ initials, bg, fg, ...item }) => {
    const days = EXPIRY_DAYS.get(item.id);

    return {
      ...item,
      expiresOn: days === undefined ? null : addDays(now, days),
      imageUrl: sampleArtwork(initials, bg, fg),
    };
  });
}
