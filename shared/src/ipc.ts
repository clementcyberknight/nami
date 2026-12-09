import { z } from 'zod';
import { IPC_CHANNELS, type IpcChannel } from './ipcChannels.ts';
import {
  onboardingProfileSchema,
  saveOnboardingInputSchema,
  type OnboardingProfile,
  type SaveOnboardingInput,
} from './onboarding.ts';
import type { Result } from './result.ts';

// ---- Schemas (single source of truth for every renderer -> main IPC call, AGENTS.md §8.D) ----

export const appInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  electron: z.string(),
  chrome: z.string(),
  node: z.string(),
  platform: z.string(),
});
export type AppInfo = z.infer<typeof appInfoSchema>;

/** Input/output types per channel, inferred from the schemas above. */
interface IpcTypes {
  [IPC_CHANNELS.appGetInfo]: { input: undefined; output: AppInfo };
  [IPC_CHANNELS.onboardingGetProfile]: { input: undefined; output: OnboardingProfile | null };
  [IPC_CHANNELS.onboardingSaveProfile]: { input: SaveOnboardingInput; output: OnboardingProfile };
  [IPC_CHANNELS.onboardingResetProfile]: { input: undefined; output: boolean };
}

export type IpcInput<C extends IpcChannel> = IpcTypes[C]['input'];
export type IpcOutput<C extends IpcChannel> = IpcTypes[C]['output'];

/** Mapped type keeps `ipcContract[C]` generic, so handlers stay type-safe per channel. */
export type IpcContract = {
  readonly [C in IpcChannel]: {
    readonly input: z.ZodType<IpcInput<C>>;
    readonly output: z.ZodType<IpcOutput<C>>;
  };
};

export const ipcContract: IpcContract = {
  [IPC_CHANNELS.appGetInfo]: {
    input: z.undefined(),
    output: appInfoSchema,
  },
  [IPC_CHANNELS.onboardingGetProfile]: {
    input: z.undefined(),
    output: onboardingProfileSchema.nullable(),
  },
  [IPC_CHANNELS.onboardingSaveProfile]: {
    input: saveOnboardingInputSchema,
    output: onboardingProfileSchema,
  },
  [IPC_CHANNELS.onboardingResetProfile]: {
    input: z.undefined(),
    output: z.boolean(),
  },
};

/** The API exposed on `window.posDesktop` by the preload script. */
export interface PosDesktopApi {
  readonly getAppInfo: () => Promise<Result<AppInfo>>;
  readonly getOnboardingProfile: () => Promise<Result<OnboardingProfile | null>>;
  readonly saveOnboardingProfile: (input: SaveOnboardingInput) => Promise<Result<OnboardingProfile>>;
  readonly resetOnboardingProfile: () => Promise<Result<boolean>>;
}
