<script lang="ts">
	// LSS: a llama.cpp server container. The tile grows with its size (the
	// smaller side counts): 1 row the model and state, 2×2 adds VRAM / RAM,
	// 3×3 the settings summary, start / stop / restart and the settings menu
	// (admins), 4×4 the activity gauges (speed, context, tokens). Each part can
	// also be turned off in the widget settings. Every 10 s, every 3 s while the
	// model loads or answers.
	import { t, errorText } from '$lib/i18n';
	import type { LssConfig, LssData, LssOption, LssSetting, LssSettingId } from '$lib/types';
	import EditButtons from './widget/EditButtons.svelte';
	import WidgetEditModal from './widget/WidgetEditModal.svelte';
	import WidgetModal from './widget/WidgetModal.svelte';
	import ContextMenu, { type MenuItem } from './ContextMenu.svelte';
	import Glyph from '$lib/widgets/Glyph.svelte';
	import { currentUser } from '$lib/stores/dashboard';
	import { pollJson } from '$lib/utils/pollJson.svelte';

	let { config, colSpan = 4, rowSpan = 4, ondelete, itemid }: {
		config?: LssConfig;
		colSpan?: number;
		rowSpan?: number;
		ondelete?: () => void;
		itemid: string;
	} = $props();

	const poll = pollJson<LssData>(() => '/api/integrations/lss/status', (d) => (d?.state === 'loading' || d?.activity?.generating ? 3000 : 10000));
	const data = $derived(poll.data);
	const isAdmin = $derived($currentUser?.role === 'admin' || $currentUser?.role === 'mini-admin');
	const on = (k: keyof NonNullable<LssConfig['sections']>) => config?.sections?.[k] !== false;
	// Checked in the settings and enough room: 2×2, 3×3, 4×4 (80 px cells).
	const size = $derived(Math.min(colSpan, rowSpan));
	const show = $derived({
		status: on('status'),
		memory: on('memory') && size >= 2,
		details: on('details') && size >= 3,
		actions: on('actions') && isAdmin && size >= 3,
		menu: on('menu') && isAdmin && size >= 3,
		activity: on('activity') && size >= 4
	});

	let showEdit = $state(false);
	let confirmStop = $state(false);
	let busy = $state(false);
	let restartNeeded = $state(false);
	let menu = $state<{ x: number; y: number } | null>(null);
	let message = $state<{ ok: boolean; text: string } | null>(null);

	function flash(ok: boolean, text: string) {
		message = { ok, text };
		setTimeout(() => (message = null), ok ? 3000 : 6000);
	}

	async function post(path: string, body: unknown) {
		const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
		const out = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(errorText(out, res.status));
	}

	async function act(action: 'start' | 'stop' | 'restart') {
		confirmStop = false;
		busy = true;
		try {
			await post('/api/integrations/lss/action', { action });
			if (action !== 'stop') restartNeeded = false;
			flash(true, $t(`lss.sent.${action}`));
			setTimeout(() => poll.refresh(), 1500);
		} catch (e) {
			flash(false, e instanceof Error ? e.message : String(e));
		} finally {
			busy = false;
		}
	}

	async function choose(s: LssSetting, o: LssOption) {
		busy = true;
		try {
			await post('/api/integrations/lss/config', { id: s.id, value: o.value });
			if (data?.state !== 'stopped') restartNeeded = true;
			flash(true, $t('lss.saved', { setting: $t(`lss.set.${s.id}`), value: optLabel(s.id, o) }));
			poll.refresh();
		} catch (e) {
			flash(false, e instanceof Error ? e.message : String(e));
		} finally {
			busy = false;
		}
	}

	const gb = (mib: number) => (mib / 1024).toFixed(1);
	/** 834, 12.4K, 128K, 1.3M (contexts count in 1024s, token totals in 1000s). */
	function short(n: number, base = 1000): string {
		if (n < 1000) return String(Math.round(n));
		if (n < 100 * base) return `${(n / base).toFixed(1).replace(/\.0$/, '')}K`;
		if (n < base * base) return `${Math.round(n / base)}K`;
		return `${(n / base / base).toFixed(1).replace(/\.0$/, '')}M`;
	}

	function optLabel(id: LssSettingId, o: LssOption): string {
		if (id === 'moe') {
			if (o.value === 'auto') return $t('lss.moe.auto');
			if (o.value === 'all') return $t('lss.moe.all');
			return o.value.startsWith('cache:') ? $t('lss.moe.cache', { gb: gb(o.n ?? 0) }) : $t('lss.moe.n', { count: o.n ?? 0 });
		}
		if (id === 'engram') return $t(`lss.engram.${o.value as 'ssd' | 'ram' | 'gpu'}`);
		if (id === 'mtp') return o.value === 'off' ? $t('lss.off') : $t('lss.mtp.depth', { n: o.value });
		if (id === 'vision' || id === 'ngram') return $t(o.value === 'on' ? 'lss.on' : 'lss.off');
		return o.label || o.value;
	}

	function optNote(id: LssSettingId, o: LssOption): string {
		const parts: string[] = [];
		if (o.suggested) parts.push($t('lss.suggested'));
		if (o.note) parts.push(id === 'kv' ? $t('lss.ctxSuggested', { ctx: o.note }) : o.note);
		if (o.vramGB != null) parts.push($t('lss.vramGB', { gb: o.vramGB }));
		else if (o.sizeGB != null) parts.push($t('lss.gb', { gb: o.sizeGB }));
		if (o.fits === false) parts.push($t('lss.overflows'));
		return parts.join(' · ');
	}

	function currentLabel(s: LssSetting): string {
		const o = s.options.find((x) => x.value === s.current);
		return o ? optLabel(s.id, o) : s.current || '—';
	}

	const menuItems = $derived<MenuItem[]>(
		(data?.settings ?? []).map((s) => ({
			label: $t(`lss.set.${s.id}`),
			hint: currentLabel(s),
			disabled: busy || s.options.length < 2,
			children: s.options.map((o) => ({
				label: (o.value === s.current ? '✓ ' : '') + optLabel(s.id, o),
				hint: optNote(s.id, o),
				onselect: () => choose(s, o)
			}))
		}))
	);

	const DETAIL_IDS: LssSettingId[] = ['ctx', 'kv', 'moe', 'mtp', 'vision', 'ngram'];
	const details = $derived((data?.settings ?? []).filter((s) => DETAIL_IDS.includes(s.id)));

	function openMenu(e: MouseEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menu = { x: r.right - 220, y: r.bottom + 4 };
	}

	const bars = $derived.by(() => {
		const m = data?.memory;
		const list: { key: 'lss.vram' | 'lss.ram'; used: number; total: number }[] = [];
		if (m?.vramTotalMiB) list.push({ key: 'lss.vram', used: m.vramUsedMiB ?? 0, total: m.vramTotalMiB });
		if (m) list.push({ key: 'lss.ram', used: m.ramUsedMiB, total: m.ramTotalMiB });
		return list;
	});

	// Wide, short tiles (cells are often wider than tall): bars side by side and
	// the buttons as icons in the header, so the gauges get the height.
	let tileW = $state(0);
	let tileH = $state(0);
	const wide = $derived(show.activity && tileW > tileH * 1.8);

	// Speed gauge scale: the best speed seen on this page, at least 30 tok/s.
	let maxSpeed = $state(30);
	$effect(() => {
		const v = data?.activity?.tokensPerSecond;
		if (v && v > maxSpeed) maxSpeed = v;
	});

	const gauges = $derived.by(() => {
		const a = data?.activity;
		const gen = a?.generatedTotal, read = a?.readTotal;
		const speed = a?.tokensPerSecond;
		return [
			{
				key: 'speed', label: $t('lss.act.speed'), title: `${$t('lss.act.speed')} — ${$t('lss.act.speedTitle')}`, live: !!a?.generating,
				pct: speed != null ? speed / maxSpeed : 0,
				top: speed != null ? $t('lss.act.tokSec', { n: Math.round(speed) }) : '—', bottom: null as string | null
			},
			{
				key: 'ctx', label: $t('lss.act.ctx'), live: false,
				title: `${$t('lss.act.ctx')} — ${a ? $t('lss.act.ctxTitle', { used: a.ctxUsed, total: a.ctxTotal }) : '—'}`,
				pct: a && a.ctxTotal ? a.ctxUsed / a.ctxTotal : 0,
				top: a ? `${Math.round((a.ctxUsed / a.ctxTotal) * 100)}%` : '—',
				bottom: a ? `${short(a.ctxUsed, 1024)}/${short(a.ctxTotal, 1024)}` : null
			},
			{
				key: 'tokens', label: $t('lss.act.tokens'), live: false, fraction: true,
				title: `${$t('lss.act.tokens')} — ${gen != null && read != null ? $t('lss.act.tokensTitle', { generated: gen, read }) : '—'}`,
				pct: gen != null && read != null && gen + read > 0 ? gen / (gen + read) : 0,
				top: gen != null ? short(gen) : '—', bottom: read != null ? short(read) : null
			}
		];
	});

	// Ring open by 1/8 at the bottom: 315° of a circle of radius 42.
	const CIRC = 2 * Math.PI * 42;
	const ARC = (CIRC * 7) / 8;
</script>

<div class="lss-tile" bind:clientWidth={tileW} bind:clientHeight={tileH}>
	<div class="lss-inner" class:wide>
		<div class="lss-head">
			<span class="lss-icon"><Glyph name="cpu" size={16} /></span>
			{#if show.status && data}
				<span class="lss-title" title={data.model}>{data.model || 'LSS'}</span>
				<span class="lss-state {data.state}"><span class="dot"></span>{$t(`lss.state.${data.state}`)}</span>
			{:else}
				<span class="lss-title">LSS</span>
			{/if}
			<span class="lss-head-btns">
				{#if wide && show.actions && data}
					{#if data.state === 'stopped'}
						<button class="lss-icon-btn start" onclick={() => act('start')} onpointerdown={(e) => e.stopPropagation()} disabled={busy} title={$t('lss.start')} aria-label={$t('lss.start')}>
							<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z" /></svg>
						</button>
					{:else}
						<button class="lss-icon-btn" class:primary={restartNeeded} onclick={() => act('restart')} onpointerdown={(e) => e.stopPropagation()} disabled={busy} title={$t('lss.restart')} aria-label={$t('lss.restart')}>
							<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
						</button>
						<button class="lss-icon-btn stop" onclick={() => (confirmStop = true)} onpointerdown={(e) => e.stopPropagation()} disabled={busy} title={$t('lss.stop')} aria-label={$t('lss.stop')}>
							<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
						</button>
					{/if}
				{/if}
				{#if show.menu && data}
					<button class="lss-icon-btn lss-menu-btn" onclick={openMenu} onpointerdown={(e) => e.stopPropagation()} disabled={busy} title={$t('lss.menu')} aria-label={$t('lss.menu')}>
						<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
					</button>
				{/if}
			</span>
		</div>

		{#if !data}
			<p class="lss-status" class:err={!!poll.error}>{poll.error || $t('common.loading')}</p>
		{:else}
			{#if show.memory}
				<div class="lss-mem">
					{#if bars.length}
						{#each bars as b (b.key)}
							{@const pct = b.total > 0 ? Math.min(100, Math.round((b.used / b.total) * 100)) : 0}
							<div class="lss-bar-row" title={$t('lss.memTitle', { used: gb(b.used), total: gb(b.total) })}>
								<span class="lss-bar-label">{$t(b.key)}</span>
								<span class="bar" class:high={pct >= 90}><span style="width: {pct}%"></span></span>
								<span class="lss-num">{$t('lss.gb', { gb: `${gb(b.used)} / ${gb(b.total)}` })}</span>
							</div>
						{/each}
					{:else}
						<p class="lss-none">{$t('lss.state.stopped')}</p>
					{/if}
				</div>
			{/if}

			{#if show.details && details.length}
				<div class="lss-details" class:oneline={show.activity}>
					{#each details as s (s.id)}
						<span class="lss-chip" title={$t(`lss.set.${s.id}`)}><b>{$t(`lss.set.${s.id}`)}</b> {currentLabel(s)}</span>
					{/each}
				</div>
			{/if}

			{#if show.activity}
				<div class="lss-gauges">
					{#each gauges as g (g.key)}
						{@const pct = Math.max(0, Math.min(1, g.pct))}
						<div class="lss-gauge {g.key}" class:live={g.live} title={g.title} aria-label={g.label}>
							<div class="lss-ring">
								<svg viewBox="0 0 100 100" aria-hidden="true">
									<circle class="track" cx="50" cy="50" r="42" stroke-dasharray="{ARC} {CIRC}" transform="rotate(112.5 50 50)" />
									<circle class="value" cx="50" cy="50" r="42" stroke-dasharray="{ARC * pct} {CIRC}" transform="rotate(112.5 50 50)" />
								</svg>
								<div class="lss-ring-text" class:fraction={g.fraction}>
									<span class="top">{g.top}</span>
									{#if g.bottom}<span class="bottom">{g.bottom}</span>{/if}
								</div>
							</div>
						</div>
					{/each}
				</div>
			{/if}

			{#if restartNeeded && data.state !== 'stopped'}<p class="lss-msg warn">{$t('lss.restartToApply')}</p>{/if}
			{#if message}<p class="lss-msg" class:err={!message.ok}>{message.text}</p>{/if}
			{#if poll.error}<p class="lss-status err small">{poll.error}</p>{/if}

			{#if show.actions && !wide}
				<div class="lss-actions">
					{#if data.state === 'stopped'}
						<button class="start" onclick={() => act('start')} onpointerdown={(e) => e.stopPropagation()} disabled={busy}>{$t('lss.start')}</button>
					{:else}
						<button class:primary={restartNeeded} onclick={() => act('restart')} onpointerdown={(e) => e.stopPropagation()} disabled={busy}>{$t('lss.restart')}</button>
						<button class="stop" onclick={() => (confirmStop = true)} onpointerdown={(e) => e.stopPropagation()} disabled={busy}>{$t('lss.stop')}</button>
					{/if}
				</div>
			{/if}
		{/if}
	</div>
	<EditButtons label={$t('widget.lblLss')} {ondelete} onedit={() => (showEdit = true)} />
</div>

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} title={$t('lss.menu')} items={menuItems} onclose={() => (menu = null)} />
{/if}

{#if confirmStop}
	<WidgetModal title={$t('lss.confirmStop')} saveLabel={$t('lss.stop')} onclose={() => (confirmStop = false)} onsave={() => act('stop')}>
		<p class="hint">{$t('lss.stopText', { model: data?.model ?? '' })}</p>
	</WidgetModal>
{/if}

{#if showEdit}
	<WidgetEditModal type="lss" {itemid} {config} onclose={() => (showEdit = false)} />
{/if}

<style>
	.lss-tile {
		position: relative;
		height: 100%;
		background: var(--bg-card);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	.lss-inner {
		height: 100%;
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 12px;
		overflow: hidden;
		border-radius: inherit;
	}

	.lss-head {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}

	.lss-icon {
		display: flex;
		color: var(--accent);
		flex-shrink: 0;
	}

	.lss-title {
		font-weight: 600;
		font-size: 0.85rem;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	.lss-state {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		flex-shrink: 0;
		font-size: 0.72rem;
		color: var(--text-secondary);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--text-muted);
	}

	.loaded .dot {
		background: var(--success, #22c55e);
	}

	.loading .dot {
		background: var(--warning, #f59e0b);
		animation: lss-pulse 1.2s ease-in-out infinite;
	}

	@keyframes lss-pulse {
		50% {
			opacity: 0.3;
		}
	}

	.lss-head-btns {
		margin-left: auto;
		display: flex;
		gap: 2px;
		flex-shrink: 0;
	}

	.lss-icon-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: var(--radius-sm);
		color: var(--text-secondary);
		transition: background var(--transition), color var(--transition);
	}

	.lss-icon-btn:hover:not(:disabled) {
		background: color-mix(in srgb, var(--text-muted) 18%, transparent);
		color: var(--text-primary);
	}

	.lss-icon-btn.start:hover:not(:disabled),
	.lss-icon-btn.primary {
		color: var(--success, #22c55e);
	}

	.lss-icon-btn.stop:hover:not(:disabled) {
		color: var(--danger);
	}

	.lss-icon-btn:disabled {
		opacity: 0.4;
		cursor: progress;
	}

	.lss-mem {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	/* Wide tiles: VRAM and RAM on one line. */
	.wide .lss-mem {
		flex-direction: row;
		gap: 16px;
	}

	.wide .lss-bar-row {
		flex: 1;
		min-width: 0;
	}

	.lss-bar-row {
		display: grid;
		grid-template-columns: 36px 1fr auto;
		align-items: center;
		gap: 8px;
	}

	.lss-bar-label {
		font-size: 0.7rem;
		font-weight: 600;
		color: var(--text-secondary);
	}

	.bar {
		height: 6px;
		border-radius: 3px;
		background: color-mix(in srgb, var(--text-muted) 20%, transparent);
		overflow: hidden;
	}

	.bar > span {
		display: block;
		height: 100%;
		background: var(--accent);
		border-radius: inherit;
		transition: width 0.4s ease;
	}

	.bar.high > span {
		background: var(--warning, #f59e0b);
	}

	.lss-num {
		font-size: 0.7rem;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.lss-none,
	.lss-status {
		margin: 0;
		font-size: 0.75rem;
		color: var(--text-muted);
	}

	.lss-status.err {
		color: var(--danger);
	}

	.lss-status.small {
		font-size: 0.7rem;
	}

	.lss-details {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		overflow: hidden;
	}

	.lss-chip {
		padding: 1px 6px;
		border-radius: 4px;
		font-size: 0.66rem;
		white-space: nowrap;
		background: color-mix(in srgb, var(--text-muted) 15%, transparent);
		color: var(--text-primary);
	}

	.lss-chip b {
		font-weight: 500;
		color: var(--text-muted);
	}

	.lss-msg {
		margin: 0;
		font-size: 0.72rem;
		color: var(--success, #22c55e);
	}

	.lss-msg.warn {
		color: var(--warning, #f59e0b);
	}

	.lss-msg.err {
		color: var(--danger);
	}

	.lss-actions {
		margin-top: auto;
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 1fr;
		gap: 6px;
	}

	.lss-actions button {
		padding: 5px 8px;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		border-radius: var(--radius-sm);
		font-size: 0.75rem;
		font-weight: 500;
		color: var(--text-primary);
		background: color-mix(in srgb, var(--text-muted) 15%, transparent);
		transition: background var(--transition);
	}

	.lss-actions button:hover:not(:disabled) {
		background: color-mix(in srgb, var(--text-muted) 25%, transparent);
	}

	.lss-actions button.primary,
	.lss-actions button.start {
		background: color-mix(in srgb, var(--accent) 25%, transparent);
	}

	.lss-actions button.stop:hover:not(:disabled) {
		background: color-mix(in srgb, var(--danger) 25%, transparent);
	}

	.lss-actions button:disabled {
		opacity: 0.5;
		cursor: progress;
	}

	/* One line of chips when the gauges need the height. */
	.lss-details.oneline {
		flex-wrap: nowrap;
		flex-shrink: 0;
		mask-image: linear-gradient(to right, #000 90%, transparent);
	}

	/* The rings take the height left between the summary and the buttons
	   (never more than their column is wide), so wide, short tiles fit too.
	   Texts are sized on the ring (container units): nothing can spill out. */
	.lss-gauges {
		flex: 1 1 0;
		min-height: 0;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		grid-template-rows: minmax(0, 1fr);
		gap: 10px;
	}

	.lss-gauge {
		display: flex;
		flex-direction: column;
		align-items: center;
		min-width: 0;
		min-height: 0;
	}

	/* All the free height; width follows (square), capped by the column. */
	.lss-ring {
		position: relative;
		flex: 1 1 0;
		min-height: 0;
		aspect-ratio: 1;
		max-width: 100%;
		container-type: size;
	}

	.lss-ring svg {
		width: 100%;
		height: 100%;
		display: block;
	}

	.lss-ring circle {
		fill: none;
		stroke-width: 7;
		stroke-linecap: round;
	}

	.lss-ring .track {
		stroke: color-mix(in srgb, var(--text-muted) 18%, transparent);
	}

	.lss-ring .value {
		stroke: var(--accent);
		transition: stroke-dasharray 0.6s ease;
	}

	.ctx .lss-ring .value {
		stroke: var(--success, #22c55e);
	}

	.tokens .lss-ring .value {
		stroke: var(--warning, #f59e0b);
	}

	.live .lss-ring .value {
		animation: lss-pulse 1.2s ease-in-out infinite;
	}

	.lss-ring-text {
		position: absolute;
		inset: 18%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		line-height: 1.15;
		font-variant-numeric: tabular-nums;
		text-align: center;
		overflow: hidden;
	}

	.lss-ring-text .top {
		font-size: clamp(0.6rem, 15cqmin, 1.1rem);
		font-weight: 700;
		color: var(--text-primary);
		white-space: nowrap;
	}

	.lss-ring-text .bottom {
		font-size: clamp(0.5rem, 10cqmin, 0.72rem);
		color: var(--text-muted);
		white-space: nowrap;
	}

	.lss-ring-text.fraction .top {
		padding: 0 4px 2px;
		border-bottom: 1px solid color-mix(in srgb, var(--text-muted) 50%, transparent);
	}

	.lss-ring-text.fraction .bottom {
		padding-top: 2px;
		font-size: clamp(0.55rem, 12cqmin, 0.85rem);
		font-weight: 600;
		color: var(--text-secondary);
	}

</style>
