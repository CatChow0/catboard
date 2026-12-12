<script lang="ts">
	// LSS: a llama.cpp server container. Model and state, VRAM / RAM used by
	// llama.cpp, start / stop / restart and a settings menu (admins). Each part
	// can be turned off in the widget settings and only shows when the tile is
	// big enough for it. Every 10 s, every 3 s while the model loads.
	import { t, errorText } from '$lib/i18n';
	import type { LssConfig, LssData, LssOption, LssSetting, LssSettingId } from '$lib/types';
	import EditButtons from './widget/EditButtons.svelte';
	import WidgetEditModal from './widget/WidgetEditModal.svelte';
	import WidgetModal from './widget/WidgetModal.svelte';
	import ContextMenu, { type MenuItem } from './ContextMenu.svelte';
	import Glyph from '$lib/widgets/Glyph.svelte';
	import { currentUser } from '$lib/stores/dashboard';
	import { pollJson } from '$lib/utils/pollJson.svelte';

	let { config, colSpan = 4, rowSpan = 3, ondelete, itemid }: {
		config?: LssConfig;
		colSpan?: number;
		rowSpan?: number;
		ondelete?: () => void;
		itemid: string;
	} = $props();

	const poll = pollJson<LssData>(() => '/api/integrations/lss/status', (d) => (d?.state === 'loading' ? 3000 : 10000));
	const data = $derived(poll.data);
	const isAdmin = $derived($currentUser?.role === 'admin' || $currentUser?.role === 'mini-admin');
	const on = (k: keyof NonNullable<LssConfig['sections']>) => config?.sections?.[k] !== false;
	// Checked in the settings and enough room in the tile (80 px cells).
	const show = $derived({
		status: on('status'),
		memory: on('memory') && rowSpan >= 2,
		details: on('details') && rowSpan >= 3,
		actions: on('actions') && isAdmin && rowSpan >= 2 && colSpan >= 3,
		menu: on('menu') && isAdmin && colSpan >= 3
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
</script>

<div class="lss-tile">
	<div class="lss-inner">
		<div class="lss-head">
			<span class="lss-icon"><Glyph name="cpu" size={16} /></span>
			{#if show.status && data}
				<span class="lss-title" title={data.model}>{data.model || 'LSS'}</span>
				<span class="lss-state {data.state}"><span class="dot"></span>{$t(`lss.state.${data.state}`)}</span>
			{:else}
				<span class="lss-title">LSS</span>
			{/if}
			{#if show.menu && data}
				<button class="lss-menu-btn" onclick={openMenu} onpointerdown={(e) => e.stopPropagation()} disabled={busy} title={$t('lss.menu')} aria-label={$t('lss.menu')}>
					<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
				</button>
			{/if}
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
				<div class="lss-details">
					{#each details as s (s.id)}
						<span class="lss-chip" title={$t(`lss.set.${s.id}`)}><b>{$t(`lss.set.${s.id}`)}</b> {currentLabel(s)}</span>
					{/each}
				</div>
			{/if}

			{#if restartNeeded && data.state !== 'stopped'}<p class="lss-msg warn">{$t('lss.restartToApply')}</p>{/if}
			{#if message}<p class="lss-msg" class:err={!message.ok}>{message.text}</p>{/if}
			{#if poll.error}<p class="lss-status err small">{poll.error}</p>{/if}

			{#if show.actions}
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

	.lss-menu-btn {
		margin-left: auto;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		flex-shrink: 0;
		border-radius: var(--radius-sm);
		color: var(--text-secondary);
		transition: background var(--transition), color var(--transition);
	}

	.lss-menu-btn:hover:not(:disabled) {
		background: color-mix(in srgb, var(--text-muted) 18%, transparent);
		color: var(--text-primary);
	}

	.lss-mem {
		display: flex;
		flex-direction: column;
		gap: 6px;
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
</style>
