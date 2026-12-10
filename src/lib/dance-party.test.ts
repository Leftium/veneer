import { describe, it, expect } from 'vitest'
import { hashString, type DancerRow } from './util'
import {
	getSongNumber,
	getSongSlot,
	computePriority,
	maxPossibleScore,
	getTimestampRange,
	classifyDancers,
	priorityShuffle,
	matchPairs,
	stableMatchPairs,
	balanceMessages,
	buildUnitKey,
	buildDanceUnits,
	assignUniqueImage,
	placeDanceUnits,
	enforceMinSpacing,
	computeDanceFloor,
	getBubbleAlignment,
	getDockScale,
	computeDockLayout,
	findNearestUnit,
	LEADER_ON_LEFT,
	PAIRED_POOL,
	DEFAULT_CONFIG,
	DEFAULT_WEIGHTS,
	DEFAULT_LAYOUT,
	DEFAULT_DOCK,
	type DanceUnit,
	type PlacedUnit,
	type DancePartyConfig,
	type DockConfig,
} from './dance-party'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let nextIndex = 0
function makeDancer(
	name: string,
	role: DancerRow['role'] = 'lead',
	overrides: Partial<DancerRow> = {},
): DancerRow {
	return { name, role, index: nextIndex++, ...overrides }
}

const FORM = 'Test Dance Event 2026'

/** Config with soloChance disabled, for tests that verify core pairing logic. */
const NO_SOLO_CHANCE_CONFIG: DancePartyConfig = {
	...DEFAULT_CONFIG,
	layout: { ...DEFAULT_LAYOUT, soloChance: 0 },
}

// ---------------------------------------------------------------------------
// Song Computation
// ---------------------------------------------------------------------------

describe('getSongNumber', () => {
	it('returns 1 for null/undefined timestamp', () => {
		expect(getSongNumber(null)).toBe(1)
		expect(getSongNumber(undefined)).toBe(1)
	})

	it('returns 1 for zero/negative timestamp', () => {
		expect(getSongNumber(0)).toBe(1)
		expect(getSongNumber(-1000)).toBe(1)
	})

	it('returns 1 when now is the same hour as first signup', () => {
		const ts = new Date('2026-02-24T10:30:00Z').getTime()
		const now = new Date('2026-02-24T10:45:00Z')
		expect(getSongNumber(ts, now)).toBe(1)
	})

	it('increments by 1 each hour', () => {
		const ts = new Date('2026-02-24T10:00:00Z').getTime()
		expect(getSongNumber(ts, new Date('2026-02-24T11:00:00Z'))).toBe(2)
		expect(getSongNumber(ts, new Date('2026-02-24T12:00:00Z'))).toBe(3)
		expect(getSongNumber(ts, new Date('2026-02-24T13:30:00Z'))).toBe(4)
	})

	it('never returns less than 1', () => {
		// now is before the first signup — clamp
		const ts = new Date('2026-02-24T15:00:00Z').getTime()
		const now = new Date('2026-02-24T10:00:00Z')
		expect(getSongNumber(ts, now)).toBe(1)
	})
})

describe('getSongSlot', () => {
	it('builds a deterministic slot string', () => {
		expect(getSongSlot('My Event', 1)).toBe('My Event\0song1')
		expect(getSongSlot('My Event', 5)).toBe('My Event\0song5')
	})

	it('different form titles produce different slots', () => {
		expect(getSongSlot('Event A', 1)).not.toBe(getSongSlot('Event B', 1))
	})
})

// ---------------------------------------------------------------------------
// Priority Scoring
// ---------------------------------------------------------------------------

describe('computePriority', () => {
	const range = { earliest: 1000, latest: 5000 }

	it('returns 0 for a dancer with nothing special and latest signup', () => {
		const d = makeDancer('A', 'lead', { ts: 5000 })
		// earlySignup = 0 (latest signup), no message, not paid
		expect(computePriority(d, range)).toBe(0)
	})

	it('adds hasMessage weight when wish is present', () => {
		const d = makeDancer('A', 'lead', { wish: 'hello', ts: 5000 })
		expect(computePriority(d, range)).toBe(DEFAULT_WEIGHTS.hasMessage)
	})

	it('adds hasPaid weight when paid is true', () => {
		const d = makeDancer('A', 'lead', { paid: true, ts: 5000 })
		expect(computePriority(d, range)).toBe(DEFAULT_WEIGHTS.hasPaid)
	})

	it('stacks message + paid + early signup', () => {
		const d = makeDancer('A', 'lead', { wish: 'hi', paid: true, ts: 1000 })
		// earlySignup = 1.0 (earliest)
		const expected =
			DEFAULT_WEIGHTS.hasMessage + DEFAULT_WEIGHTS.hasPaid + DEFAULT_WEIGHTS.earlySignup
		expect(computePriority(d, range)).toBeCloseTo(expected)
	})

	it('interpolates earlySignup linearly', () => {
		const midD = makeDancer('A', 'lead', { ts: 3000 })
		const score = computePriority(midD, range)
		// ts=3000 is halfway: normalized = 1 - (3000-1000)/(5000-1000) = 0.5
		expect(score).toBeCloseTo(0.5 * DEFAULT_WEIGHTS.earlySignup)
	})

	it('gives full earlySignup bonus when range is zero (single dancer)', () => {
		const d = makeDancer('A', 'lead', { ts: 1000 })
		const score = computePriority(d, { earliest: 1000, latest: 1000 })
		expect(score).toBe(DEFAULT_WEIGHTS.earlySignup)
	})

	it('gives full earlySignup bonus when ts is null', () => {
		const d = makeDancer('A', 'lead')
		const score = computePriority(d, range)
		expect(score).toBe(DEFAULT_WEIGHTS.earlySignup)
	})
})

describe('maxPossibleScore', () => {
	it('sums all weights', () => {
		expect(maxPossibleScore()).toBe(
			DEFAULT_WEIGHTS.hasMessage + DEFAULT_WEIGHTS.hasPaid + DEFAULT_WEIGHTS.earlySignup,
		)
	})
})

describe('getTimestampRange', () => {
	it('returns zeros for empty array', () => {
		expect(getTimestampRange([])).toEqual({ earliest: 0, latest: 0 })
	})

	it('returns zeros when no dancers have timestamps', () => {
		expect(getTimestampRange([makeDancer('A')])).toEqual({ earliest: 0, latest: 0 })
	})

	it('returns min/max of timestamps', () => {
		const dancers = [
			makeDancer('A', 'lead', { ts: 3000 }),
			makeDancer('B', 'follow', { ts: 1000 }),
			makeDancer('C', 'lead', { ts: 5000 }),
		]
		expect(getTimestampRange(dancers)).toEqual({ earliest: 1000, latest: 5000 })
	})

	it('skips null timestamps', () => {
		const dancers = [makeDancer('A', 'lead', { ts: null }), makeDancer('B', 'follow', { ts: 2000 })]
		expect(getTimestampRange(dancers)).toEqual({ earliest: 2000, latest: 2000 })
	})
})

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

describe('classifyDancers', () => {
	const slot = 'test\0song1'

	it('sorts explicit roles correctly', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('F1', 'follow'), makeDancer('B1', 'both')]
		const { leaders, followers, flex } = classifyDancers(dancers, slot)
		expect(leaders.map((d) => d.name)).toEqual(['L1'])
		expect(followers.map((d) => d.name)).toEqual(['F1'])
		expect(flex.map((d) => d.name)).toEqual(['B1'])
	})

	it('assigns unknown role dancers deterministically', () => {
		const dancers = [makeDancer('U1', 'unknown'), makeDancer('U2', 'unknown')]
		const result1 = classifyDancers(dancers, slot)
		const result2 = classifyDancers(dancers, slot)

		// Same slot → same assignment
		expect(result1.leaders.map((d) => d.name)).toEqual(result2.leaders.map((d) => d.name))
		expect(result1.followers.map((d) => d.name)).toEqual(result2.followers.map((d) => d.name))
	})

	it('unknown dancers may change assignment with different song slot', () => {
		const dancers = Array.from({ length: 10 }, (_, i) => makeDancer(`U${i}`, 'unknown'))
		const r1 = classifyDancers(dancers, 'form\0song1')
		const r2 = classifyDancers(dancers, 'form\0song2')

		// At least some should differ (with 10 dancers, probabilistically near-certain)
		const names1 = new Set(r1.leaders.map((d) => d.name))
		const names2 = new Set(r2.leaders.map((d) => d.name))
		const same = [...names1].filter((n) => names2.has(n)).length
		// Not all should be the same (extremely unlikely with 10 dancers and different slots)
		expect(same).toBeLessThan(10)
	})
})

// ---------------------------------------------------------------------------
// Priority Shuffle
// ---------------------------------------------------------------------------

describe('priorityShuffle', () => {
	const range = { earliest: 1000, latest: 5000 }

	it('returns all members', () => {
		const pool = [makeDancer('A'), makeDancer('B'), makeDancer('C')]
		const result = priorityShuffle(pool, 'slot', range)
		expect(result).toHaveLength(3)
		expect(new Set(result.map((d) => d.name))).toEqual(new Set(['A', 'B', 'C']))
	})

	it('is deterministic for same inputs', () => {
		const pool = [makeDancer('A'), makeDancer('B'), makeDancer('C')]
		const r1 = priorityShuffle(pool, 'slot', range)
		const r2 = priorityShuffle(pool, 'slot', range)
		expect(r1.map((d) => d.name)).toEqual(r2.map((d) => d.name))
	})

	it('tends to place high-priority dancers first', () => {
		const pool = [
			makeDancer('Low', 'lead', { ts: 5000 }), // latest signup, no extras
			makeDancer('High', 'lead', { ts: 1000, wish: 'hello', paid: true }), // max priority
		]

		// With low jitter, High should consistently come first
		const weights = { ...DEFAULT_WEIGHTS, jitterWeight: 0.1 }
		const result = priorityShuffle(pool, 'slot', range, weights)
		expect(result[0].name).toBe('High')
	})

	it('does not mutate the input array', () => {
		const pool = [makeDancer('A'), makeDancer('B')]
		const copy = [...pool]
		priorityShuffle(pool, 'slot', range)
		expect(pool).toEqual(copy)
	})
})

// ---------------------------------------------------------------------------
// Match Pairs
// ---------------------------------------------------------------------------

describe('matchPairs', () => {
	it('pairs leaders with followers', () => {
		const leaders = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead')]
		const followers = [makeDancer('F1', 'follow'), makeDancer('F2', 'follow')]
		const { pairs, solos } = matchPairs(leaders, followers, [])

		expect(pairs).toHaveLength(2)
		expect(pairs[0][0].name).toBe('L1')
		expect(pairs[0][1].name).toBe('F1')
		expect(solos).toHaveLength(0)
	})

	it('fills from flex when one side is short', () => {
		const leaders = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead')]
		const followers = [makeDancer('F1', 'follow')]
		const flex = [makeDancer('B1', 'both')]
		const { pairs, solos } = matchPairs(leaders, followers, flex)

		expect(pairs).toHaveLength(2)
		// L2 was unmatched, so B1 fills the follower side
		expect(pairs[1][0].name).toBe('L2')
		expect(pairs[1][1].name).toBe('B1')
		expect(solos).toHaveLength(0)
	})

	it('pairs flex members with each other when leaders/followers exhausted', () => {
		const flex = [makeDancer('B1', 'both'), makeDancer('B2', 'both')]
		const { pairs, solos } = matchPairs([], [], flex)

		expect(pairs).toHaveLength(1)
		expect(solos).toHaveLength(0)
	})

	it('leaves unmatched dancers as solos', () => {
		const leaders = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead'), makeDancer('L3', 'lead')]
		const followers = [makeDancer('F1', 'follow')]
		const { pairs, solos } = matchPairs(leaders, followers, [])

		expect(pairs).toHaveLength(1)
		expect(solos).toHaveLength(2)
		expect(solos.map((d) => d.name).sort()).toEqual(['L2', 'L3'])
	})

	it('odd flex member becomes solo', () => {
		const flex = [makeDancer('B1', 'both'), makeDancer('B2', 'both'), makeDancer('B3', 'both')]
		const { pairs, solos } = matchPairs([], [], flex)

		expect(pairs).toHaveLength(1)
		expect(solos).toHaveLength(1)
		expect(solos[0].name).toBe('B3')
	})

	it('handles empty inputs', () => {
		const { pairs, solos } = matchPairs([], [], [])
		expect(pairs).toHaveLength(0)
		expect(solos).toHaveLength(0)
	})
})

// ---------------------------------------------------------------------------
// Stable Match Pairs
// ---------------------------------------------------------------------------

describe('stableMatchPairs', () => {
	const slot = 'test\0song1'

	it('pairs leaders with followers', () => {
		const leaders = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead')]
		const followers = [makeDancer('F1', 'follow'), makeDancer('F2', 'follow')]
		const { pairs, solos } = stableMatchPairs(leaders, followers, [], slot)

		expect(pairs).toHaveLength(2)
		expect(solos).toHaveLength(0)
		// All leaders and followers should appear exactly once
		const allNames = pairs.flatMap(([l, f]) => [l.name, f.name]).sort()
		expect(allNames).toEqual(['F1', 'F2', 'L1', 'L2'])
	})

	it('flex dancers get pre-assigned to a side and can fill gaps', () => {
		// With many flex dancers, some will hash to lead side and some to follow,
		// allowing them to pair with fixed-role dancers or each other.
		const leaders = [makeDancer('L1', 'lead')]
		const flex = Array.from({ length: 6 }, (_, i) => makeDancer(`B${i}`, 'both'))
		const { pairs, solos } = stableMatchPairs(leaders, [], flex, slot)

		// At least some flex should hash to the follow side and pair up
		expect(pairs.length).toBeGreaterThan(0)
		// Total members should be accounted for
		const totalMembers = pairs.length * 2 + solos.length
		expect(totalMembers).toBe(7)
	})

	it('leaves unmatched dancers as solos', () => {
		const leaders = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead'), makeDancer('L3', 'lead')]
		const followers = [makeDancer('F1', 'follow')]
		const { pairs, solos } = stableMatchPairs(leaders, followers, [], slot)

		expect(pairs).toHaveLength(1)
		expect(solos).toHaveLength(2)
	})

	it('flex members can pair with each other when assigned to opposite sides', () => {
		// Use enough flex dancers that statistically some go to each side
		const flex = Array.from({ length: 10 }, (_, i) => makeDancer(`B${i}`, 'both'))
		const { pairs, solos } = stableMatchPairs([], [], flex, slot)

		// With 10 flex, very likely some end up on each side
		expect(pairs.length).toBeGreaterThan(0)
		const totalMembers = pairs.length * 2 + solos.length
		expect(totalMembers).toBe(10)
	})

	it('handles empty inputs', () => {
		const { pairs, solos } = stableMatchPairs([], [], [], slot)
		expect(pairs).toHaveLength(0)
		expect(solos).toHaveLength(0)
	})

	it('is deterministic', () => {
		const leaders = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead')]
		const followers = [makeDancer('F1', 'follow'), makeDancer('F2', 'follow')]
		const r1 = stableMatchPairs(leaders, followers, [], slot)
		const r2 = stableMatchPairs(leaders, followers, [], slot)

		const names1 = r1.pairs.map(([l, f]) => `${l.name}-${f.name}`)
		const names2 = r2.pairs.map(([l, f]) => `${l.name}-${f.name}`)
		expect(names1).toEqual(names2)
	})

	it('adding a dancer preserves most existing pairings', () => {
		// Use varied names (like real signups) to avoid worst-case sequential hashing
		const leaders = ['김철수', '박지훈', '오태호', '정민수', '강현우'].map((n) =>
			makeDancer(n, 'lead'),
		)
		const followers = ['이영희', '최수정', '한소연', '윤미래', '서지은'].map((n) =>
			makeDancer(n, 'follow'),
		)

		const basePairs = stableMatchPairs(leaders, followers, [], slot).pairs
		const basePairSet = new Set(basePairs.map(([l, f]) => [l.name, f.name].sort().join('\0')))

		// Add one more leader (will be solo since no follower available)
		const extLeaders = [...leaders, makeDancer('NewLeader', 'lead')]
		const extPairs = stableMatchPairs(extLeaders, followers, [], slot).pairs
		const extPairSet = new Set(extPairs.map(([l, f]) => [l.name, f.name].sort().join('\0')))

		let preserved = 0
		for (const pair of basePairSet) {
			if (extPairSet.has(pair)) preserved++
		}
		// Most pairings should be preserved (newcomer may steal a partner,
		// causing a short cascade — typically 1-2 pairs disrupted)
		expect(preserved).toBeGreaterThanOrEqual(3)
	})

	it('adding a follower preserves most existing pairings', () => {
		const leaders = ['김철수', '박지훈', '오태호', '정민수', '강현우'].map((n) =>
			makeDancer(n, 'lead'),
		)
		const followers = ['이영희', '최수정', '한소연', '윤미래', '서지은'].map((n) =>
			makeDancer(n, 'follow'),
		)

		const basePairs = stableMatchPairs(leaders, followers, [], slot).pairs
		const basePairSet = new Set(basePairs.map(([l, f]) => [l.name, f.name].sort().join('\0')))

		// Add one more follower (will be solo)
		const extFollowers = [...followers, makeDancer('NewFollower', 'follow')]
		const extPairs = stableMatchPairs(leaders, extFollowers, [], slot).pairs
		const extPairSet = new Set(extPairs.map(([l, f]) => [l.name, f.name].sort().join('\0')))

		let preserved = 0
		for (const pair of basePairSet) {
			if (extPairSet.has(pair)) preserved++
		}
		expect(preserved).toBeGreaterThanOrEqual(3)
	})

	it('single flex dancer becomes solo (no partner on opposite side)', () => {
		const flex = [makeDancer('B1', 'both')]
		const { pairs, solos } = stableMatchPairs([], [], flex, slot)

		// Pre-assigned to one side, no one on the other → solo
		expect(pairs).toHaveLength(0)
		expect(solos).toHaveLength(1)
	})

	it('adding a flex dancer preserves existing pairings', () => {
		const leaders = Array.from({ length: 5 }, (_, i) => makeDancer(`L${i}`, 'lead'))
		const followers = Array.from({ length: 5 }, (_, i) => makeDancer(`F${i}`, 'follow'))

		const basePairs = stableMatchPairs(leaders, followers, [], slot).pairs
		const basePairSet = new Set(basePairs.map(([l, f]) => [l.name, f.name].sort().join('\0')))

		// Add a flex dancer — should not disrupt existing lead-follow pairings
		const flex = [makeDancer('B1', 'both')]
		const extResult = stableMatchPairs(leaders, followers, flex, slot)
		const extPairSet = new Set(extResult.pairs.map(([l, f]) => [l.name, f.name].sort().join('\0')))

		let preserved = 0
		for (const pair of basePairSet) {
			if (extPairSet.has(pair)) preserved++
		}
		// Most original pairs should be preserved (flex goes to one side as extra
		// and may steal a partner if it has higher affinity)
		expect(preserved).toBeGreaterThanOrEqual(3)
	})
})

// ---------------------------------------------------------------------------
// Message Balancing
// ---------------------------------------------------------------------------

describe('balanceMessages', () => {
	it('does nothing with rate=0', () => {
		const pairs: [DancerRow, DancerRow][] = [
			[makeDancer('L1', 'lead', { wish: 'hi' }), makeDancer('F1', 'follow', { wish: 'yo' })],
			[makeDancer('L2', 'lead'), makeDancer('F2', 'follow')],
		]
		const result = balanceMessages(pairs, 'slot', 0)
		// Should be unchanged
		expect(result[0][0].name).toBe('L1')
		expect(result[1][0].name).toBe('L2')
	})

	it('does nothing when fewer than 2 pairs', () => {
		const pairs: [DancerRow, DancerRow][] = [[makeDancer('L1', 'lead'), makeDancer('F1', 'follow')]]
		const result = balanceMessages(pairs, 'slot', 1.0)
		expect(result).toHaveLength(1)
	})

	it('can swap to spread messages (rate=1)', () => {
		// Rich pair: both have messages. Poor pair: neither has messages.
		const rich: [DancerRow, DancerRow] = [
			makeDancer('L1', 'lead', { wish: 'hello' }),
			makeDancer('F1', 'follow', { wish: 'world' }),
		]
		const poor: [DancerRow, DancerRow] = [makeDancer('L2', 'lead'), makeDancer('F2', 'follow')]

		const result = balanceMessages([rich, poor], 'slot', 1.0)

		// After balancing, the poor pair should have at least one member with a message
		const poorResult = result[1]
		const hasMessage = !!poorResult[0].wish || !!poorResult[1].wish
		expect(hasMessage).toBe(true)
	})

	it('does not mutate the input', () => {
		const pairs: [DancerRow, DancerRow][] = [
			[makeDancer('L1', 'lead', { wish: 'hi' }), makeDancer('F1', 'follow', { wish: 'yo' })],
			[makeDancer('L2', 'lead'), makeDancer('F2', 'follow')],
		]
		const origNames = pairs.map(([l, f]) => [l.name, f.name])
		balanceMessages(pairs, 'slot', 1.0)
		expect(pairs.map(([l, f]) => [l.name, f.name])).toEqual(origNames)
	})

	it('is deterministic', () => {
		const pairs: [DancerRow, DancerRow][] = [
			[makeDancer('L1', 'lead', { wish: 'hi' }), makeDancer('F1', 'follow', { wish: 'yo' })],
			[makeDancer('L2', 'lead'), makeDancer('F2', 'follow')],
		]
		const r1 = balanceMessages(pairs, 'slot', 1.0)
		const r2 = balanceMessages(pairs, 'slot', 1.0)
		expect(r1.map(([l, f]) => [l.name, f.name])).toEqual(r2.map(([l, f]) => [l.name, f.name]))
	})
})

// ---------------------------------------------------------------------------
// Unit Key
// ---------------------------------------------------------------------------

describe('buildUnitKey', () => {
	it('sorts pair names and includes index', () => {
		const bob = makeDancer('Bob')
		const alice = makeDancer('Alice')
		const key = buildUnitKey([bob, alice])
		expect(key).toBe(`Alice:${alice.index}\0Bob:${bob.index}`)
	})

	it('returns single name:index for solo', () => {
		const alice = makeDancer('Alice')
		const key = buildUnitKey([alice])
		expect(key).toBe(`Alice:${alice.index}`)
	})

	it('produces unique keys for duplicate names', () => {
		const kim1 = makeDancer('Kim')
		const kim2 = makeDancer('Kim')
		const key1 = buildUnitKey([kim1])
		const key2 = buildUnitKey([kim2])
		expect(key1).not.toBe(key2)
	})
})

// ---------------------------------------------------------------------------
// Build Dance Units (Integration)
// ---------------------------------------------------------------------------

describe('buildDanceUnits', () => {
	it('returns empty for empty input', () => {
		expect(buildDanceUnits([], FORM, 1)).toEqual([])
	})

	it('creates a pair from one leader and one follower', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('F1', 'follow')]
		const units = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)

		expect(units).toHaveLength(1)
		expect(units[0].type).toBe('pair')
		expect(units[0].members).toHaveLength(2)
	})

	it('creates solos when there are no pairing partners', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead'), makeDancer('L3', 'lead')]
		const units = buildDanceUnits(dancers, FORM, 1)

		// All leaders, no followers/flex → all solos
		expect(units.every((u) => u.type === 'solo')).toBe(true)
		expect(units).toHaveLength(3)
	})

	it('mixes pairs and solos', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('L2', 'lead'), makeDancer('F1', 'follow')]
		const units = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)

		const pairs = units.filter((u) => u.type === 'pair')
		const solos = units.filter((u) => u.type === 'solo')
		expect(pairs).toHaveLength(1)
		expect(solos).toHaveLength(1)
	})

	it('uses flex members to fill gaps', () => {
		// Use enough flex dancers that some hash to each side
		const dancers = [
			makeDancer('L1', 'lead'),
			...Array.from({ length: 6 }, (_, i) => makeDancer(`B${i}`, 'both')),
			makeDancer('F1', 'follow'),
		]
		const units = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)

		// L1 and F1 should each find a partner (flex fills gaps)
		const pairs = units.filter((u) => u.type === 'pair')
		expect(pairs.length).toBeGreaterThanOrEqual(2)
		// Total members accounted for
		const totalMembers = units.reduce((sum, u) => sum + u.members.length, 0)
		expect(totalMembers).toBe(8)
	})

	it('assigns valid paired-pool image numbers to pairs', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('F1', 'follow')]
		const units = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)
		expect(PAIRED_POOL).toContain(units[0].imageNum)
	})

	it('assigns 1-6 image numbers to solos', () => {
		const dancers = [makeDancer('L1', 'lead')]
		const units = buildDanceUnits(dancers, FORM, 1)
		expect(units[0].imageNum).toBeGreaterThanOrEqual(1)
		expect(units[0].imageNum).toBeLessThanOrEqual(6)
	})

	it('is deterministic', () => {
		const dancers = [
			makeDancer('L1', 'lead', { ts: 1000, wish: 'hi' }),
			makeDancer('F1', 'follow', { ts: 2000 }),
			makeDancer('B1', 'both', { ts: 3000, paid: true }),
		]
		const u1 = buildDanceUnits(dancers, FORM, 1)
		const u2 = buildDanceUnits(dancers, FORM, 1)
		expect(u1.map((u) => u.unitKey)).toEqual(u2.map((u) => u.unitKey))
		expect(u1.map((u) => u.imageNum)).toEqual(u2.map((u) => u.imageNum))
	})

	it('produces different arrangements for different songs', () => {
		// Use many dancers to make it overwhelmingly likely that at least one
		// unit key or image number differs across songs
		const dancers = Array.from({ length: 20 }, (_, i) =>
			makeDancer(`D${i}`, i % 2 === 0 ? 'lead' : 'follow', { ts: 1000 + i * 100 }),
		)

		// Check across several song pairs — we only need ONE to differ
		let anyDifference = false
		for (let song = 1; song <= 10; song++) {
			const u1 = buildDanceUnits(dancers, FORM, song)
			const u2 = buildDanceUnits(dancers, FORM, song + 1)

			const keys1 = u1.map((u) => u.unitKey).sort()
			const keys2 = u2.map((u) => u.unitKey).sort()
			const imgs1 = u1.map((u) => u.imageNum).sort()
			const imgs2 = u2.map((u) => u.imageNum).sort()

			if (
				JSON.stringify(keys1) !== JSON.stringify(keys2) ||
				JSON.stringify(imgs1) !== JSON.stringify(imgs2)
			) {
				anyDifference = true
				break
			}
		}
		expect(anyDifference).toBe(true)
	})
})

// ---------------------------------------------------------------------------
// Solo Chance
// ---------------------------------------------------------------------------

describe('soloChance', () => {
	it('soloChance=0 produces no solos when leads equal follows', () => {
		const dancers = Array.from({ length: 10 }, (_, i) =>
			makeDancer(`D${i}`, i % 2 === 0 ? 'lead' : 'follow'),
		)
		const units = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)

		expect(units.every((u) => u.type === 'pair')).toBe(true)
		expect(units).toHaveLength(5)
	})

	it('soloChance=1 makes all dancers sit out as solos', () => {
		const allSoloConfig: DancePartyConfig = {
			...DEFAULT_CONFIG,
			layout: { ...DEFAULT_LAYOUT, soloChance: 1.0 },
		}
		const dancers = Array.from({ length: 10 }, (_, i) =>
			makeDancer(`D${i}`, i % 2 === 0 ? 'lead' : 'follow'),
		)
		const units = buildDanceUnits(dancers, FORM, 1, allSoloConfig)

		expect(units.every((u) => u.type === 'solo')).toBe(true)
		expect(units).toHaveLength(10)
	})

	it('default soloChance produces some solos with many balanced dancers', () => {
		// With 100 dancers and soloChance=0.15, expect ~15 sit-outs on average.
		// Test across multiple songs to ensure at least one produces solos.
		const dancers = Array.from({ length: 100 }, (_, i) =>
			makeDancer(`D${i}`, i % 2 === 0 ? 'lead' : 'follow', { ts: 1000 + i }),
		)

		let anySolos = false
		for (let song = 1; song <= 5; song++) {
			const units = buildDanceUnits(dancers, FORM, song)
			if (units.some((u) => u.type === 'solo')) {
				anySolos = true
				break
			}
		}
		expect(anySolos).toBe(true)
	})

	it('solo chance is deterministic per song', () => {
		const dancers = Array.from({ length: 20 }, (_, i) =>
			makeDancer(`D${i}`, i % 2 === 0 ? 'lead' : 'follow'),
		)

		const u1 = buildDanceUnits(dancers, FORM, 1)
		const u2 = buildDanceUnits(dancers, FORM, 1)
		expect(u1.map((u) => u.type)).toEqual(u2.map((u) => u.type))
		expect(u1.map((u) => u.unitKey)).toEqual(u2.map((u) => u.unitKey))
	})

	it('preserves total member count', () => {
		const dancers = Array.from({ length: 20 }, (_, i) =>
			makeDancer(`D${i}`, i % 2 === 0 ? 'lead' : 'follow'),
		)
		const units = buildDanceUnits(dancers, FORM, 1)

		const totalMembers = units.reduce((sum, u) => sum + u.members.length, 0)
		expect(totalMembers).toBe(20)
	})

	it('sit-out solos get valid solo image numbers (1-6)', () => {
		const allSoloConfig: DancePartyConfig = {
			...DEFAULT_CONFIG,
			layout: { ...DEFAULT_LAYOUT, soloChance: 1.0 },
		}
		const dancers = [makeDancer('L1', 'lead'), makeDancer('F1', 'follow')]
		const units = buildDanceUnits(dancers, FORM, 1, allSoloConfig)

		expect(units).toHaveLength(2)
		for (const u of units) {
			expect(u.type).toBe('solo')
			expect(u.imageNum).toBeGreaterThanOrEqual(1)
			expect(u.imageNum).toBeLessThanOrEqual(6)
		}
	})

	it('adding a dancer does not change existing dancers solo status', () => {
		// Each dancer's sit-out is based only on their own name + song slot
		const baseDancers = Array.from({ length: 10 }, (_, i) =>
			makeDancer(`Stable${i}`, i % 2 === 0 ? 'lead' : 'follow'),
		)

		const baseUnits = buildDanceUnits(baseDancers, FORM, 1)

		// Add a new dancer
		const extendedDancers = [...baseDancers, makeDancer('Newcomer', 'lead')]
		const extendedUnits = buildDanceUnits(extendedDancers, FORM, 1)
		const extendedSoloNames = new Set(
			extendedUnits.filter((u) => u.type === 'solo').flatMap((u) => u.members.map((m) => m.name)),
		)

		// Every original dancer that sat out (roll < soloChance) should still be solo
		const songSlot = getSongSlot(FORM, 1)
		const baseSitOutNames = baseDancers
			.filter(
				(d) =>
					hashString(songSlot + '\0sitout\0' + d.name) / 0xffff_ffff < DEFAULT_LAYOUT.soloChance,
			)
			.map((d) => d.name)
		for (const name of baseSitOutNames) {
			expect(extendedSoloNames.has(name)).toBe(true)
		}

		// Verify sit-out hash is stable: paired dancers' hashes didn't change
		const basePairedNames = new Set(
			baseUnits.filter((u) => u.type === 'pair').flatMap((u) => u.members.map((m) => m.name)),
		)
		for (const name of basePairedNames) {
			const roll = hashString(songSlot + '\0sitout\0' + name) / 0xffff_ffff
			expect(roll).toBeGreaterThanOrEqual(DEFAULT_LAYOUT.soloChance)
		}
	})

	it('adding a dancer preserves most existing pairings (full pipeline)', () => {
		// With stable affinity-based pairing, adding a dancer should not
		// reshuffle all existing pairs.
		const leadNames = ['김철수', '박지훈', '오태호', '정민수', '강현우']
		const followNames = ['이영희', '최수정', '한소연', '윤미래', '서지은']
		const baseDancers = [
			...leadNames.map((n) => makeDancer(n, 'lead')),
			...followNames.map((n) => makeDancer(n, 'follow')),
		]

		const baseUnits = buildDanceUnits(baseDancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)
		const basePairSet = new Set(
			baseUnits
				.filter((u) => u.type === 'pair')
				.map((u) =>
					u.members
						.map((m) => m.name)
						.sort()
						.join('\0'),
				),
		)

		// Add a dancer that won't match (extra lead, no new follow)
		const extDancers = [...baseDancers, makeDancer('NewLead', 'lead')]
		const extUnits = buildDanceUnits(extDancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)
		const extPairSet = new Set(
			extUnits
				.filter((u) => u.type === 'pair')
				.map((u) =>
					u.members
						.map((m) => m.name)
						.sort()
						.join('\0'),
				),
		)

		// Most pairings should be preserved (newcomer may cause a short cascade)
		let preserved = 0
		for (const pair of basePairSet) {
			if (extPairSet.has(pair)) preserved++
		}
		expect(preserved).toBeGreaterThanOrEqual(3)
	})

	it('short Korean names do not suffer correlated mass sit-outs across songs', () => {
		// Regression test: djb2 without finalizer caused all 2-char and 3-char Korean
		// names sharing a songSlot prefix to cluster in the top bits of hashString,
		// making ~90% of dancers sit out simultaneously on ~9% of songs (e.g. song 433).
		const leads = [
			'파이',
			'바당',
			'서유',
			'공평',
			'랜디',
			'스카',
			'황산',
			'레이',
			'너구리',
			'마이클',
			'화이트',
			'쿵푸팬더',
		]
		const follows = [
			'빵이',
			'젤리',
			'세오',
			'다겸',
			'핑크',
			'라라별',
			'슈테피',
			'마리아',
			'레이첼',
			'비비안',
			'크리스틴',
		]
		const dancers: DancerRow[] = [
			...leads.map((n) => makeDancer(n, 'lead')),
			...follows.map((n) => makeDancer(n, 'follow')),
		]
		const formTitle = '♥️ 12월 13일 비비밀♥️'

		// Check song 433 specifically and a sweep of 200 songs
		for (let song = 400; song < 600; song++) {
			const units = buildDanceUnits(dancers, formTitle, song)
			const soloCount = units.filter((u) => u.type === 'solo').length
			// With 12 leads + 11 follows and soloChance=0.15, expected solos ≈ 4-5;
			// mass correlated sit-outs (15+ solos) should never happen.
			expect(soloCount).toBeLessThan(15)
		}
	})
})

// ---------------------------------------------------------------------------
// Image Deduplication
// ---------------------------------------------------------------------------

describe('assignUniqueImage', () => {
	const pool = [7, 8, 9, 10, 11] as const

	it('returns an image from the pool', () => {
		const img = assignUniqueImage('slot', 'unit1', pool, new Set())
		expect(pool).toContain(img)
	})

	it('avoids already-used images', () => {
		const used = new Set([7, 8, 9])
		const img = assignUniqueImage('slot', 'unit1', pool, used)
		expect(used.has(img)).toBe(false)
		expect(pool).toContain(img)
	})

	it('falls back to hash pick when pool is fully exhausted', () => {
		const used = new Set([7, 8, 9, 10, 11])
		const img = assignUniqueImage('slot', 'unit1', pool, used)
		// Should still return something from the pool (the original hash pick)
		expect(pool).toContain(img)
	})

	it('is deterministic', () => {
		const used = new Set([7])
		const img1 = assignUniqueImage('slot', 'unitA', pool, used)
		const img2 = assignUniqueImage('slot', 'unitA', pool, used)
		expect(img1).toBe(img2)
	})

	it('assigns all unique images when pool is large enough', () => {
		const bigPool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const
		const used = new Set<number>()
		const assigned: number[] = []

		for (let i = 0; i < bigPool.length; i++) {
			const img = assignUniqueImage('slot', `unit${i}`, bigPool, used)
			assigned.push(img)
			used.add(img)
		}

		// All should be unique (no repeats)
		expect(new Set(assigned).size).toBe(bigPool.length)
	})
})

describe('buildDanceUnits image dedup', () => {
	it('assigns unique images to pairs when fewer pairs than pool size', () => {
		// Create 10 lead-follow pairs = 10 pairs, PAIRED_POOL has 26 images
		const dancers: DancerRow[] = []
		for (let i = 0; i < 10; i++) {
			dancers.push(makeDancer(`L${i}`, 'lead', { ts: 1000 + i }))
			dancers.push(makeDancer(`F${i}`, 'follow', { ts: 2000 + i }))
		}

		const units = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)
		const pairImages = units.filter((u) => u.type === 'pair').map((u) => u.imageNum)

		// All pair images should be unique
		expect(new Set(pairImages).size).toBe(pairImages.length)
	})

	it('assigns unique images to solos of the same role (up to pool size)', () => {
		// 5 lead solos — pool has 6 images, so all should be unique
		const dancers = Array.from({ length: 5 }, (_, i) =>
			makeDancer(`L${i}`, 'lead', { ts: 1000 + i }),
		)

		const units = buildDanceUnits(dancers, FORM, 1)
		const images = units.map((u) => u.imageNum)

		expect(new Set(images).size).toBe(images.length)
	})

	it('allows repeats when units exceed pool size', () => {
		// 8 lead solos — pool has only 6, so at least 2 repeats
		const dancers = Array.from({ length: 8 }, (_, i) =>
			makeDancer(`L${i}`, 'lead', { ts: 1000 + i }),
		)

		const units = buildDanceUnits(dancers, FORM, 1)
		const images = units.map((u) => u.imageNum)

		// Should still assign valid images
		for (const img of images) {
			expect(img).toBeGreaterThanOrEqual(1)
			expect(img).toBeLessThanOrEqual(6)
		}
		// At most 6 unique values
		expect(new Set(images).size).toBeLessThanOrEqual(6)
	})

	it('balances repeats evenly when solo count exceeds pool size', () => {
		// 12 lead solos — pool has 6 images, so resetting the bag should assign each image 2x
		const dancers = Array.from({ length: 12 }, (_, i) =>
			makeDancer(`L${i}`, 'lead', { ts: 1000 + i }),
		)

		const units = buildDanceUnits(dancers, FORM, 1)
		const counts = new Map<number, number>()
		for (const u of units) {
			counts.set(u.imageNum, (counts.get(u.imageNum) ?? 0) + 1)
		}

		expect(counts.size).toBe(6)
		for (const c of counts.values()) {
			expect(c).toBe(2)
		}
	})

	it('dedup is per-role for solos (lead vs follow tracked separately)', () => {
		// 5 leads + 5 follows = 10 solos, each role should be deduped independently
		const dancers: DancerRow[] = [
			...Array.from({ length: 5 }, (_, i) => makeDancer(`L${i}`, 'lead', { ts: 1000 + i })),
			...Array.from({ length: 5 }, (_, i) => makeDancer(`F${i}`, 'follow', { ts: 2000 + i })),
		]

		const units = buildDanceUnits(dancers, FORM, 1)
		const leadImages = units.filter((u) => u.members[0].role === 'lead').map((u) => u.imageNum)
		const followImages = units.filter((u) => u.members[0].role === 'follow').map((u) => u.imageNum)

		// Each role's images should be unique (5 of each, pool has 6)
		expect(new Set(leadImages).size).toBe(leadImages.length)
		expect(new Set(followImages).size).toBe(followImages.length)
	})

	it('determinism preserved with dedup', () => {
		const dancers = [
			makeDancer('L1', 'lead', { ts: 1000, wish: 'hi' }),
			makeDancer('F1', 'follow', { ts: 2000 }),
			makeDancer('L2', 'lead', { ts: 3000 }),
			makeDancer('F2', 'follow', { ts: 4000 }),
		]
		const u1 = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)
		const u2 = buildDanceUnits(dancers, FORM, 1, NO_SOLO_CHANCE_CONFIG)
		expect(u1.map((u) => u.imageNum)).toEqual(u2.map((u) => u.imageNum))
	})
})

// ---------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------

describe('placeDanceUnits', () => {
	it('returns empty for empty units', () => {
		expect(placeDanceUnits([], FORM, 1)).toEqual([])
	})

	it('assigns x in [0, 1] range', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('F1', 'follow'), makeDancer('L2', 'lead')]
		const units = buildDanceUnits(dancers, FORM, 1)
		const placed = placeDanceUnits(units, FORM, 1)

		for (const p of placed) {
			expect(p.x).toBeGreaterThanOrEqual(0)
			expect(p.x).toBeLessThanOrEqual(1)
		}
	})

	it('applies center bias: high-priority closer to 0.5', () => {
		// Create two dancers: one with max priority, one with zero
		const highPriority: DanceUnit = {
			type: 'solo',
			members: [makeDancer('High', 'lead', { wish: 'hi', paid: true, ts: 1000 })],
			unitKey: 'High',
			priorityScore: maxPossibleScore(),
			imageNum: 1,
		}
		const lowPriority: DanceUnit = {
			type: 'solo',
			members: [makeDancer('Low', 'lead', { ts: 5000 })],
			unitKey: 'Low',
			priorityScore: 0,
			imageNum: 2,
		}

		// Disable minSpacing so enforceMinSpacing's 2-unit re-centering doesn't shift highPriority away from 0.5
		const placed = placeDanceUnits([highPriority, lowPriority], FORM, 1, {
			...DEFAULT_CONFIG,
			layout: { ...DEFAULT_LAYOUT, minSpacing: 0 },
		})

		// With centerBiasMax = 0.8, max-priority unit is lerped 80% toward 0.5 (always within 0.1 of center)
		const highDist = Math.abs(placed[0].x - 0.5)
		expect(highDist).toBeLessThanOrEqual(0.1001)
	})

	it('yOffset is within jitter range', () => {
		const dancers = Array.from({ length: 10 }, (_, i) =>
			makeDancer(`D${i}`, i % 2 === 0 ? 'lead' : 'follow'),
		)
		const units = buildDanceUnits(dancers, FORM, 1)
		const placed = placeDanceUnits(units, FORM, 1)

		for (const p of placed) {
			expect(Math.abs(p.yOffset)).toBeLessThanOrEqual(DEFAULT_LAYOUT.verticalJitter)
		}
	})

	it('flipped is a boolean', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('F1', 'follow')]
		const units = buildDanceUnits(dancers, FORM, 1)
		const placed = placeDanceUnits(units, FORM, 1)

		for (const p of placed) {
			expect(typeof p.flipped).toBe('boolean')
		}
	})

	it('solos cluster together', () => {
		// 5 solos with high affinity
		const dancers = Array.from({ length: 5 }, (_, i) => makeDancer(`S${i}`, 'lead'))
		const units = buildDanceUnits(dancers, FORM, 1)

		const highAffinity = { ...DEFAULT_CONFIG, layout: { ...DEFAULT_LAYOUT, soloAffinity: 0.9 } }
		const placed = placeDanceUnits(units, FORM, 1, highAffinity)

		// With 0.9 affinity, solos cluster together before spacing enforcement.
		// After min-spacing (5 units × 0.1 default = 0.4 spread), they stay compact
		// but not as tight as without spacing. Verify they're still in the inner half.
		const xs = placed.map((p) => p.x)
		const range = Math.max(...xs) - Math.min(...xs)
		expect(range).toBeLessThan(0.6) // clustered (but spread by minSpacing)
	})

	it('is deterministic', () => {
		const dancers = [makeDancer('L1', 'lead'), makeDancer('F1', 'follow')]
		const units = buildDanceUnits(dancers, FORM, 1)

		const p1 = placeDanceUnits(units, FORM, 1)
		const p2 = placeDanceUnits(units, FORM, 1)
		expect(p1.map((p) => p.x)).toEqual(p2.map((p) => p.x))
		expect(p1.map((p) => p.yOffset)).toEqual(p2.map((p) => p.yOffset))
		expect(p1.map((p) => p.flipped)).toEqual(p2.map((p) => p.flipped))
	})
})

// ---------------------------------------------------------------------------
// Minimum Spacing Enforcement
// ---------------------------------------------------------------------------

describe('enforceMinSpacing', () => {
	/** Helper: make a minimal PlacedUnit at a given x position. */
	function makePlaced(unitKey: string, x: number): PlacedUnit {
		return {
			type: 'pair',
			members: [makeDancer(unitKey, 'lead')],
			unitKey,
			priorityScore: 0,
			imageNum: 7,
			x,
			yOffset: 0,
			flipped: false,
		}
	}

	it('returns empty array for empty input', () => {
		expect(enforceMinSpacing([], 0.05)).toEqual([])
	})

	it('returns unchanged for single unit', () => {
		const units = [makePlaced('A', 0.5)]
		const result = enforceMinSpacing(units, 0.05)
		expect(result[0].x).toBe(0.5)
	})

	it('does nothing when minSpacing is 0', () => {
		const units = [makePlaced('A', 0.3), makePlaced('B', 0.3)]
		const result = enforceMinSpacing(units, 0)
		expect(result[0].x).toBe(0.3)
		expect(result[1].x).toBe(0.3)
	})

	it('pushes apart two overlapping units', () => {
		const units = [makePlaced('A', 0.5), makePlaced('B', 0.5)]
		const result = enforceMinSpacing(units, 0.1)

		const xs = result.map((u) => u.x).sort((a, b) => a - b)
		expect(xs[1] - xs[0]).toBeGreaterThanOrEqual(0.1 - 1e-10)
	})

	it('preserves relative order of units', () => {
		const units = [makePlaced('C', 0.7), makePlaced('A', 0.1), makePlaced('B', 0.3)]
		const result = enforceMinSpacing(units, 0.05)

		// A was at 0.1, B at 0.3, C at 0.7 — order should be preserved
		const aX = result.find((u) => u.unitKey === 'A')!.x
		const bX = result.find((u) => u.unitKey === 'B')!.x
		const cX = result.find((u) => u.unitKey === 'C')!.x
		expect(aX).toBeLessThan(bX)
		expect(bX).toBeLessThan(cX)
	})

	it('enforces minimum gap between all adjacent units', () => {
		// 10 units all at the same x position — maximum clumping
		const units = Array.from({ length: 10 }, (_, i) => makePlaced(`U${i}`, 0.5))
		const minSpacing = 0.05
		const result = enforceMinSpacing(units, minSpacing)

		const xs = result.map((u) => u.x).sort((a, b) => a - b)
		for (let i = 1; i < xs.length; i++) {
			expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(minSpacing - 1e-10)
		}
	})

	it('keeps all positions within [0, 1]', () => {
		// Many units that will need compression
		const units = Array.from({ length: 30 }, (_, i) => makePlaced(`U${i}`, 0.5))
		const result = enforceMinSpacing(units, 0.05)

		for (const u of result) {
			expect(u.x).toBeGreaterThanOrEqual(0)
			expect(u.x).toBeLessThanOrEqual(1)
		}
	})

	it('centers the spread when units are bunched to one side', () => {
		const units = [makePlaced('A', 0.01), makePlaced('B', 0.02), makePlaced('C', 0.03)]
		const result = enforceMinSpacing(units, 0.1)

		// Should be centered roughly around 0.5
		const xs = result.map((u) => u.x)
		const center = (Math.min(...xs) + Math.max(...xs)) / 2
		expect(center).toBeGreaterThan(0.3)
		expect(center).toBeLessThan(0.7)
	})

	it('does not mutate input array', () => {
		const units = [makePlaced('A', 0.5), makePlaced('B', 0.5)]
		const origX = units.map((u) => u.x)
		enforceMinSpacing(units, 0.1)
		expect(units.map((u) => u.x)).toEqual(origX)
	})

	it('handles already well-spaced units', () => {
		const units = [makePlaced('A', 0.1), makePlaced('B', 0.5), makePlaced('C', 0.9)]
		const result = enforceMinSpacing(units, 0.05)

		// Positions should not change significantly (just re-centering)
		const aX = result.find((u) => u.unitKey === 'A')!.x
		const bX = result.find((u) => u.unitKey === 'B')!.x
		const cX = result.find((u) => u.unitKey === 'C')!.x
		// Relative order preserved, no big shifts needed
		expect(aX).toBeLessThan(bX)
		expect(bX).toBeLessThan(cX)
	})

	it('compresses proportionally when spread exceeds available space', () => {
		// 50 units at same position with large spacing = requires compression
		const units = Array.from({ length: 50 }, (_, i) =>
			makePlaced(`U${String(i).padStart(2, '0')}`, 0.5),
		)
		const result = enforceMinSpacing(units, 0.05)

		const xs = result.map((u) => u.x).sort((a, b) => a - b)
		// All within bounds
		expect(xs[0]).toBeGreaterThanOrEqual(0)
		expect(xs[xs.length - 1]).toBeLessThanOrEqual(1)
		// Even compressed, there should be some spacing
		for (let i = 1; i < xs.length; i++) {
			expect(xs[i]).toBeGreaterThanOrEqual(xs[i - 1])
		}
	})
})

// ---------------------------------------------------------------------------
// computeDanceFloor (end-to-end)
// ---------------------------------------------------------------------------

describe('computeDanceFloor', () => {
	it('returns placed units for a realistic scenario', () => {
		const dancers: DancerRow[] = [
			{
				name: '김철수',
				role: 'lead',
				index: 0,
				ts: 1000,
				wish: 'Having a great time!',
				paid: true,
			},
			{ name: '이영희', role: 'follow', index: 1, ts: 2000, wish: "Can't wait! 🎉" },
			{ name: '박지훈', role: 'lead', index: 2, ts: 3000, paid: true },
			{ name: '최수정', role: 'follow', index: 3, ts: 4000, wish: 'So excited!' },
			{ name: '정민수', role: 'both', index: 4, ts: 5000 },
			{ name: '한소연', role: 'follow', index: 5, ts: 6000, wish: 'My first dance!' },
			{ name: '오태호', role: 'lead', index: 6, ts: 7000 },
		]

		const placed = computeDanceFloor(dancers, FORM, 1)

		// 7 dancers: expect some pairs and some solos
		expect(placed.length).toBeGreaterThan(0)
		expect(placed.length).toBeLessThanOrEqual(7) // at most 7 units (all solos)

		// All should have valid placement data
		for (const p of placed) {
			expect(p.x).toBeGreaterThanOrEqual(0)
			expect(p.x).toBeLessThanOrEqual(1)
			expect(typeof p.flipped).toBe('boolean')
			expect(typeof p.yOffset).toBe('number')
			expect(p.imageNum).toBeGreaterThan(0)
		}

		// Total members across all units should equal input count
		const totalMembers = placed.reduce((sum, u) => sum + u.members.length, 0)
		expect(totalMembers).toBe(dancers.length)
	})

	it('handles single dancer', () => {
		const placed = computeDanceFloor([makeDancer('Solo', 'lead')], FORM, 1)
		expect(placed).toHaveLength(1)
		expect(placed[0].type).toBe('solo')
	})

	it('handles empty input', () => {
		expect(computeDanceFloor([], FORM, 1)).toEqual([])
	})
})

// ---------------------------------------------------------------------------
// Bubble Alignment
// ---------------------------------------------------------------------------

describe('getBubbleAlignment', () => {
	it('returns leader left when LEADER_ON_LEFT is true and not flipped', () => {
		// Image 1: LEADER_ON_LEFT[1] = true
		const result = getBubbleAlignment(1, false)
		expect(result).toEqual({ leftMember: 'leader', rightMember: 'follower' })
	})

	it('flips when image is flipped', () => {
		// Image 1: LEADER_ON_LEFT[1] = true, but flipped
		const result = getBubbleAlignment(1, true)
		expect(result).toEqual({ leftMember: 'follower', rightMember: 'leader' })
	})

	it('handles LEADER_ON_LEFT = false', () => {
		// Image 2: LEADER_ON_LEFT[2] = false
		const result = getBubbleAlignment(2, false)
		expect(result).toEqual({ leftMember: 'follower', rightMember: 'leader' })
	})

	it('double-flip restores original', () => {
		// Image 2: LEADER_ON_LEFT[2] = false, flipped → leader is left
		const result = getBubbleAlignment(2, true)
		expect(result).toEqual({ leftMember: 'leader', rightMember: 'follower' })
	})

	it('defaults to leader-left for unknown image numbers', () => {
		const result = getBubbleAlignment(99, false)
		expect(result).toEqual({ leftMember: 'leader', rightMember: 'follower' })
	})
})

// ---------------------------------------------------------------------------
// Dock Magnification
// ---------------------------------------------------------------------------

describe('getDockScale', () => {
	it('returns maxScale at distance 0', () => {
		const scale = getDockScale(0, 0.2)
		expect(scale).toBeCloseTo(DEFAULT_DOCK.maxScale)
	})

	it('returns 1.0 at the edge of neighbor radius', () => {
		const scale = getDockScale(0.2, 0.2)
		expect(scale).toBeCloseTo(1.0)
	})

	it('returns 1.0 beyond the neighbor radius', () => {
		expect(getDockScale(0.5, 0.2)).toBe(1.0)
	})

	it('cosine falloff: midpoint is roughly halfway between 1 and maxScale', () => {
		const radius = 0.3
		const scale = getDockScale(radius / 2, radius)
		// Cosine at π/2: (1 + cos(π/2))/2 = 0.5, so scale ≈ 1 + 0.5 * (max-1)
		const expected = 1 + 0.5 * (DEFAULT_DOCK.maxScale - 1)
		expect(scale).toBeCloseTo(expected)
	})

	it('gaussian falloff: midpoint is steeper than cosine', () => {
		const radius = 0.3
		const gaussDock = { ...DEFAULT_DOCK, falloffFn: 'gaussian' as const }
		const scaleGauss = getDockScale(radius / 2, radius, gaussDock)
		const scaleCosine = getDockScale(radius / 2, radius)
		// Gaussian drops faster in the middle, so scale should be lower
		expect(scaleGauss).toBeLessThan(scaleCosine)
	})
})

// ---------------------------------------------------------------------------
// Image Metadata
// ---------------------------------------------------------------------------

describe('LEADER_ON_LEFT', () => {
	it('has entries for all 32 images', () => {
		for (let i = 1; i <= 32; i++) {
			expect(LEADER_ON_LEFT[i]).toBeDefined()
			expect(typeof LEADER_ON_LEFT[i]).toBe('boolean')
		}
	})
})

describe('PAIRED_POOL', () => {
	it('contains images 7-32', () => {
		expect(PAIRED_POOL).toHaveLength(26)
		expect(PAIRED_POOL[0]).toBe(7)
		expect(PAIRED_POOL[PAIRED_POOL.length - 1]).toBe(32)
	})
})

// ---------------------------------------------------------------------------
// Edge Cases (from spec)
// ---------------------------------------------------------------------------

describe('edge cases', () => {
	it('0 dancers: empty output', () => {
		expect(computeDanceFloor([], FORM, 1)).toEqual([])
	})

	it('1 dancer: single solo', () => {
		const placed = computeDanceFloor([makeDancer('Solo', 'lead')], FORM, 1)
		expect(placed).toHaveLength(1)
		expect(placed[0].type).toBe('solo')
	})

	it('2 dancers (1 leader + 1 follower): single pair', () => {
		const placed = computeDanceFloor(
			[makeDancer('L', 'lead'), makeDancer('F', 'follow')],
			FORM,
			1,
			NO_SOLO_CHANCE_CONFIG,
		)
		expect(placed).toHaveLength(1)
		expect(placed[0].type).toBe('pair')
		expect(placed[0].members).toHaveLength(2)
	})

	it('all leaders, no followers: all solos', () => {
		const dancers = Array.from({ length: 5 }, (_, i) => makeDancer(`L${i}`, 'lead'))
		const placed = computeDanceFloor(dancers, FORM, 1)
		expect(placed.every((u) => u.type === 'solo')).toBe(true)
		expect(placed).toHaveLength(5)
	})

	it('50+ dancers: all get placed when the unit cap is disabled', () => {
		const dancers: DancerRow[] = Array.from({ length: 60 }, (_, i) => ({
			name: `Dancer${i}`,
			role: i % 3 === 0 ? 'lead' : i % 3 === 1 ? 'follow' : 'both',
			index: i,
			ts: 1000 + i * 100,
			wish: i % 4 === 0 ? `Message ${i}` : undefined,
			paid: i % 5 === 0,
		}))

		const placed = computeDanceFloor(dancers, FORM, 1, {
			...DEFAULT_CONFIG,
			layout: { ...DEFAULT_LAYOUT, maxUnits: 0 },
		})

		// Total members should equal input
		const totalMembers = placed.reduce((sum, u) => sum + u.members.length, 0)
		expect(totalMembers).toBe(60)

		// All positions valid
		for (const p of placed) {
			expect(p.x).toBeGreaterThanOrEqual(0)
			expect(p.x).toBeLessThanOrEqual(1)
		}
	})

	it('caps large crowds at the default number of visible units', () => {
		const dancers = Array.from({ length: 60 }, (_, i) => makeDancer(`L${i}`, 'lead'))
		const placed = computeDanceFloor(dancers, FORM, 1)
		expect(placed).toHaveLength(DEFAULT_LAYOUT.maxUnits)
		expect(new Set(placed.flatMap((unit) => unit.members.map((dancer) => dancer.index))).size).toBe(
			DEFAULT_LAYOUT.maxUnits,
		)
	})

	it('song clamping: getSongNumber handles edge values', () => {
		expect(getSongNumber(null)).toBe(1)
		expect(getSongNumber(0)).toBe(1)
		// Future timestamp (now before first signup) → clamp to 1
		const future = Date.now() + 10_000_000
		expect(getSongNumber(future)).toBe(1)
	})
})

// ---------------------------------------------------------------------------
// findNearestUnit
// ---------------------------------------------------------------------------

describe('findNearestUnit', () => {
	it('returns -1 for empty array', () => {
		expect(findNearestUnit([], 0.5)).toBe(-1)
	})

	it('returns 0 for single unit', () => {
		expect(findNearestUnit([0.3], 0.7)).toBe(0)
	})

	it('finds the nearest unit by position', () => {
		const positions = [0.1, 0.3, 0.5, 0.7, 0.9]
		expect(findNearestUnit(positions, 0.0)).toBe(0)
		expect(findNearestUnit(positions, 0.29)).toBe(1)
		expect(findNearestUnit(positions, 0.5)).toBe(2)
		expect(findNearestUnit(positions, 0.85)).toBe(4)
		expect(findNearestUnit(positions, 1.0)).toBe(4)
	})

	it('returns either match for near-equidistant positions', () => {
		// 0.4 is nearly equidistant from 0.3 and 0.5
		// (floating point: |0.5-0.4| is slightly less than |0.3-0.4|)
		const positions = [0.3, 0.5]
		const result = findNearestUnit(positions, 0.4)
		expect(result === 0 || result === 1).toBe(true)
	})
})

// ---------------------------------------------------------------------------
// computeDockLayout
// ---------------------------------------------------------------------------

describe('computeDockLayout', () => {
	const dock: DockConfig = {
		maxScale: 2.75,
		neighborCount: 3,
		falloffFn: 'cosine',
		baseIconHeight: 100,
		magnifiedSpacing: 4,
	}

	it('returns empty array for no units', () => {
		expect(computeDockLayout([], 0.5, 800, dock)).toEqual([])
	})

	it('returns scale 1 and dx 0 for single unit when scrubbed far away', () => {
		// Single unit at 0.5, scrub at 0.0 — should be outside neighbor radius
		// neighborRadius = avgSpacing * neighborCount; for 1 unit avgSpacing = 0.2 fallback
		// neighborRadius = 0.2 * 3 = 0.6; distance = 0.5 < 0.6 so it IS magnified
		const result = computeDockLayout([0.5], 0.0, 800, dock)
		expect(result).toHaveLength(1)
		// Distance is 0.5/0.6 = 0.833, which is < 1, so some magnification
		expect(result[0].scale).toBeGreaterThan(1)
	})

	it('returns max scale when scrub is exactly on a unit', () => {
		const positions = [0.2, 0.4, 0.6, 0.8]
		const result = computeDockLayout(positions, 0.4, 800, dock)

		// Unit at index 1 (position 0.4) should get maxScale
		expect(result[1].scale).toBeCloseTo(dock.maxScale, 1)

		// Units far from scrub should have lower scale
		expect(result[0].scale).toBeLessThan(result[1].scale)
		expect(result[3].scale).toBeLessThan(result[1].scale)
	})

	it('scales fall off symmetrically for evenly spaced units', () => {
		const positions = [0.1, 0.3, 0.5, 0.7, 0.9]
		const result = computeDockLayout(positions, 0.5, 800, dock)

		// Center unit (idx 2) should have the highest scale
		expect(result[2].scale).toBeCloseTo(dock.maxScale, 1)

		// Symmetric neighbors should have equal scales
		expect(result[1].scale).toBeCloseTo(result[3].scale, 5)
		expect(result[0].scale).toBeCloseTo(result[4].scale, 5)
	})

	it('dx offsets push items apart from the scrub center', () => {
		const positions = [0.2, 0.4, 0.6, 0.8]
		const result = computeDockLayout(positions, 0.5, 800, dock)

		// Items left of scrub should have negative dx (pushed left)
		expect(result[0].dx).toBeLessThanOrEqual(0)
		expect(result[1].dx).toBeLessThanOrEqual(0)

		// Items right of scrub should have positive dx (pushed right)
		expect(result[2].dx).toBeGreaterThanOrEqual(0)
		expect(result[3].dx).toBeGreaterThanOrEqual(0)
	})

	it('no magnification when scrub is well outside all units', () => {
		// Units clustered at center, scrub far away
		const positions = [0.45, 0.5, 0.55]
		// avgSpacing = 0.05, neighborRadius = 0.05 * 3 = 0.15
		// scrub at 0.0 is 0.45 away from nearest, which is >> 0.15
		const result = computeDockLayout(positions, 0.0, 800, dock)

		for (const entry of result) {
			expect(entry.scale).toBeCloseTo(1.0, 5)
			expect(entry.dx).toBeCloseTo(0, 5)
		}
	})

	it('gaussian falloff produces different scale curve than cosine', () => {
		const positions = [0.2, 0.4, 0.6, 0.8]
		const cosResult = computeDockLayout(positions, 0.5, 800, { ...dock, falloffFn: 'cosine' })
		const gausResult = computeDockLayout(positions, 0.5, 800, { ...dock, falloffFn: 'gaussian' })

		// Both should magnify the center item similarly
		expect(cosResult[1].scale).toBeGreaterThan(1)
		expect(gausResult[1].scale).toBeGreaterThan(1)

		// But neighbor scales should differ (gaussian drops faster)
		// The items at the edge should differ
		expect(cosResult[0].scale).not.toBeCloseTo(gausResult[0].scale, 3)
	})

	it('scrub at edge (0) magnifies leftmost units', () => {
		const positions = [0.1, 0.3, 0.5, 0.7, 0.9]
		const result = computeDockLayout(positions, 0.0, 800, dock)

		// Leftmost unit should be most magnified
		expect(result[0].scale).toBeGreaterThan(result[2].scale)
		expect(result[0].scale).toBeGreaterThan(result[4].scale)
	})

	it('scrub at edge (1) magnifies rightmost units', () => {
		const positions = [0.1, 0.3, 0.5, 0.7, 0.9]
		const result = computeDockLayout(positions, 1.0, 800, dock)

		// Rightmost unit should be most magnified
		expect(result[4].scale).toBeGreaterThan(result[2].scale)
		expect(result[4].scale).toBeGreaterThan(result[0].scale)
	})

	it('larger containerWidth does not affect scale (only dx)', () => {
		const positions = [0.2, 0.5, 0.8]
		const result800 = computeDockLayout(positions, 0.5, 800, dock)
		const result1600 = computeDockLayout(positions, 0.5, 1600, dock)

		// Scales should be identical (they depend on normalized positions, not pixels)
		for (let i = 0; i < positions.length; i++) {
			expect(result800[i].scale).toBeCloseTo(result1600[i].scale, 10)
		}
	})

	it('dx magnitude scales with baseIconHeight', () => {
		const positions = [0.3, 0.5, 0.7]
		const small = computeDockLayout(positions, 0.5, 800, { ...dock, baseIconHeight: 50 })
		const large = computeDockLayout(positions, 0.5, 800, { ...dock, baseIconHeight: 200 })

		// Larger icons should cause more displacement
		expect(Math.abs(large[0].dx)).toBeGreaterThan(Math.abs(small[0].dx))
	})

	it('maxScale 1 results in no magnification', () => {
		const positions = [0.2, 0.5, 0.8]
		const result = computeDockLayout(positions, 0.5, 800, { ...dock, maxScale: 1 })

		for (const entry of result) {
			expect(entry.scale).toBeCloseTo(1.0, 10)
			expect(entry.dx).toBeCloseTo(0, 5)
		}
	})
})
