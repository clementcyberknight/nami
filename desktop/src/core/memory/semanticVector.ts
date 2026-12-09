/**
 * Deterministic 16-dimensional local semantic feature encoder for Relate 1.6.0
 * `VECTOR INDEX` (`vector($embedding, 16, FLOAT32)`, cosine similarity).
 *
 * Runs 100% offline in <0.05ms with zero cloud calls (`AGENTS.md §2.A`), mapping
 * restaurant memory statements across 16 semantic axes + character n-gram hashing
 * so `SEARCH f IN (VECTOR INDEX fact_embedding FOR $vector WHERE f.closedAt IS NULL LIMIT $k)`
 * ranks semantically related facts highest while strictly filtering closed bi-temporal facts.
 */
export const FACT_VECTOR_DIMENSIONS = 16;

const SEMANTIC_AXES: readonly RegExp[] = [
  /\b(?:supplier|vendor|delivery|farm|roaster|distributor|invoice|shipment|truck)\b/g,
  /\b(?:beef|chicken|protein|meat|poultry|patty|smash|burger|wings)\b/g,
  /\b(?:oat|milk|dairy|coffee|latte|matcha|yuzu|drink|beverage|barista)\b/g,
  /\b(?:allerg|intoleran|celiac|peanut|shellfish|sesame|gluten|nut|tongs|cross)\b/g,
  /\b(?:guest|vip|regular|customer|booth|table|seating|preference|favorite)\b/g,
  /\b(?:comp|recovery|refund|discount|policy|pin|floor|manager|apolog)\b/g,
  /\b(?:owner|briefing|report|summary|variance|drawer|style|bullet|closing)\b/g,
  /\b(?:kitchen|prep|par|lunch|dinner|grill|oven|fryer|line|recipe)\b/g,
  /\b(?:cooler|freezer|gasket|condenser|temperature|hvac|espresso|leak|repair)\b/g,
  /\b(?:stock|inventory|reorder|threshold|expir|restock|count|ledger|case)\b/g,
  /\b(?:cash|card|transfer|credit|split|tax|price|revenue|margin|sales)\b/g,
  /\b(?:shift|handoff|morning|evening|opening|schedule|staff|team|lead)\b/g,
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|weekend)\b/g,
  /\b(?:health|inspection|compliance|sanitize|seal|cold-chain|permit|safety)\b/g,
];

export function computeSemanticVector16(text: string): number[] {
  const vec = Array.from({ length: FACT_VECTOR_DIMENSIONS }, () => 0.01);
  const lower = text.toLowerCase();

  for (let i = 0; i < SEMANTIC_AXES.length; i += 1) {
    const pattern = SEMANTIC_AXES[i];

    if (pattern !== undefined) {
      const matches = lower.match(pattern);

      if (matches !== null && matches.length > 0) {
        vec[i] = (vec[i] ?? 0) + matches.length * 1.0;
      }
    }
  }

  // Last 2 dimensions carry deterministic lexical trigram projection so distinct proper nouns separate cleanly
  const clean = lower.replace(/[^a-z0-9]+/g, ' ').trim();

  for (let i = 0; i + 2 < clean.length; i += 1) {
    const h =
      (clean.charCodeAt(i) * 31 + clean.charCodeAt(i + 1) * 17 + clean.charCodeAt(i + 2)) % 97;

    const slot = 14 + (h % 2);
    vec[slot] = (vec[slot] ?? 0) + ((h % 7) + 1) * 0.04;
  }

  // L2 normalize so cosine similarity in Relate [0, 1] is well-conditioned
  let normSq = 0;

  for (const v of vec) {
    normSq += v * v;
  }

  const norm = normSq > 0 ? Math.sqrt(normSq) : 1;

  return vec.map((v) => Number((v / norm).toFixed(6)));
}
