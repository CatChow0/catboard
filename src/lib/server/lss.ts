// LSS client: the control API of a llama.cpp server container (bearer token).
// The browser never sees the token: it gets a reduced state (LssData) and
// sends a setting id + one of the offered values, checked again here.
import { getIntegrations } from '$lib/server/config';
import { normalizeUrl } from '$lib/server/arr';
import { AppError } from '$lib/server/api-error';
import type { LssActivity, LssData, LssMemory, LssOption, LssSetting, LssSettingId } from '$lib/types';

// Status runs the lss command twice in the container: allow a slow answer.
const TIMEOUT_MS = 15_000;

export type LssConn = { base: string; token: string };
export const LSS_ACTIONS = ['start', 'stop', 'restart'] as const;
export type LssAction = (typeof LSS_ACTIONS)[number];

export function lssConnOf(c: { url: string; apiToken?: string }): LssConn {
	return { base: normalizeUrl(c.url), token: c.apiToken ?? '' };
}

export async function lssConn(): Promise<LssConn | null> {
	const c = (await getIntegrations()).lss;
	return c?.url ? lssConnOf(c) : null;
}

/** GET when body is undefined, else POST with a JSON body (the LSS API needs one). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(conn: LssConn, path: string, body?: unknown): Promise<any> {
	const res = await fetch(`${conn.base}${path}`, {
		method: body === undefined ? 'GET' : 'POST',
		headers: { Accept: 'application/json', Authorization: `Bearer ${conn.token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (res.status === 401) throw new AppError('errors.lssAuth');
	if (!res.ok) throw new AppError('errors.answeredHttp', { name: 'LSS', status: res.status });
	return res.json();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const str = (v: unknown) => (v == null ? '' : String(v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v : []);
const onOff = (on: boolean) => (on ? 'on' : 'off');

function memoryOf(m: Raw | null | undefined): LssMemory | null {
	if (!m || typeof m !== 'object' || !num(m.ramTotalMiB)) return null;
	return { ramUsedMiB: num(m.ramUsedMiB) ?? 0, ramTotalMiB: m.ramTotalMiB, vramUsedMiB: num(m.vramUsedMiB) ?? null, vramTotalMiB: num(m.vramTotalMiB) ?? null };
}

function activityOf(a: Raw | null | undefined): LssActivity | null {
	if (!a || typeof a !== 'object' || !num(a.ctxTotal)) return null;
	return {
		generating: !!a.generating,
		tokensPerSecond: num(a.tokensPerSecond) ?? null,
		ctxUsed: num(a.ctxUsed) ?? 0,
		ctxTotal: a.ctxTotal,
		generatedTotal: num(a.generatedTotal) ?? null,
		readTotal: num(a.readTotal) ?? null
	};
}

/** The settings the tray and the phone app offer, from `lss --tray-json` (+ ready, memory). */
export function toData(s: Raw): LssData {
	const settings: LssSetting[] = [];
	const add = (id: LssSettingId, current: string, options: LssOption[]) => settings.push({ id, current, options });
	add('model', str(s.modelPath), list(s.models).map((m) => ({ value: str(m.path), label: str(m.name), sizeGB: num(m.sizeGB) })));
	add('ctx', str(s.ctx), list(s.ctxPresets).map((p) => ({ value: str(p.value), label: str(p.short), fits: p.fits !== false, suggested: !!p.suggested })));
	add('kv', str(s.kv), list(s.kvTypes).map((k) => ({ value: str(k.name), label: str(k.name), note: str(k.suggestedCtx) })));
	const moe = s.moe;
	if (moe?.available) {
		const current = moe.mode === 'n' ? `n:${moe.value}` : moe.mode === 'cache' ? `cache:${moe.value}` : moe.mode === 'all' ? 'all' : 'auto';
		add('moe', current, [
			{ value: 'auto', note: str(moe.autoText) },
			{ value: 'all', vramGB: num(moe.allVramGB), fits: moe.allFits !== false },
			...list(moe.cache).map((c) => ({ value: `cache:${c.mib}`, n: num(c.mib), vramGB: num(c.vramGB), fits: c.fits !== false })),
			...list(moe.presets).map((p) => ({ value: `n:${p.n}`, n: num(p.n), vramGB: num(p.vramGB), fits: p.fits !== false }))
		]);
	}
	if (s.engram?.available) {
		const sizeGB = num(s.engram.sizeGB);
		add('engram', str(s.engram.mode), [{ value: 'ssd', sizeGB, suggested: true }, { value: 'ram', sizeGB }, { value: 'gpu', sizeGB }]);
	}
	if (s.vision?.available) add('vision', onOff(!!s.vision.enabled), [{ value: 'on', sizeGB: num(s.vision.sizeGB) }, { value: 'off' }]);
	if (s.mtp?.available) {
		const depth = num(s.mtp.depth) ?? 0;
		add('mtp', depth > 0 ? String(depth) : 'off', [{ value: 'off' }, ...[1, 2, 3, 4].map((n) => ({ value: String(n), n, suggested: n === 2 }))]);
	}
	add('ngram', onOff(!!s.ngram), [{ value: 'on' }, { value: 'off' }]);
	return {
		state: s.pid ? (s.ready ? 'loaded' : 'loading') : 'stopped',
		model: str(s.modelName),
		memory: s.pid ? memoryOf(s.memory) : null,
		activity: s.pid && s.ready ? activityOf(s.activity) : null,
		settings
	};
}

export async function status(conn: LssConn): Promise<LssData> {
	return toData(await call(conn, '/api/status'));
}

export async function action(conn: LssConn, act: LssAction): Promise<void> {
	await call(conn, `/api/${act}`, {});
}

const SET_ARG: Partial<Record<LssSettingId, string>> = { ctx: 'ctx-size', kv: 'cache-type', engram: 'engram', vision: 'vision', mtp: 'mtp', ngram: 'ngram' };

/** Applies one of the values the current state offers (checked again here, never a free value). */
export async function applySetting(conn: LssConn, id: string, value: string): Promise<void> {
	const setting = (await status(conn)).settings.find((s) => s.id === id);
	if (!setting || !setting.options.some((o) => o.value === value)) throw new AppError('errors.lssBadSetting');
	if (id === 'model') return void (await call(conn, '/api/model', { path: value }));
	if (id === 'moe') {
		const [kind, n] = value.split(':');
		return void (await call(conn, '/api/set', kind === 'cache' ? { arg: 'moe-cache-mib', value: n } : { arg: 'moe', value: n ?? kind }));
	}
	await call(conn, '/api/set', { arg: SET_ARG[id as LssSettingId], value });
}
