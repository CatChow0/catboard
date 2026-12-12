import { json, type RequestHandler } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth';
import { lssConn, action, LSS_ACTIONS, type LssAction } from '$lib/server/lss';
import { apiError, errorBody } from '$lib/server/api-error';

/** POST {action: start|stop|restart} — start, stop or restart the server (admins). */
export const POST: RequestHandler = async ({ request, locals }) => {
	const denied = requireAdmin(locals);
	if (denied) return denied;
	const conn = await lssConn();
	if (!conn) return apiError(404, 'errors.notSetUp', { name: 'LSS' });
	const act = (await request.json().catch(() => ({})))?.action as LssAction;
	if (!LSS_ACTIONS.includes(act)) return apiError(400, 'errors.lssBadAction');
	try {
		await action(conn, act);
		return json({ ok: true });
	} catch (err) {
		return json(errorBody(err), { status: 502 });
	}
};
