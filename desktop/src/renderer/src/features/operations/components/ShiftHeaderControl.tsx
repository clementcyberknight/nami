import { useState, type SubmitEvent } from 'react';
import { parseMajorToMinor } from '@pos/shared/money';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { useNavigation } from '@/features/shell/NavigationContext';
import { formatCount, formatMoney, formatTime } from '@/lib/format';
import { LockIcon, UnlockIcon } from '@/ui/icons';
import { useStoreOperations } from '../StoreOperationsContext';

const OPEN_FORM_ID = 'open-shift-form';

/** Header shift status + Open Shift / Close Shift controls with confirmation modals. */
export function ShiftHeaderControl() {
  const { activeShift } = useStoreOperations();
  const [modal, setModal] = useState<'open' | 'close' | null>(null);

  return (
    <>
      <div className="flex items-center gap-3">
        {activeShift !== null ? (
          <>
            <div className="flex flex-col items-end leading-tight">
              <span className="text-caption-2-semibold tracking-wider text-status-lime-text uppercase">
                Shift active
              </span>
              <span className="text-caption-1-medium text-text-primary tabular-nums">
                {activeShift.openedBy} · {formatTime(activeShift.openedAt)}
              </span>
            </div>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={LockIcon}
              onClick={() => {
                setModal('close');
              }}
              className="text-status-rose-text hover:text-status-rose-text"
            >
              Close Shift
            </Button>
          </>
        ) : (
          <>
            <div className="flex flex-col items-end leading-tight">
              <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
                Shift closed
              </span>
              <span className="text-caption-1-regular text-text-secondary">Not accepting orders</span>
            </div>
            <Button
              variant="primary"
              size="small"
              leadingIcon={UnlockIcon}
              onClick={() => {
                setModal('open');
              }}
            >
              Open Shift
            </Button>
          </>
        )}
      </div>

      <Modal
        size="sm"
        isOpen={modal !== null}
        onOpenChange={(open) => {
          if (!open) setModal(null);
        }}
      >
        {modal === 'open' && <OpenShiftModalContent />}
        {modal === 'close' && <CloseShiftModalContent />}
      </Modal>
    </>
  );
}

function OpenShiftModalContent() {
  const close = useModalClose();
  const { ownerName } = useNavigation();
  const { openShift } = useStoreOperations();
  const [cashierName, setCashierName] = useState(ownerName);
  const [floatInput, setFloatInput] = useState('200.00');
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmedName = cashierName.trim();

    if (trimmedName === '') {
      setNameError('Enter the cashier or staff name');

      return;
    }

    const cents = parseMajorToMinor(floatInput, 2, { allowEmptyAsZero: true });

    if (cents === null) {
      setError('Enter a valid amount, e.g. 200.00');

      return;
    }

    openShift(cents, trimmedName);
    close();
  };

  return (
    <>
      <ModalHeader
        title="Open shift"
        description="Enter who is running the register and the starting cash float to begin taking POS orders."
      />
      <ModalBody>
        <form id={OPEN_FORM_ID} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <Input
            label="Cashier / staff name"
            placeholder="e.g. Devon Brooks"
            value={cashierName}
            onChange={(value) => {
              setCashierName(value);
              setNameError(null);
            }}
            isInvalid={nameError !== null}
            errorMessage={nameError}
            autoFocus
          />
          <Input
            label="Opening cash float ($)"
            placeholder="200.00"
            inputMode="decimal"
            value={floatInput}
            onChange={(value) => {
              setFloatInput(value);
              setError(null);
            }}
            isInvalid={error !== null}
            errorMessage={error}
          />
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={OPEN_FORM_ID}>
          Open shift
        </Button>
      </ModalFooter>
    </>
  );
}

function CloseShiftModalContent() {
  const close = useModalClose();
  const { activeShift, shiftSummary, closeShift } = useStoreOperations();

  if (activeShift === null) return null;

  return (
    <>
      <ModalHeader
        title="Close shift"
        description={`Opened by ${activeShift.openedBy} at ${formatTime(activeShift.openedAt)}. Review your drawer totals before closing.`}
      />
      <ModalBody>
        <dl className="flex flex-col gap-2.5 rounded-2xl border border-separator-border bg-background-secondary-default p-4 text-body-2-regular">
          <div className="flex items-center justify-between">
            <dt className="text-text-secondary">Cashier</dt>
            <dd className="text-body-2-medium text-text-primary">{activeShift.openedBy}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-text-secondary">Orders completed</dt>
            <dd className="text-body-2-medium text-text-primary tabular-nums">
              {formatCount(shiftSummary.orderCount)}
              {shiftSummary.refundCount > 0 ? ` (${formatCount(shiftSummary.refundCount)} refunded)` : ''}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-text-secondary">Opening cash float</dt>
            <dd className="text-body-2-medium text-text-primary tabular-nums">
              {formatMoney(activeShift.openingCashCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-text-secondary">Cash sales</dt>
            <dd className="text-body-2-medium text-text-primary tabular-nums">
              {formatMoney(shiftSummary.cashCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-text-secondary">Card / Transfer / Split</dt>
            <dd className="text-body-2-medium text-text-primary tabular-nums">
              {formatMoney(shiftSummary.nonCashCents)}
            </dd>
          </div>
          <div className="mt-1 flex items-center justify-between border-t border-separator-border pt-2.5">
            <dt className="text-body-medium text-text-primary">Expected cash in drawer</dt>
            <dd className="text-body-semibold text-text-primary tabular-nums">
              {formatMoney(shiftSummary.expectedDrawerCents)}
            </dd>
          </div>
        </dl>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Keep open
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            closeShift();
            close();
          }}
        >
          Close shift
        </Button>
      </ModalFooter>
    </>
  );
}
