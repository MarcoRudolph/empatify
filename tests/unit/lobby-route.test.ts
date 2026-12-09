import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const { getUserMock, selectMock, tokenMock, spotifyFetchMock, summaryMock } = vi.hoisted(() => ({
  getUserMock: vi.fn(),
  selectMock: vi.fn(),
  tokenMock: vi.fn(),
  spotifyFetchMock: vi.fn(),
  summaryMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/db', () => ({ db: { select: selectMock } }))
// The lobby route must not reach any of these.
vi.mock('@/lib/spotify/client-credentials', () => ({ getClientCredentialsToken: tokenMock }))
vi.mock('@/lib/spotify/fetch', () => ({ spotifyFetch: spotifyFetchMock }))
vi.mock('@/lib/spotify/track', () => ({ getTrackSummary: summaryMock }))

import { GET } from '@/app/api/lobby/[id]/route'

const LOBBY_ID = '11111111-1111-4111-8111-111111111111'

/** A drizzle-like query builder: every method chains, awaiting yields `rows`. */
function query(rows: unknown[]) {
  const builder: Record<string, unknown> = {}
  for (const method of ['from', 'innerJoin', 'where', 'limit', 'groupBy']) {
    builder[method] = () => builder
  }
  builder.then = (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve, reject)
  return builder
}

/** Queues results in the order the route issues its queries. */
function queueQueries(...results: unknown[][]) {
  selectMock.mockReset()
  for (const rows of results) selectMock.mockImplementationOnce(() => query(rows))
}

const now = new Date('2026-01-01T00:00:00Z')

describe('GET /api/lobby/[id]', () => {
  let fetchSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    getUserMock.mockResolvedValue({ data: { user: { id: 'auth-1' } }, error: null })
    tokenMock.mockReset()
    spotifyFetchMock.mockReset()
    summaryMock.mockReset()
    fetchSpy = vi.fn(() => Promise.reject(new Error('network must not be used')))
    vi.stubGlobal('fetch', fetchSpy)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns the leaderboard with bestSongId from the database alone', async () => {
    queueQueries(
      // lobby
      [{ id: LOBBY_ID, hostId: 'u1', maxRounds: 3, category: 'all', gameMode: 'multi-device', roundPrompts: null, isBlind: false, createdAt: now }],
      // participants
      [
        { id: 'u1', name: 'Ada', email: 'a@example.test', avatarUrl: null, joinedAt: now },
        { id: 'u2', name: 'Bob', email: 'b@example.test', avatarUrl: null, joinedAt: now },
      ],
      // songs
      [
        { id: 's1', spotifyTrackId: 'trackA', suggestedBy: 'u1', suggestedByName: 'Ada', roundNumber: 1, createdAt: now },
        { id: 's2', spotifyTrackId: 'trackB', suggestedBy: 'u1', suggestedByName: 'Ada', roundNumber: 2, createdAt: now },
        { id: 's3', spotifyTrackId: 'trackC', suggestedBy: 'u2', suggestedByName: 'Bob', roundNumber: 1, createdAt: now },
      ],
      // ratings
      [
        { songId: 's1', givenBy: 'u2', ratingValue: 4 },
        { songId: 's2', givenBy: 'u2', ratingValue: 9 },
        { songId: 's3', givenBy: 'u1', ratingValue: 7 },
      ],
      // correct submitter guesses
      [{ guesserId: 'u2', count: 2 }]
    )

    const response = await GET(
      new Request(`http://localhost/api/lobby/${LOBBY_ID}`) as unknown as NextRequest,
      { params: Promise.resolve({ id: LOBBY_ID }) }
    )

    expect(response.status).toBe(200)
    const body = await response.json()

    expect(body.participants).toHaveLength(2)
    expect(body.songs).toHaveLength(3)
    expect(body.ratings).toHaveLength(3)
    expect(body.leaderboard).toEqual([
      {
        userId: 'u2',
        name: 'Bob',
        avatarUrl: null,
        averageRating: 7,
        songsSuggested: 1,
        bestSongId: 'trackC',
        bestSongAverageRating: 7,
        bonusGuesses: 2,
      },
      {
        userId: 'u1',
        name: 'Ada',
        avatarUrl: null,
        averageRating: 6.5,
        songsSuggested: 2,
        bestSongId: 'trackB',
        bestSongAverageRating: 9,
        bonusGuesses: 0,
      },
    ])

    // No Spotify on the critical path: no token, no API call, no network at all.
    expect(tokenMock).not.toHaveBeenCalled()
    expect(spotifyFetchMock).not.toHaveBeenCalled()
    expect(summaryMock).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(selectMock).toHaveBeenCalledTimes(5)
  })
})
