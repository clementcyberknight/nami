import { useState, type ComponentType, type SubmitEvent } from 'react';
import { minorToDecimalString, parseMajorToMinor, sumMinor } from '@pos/shared/money';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { formatMoney } from '@/lib/format';
import { CardIcon, CashIcon, CheckIcon, SplitIcon, TransferIcon, WalletIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';
import {
  SINGLE_PAYMENT_METHODS,
  type SinglePaymentMethod,
  type SplitPaymentBreakdown,
} from '../types';

const FORM_ID = 'split-payment-form';

type IconComponent = ComponentType<{ className?: string }>;

const CHANNEL_META: Readonly<Record<SinglePaymentMethod, { label: string; icon: IconComponent }>> = {
  cash: { label: 'Cash', icon: CashIcon },
  transfer: { label: 'Bank Transfer', icon: TransferIcon },
  card: { label: 'Card / POS', icon: CardIcon },
  store_credit: { label: 'Store Credit', icon: WalletIcon },
};

const FIELD_CLASS =
  'bg-background-primary-default ring-1 ring-border-button-default hover:ring-border-button-hover focus-within:ring-[1.5px] focus-within:ring-accent-500';

interface SplitPaymentModalProps {
  readonly isOpen: boolean;
  readonly totalCents: number;
  readonly initialBreakdown: SplitPaymentBreakdown | null;
  readonly onClose: () => void;
  readonly onConfirm: (breakdown: SplitPaymentBreakdown) => void;
}

export function SplitPaymentModal({
  isOpen,
  totalCents,
  initialBreakdown,
  onClose,
  onConfirm,
}: SplitPaymentModalProps) {
  return (
    <Modal
      size="md"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {isOpen && (
        <SplitPaymentForm
          totalCents={totalCents}
          initialBreakdown={initialBreakdown}
          onConfirm={onConfirm}
        />
      )}
    </Modal>
  );
}

function centsToInput(cents: number): string {
  return cents <= 0 ? '' : minorToDecimalString(cents, 2);
}

function SplitPaymentForm({
  totalCents,
  initialBreakdown,
  onConfirm,
}: {
  readonly totalCents: number;
  readonly initialBreakdown: SplitPaymentBreakdown | null;
  readonly onConfirm: (breakdown: SplitPaymentBreakdown) => void;
}) {
  const close = useModalClose();

  const [inputs, setInputs] = useState<Readonly<Record<SinglePaymentMethod, string>>>(() => ({
    cash: initialBreakdown !== null ? centsToInput(initialBreakdown.cash) : '',
    transfer: initialBreakdown !== null ? centsToInput(initialBreakdown.transfer) : '',
    card: initialBreakdown !== null ? centsToInput(initialBreakdown.card) : '',
    store_credit: initialBreakdown !== null ? centsToInput(initialBreakdown.store_credit) : '',
  }));

  const parsedValues: Record<SinglePaymentMethod, number | null> = {
    cash: parseMajorToMinor(inputs.cash, 2, { allowEmptyAsZero: true }),
    transfer: parseMajorToMinor(inputs.transfer, 2, { allowEmptyAsZero: true }),
    card: parseMajorToMinor(inputs.card, 2, { allowEmptyAsZero: true }),
    store_credit: parseMajorToMinor(inputs.store_credit, 2, { allowEmptyAsZero: true }),
  };

  const validAmounts: number[] = [];
  let activeCount = 0;
  let hasInvalid = false;

  for (const method of SINGLE_PAYMENT_METHODS) {
    const val = parsedValues[method];

    if (val === null) {
      hasInvalid = true;
    } else {
      validAmounts.push(val);

      if (val > 0) activeCount += 1;
    }
  }

  const allocatedCents = sumMinor(validAmounts);

  const remainingCents = totalCents - allocatedCents;
  const isBalanced = !hasInvalid && totalCents > 0 && remainingCents === 0 && activeCount > 0;
  const isOver = !hasInvalid && remainingCents < 0;

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();

    if (!isBalanced) return;
    onConfirm({
      cash: parsedValues.cash ?? 0,
      transfer: parsedValues.transfer ?? 0,
      card: parsedValues.card ?? 0,
      store_credit: parsedValues.store_credit ?? 0,
    });
    close();
  };

  const updateChannel = (method: SinglePaymentMethod, value: string): void => {
    setInputs((current) => ({ ...current, [method]: value }));
  };

  return (
    <>
      <ModalHeader
        icon={SplitIcon}
        title="Split Payment Breakdown"
        description="Allocate the order total across multiple payment channels."
      />
      <ModalBody>
        <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {/* Top order total summary */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-separator-border bg-background-secondary-default px-4 py-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
                Order total to pay
              </span>
              <span className="font-display text-title-2-semibold text-text-primary tabular-nums">
                {formatMoney(totalCents)}
              </span>
            </div>
            <div className="flex flex-col items-end gap-0.5">
              <span className="text-caption-1-regular text-text-secondary">Active Methods</span>
              <span className="text-body-2-semibold text-text-primary tabular-nums">
                {activeCount} Selected
              </span>
            </div>
          </div>

          {/* Channel inputs */}
          <div className="flex flex-col gap-2.5">
            {SINGLE_PAYMENT_METHODS.map((method, index) => {
              const { label, icon: Icon } = CHANNEL_META[method];
              const isInvalid = parsedValues[method] === null;

              return (
                <div key={method} className="grid grid-cols-[1fr_196px] items-center gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-background-secondary-default text-foreground-icon-secondary">
                      <Icon className="size-4.5" />
                    </span>
                    <span className="truncate text-body-medium text-text-primary">{label}</span>
                  </div>
                  <Input
                    aria-label={`${label} amount`}
                    placeholder="0.00"
                    inputMode="decimal"
                    leadingAddon={<span className="ps-1.5 text-body-2-medium text-text-tertiary">$</span>}
                    value={inputs[method]}
                    onChange={(value) => {
                      updateChannel(method, value);
                    }}
                    isInvalid={isInvalid}
                    fieldClassName={FIELD_CLASS}
                    inputClassName="text-end tabular-nums"
                    autoFocus={index === 0}
                  />
                </div>
              );
            })}
          </div>

          {/* Live balance indicator */}
          <div
            role="status"
            className={cx(
              'flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-body-2-medium',
              isBalanced
                ? 'bg-status-lime-background text-status-lime-text'
                : isOver || hasInvalid
                  ? 'bg-status-rose-background text-status-rose-text'
                  : 'bg-background-secondary-default text-text-secondary',
            )}
          >
            <span className="flex items-center gap-1.5">
              {isBalanced && <CheckIcon className="size-4 shrink-0" />}
              {hasInvalid
                ? 'Enter valid dollar amounts'
                : isBalanced
                  ? 'Balanced perfectly'
                  : isOver
                    ? 'Over allocated'
                    : 'Remaining to allocate'}
            </span>
            <span className="font-semibold tabular-nums">
              {hasInvalid ? '—' : formatMoney(Math.abs(remainingCents))}
            </span>
          </div>
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} disabled={!isBalanced}>
          Confirm Split Payment
        </Button>
      </ModalFooter>
    </>
  );
}
