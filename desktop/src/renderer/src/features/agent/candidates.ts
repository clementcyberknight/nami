import type { InventoryItem } from '@/features/inventory';
import { formatMoney } from '@/lib/format';

export interface ProductCandidate {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly priceCents: number;
  readonly stock: number;
  readonly unit: string;
}

const ORDINALS = new Map<string, number>([
  ['first', 1],
  ['second', 2],
  ['third', 3],
  ['fourth', 4],
  ['fifth', 5],
  ['sixth', 6],
  ['seventh', 7],
  ['eighth', 8],
]);

/**
 * Parses a spoken or typed candidate choice such as "1", "number 2", "option 3",
 * or "the second one". Returns 1-based index, or null when not a pure choice.
 */
export function parseCandidateSelection(message: string): number | null {
  const text = message
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/g, '')
    .replace(/\s+/g, ' ');

  if (!text) return null;

  const numeric = /^(?:number\s+|option\s+|#)?(\d{1,2})(?:\s+please)?$/.exec(text);

  if (numeric?.[1] !== undefined) {
    const value = Number(numeric[1]);

    return Number.isFinite(value) && value >= 1 ? value : null;
  }

  const ordinal = /^(?:the\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth)(?:\s+one)?(?:\s+please)?$/.exec(
    text,
  );

  if (ordinal?.[1] !== undefined) {
    return ORDINALS.get(ordinal[1]) ?? null;
  }

  return null;
}

export function toProductCandidate(item: InventoryItem): ProductCandidate {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    priceCents: item.priceCents,
    stock: item.quantity,
    unit: item.unit,
  };
}

export function formatCandidateList(candidates: readonly ProductCandidate[], max = 5): string {
  return candidates
    .slice(0, max)
    .map((candidate, index) => {
      const stockText =
        candidate.stock > 0
          ? `${String(candidate.stock)} ${candidate.unit} in stock`
          : 'out of stock';

      return `${String(index + 1)}. ${candidate.name} (${candidate.category}) — ${formatMoney(candidate.priceCents)} — ${stockText}`;
    })
    .join('; ');
}

function normalizeSearch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function singularize(word: string): string {
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;

  if (word.endsWith('es') && word.length > 4 && /(?:ches|shes|xes|zes|ses)$/.test(word)) {
    return word.slice(0, -2);
  }

  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);

  return word;
}

export interface InventoryMatchResult {
  readonly exact: InventoryItem | null;
  readonly matches: readonly InventoryItem[];
}

/**
 * Ranks inventory items against a spoken or typed query. Exact name matches return
 * as a single exact hit so the agent never asks unnecessary disambiguation questions.
 */
export function matchInventoryProducts(
  items: readonly InventoryItem[],
  rawQuery: string,
): InventoryMatchResult {
  const normalizedQuery = normalizeSearch(rawQuery);

  if (!normalizedQuery) return { exact: null, matches: [] };

  const singularQuery = normalizedQuery
    .split(' ')
    .map(singularize)
    .join(' ');

  const trimmedLower = rawQuery.trim().toLowerCase();

  for (const item of items) {
    const itemNorm = normalizeSearch(item.name);
    const itemSingular = itemNorm.split(' ').map(singularize).join(' ');
    const skuLower = item.sku.trim().toLowerCase();
    const barcodeLower = item.barcode?.trim().toLowerCase() ?? '';

    if (
      itemNorm === normalizedQuery ||
      itemSingular === singularQuery ||
      item.id.toLowerCase() === normalizedQuery ||
      (skuLower !== '' && skuLower === trimmedLower) ||
      (barcodeLower !== '' && barcodeLower === trimmedLower)
    ) {
      return { exact: item, matches: [item] };
    }
  }

  const queryTokens = singularQuery.split(' ').filter((token) => token.length > 1);
  const scored: { item: InventoryItem; score: number }[] = [];

  for (const item of items) {
    const nameNorm = normalizeSearch(item.name);
    const catNorm = normalizeSearch(item.category);
    const skuNorm = normalizeSearch(item.sku);
    const barcodeNorm = item.barcode !== null ? normalizeSearch(item.barcode) : '';
    const haystack = `${nameNorm} ${catNorm} ${skuNorm} ${barcodeNorm}`;
    const haystackSingular = haystack.split(' ').map(singularize).join(' ');

    let score = 0;

    if (nameNorm.includes(normalizedQuery) || haystackSingular.includes(singularQuery)) {
      score += 10;
    }

    for (const token of queryTokens) {
      if (haystackSingular.includes(token)) {
        score += 4;
      }
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.item.quantity - a.item.quantity);
  const matches = scored.map((entry) => entry.item);

  return {
    exact: matches.length === 1 ? (matches[0] ?? null) : null,
    matches,
  };
}
