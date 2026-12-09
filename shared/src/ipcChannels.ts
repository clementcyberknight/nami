/**
 * IPC channel names. Kept free of runtime dependencies so the sandboxed
 * preload can import it without bundling zod.
 */
export const IPC_CHANNELS = {
  appGetInfo: 'app:getInfo',
  onboardingGetProfile: 'onboarding:getProfile',
  onboardingSaveProfile: 'onboarding:saveProfile',
  onboardingResetProfile: 'onboarding:resetProfile',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
