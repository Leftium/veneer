// Server-side sheet type detection (Phase 1)
// Shares header resolution with the client-side pipeline so server tab detection matches.
// Full row transforms (ci, stats, grouping) remain client-side.

import { findDanceNameColumn, findDanceRoleColumn } from '#lib/dance-constants.js'
import type { Preset } from '#lib/presets.js'
import { REGEX_PLAYLIST_TITLE, REGEX_PLAYLIST_ARTIST } from '#lib/playlist-constants.js'
import { resolveSheetHeaders } from './sheet-headers.js'

export type SheetType = 'dance-event' | 'playlist' | null

export function detectSheetType(
	rows: (string | (string | number)[])[][],
	dancerList?: Preset['dancerList'],
	rowTimestamps?: (number | null)[],
): SheetType {
	if (!rows.length) return null

	const normalizedRows = rows.map((row) =>
		row.map((cell) => ({
			value: Array.isArray(cell) ? String(cell[0] ?? '') : cell,
			ts: Array.isArray(cell) && typeof cell[1] === 'number' ? cell[1] : null,
		})),
	)
	const { headerRowIndex, titles } = resolveSheetHeaders(normalizedRows, rowTimestamps)
	const dataRows = normalizedRows.slice(headerRowIndex + 1)
	const activeTitles = titles.filter(
		(t, ci) => t.trim() !== '' || dataRows.some((row) => (row[ci]?.value ?? '').trim() !== ''),
	)

	// Dance-event: requires both name and role columns (takes precedence over playlist)
	const hasName = findDanceNameColumn(activeTitles, dancerList) !== -1
	const hasRole = findDanceRoleColumn(activeTitles, dancerList) !== -1
	if (hasName && hasRole) return 'dance-event'

	// Playlist: requires both title and artist columns
	const hasTitle = activeTitles.some((t) => REGEX_PLAYLIST_TITLE.test(t))
	const hasArtist = activeTitles.some((t) => REGEX_PLAYLIST_ARTIST.test(t))
	if (hasTitle && hasArtist) return 'playlist'

	return null
}
