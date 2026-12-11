import { useState, type SubmitEvent } from 'react';
import { formatBpsPercent, parsePercentToBps } from '@pos/shared/money';
import {
  ZOOM_VOICE_IDS,
  ZOOM_VOICE_OPTIONS,
  type SaveVoiceAgentSettingsInput,
  type ZoomVoiceId,
} from '@pos/shared/voiceAgent';
import {
  MAX_WAKE_WORD_SAMPLES,
  MIN_WAKE_WORD_SAMPLES,
  WAKE_WORD_SENSITIVITIES,
  type WakeWordSensitivity,
} from '@pos/shared/wakeWord';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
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
import { useNavigation } from '@/features/shell/NavigationContext';
import { WakeWordEnrollmentPanel } from '@/features/voice';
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

function isWakeWordSensitivity(
  value: string | number | null | undefined,
): value is WakeWordSensitivity {
  return WAKE_WORD_SENSITIVITIES.some((id) => id === value);
}

function PosSettingsForm() {
  const close = useModalClose();
  const { ownerName } = useNavigation();
  const { taxRateBps, setTaxRateBps } = useStoreOperations();

  const {
    voiceSettings,
    isSettingsLoading,
    saveVoiceSettings,
    wakeWordStatus,
    wakeStandbyListening,
    setIsEnrollingWakeWord,
    enrollWakeWordSample,
    removeLastWakeWordSample,
    clearWakeWordSamples,
    updateWakeWordSettings,
  } = useMayaAgent();

  const [taxInput, setTaxInput] = useState(() => formatBpsInput(taxRateBps));
  const [voice, setVoice] = useState<ZoomVoiceId>(voiceSettings.voice);
  const [wakeEnabled, setWakeEnabled] = useState<boolean>(wakeWordStatus.enabled);

  const [wakeSensitivity, setWakeSensitivity] = useState<WakeWordSensitivity>(
    wakeWordStatus.sensitivity,
  );

  const [showWakeRecorder, setShowWakeRecorder] = useState(false);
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

    const voiceInput: SaveVoiceAgentSettingsInput = { voice };

    const [voiceRes] = await Promise.all([
      saveVoiceSettings(voiceInput),
      updateWakeWordSettings({
        enabled: wakeWordStatus.isReady ? wakeEnabled : false,
        sensitivity: wakeSensitivity,
      }),
    ]);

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

            {/* On-device "Hey Nami" Wake Word (openWakeWord ONNX) */}
            <div className="flex flex-col gap-3.5 rounded-2xl border border-separator-border bg-background-primary-default p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <p className="text-body-medium text-text-primary">
                    Hands-Free Wake Word (&ldquo;Hey Nami&rdquo;)
                  </p>
                  <p className="text-caption-1-regular text-text-secondary">
                    100% local openWakeWord ONNX · {wakeWordStatus.sampleCount} /{' '}
                    {MAX_WAKE_WORD_SAMPLES} owner &amp; staff samples
                  </p>
                </div>

                <Chip
                  variant="caption"
                  color={
                    wakeStandbyListening
                      ? 'lime'
                      : wakeWordStatus.isReady
                        ? 'cyan'
                        : 'neutral'
                  }
                >
                  {wakeStandbyListening
                    ? 'Listening offline'
                    : wakeWordStatus.isReady
                      ? wakeEnabled
                        ? 'Ready'
                        : 'Paused'
                      : `Need ${String(MIN_WAKE_WORD_SAMPLES)}+ samples`}
                </Chip>
              </div>

              <Checkbox
                isSelected={wakeWordStatus.isReady && wakeEnabled}
                isDisabled={!wakeWordStatus.isReady}
                onChange={(checked) => {
                  setWakeEnabled(checked);
                }}
              >
                <span className="text-body-2-regular text-text-primary">
                  Wake Nami hands-free when I or my staff say &ldquo;Hey Nami&rdquo;
                </span>
              </Checkbox>

              <div className="flex flex-wrap items-end justify-between gap-2.5">
                <div className="min-w-[200px] flex-1">
                  <Select
                    label="Wake sensitivity"
                    value={wakeSensitivity}
                    onChange={(key) => {
                      if (isWakeWordSensitivity(key)) setWakeSensitivity(key);
                    }}
                    triggerClassName="w-full"
                  >
                    <SelectItem id="balanced" textValue="Balanced (Recommended)">
                      Balanced (Recommended)
                    </SelectItem>
                    <SelectItem id="strict" textValue="Strict — noisy store counter">
                      Strict — noisy store counter
                    </SelectItem>
                    <SelectItem id="sensitive" textValue="Sensitive — quiet room / far mic">
                      Sensitive — quiet room / far mic
                    </SelectItem>
                  </Select>
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  onClick={() => {
                    setShowWakeRecorder((open) => !open);
                  }}
                >
                  {showWakeRecorder
                    ? 'Hide recorder'
                    : wakeWordStatus.sampleCount === 0
                      ? 'Enroll "Hey Nami" (8–15x)'
                      : 'Add staff / re-record'}
                </Button>
              </div>

              {showWakeRecorder && (
                <WakeWordEnrollmentPanel
                  variant="card"
                  defaultSpeakerName={ownerName.trim() !== '' ? ownerName.trim() : 'Owner'}
                  controller={{
                    status: wakeWordStatus,
                    enrollSample: enrollWakeWordSample,
                    removeLastSample: removeLastWakeWordSample,
                    clearSamples: clearWakeWordSamples,
                    onRecordingActiveChange: setIsEnrollingWakeWord,
                  }}
                  onStatusChange={(next) => {
                    if (next.isReady && !wakeWordStatus.isReady) {
                      setWakeEnabled(true);
                    } else if (!next.isReady) {
                      setWakeEnabled(false);
                    }
                  }}
                />
              )}
            </div>
          </form>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} disabled={isSettingsLoading || isSaving}>
          {isSaving ? 'Saving…' : 'Save settings'}
        </Button>
      </ModalFooter>
    </>
  );
}
