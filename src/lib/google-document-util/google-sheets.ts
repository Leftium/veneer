import { Err, Ok } from 'wellcrafted/result'
import { excelDateToUnix } from '#lib/util.js'
import type { GoogleSheet } from './types'
import { gg } from '@leftium/gg'

type GoogleSheetsApiResult = {
	properties: { title: string; timeZone: string }
	sheets: {
		properties: { title: string }
		data: {
			rowData: {
				values: {
					formattedValue: string
					effectiveValue: {
						numberValue?: number
					}
					userEnteredFormat?: {
						numberFormat: {
							type: string
						}
					}
				}[]
			}[]
			rowMetadata: { hiddenByUser?: boolean }[]
			columnMetadata: { hiddenByUser?: boolean }[]
		}[]
	}[]
}

export function adjustGoogleSheetData(json: GoogleSheetsApiResult) {
	gg.time('⏱️ adjustGoogleSheetData')
	const data = json?.sheets?.[0]?.data[0]
	if (!data) {
		gg.timeEnd('⏱️ adjustGoogleSheetData')
		return Err({ message: `JSON Google Sheet data has unexpected shape.`, json })
	}

	const title = json.properties.title
	const timeZone = json.properties.timeZone
	const sheetTitle = json.sheets[0].properties.title

	const hiddenColumns = data.columnMetadata.flatMap((cm, i) => (cm.hiddenByUser ? i : []))
	const hiddenRows = data.rowMetadata.flatMap((rm, i) => (rm.hiddenByUser ? i : []))

	const rows = data.rowData.map((rowDatum) =>
		!rowDatum.values
			? []
			: rowDatum.values.map((value) => {
					const excelSerialDate = value?.userEnteredFormat?.numberFormat?.type.includes('DATE')
						? value?.effectiveValue?.numberValue
						: null
					return excelSerialDate
						? [value.formattedValue, excelDateToUnix(excelSerialDate, timeZone)] // Pass integer Unix epoch to avoid timezone shenanigans.
						: value.formattedValue || ''
				}),
	)

	gg.timeEnd('⏱️ adjustGoogleSheetData')
	return Ok({ title, sheetTitle, timeZone, rows, hiddenColumns, hiddenRows })
}

export function stripHidden(json: GoogleSheet, skipCols = false, skipRows = false) {
	const { hiddenColumns, hiddenRows } = json

	const visibleRows = json.rows.filter(
		(row, rowIndex) => row !== null && (skipRows || !hiddenRows.includes(rowIndex)),
	)

	const hiddenColSet = new Set(hiddenColumns)

	// Preserve timestamps from hidden columns so header detection and dancer ordering
	// still know where timestamped data rows start even when the Timestamp column is hidden.
	// Only extract when a hidden column has more timestamps than any visible column,
	// avoiding false matches from sparse hidden date columns (e.g. payment date).
	let rowTimestamps: (number | null)[] | undefined
	if (!skipCols && hiddenColSet.size > 0 && visibleRows.length > 1) {
		let maxCols = 0
		for (const row of visibleRows) {
			if (row.length > maxCols) maxCols = row.length
		}
		let bestHiddenCol = -1
		let bestHiddenCount = 0
		let bestVisibleCount = 0
		for (let ci = 0; ci < maxCols; ci++) {
			const firstCell = visibleRows[0]?.[ci]
			if (Array.isArray(firstCell) && typeof firstCell[1] === 'number') continue
			let count = 0
			for (let ri = 1; ri < visibleRows.length; ri++) {
				const cell = visibleRows[ri]?.[ci]
				if (Array.isArray(cell) && typeof cell[1] === 'number') count++
			}
			if (hiddenColSet.has(ci)) {
				if (count > bestHiddenCount) {
					bestHiddenCol = ci
					bestHiddenCount = count
				}
			} else if (count > bestVisibleCount) {
				bestVisibleCount = count
			}
		}
		if (bestHiddenCol !== -1 && bestHiddenCount > bestVisibleCount) {
			rowTimestamps = visibleRows.map((row) => {
				const cell = row[bestHiddenCol]
				return Array.isArray(cell) && typeof cell[1] === 'number' ? cell[1] : null
			})
		}
	}

	const rows = visibleRows.map((row) =>
		row.filter((_, cellIndex) => skipCols || !hiddenColSet.has(cellIndex)),
	)

	return {
		...json,
		rows,
		...(rowTimestamps ? { rowTimestamps } : {}),
		hiddenColumns: skipCols ? hiddenColumns : [],
		hiddenRows: skipRows ? hiddenRows : [],
	}
}
