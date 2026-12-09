import type { InventoryItem } from './types';

/**
 * SAMPLE DATA ONLY. Replace with a typed IPC call to the core process
 * (SQLite `menu_items` + `stock_levels`) once local persistence lands.
 */

/** Minimal neutral SVG product tile so sample items have crisp, lightweight artwork offline. */
function sampleArtwork(initials: string, bg: string, fg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="${bg}"/><circle cx="80" cy="80" r="46" fill="${fg}" fill-opacity="0.09"/><text x="80" y="88" text-anchor="middle" font-family="system-ui,sans-serif" font-size="26" font-weight="600" fill="${fg}" letter-spacing="-0.5">${initials}</text></svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

interface SeedProduct {
  readonly id: string;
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
  { id: 'i1', name: 'Grilled Chicken Bowl', category: 'Mains', priceCents: 1_450, quantity: 24, unit: 'pcs', reorderLevel: 8, initials: 'GC', bg: '#F4F6FA', fg: '#1E293B' },
  { id: 'i2', name: 'Double Smash Burger', category: 'Mains', priceCents: 1_350, quantity: 32, unit: 'pcs', reorderLevel: 10, initials: 'SB', bg: '#F6F5F2', fg: '#292524' },
  { id: 'i3', name: 'Margherita Flatbread', category: 'Mains', priceCents: 1_200, quantity: 6, unit: 'pcs', reorderLevel: 8, initials: 'MF', bg: '#F7F4F3', fg: '#3F2E2A' },
  { id: 'i4', name: 'Iced Oat Latte', category: 'Drinks', priceCents: 525, quantity: 48, unit: 'cups', reorderLevel: 15, initials: 'OL', bg: '#F3F6FB', fg: '#1E3A5F' },
  { id: 'i5', name: 'Matcha Cold Foam', category: 'Drinks', priceCents: 575, quantity: 19, unit: 'cups', reorderLevel: 10, initials: 'MC', bg: '#F2F7F4', fg: '#1F4732' },
  { id: 'i6', name: 'Sparkling Yuzu', category: 'Drinks', priceCents: 450, quantity: 36, unit: 'btl', reorderLevel: 12, initials: 'SY', bg: '#F7F6F0', fg: '#423D1E' },
  { id: 'i7', name: 'Chilli Crisp Wings', category: 'Starters', priceCents: 950, quantity: 14, unit: 'orders', reorderLevel: 6, initials: 'CW', bg: '#F8F4F2', fg: '#4A251D' },
  { id: 'i8', name: 'Truffle Parmesan Fries', category: 'Sides', priceCents: 650, quantity: 28, unit: 'orders', reorderLevel: 10, initials: 'TF', bg: '#F5F5F4', fg: '#27272A' },
  { id: 'i9', name: 'Little Gem Caesar', category: 'Starters', priceCents: 875, quantity: 4, unit: 'bowls', reorderLevel: 6, initials: 'LC', bg: '#F3F7F4', fg: '#23422E' },
  { id: 'i10', name: 'Chocolate Lava Cake', category: 'Desserts', priceCents: 750, quantity: 15, unit: 'pcs', reorderLevel: 5, initials: 'CL', bg: '#F5F3F5', fg: '#3B2838' },
  { id: 'i11', name: 'Basque Cheesecake', category: 'Desserts', priceCents: 800, quantity: 0, unit: 'slices', reorderLevel: 5, initials: 'BC', bg: '#F6F5F2', fg: '#3F3A2E' },
  { id: 'i12', name: 'Espresso Tonic', category: 'Drinks', priceCents: 500, quantity: 22, unit: 'cups', reorderLevel: 8, initials: 'ET', bg: '#F2F5F9', fg: '#1E2F4D' },
];

/** Days from today until each item expires; missing entries do not expire. */
const EXPIRY_DAYS = new Map<string, number>([
  ['i1', 2],
  ['i3', 1],
  ['i5', 5],
  ['i9', 0],
  ['i10', 3],
  ['i11', 4],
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
