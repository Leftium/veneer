import { pipe } from 'fp-ts/lib/function.js'
import { describe, expect, it } from 'vitest'
import { Ok } from 'wellcrafted/result'
import { PRESETS, type Preset } from '#lib/presets.js'
import { getDancersFromSheetData } from '#lib/util.js'
import { detectSheetType } from './detect-sheet-type.js'
import { stripHidden } from './google-sheets.js'
import {
	addIndex,
	adjustColumnLengths,
	adjustColumnTypes,
	applyDancerColumnLabels,
	collectExtraDance,
	extractColumnHeaders,
	hidePhoneNumbers,
	makeRaw,
	mergeDuplicateRows,
	padNumericRenders,
	stripEmptyColumns,
	stripEmptyRows,
} from './sheet-data-pipeline.svelte.js'

type TestCell = string | [string, number]

function runPipeline(
	rows: TestCell[][],
	options: {
		dancerList?: Preset['dancerList']
		mergeKeys?: string[]
		hiddenColumns?: number[]
		hiddenRows?: number[]
	} = {},
) {
	const baseSheet = {
		type: 'sheet' as const,
		documentId: 'test',
		veneerId: null,
		title: 'Test',
		sheetTitle: 'Responses',
		timeZone: 'UTC',
		rows,
		hiddenColumns: options.hiddenColumns ?? [],
		hiddenRows: options.hiddenRows ?? [],
	}
	const sheet =
		options.hiddenColumns?.length || options.hiddenRows?.length ? stripHidden(baseSheet) : baseSheet

	return pipe(
		makeRaw(Ok(sheet)),
		extractColumnHeaders,
		stripEmptyRows,
		adjustColumnTypes,
		adjustColumnLengths,
		stripEmptyColumns,
		applyDancerColumnLabels(options.dancerList),
		hidePhoneNumbers,
		padNumericRenders,
		mergeDuplicateRows(options.mergeKeys),
		addIndex,
		collectExtraDance(options.dancerList),
	)
}

function processRows(rows: string[][], config = PRESETS.bbq.dancerList) {
	return runPipeline(rows, { dancerList: config, mergeKeys: PRESETS.bbq.mergeKeys })
}

function dancersFrom(result: ReturnType<typeof runPipeline>) {
	return getDancersFromSheetData(
		result.rows,
		result.extra as Parameters<typeof getDancersFromSheetData>[1],
	).dancers
}

describe('preset dancer list pipeline', () => {
	it('keeps BBQ counts and rendered roles consistent after merging registrations', () => {
		const result = processRows([
			['Timestamp', '닉네임', '성별', '한마디'],
			['2026-10-17', 'A', '남자', 'old'],
			['2026-10-17', 'B', '남자', 'hello'],
			['2026-10-17', 'A', '여자', 'updated'],
			['2026-10-17', 'C', '', 'unknown'],
		])
		expect(result.extra).toMatchObject({
			type: 'dance-event',
			count: { total: 3, leaders: 1, follows: 1 },
		})
		expect(dancersFrom(result).map(({ name, role, wish }) => ({ name, role, wish }))).toEqual([
			{ name: 'C', role: 'unknown', wish: 'unknown' },
			{ name: 'B', role: 'lead', wish: 'hello' },
			{ name: 'A', role: 'follow', wish: 'updated' },
		])
	})

	it('falls back to ordinary role columns and handles expanded group members', () => {
		const result = processRows([
			['Timestamp', '닉네임', '역할', '그룹'],
			['2026-10-17', 'A', 'Leader', 'F:Guest\nLF:Both'],
		])
		expect(result.extra).toMatchObject({
			count: { total: 3, leaders: 2, follows: 2 },
		})
		expect(dancersFrom(result).map(({ name, role }) => ({ name, role }))).toEqual([
			{ name: 'A', role: 'lead' },
			{ name: 'Guest', role: 'follow' },
			{ name: 'Both', role: 'both' },
		])
	})

	it('classifies source values consistently even when cell rendering changes', () => {
		const result = processRows([
			['Timestamp', '닉네임', '성별'],
			['2026-10-17', 'A', '남자'],
		])
		result.rows[0][3].render = 'display label'
		expect(result.extra).toMatchObject({ count: { leaders: 1, follows: 0 } })
		expect(dancersFrom(result)[0].role).toBe('lead')
	})
})

describe('sheet header detection and preamble stripping', () => {
	it('handles Simple Blues Party 3rd shape: summary totals, secondary header, and 입금확인', () => {
		const rows: TestCell[][] = [
			[
				'타임스탬프',
				'리드/팔로우',
				'닉네임 / Nickname or Name',
				"입금자명 / \nThe sender's name (deposit name)",
				'환불은 11월 30일까지 가능/12월 1일부터 양도만 가능 합니다.',
				'1열',
			],
			['', 'Lead', '45'],
			['', 'Follow', '32'],
			['', '합계', '77'],
			['', '리드/팔로우', '닉네임', '입금자명', '환불동의', '입금확인'],
			[['2026. 10. 9 오후 3:23:08', 1791526988000], 'Follow', '송송이', '송송이', '동의', 'ㅇ'],
			[['2026. 10. 9 오후 3:25:16', 1791527116000], 'Lead', '트리플A', '트리플A 김종억', '동의'],
			[['2026. 10. 9 오후 3:25:31', 1791527131000], 'Follow', '하나', '하나', '동의', 'ㅇ'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual([
			'#',
			'타임스탬프',
			'리드/팔로우',
			'닉네임',
			'입금자명',
			'환불동의',
			'입금확인',
		])
		expect(result.extra).toMatchObject({
			type: 'dance-event',
			count: { total: 3, leaders: 1, follows: 2 },
			ci: { name: 3, role: 2, paid: 6 },
		})
		expect(dancersFrom(result).map(({ name, role, paid }) => ({ name, role, paid }))).toEqual([
			{ name: '하나', role: 'follow', paid: true },
			{ name: '트리플A', role: 'lead', paid: false },
			{ name: '송송이', role: 'follow', paid: true },
		])
	})

	it('handles the same secondary-header shape even when timestamp column is hidden', () => {
		const rows: TestCell[][] = [
			['리드/팔로우', '닉네임 / Nickname or Name', '입금자명', '환불은 11월 30일까지 가능', '1열'],
			['Lead', '45'],
			['Follow', '32'],
			['합계', '77'],
			['리드/팔로우', '닉네임', '입금자명', '환불동의', '입금확인'],
			['Follow', '송송이', '송송이', '동의', 'ㅇ'],
			['Lead', '트리플A', '트리플A 김종억', '동의'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual([
			'#',
			'리드/팔로우',
			'닉네임',
			'입금자명',
			'환불동의',
			'입금확인',
		])
		expect(dancersFrom(result).map(({ name, role, paid }) => ({ name, role, paid }))).toEqual([
			{ name: '트리플A', role: 'lead', paid: false },
			{ name: '송송이', role: 'follow', paid: true },
		])
	})

	it('handles Pineapple Blues Party shape: staff preamble, fallback contact header, and appended 입금확인', () => {
		const rows: TestCell[][] = [
			[
				'타임스탬프',
				'리드/팔로우',
				'닉네임',
				'입금자명',
				'연락처',
				'환불신청은 7월 19일까지만 가능',
			],
			['Host/DJ', '리드', '비달'],
			['Staff', '팔로우', '송송이', '팔로우', '', '11'],
			['', '리드/팔로우', '닉네임', '입금자명', '', '동의', '입금확인'],
			[
				['2025. 7. 7 오후 12:42:35', 1751859755000],
				'팔로우',
				'현정',
				'현정',
				'01065168200',
				'동의',
				'ㅇ',
			],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual([
			'#',
			'타임스탬프',
			'리드/팔로우',
			'닉네임',
			'입금자명',
			'연락처',
			'동의',
			'입금확인',
		])
		expect(result.rows[0][5].value).toBe('***********')
		expect(dancersFrom(result).map(({ name, role, paid }) => ({ name, role, paid }))).toEqual([
			{ name: '현정', role: 'follow', paid: true },
		])
	})

	it('handles party preset shape where secondary header shortens 입금확인 to 입금', () => {
		const rows: TestCell[][] = [
			['타임스탬프', '리드/팔로우', '닉네임', '입금자명', '환불 안내', '입금확인'],
			['', '리드/팔로우', '닉네임', '입금자명', '환불', '입금'],
			[['2026. 2. 8 오후 12:10:01', 1770520201000], '리드', '팔랑', '김승현', '동의', '리1'],
			[['2026. 2. 8 오후 2:07:48', 1770527268000], '리드', '트리플A', '김종억', '동의'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.party.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual([
			'#',
			'타임스탬프',
			'리드/팔로우',
			'닉네임',
			'입금자명',
			'환불',
			'입금',
		])
		expect(dancersFrom(result).map(({ name, role, paid }) => ({ name, role, paid }))).toEqual([
			{ name: '트리플A', role: 'lead', paid: false },
			{ name: '팔랑', role: 'lead', paid: true },
		])
	})

	it('never picks a Korean timestamp data row wider than Row 0 as the header', () => {
		const rows: TestCell[][] = [
			['타임스탬프', '리드/팔로우', '닉네임', '입금자명', '환불동의', ''],
			[['2026. 10. 9 오후 3:23:08', 1791526988000], 'Follow', '송송이', '송송이', '동의', 'ㅇ'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(dancersFrom(result).map(({ name, role }) => ({ name, role }))).toEqual([
			{ name: '송송이', role: 'follow' },
		])
	})

	it('keeps manually added dancer without a timestamp directly below Row 0', () => {
		const rows: TestCell[][] = [
			['타임스탬프', '닉네임', '역할', '한마디'],
			['', 'DJ Kim', '리더', 'Host'],
			[['2026. 10. 9 오후 3:23:08', 1791526988000], 'Alice', '팔로워', 'Hello'],
		]

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(dancersFrom(result).map(({ name, role, wish }) => ({ name, role, wish }))).toEqual([
			{ name: 'Alice', role: 'follow', wish: 'Hello' },
			{ name: 'DJ Kim', role: 'lead', wish: 'Host' },
		])
	})

	it('strips 2-column header and keeps data row with wide trailing numeric values', () => {
		const rows: TestCell[][] = [
			['Name', 'Role'],
			['Alice', 'Leader', '100', '200', '300'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual(['#', 'Name', 'Role'])
		expect(dancersFrom(result).map(({ name, role }) => ({ name, role }))).toEqual([
			{ name: 'Alice', role: 'lead' },
		])
	})

	it('strips preamble banner rows above the only header row when no timestamps exist', () => {
		const rows: TestCell[][] = [
			['2026 Party'],
			['Total', '42'],
			['Name', 'Role', 'Paid'],
			['Alice', 'Leader', 'O'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual(['#', 'Name', 'Role', 'Paid'])
		expect(dancersFrom(result).map(({ name, role, paid }) => ({ name, role, paid }))).toEqual([
			{ name: 'Alice', role: 'lead', paid: true },
		])
	})

	it('does not falsely promote a 2-column option-pair data row to secondary header', () => {
		const rows: TestCell[][] = [
			['리드/팔로우', '동의/미동의'],
			['리드', '동의'],
		]

		const result = runPipeline(rows)
		expect(result.columns.map((c) => c.title)).toEqual(['#', '리드/팔로우', '동의/미동의'])
		expect(result.rows).toHaveLength(1)
		expect(result.rows[0].slice(1).map((cell) => cell.value)).toEqual(['리드', '동의'])
	})

	it('does not drop data rows when header has 3+ empty column titles', () => {
		const rows: TestCell[][] = [
			['Name', 'Role', '', '', ''],
			['Alice', 'Leader', '', '', ''],
		]

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(dancersFrom(result).map(({ name, role }) => ({ name, role }))).toEqual([
			{ name: 'Alice', role: 'lead' },
		])
	})

	it('ignores a lone metadata date cell in a non-timestamped preamble', () => {
		const rows: TestCell[][] = [
			['Party'],
			['Date', ['2026-12-05', 1796428800000]],
			['Name', 'Role'],
			['Alice', 'Leader'],
			['Bob', 'Follower'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual(['#', 'Name', 'Role'])
		expect(dancersFrom(result).map(({ name, role }) => ({ name, role }))).toEqual([
			{ name: 'Bob', role: 'follow' },
			{ name: 'Alice', role: 'lead' },
		])
	})

	it('keeps earlier rows when a non-timestamped sheet repeats its header mid-table', () => {
		const rows: TestCell[][] = [
			['Name', 'Role', 'Wish'],
			['Alice', 'Leader', 'hi'],
			['Bob', 'Follower', 'hello'],
			['Carol', 'Follower', 'yay'],
			['Dave', 'Leader', 'woot'],
			['Eve', 'Follower', 'dance'],
			['Frank', 'Leader', 'blues'],
			['Name', 'Role', 'Wish'],
			['Grace', 'Follower', 'late'],
			['Heidi', 'Follower', 'last'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(dancersFrom(result)).toHaveLength(8)
		expect(dancersFrom(result).map((d) => d.name)).toEqual([
			'Heidi',
			'Grace',
			'Frank',
			'Eve',
			'Dave',
			'Carol',
			'Bob',
			'Alice',
		])
	})

	it('falls back to Row 0 title when secondary header cell is whitespace-only', () => {
		const rows: TestCell[][] = [
			['타임스탬프', '리드/팔로우', '닉네임 / Nickname', '입금확인'],
			['   ', '리드/팔로우', '닉네임', '입금확인'],
			[['2026. 10. 9 오후 3:23:08', 1791526988000], 'Follow', '송송이', 'ㅇ'],
		]

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual([
			'#',
			'타임스탬프',
			'리드/팔로우',
			'닉네임',
			'입금확인',
		])
	})

	it('symmetrically promotes bilingual first-segment secondary header in compact 2-column sheets', () => {
		const rows: TestCell[][] = [
			['닉네임 / Nickname', '역할 / Role'],
			['합계', '10'],
			['닉네임', '역할'],
			['Alice', 'Leader'],
		]

		expect(detectSheetType(rows)).toBe('dance-event')

		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual(['#', '닉네임', '역할'])
		expect(dancersFrom(result).map(({ name, role }) => ({ name, role }))).toEqual([
			{ name: 'Alice', role: 'lead' },
		])
	})

	it('handles INB preset shape: hidden timestamp, blank name header, gender roles, and 희망곡이 wish', () => {
		const rawRows: TestCell[][] = [
			[
				'타임스탬프',
				'',
				'성별을 알려주세요~',
				'희망곡이 있으면 적어주세요.',
				'잠깐!! 강습료 환불 및 강습이월 규정 확인 하셨나요?',
				'추천인 또는 하고 싶은 말을 남겨주세요.',
				'',
			],
			[['2026. 12. 15 오후 12:10:53', 1797304253000], '바니', '여성', '', '', '', ''],
			[['2026. 12. 15 오후 12:18:08', 1797304688000], '세오', '여성', '', '', '', ''],
			[['2026. 12. 15 오후 12:20:01', 1797304801000], '스카', '남성', '바람기억'],
			[['2026. 12. 15 오후 12:35:07', 1797305707000], '바니', '여성', '너의모든순간'],
		]
		const hiddenColumns = [0, 4, 5]
		const stripped = stripHidden({
			type: 'sheet',
			documentId: 'test',
			veneerId: null,
			title: '신청확인',
			sheetTitle: '설문지 응답 시트1',
			timeZone: 'Asia/Seoul',
			rows: rawRows,
			hiddenColumns,
			hiddenRows: [],
		})

		expect(detectSheetType(stripped.rows, PRESETS.inb.dancerList, stripped.rowTimestamps)).toBe(
			'dance-event',
		)
		expect(detectSheetType(stripped.rows, undefined, stripped.rowTimestamps)).toBeNull()

		const result = runPipeline(rawRows, {
			dancerList: PRESETS.inb.dancerList,
			mergeKeys: PRESETS.inb.mergeKeys,
			hiddenColumns,
		})

		expect(result.columns.map((c) => c.title)).toEqual([
			'#',
			'닉네임',
			'성별을 알려주세요~',
			'희망곡이 있으면 적어주세요.',
		])
		expect(result.extra).toMatchObject({
			type: 'dance-event',
			count: { total: 3, leaders: 1, follows: 2 },
		})
		expect(
			dancersFrom(result).map(({ name, role, wish, ts }) => ({ name, role, wish, ts })),
		).toEqual([
			{ name: '스카', role: 'lead', wish: '바람기억', ts: 1797304801000 },
			{ name: '세오', role: 'follow', wish: undefined, ts: 1797304688000 },
			{ name: '바니', role: 'follow', wish: '너의모든순간', ts: 1797304253000 },
		])
	})

	it('keeps INB preset working if organizer later adds a 닉네임 header', () => {
		const rawRows: TestCell[][] = [
			['타임스탬프', '닉네임', '성별을 알려주세요~', '희망곡이 있으면 적어주세요.', ''],
			[['2026. 12. 15 오후 12:10:53', 1797304253000], '바니', '여성', '바람기억', 'note'],
			[['2026. 12. 15 오후 12:20:01', 1797304801000], '바니', '여성', '새노래', 'note2'],
		]
		const result = runPipeline(rawRows, {
			dancerList: PRESETS.inb.dancerList,
			mergeKeys: PRESETS.inb.mergeKeys,
			hiddenColumns: [0],
		})
		expect(result.columns.map((c) => c.title)).toEqual([
			'#',
			'닉네임',
			'성별을 알려주세요~',
			'희망곡이 있으면 적어주세요.',
			'',
		])
		expect(dancersFrom(result).map(({ name, role, wish }) => ({ name, role, wish }))).toEqual([
			{ name: '바니', role: 'follow', wish: '새노래' },
		])
	})

	it('does not relabel an untitled column on a non-dance sheet under INB preset', () => {
		const rows: TestCell[][] = [
			['', '메모', '비고'],
			['항목1', '내용A', '기타1'],
			['항목1', '내용B', '기타2'],
		]
		const result = runPipeline(rows, {
			dancerList: PRESETS.inb.dancerList,
			mergeKeys: PRESETS.inb.mergeKeys,
		})
		expect(result.columns.map((c) => c.title)).toEqual(['#', '', '메모', '비고'])
		expect(result.rows).toHaveLength(2)
	})

	it('supports a preset nameLabel that does not match REGEX_DANCE_NAME', () => {
		const customConfig: Preset['dancerList'] = {
			nameColumn: '',
			nameLabel: '참가자',
			roleColumn: '성별',
			roles: { lead: ['남성'], follow: ['여성'] },
		}
		const rows: TestCell[][] = [
			['', '성별', '비고'],
			['바니', '여성', 'a'],
			['스카', '남성', 'b'],
		]
		const result = runPipeline(rows, { dancerList: customConfig })
		expect(result.columns.map((c) => c.title)).toEqual(['#', '참가자', '성별', '비고'])
		expect(result.extra).toMatchObject({
			type: 'dance-event',
			count: { total: 2, leaders: 1, follows: 1 },
		})
	})

	it('detects a multi-column header below a single-cell banner even with zero data rows', () => {
		const rows: TestCell[][] = [['2026 Party'], ['Name', 'Role', 'Paid']]
		expect(detectSheetType(rows)).toBe('dance-event')
		const result = runPipeline(rows, { mergeKeys: PRESETS.base.mergeKeys })
		expect(result.columns.map((c) => c.title)).toEqual(['#', 'Name', 'Role', 'Paid'])
		expect(result.rows).toHaveLength(0)
	})

	it('does not leak a sparse hidden date column into rowTimestamps when a visible timestamp column exists', () => {
		const stripped = stripHidden({
			type: 'sheet',
			documentId: 'test',
			veneerId: null,
			title: 'Test',
			sheetTitle: 'Responses',
			timeZone: 'UTC',
			rows: [
				['타임스탬프', '닉네임', '역할', '입금일'],
				[['2026-12-15 12:00', 1797300000000], 'Alice', 'Leader', ['2026-12-16', 1797386400000]],
				[['2026-12-15 12:05', 1797300300000], 'Bob', 'Follower', ''],
			],
			hiddenColumns: [3],
			hiddenRows: [],
		})
		expect(stripped.rowTimestamps).toBeUndefined()
	})
})
