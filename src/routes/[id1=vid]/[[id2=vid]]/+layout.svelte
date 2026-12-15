<script lang="ts">
	import type { GoogleFormDocument } from '#lib/google-document-util/types.js'

	import type { SwiperContainer } from 'swiper/element/bundle'
	import { register } from 'swiper/element/bundle'

	import * as linkify from 'linkifyjs'

	import { pipe } from 'fp-ts/lib/function.js'

	import { stringify } from '#lib/util.js'

	import {
		addIndex,
		adjustColumnLengths,
		adjustColumnTypes,
		applyDancerColumnLabels,
		collectExtraDance,
		collectExtraPlaylist,
		extractColumnHeaders,
		hidePhoneNumbers,
		makeRaw,
		mergeDuplicateRows,
		padNumericRenders,
		renderRelativeTimes,
		stripEmptyColumns,
		stripEmptyRows,
	} from '#lib/google-document-util/sheet-data-pipeline.svelte.js'
	import { onDestroy, onMount, tick, untrack } from 'svelte'
	import { afterNavigate, goto } from '$app/navigation'
	import { resolve } from '$app/paths'
	import type { Path } from '$app/types'
	import { linkifyRelative, makeTagFunctionMd } from '#lib/tag-functions/markdown.js'

	import markdownitDeflist from 'markdown-it-deflist'
	import MarkdownItGitHubAlerts from 'markdown-it-github-alerts'
	import centerText from 'markdown-it-center-text'

	import 'markdown-it-github-alerts/styles/github-colors-light.css'
	import 'markdown-it-github-alerts/styles/github-colors-dark-media.css'
	import 'markdown-it-github-alerts/styles/github-base.css'

	import { page } from '$app/state'
	import { DOCUMENT_URL_REGEX, urlFromVeneerId } from '#lib/google-document-util/url-id.js'
	import GoogleForm from '#lib/components/GoogleForm.svelte'
	import Sheet from '#lib/components/sheet/Sheet.svelte'
	import Confetti from 'svelte-confetti'
	import { confetti } from '@neoconfetti/svelte'
	import NotificationBox from '#lib/components/NotificationBox.svelte'
	import { slide } from 'svelte/transition'
	import { isOk } from 'wellcrafted/result'
	import FooterSection from '#lib/components/FooterSection.svelte'
	import DanceParty from '#lib/components/DanceParty.svelte'
	import { getDancersFromSheetData } from '#lib/util.js'
	import LanguageSwitcher from '#lib/components/LanguageSwitcher.svelte'
	import { segmentBilingualContent, localeText, type BilingualText } from '#lib/locale-content.js'
	import { googleImageUrl } from '#lib/google-document-util/google-image-url.js'
	import { getLocale } from '#lib/paraglide/runtime.js'
	import { m } from '#lib/paraglide/messages.js'

	const md = makeTagFunctionMd({ html: true, linkify: true, typographer: true, breaks: true }, [
		[markdownitDeflist],
		[MarkdownItGitHubAlerts],
		[linkifyRelative],
		[centerText],
	])

	let { params, data, children } = $props()

	// Phase 3c: short URLs when viewing domain's default docs
	let docPath = $derived(
		data.usingDefaultDocs ? '' : params.id2 ? `/${params.id1}/${params.id2}` : `/${params.id1}`,
	)

	// Preserve search params (e.g. ?hostname=) for dev navigation
	const search = page.url.search

	let swiperContainer = $state<SwiperContainer>()
	let activeTab = $state(untrack(() => params.tid || data.defaultTab))
	let notificationBoxHidden = $state(false)
	let headerTitleToggled = $state(false)

	const locale = $derived(getLocale())

	/** Get the "other" language text from a BilingualText */
	function otherLang(bilingual: BilingualText): string {
		return locale === 'ko' ? bilingual.en : bilingual.ko
	}

	let tid = $state(untrack(() => params.tid) || 'info')

	const successParty = untrack(() => data.successParty)

	let raw = $derived(makeRaw(data.sheet))

	let finalData = $derived(
		pipe(
			raw,
			extractColumnHeaders,
			stripEmptyRows,
			adjustColumnTypes,
			adjustColumnLengths,
			stripEmptyColumns,
			applyDancerColumnLabels(data.dancerList),
			hidePhoneNumbers,
			padNumericRenders,
			renderRelativeTimes,
			mergeDuplicateRows(data.mergeKeys),
			addIndex,
			collectExtraDance(data.dancerList),
			collectExtraPlaylist,
		),
	)

	// Derive dancers for footer dance party (only when sheet is a dance-event)
	// @ts-expect-error: finalData.extra is loosely typed by the pipeline
	let isDanceEvent = $derived(finalData?.extra?.type === 'dance-event')
	let isPlaylist = $derived((finalData?.extra as any)?.type === 'playlist')
	let isSpecialSheet = $derived(isDanceEvent || isPlaylist)
	// Auto-show table tab for playlists; also shown when explicitly in ?tabs= param
	let showTableTab = $derived(isPlaylist || !!data.navTabs.table?.icon)
	let footerDancerData = $derived(
		isDanceEvent ? getDancersFromSheetData(finalData.rows, finalData.extra as any) : null,
	)

	let skipNextSlideChange = false

	function slideToTab(tid: string, { updateHistory = true } = {}) {
		const swiper = swiperContainer?.swiper
		if (!swiper) return

		const slideIndex = swiper.slides.findIndex((s) => s.dataset.tid === tid)
		if (slideIndex < 0) {
			activeTab = tid
			return
		}

		// only slide if we’re not already there
		if (swiper.activeIndex !== slideIndex) {
			// if we're *not* pushing history, suppress our slideChange→goto
			if (!updateHistory) {
				skipNextSlideChange = true
			}
			swiper.slideTo(slideIndex)
		}
		activeTab = tid

		// after sliding, update URL *only* on user-driven calls
		if (updateHistory) {
			const tabPath = tid === data.defaultTab ? docPath || '/' : `${docPath}/${tid}`
			goto(resolve(`${tabPath}${search}` as Path), {
				replace: false,
				reset: false,
			})
		}
	}

	let sourceUrlForm = $derived(
		isOk(data.form) ? urlFromVeneerId(data.form.data.documentId, false) : '',
	)
	let sourceUrlSheet = $derived(
		isOk(data.sheet) ? urlFromVeneerId(data.sheet.data.documentId, false) : '',
	)

	let footerSources = $derived(
		!sourceUrlForm && !sourceUrlSheet
			? ''
			: `
# 출처 (Sources)
<div>

${!sourceUrlForm ? '' : `구글 양식 (Google Form)\n~ ${sourceUrlForm}\n~ icon:simple-icons:googleforms`}
${!sourceUrlSheet ? '' : `구글 시트 (Google Sheet)\n~ ${sourceUrlSheet}\n~ icon:simple-icons:googlesheets`}
${!isDanceEvent ? '' : `춤으로 전하는 힐링 대화 (Healing Message with Dance)\n~ https://e.kakao.com/t/healing-message-with-dance\n~ icon:simple-icons:kakaotalk`}
</div>
`,
	)

	let standardFooter = $derived(`
		# Veneer 기반 (Powered by Veneer)

		<div>

		직접 만들어 보세요! (Make your own!)
		~ https://veneer.leftium.com

		Leftium/veneer
		~ https://github.com/Leftium/veneer
		~ icon:octicon:mark-github-16

		Leftium.com
		~ https://leftium.com
		~ icon:bi:globe

		</div>
	`)

	let hasJS = $state(false)
	onMount(async () => {
		register()
		// Set JS flag, then wait for swiper-js slides to become unhidden:
		hasJS = true
		await tick()

		// 1. Build an array of tab IDs in the order you render slides
		const orderedTabs = Object.entries(data.navTabs)
			.filter(([key, tab]) => tab.icon || (key === 'table' && showTableTab))
			.map(([key]) => key)

		// 2. Find the index of the current tid
		const initialSlide = orderedTabs.indexOf(tid || 'info')

		const swiperParams = {
			spaceBetween: 4,
			autoHeight: true,
			// ✅ Allow touch swipe on mobile
			simulateTouch: window.matchMedia('(pointer: coarse)').matches,

			// ✅ Prevent default touch behavior only on desktop
			touchStartPreventDefault: !window.matchMedia('(pointer: coarse)').matches,

			initialSlide,
		}

		if (swiperContainer) {
			Object.assign(swiperContainer, swiperParams)
			swiperContainer.initialize()

			const { swiper } = swiperContainer
			swiper.on('slideChange', () => {
				// Re-observe the new active slide's children for height changes
				observeActiveSlide()

				const tid = swiper.slides[swiper.activeIndex].dataset.tid
				if (!tid || activeTab === tid) return

				if (skipNextSlideChange) {
					// we just called slideToTab(programmatic), so skip the goto
					skipNextSlideChange = false
				} else {
					// a real user swipe
					slideToTab(tid)
				}
			})
		}
		// Set up ResizeObserver for automatic swiper height updates
		setupSlideResizeObserver()
	})

	onDestroy(() => {
		slideResizeObserver?.disconnect()
		swiperContainer?.swiper?.destroy(true, true)
	})

	// Phase 5: apply bgColor to outer <html> element (body background behind content column)
	$effect(() => {
		const bg = data.bgColor
		if (bg) {
			document.documentElement.style.backgroundColor = bg
		}
		return () => {
			document.documentElement.style.backgroundColor = ''
		}
	})

	afterNavigate(({ to, type }) => {
		// 1) skip if this was our own programmatic slideToTab
		if (skipNextSlideChange) {
			skipNextSlideChange = false
			return
		}

		// 2) only respond to link, goto, or popstate navigations
		if (type !== 'link' && type !== 'goto' && type !== 'popstate') return

		// 3) extract the tab ID and slide WITHOUT touching history
		const lastSegment = to?.url.pathname.split('/').pop()
		const tid =
			lastSegment && ['info', 'form', 'list', 'table', 'raw', 'dev'].includes(lastSegment)
				? lastSegment
				: data.defaultTab
		slideToTab(tid, { updateHistory: false })

		// 4) scroll to hash target (e.g. #google-form) after swiper settles
		const hash = to?.url.hash
		if (hash) {
			// Wait for swiper slide transition + DOM update before scrolling
			tick().then(() => {
				const el = document.querySelector(hash)
				el?.scrollIntoView({ behavior: 'smooth' })
			})
		}
	})

	function internalizeLinks(markdown: string): string {
		const lines = markdown.split(/\r?\n/)
		const out: string[] = []
		let i = 0

		while (i < lines.length) {
			const line = lines[i++]

			const links = linkify.find(line)
			if (links.length) {
				const href = links[0].href

				// When the URL is on its own line (e.g. Google Forms puts a bare
				// URL below label text like "신청확인 :"), the keyword may only
				// appear on the preceding line.  Combine both for matching.
				const prevLine = out.at(-1) ?? ''
				const context = `${prevLine}\n${line}`

				let matches = href.match(DOCUMENT_URL_REGEX.g) || href.match(DOCUMENT_URL_REGEX.f)
				if (matches) {
					const documentId = matches.groups?.id || ''
					const prefix = documentId.length > 20 ? 'f' : 'g'
					const id = `${prefix}.${documentId}`

					let internalLink = `/${id}`

					if (/sign.?up|register|신청/i.test(context)) {
						// When info has its own tab, navigate to the form tab (no hash).
						// When info is inlined into the form tab, scroll down to the form (hash + ⬇️).
						const sameTab = !data.navTabs.info.icon
						internalLink = sameTab
							? `${docPath}/form${search}#google-form`
							: `${docPath}/form${search}`
						//@ts-expect-error: TODO
						const count = finalData.extra.count
						const callout = !count
							? ''
							: `<div class="tooltip">${m.people_going({ count: count.total })} <span class="dancer-icon dancer-follow"><img src="/dancers/follows/06-F.png" alt="follow"></span>${count.follows} <span class="dancer-icon dancer-lead"><img src="/dancers/leads/06-L.png" alt="lead"></span>${count.leaders}</div>`
						const label = sameTab ? m.sign_up().replace('➡️', '⬇️') : m.sign_up()
						const button = `<a href="${internalLink}" role=button class=outline>${label}</a>`
						// If keyword was on the previous line, replace it with the button
						if (!/sign.?up|register|신청/i.test(line)) out.pop()
						out.push(callout)
						out.push(button)
						continue
					}

					out.push(line.replace(href, internalLink))
					continue
				}

				matches = href.match(DOCUMENT_URL_REGEX.s)
				if (matches) {
					const id = `s.${matches.groups?.id || ''}`

					let internalLink = `/${id}`

					if (/check|list|확인/i.test(context)) {
						internalLink = `${docPath}/list${search}`
						const button = `<a href="${internalLink}" role=button class=outline>${m.check_list()}</a>`
						// If keyword was on the previous line, replace it with the button
						if (!/check|list|확인/i.test(line)) out.pop()
						out.push(button)
						continue
					}
					out.push(line.replace(href, internalLink))
					continue
				}
			}

			out.push(line)
		}
		return out.join('\n')
	}

	// ResizeObserver: automatically update swiper autoHeight when the active slide's content changes size.
	// This replaces manual callSwiperUpdateAutoHeight() / groupresize / ontoggle callbacks.
	let slideResizeObserver: ResizeObserver | undefined

	function setupSlideResizeObserver() {
		slideResizeObserver?.disconnect()
		slideResizeObserver = new ResizeObserver(() => {
			swiperContainer?.swiper?.updateAutoHeight()
		})
		observeActiveSlide()
	}

	function observeActiveSlide() {
		if (!slideResizeObserver || !swiperContainer?.swiper) return
		slideResizeObserver.disconnect()
		const activeSlide = swiperContainer.swiper.slides[swiperContainer.swiper.activeIndex]
		if (activeSlide) {
			// Observe all direct children so we catch any height change within the slide
			for (const child of activeSlide.children) {
				slideResizeObserver.observe(child)
			}
		}
	}
</script>

<d-article
	class={[
		'content-bg',
		{
			'wide-table': activeTab === 'table' || (activeTab === 'list' && !isSpecialSheet),
			ready: hasJS,
		},
	]}
	style:--app-accent-color={data.accentColor}
	style:--app-accent-text={data.accentText}
	style:background-color={data.bgColor}
>
	<d-header
		style:background-image={data.header.image
			? `url(${googleImageUrl(data.header.image)})`
			: 'none'}
		style:background-color={data.header.color}
		style:background-size={data.header.imageFit}
		style:--header-text-color={data.header.textColor}
	>
		<lang-switch>
			<LanguageSwitcher />
		</lang-switch>

		<fi-spacer style:height={data.header.height}></fi-spacer>

		<h1 class="title">
			{localeText(data.bilingualTitle, locale, data.title)}{#if data.bilingualTitle}<button
					type="button"
					class="lang-toggle"
					class:toggled={headerTitleToggled}
					onclick={() => (headerTitleToggled = !headerTitleToggled)}>🌐</button
				><span class="lang-alt">{otherLang(data.bilingualTitle)}</span>{/if}
		</h1>

		{#if data.numTabs > 1 || showTableTab}
			<nav-buttons>
				{#each Object.entries(data.navTabs) as [tid, { name, icon, error }] (tid)}
					{@const showTab = icon || (tid === 'table' && showTableTab)}
					{#if showTab}
						<a
							class={['glass', { active: activeTab === tid }]}
							onclick={(e) => {
								e.preventDefault()
								slideToTab(tid)
							}}
							href={resolve(
								(tid === data.defaultTab
									? `${docPath || '/'}${search}`
									: `${docPath}/${tid}${search}`) as Path,
							)}
						>
							{icon || '▦'}
							{name}{error ? ' ⚠️' : ''}
						</a>
					{/if}
				{/each}
			</nav-buttons>
		{/if}
	</d-header>

	<d-main>
		{#if (page.form || successParty) && !notificationBoxHidden}
			{@const form = page.form}
			{@const level = successParty ? 'success' : 'warning'}
			{@const subject = successParty ? m.success_signup() : m.error_problem()}
			{@const message = successParty ? '' : `${form?.status}: ${form?.statusText}`}

			{#if successParty}
				<wrap-confetti>
					<div use:confetti={{ duration: 10_000, force: 0.5, stageHeight: 1600 }}></div>
				</wrap-confetti>
			{/if}

			<pre hidden>{stringify({ form })}</pre>

			<div transition:slide={{ delay: 300 }}>
				<NotificationBox {level} bind:notificationBoxHidden>
					{#snippet title()}
						{subject}
					{/snippet}

					{#snippet description()}
						{@html message}
					{/snippet}

					{#snippet confetti()}
						<wrap-confetti>
							<Confetti
								x={[-4, 4]}
								y={[0, 0]}
								delay={[0, 9000]}
								infinite
								duration={9000}
								amount={500}
								fallDistance="1600px"
							></Confetti>
						</wrap-confetti>
					{/snippet}
				</NotificationBox>
			</div>
		{/if}

		<swiper-container init="false" bind:this={swiperContainer}>
			{#if data.navTabs.info.icon}
				{@const segments = segmentBilingualContent(data.info)}
				{@const infoLocale = getLocale()}
				<swiper-slide data-tid="info" hidden={!hasJS && tid !== 'info'}>
					{#if data.info}
						{#if segments}
							{#each segments as segment, i (i)}
								{#if segment.lang === 'shared' || segment.lang === infoLocale}
									<content class="markdown">{@html md`${internalizeLinks(segment.text)}`}</content>
								{:else}
									{@const label = segment.lang === 'ko' ? 'Korean hidden' : 'English hidden'}
									<content class="markdown">
										<details>
											<summary>{label}</summary>
											{@html md`${segment.text}`}
										</details>
									</content>
								{/if}
							{/each}
						{:else}
							<content class="markdown">{@html md`${internalizeLinks(data.info)}`}</content>
						{/if}
						<pre hidden>{data.info}</pre>
					{/if}
				</swiper-slide>
			{/if}

			{#if data.navTabs.form.icon}
				<swiper-slide data-tid="form" hidden={!hasJS && tid !== 'form'}>
					{#if isOk(data.form)}
						{#if !data.navTabs.info.icon}
							<content class="markdown">
								{@html md`${internalizeLinks(data.info)}`}
							</content>
						{/if}

						<content>
							<GoogleForm googleForm={data.form.data as GoogleFormDocument}></GoogleForm>
						</content>
						<pre hidden>{stringify(data.form.data)}</pre>
					{:else}
						<pre>{stringify(data.form.error)}</pre>
					{/if}
				</swiper-slide>
			{/if}

			{#if data.navTabs.list.icon}
				<swiper-slide data-tid="list" hidden={!hasJS && tid !== 'list'}>
					{#if isOk(data.sheet)}
						<Sheet data={finalData} title={data.title}></Sheet>

						<pre hidden>{stringify(data.sheet.data)}}</pre>
					{:else}
						<pre>{stringify(data.sheet.error)}</pre>
					{/if}
				</swiper-slide>
			{/if}

			{#if showTableTab && isOk(data.sheet)}
				<swiper-slide data-tid="table" hidden={!hasJS && tid !== 'table'}>
					<Sheet data={finalData} title={data.title} forceTable></Sheet>
				</swiper-slide>
			{/if}

			{#if data.navTabs.raw.icon}
				<swiper-slide data-tid="raw" hidden={!hasJS && tid !== 'raw'}>
					{#if isOk(data.sheet)}
						<Sheet data={raw} title={data.title}></Sheet>
					{/if}
					<pre hidden>{stringify(raw)}</pre>
				</swiper-slide>
			{/if}

			{#if data.navTabs.dev.icon}
				<swiper-slide data-tid="dev" hidden={!hasJS && tid !== 'dev'}>
					<pre>params: {stringify(params)}</pre>
					<pre>finalData: {stringify(finalData)}</pre>
					<pre>raw: {stringify(raw)}</pre>
					<pre>data: {stringify(data)}</pre>
				</swiper-slide>
			{/if}
		</swiper-container>
	</d-main>
	<d-footer>
		<content>
			{#each data.footers as footer, i (i)}
				<FooterSection md={footer} transform={internalizeLinks} />
			{/each}

			<FooterSection md={footerSources} />
			<FooterSection md={standardFooter} />
		</content>

		{#if isDanceEvent && activeTab !== 'list' && footerDancerData}
			<dance-floor-wrap class="footer-dance-party">
				<DanceParty
					dancers={footerDancerData.dancers}
					formTitle={data.title}
					firstSignupTs={footerDancerData.firstSignupTs}
					showBubbles={false}
				/>
			</dance-floor-wrap>
		{/if}
	</d-footer>
</d-article>

<!-- OG meta tags are injected into app.html by hooks.server.ts via transformPageChunk,
     so they work even with ssr=false. Do NOT duplicate them here. -->
<svelte:head>
	<title>{data.title}</title>
</svelte:head>

{#if false}
	<hr />
	{@render children()}

	<hr />

	<pre>params = {stringify(params)}</pre>
	<pre>finalData = {stringify(finalData)}</pre>
	<pre>data = {stringify(data)}</pre>
{/if}

<style lang="scss">
	@use 'open-props-scss' as *;

	d-article {
		max-width: $size-content-3;
		margin-inline: auto;
		padding: 0;
		margin-block: 0;

		&.ready {
			transition: max-width 0.3s ease;
		}

		&.wide-table {
			max-width: var(--table-width, $size-content-3);
		}

		h1 {
			margin-bottom: $size-2;
			padding-inline: clamp($size-px-2, 4vw, $size-5);
			text-align: center;
			word-break: keep-all;
			overflow-wrap: anywhere;
		}

		d-footer,
		d-header {
			margin: 0;
		}

		d-header {
			border-bottom: none;
		}

		d-footer {
			--footer-padding-inline: clamp(#{$size-px-2}, 4vw, #{$size-5});
			min-height: $size-13;
			padding-block: $size-3;
			padding-inline: var(--footer-padding-inline);
			background-color: var(--app-card-section-bg);
			border-top: 1px solid var(--app-muted-border-color);
			overflow-x: clip;
		}

		&.wide-table {
			d-header,
			d-footer {
				max-width: none;
			}
		}
	}

	nav-buttons {
		display: flex;
		justify-content: center;

		margin-bottom: $size-2;

		overflow: hidden;
		max-width: 100%;
		white-space: nowrap;

		&:focus-visible,
		&:has(a:focus) {
			box-shadow: none;
		}

		a {
			// Reset anchor defaults
			text-decoration: none;
			color: inherit;

			flex: 0 1 auto;
			min-width: 0;
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
			text-align: center;
			display: flex;
			align-items: center;
			justify-content: center;
			padding: $size-1 clamp($size-px-2, 3vw, $size-4);

			// Button bar: no rounding by default, round only the ends
			border-radius: 0;

			&:first-child {
				border-radius: $radius-round 0 0 $radius-round;
			}

			&:last-child {
				border-radius: 0 $radius-round $radius-round 0;
			}

			&:only-child {
				border-radius: $radius-round;
			}

			background-color: rgba(255, 255, 255, 0%);

			&.active {
				background-color: rgba(255, 255, 255, 10%);
			}

			&:hover {
				background-color: rgba(255, 255, 255, 15%);
			}
		}
	}

	.glass {
		position: relative;

		isolation: isolate;
		transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
		box-shadow: 0px 6px 24px rgba(0, 0, 0, 0.2);
		backdrop-filter: blur(1px);
		border: 1px solid rgba(255, 255, 255, 0.3);

		// Softer text shadow than the header title for a glass-integrated look
		text-shadow:
			0 0 10px rgba(0, 0, 0, 0.4),
			0 1px 5px rgba(0, 0, 0, 0.5);
	}

	.glass::before {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		border-radius: inherit;

		box-shadow: inset 0 0 20px -5px rgba(255, 255, 255, 0.6);
		background: rgba(255, 255, 255, 0.25);
	}

	.glass::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -2;
		border-radius: inherit;

		backdrop-filter: blur(8px);
		filter: url(#glass-distortion);
		isolation: isolate;
	}

	d-main {
		// Notification box sits outside swiper, needs its own padding
		& > div {
			padding-inline: clamp($size-px-2, 4vw, $size-5);
		}

		// This prevents a scrolling context from forming,
		// so the <body> can be the scrolling context for sticky elements inside <swiper-slide>.
		swiper-container::part(container) {
			overflow: visible !important;
			pointer-events: auto;
		}

		swiper-container {
			// Use same-axis overflow:clip — split-axis (overflow-x:clip + overflow-y:visible)
			// creates a containing block on iOS Safari that breaks position:sticky.
			overflow: clip;
			// overflow:clip clips at the padding box, so extra padding extends the
			// visible region for speech bubbles that overflow above the dance floor.
			// Negative margin compensates so layout is unaffected.
			// pointer-events:none on the padding prevents blocking elements underneath.
			// Only top is needed — bubbles overflow upward, not downward.
			// Bottom padding would needlessly inflate document scroll height because
			// the inner shadow-DOM wrapper uses overflow:visible.
			padding-top: 999px;
			margin-top: -999px;
			pointer-events: none;

			//width: 100%;
			///overflow: hidden;

			swiper-slide {
				display: block;
				pointer-events: auto;
				///max-height: 100vh; // define scrollable block
				margin-bottom: 0;
				///background-color: #00f6;

				pre {
					width: 100%;
					overflow: visible;
					margin-bottom: 0;
				}
			}
		}
	}

	content {
		--content-padding-inline: clamp(#{$size-px-2}, 4vw, #{$size-7});
		display: block;
		padding-inline: var(--content-padding-inline);
		max-width: $size-content-3;
		margin-inline: auto;
	}

	d-footer content {
		padding-inline: 0;
	}

	.footer-dance-party {
		display: block;
		margin-block: $size-3;
		margin-inline: calc(-1 * var(--footer-padding-inline, #{$size-5}));
		margin-bottom: calc(-1 * $size-3);
	}

	.markdown {
		container-type: inline-size;
		margin-top: $size-2;
		word-break: keep-all;
		overflow-wrap: anywhere;
		:global {
			h1 {
				text-align: center;
			}

			a[role='button'] {
				width: 100%;
				margin-bottom: $size-2;

				font-size: $font-size-4;
				font-weight: $font-weight-7;
			}

			img {
				border-radius: min($size-9, 12cqi);
				//border-bottom-left-radius: $size-1;
				//border-top-right-radius: $size-1;
				border-top-left-radius: min($size-2, 3cqi);
				border-bottom-right-radius: min($size-2, 3cqi);
			}

			// Bilingual collapsible content
			details {
				container-type: inline-size;
				margin-block: $size-3;
				border: 1px solid var(--app-muted-border-color, #dcdcdc);
				border-radius: $radius-2;
				padding: $size-2 $size-3;

				summary {
					cursor: pointer;
					font-weight: $font-weight-6;
					color: var(--app-muted-color);
					font-size: 90%;
					user-select: none;
				}

				> div {
					padding-top: $size-2;
				}
			}

			// Render definition lists as simple table:
			dl {
				display: grid;
				grid-template-columns: fit-content(40cqi) minmax(0, 1fr);
				max-width: 100%;
				width: fit-content;
				margin-block: $size-2;
				margin-inline: auto;
				padding: 0 clamp(0px, 2cqi, $size-5);

				dt,
				dd {
					margin: 0;
					padding: $size-2 0;
					min-width: 0;
				}

				dt {
					font-weight: $font-weight-7;
					text-align: right;
					align-self: start;
					padding-right: clamp($size-px-2, 3cqi, $size-3);
				}

				dt:first-of-type,
				dt:first-of-type + dd {
					border-top: none;
				}

				dd {
					grid-column: 2;
				}

				dt,
				dt + dd {
					border-top: 1px solid #dcdcdc;
				}
			}

			// Stack definition list when space is very tight (narrow viewport and/or large text scale)
			@container (max-inline-size: 14.5em) {
				dl {
					grid-template-columns: minmax(0, 1fr);
					width: 100%;
					padding-inline: 0;
					text-align: center;
					text-wrap: balance;

					dt {
						text-align: center;
						padding-right: 0;
						padding-bottom: $size-1;
					}

					dd {
						grid-column: 1;
						padding-top: 0;
					}

					dt + dd {
						border-top: none;
					}
				}
			}
		}
	}

	d-header {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		padding: 0;
		background-position: center;

		& * {
			color: var(--header-text-color, white);
			text-shadow:
				0 0 8px rgba(0, 0, 0, 0.7),
				0 1px 3px rgba(0, 0, 0, 0.9);
		}

		// Bottom gradient scrim for text readability over images
		&::after {
			content: '';
			position: absolute;
			inset: 0;
			background: linear-gradient(to bottom, transparent 40%, rgba(0, 0, 0, 0.45) 100%);
			pointer-events: none;
			z-index: 0;
		}

		// Ensure content sits above the scrim
		& > * {
			position: relative;
			z-index: 1;
		}

		lang-switch {
			position: absolute;
			top: $size-2;
			right: $size-2;
			z-index: 2;
		}

		.lang-toggle {
			all: unset;
			display: inline;
			cursor: pointer;
			font-size: 0.5em;
			vertical-align: middle;
			opacity: 0.5;
			margin-left: 0.3em;
			transition: opacity 0.15s;
			user-select: none;

			&:hover,
			&:focus-visible {
				opacity: 1;
			}
		}

		.lang-alt {
			display: none;
			font-size: 0.5em;
			font-style: italic;
			font-weight: normal;
		}

		/* Hover: faint preview */
		.lang-toggle:hover + .lang-alt {
			display: block;
			opacity: 0.4;
		}

		/* Pinned: full display, wins over hover */
		.lang-toggle.toggled + .lang-alt {
			display: block;
			opacity: 0.7;
		}
	}

	d-footer {
		content {
			display: grid;
			grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
			grid-template-rows: repeat(20, auto);
			column-gap: $size-3;
		}

		:global {
			d-section {
				grid-row: span 2;
				display: grid;
				grid-template-rows: subgrid;
			}
			--app-muted-color: color-mix(in srgb, var(--app-color) 30%, transparent);

			:where(d-article, address, blockquote, dl, figure, form, ol, p, pre, table, ul)
				~ :is(h1, h2, h3, h4, h5, h6) {
				margin-top: $size-4;
			}

			h1 {
				grid-row: 1;
				align-self: end;
				margin-bottom: $size-1;

				color: var(--app-muted-color);
				font-size: $font-size-1;
			}

			div {
				grid-row: 2;

				ul {
					padding: 0;
				}

				li {
					list-style: none; /* Removes the bullets */

					a {
						text-decoration: none; /* Removes underline */
						color: var(--app-muted-color);

						&:hover {
							text-decoration: underline; /* Adds underline on hover */
						}
					}
				}
			}
		}
	}

	:global {
		// Based on: https://css-generators.com/tooltip-speech-bubble
		/* HTML: <div class="tooltip">This is a Tooltip with a border and with a border radius. Border and background have a solid coloration</div> */
		.tooltip {
			//color: #fff;
			font-size: $font-size-2;
			//font-weight: $font-weight-9;
			//max-width: 22ch;
			width: fit-content;
			max-width: 100%;
			text-align: center;

			margin: auto;
			margin-bottom: $size-2;
		}
		.tooltip {
			/* triangle dimension */
			--a: 90deg; /* angle */
			--h: #{$size-2}; /* height */

			--p: 50%; /* triangle position (0%:left 100%:right) */
			--r: #{$size-2}; /* the radius */
			--b: 2px; /* border width  */
			--c1: color-mix(in srgb, var(--app-color) 60%, transparent);
			--c2: var(--app-card-section-bg);

			padding: $size-1 $size-3;
			border-radius: var(--r) var(--r) min(var(--r), 100% - var(--p) - var(--h) * tan(var(--a) / 2))
				min(var(--r), var(--p) - var(--h) * tan(var(--a) / 2)) / var(--r);
			clip-path: polygon(
				0 100%,
				0 -50%,
				100% -50%,
				100% 100%,
				min(100%, var(--p) + var(--h) * tan(var(--a) / 2)) 100%,
				var(--p) calc(100% + var(--h)),
				max(0%, var(--p) - var(--h) * tan(var(--a) / 2)) 100%
			);
			background: var(--c1);
			border-image: conic-gradient(var(--c1) 0 0) fill 0 / var(--r)
				max(0%, 100% - var(--p) - var(--h) * tan(var(--a) / 2)) 0
				max(0%, var(--p) - var(--h) * tan(var(--a) / 2)) / 0 0 var(--h) 0;
			position: relative;
		}
		.tooltip:before {
			content: '';
			position: absolute;
			z-index: -1;
			inset: 0;
			padding: var(--b);
			border-radius: inherit;
			clip-path: polygon(
				0 100%,
				0 0,
				100% 0,
				100% 100%,
				min(
						100% - var(--b),
						var(--p) + var(--h) * tan(var(--a) / 2) - var(--b) * tan(45deg - var(--a) / 4)
					)
					calc(100% - var(--b)),
				var(--p) calc(100% + var(--h) - var(--b) / sin(var(--a) / 2)),
				max(
						var(--b),
						var(--p) - var(--h) * tan(var(--a) / 2) + var(--b) * tan(45deg - var(--a) / 4)
					)
					calc(100% - var(--b))
			);
			background: var(--c2) content-box;
			border-image: conic-gradient(var(--c2) 0 0) fill 0 / var(--r)
				max(var(--b), 100% - var(--p) - var(--h) * tan(var(--a) / 2)) 0
				max(var(--b), var(--p) - var(--h) * tan(var(--a) / 2)) / 0 0 var(--h) 0;
		}

		.dancer-icon {
			display: inline-flex;
			align-items: flex-end;
			justify-content: center;
			position: relative;
			width: 2.2em;
			height: 2.2em;
			vertical-align: middle;
			overflow: visible;
		}
		.dancer-icon::before {
			content: '';
			position: absolute;
			inset: 0;
			border-radius: 50%;
		}
		.dancer-follow::before {
			background: radial-gradient(
				circle,
				rgba(255, 105, 180, 0.55) 0%,
				rgba(255, 105, 180, 0.15) 55%,
				transparent 70%
			);
		}
		.dancer-lead::before {
			background: radial-gradient(
				circle,
				rgba(65, 135, 255, 0.55) 0%,
				rgba(65, 135, 255, 0.15) 55%,
				transparent 70%
			);
		}
		.dancer-icon img {
			position: relative;
			height: 3.5em;
			width: auto;
			object-fit: contain;
			object-position: bottom;
			filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.3)) drop-shadow(0 0 3px rgba(0, 0, 0, 0.15));
		}
	}

	wrap-confetti {
		position: fixed;
		inset: 0;
		top: -50px;
		height: calc(50vh + 50px);

		z-index: 9999;

		display: flex;
		justify-content: center;
		overflow: visible;
		pointer-events: none;
	}
</style>
