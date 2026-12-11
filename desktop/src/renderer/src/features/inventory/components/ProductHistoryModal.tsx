import { useMemo } from 'react';
import { Chip, type ChipColor } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { formatCount } from '@/lib/format';
import { HistoryIcon, PlusIcon, ResetIcon } from '@/ui/icons';
import type {
  InventoryHistoryEntry,
  InventoryHistoryKind,
  InventoryItem,
} from '../types';

const KIND_META: Readonly<Record<InventoryHistoryKind, { label: string; color: ChipColor }>> = {
  initial: { label: 'Initial stock', color: 'neutral' },
  restock: { label: 'Restocked', color: 'lime' },
  recount: { label: 'Stock recount', color: 'cyan' },
  restock_reset: { label: 'Reset restock', color: 'orange' },
  sale: { label: 'POS sale', color: 'neutral' },
  refund: { label: 'Refund restock', color: 'cyan' },
};

const DATE_TIME = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export interface ProductHistoryModalProps {
  readonly item: InventoryItem | null;
  readonly entries: readonly InventoryHistoryEntry[];
  readonly onClose: () => void;
  readonly onOpenRestock: (item: InventoryItem) => void;
  readonly onResetRestock: (itemId: string, entryId?: string) => void;
}

export function ProductHistoryModal({
  item,
  entries,
  onClose,
  onOpenRestock,
  onResetRestock,
}: ProductHistoryModalProps) {
  const activeRestockTotal = useMemo(
    () =>
      entries.reduce(
        (sum, entry) =>
          entry.kind === 'restock' && entry.resettable
            ? sum + Math.max(0, entry.quantityDelta)
            : sum,
        0,
      ),
    [entries],
  );

  return (
    <Modal
      size="md"
      isOpen={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {item !== null && (
        <>
          <ModalHeader
            icon={HistoryIcon}
            title={item.name}
            description={`${item.category} • Stock movement & restock ledger`}
          />
          <ModalBody>
            <div className="flex flex-col gap-4">
              {/* Top summary & Reset Restock bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-separator-border bg-background-secondary-default px-4 py-3">
                <div className="flex items-center gap-5">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
                      In stock
                    </span>
                    <span className="font-display text-title-3-semibold text-text-primary tabular-nums">
                      {formatCount(item.quantity)} {item.unit}
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
                      Active restocked
                    </span>
                    <span className="text-body-semibold text-text-primary tabular-nums">
                      +{formatCount(activeRestockTotal)} {item.unit}
                    </span>
                  </div>
                </div>

                <Button
                  variant="secondary"
                  size="xs"
                  leadingIcon={ResetIcon}
                  isDisabled={activeRestockTotal <= 0}
                  onClick={() => {
                    onResetRestock(item.id);
                  }}
                >
                  Reset Restock
                </Button>
              </div>

              {/* Chronological History Ledger */}
              <div className="max-h-[340px] overflow-y-auto rounded-2xl border border-separator-border bg-background-primary-default [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {entries.length === 0 ? (
                  <div className="flex h-32 items-center justify-center text-body-2-regular text-text-tertiary">
                    No stock movements recorded yet.
                  </div>
                ) : (
                  <ul className="divide-y divide-separator-border">
                    {entries.map((entry) => {
                      const meta = KIND_META[entry.kind];
                      const deltaPrefix = entry.quantityDelta > 0 ? '+' : '';

                      return (
                        <li
                          key={entry.id}
                          className="flex items-center justify-between gap-3 px-4 py-3"
                        >
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <Chip variant="caption" color={meta.color}>
                                {meta.label}
                              </Chip>
                              <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                                {DATE_TIME.format(new Date(entry.createdAt))}
                              </span>
                            </div>
                            <span className="truncate text-body-2-regular text-text-secondary">
                              {entry.note}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-2.5">
                            <div className="flex flex-col items-end">
                              <span className="text-body-2-semibold text-text-primary tabular-nums">
                                {deltaPrefix}
                                {formatCount(entry.quantityDelta)} {item.unit}
                              </span>
                              <span className="text-caption-2-regular text-text-tertiary tabular-nums">
                                {formatCount(entry.previousQuantity)} →{' '}
                                {formatCount(entry.resultingQuantity)} {item.unit}
                              </span>
                            </div>

                            {entry.kind === 'restock' && entry.resettable && (
                              <Button
                                variant="ghost"
                                size="xs"
                                leadingIcon={ResetIcon}
                                aria-label={`Reset +${String(entry.quantityDelta)} restock`}
                                onClick={() => {
                                  onResetRestock(item.id, entry.id);
                                }}
                              >
                                Reset
                              </Button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </ModalBody>
          <ModalFooter>
            <Button
              variant="secondary"
              leadingIcon={PlusIcon}
              onClick={() => {
                onClose();
                onOpenRestock(item);
              }}
            >
              Restock Product
            </Button>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  );
}
