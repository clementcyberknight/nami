import { useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { formatMoney } from '@/lib/format';
import type { Sale } from '../types';

interface RefundSaleModalProps {
  readonly sale: Sale | null;
  readonly onClose: () => void;
  readonly onConfirm: (saleId: string, restock: boolean) => void;
}

/** Explicit confirmation dialog required before refunding a sale (AGENTS.md §3). */
export function RefundSaleModal({ sale, onClose, onConfirm }: RefundSaleModalProps) {
  return (
    <Modal
      size="sm"
      role="alertdialog"
      isOpen={sale !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {sale !== null && <RefundSaleContent sale={sale} onConfirm={onConfirm} />}
    </Modal>
  );
}

function RefundSaleContent({
  sale,
  onConfirm,
}: {
  readonly sale: Sale;
  readonly onConfirm: (saleId: string, restock: boolean) => void;
}) {
  const close = useModalClose();
  const hasLineItems = sale.lines !== undefined && sale.lines.length > 0;
  const [restock, setRestock] = useState(hasLineItems);

  return (
    <>
      <ModalHeader
        title={`Refund order ${sale.orderNumber}?`}
        description="This marks the transaction as refunded and deducts it from your net revenue."
      />
      <ModalBody>
        <div className="flex flex-col gap-4">
          <dl className="flex flex-col gap-2 rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 text-body-2-regular">
            <div className="flex items-center justify-between">
              <dt className="text-text-secondary">Amount</dt>
              <dd className="text-body-2-semibold text-text-primary tabular-nums">
                {formatMoney(sale.totalCents)}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-text-secondary">Items</dt>
              <dd className="text-body-2-medium text-text-primary tabular-nums">{sale.itemCount}</dd>
            </div>
          </dl>

          {hasLineItems && (
            <Checkbox isSelected={restock} onChange={setRestock}>
              <span className="text-body-2-regular text-text-primary">
                Return items to inventory stock
              </span>
            </Checkbox>
          )}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            onConfirm(sale.id, restock);
            close();
          }}
        >
          Confirm refund
        </Button>
      </ModalFooter>
    </>
  );
}
