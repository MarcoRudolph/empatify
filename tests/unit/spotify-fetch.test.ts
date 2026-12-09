import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isTimeoutError, spotifyFetch } from '@/lib/spotify/fetch'

const URL = 'https://api.spotify.com/v1/tracks/x'
const res = (status: number, headers?: Record<string, string>) =>
  new Response(status === 204 ? null : '{}', { status, headers })

describe('spotifyFetch', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns a successful response after one attempt', async () => {
    fetchMock.mockResolvedValue(res(200))
    const response = await spotifyFetch('spotify.track', URL)
    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })

  it('retries once on 503 and returns the second response', async () => {
    fetchMock.mockResolvedValueOnce(res(503)).mockResolvedValueOnce(res(200))
    const response = await spotifyFetch('spotify.track', URL)
    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries once on a network error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(res(200))
    await expect(spotifyFetch('spotify.track', URL)).resolves.toHaveProperty('status', 200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after the retry budget and returns the last 5xx', async () => {
    fetchMock.mockResolvedValue(res(502))
    const response = await spotifyFetch('spotify.track', URL)
    expect(response.status).toBe(502)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry 4xx', async () => {
    fetchMock.mockResolvedValue(res(404))
    await expect(spotifyFetch('spotify.track', URL)).resolves.toHaveProperty('status', 404)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('honours retries: 0', async () => {
    fetchMock.mockResolvedValue(res(503))
    await spotifyFetch('spotify.token.code', URL, { method: 'POST' }, { retries: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries a 429 with a short Retry-After but not a long one', async () => {
    fetchMock.mockResolvedValueOnce(res(429, { 'retry-after': '0' })).mockResolvedValueOnce(res(200))
    await expect(spotifyFetch('spotify.track', URL)).resolves.toHaveProperty('status', 200)

    fetchMock.mockReset().mockResolvedValue(res(429, { 'retry-after': '30' }))
    await expect(spotifyFetch('spotify.track', URL)).resolves.toHaveProperty('status', 429)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts every attempt at the deadline and throws a timeout error', async () => {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
        })
    )
    const started = Date.now()
    const error = await spotifyFetch('spotify.track', URL, {}, { timeoutMs: 50 }).catch((e) => e)
    expect(isTimeoutError(error)).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('records attempts in the timings sink', async () => {
    fetchMock.mockResolvedValueOnce(res(500)).mockResolvedValueOnce(res(200))
    const timings: { op: string; ms: number }[] = []
    await spotifyFetch('spotify.track', URL, {}, { timings })
    expect(timings.map((t) => t.op)).toEqual(['spotify.track', 'spotify.track'])
  })
})
