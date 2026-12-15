import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import isBetween from 'dayjs/plugin/isBetween'
import utc from 'dayjs/plugin/utc'
import type { ResultGoogleSheet } from '#lib/google-document-util/types.js'
import { isErr } from 'wellcrafted/result'
import { gg } from '@leftium/gg'
import { REGEX_NUMERIC, resolveSheetHeaders } from './sheet-headers.js'

dayjs.extend(relativeTime)
dayjs.extend(isBetween)
dayjs.extend(utc)

const DEFAULT_COLUMN = {
	title: '',
	isNumeric: true,
	lengthMin: Number.MAX_SAFE_INTEGER,
	lengthMax: 0,
}

function makeColumn(columns: Partial<SheetDataPipe['columns'][number]>) {
	return { ...DEFAULT_COLUMN, ...columns }
}

function makeCell(cell: Partial<SheetDataPipe['rows'][number][number]>) {
	return {
		value: cell.value || '',
		ts: cell.ts || null,
		render: cell.render || cell.value || '',
	}
}

type SheetCell = {
	value: string
	ts: number | null
	render: string
}

type SheetRow = SheetCell[] & {
	_ts?: number | null
	_groupIndex?: number
	_isGroupMember?: boolean
}

function copyRowMeta(src: SheetRow, dst: SheetRow): SheetRow {
	if (src._ts !== undefined) dst._ts = src._ts
	if (src._groupIndex !== undefined) dst._groupIndex = src._groupIndex
	if (src._isGroupMember !== undefined) dst._isGroupMember = src._isGroupMember
	return dst
}

export function makeRaw(sheet: ResultGoogleSheet) {
	gg.time('⏱️ sheet-pipeline:makeRaw')
	if (isErr(sheet)) {
		gg.timeEnd('⏱️ sheet-pipeline:makeRaw')
		return { extra: { timeZone: 'utc' }, columns: [], rows: [] as SheetRow[] }
	}

	const rows: SheetRow[] = sheet.data.rows.map((row, ri) => {
		const cells: SheetRow = row.map((cell) => {
			const value = (Array.isArray(cell) ? cell[0] : cell) as string
			const ts = Array.isArray(cell) && typeof cell[1] === 'number' ? (cell[1] as number) : null
			return { value, ts, render: value }
		})
		if (sheet.data.rowTimestamps) {
			cells._ts = sheet.data.rowTimestamps[ri] ?? null
		}
		return cells
	})

	const maxColumns = Math.max(...rows.map((row) => row.length))

	const columns = Array.from({ length: maxColumns }, () => DEFAULT_COLUMN)

	const timeZone = sheet.data.timeZone

	gg.timeEnd('⏱️ sheet-pipeline:makeRaw')
	return { extra: { timeZone } as unknown, columns, rows }
}

type SheetDataPipe = ReturnType<typeof makeRaw>

export function addIndex({ extra, columns, rows }: SheetDataPipe) {
	columns = [makeColumn({ title: '#' }), ...columns]
	rows = rows.map((row, ri) => copyRowMeta(row, [makeCell({ value: `${ri + 1}` }), ...row]))
	return { extra, columns, rows }
}

export function stripEmptyRows({ extra, columns, rows }: SheetDataPipe) {
	rows = rows.filter((row) => row.map((cell) => cell.value).join().length)
	return { extra, columns, rows }
}

export function adjustColumnLengths({ extra, columns, rows }: SheetDataPipe) {
	gg.time('⏱️ sheet-pipeline:adjustColumnLengths')
	for (const row of rows) {
		for (const [ci, cell] of row.entries()) {
			if (!columns[ci]) continue
			columns[ci].lengthMax = Math.max(columns[ci].lengthMax, cell.value.length)
			columns[ci].lengthMin = Math.min(columns[ci].lengthMin, cell.value.length)
		}
	}
	gg.timeEnd('⏱️ sheet-pipeline:adjustColumnLengths')
	return { extra, columns, rows }
}

export function extractColumnHeaders({ extra, columns, rows }: SheetDataPipe) {
	if (rows.length) {
		const rowTimestamps = rows.some((r) => r._ts != null)
			? rows.map((r) => r._ts ?? null)
			: undefined
		const { headerRowIndex, titles } = resolveSheetHeaders(rows, rowTimestamps)

		columns = titles.map((title) => makeColumn({ title }))

		// Strip preamble rows above the header (e.g. staff lists, summary totals) and the header itself
		rows = rows.slice(headerRowIndex + 1)

		// Remove (partial) copies of header rows appearing later in the body
		const nonEmptyTitles = titles.filter((t) => t.trim())
		if (nonEmptyTitles.length >= 3) {
			rows = rows.filter(
				(row) => row.filter((cell) => cell.value && nonEmptyTitles.includes(cell.value)).length < 3,
			)
		}
	}

	return { extra, columns, rows }
}

export function adjustColumnTypes({ extra, columns, rows }: SheetDataPipe) {
	gg.time('⏱️ sheet-pipeline:adjustColumnTypes')
	for (const row of rows) {
		for (const [ci, cell] of row.entries()) {
			if (!columns[ci]) continue
			if (!REGEX_NUMERIC.test(cell.value)) {
				columns[ci].isNumeric = false
			}
		}
	}
	gg.timeEnd('⏱️ sheet-pipeline:adjustColumnTypes')
	return { extra, columns, rows }
}

export function padNumericRenders({ extra, columns, rows }: SheetDataPipe) {
	gg.time('⏱️ sheet-pipeline:padNumericRenders')
	for (const row of rows) {
		for (const [ci, cell] of row.entries()) {
			if (!columns[ci]) continue
			if (cell.value && columns[ci].isNumeric && !cell.ts) {
				cell.render = cell.value.padStart(columns[ci].lengthMax, '0')
			}
		}
	}
	gg.timeEnd('⏱️ sheet-pipeline:padNumericRenders')
	return { extra, columns, rows }
}

export function hidePhoneNumbers({ extra, columns, rows }: SheetDataPipe) {
	gg.time('⏱️ sheet-pipeline:hidePhoneNumbers')
	for (const row of rows) {
		for (const [ci, cell] of row.entries()) {
			if (!columns[ci]) continue
			if (/(contact)|(연락)/i.test(columns[ci].title)) {
				cell.value = cell.value.replaceAll(/[0-9]/g, '*')
				cell.render = cell.render.replaceAll(/[0-9]/g, '*')
			}
		}
	}
	gg.timeEnd('⏱️ sheet-pipeline:hidePhoneNumbers')
	return { extra, columns, rows }
}

export function stripEmptyColumns({ extra, columns, rows }: SheetDataPipe) {
	rows = rows.map((row) =>
		copyRowMeta(
			row,
			row.filter((cell, ci) => columns[ci]?.lengthMax || columns[ci]?.title),
		),
	)
	columns = columns.filter((col) => col.lengthMax || col.title)
	return { extra, columns, rows }
}

export function renderRelativeTimes({ extra, columns, rows }: SheetDataPipe) {
	gg.time('⏱️ sheet-pipeline:renderRelativeTimes')
	const utcjs = dayjs.utc

	for (const row of rows) {
		for (const cell of row) {
			if (cell.ts) {
				// Relative date if within 25 days:
				if (utcjs(cell.ts).isBetween(utcjs().subtract(25, 'd'), utcjs().add(25, 'd'))) {
					cell.render = dayjs().utc().to(cell.ts)
				} else {
					// @ts-expect-error: TODO
					cell.render = dayjs.tz(cell.ts, extra.timeZone).format('YYYY-MM-DD')
				}
			}
		}
	}
	gg.timeEnd('⏱️ sheet-pipeline:renderRelativeTimes')
	return { extra, columns, rows }
}

import {
	findDanceNameColumn,
	findDanceRoleColumn,
	findDanceWishColumn,
	dancerRole,
	REGEX_DANCE_PAID,
	REGEX_DANCE_GROUP,
} from '#lib/dance-constants.js'

import { parse as parseGroupMembers } from '#lib/group-registration/serialization.js'
import type { Preset } from '#lib/presets.js'

function applyNameLabel(columns: SheetDataPipe['columns'], nameIdx: number, nameLabel?: string) {
	if (!nameLabel || nameIdx === -1 || columns[nameIdx]?.title.trim() !== '') return columns
	return columns.map((col, i) => (i === nameIdx ? { ...col, title: nameLabel } : col))
}

/**
 * Fill in a configured fallback label (e.g. '닉네임') when a preset maps an
 * untitled column as the dancer name column. Runs before duplicate merging so
 * standard `mergeKeys` and row-detail labels work consistently.
 */
export function applyDancerColumnLabels(config?: Preset['dancerList']) {
	return ({ extra, columns, rows }: SheetDataPipe) => {
		if (!config?.nameLabel) return { extra, columns, rows }
		const titles = columns.map((c) => c.title)
		if (findDanceRoleColumn(titles, config) === -1) return { extra, columns, rows }
		const nameIdx = findDanceNameColumn(titles, config)
		columns = applyNameLabel(columns, nameIdx, config.nameLabel)
		return { extra, columns, rows }
	}
}

/**
 * Factory that returns a pipeline transform to merge rows with duplicate key values.
 * `mergeKeys` is an array of regex source strings (e.g. `['name|닉네임']`).
 * Columns whose title matches any pattern form the composite key.
 * If `mergeKeys` is empty/undefined, the transform is a no-op.
 *
 * Merge rules:
 * - Rows are processed oldest-first (natural sheet order).
 * - For duplicate keys, newer values overwrite older ones per cell.
 * - Exception: timestamp cells keep the oldest value.
 * - Exception: group column — blank newer value defaults to '0' (resets group members).
 * - Blank newer cells do not overwrite existing values (preserves prior data).
 */
export function mergeDuplicateRows(mergeKeys?: string[]) {
	return ({ extra, columns, rows }: SheetDataPipe) => {
		gg(`mergeDuplicateRows called`, {
			mergeKeys,
			rowCount: rows.length,
			colTitles: columns.map((c) => c.title),
		})
		if (!mergeKeys?.length || rows.length === 0) return { extra, columns, rows }

		gg.time('⏱️ sheet-pipeline:mergeDuplicateRows')

		// Compile key patterns and find matching column indices
		const keyPatterns = mergeKeys.map((src) => new RegExp(src, 'i'))
		const keyIndices = columns.reduce<number[]>((acc, col, i) => {
			if (keyPatterns.some((re) => re.test(col.title))) acc.push(i)
			return acc
		}, [])

		if (keyIndices.length === 0) {
			gg.timeEnd('⏱️ sheet-pipeline:mergeDuplicateRows')
			return { extra, columns, rows }
		}

		// Find group column index (blank group in newer row → '0' to allow reset)
		const groupIndex = columns.findIndex((c) => REGEX_DANCE_GROUP.test(c.title))

		// Map from composite key → index in merged array
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, non-reactive lookup
		const keyMap = new Map<string, number>()
		const merged: SheetDataPipe['rows'] = []

		for (const row of rows) {
			// Build composite key from key columns (trimmed, lowercased)
			const key = keyIndices.map((ci) => (row[ci]?.value ?? '').trim().toLowerCase()).join('\0')

			// Skip rows where the key is entirely blank
			if (key.replace(/\0/g, '') === '') {
				merged.push(row)
				continue
			}

			const existingIdx = keyMap.get(key)
			if (existingIdx === undefined) {
				// First occurrence — keep as-is
				keyMap.set(key, merged.length)
				merged.push(row)
			} else {
				// Duplicate — merge newer row into existing row
				const existing = merged[existingIdx]
				const maxLen = Math.max(existing.length, row.length)

				for (let c = 0; c < maxLen; c++) {
					const oldCell = existing[c]
					const newCell = row[c]

					// If the newer row doesn't have this column, keep existing
					if (!newCell) continue

					// Timestamp cells: keep the oldest value
					if (oldCell?.ts != null && newCell?.ts != null) {
						existing[c] = oldCell.ts <= newCell.ts ? oldCell : newCell
						continue
					}

					// Group column: blank newer value → '0' (reset group members)
					if (c === groupIndex) {
						const newValue = newCell.value?.trim() ?? ''
						if (newValue === '') {
							existing[c] = { value: '0', ts: null, render: '0' }
						} else {
							existing[c] = newCell
						}
						continue
					}

					// All other columns: newer wins, unless blank (keep existing)
					const newValue = newCell.value?.trim() ?? ''
					if (newValue !== '') {
						existing[c] = newCell
					}
					// If newValue is blank, keep existing[c] unchanged
				}

				// Preserve oldest hidden-column timestamp when merging duplicate rows
				if (row._ts != null && (existing._ts == null || row._ts < existing._ts)) {
					existing._ts = row._ts
				}
			}
		}

		gg.timeEnd('⏱️ sheet-pipeline:mergeDuplicateRows')
		return { extra, columns, rows: merged }
	}
}

export function collectExtraDance(config?: Preset['dancerList']) {
	return ({ extra, columns, rows }: SheetDataPipe) => {
		gg.time('⏱️ sheet-pipeline:collectExtraDance')
		const titles = columns.map((c) => c.title)
		const ci = {
			role: findDanceRoleColumn(titles, config),
			name: findDanceNameColumn(titles, config),
			paid: columns.findIndex((c) => REGEX_DANCE_PAID.test(c.title)),
			wish: findDanceWishColumn(titles, config),
			group: columns.findIndex((c) => REGEX_DANCE_GROUP.test(c.title)),
		}

		if (ci.name === -1 || ci.role === -1) {
			gg.timeEnd('⏱️ sheet-pipeline:collectExtraDance')
			return { extra, columns, rows }
		}

		columns = applyNameLabel(columns, ci.name, config?.nameLabel)

		// Reverse rows so newest registrations appear first
		rows = rows.reverse()

		// Expand group members into additional rows
		rows = expandGroupMembers(rows, ci)

		const count = {
			total: rows.length,
			follows: rows.filter((row) =>
				['follow', 'both'].includes(dancerRole(row[ci.role]?.value ?? '', config)),
			).length,
			leaders: rows.filter((row) =>
				['lead', 'both'].includes(dancerRole(row[ci.role]?.value ?? '', config)),
			).length,
		}

		extra = {
			type: 'dance-event',
			count,
			ci,
			dancerList: config,
		}

		gg.timeEnd('⏱️ sheet-pipeline:collectExtraDance')
		return { extra, columns, rows }
	}
}

/**
 * Role value mapping for injecting parsed roles into synthetic row cells.
 */
const ROLE_DISPLAY: Record<string, string> = {
	leader: 'Leader',
	follower: 'Follower',
	both: 'Leader, Follower',
}

/**
 * Expand rows that contain group registration data into additional rows
 * for each group member. Each expanded row is a shallow copy of the parent
 * row with overwritten name and role cells, plus metadata for UI grouping.
 *
 * Rows are tagged with `_groupIndex` (0-based group counter, -1 for solo)
 * and `_isGroupMember` (true for expanded child rows).
 */
function expandGroupMembers(
	rows: SheetDataPipe['rows'],
	ci: { name: number; role: number; group: number },
): SheetDataPipe['rows'] {
	if (ci.group === -1) return rows

	const expanded: SheetDataPipe['rows'] = []
	let entryCounter = 0

	for (const row of rows) {
		const groupText = row[ci.group]?.value || ''
		const members = groupText ? parseGroupMembers(groupText) : []

		if (members.length === 0) {
			// Solo registration — no group data
			const taggedRow = copyRowMeta(row, [...row])
			taggedRow._groupIndex = entryCounter++
			taggedRow._isGroupMember = false
			expanded.push(taggedRow)
			continue
		}

		// This row is a group primary
		const gIdx = entryCounter++
		const primaryName = row[ci.name]?.value || ''

		// Tag the primary row
		const taggedPrimary = copyRowMeta(row, [...row])
		taggedPrimary._groupIndex = gIdx
		taggedPrimary._isGroupMember = false
		expanded.push(taggedPrimary)

		// Re-index: primary keeps its original index number,
		// children will get new index numbers assigned later.
		let childNum = 0
		for (const member of members) {
			childNum++
			const childRow = copyRowMeta(
				row,
				row.map((cell) => ({ ...cell })),
			)

			// Derive name for unnamed members from primary
			const displayName = member.name || `${primaryName} +${childNum}`

			// Overwrite name cell
			childRow[ci.name] = {
				value: displayName,
				ts: null,
				render: displayName,
			}

			// Always overwrite role cell: explicit role → display text, null → empty (→ 'unknown')
			const roleDisplay = member.role ? ROLE_DISPLAY[member.role] || '' : ''
			childRow[ci.role] = {
				value: roleDisplay,
				ts: null,
				render: roleDisplay,
			}

			// Clear the group cell on children (they don't have their own group data)
			childRow[ci.group] = { value: '', ts: null, render: '' }

			// Tag as group member
			childRow._groupIndex = gIdx
			childRow._isGroupMember = true

			expanded.push(childRow)
		}
	}

	// Re-assign index numbers (column 0 = '#'), zero-padded for alignment
	const maxLen = String(expanded.length).length
	for (let i = 0; i < expanded.length; i++) {
		const indexStr = `${i + 1}`
		expanded[i][0] = { value: indexStr, ts: null, render: indexStr.padStart(maxLen, '0') }
	}

	return expanded
}

import {
	REGEX_PLAYLIST_TITLE,
	REGEX_PLAYLIST_ARTIST,
	REGEX_PLAYLIST_LENGTH,
	REGEX_PLAYLIST_BPM,
	REGEX_PLAYLIST_GENRE,
	REGEX_PLAYLIST_YEAR,
	REGEX_PLAYLIST_ALBUM,
	REGEX_PLAYLIST_REMIX,
	REGEX_PLAYLIST_PLAYTIME,
} from '#lib/playlist-constants.js'

/**
 * Parse a duration string like "3:00" or "1:23:45" into total seconds.
 * Returns 0 if unparseable.
 */
function parseDurationSeconds(value: string): number {
	const parts = value.trim().split(':').map(Number)
	if (parts.some(isNaN)) return 0
	if (parts.length === 2) return parts[0] * 60 + parts[1]
	if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
	return 0
}

/**
 * Format total seconds as "Xh Ym" or "Xm Ys".
 */
function formatTotalDuration(totalSeconds: number): string {
	if (totalSeconds <= 0) return ''
	const h = Math.floor(totalSeconds / 3600)
	const m = Math.floor((totalSeconds % 3600) / 60)
	const s = totalSeconds % 60
	if (h > 0) return `${h}h ${m}m`
	return `${m}m ${s}s`
}

export function collectExtraPlaylist({ extra, columns, rows }: SheetDataPipe) {
	// Skip if already classified (e.g. dance-event)
	if ((extra as any)?.type) return { extra, columns, rows }

	gg.time('⏱️ sheet-pipeline:collectExtraPlaylist')
	const ci = {
		title: columns.findIndex((c) => REGEX_PLAYLIST_TITLE.test(c.title)),
		artist: columns.findIndex((c) => REGEX_PLAYLIST_ARTIST.test(c.title)),
		length: columns.findIndex((c) => REGEX_PLAYLIST_LENGTH.test(c.title)),
		bpm: columns.findIndex((c) => REGEX_PLAYLIST_BPM.test(c.title)),
		genre: columns.findIndex((c) => REGEX_PLAYLIST_GENRE.test(c.title)),
		year: columns.findIndex((c) => REGEX_PLAYLIST_YEAR.test(c.title)),
		album: columns.findIndex((c) => REGEX_PLAYLIST_ALBUM.test(c.title)),
		remix: columns.findIndex((c) => REGEX_PLAYLIST_REMIX.test(c.title)),
		playTime: columns.findIndex((c) => REGEX_PLAYLIST_PLAYTIME.test(c.title)),
	}

	if (ci.title === -1 || ci.artist === -1) {
		gg.timeEnd('⏱️ sheet-pipeline:collectExtraPlaylist')
		return { extra, columns, rows }
	}

	// Compute summary stats
	let totalSeconds = 0
	if (ci.length !== -1) {
		for (const row of rows) {
			totalSeconds += parseDurationSeconds(row[ci.length]?.value || '')
		}
	}

	extra = {
		type: 'playlist',
		trackCount: rows.length,
		totalDuration: formatTotalDuration(totalSeconds),
		ci,
	}

	gg.timeEnd('⏱️ sheet-pipeline:collectExtraPlaylist')
	return { extra, columns, rows }
}
