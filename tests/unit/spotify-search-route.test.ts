import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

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

import { GET } from '@/app/api/spotify/search/route'

const request = (query = '?q=Daft%20Punk') =>
  new Request(`http://localhost/api/spotify/search${query}`) as unknown as NextRequest

const cacheHit = (value: unknown) => withCacheMock.mockResolvedValue(value)
const cacheMiss = () =>
  withCacheMock.mockImplementation((_key: string, _ttl: number, fn: () => Promise<unknown>) => fn())

describe('GET /api/spotify/search', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    withCacheMock.mockReset()
    tokenMock.mockReset()
    spotifyFetchMock.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('serves a cache hit without requesting a token or calling Spotify', async () => {
    const cached = { tracks: { items: [{ id: 'cached' }] } }
    cacheHit(cached)

    const response = await GET(request())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(cached)
    expect(withCacheMock).toHaveBeenCalledWith('spotify:search:daft punk', 3600, expect.any(Function))
    expect(tokenMock).not.toHaveBeenCalled()
    expect(spotifyFetchMock).not.toHaveBeenCalled()
    expect(response.headers.get('Server-Timing')).not.toContain('search_token')
  })

  it('acquires the token inside the cache-miss function and searches Spotify', async () => {
    const fresh = { tracks: { items: [{ id: 'fresh' }] } }
    cacheMiss()
    tokenMock.mockResolvedValue('tok')
    spotifyFetchMock.mockResolvedValue(Response.json(fresh))

    const response = await GET(request())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(fresh)
    expect(tokenMock).toHaveBeenCalledTimes(1)
    expect(spotifyFetchMock).toHaveBeenCalledTimes(1)
    const [op, url, init] = spotifyFetchMock.mock.calls[0]
    expect(op).toBe('spotify.search')
    expect(url).toContain('q=Daft%20Punk')
    expect(init.headers.Authorization).toBe('Bearer tok')
    expect(response.headers.get('Server-Timing')).toContain('search_token')
  })

  it('returns CONFIG_ERROR on a cache miss when no token is available', async () => {
    cacheMiss()
    tokenMock.mockResolvedValue(null)

    const response = await GET(request())

    expect(response.status).toBe(500)
    expect((await response.json()).error.code).toBe('CONFIG_ERROR')
    expect(spotifyFetchMock).not.toHaveBeenCalled()
  })

  it('returns UPSTREAM_TIMEOUT when the token request times out on a cache miss', async () => {
    cacheMiss()
    tokenMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'))

    const response = await GET(request())

    expect(response.status).toBe(504)
    expect((await response.json()).error.code).toBe('UPSTREAM_TIMEOUT')
    expect(spotifyFetchMock).not.toHaveBeenCalled()
  })

  it('rejects a missing query before touching the cache', async () => {
    const response = await GET(request(''))

    expect(response.status).toBe(400)
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR')
    expect(withCacheMock).not.toHaveBeenCalled()
  })
})
