import { useCallback, useMemo, useState } from 'react';
import { Input } from '@/components/base/input/input';
import { Tag, TagGroup } from '@/components/base/tag-group/tag-group';
import { useInventory, type InventoryItem } from '@/features/inventory';
import { useStoreOperations } from '@/features/operations';
import { BarcodeIcon } from '@/ui/icons';
import { addProductToLines, calculateOrderTotals, stepLineQuantity } from '../domain';
import type {
  CompletedOrderReceipt,
  OrderLine,
  PosPaymentMethod,
  SinglePaymentMethod,
  SplitPaymentBreakdown,
} from '../types';
import { OrderPanel } from './OrderPanel';
import { ProductCard } from './ProductCard';
import { SplitPaymentModal } from './SplitPaymentModal';

const ALL_CATEGORY = 'all';

const SEARCH_FIELD_CLASS =
  'bg-background-primary-default ring-1 ring-border-button-default hover:ring-border-button-hover focus-within:ring-[1.5px] focus-within:ring-accent-500';

export function PosPage() {
  const { items } = useInventory();
  const { taxRateBps, activeShift, recordSale } = useStoreOperations();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>(ALL_CATEGORY);
  const [lines, setLines] = useState<readonly OrderLine[]>([]);
  const [payment, setPayment] = useState<PosPaymentMethod>('cash');
  const [splitBreakdown, setSplitBreakdown] = useState<SplitPaymentBreakdown | null>(null);
  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<CompletedOrderReceipt | null>(null);

  const categories = useMemo(
    () => [...new Set(items.map((item) => item.category))].sort(),
    [items],
  );

  const filteredItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter(
      (item) =>
        (category === ALL_CATEGORY || item.category === category) &&
        (needle === '' ||
          item.name.toLowerCase().includes(needle) ||
          item.category.toLowerCase().includes(needle)),
    );
  }, [items, category, query]);

  const quantityByItemId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of lines) {
      map.set(line.itemId, line.quantity);
    }
    return map;
  }, [lines]);

  const totals = useMemo(() => calculateOrderTotals(lines, taxRateBps), [lines, taxRateBps]);

  const handleSelectProduct = useCallback((item: InventoryItem): void => {
    setLastReceipt(null);
    setLines((current) => addProductToLines(current, item));
  }, []);

  const handleStepQuantity = useCallback((itemId: string, delta: -1 | 1): void => {
    setLines((current) => stepLineQuantity(current, itemId, delta));
  }, []);

  const handleClear = useCallback((): void => {
    setLines([]);
    setSplitBreakdown(null);
    if (payment === 'split') setPayment('cash');
  }, [payment]);

  const handleSelectSinglePayment = useCallback((method: SinglePaymentMethod): void => {
    setPayment(method);
    setSplitBreakdown(null);
  }, []);

  const handleConfirmSplit = useCallback((breakdown: SplitPaymentBreakdown): void => {
    setSplitBreakdown(breakdown);
    setPayment('split');
  }, []);

  const handleCharge = useCallback((): void => {
    if (lines.length === 0 || activeShift === null) return;
    const chargedTotals = calculateOrderTotals(lines, taxRateBps);
    const sale = recordSale({
      payment,
      totalCents: chargedTotals.totalCents,
      itemCount: chargedTotals.itemCount,
      lines: lines.map((line) => ({
        itemId: line.itemId,
        name: line.name,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
      })),
      ...(payment === 'split' && splitBreakdown !== null ? { splitBreakdown } : {}),
    });
    setLines([]);
    setSplitBreakdown(null);
    if (payment === 'split') setPayment('cash');
    setLastReceipt({
      orderNumber: sale.orderNumber,
      totalCents: sale.totalCents,
      payment,
    });
  }, [lines, activeShift, taxRateBps, recordSale, payment, splitBreakdown]);

  const handleSearchKeyDown = (event: { readonly key: string; readonly preventDefault: () => void }): void => {
    if (event.key !== 'Enter') return;
    const firstAvailable = filteredItems.find((item) => item.quantity > (quantityByItemId.get(item.id) ?? 0));
    if (filteredItems.length === 1 && firstAvailable !== undefined) {
      event.preventDefault();
      handleSelectProduct(firstAvailable);
      setQuery('');
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden lg:flex-row">
      {/* Left: search + category pills + product grid */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 p-5">
        <div className="flex flex-col gap-3">
          <Input
            aria-label="Scan barcode or search products"
            type="search"
            placeholder="Scan barcode or search products…"
            leadingIcon={BarcodeIcon}
            value={query}
            onChange={setQuery}
            onKeyDown={handleSearchKeyDown}
            fieldClassName={SEARCH_FIELD_CLASS}
          />

          <TagGroup
            aria-label="Product categories"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[category]}
            onSelectionChange={(keys) => {
              if (keys === 'all') return;
              for (const key of keys) {
                if (typeof key === 'string') {
                  setCategory(key);
                  break;
                }
              }
            }}
          >
            <Tag id={ALL_CATEGORY}>All</Tag>
            {categories.map((name) => (
              <Tag key={name} id={name}>
                {name}
              </Tag>
            ))}
          </TagGroup>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {filteredItems.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-separator-border bg-background-primary-default text-center">
              <p className="text-body-medium text-text-secondary">No matching products</p>
              <p className="mt-0.5 text-caption-1-regular text-text-tertiary">
                Try another search or add a product in Inventory
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 pb-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {filteredItems.map((item) => (
                <ProductCard
                  key={item.id}
                  item={item}
                  quantityInOrder={quantityByItemId.get(item.id) ?? 0}
                  onSelect={handleSelectProduct}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: live order & payment panel */}
      <OrderPanel
        lines={lines}
        totals={totals}
        taxRateBps={taxRateBps}
        shiftOpen={activeShift !== null}
        payment={payment}
        splitBreakdown={splitBreakdown}
        lastReceipt={lastReceipt}
        onSelectSinglePayment={handleSelectSinglePayment}
        onOpenSplitModal={() => {
          setSplitModalOpen(true);
        }}
        onStepQuantity={handleStepQuantity}
        onClear={handleClear}
        onCharge={handleCharge}
      />

      <SplitPaymentModal
        isOpen={splitModalOpen}
        totalCents={totals.totalCents}
        initialBreakdown={splitBreakdown}
        onClose={() => {
          setSplitModalOpen(false);
        }}
        onConfirm={handleConfirmSplit}
      />
    </div>
  );
}
