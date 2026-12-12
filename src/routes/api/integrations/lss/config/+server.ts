import { json, type RequestHandler } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { lssConn, applySetting } from '$lib/server/lss';
import { AppError, apiError, errorBody } from '$lib/server/api-error';

/** POST {id, value} — change a setting to one of the values /status offers (admins). Applies at the next start. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const denied = requireAdmin(locals);
	if (denied) return denied;
	const conn = await lssConn();
	if (!conn) return apiError(404, 'errors.notSetUp', { name: 'LSS' });
	const body = await request.json().catch(() => ({}));
	try {
		await applySetting(conn, String(body?.id ?? ''), String(body?.value ?? ''));
		return json({ ok: true });
	} catch (err) {
		return json(errorBody(err), { status: err instanceof AppError && err.code === 'errors.lssBadSetting' ? 400 : 502 });
	}
};
