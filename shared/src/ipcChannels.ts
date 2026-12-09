/**
 * IPC channel names. Kept free of runtime dependencies so the sandboxed
 * preload can import it without bundling zod.
 */
export const IPC_CHANNELS = {
  appGetInfo: 'app:getInfo',
  onboardingGetProfile: 'onboarding:getProfile',
  onboardingSaveProfile: 'onboarding:saveProfile',
  onboardingResetProfile: 'onboarding:resetProfile',
  posPrintReceipt: 'pos:printReceipt',
  agentGetSettings: 'agent:getSettings',
  agentSaveSettings: 'agent:saveSettings',
  agentRunChat: 'agent:runChat',
  agentCancelChat: 'agent:cancelChat',
  memoryExecute: 'memory:execute',
  voiceGetSettings: 'voice:getSettings',
  voiceSaveSettings: 'voice:saveSettings',
  voiceStartSession: 'voice:startSession',
  voiceStopSession: 'voice:stopSession',
  voiceAppendAudio: 'voice:appendAudio',
  voiceSendTextTurn: 'voice:sendTextTurn',
  voiceSubmitToolOutput: 'voice:submitToolOutput',
  voiceInterrupt: 'voice:interrupt',
  voiceUpdateContext: 'voice:updateContext',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/** Push channels emitted from main -> renderer (subscribed via typed preload helpers). */
export const IPC_PUSH_CHANNELS = {
  voiceEvent: 'voice:event',
  agentChatEvent: 'agent:chatEvent',
  memoryReminderDue: 'memory:reminderDue',
} as const;
