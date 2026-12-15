import { describe, expect, it } from 'vitest'
import {
	REGEX_DANCE_PAID,
	dancerRole,
	findDanceNameColumn,
	findDanceRoleColumn,
	findDanceWishColumn,
} from './dance-constants'
import { detectSheetType } from './google-document-util/detect-sheet-type'
import { PRESETS } from './presets'

const bbq = PRESETS.bbq.dancerList
const inb = PRESETS.inb.dancerList

describe('preset-specific dancer list roles', () => {
	it('detects BBQ name and gender columns only with its preset', () => {
		const rows = [
			['Timestamp', '닉네임', '성별', '한마디'],
			['2026-10-17', 'A', '여자', 'hello'],
		]
		expect(detectSheetType(rows)).toBeNull()
		expect(detectSheetType(rows, bbq)).toBe('dance-event')
	})

	it('prefers the configured column while preserving role heuristics', () => {
		expect(findDanceRoleColumn(['닉네임', '역할', '성별'], bbq)).toBe(2)
		expect(findDanceRoleColumn(['닉네임', '역할'], bbq)).toBe(1)
		expect(findDanceRoleColumn(['닉네임', '성별'])).toBe(-1)
	})

	it('maps gender values only when configured', () => {
		expect(dancerRole('남자', bbq)).toBe('lead')
		expect(dancerRole(' 여자 ', bbq)).toBe('follow')
		expect(dancerRole('남자')).toBe('unknown')
		expect(dancerRole('여자')).toBe('unknown')
		expect(dancerRole('Leader', bbq)).toBe('lead')
		expect(dancerRole('Follower')).toBe('follow')
		expect(dancerRole('Leader, Follower')).toBe('both')
	})

	it('uses explicit mappings before regex classification', () => {
		const config = {
			roleColumn: 'Role',
			roles: { lead: ['Follower', 'Either'], follow: ['Leader', 'Either'] },
		}
		expect(dancerRole('Follower', config)).toBe('lead')
		expect(dancerRole('Leader', config)).toBe('follow')
		expect(dancerRole('Either', config)).toBe('both')
		expect(dancerRole('리더', config)).toBe('lead')
	})

	it('matches payment confirmation column titles without matching sender name', () => {
		for (const title of ['입금확인', '입금여부', '입금완료', '입금', ' 입금 ', 'Paid', 'Payment']) {
			expect(REGEX_DANCE_PAID.test(title)).toBe(true)
		}
		for (const title of ['입금자명', "입금자명 / The sender's name", '1열']) {
			expect(REGEX_DANCE_PAID.test(title)).toBe(false)
		}
	})

	it('detects INB blank name, gender, and wish columns only with its preset', () => {
		const rows = [
			['', '성별을 알려주세요~', '희망곡이 있으면 적어주세요.', ''],
			['바니', '여성', '바람기억', ''],
		]
		expect(detectSheetType(rows)).toBeNull()
		expect(detectSheetType(rows, inb)).toBe('dance-event')

		// Trailing empty column without data does not falsely match blank nameColumn
		const noNameRows = [
			['성별을 알려주세요~', '희망곡이 있으면 적어주세요.', ''],
			['여성', '바람기억', ''],
		]
		expect(detectSheetType(noNameRows, inb)).toBeNull()

		expect(dancerRole('남성', inb)).toBe('lead')
		expect(dancerRole('여성', inb)).toBe('follow')
		expect(dancerRole('남성')).toBe('unknown')
		expect(dancerRole('여성')).toBe('unknown')

		expect(
			findDanceWishColumn(['', '성별을 알려주세요~', '희망곡이 있으면 적어주세요.'], inb),
		).toBe(2)
		expect(findDanceWishColumn(['', '성별을 알려주세요~', '희망곡이 있으면 적어주세요.'])).toBe(-1)
		expect(findDanceWishColumn(['닉네임', '역할', '한마디'], inb)).toBe(2)
	})

	it('prefers heuristic name headers over blank configured fallback', () => {
		expect(findDanceNameColumn(['', '성별을 알려주세요~'], inb)).toBe(0)
		expect(findDanceNameColumn(['', '닉네임', '성별을 알려주세요~'], inb)).toBe(1)
		expect(findDanceNameColumn(['닉네임', '성별을 알려주세요~', ''], inb)).toBe(0)
		expect(findDanceNameColumn(['', '성별을 알려주세요~'])).toBe(-1)
	})
})
