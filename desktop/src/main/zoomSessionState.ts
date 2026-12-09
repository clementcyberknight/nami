import type { VoiceBridgeServerEvent, ZoomToolDefinition } from '@pos/shared/voiceAgent';
import type { Logger } from './logger';
import type { ResolvedVoiceCredentials } from './voiceSettingsStore';
import {
  buildInitialZoomSessionUpdate,
  readNestedRecord,
  readStr,
} from './zoomVoiceProtocol';

export interface LiveZoomSession {
  readonly sessionId: string;
  readonly sendJson: (payload: Record<string, unknown>) => boolean;
  creds: ResolvedVoiceCredentials;
  instructions: string;
  vocabularyPhrases: readonly string[];
  tools: readonly ZoomToolDefinition[];
  ready: boolean;
  responseActive: boolean;
  activeResponseId: string;
  activeAudioItemId: string;
  readonly pendingCallIds: Set<string>;
  awaitingToolFollowUp: boolean;
  queuedResponseCreate: boolean;
}

export type EmitVoiceEvent = (event: VoiceBridgeServerEvent) => void;

export function flushQueuedResponseCreate(session: LiveZoomSession): void {
  if (session.responseActive || session.pendingCallIds.size > 0) return;
  if (!session.awaitingToolFollowUp && !session.queuedResponseCreate) return;
  session.awaitingToolFollowUp = false;
  session.queuedResponseCreate = false;
  session.sendJson({ type: 'response.create' });
}

type ServerEventHandler = (
  session: LiveZoomSession,
  event: Record<string, unknown>,
  emit: EmitVoiceEvent,
  logger: Logger,
) => void;

const SERVER_EVENT_HANDLERS: Readonly<Record<string, ServerEventHandler>> = {
  'session.created': (session) => {
    session.sendJson(
      buildInitialZoomSessionUpdate({
        creds: session.creds,
        instructions: session.instructions,
        vocabularyPhrases: session.vocabularyPhrases,
        tools: session.tools,
      }),
    );
  },

  'session.updated': (session, event, emit) => {
    const zoomSession = readNestedRecord(event, 'session');
    const zoomSessionId = zoomSession !== null ? readStr(zoomSession, 'id') : '';
    if (!session.ready) {
      session.ready = true;
      emit({ kind: 'session_ready', sessionId: session.sessionId, zoomSessionId });
    }
    flushQueuedResponseCreate(session);
  },

  'input_audio_buffer.speech_started': (session, _event, emit) => {
    emit({ kind: 'speech_started', sessionId: session.sessionId });
  },

  'input_audio_buffer.speech_stopped': (session, _event, emit) => {
    emit({ kind: 'speech_stopped', sessionId: session.sessionId });
  },

  'conversation.item.input_audio_transcription.completed': (session, event, emit) => {
    const transcript = readStr(event, 'transcript').trim();
    if (transcript !== '') {
      emit({
        kind: 'user_transcript',
        sessionId: session.sessionId,
        itemId: readStr(event, 'item_id'),
        transcript,
      });
    }
  },

  'response.created': (session, event, emit) => {
    const resp = readNestedRecord(event, 'response');
    const responseId = resp !== null ? readStr(resp, 'id') : readStr(event, 'response_id');
    session.responseActive = true;
    session.activeResponseId = responseId;
    emit({ kind: 'response_started', sessionId: session.sessionId, responseId });
  },

  'response.output_item.added': (session, event) => {
    const item = readNestedRecord(event, 'item');
    const itemId = item !== null ? readStr(item, 'id') : '';
    if (itemId !== '') session.activeAudioItemId = itemId;
  },

  'response.output_audio.delta': (session, event, emit) => {
    const itemId = readStr(event, 'item_id') || session.activeAudioItemId;
    if (itemId !== '') session.activeAudioItemId = itemId;
    const deltaBase64 = readStr(event, 'delta');
    if (deltaBase64 !== '') {
      emit({
        kind: 'audio_delta',
        sessionId: session.sessionId,
        responseId: readStr(event, 'response_id') || session.activeResponseId,
        itemId,
        deltaBase64,
      });
    }
  },

  'response.output_audio.done': (session, event, emit) => {
    emit({
      kind: 'audio_done',
      sessionId: session.sessionId,
      responseId: readStr(event, 'response_id') || session.activeResponseId,
      itemId: readStr(event, 'item_id') || session.activeAudioItemId,
    });
  },

  'response.output_audio_transcript.delta': (session, event, emit) => {
    const delta = readStr(event, 'delta');
    if (delta !== '') {
      emit({
        kind: 'agent_transcript_delta',
        sessionId: session.sessionId,
        responseId: readStr(event, 'response_id') || session.activeResponseId,
        itemId: readStr(event, 'item_id') || session.activeAudioItemId,
        delta,
      });
    }
  },

  'response.function_call_arguments.done': (session, event, emit) => {
    const callId = readStr(event, 'call_id');
    const name = readStr(event, 'name');
    if (callId !== '' && name !== '') {
      session.pendingCallIds.add(callId);
      session.awaitingToolFollowUp = true;
      emit({
        kind: 'function_call',
        sessionId: session.sessionId,
        responseId: readStr(event, 'response_id') || session.activeResponseId,
        itemId: readStr(event, 'item_id'),
        callId,
        name,
        argumentsJson: readStr(event, 'arguments') || '{}',
      });
    }
  },

  'response.done': (session, event, emit) => {
    const resp = readNestedRecord(event, 'response');
    const responseId = resp !== null ? readStr(resp, 'id') : session.activeResponseId;
    const status = resp !== null ? readStr(resp, 'status') || 'completed' : 'completed';
    session.responseActive = false;
    emit({ kind: 'response_done', sessionId: session.sessionId, responseId, status });
    flushQueuedResponseCreate(session);
  },

  error: (session, event, emit, logger) => {
    const errObj = readNestedRecord(event, 'error');
    const errorType = errObj !== null ? readStr(errObj, 'type') || 'server_error' : 'server_error';
    const message = errObj !== null ? readStr(errObj, 'message') || 'Zoom Voice Agent error' : 'Zoom Voice Agent error';
    logger.warn('Zoom Voice Agent error event', { sessionId: session.sessionId, errorType });
    emit({ kind: 'error', sessionId: session.sessionId, errorType, message, fatal: false });
  },
};

export function routeZoomServerFrame(
  session: LiveZoomSession,
  event: Record<string, unknown>,
  emit: EmitVoiceEvent,
  logger: Logger,
): void {
  const handler = SERVER_EVENT_HANDLERS[readStr(event, 'type')];
  if (handler !== undefined) {
    handler(session, event, emit, logger);
  }
}
