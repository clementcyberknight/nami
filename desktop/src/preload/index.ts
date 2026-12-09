import { contextBridge, ipcRenderer } from 'electron';
import { ipcContract, type IpcInput, type IpcOutput, type PosDesktopApi } from '@pos/shared/ipc';
import { IPC_CHANNELS, type IpcChannel } from '@pos/shared/ipcChannels';
import { fail, resultSchema, type Result } from '@pos/shared/result';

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
};

contextBridge.exposeInMainWorld('posDesktop', api);
