// SPDX-License-Identifier: GPL-3.0-or-later
// Match the individual request, even if another chat generation is in flight.
const isolated = new WeakSet<RequestInit>();
export function isRetryProbe(init?: RequestInit) {
  return !!init && isolated.has(init);
}
export function withIsolatedRetryFetch(host: Window, input: RequestInfo | URL, init: RequestInit) {
  isolated.add(init);
  return host.fetch(input, init);
}

// Only fixed, player-facing configuration messages may use this type.
export class RetryConfigurationError extends Error {}
