// KYVORIX AI — browser-side holder for tokens the user pasted (GitHub / Vercel).
//
// Memory only: nothing here touches localStorage, sessionStorage, cookies, IndexedDB or the network. A token
// disappears on reload, after 30 minutes, or as soon as the turn that used it has finished.

import { EPHEMERAL_TOKEN_REQUEST_HEADER, encodeEphemeralTokens, ephemeralKinds, type EphemeralTokenKind, type EphemeralTokens } from "./ephemeralTokens";

const HOLD_MS = 30 * 60 * 1000;

let held: EphemeralTokens = {};
let expiresAt = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function expireIfNeeded(): void {
  if (expiresAt && Date.now() > expiresAt) {
    held = {};
    expiresAt = 0;
  }
}

export function holdEphemeralToken(kind: EphemeralTokenKind, token: string): void {
  held = { ...held, [kind]: token };
  expiresAt = Date.now() + HOLD_MS;
  notify();
}

export function heldEphemeralKinds(): EphemeralTokenKind[] {
  expireIfNeeded();
  return ephemeralKinds(held);
}

/** Request headers carrying the held tokens (an empty object when none are held). */
export function heldEphemeralTokenHeaders(): Record<string, string> {
  expireIfNeeded();
  const value = encodeEphemeralTokens(held);
  return value ? { [EPHEMERAL_TOKEN_REQUEST_HEADER]: value } : {};
}

export function clearHeldEphemeralTokens(): void {
  held = {};
  expiresAt = 0;
  notify();
}

/** Returns the kinds that were held and forgets them: used when a turn that used them is complete. */
export function releaseHeldEphemeralTokens(): EphemeralTokenKind[] {
  const kinds = heldEphemeralKinds();
  if (kinds.length) clearHeldEphemeralTokens();
  return kinds;
}

export function subscribeHeldEphemeralTokens(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
