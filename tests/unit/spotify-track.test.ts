import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { withCacheMock, tokenMock, spotifyFetchMock } = vi.hoisted(() => ({
  withCacheMock: vi.fn(),
  tokenMock: vi.fn(),
  spotifyFetchMock: vi.fn(),
}))

vi.mock('@/lib/cache', () => ({ withCache: withCacheMock }))
vi.mock('@/lib/spotify/client-credentials', () => ({ getClientCredentialsToken: tokenMock }))
vi.mock('@/lib/spotify/fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/spotify/fetch')>()),
  spotifyFetch: spotifyFetchMock,
}))

import {
  getTrackSummary,
  TRACK_SUMMARY_TIMEOUT_MS,
  TRACK_SUMMARY_TTL_SECONDS,
} from '@/lib/spotify/track'

const TRACK_ID = '4uLU6hMCjMI75M1A2tKUQC'

/** Behaves like withCache on a miss, and records whether a value would be stored. */
const stored: unknown[] = []
const cacheMiss = () =>
  withCacheMock.mockImplementation(async (_key: string, _ttl: number, fn: () => Promise<unknown>) => {
    const value = await fn()
    stored.push(value)
    return value
  })

describe('getTrackSummary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    withCacheMock.mockReset()
    tokenMock.mockReset()
    spotifyFetchMock.mockReset()
    stored.length = 0
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('serves a cache hit without requesting a token or calling Spotify', async () => {
    const cached = { id: TRACK_ID, name: 'Cached', artist: 'Someone' }
    withCacheMock.mockResolvedValue(cached)

    expect(await getTrackSummary(TRACK_ID)).toEqual(cached)
    expect(withCacheMock).toHaveBeenCalledWith(
      `spotify:track:${TRACK_ID}`,
      TRACK_SUMMARY_TTL_SECONDS,
      expect.any(Function)
    )
    expect(tokenMock).not.toHaveBeenCalled()
    expect(spotifyFetchMock).not.toHaveBeenCalled()
  })

  it('fetches on a miss with a single bounded attempt and returns the slim shape', async () => {
    cacheMiss()
    tokenMock.mockResolvedValue('tok')
    spotifyFetchMock.mockResolvedValue(
      Response.json({
        id: TRACK_ID,
        name: 'One More Time',
        artists: [{ name: 'Daft Punk' }, { name: 'Romanthony' }],
        album: { images: [{ url: 'https://example.test/cover.jpg' }] },
        available_markets: ['DE', 'US'],
      })
    )

    expect(await getTrackSummary(TRACK_ID)).toEqual({
      id: TRACK_ID,
      name: 'One More Time',
      artist: 'Daft Punk',
    })
    expect(spotifyFetchMock).toHaveBeenCalledWith(
      'spotify.track',
      `https://api.spotify.com/v1/tracks/${TRACK_ID}`,
      { headers: { Authorization: 'Bearer tok' } },
      { timeoutMs: TRACK_SUMMARY_TIMEOUT_MS, retries: 0 }
    )
    expect(stored).toEqual([{ id: TRACK_ID, name: 'One More Time', artist: 'Daft Punk' }])
  })

  it('returns null and stores nothing when Spotify answers with an error', async () => {
    cacheMiss()
    tokenMock.mockResolvedValue('tok')
    spotifyFetchMock.mockResolvedValue(new Response('nope', { status: 503 }))

    expect(await getTrackSummary(TRACK_ID)).toBeNull()
    expect(stored).toEqual([])
  })

  it('returns null and stores nothing when Spotify times out', async () => {
    cacheMiss()
    tokenMock.mockResolvedValue('tok')
    spotifyFetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'))

    expect(await getTrackSummary(TRACK_ID)).toBeNull()
    expect(stored).toEqual([])
  })

  it('returns null and stores nothing when no token is available', async () => {
    cacheMiss()
    tokenMock.mockResolvedValue(null)

    expect(await getTrackSummary(TRACK_ID)).toBeNull()
    expect(spotifyFetchMock).not.toHaveBeenCalled()
    expect(stored).toEqual([])
  })

  it('rejects malformed ids without touching the cache', async () => {
    expect(await getTrackSummary('../me')).toBeNull()
    expect(withCacheMock).not.toHaveBeenCalled()
  })
})
