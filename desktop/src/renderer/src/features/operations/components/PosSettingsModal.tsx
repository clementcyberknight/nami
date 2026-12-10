import { useState, type SubmitEvent } from 'react';
import { formatBpsPercent, parsePercentToBps } from '@pos/shared/money';
import {
  ZOOM_VOICE_IDS,
  ZOOM_VOICE_OPTIONS,
  type SaveVoiceAgentSettingsInput,
  type ZoomVoiceId,
} from '@pos/shared/voiceAgent';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  useModalClose,
} from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Skeleton } from '@/components/base/skeleton/skeleton';
import { useMayaAgent } from '@/features/agent';
import { useStoreOperations } from '../StoreOperationsContext';

const FORM_ID = 'nami-settings-form';

interface PosSettingsModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

export function PosSettingsModal({ isOpen, onClose }: PosSettingsModalProps) {
  return (
    <Modal
      size="md"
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

function isZoomVoiceId(value: string | number | null | undefined): value is ZoomVoiceId {
  return ZOOM_VOICE_IDS.some((id) => id === value);
}

function PosSettingsForm() {
  const close = useModalClose();
  const { taxRateBps, setTaxRateBps } = useStoreOperations();
  const { voiceSettings, isSettingsLoading, saveVoiceSettings } = useMayaAgent();

  const [taxInput, setTaxInput] = useState(() => formatBpsInput(taxRateBps));
  const [voice, setVoice] = useState<ZoomVoiceId>(voiceSettings.voice);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const parsedTax = parsePercentToBps(taxInput);

    if (parsedTax === null) {
      setError('Enter a tax rate between 0% and 50% (up to 2 decimals)');

      return;
    }

    setIsSaving(true);
    setError(null);
    setTaxRateBps(parsedTax);

    const voiceInput: SaveVoiceAgentSettingsInput = {
      voice,
      providerType: voiceSettings.providerType,
      providerModel: voiceSettings.providerModel,
    };

    const voiceRes = await saveVoiceSettings(voiceInput);
    setIsSaving(false);

    if (!voiceRes.ok) {
      setError(voiceRes.error.message);

      return;
    }

    close();
  };

  return (
    <>
      <ModalHeader
        title="Settings"
        description="Configure POS sales tax and Nami's voice."
      />
      <ModalBody>
        {isSettingsLoading ? (
          <div className="flex flex-col gap-4 py-1">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : (
          <form
            id={FORM_ID}
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
            noValidate
            className="flex flex-col gap-4"
          >
            {/* POS Checkout Tax */}
            <div className="flex flex-col gap-3 rounded-2xl border border-separator-border bg-background-primary-default p-4">
              <p className="text-body-medium text-text-primary">POS Checkout</p>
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
            </div>

            {/* Nami Voice */}
            <div className="flex flex-col gap-3.5 rounded-2xl border border-separator-border bg-background-primary-default p-4">
              <p className="text-body-medium text-text-primary">Nami Voice</p>

              <Select
                label="Assistant voice"
                value={voice}
                onChange={(key) => {
                  if (isZoomVoiceId(key)) setVoice(key);
                }}
                triggerClassName="w-full"
              >
                {ZOOM_VOICE_OPTIONS.map((option) => (
                  <SelectItem
                    key={option.id}
                    id={option.id}
                    textValue={`${option.name} — ${option.description}`}
                  >
                    {option.name} — {option.description}
                  </SelectItem>
                ))}
              </Select>
            </div>
          </form>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} isDisabled={isSettingsLoading || isSaving}>
          {isSaving ? 'Saving…' : 'Save settings'}
        </Button>
      </ModalFooter>
    </>
  );
}
