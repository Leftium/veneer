export const REGEX_NUMERIC = /^[0-9-.,/: ]*$/

const REGEX_PLACEHOLDER_HEADER = /^(?:Column\s*\d+|\d+열)$/i

interface HeaderCellLike {
	value: string
	ts: number | null
}

/** Return true when a non-timestamp cell contains meaningful non-numeric header text. */
function isMeaningfulHeaderText(cell?: HeaderCellLike): boolean {
	if (!cell || cell.ts != null) return false
	const trimmed = cell.value.trim()
	return trimmed !== '' && !REGEX_NUMERIC.test(trimmed) && !REGEX_PLACEHOLDER_HEADER.test(trimmed)
}

/** Count cells in a row that look like meaningful column header labels. */
function headerTextCellCount(row: HeaderCellLike[]): number {
	return row.filter(isMeaningfulHeaderText).length
}

/** Split bilingual or parenthetical header text into normalized comparison segments. */
function headerSegments(value: string): string[] {
	return value
		.trim()
		.toLowerCase()
		.split(/\s+\/\s+|\n|[()]/)
		.map((s) => s.trim())
		.filter((s) => s.length >= 2)
}

/** Check whether a candidate cell echoes a base header cell in the same column. */
function isHeaderCellEcho(
	cellValue: string,
	baseValue: string,
): { matched: boolean; exact: boolean } {
	const a = cellValue.trim().toLowerCase()
	const b = baseValue.trim().toLowerCase()
	if (a.length < 2 || b.length < 2) return { matched: false, exact: false }
	if (a === b) return { matched: true, exact: true }

	const segsA = headerSegments(a)
	const segsB = headerSegments(b)
	for (const sa of segsA) {
		for (const sb of segsB) {
			if (sa === sb) return { matched: true, exact: true }
		}
	}

	if (b.startsWith(a) || a.startsWith(b)) return { matched: true, exact: false }

	for (const sa of segsA) {
		for (const sb of segsB) {
			if (sb.startsWith(sa) || sa.startsWith(sb)) return { matched: true, exact: false }
		}
	}

	return { matched: false, exact: false }
}

/**
 * Resolve the effective header row index and column titles for a sheet.
 * Ignores timestamped data rows as header candidates and prefers a refined
 * secondary header row above the data when organizers summarize or rename columns.
 */
export function resolveSheetHeaders(
	rows: HeaderCellLike[][],
	rowTimestamps?: (number | null)[],
): {
	headerRowIndex: number
	titles: string[]
} {
	if (!rows.length) return { headerRowIndex: -1, titles: [] }

	// Restrict header candidates to rows before the timestamped data section.
	const tsCounts: number[] = []
	let maxCols = 0
	for (let ri = 0; ri < rows.length; ri++) {
		if (rows[ri].length > maxCols) maxCols = rows[ri].length
	}
	for (let ri = 1; ri < rows.length; ri++) {
		for (let ci = 0; ci < rows[ri].length; ci++) {
			if (rows[ri][ci]?.ts != null && rows[0]?.[ci]?.ts == null) {
				tsCounts[ci] = (tsCounts[ci] ?? 0) + 1
			}
		}
	}

	// Include hidden-column timestamps as a virtual timestamp column when present.
	const virtualTsCol = maxCols
	if (rowTimestamps && rowTimestamps[0] == null) {
		for (let ri = 1; ri < rows.length; ri++) {
			if (rowTimestamps[ri] != null) {
				tsCounts[virtualTsCol] = (tsCounts[virtualTsCol] ?? 0) + 1
			}
		}
	}

	let lastNonEmptyRowIndex = -1
	for (let ri = rows.length - 1; ri >= 0; ri--) {
		if (
			rowTimestamps?.[ri] != null ||
			rows[ri].some((cell) => cell.ts != null || cell.value.trim() !== '')
		) {
			lastNonEmptyRowIndex = ri
			break
		}
	}

	const maxTsCount = tsCounts.reduce((max, count) => (count > max ? count : max), 0)
	let hasTimestampBoundary = false
	let candidateEnd = rows.length
	if (maxTsCount > 0) {
		const threshold = Math.max(1, Math.ceil(maxTsCount * 0.5))
		const primaryTsCols: number[] = []
		for (let ci = 0; ci < tsCounts.length; ci++) {
			if ((tsCounts[ci] ?? 0) >= threshold) {
				primaryTsCols.push(ci)
			}
		}
		const hasVirtualTs = primaryTsCols.includes(virtualTsCol)
		const firstTsRow = rows.findIndex(
			(row, ri) =>
				ri >= 1 &&
				(primaryTsCols.some((ci) => ci !== virtualTsCol && row[ci]?.ts != null) ||
					(hasVirtualTs && rowTimestamps?.[ri] != null)),
		)
		if (firstTsRow !== -1 && (maxTsCount >= 2 || firstTsRow >= lastNonEmptyRowIndex)) {
			hasTimestampBoundary = true
			candidateEnd = firstTsRow
		}
	}

	// Pass 1: find primary header row with the most meaningful text labels.
	// Without a timestamp boundary, only scan past Row 0 if Row 0 looks blank or like a
	// single-cell banner, and stop at the first multi-column header row — otherwise a data
	// row filling an untitled/optional column could outscore the real header. Secondary
	// headers echoing the primary header are still handled in Pass 2.
	let baseRowIndex = 0
	let baseScore = headerTextCellCount(rows[0])
	if (hasTimestampBoundary) {
		for (let ri = 1; ri < candidateEnd; ri++) {
			const score = headerTextCellCount(rows[ri])
			if (score > baseScore) {
				baseRowIndex = ri
				baseScore = score
			}
		}
	} else if (baseScore < 2) {
		for (let ri = 1; ri < candidateEnd; ri++) {
			const score = headerTextCellCount(rows[ri])
			if (score > baseScore) {
				baseRowIndex = ri
				baseScore = score
				if (baseScore >= 2) break
			}
		}
	}

	// Pass 2: check for a later secondary header row echoing the primary header columns.
	let headerRowIndex = baseRowIndex
	const baseRow = rows[baseRowIndex]
	const pass2End = hasTimestampBoundary ? candidateEnd : Math.min(candidateEnd, baseRowIndex + 10)
	let denseNonEchoCount = 0
	for (let ri = baseRowIndex + 1; ri < pass2End; ri++) {
		const row = rows[ri]
		let comparableCount = 0
		let echoCount = 0
		let exactCount = 0
		const len = Math.min(row.length, baseRow.length)
		for (let ci = 0; ci < len; ci++) {
			if (isMeaningfulHeaderText(row[ci]) && isMeaningfulHeaderText(baseRow[ci])) {
				comparableCount++
				const { matched, exact } = isHeaderCellEcho(row[ci].value, baseRow[ci].value)
				if (matched) {
					echoCount++
					if (exact) exactCount++
				}
			}
		}

		const isSecondary =
			echoCount >= 3 ||
			(echoCount >= 2 && echoCount === comparableCount && (exactCount >= 1 || hasTimestampBoundary))
		if (isSecondary) {
			headerRowIndex = ri
			denseNonEchoCount = 0
		} else if (!hasTimestampBoundary && headerTextCellCount(row) >= Math.max(2, baseScore - 1)) {
			denseNonEchoCount++
			if (denseNonEchoCount >= 5) break
		}
	}

	const colCount =
		headerRowIndex !== baseRowIndex
			? Math.max(rows[headerRowIndex].length, baseRow.length)
			: rows[headerRowIndex].length

	const titles = Array.from({ length: colCount }, (_, ci) => {
		const primary = rows[headerRowIndex]?.[ci]?.value ?? ''
		const rawBase = baseRow?.[ci]?.value ?? ''
		const rawFirst = rows[0]?.[ci]?.value ?? ''
		const fallback = rawBase.trim() ? rawBase : rawFirst.trim() ? rawFirst : ''
		const primaryTrimmed = primary.trim()
		const fallbackTrimmed = fallback.trim()
		if (primaryTrimmed && !REGEX_PLACEHOLDER_HEADER.test(primaryTrimmed)) return primary
		if (fallbackTrimmed && !REGEX_PLACEHOLDER_HEADER.test(fallbackTrimmed)) return fallback
		return primaryTrimmed ? primary : fallback
	})

	return { headerRowIndex, titles }
}
