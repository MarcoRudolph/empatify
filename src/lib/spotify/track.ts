// src/lib/spotify/track.ts
import { withCache } from '@/lib/cache'
import { getClientCredentialsToken } from '@/lib/spotify/client-credentials'
import { spotifyFetch } from '@/lib/spotify/fetch'
import { errorLabel } from '@/lib/timing'

export interface TrackSummary {
  id: string
  name: string
  artist: string
}

/** Spotify track ids are 22 base62 characters. */
export const SPOTIFY_TRACK_ID_PATTERN = /^[A-Za-z0-9]{22}$/

/** Track names and artists practically never change. */
export const TRACK_SUMMARY_TTL_SECONDS = 7 * 24 * 60 * 60
/** Single attempt, shorter than the default API deadline: this data is optional. */
export const TRACK_SUMMARY_TIMEOUT_MS = 2500

/** Most ids GET /api/spotify/tracks accepts per request. */
export const MAX_TRACK_IDS = 50
/** End-to-end budget of GET /api/spotify/tracks; it answers with whatever resolved by then. */
export const TRACKS_ROUTE_DEADLINE_MS = 4000

/**
 * Returns the name and first artist of a track, cached in Redis.
 *
 * Never throws: returns `null` when the id is malformed, Spotify is not
 * configured, or the lookup failed. Failures are not cached.
 */
export async function getTrackSummary(trackId: string): Promise<TrackSummary | null> {
  if (!SPOTIFY_TRACK_ID_PATTERN.test(trackId)) return null

  try {
    return await withCache(`spotify:track:${trackId}`, TRACK_SUMMARY_TTL_SECONDS, async () => {
      // Token is only needed on a cache miss.
      const token = await getClientCredentialsToken()
      if (!token) throw new Error('Spotify credentials not configured')

      const response = await spotifyFetch(
        'spotify.track',
        `https://api.spotify.com/v1/tracks/${trackId}`,
        { headers: { Authorization: `Bearer ${token}` } },
        { timeoutMs: TRACK_SUMMARY_TIMEOUT_MS, retries: 0 }
      )
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        // Throw so withCache does not store the failure.
        throw new Error(`Spotify track fetch failed: ${response.status}`)
      }

      const track = await response.json()
      const summary: TrackSummary = {
        id: trackId,
        name: String(track.name ?? ''),
        artist: track.artists?.[0]?.name || 'Unknown Artist',
      }
      return summary
    })
  } catch (error) {
    console.warn(`[spotify] track summary unavailable for ${trackId}:`, errorLabel(error))
    return null
  }
}
