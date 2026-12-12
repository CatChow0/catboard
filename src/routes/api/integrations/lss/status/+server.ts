import { json, type RequestHandler } from '@sveltejs/kit';
import { lssConn, status } from '$lib/server/lss';
import { apiError, errorBody } from '$lib/server/api-error';

/** GET — state, memory and settings of the llama.cpp server. */
export const GET: RequestHandler = async () => {
	const conn = await lssConn();
	if (!conn) return apiError(404, 'errors.notSetUp', { name: 'LSS' });
	try {
		return json(await status(conn), { headers: { 'Cache-Control': 'no-store' } });
	} catch (err) {
		return json(errorBody(err), { status: 502 });
	}
};
