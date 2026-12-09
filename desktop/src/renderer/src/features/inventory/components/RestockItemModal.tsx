import { useState, type SubmitEvent } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { formatCount } from '@/lib/format';
import { PlusIcon } from '@/ui/icons';
import type { InventoryItem, RestockItemInput } from '../types';

const FORM_ID = 'restock-inventory-item-form';
const QUICK_QUANTITIES: readonly number[] = [5, 10, 25, 50];

interface MutableRestockInput {
  itemId: string;
  quantity: number;
  expiresOn?: string | null;
  note?: string;
}

export interface RestockItemModalProps {
  readonly item: InventoryItem | null;
  readonly onClose: () => void;
  readonly onRestock: (input: RestockItemInput) => void;
}

export function RestockItemModal({ item, onClose, onRestock }: RestockItemModalProps) {
  return (
    <Modal
      size="md"
      isOpen={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {item !== null && <RestockItemForm item={item} onRestock={onRestock} />}
    </Modal>
  );
}

function parsePositiveCount(raw: string): number | null {
  const trimmed = raw.trim();

  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function RestockItemForm({
  item,
  onRestock,
}: {
  readonly item: InventoryItem;
  readonly onRestock: (input: RestockItemInput) => void;
}) {
  const close = useModalClose();
  const [quantityInput, setQuantityInput] = useState('10');
  const [expiresOn, setExpiresOn] = useState(item.expiresOn ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const parsedQty = parsePositiveCount(quantityInput);
  const projectedQty = item.quantity + (parsedQty ?? 0);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();

    if (parsedQty === null) {
      setError('Enter a whole quantity of 1 or more to restock.');

      return;
    }

    const cleanExpiry = expiresOn.trim();

    const nextExpiry =
      cleanExpiry === '' ? null : /^\d{4}-\d{2}-\d{2}$/.test(cleanExpiry) ? cleanExpiry : undefined;

    const restockInput: MutableRestockInput = {
      itemId: item.id,
      quantity: parsedQty,
    };

    if (nextExpiry !== undefined) restockInput.expiresOn = nextExpiry;

    if (note.trim() !== '') restockInput.note = note.trim();
    onRestock(restockInput);
    close();
  };

  return (
    <>
      <ModalHeader
        icon={PlusIcon}
        title="Restock Product"
        description={`${item.name} • ${item.category}`}
      />
      <ModalBody>
        <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {/* Current -> Projected Stock Preview */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-separator-border bg-background-secondary-default px-4 py-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
                Current stock
              </span>
              <span className="text-body-semibold text-text-primary tabular-nums">
                {formatCount(item.quantity)} {item.unit}
              </span>
            </div>
            <div className="flex flex-col items-end gap-0.5">
              <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
                After restock
              </span>
              <span className="font-display text-title-3-semibold text-text-primary tabular-nums">
                {formatCount(projectedQty)} {item.unit}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Input
              label={`Quantity to add (${item.unit})`}
              placeholder="10"
              inputMode="numeric"
              value={quantityInput}
              onChange={(value) => {
                setQuantityInput(value);
                setError(null);
              }}
              isInvalid={error !== null}
              errorMessage={error}
              autoFocus
            />

            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_QUANTITIES.map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setQuantityInput(String(preset));
                    setError(null);
                  }}
                >
                  +{preset} {item.unit}
                </Button>
              ))}
            </div>
          </div>

          <Input
            label="Batch expiry date (optional)"
            type="date"
            value={expiresOn}
            onChange={setExpiresOn}
            hint="Leave blank if this product does not expire."
          />

          <Input
            label="Restock note (optional)"
            placeholder="e.g. Morning supplier delivery"
            value={note}
            onChange={setNote}
          />
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID}>
          Confirm Restock
        </Button>
      </ModalFooter>
    </>
  );
}
