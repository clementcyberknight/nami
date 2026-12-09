import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { agentChatStreamEventSchema, type AgentChatStreamEvent } from '@pos/shared/aiAgent';
import { ipcContract, type IpcInput, type IpcOutput, type PosDesktopApi } from '@pos/shared/ipc';
import { IPC_CHANNELS, IPC_PUSH_CHANNELS, type IpcChannel } from '@pos/shared/ipcChannels';
import type { IpcWirePayload } from '@pos/shared/json';
import { proactiveReminderEventSchema, type ProactiveReminderEvent } from '@pos/shared/memory';
import { fail, resultSchema, type Result } from '@pos/shared/result';
import { voiceBridgeServerEventSchema, type VoiceBridgeServerEvent } from '@pos/shared/voiceAgent';

/** Invokes a contract channel and validates the reply before it reaches the renderer. */
async function invoke<C extends IpcChannel>(channel: C, input: IpcInput<C>): Promise<Result<IpcOutput<C>>> {
  const raw: unknown = await ipcRenderer.invoke(channel, input);
  const parsed = resultSchema(ipcContract[channel].output).safeParse(raw);

  if (!parsed.success) {
    return fail('INTERNAL', 'Malformed response from main process');
  }

  return parsed.data;
}

const api: PosDesktopApi = {
  getAppInfo: () => invoke(IPC_CHANNELS.appGetInfo, undefined),
  getOnboardingProfile: () => invoke(IPC_CHANNELS.onboardingGetProfile, undefined),
  saveOnboardingProfile: (input) => invoke(IPC_CHANNELS.onboardingSaveProfile, input),
  resetOnboardingProfile: () => invoke(IPC_CHANNELS.onboardingResetProfile, undefined),
  printThermalReceipt: (input) => invoke(IPC_CHANNELS.posPrintReceipt, input),
  getAiSdkSettings: () => invoke(IPC_CHANNELS.agentGetSettings, undefined),
  saveAiSdkSettings: (input) => invoke(IPC_CHANNELS.agentSaveSettings, input),
  runAgentChatTurn: (input) => invoke(IPC_CHANNELS.agentRunChat, input),
  cancelAgentChatTurn: (input) => invoke(IPC_CHANNELS.agentCancelChat, input),
  executeMemoryCommand: (input) => invoke(IPC_CHANNELS.memoryExecute, input),
  onReminderDue: (listener: (event: ProactiveReminderEvent) => void): (() => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, rawPayload: IpcWirePayload): void => {
      const parsed = proactiveReminderEventSchema.safeParse(rawPayload);

      if (parsed.success) {
        listener(parsed.data);
      }
    };

    ipcRenderer.on(IPC_PUSH_CHANNELS.memoryReminderDue, handler);

    return () => {
      ipcRenderer.removeListener(IPC_PUSH_CHANNELS.memoryReminderDue, handler);
    };
  },
  onAgentChatEvent: (listener: (event: AgentChatStreamEvent) => void): (() => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, rawPayload: IpcWirePayload): void => {
      const parsed = agentChatStreamEventSchema.safeParse(rawPayload);

      if (parsed.success) {
        listener(parsed.data);
      }
    };

    ipcRenderer.on(IPC_PUSH_CHANNELS.agentChatEvent, handler);

    return () => {
      ipcRenderer.removeListener(IPC_PUSH_CHANNELS.agentChatEvent, handler);
    };
  },
  getVoiceAgentSettings: () => invoke(IPC_CHANNELS.voiceGetSettings, undefined),
  saveVoiceAgentSettings: (input) => invoke(IPC_CHANNELS.voiceSaveSettings, input),
  startVoiceSession: (input) => invoke(IPC_CHANNELS.voiceStartSession, input),
  stopVoiceSession: (input) => invoke(IPC_CHANNELS.voiceStopSession, input),
  appendVoiceAudio: (input) => invoke(IPC_CHANNELS.voiceAppendAudio, input),
  sendVoiceTextTurn: (input) => invoke(IPC_CHANNELS.voiceSendTextTurn, input),
  submitVoiceToolOutput: (input) => invoke(IPC_CHANNELS.voiceSubmitToolOutput, input),
  interruptVoiceSession: (input) => invoke(IPC_CHANNELS.voiceInterrupt, input),
  updateVoiceSessionContext: (input) => invoke(IPC_CHANNELS.voiceUpdateContext, input),
  onVoiceAgentEvent: (listener: (event: VoiceBridgeServerEvent) => void): (() => void) => {
    const handler = (_ipcEvent: IpcRendererEvent, rawPayload: IpcWirePayload): void => {
      const parsed = voiceBridgeServerEventSchema.safeParse(rawPayload);

      if (parsed.success) {
        listener(parsed.data);
      }
    };

    ipcRenderer.on(IPC_PUSH_CHANNELS.voiceEvent, handler);

    return () => {
      ipcRenderer.removeListener(IPC_PUSH_CHANNELS.voiceEvent, handler);
    };
  },
};

contextBridge.exposeInMainWorld('posDesktop', api);
