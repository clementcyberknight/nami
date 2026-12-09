import type { VoiceBridgeServerEvent, ZoomToolDefinition } from '@pos/shared/voiceAgent';
import type { Logger } from './logger';
import type { ResolvedVoiceCredentials } from './voiceSettingsStore';
import {
  buildInitialZoomSessionUpdate,
  buildResponseCreateFrame,
  type ZoomClientFrame,
  type ZoomServerEvent,
} from './zoomVoiceProtocol';

export interface LiveZoomSession {
  readonly sessionId: string;
  readonly sendJson: (frame: ZoomClientFrame) => boolean;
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
  session.sendJson(buildResponseCreateFrame());
}

export function routeZoomServerFrame(
  session: LiveZoomSession,
  event: ZoomServerEvent,
  emit: EmitVoiceEvent,
  logger: Logger,
): void {
  switch (event.type) {
    case 'session.created':
      session.sendJson(
        buildInitialZoomSessionUpdate({
          creds: session.creds,
          instructions: session.instructions,
          vocabularyPhrases: session.vocabularyPhrases,
          tools: session.tools,
        }),
      );

      return;

    case 'session.updated': {
      const zoomSessionId = event.session?.id ?? '';

      if (!session.ready) {
        session.ready = true;
        emit({ kind: 'session_ready', sessionId: session.sessionId, zoomSessionId });
      }

      flushQueuedResponseCreate(session);

      return;
    }

    case 'input_audio_buffer.speech_started':
      emit({ kind: 'speech_started', sessionId: session.sessionId });

      return;

    case 'input_audio_buffer.speech_stopped':
      emit({ kind: 'speech_stopped', sessionId: session.sessionId });

      return;

    case 'conversation.item.input_audio_transcription.completed': {
      const transcript = (event.transcript ?? '').trim();

      if (transcript !== '') {
        emit({
          kind: 'user_transcript',
          sessionId: session.sessionId,
          itemId: event.item_id ?? '',
          transcript,
        });
      }

      return;
    }

    case 'response.created': {
      const responseId = event.response?.id ?? event.response_id ?? '';
      session.responseActive = true;
      session.activeResponseId = responseId;
      emit({ kind: 'response_started', sessionId: session.sessionId, responseId });

      return;
    }

    case 'response.output_item.added': {
      const itemId = event.item?.id ?? '';

      if (itemId !== '') {
        session.activeAudioItemId = itemId;
      }

      return;
    }

    case 'response.output_audio.delta': {
      const itemId = event.item_id ?? session.activeAudioItemId;

      if (itemId !== '') {
        session.activeAudioItemId = itemId;
      }

      const deltaBase64 = event.delta ?? '';

      if (deltaBase64 !== '') {
        emit({
          kind: 'audio_delta',
          sessionId: session.sessionId,
          responseId: event.response_id ?? session.activeResponseId,
          itemId,
          deltaBase64,
        });
      }

      return;
    }

    case 'response.output_audio.done':
      emit({
        kind: 'audio_done',
        sessionId: session.sessionId,
        responseId: event.response_id ?? session.activeResponseId,
        itemId: event.item_id ?? session.activeAudioItemId,
      });

      return;

    case 'response.output_audio_transcript.delta': {
      const delta = event.delta ?? '';

      if (delta !== '') {
        emit({
          kind: 'agent_transcript_delta',
          sessionId: session.sessionId,
          responseId: event.response_id ?? session.activeResponseId,
          itemId: event.item_id ?? session.activeAudioItemId,
          delta,
        });
      }

      return;
    }

    case 'response.function_call_arguments.done': {
      const callId = event.call_id ?? '';
      const name = event.name ?? '';

      if (callId !== '' && name !== '') {
        session.pendingCallIds.add(callId);
        session.awaitingToolFollowUp = true;
        emit({
          kind: 'function_call',
          sessionId: session.sessionId,
          responseId: event.response_id ?? session.activeResponseId,
          itemId: event.item_id ?? '',
          callId,
          name,
          argumentsJson: event.arguments ?? '{}',
        });
      }

      return;
    }

    case 'response.done': {
      const responseId = event.response?.id ?? session.activeResponseId;
      const status = event.response?.status ?? 'completed';
      session.responseActive = false;
      emit({ kind: 'response_done', sessionId: session.sessionId, responseId, status });
      flushQueuedResponseCreate(session);

      return;
    }

    case 'error': {
      const errorType = event.error?.type ?? 'server_error';
      const message = event.error?.message ?? 'Zoom Voice Agent error';
      logger.warn('Zoom Voice Agent error event', { sessionId: session.sessionId, errorType });
      emit({ kind: 'error', sessionId: session.sessionId, errorType, message, fatal: false });

      return;
    }

    case 'ignored':
      return;
  }
}
