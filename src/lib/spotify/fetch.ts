// src/lib/spotify/fetch.ts
import { timed, type TimingEntry } from '@/lib/timing'

/** Per-attempt deadline for api.spotify.com calls. */
export const SPOTIFY_API_DEADLINE_MS = 4000
/** Per-attempt deadline for accounts.spotify.com/api/token. */
export const SPOTIFY_TOKEN_DEADLINE_MS = 3000
export const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token'

const RETRY_PAUSE_MS = 100
/** A 429 is only retried when Spotify asks for at most this long a wait. */
const MAX_RETRY_AFTER_MS = 1000

export interface SpotifyFetchOptions {
  /** Deadline per attempt. Defaults by host (token vs API). */
  timeoutMs?: number
  /** Extra attempts after the first. Default 1. Use 0 for non-idempotent calls. */
  retries?: number
  /** Collects per-attempt durations, e.g. for a Server-Timing header. */
  timings?: TimingEntry[]
}

/** True when an error came from a spotifyFetch deadline. */
export function isTimeoutError(error: unknown): boolean {
  // Duck-typed: the abort reason is a DOMException, which is not reliably `instanceof Error`.
  const name = (error as { name?: unknown } | null)?.name
  return name === 'TimeoutError' || name === 'AbortError'
}

function retryDelay(response: Response): number | null {
  if (response.status >= 500) return RETRY_PAUSE_MS
  if (response.status === 429) {
    const header = response.headers.get('retry-after')
    const waitMs = header === null ? RETRY_PAUSE_MS : Number(header) * 1000
    return Number.isFinite(waitMs) && waitMs <= MAX_RETRY_AFTER_MS ? waitMs : null
  }
  return null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * fetch() for Spotify endpoints with an explicit per-attempt deadline, a bounded
 * number of retries (network error, timeout, 5xx, short 429) and latency logging.
 *
 * Returns the last Response even when it is not ok; throws only when the final
 * attempt failed at the network level or hit its deadline.
 */
export async function spotifyFetch(
  op: string,
  url: string,
  init: RequestInit = {},
  options: SpotifyFetchOptions = {}
): Promise<Response> {
  const timeoutMs =
    options.timeoutMs ??
    (url.startsWith(SPOTIFY_TOKEN_URL) ? SPOTIFY_TOKEN_DEADLINE_MS : SPOTIFY_API_DEADLINE_MS)
  const retries = options.retries ?? 1

  for (let attempt = 0; ; attempt++) {
    const isLast = attempt >= retries
    try {
      const response = await timed(
        op,
        () => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
        (res) => ({ attempt, status: res.status }),
        options.timings
      )
      const delay = retryDelay(response)
      if (isLast || delay === null) return response
      // Release the connection before retrying.
      await response.body?.cancel().catch(() => {})
      await sleep(delay)
    } catch (error) {
      if (isLast) throw error
      await sleep(RETRY_PAUSE_MS)
    }
  }
}
