import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { formatMoney } from '@/lib/format';
import { CheckIcon, PlusIcon, PrinterIcon } from '@/ui/icons';
import type { CompletedOrderReceipt, PosPaymentMethod } from '../types';
import { ThermalReceiptPreview } from './ThermalReceiptPreview';

const PAYMENT_LABELS: Readonly<Record<PosPaymentMethod, string>> = {
  cash: 'Cash',
  transfer: 'Bank Transfer',
  card: 'Card / POS',
  store_credit: 'Store Credit',
  split: 'Split Payment',
};

export interface SaleSuccessModalProps {
  readonly isOpen: boolean;
  readonly receipt: CompletedOrderReceipt | null;
  readonly isPrinting: boolean;
  readonly printError: string | null;
  readonly onClose: () => void;
  readonly onPrint: () => void;
  readonly onNextSale: () => void;
}

export function SaleSuccessModal({
  isOpen,
  receipt,
  isPrinting,
  printError,
  onClose,
  onPrint,
  onNextSale,
}: SaleSuccessModalProps) {
  return (
    <Modal
      size="md"
      isOpen={isOpen && receipt !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {receipt !== null && (
        <>
          <ModalHeader
            icon={CheckIcon}
            title="Sale Completed"
            description={`Receipt ${receipt.orderNumber} recorded and stock updated.`}
          />
          <ModalBody>
            <div className="flex flex-col gap-4">
              {/* Amount Paid Summary Card */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-separator-border bg-background-secondary-default px-4 py-3">
                <div className="flex flex-col gap-0.5">
                  <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
                    Amount Paid
                  </span>
                  <span className="font-display text-title-2-semibold text-text-primary tabular-nums">
                    {formatMoney(receipt.totalCents)}
                  </span>
                </div>
                <Chip variant="caption" color="lime">
                  {PAYMENT_LABELS[receipt.payment]}
                </Chip>
              </div>

              {/* 80mm Thermal Receipt Live Preview */}
              <div className="max-h-[340px] overflow-y-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <ThermalReceiptPreview receipt={receipt} />
              </div>

              {printError !== null && (
                <div
                  role="alert"
                  className="rounded-xl bg-status-rose-background px-3.5 py-2.5 text-caption-1-medium text-status-rose-text"
                >
                  {printError}
                </div>
              )}
            </div>
          </ModalBody>
          <ModalFooter>
            <Button
              variant="secondary"
              leadingIcon={PrinterIcon}
              disabled={isPrinting}
              onClick={onPrint}
            >
              {isPrinting ? 'Printing…' : 'Print Thermal Receipt'}
            </Button>
            <Button variant="primary" leadingIcon={PlusIcon} onClick={onNextSale}>
              Next Sale
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  );
}
