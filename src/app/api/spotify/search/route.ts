import { NextRequest, NextResponse } from "next/server"
import { getClientCredentialsToken } from "@/lib/spotify/client-credentials"
import { withCache } from "@/lib/cache"
import { isTimeoutError, spotifyFetch } from "@/lib/spotify/fetch"
import { serverTiming, timed, type TimingEntry } from "@/lib/timing"

/** Thrown on a cache miss when no client-credentials token can be issued. */
class SpotifyConfigError extends Error {
  constructor() {
    super("Spotify credentials not configured")
    this.name = "SpotifyConfigError"
  }
}

/**
 * GET /api/spotify/search
 * Searches for tracks on Spotify using Client Credentials flow (no user login required)
 */
export async function GET(request: NextRequest) {
  const timings: TimingEntry[] = []
  try {
    const requestUrl = new URL(request.url)
    const query = requestUrl.searchParams.get("q")

    if (!query) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Query parameter 'q' is required",
            status: 400,
          },
        },
        { status: 400 }
      )
    }

    // Search Spotify — cached 1 h (track metadata is stable).
    // The token is acquired only on a cache miss, so a hit never touches Spotify.
    const cacheKey = `spotify:search:${query.toLowerCase().trim()}`
    const data = await timed("search.lookup", () => withCache(cacheKey, 3600, async () => {
      const accessToken = await timed("search.token", getClientCredentialsToken, undefined, timings)
      if (!accessToken) throw new SpotifyConfigError()

      const res = await spotifyFetch(
        "spotify.search",
        `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=20`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      )
      if (!res.ok) {
        const errorText = await res.text()
        console.error('Spotify API error:', errorText)
        throw new Error(`Spotify API error ${res.status}`)
      }
      return res.json()
    }), undefined, timings)

    return NextResponse.json(data, { headers: { "Server-Timing": serverTiming(timings) } })
  } catch (error: any) {
    console.error('Spotify search route error:', error)
    if (error instanceof SpotifyConfigError) {
      return NextResponse.json(
        {
          error: {
            code: "CONFIG_ERROR",
            message: "Spotify credentials not configured. Please set NEXT_PUBLIC_SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET.",
            status: 500,
          },
        },
        { status: 500 }
      )
    }
    if (isTimeoutError(error)) {
      return NextResponse.json(
        { error: { code: 'UPSTREAM_TIMEOUT', message: 'Spotify did not respond in time', status: 504 } },
        { status: 504, headers: { "Server-Timing": serverTiming(timings) } }
      )
    }
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Failed to search Spotify', status: 500 } },
      { status: 500 }
    )
  }
}

