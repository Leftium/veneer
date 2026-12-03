// Server-side sheet type detection (Phase 1)
// Shares header resolution with the client-side pipeline so server tab detection matches.
// Full row transforms (ci, stats, grouping) remain client-side.

import { REGEX_DANCE_NAME, findDanceRoleColumn } from '#lib/dance-constants.js'
import type { Preset } from '#lib/presets.js'
import { REGEX_PLAYLIST_TITLE, REGEX_PLAYLIST_ARTIST } from '#lib/playlist-constants.js'
import { resolveSheetHeaders } from './sheet-headers.js'

export type SheetType = 'dance-event' | 'playlist' | null

export function detectSheetType(
	rows: (string | (string | number)[])[][],
	dancerList?: Preset['dancerList'],
): SheetType {
	if (!rows.length) return null

	const normalizedRows = rows.map((row) =>
		row.map((cell) => ({
			value: Array.isArray(cell) ? String(cell[0] ?? '') : cell,
			ts: Array.isArray(cell) && typeof cell[1] === 'number' ? cell[1] : null,
		})),
	)
	const { titles } = resolveSheetHeaders(normalizedRows)

	// Dance-event: requires both name and role columns (takes precedence over playlist)
	const hasName = titles.some((t) => REGEX_DANCE_NAME.test(t))
	const hasRole = findDanceRoleColumn(titles, dancerList) !== -1
	if (hasName && hasRole) return 'dance-event'

	// Playlist: requires both title and artist columns
	const hasTitle = titles.some((t) => REGEX_PLAYLIST_TITLE.test(t))
	const hasArtist = titles.some((t) => REGEX_PLAYLIST_ARTIST.test(t))
	if (hasTitle && hasArtist) return 'playlist'

	return null
}
