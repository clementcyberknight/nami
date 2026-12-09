import { Button } from '@/components/base/buttons/button';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { formatCount, formatMoney } from '@/lib/format';
import { TrashIcon } from '@/ui/icons';
import type { InventoryItem } from '../types';

export interface DeleteProductModalProps {
  readonly item: InventoryItem | null;
  readonly onClose: () => void;
  readonly onConfirmDelete: (item: InventoryItem) => void;
}

export function DeleteProductModal({
  item,
  onClose,
  onConfirmDelete,
}: DeleteProductModalProps) {
  return (
    <Modal
      size="sm"
      isOpen={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {item !== null && (
        <>
          <ModalHeader
            icon={TrashIcon}
            title="Delete Product"
            description={`Remove "${item.name}" from Inventory?`}
          />
          <ModalBody>
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between rounded-2xl border border-separator-border bg-background-secondary-default px-3.5 py-2.5">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-body-2-semibold text-text-primary">
                    {item.name}
                  </span>
                  <span className="text-caption-1-regular text-text-tertiary">
                    {item.category} • {formatMoney(item.priceCents)}
                  </span>
                </div>
                <span className="text-caption-1-semibold text-text-secondary tabular-nums">
                  {formatCount(item.quantity)} {item.unit}
                </span>
              </div>
              <p className="text-body-2-regular text-text-secondary">
                This permanently removes the product from Inventory and the POS order catalog. Past
                completed sales receipts remain intact.
              </p>
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              leadingIcon={TrashIcon}
              onClick={() => {
                onConfirmDelete(item);
                onClose();
              }}
            >
              Delete Product
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  );
}
