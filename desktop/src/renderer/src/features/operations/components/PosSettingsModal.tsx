import { useState, type SubmitEvent } from 'react';
import {
  AI_MODEL_OPTIONS,
  AI_PROVIDER_IDS,
  type AiProviderId,
  type SaveAiSdkSettingsInput,
} from '@pos/shared/aiAgent';
import { formatBpsPercent, parsePercentToBps } from '@pos/shared/money';
import {
  ZOOM_VOICE_IDS,
  ZOOM_VOICE_OPTIONS,
  type SaveVoiceAgentSettingsInput,
  type ZoomVoiceId,
} from '@pos/shared/voiceAgent';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Skeleton } from '@/components/base/skeleton/skeleton';
import { useMayaAgent } from '@/features/agent';
import { useStoreOperations } from '../StoreOperationsContext';

const FORM_ID = 'maya-settings-form';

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

function isZoomVoiceId(value: unknown): value is ZoomVoiceId {
  return ZOOM_VOICE_IDS.some((id) => id === value);
}

function isAiProviderId(value: unknown): value is AiProviderId {
  return AI_PROVIDER_IDS.some((id) => id === value);
}

function PosSettingsForm() {
  const close = useModalClose();
  const { taxRateBps, setTaxRateBps } = useStoreOperations();

  const {
    voiceSettings,
    isSettingsLoading,
    saveVoiceSettings,
    aiSettings,
    isAiSettingsLoading,
    saveAiSettings,
  } = useMayaAgent();

  const [taxInput, setTaxInput] = useState(() => formatBpsInput(taxRateBps));
  const [voice, setVoice] = useState<ZoomVoiceId>(voiceSettings.voice);
  const [zoomApiKey, setZoomApiKey] = useState('');
  const [clearSavedZoomKey, setClearSavedZoomKey] = useState(false);

  const [preferredProvider, setPreferredProvider] = useState<AiProviderId>(
    aiSettings.preferredProvider,
  );

  const [ollamaModel, setOllamaModel] = useState(aiSettings.ollamaModel);
  const [deepseekApiKey, setDeepseekApiKey] = useState('');
  const [clearDeepseekKey, setClearDeepseekKey] = useState(false);
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [clearOpenaiKey, setClearOpenaiKey] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLoading = isSettingsLoading || isAiSettingsLoading;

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

    if (zoomApiKey.trim() !== '') {
      voiceInput.zoomApiKey = zoomApiKey.trim();
    } else if (clearSavedZoomKey) {
      voiceInput.clearZoomApiKey = true;
    }

    const aiInput: SaveAiSdkSettingsInput = {
      preferredProvider,
      ollamaBaseUrl: aiSettings.ollamaBaseUrl,
      ollamaModel: ollamaModel.trim() || 'qwen2.5:3b',
      deepseekModel: aiSettings.deepseekModel,
      openaiModel: aiSettings.openaiModel,
    };

    if (deepseekApiKey.trim() !== '') {
      aiInput.deepseekApiKey = deepseekApiKey.trim();
    } else if (clearDeepseekKey) {
      aiInput.clearDeepseekApiKey = true;
    }

    if (openaiApiKey.trim() !== '') {
      aiInput.openaiApiKey = openaiApiKey.trim();
    } else if (clearOpenaiKey) {
      aiInput.clearOpenaiApiKey = true;
    }

    const [voiceRes, aiRes] = await Promise.all([
      saveVoiceSettings(voiceInput),
      saveAiSettings(aiInput),
    ]);

    setIsSaving(false);

    if (!voiceRes.ok) {
      setError(voiceRes.error.message);

      return;
    }

    if (!aiRes.ok) {
      setError(aiRes.error.message);

      return;
    }

    close();
  };

  const hasCloudAiKey =
    (aiSettings.hasDeepseekKey && !clearDeepseekKey) ||
    deepseekApiKey.trim() !== '' ||
    (aiSettings.hasOpenaiKey && !clearOpenaiKey) ||
    openaiApiKey.trim() !== '';

  return (
    <>
      <ModalHeader
        title="Settings"
        description="Configure POS sales tax, Personal AI Agent (AI SDK), and Zoom Live Voice."
      />
      <ModalBody>
        {isLoading ? (
          <div className="flex flex-col gap-4 py-1">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-20 w-full rounded-xl" />
          </div>
        ) : (
          <form
            id={FORM_ID}
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
            noValidate
            className="flex max-h-[66vh] flex-col gap-4 overflow-y-auto pe-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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

            {/* Personal AI Agent (Vercel AI SDK) */}
            <div className="flex flex-col gap-3.5 rounded-2xl border border-separator-border bg-background-primary-default p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-body-medium text-text-primary">Personal AI Agent (AI SDK)</p>
                <Chip variant="caption" color={hasCloudAiKey ? 'lime' : 'neutral'}>
                  {hasCloudAiKey ? 'AI SDK Ready' : 'Ollama / Instant'}
                </Chip>
              </div>

              <Select
                label="Default Chat Engine"
                value={preferredProvider}
                onChange={(key) => {
                  if (isAiProviderId(key)) setPreferredProvider(key);
                }}
                triggerClassName="w-full"
              >
                {AI_MODEL_OPTIONS.map((option) => (
                  <SelectItem
                    key={option.id}
                    id={option.id}
                    textValue={`${option.name} — ${option.subtitle}`}
                  >
                    {option.name} — {option.subtitle}
                  </SelectItem>
                ))}
              </Select>

              <Input
                label="Local Ollama Model (Offline)"
                placeholder="qwen2.5:3b"
                value={ollamaModel}
                onChange={setOllamaModel}
                hint="Connects locally to 127.0.0.1:11434 when Ollama is running."
              />

              <Input
                label="DeepSeek API Key (Optional)"
                type="password"
                placeholder={
                  aiSettings.maskedDeepseekKey !== null && !clearDeepseekKey
                    ? `Active key (${aiSettings.maskedDeepseekKey}) — paste to replace`
                    : 'Paste DEEPSEEK_API_KEY'
                }
                value={deepseekApiKey}
                onChange={(value) => {
                  setDeepseekApiKey(value);

                  if (value.trim() !== '') setClearDeepseekKey(false);
                }}
              />
              {aiSettings.hasDeepseekKey && !clearDeepseekKey && (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setClearDeepseekKey(true);
                      setDeepseekApiKey('');
                    }}
                  >
                    Remove DeepSeek key
                  </Button>
                </div>
              )}

              <Input
                label="OpenAI API Key (Optional)"
                type="password"
                placeholder={
                  aiSettings.maskedOpenaiKey !== null && !clearOpenaiKey
                    ? `Active key (${aiSettings.maskedOpenaiKey}) — paste to replace`
                    : 'Paste OPENAI_API_KEY'
                }
                value={openaiApiKey}
                onChange={(value) => {
                  setOpenaiApiKey(value);

                  if (value.trim() !== '') setClearOpenaiKey(false);
                }}
              />
              {aiSettings.hasOpenaiKey && !clearOpenaiKey && (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setClearOpenaiKey(true);
                      setOpenaiApiKey('');
                    }}
                  >
                    Remove OpenAI key
                  </Button>
                </div>
              )}
            </div>

            {/* Live Voice Co-Pilot (Zoom Voice Agent) */}
            <div className="flex flex-col gap-3.5 rounded-2xl border border-separator-border bg-background-primary-default p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-body-medium text-text-primary">Live Voice Co-Pilot</p>
                <Chip
                  variant="caption"
                  color={voiceSettings.isConfigured && !clearSavedZoomKey ? 'lime' : 'neutral'}
                >
                  {voiceSettings.isConfigured && !clearSavedZoomKey
                    ? 'Zoom Live Ready'
                    : 'Local Fallback'}
                </Chip>
              </div>

              <Input
                label="Zoom AI Services API Key"
                type="password"
                placeholder={
                  voiceSettings.maskedKey !== null && !clearSavedZoomKey
                    ? `Active key (${voiceSettings.maskedKey}) — paste to replace`
                    : 'Paste ZOOM_API_KEY from zoom.ai'
                }
                value={zoomApiKey}
                onChange={(value) => {
                  setZoomApiKey(value);

                  if (value.trim() !== '') setClearSavedZoomKey(false);
                }}
                hint={
                  voiceSettings.hasCustomKey && !clearSavedZoomKey
                    ? 'Stored locally on this machine. Leave blank to keep your saved key.'
                    : voiceSettings.hasEnvKey
                      ? 'Detected ZOOM_API_KEY from local .env environment.'
                      : 'Create an API key at zoom.ai → Configure → API Keys.'
                }
              />

              {voiceSettings.hasCustomKey && !clearSavedZoomKey && (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setClearSavedZoomKey(true);
                      setZoomApiKey('');
                    }}
                  >
                    Remove Zoom key
                  </Button>
                </div>
              )}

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
        <Button type="submit" form={FORM_ID} isDisabled={isLoading || isSaving}>
          {isSaving ? 'Saving…' : 'Save settings'}
        </Button>
      </ModalFooter>
    </>
  );
}
