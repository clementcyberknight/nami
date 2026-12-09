import { z } from 'zod';
import {
  agentCancelChatInputSchema,
  agentRunChatInputSchema,
  aiSdkSettingsSchema,
  saveAiSdkSettingsInputSchema,
  type AgentCancelChatInput,
  type AgentChatStreamEvent,
  type AgentRunChatInput,
  type AiSdkSettings,
  type SaveAiSdkSettingsInput,
} from './aiAgent.ts';
import { IPC_CHANNELS, type IpcChannel } from './ipcChannels.ts';
import {
  memoryCommandResultSchema,
  memoryCommandSchema,
  type MemoryCommand,
  type MemoryCommandResult,
  type ProactiveReminderEvent,
} from './memory.ts';
import {
  onboardingProfileSchema,
  saveOnboardingInputSchema,
  type OnboardingProfile,
  type SaveOnboardingInput,
} from './onboarding.ts';
import { thermalReceiptPayloadSchema, type ThermalReceiptPayload } from './receipt.ts';
import type { Result } from './result.ts';
import {
  saveVoiceAgentSettingsInputSchema,
  voiceAgentSettingsSchema,
  voiceSessionAppendAudioInputSchema,
  voiceSessionInterruptInputSchema,
  voiceSessionSendTextInputSchema,
  voiceSessionStartInputSchema,
  voiceSessionStopInputSchema,
  voiceSessionSubmitToolOutputInputSchema,
  voiceSessionUpdateContextInputSchema,
  type SaveVoiceAgentSettingsInput,
  type VoiceAgentSettings,
  type VoiceBridgeServerEvent,
  type VoiceSessionAppendAudioInput,
  type VoiceSessionInterruptInput,
  type VoiceSessionSendTextInput,
  type VoiceSessionStartInput,
  type VoiceSessionStopInput,
  type VoiceSessionSubmitToolOutputInput,
  type VoiceSessionUpdateContextInput,
} from './voiceAgent.ts';

export const appInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  electron: z.string(),
  chrome: z.string(),
  node: z.string(),
  platform: z.string(),
});

export type AppInfo = z.infer<typeof appInfoSchema>;

interface IpcTypes {
  [IPC_CHANNELS.appGetInfo]: { input: undefined; output: AppInfo };
  [IPC_CHANNELS.onboardingGetProfile]: { input: undefined; output: OnboardingProfile | null };
  [IPC_CHANNELS.onboardingSaveProfile]: { input: SaveOnboardingInput; output: OnboardingProfile };
  [IPC_CHANNELS.onboardingResetProfile]: { input: undefined; output: boolean };
  [IPC_CHANNELS.posPrintReceipt]: { input: ThermalReceiptPayload; output: boolean };
  [IPC_CHANNELS.agentGetSettings]: { input: undefined; output: AiSdkSettings };
  [IPC_CHANNELS.agentSaveSettings]: { input: SaveAiSdkSettingsInput; output: AiSdkSettings };
  [IPC_CHANNELS.agentRunChat]: { input: AgentRunChatInput; output: boolean };
  [IPC_CHANNELS.agentCancelChat]: { input: AgentCancelChatInput; output: boolean };
  [IPC_CHANNELS.memoryExecute]: { input: MemoryCommand; output: MemoryCommandResult };
  [IPC_CHANNELS.voiceGetSettings]: { input: undefined; output: VoiceAgentSettings };
  [IPC_CHANNELS.voiceSaveSettings]: { input: SaveVoiceAgentSettingsInput; output: VoiceAgentSettings };
  [IPC_CHANNELS.voiceStartSession]: { input: VoiceSessionStartInput; output: boolean };
  [IPC_CHANNELS.voiceStopSession]: { input: VoiceSessionStopInput; output: boolean };
  [IPC_CHANNELS.voiceAppendAudio]: { input: VoiceSessionAppendAudioInput; output: boolean };
  [IPC_CHANNELS.voiceSendTextTurn]: { input: VoiceSessionSendTextInput; output: boolean };
  [IPC_CHANNELS.voiceSubmitToolOutput]: { input: VoiceSessionSubmitToolOutputInput; output: boolean };
  [IPC_CHANNELS.voiceInterrupt]: { input: VoiceSessionInterruptInput; output: boolean };
  [IPC_CHANNELS.voiceUpdateContext]: { input: VoiceSessionUpdateContextInput; output: boolean };
}

export type IpcInput<C extends IpcChannel> = IpcTypes[C]['input'];

export type IpcOutput<C extends IpcChannel> = IpcTypes[C]['output'];

export type IpcContract = {
  readonly [C in IpcChannel]: {
    readonly input: z.ZodType<IpcInput<C>>;
    readonly output: z.ZodType<IpcOutput<C>>;
  };
};

export const ipcContract: IpcContract = {
  [IPC_CHANNELS.appGetInfo]: { input: z.undefined(), output: appInfoSchema },
  [IPC_CHANNELS.onboardingGetProfile]: { input: z.undefined(), output: onboardingProfileSchema.nullable() },
  [IPC_CHANNELS.onboardingSaveProfile]: { input: saveOnboardingInputSchema, output: onboardingProfileSchema },
  [IPC_CHANNELS.onboardingResetProfile]: { input: z.undefined(), output: z.boolean() },
  [IPC_CHANNELS.posPrintReceipt]: { input: thermalReceiptPayloadSchema, output: z.boolean() },
  [IPC_CHANNELS.agentGetSettings]: { input: z.undefined(), output: aiSdkSettingsSchema },
  [IPC_CHANNELS.agentSaveSettings]: { input: saveAiSdkSettingsInputSchema, output: aiSdkSettingsSchema },
  [IPC_CHANNELS.agentRunChat]: { input: agentRunChatInputSchema, output: z.boolean() },
  [IPC_CHANNELS.agentCancelChat]: { input: agentCancelChatInputSchema, output: z.boolean() },
  [IPC_CHANNELS.memoryExecute]: { input: memoryCommandSchema, output: memoryCommandResultSchema },
  [IPC_CHANNELS.voiceGetSettings]: { input: z.undefined(), output: voiceAgentSettingsSchema },
  [IPC_CHANNELS.voiceSaveSettings]: { input: saveVoiceAgentSettingsInputSchema, output: voiceAgentSettingsSchema },
  [IPC_CHANNELS.voiceStartSession]: { input: voiceSessionStartInputSchema, output: z.boolean() },
  [IPC_CHANNELS.voiceStopSession]: { input: voiceSessionStopInputSchema, output: z.boolean() },
  [IPC_CHANNELS.voiceAppendAudio]: { input: voiceSessionAppendAudioInputSchema, output: z.boolean() },
  [IPC_CHANNELS.voiceSendTextTurn]: { input: voiceSessionSendTextInputSchema, output: z.boolean() },
  [IPC_CHANNELS.voiceSubmitToolOutput]: { input: voiceSessionSubmitToolOutputInputSchema, output: z.boolean() },
  [IPC_CHANNELS.voiceInterrupt]: { input: voiceSessionInterruptInputSchema, output: z.boolean() },
  [IPC_CHANNELS.voiceUpdateContext]: { input: voiceSessionUpdateContextInputSchema, output: z.boolean() },
};

export interface PosDesktopApi {
  readonly getAppInfo: () => Promise<Result<AppInfo>>;
  readonly getOnboardingProfile: () => Promise<Result<OnboardingProfile | null>>;
  readonly saveOnboardingProfile: (input: SaveOnboardingInput) => Promise<Result<OnboardingProfile>>;
  readonly resetOnboardingProfile: () => Promise<Result<boolean>>;
  readonly printThermalReceipt: (input: ThermalReceiptPayload) => Promise<Result<boolean>>;
  readonly getAiSdkSettings: () => Promise<Result<AiSdkSettings>>;
  readonly saveAiSdkSettings: (input: SaveAiSdkSettingsInput) => Promise<Result<AiSdkSettings>>;
  readonly runAgentChatTurn: (input: AgentRunChatInput) => Promise<Result<boolean>>;
  readonly cancelAgentChatTurn: (input: AgentCancelChatInput) => Promise<Result<boolean>>;
  readonly executeMemoryCommand: (input: MemoryCommand) => Promise<Result<MemoryCommandResult>>;
  readonly onReminderDue: (listener: (event: ProactiveReminderEvent) => void) => () => void;
  readonly onAgentChatEvent: (listener: (event: AgentChatStreamEvent) => void) => () => void;
  readonly getVoiceAgentSettings: () => Promise<Result<VoiceAgentSettings>>;
  readonly saveVoiceAgentSettings: (input: SaveVoiceAgentSettingsInput) => Promise<Result<VoiceAgentSettings>>;
  readonly startVoiceSession: (input: VoiceSessionStartInput) => Promise<Result<boolean>>;
  readonly stopVoiceSession: (input: VoiceSessionStopInput) => Promise<Result<boolean>>;
  readonly appendVoiceAudio: (input: VoiceSessionAppendAudioInput) => Promise<Result<boolean>>;
  readonly sendVoiceTextTurn: (input: VoiceSessionSendTextInput) => Promise<Result<boolean>>;
  readonly submitVoiceToolOutput: (input: VoiceSessionSubmitToolOutputInput) => Promise<Result<boolean>>;
  readonly interruptVoiceSession: (input: VoiceSessionInterruptInput) => Promise<Result<boolean>>;
  readonly updateVoiceSessionContext: (input: VoiceSessionUpdateContextInput) => Promise<Result<boolean>>;
  readonly onVoiceAgentEvent: (listener: (event: VoiceBridgeServerEvent) => void) => () => void;
}
