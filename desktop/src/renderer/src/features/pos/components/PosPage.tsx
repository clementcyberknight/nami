import { useCallback, useMemo, useState } from 'react';
import { useRelateMemory } from '@/api/useRelateMemory';
import { Input } from '@/components/base/input/input';
import { Tag, TagGroup } from '@/components/base/tag-group/tag-group';
import { useInventory, type InventoryItem } from '@/features/inventory';
import { useStoreOperations } from '@/features/operations';
import { useNavigation } from '@/features/shell/NavigationContext';
import { BarcodeIcon } from '@/ui/icons';
import { usePosCart } from '../PosCartContext';
import { OrderPanel } from './OrderPanel';
import { ProductCard } from './ProductCard';
import { SaleSuccessModal } from './SaleSuccessModal';
import { SplitPaymentModal } from './SplitPaymentModal';

const ALL_CATEGORY = 'all';

const SEARCH_FIELD_CLASS =
  'bg-background-primary-default ring-1 ring-border-button-default hover:ring-border-button-hover focus-within:ring-[1.5px] focus-within:ring-accent-500';

export function PosPage() {
  const { items } = useInventory();
  const { taxRateBps, activeShift } = useStoreOperations();
  const { posSearchQuery, setPosSearchQuery, posCategory, setPosCategory } = useNavigation();
  const { memoryBriefing, executeMemoryCommand } = useRelateMemory();
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);

  const {
    lines,
    totals,
    selectedCustomer,
    selectCustomer,
    payment,
    splitBreakdown,
    splitModalOpen,
    lastReceipt,
    receiptModalOpen,
    isPrintingReceipt,
    printError,
    selectProduct,
    stepQuantity,
    clearCart,
    selectSinglePayment,
    confirmSplit,
    setSplitModalOpen,
    setReceiptModalOpen,
    startNewSale,
    printLastReceipt,
    chargeOrder,
  } = usePosCart();

  const categories = useMemo(
    () => [...new Set(items.map((item) => item.category))].sort(),
    [items],
  );

  const activeCategory =
    posCategory === ALL_CATEGORY || categories.includes(posCategory) ? posCategory : ALL_CATEGORY;

  const filteredItems = useMemo(() => {
    const needle = posSearchQuery.trim().toLowerCase();

    return items.filter(
      (item) =>
        (activeCategory === ALL_CATEGORY || item.category === activeCategory) &&
        (needle === '' ||
          item.name.toLowerCase().includes(needle) ||
          item.category.toLowerCase().includes(needle) ||
          item.sku.toLowerCase().includes(needle) ||
          (item.barcode?.toLowerCase().includes(needle) ?? false)),
    );
  }, [items, activeCategory, posSearchQuery]);

  const quantityByItemId = useMemo(() => {
    const map = new Map<string, number>();

    for (const line of lines) {
      map.set(line.itemId, line.quantity);
    }

    return map;
  }, [lines]);

  const handleSelectProduct = useCallback(
    (item: InventoryItem): void => {
      selectProduct(item);
    },
    [selectProduct],
  );

  const handleCharge = useCallback((): void => {
    chargeOrder();
  }, [chargeOrder]);

  const handleCreateCustomer = useCallback(
    async (name: string, preferences: string): Promise<void> => {
      setIsSavingCustomer(true);

      try {
        const command =
          preferences !== ''
            ? { kind: 'upsert_guest' as const, name, preferences }
            : { kind: 'upsert_guest' as const, name };

        const result = await executeMemoryCommand(command);

        if (result.ok) {
          const saved = result.data.matchedGuests[0];

          if (saved !== undefined) {
            selectCustomer({
              key: saved.key,
              name: saved.name,
              vipTier: saved.vipTier,
              allergies: saved.allergies,
              preferences: saved.preferences,
              recoveryContext: saved.recoveryContext,
            });
          }
        }
      } finally {
        setIsSavingCustomer(false);
      }
    },
    [executeMemoryCommand, selectCustomer],
  );

  const handleSearchKeyDown = (event: { readonly key: string; readonly preventDefault: () => void }): void => {
    if (event.key !== 'Enter') return;
    const needle = posSearchQuery.trim().toLowerCase();

    const exactScanMatch =
      needle !== ''
        ? items.find(
            (item) =>
              item.quantity > (quantityByItemId.get(item.id) ?? 0) &&
              (item.sku.toLowerCase() === needle || item.barcode?.toLowerCase() === needle),
          )
        : undefined;

    if (exactScanMatch !== undefined) {
      event.preventDefault();
      handleSelectProduct(exactScanMatch);
      setPosSearchQuery('');

      return;
    }

    const firstAvailable = filteredItems.find((item) => item.quantity > (quantityByItemId.get(item.id) ?? 0));

    if (filteredItems.length === 1 && firstAvailable !== undefined) {
      event.preventDefault();
      handleSelectProduct(firstAvailable);
      setPosSearchQuery('');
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
            value={posSearchQuery}
            onChange={setPosSearchQuery}
            onKeyDown={handleSearchKeyDown}
            fieldClassName={SEARCH_FIELD_CLASS}
          />

          <TagGroup
            aria-label="Product categories"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={[activeCategory]}
            onSelectionChange={(keys) => {
              if (keys === 'all') return;

              for (const key of keys) {
                setPosCategory(String(key));
                break;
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
        customers={memoryBriefing?.guests ?? []}
        selectedCustomer={selectedCustomer}
        isSavingCustomer={isSavingCustomer}
        onSelectCustomer={selectCustomer}
        onCreateCustomer={handleCreateCustomer}
        payment={payment}
        splitBreakdown={splitBreakdown}
        lastReceipt={lastReceipt}
        isPrintingReceipt={isPrintingReceipt}
        onSelectSinglePayment={selectSinglePayment}
        onOpenSplitModal={() => {
          setSplitModalOpen(true);
        }}
        onOpenReceiptModal={() => {
          setReceiptModalOpen(true);
        }}
        onPrintReceipt={() => {
          void printLastReceipt();
        }}
        onStartNewSale={startNewSale}
        onStepQuantity={stepQuantity}
        onClear={clearCart}
        onCharge={handleCharge}
      />

      <SplitPaymentModal
        isOpen={splitModalOpen}
        totalCents={totals.totalCents}
        initialBreakdown={splitBreakdown}
        onClose={() => {
          setSplitModalOpen(false);
        }}
        onConfirm={confirmSplit}
      />

      <SaleSuccessModal
        isOpen={receiptModalOpen}
        receipt={lastReceipt}
        isPrinting={isPrintingReceipt}
        printError={printError}
        onClose={() => {
          setReceiptModalOpen(false);
        }}
        onPrint={() => {
          void printLastReceipt();
        }}
        onNextSale={startNewSale}
      />
    </div>
  );
}
