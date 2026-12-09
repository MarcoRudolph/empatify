import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const { getUserMock, summaryMock } = vi.hoisted(() => ({
  getUserMock: vi.fn(),
  summaryMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/spotify/track', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/spotify/track')>()),
  getTrackSummary: summaryMock,
}))

import { GET } from '@/app/api/spotify/tracks/route'
import { MAX_TRACK_IDS, TRACKS_ROUTE_DEADLINE_MS as ROUTE_DEADLINE_MS } from '@/lib/spotify/track'

const id = (n: number) => `track${String(n).padStart(17, '0')}`
const A = id(1)
const B = id(2)
const C = id(3)

const request = (ids: string) =>
  new Request(`http://localhost/api/spotify/tracks?ids=${ids}`) as unknown as NextRequest

const summaryFor = (trackId: string) => ({ id: trackId, name: `name-${trackId}`, artist: 'artist' })

describe('GET /api/spotify/tracks', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    getUserMock.mockReset()
    summaryMock.mockReset()
    getUserMock.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('requires a session', async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: null })

    const response = await GET(request(A))

    expect(response.status).toBe(401)
    expect(summaryMock).not.toHaveBeenCalled()
  })

  it('rejects a request without any valid id', async () => {
    const response = await GET(request('nope,../etc,'))

    expect(response.status).toBe(400)
    expect(summaryMock).not.toHaveBeenCalled()
  })

  it('drops invalid ids, dedupes and returns name and artist per id', async () => {
    summaryMock.mockImplementation(async (trackId: string) => summaryFor(trackId))

    const response = await GET(request(`${A},bad,${B},${A}`))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      tracks: {
        [A]: { name: `name-${A}`, artist: 'artist' },
        [B]: { name: `name-${B}`, artist: 'artist' },
      },
    })
    expect(summaryMock).toHaveBeenCalledTimes(2)
  })

  it(`looks up at most ${MAX_TRACK_IDS} ids`, async () => {
    summaryMock.mockImplementation(async (trackId: string) => summaryFor(trackId))
    const many = Array.from({ length: MAX_TRACK_IDS + 10 }, (_, i) => id(i)).join(',')

    const response = await GET(request(many))

    expect(Object.keys((await response.json()).tracks)).toHaveLength(MAX_TRACK_IDS)
    expect(summaryMock).toHaveBeenCalledTimes(MAX_TRACK_IDS)
  })

  it('answers 200 with the resolved subset when one track fails', async () => {
    summaryMock.mockImplementation(async (trackId: string) =>
      trackId === B ? null : summaryFor(trackId)
    )

    const response = await GET(request(`${A},${B},${C}`))

    expect(response.status).toBe(200)
    expect(Object.keys((await response.json()).tracks).sort()).toEqual([A, C])
  })

  it('answers at the route deadline with what resolved when a lookup never settles', async () => {
    vi.useFakeTimers()
    summaryMock.mockImplementation((trackId: string) =>
      trackId === B ? new Promise(() => {}) : Promise.resolve(summaryFor(trackId))
    )

    let settled = false
    const pending = GET(request(`${A},${B},${C}`)).then((response) => {
      settled = true
      return response
    })

    await vi.advanceTimersByTimeAsync(ROUTE_DEADLINE_MS - 1)
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    const response = await pending

    expect(response.status).toBe(200)
    expect(Object.keys((await response.json()).tracks).sort()).toEqual([A, C])
  })
})
