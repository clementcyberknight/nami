import { useState, type SubmitEvent } from 'react';
import { formatBpsPercent, parsePercentToBps } from '@pos/shared/money';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { useStoreOperations } from '../StoreOperationsContext';

const FORM_ID = 'pos-settings-form';

interface PosSettingsModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

export function PosSettingsModal({ isOpen, onClose }: PosSettingsModalProps) {
  return (
    <Modal
      size="sm"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {isOpen && <PosSettingsForm />}
    </Modal>
  );
}

function formatBpsInput(bps: number): string {
  return formatBpsPercent(bps).replace('%', '');
}

const TAX_PRESETS: readonly number[] = [0, 500, 750, 800, 1_000];

function PosSettingsForm() {
  const close = useModalClose();
  const { taxRateBps, setTaxRateBps } = useStoreOperations();
  const [taxInput, setTaxInput] = useState(() => formatBpsInput(taxRateBps));
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const parsed = parsePercentToBps(taxInput);
    if (parsed === null) {
      setError('Enter a rate between 0% and 50% (up to 2 decimals)');
      return;
    }
    setTaxRateBps(parsed);
    close();
  };

  return (
    <>
      <ModalHeader title="POS settings" description="Configure the tax rate applied to orders at checkout." />
      <ModalBody>
        <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <Input
            label="Sales tax rate (%)"
            placeholder="8"
            inputMode="decimal"
            value={taxInput}
            onChange={(value) => {
              setTaxInput(value);
              setError(null);
            }}
            isInvalid={error !== null}
            errorMessage={error}
            hint={error === null ? 'Set to 0 to disable tax on POS orders.' : undefined}
            autoFocus
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {TAX_PRESETS.map((bps) => {
              const label = `${formatBpsInput(bps)}%`;
              return (
                <Button
                  key={bps}
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setTaxInput(formatBpsInput(bps));
                    setError(null);
                  }}
                >
                  {label}
                </Button>
              );
            })}
          </div>
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID}>
          Save settings
        </Button>
      </ModalFooter>
    </>
  );
}
