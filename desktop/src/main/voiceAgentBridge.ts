import { BrowserWindow } from 'electron';
import WebSocket from 'ws';
import { IPC_PUSH_CHANNELS } from '@pos/shared/ipcChannels';
import type {
  VoiceBridgeServerEvent,
  VoiceSessionAppendAudioInput,
  VoiceSessionInterruptInput,
  VoiceSessionSendTextInput,
  VoiceSessionStartInput,
  VoiceSessionSubmitToolOutputInput,
  VoiceSessionUpdateContextInput,
} from '@pos/shared/voiceAgent';
import { describeError, type Logger } from './logger';
import type { VoiceSettingsStore } from './voiceSettingsStore';
import {
  flushQueuedResponseCreate,
  routeZoomServerFrame,
  type LiveZoomSession,
} from './zoomSessionState';
import {
  ZOOM_VOICE_SUBPROTOCOL,
  ZOOM_VOICE_WS_URL,
  buildAudioAppendFrame,
  buildContextZoomSessionUpdate,
  buildItemTruncateFrame,
  buildResponseCancelFrame,
  buildResponseCreateFrame,
  buildTextTurnItemFrame,
  buildToolOutputItemFrame,
  buildZoomAuthHeaders,
  decodeWebSocketMessage,
  parseZoomServerFrame,
  type ZoomClientFrame,
} from './zoomVoiceProtocol';

interface ManagedSocketSession {
  readonly state: LiveZoomSession;
  readonly socket: WebSocket;
}

export interface VoiceAgentBridge {
  readonly startSession: (input: VoiceSessionStartInput) => Promise<boolean>;
  readonly stopSession: (sessionId: string) => boolean;
  readonly appendAudio: (input: VoiceSessionAppendAudioInput) => boolean;
  readonly sendTextTurn: (input: VoiceSessionSendTextInput) => boolean;
  readonly submitToolOutput: (input: VoiceSessionSubmitToolOutputInput) => boolean;
  readonly interrupt: (input: VoiceSessionInterruptInput) => boolean;
  readonly updateContext: (input: VoiceSessionUpdateContextInput) => boolean;
  readonly closeAll: () => void;
}

function broadcastVoiceEvent(event: VoiceBridgeServerEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_PUSH_CHANNELS.voiceEvent, event);
    }
  }
}

function attachSocketListeners(
  socket: WebSocket,
  state: LiveZoomSession,
  sessions: Map<string, ManagedSocketSession>,
  logger: Logger,
): void {
  socket.on('message', (data) => {
    const text = decodeWebSocketMessage(data);
    const frameResult = parseZoomServerFrame(text);

    if (!frameResult.ok) {
      logger.warn('Ignored invalid Zoom WebSocket frame', {
        sessionId: state.sessionId,
        byteLength: text.length,
        reason: frameResult.error.message,
      });

      return;
    }

    routeZoomServerFrame(state, frameResult.data, broadcastVoiceEvent, logger);
  });

  socket.on('error', (err: Error) => {
    logger.error('Zoom Voice WebSocket error', { sessionId: state.sessionId, ...describeError(err) });
    broadcastVoiceEvent({
      kind: 'error',
      sessionId: state.sessionId,
      errorType: 'connection_error',
      message: err.message || 'Could not connect to Zoom Voice Agent.',
      fatal: !state.ready,
    });
  });

  socket.on('close', (code: number, reasonBuf: Buffer) => {
    sessions.delete(state.sessionId);
    broadcastVoiceEvent({
      kind: 'closed',
      sessionId: state.sessionId,
      code,
      reason: reasonBuf.toString('utf8'),
    });
  });
}

export function createVoiceAgentBridge(
  settingsStore: VoiceSettingsStore,
  logger: Logger,
): VoiceAgentBridge {
  const sessions = new Map<string, ManagedSocketSession>();

  const stopSession = (sessionId: string): boolean => {
    const existing = sessions.get(sessionId);

    if (existing === undefined) return false;
    sessions.delete(sessionId);

    try {
      existing.socket.close(1000, 'Client closed session');

      return true;
    } catch (cause: unknown) {
      logger.warn('Failed to close Zoom WebSocket session cleanly', {
        sessionId,
        ...describeError(cause),
      });

      return false;
    }
  };

  return {
    async startSession(input: VoiceSessionStartInput): Promise<boolean> {
      stopSession(input.sessionId);
      const creds = await settingsStore.resolveCredentials();
      const apiKey = creds.apiKey?.trim() ?? '';

      if (apiKey === '') {
        broadcastVoiceEvent({
          kind: 'error',
          sessionId: input.sessionId,
          errorType: 'missing_credentials',
          message: 'Live voice is unavailable because ZOOM_API_KEY is not set in .env.',
          fatal: true,
        });

        return false;
      }

      const socket = new WebSocket(ZOOM_VOICE_WS_URL, [ZOOM_VOICE_SUBPROTOCOL], {
        headers: buildZoomAuthHeaders(apiKey),
        handshakeTimeout: 15_000,
      });

      const sendJson = (frame: ZoomClientFrame): boolean => {
        if (socket.readyState !== WebSocket.OPEN) return false;
        socket.send(JSON.stringify(frame));

        return true;
      };

      const state: LiveZoomSession = {
        sessionId: input.sessionId,
        sendJson,
        creds,
        instructions: input.instructions,
        vocabularyPhrases: input.vocabularyPhrases,
        tools: input.tools,
        ready: false,
        responseActive: false,
        activeResponseId: '',
        activeAudioItemId: '',
        pendingCallIds: new Set(),
        awaitingToolFollowUp: false,
        queuedResponseCreate: false,
      };

      sessions.set(input.sessionId, { state, socket });
      attachSocketListeners(socket, state, sessions, logger);

      return true;
    },

    stopSession,

    appendAudio(input: VoiceSessionAppendAudioInput): boolean {
      const entry = sessions.get(input.sessionId);

      if (!entry?.state.ready) return false;

      return entry.state.sendJson(buildAudioAppendFrame(input.audioBase64));
    },

    sendTextTurn(input: VoiceSessionSendTextInput): boolean {
      const entry = sessions.get(input.sessionId);

      if (!entry?.state.ready) return false;
      const sent = entry.state.sendJson(buildTextTurnItemFrame(input.text));

      if (!sent) return false;

      if (entry.state.responseActive || entry.state.pendingCallIds.size > 0) {
        entry.state.queuedResponseCreate = true;
      } else {
        entry.state.sendJson(buildResponseCreateFrame());
      }

      return true;
    },

    submitToolOutput(input: VoiceSessionSubmitToolOutputInput): boolean {
      const entry = sessions.get(input.sessionId);

      if (entry === undefined) return false;
      entry.state.pendingCallIds.delete(input.callId);
      const sent = entry.state.sendJson(buildToolOutputItemFrame(input.callId, input.output));
      flushQueuedResponseCreate(entry.state);

      return sent;
    },

    interrupt(input: VoiceSessionInterruptInput): boolean {
      const entry = sessions.get(input.sessionId);

      if (entry === undefined) return false;
      const { state } = entry;

      if (state.responseActive && state.activeResponseId !== '') {
        state.sendJson(buildResponseCancelFrame(state.activeResponseId));
      }

      if (state.activeAudioItemId !== '' && input.audioEndMs > 0) {
        state.sendJson(buildItemTruncateFrame(state.activeAudioItemId, input.audioEndMs));
      }

      return true;
    },

    updateContext(input: VoiceSessionUpdateContextInput): boolean {
      const entry = sessions.get(input.sessionId);

      if (entry === undefined) return false;
      const { state } = entry;
      state.instructions = input.instructions;
      state.vocabularyPhrases = input.vocabularyPhrases;
      state.tools = input.tools;

      if (!state.ready) return true;

      return state.sendJson(
        buildContextZoomSessionUpdate({
          creds: state.creds,
          instructions: state.instructions,
          vocabularyPhrases: state.vocabularyPhrases,
          tools: state.tools,
        }),
      );
    },

    closeAll(): void {
      for (const id of Array.from(sessions.keys())) {
        stopSession(id);
      }
    },
  };
}
