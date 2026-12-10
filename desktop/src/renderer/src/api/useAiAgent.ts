import type {
  AgentCancelChatInput,
  AgentChatStreamEvent,
  AgentRunChatInput,
} from '@pos/shared/aiAgent';
import type { ThermalReceiptPayload } from '@pos/shared/receipt';
import type { Result } from '@pos/shared/result';

export const aiAgentDesktopClient = {
  printThermalReceipt: (input: ThermalReceiptPayload): Promise<Result<boolean>> =>
    window.posDesktop.printThermalReceipt(input),
  runChatTurn: (input: AgentRunChatInput): Promise<Result<boolean>> =>
    window.posDesktop.runAgentChatTurn(input),
  cancelChatTurn: (input: AgentCancelChatInput): Promise<Result<boolean>> =>
    window.posDesktop.cancelAgentChatTurn(input),
  subscribeChatEvents: (listener: (event: AgentChatStreamEvent) => void): (() => void) =>
    window.posDesktop.onAgentChatEvent(listener),
};
