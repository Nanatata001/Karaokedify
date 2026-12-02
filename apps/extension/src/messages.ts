// Message envelope shared by the service worker, offscreen document, content
// script and popup. Type-only, so it disappears from the built bundles.

import type { BridgeTransport } from './bridge';

export type ExtensionRequest =
  | { type: 'karaokedify:enqueue'; url: string }
  | { type: 'karaokedify:live-toggle'; tabId?: number }
  | { type: 'karaokedify:live-state' }
  | { type: 'karaokedify:live-stop' }
  | { type: 'karaokedify:ping' }
  | { type: 'karaokedify:offscreen-start'; target: 'offscreen'; streamId: string }
  | { type: 'karaokedify:offscreen-stop'; target: 'offscreen' };

export interface LiveStateResponse {
  ok: true;
  active: boolean;
  tabId: number | null;
}

export interface EnqueueResponse {
  ok: boolean;
  transport?: BridgeTransport;
  error?: string;
}

export interface PingTestResponse {
  ok: boolean;
  transport?: BridgeTransport;
  latencyMs?: number;
  error?: string;
}

export interface OffscreenResponse {
  ok: boolean;
  error?: string;
}

export interface LiveToggleResponse {
  ok: boolean;
  active?: boolean;
  error?: string;
}
