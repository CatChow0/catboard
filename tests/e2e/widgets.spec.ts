// Integration widgets against the fake services.
import { test, expect, setDashboard, openSettings, tile } from './fixtures';

test('PsiTransfer: pick files, send, get a link', async ({ page }) => {
	await setDashboard(page, [tile('p', 'psitransfer', 0, 0, 4, 3)]);
	await page.goto('/');
	await page.evaluate(() => localStorage.removeItem('catboard:psitransfer-history'));
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.ps-zone')]);
	expect(chooser.isMultiple()).toBe(true);
	await chooser.setFiles([
		{ name: 'report.txt', mimeType: 'text/plain', buffer: Buffer.from('CatBoard report\n') },
		{ name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(900 * 1024, 7) }
	]);
	await expect(page.locator('.ps-files li')).toHaveCount(2);
	await page.selectOption('.ps-opts select', '86400');
	await page.click('.ps-actions .ps-btn.primary');
	await expect(page.locator('.ps-done')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('.ps-url')).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{12}$/);
	await page.reload();
	await expect(page.locator('.ps-history li')).toHaveCount(1);
});

test('Jenkins: Run opens the parameter form with the defaults and queues a build', async ({ page }) => {
	await setDashboard(page, [tile('j', 'jenkins', 0, 0, 4, 3, { job: 'team/deploy' })]);
	await page.goto('/');
	await page.click('.jk-tile .run');
	await expect(page.locator('.wm input[type="text"]')).toHaveValue('prod-1');
	await page.selectOption('.wm select', 'staging');
	await page.click('.wm-save');
	await expect(page.locator('.jk-tile .msg')).toHaveText('Queued');
	await expect(page.locator('.jk-tile .jb li').first()).toBeVisible({ timeout: 20_000 });
});

test('Proxmox: start a guest, confirm before stopping one', async ({ page }) => {
	await setDashboard(page, [tile('x', 'proxmox', 0, 0, 5, 4, { clusterId: 'c1' })], [{ id: 'np', type: 'navbar-proxmox', col: 2, colSpan: 2, config: { clusterId: 'c1' } }]);
	await page.goto('/');
	await expect(page.locator('.px-tile .px-guests li')).toHaveCount(3);
	const row = (name: string) => page.locator('.px-tile .px-guests li', { hasText: name });
	const stopped = (await row('windows-11').locator('.dot.running').count()) ? 'home-assistant' : 'windows-11';
	if (stopped === 'home-assistant') {
		await row('home-assistant').locator('button[title^="Shut down"]').click();
		await page.click('.wm-save');
	}
	await row('windows-11').locator('button[title^="Start"], button[title^="Shut down"]').first().click();
	if (await page.locator('.wm').count()) await page.click('.wm-save');
	await expect(page.locator('.px-tile .px-msg')).toContainText('sent');

	await row('pihole').locator('button[title^="Shut down"]').click();
	await expect(page.locator('.wm')).toContainText('Shut down pihole?');
	await page.click('.wm .btn-ghost:has-text("Force stop")');
	await expect(page.locator('.wm')).toContainText('Stop pihole?');
	await page.click('.wm-save');
	await expect(page.locator('.px-tile .px-msg')).toContainText('stop sent');
	await expect(row('pihole').locator('.dot.running')).toHaveCount(0, { timeout: 10_000 });

	await page.click('.px-widget');
	await expect(page.locator('.pop-title')).toHaveText('Lab');
	await expect(page.locator('.pop .px-guests li')).toHaveCount(3);
});

test('Portainer: stop a stack after confirming, start it again', async ({ page }) => {
	await setDashboard(page, [tile('pt', 'portainer', 0, 0, 5, 3)]);
	await page.goto('/');
	const webapp = page.locator('.pt-tile .pt-stacks li', { hasText: 'webapp' });
	await webapp.locator('button[title^="Stop"]').click();
	await expect(page.locator('.wm')).toContainText('Stop webapp?');
	await page.click('.wm-save');
	await expect(page.locator('.pt-tile .pt-msg')).toHaveText('webapp stopped');
	await webapp.locator('button[title^="Start"]').click();
	await expect(page.locator('.pt-tile .pt-msg')).toHaveText('webapp started');
});

test('Immich and Nextcloud show their data', async ({ page }) => {
	await setDashboard(page, [tile('im', 'immich', 0, 0, 5, 3), tile('nc', 'nextcloud', 5, 0, 5, 3, { showServer: true })]);
	await page.goto('/');
	await expect(page.locator('.im-tile .im-strip img')).toHaveCount(3);
	await expect.poll(() => page.locator('.im-tile .im-strip img').evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
	await expect(page.locator('.im-tile .im-stats')).toContainText('3photos');
	await expect(page.locator('.nc-tile .nc-files li a').first()).toContainText('budget.csv');
	await expect(page.locator('.nc-tile .nc-server')).toContainText('v31.0.1');
});

test('Settings > Integrations: toggle field and Test connection', async ({ page }) => {
	await page.goto('/');
	await openSettings(page);
	await page.click('.tab:has-text("Integrations")');
	await page.click('.ip-row:has-text("Proxmox")');
	const toggle = page.locator('.ip-detail label.toggle-switch', { hasText: 'Skip TLS' });
	await expect(toggle.locator('input')).toBeChecked();
	await page.click('button:has-text("Test connection")');
	await expect(page.locator('.ip-detail')).toContainText('Proxmox VE 8.2.4');
	await toggle.click();
	await page.click('button:has-text("Test connection")');
	await expect(page.locator('.ip-detail')).toContainText('TLS error');
});

test('Gitea shows repositories, open issues and pull requests', async ({ page }) => {
	await setDashboard(page, [tile('gt', 'gitea', 0, 0, 5, 4)]);
	await page.goto('/');
	const w = page.locator('.cb-item-gitea');
	await expect(w.getByText('ann/catboard')).toBeVisible();
	await expect(w.getByText('3 issues')).toBeVisible();
	await expect(w.getByText('1 PR')).toBeVisible();
	await expect(w.locator('a', { hasText: 'Add French' })).toHaveAttribute('href', 'https://git.example.com/ann/catboard/pulls/8');
});

test('Deezer releases appear in New releases and the calendar', async ({ page }) => {
	await setDashboard(page, [
		tile('nr', 'arr-releases', 0, 0, 5, 3, { integrations: { deezer: true }, days: 30, limit: 10 }),
		tile('cal', 'calendar', 5, 0, 5, 3, { integrations: { deezer: true } })
	]);
	await page.goto('/');
	const releases = page.locator('.cb-item-arr-releases');
	await expect(releases.getByText('Owned Album')).toBeVisible();
	await expect(releases.getByText('Album', { exact: true })).toBeVisible();
	await expect(releases.getByText('Guest Spot')).toHaveCount(0);
	await expect(page.locator('.cb-item-calendar .entry-dot').first()).toBeVisible();
});

test('LSS: model, memory bars, settings menu, stop with confirmation then start', async ({ page }) => {
	await setDashboard(page, [tile('l', 'lss', 0, 0, 4, 3)]);
	await page.goto('/');
	const w = page.locator('.cb-item-lss');
	await expect(w.locator('.lss-title')).toHaveText('Qwen4-35B');
	await expect(w.locator('.lss-state')).toHaveText('Loaded');
	await expect(w.locator('.lss-bar-row')).toHaveCount(2);
	await expect(w.locator('.lss-bar-row').first()).toContainText('5.3 / 6.0 GB');
	await expect(w.locator('.lss-chip', { hasText: 'Context' })).toContainText('64K');

	await w.locator('.lss-menu-btn').click();
	await page.locator('.cm-item', { hasText: 'KV cache' }).click();
	await page.locator('.cm-item', { hasText: 'f16' }).click();
	await expect(w.locator('.lss-msg.warn')).toHaveText('Restart to apply the new settings');

	await w.getByRole('button', { name: 'Stop' }).click();
	await page.locator('.wm-save').click();
	await expect(w.locator('.lss-state')).toHaveText('Not loaded');
	await w.getByRole('button', { name: 'Start' }).click();
	await expect(w.locator('.lss-state')).toHaveText('Loaded');
});

test('LSS: unchecked sections and small tiles hide their parts', async ({ page }) => {
	await setDashboard(page, [
		tile('small', 'lss', 0, 0, 2, 1),
		tile('nomem', 'lss', 4, 0, 4, 3, { sections: { memory: false, menu: false } })
	]);
	await page.goto('/');
	const small = page.locator('.cb-item-lss').first();
	await expect(small.locator('.lss-title')).toHaveText('Qwen4-35B');
	await expect(small.locator('.lss-bar-row, .lss-actions, .lss-menu-btn, .lss-details')).toHaveCount(0);
	const nomem = page.locator('.cb-item-lss').nth(1);
	await expect(nomem.locator('.lss-actions')).toBeVisible();
	await expect(nomem.locator('.lss-bar-row, .lss-menu-btn')).toHaveCount(0);
});

test('LSS: the tile grows with its size, 2×2 to 4×4', async ({ page }) => {
	await setDashboard(page, [tile('s2', 'lss', 0, 0, 2, 2), tile('s3', 'lss', 2, 0, 3, 3), tile('s4', 'lss', 5, 0, 4, 4)]);
	await page.goto('/');
	const [s2, s3, s4] = [0, 1, 2].map((i) => page.locator('.cb-item-lss').nth(i));
	await expect(s2.locator('.lss-bar-row')).toHaveCount(2);
	await expect(s2.locator('.lss-actions, .lss-menu-btn, .lss-details, .lss-gauges')).toHaveCount(0);
	await expect(s3.locator('.lss-actions')).toBeVisible();
	await expect(s3.locator('.lss-menu-btn')).toBeVisible();
	await expect(s3.locator('.lss-details')).toBeVisible();
	await expect(s3.locator('.lss-gauges')).toHaveCount(0);
	await expect(s4.locator('.lss-gauge')).toHaveCount(3);
	await expect(s4.locator('.lss-gauge.speed .top')).toHaveText('20tok/s');
	await expect(s4.locator('.lss-gauge.ctx .top')).toHaveText('28%');
	await expect(s4.locator('.lss-gauge.ctx .bottom')).toHaveText('36.1K/128K');
	await expect(s4.locator('.lss-gauge.tokens .top')).toHaveText('84.2K');
	await expect(s4.locator('.lss-gauge.tokens .bottom')).toHaveText('1.3M');
	await s4.screenshot({ path: 'test-results/lss-4x4.png' });
});

// The owner's dashboard: 2560 px screen, 16 columns, 62 px rows with 10 px gaps,
// the LSS tile 4×4 inside a compact group of 16×4 — cells ~2.5× wider than tall.
test('LSS: real dashboard size (wide cells): icons in the header, big gauges, nothing spills', async ({ page }) => {
	await page.setViewportSize({ width: 2560, height: 1440 });
	await setDashboard(page, [
		{ id: 'g', type: 'group-standard', title: 'Group', col: 0, row: 0, colSpan: 16, rowSpan: 4, config: { compact: true }, children: [tile('l', 'lss', 6, 0, 4, 4)] }
	]);
	const layout = await (await page.request.get('/api/layout?dashboard=main')).json();
	layout.grid = { ...layout.grid, cellSize: 61, gap: 12, breakpoints: [{ minWidth: 0, columns: 4, id: 'mobile', name: 'mobile' }, { minWidth: 800, columns: 8, id: 'tablet', name: 'tablet' }, { minWidth: 1200, columns: 16, id: 'desktop', name: 'pc' }] };
	layout.layouts.desktop.grid = { cellSize: 62, gap: 10 };
	expect((await page.request.put('/api/layout?dashboard=main', { data: layout })).ok()).toBe(true);
	await page.goto('/');
	const w = page.locator('.cb-item-lss');
	await expect(w.locator('.lss-gauge')).toHaveCount(3);
	const box = (await w.boundingBox())!;
	expect(box.width / box.height).toBeGreaterThan(1.8);
	// Buttons as icons in the header, no row of buttons under the gauges.
	await expect(w.locator('.lss-head').getByRole('button', { name: 'Restart' })).toBeVisible();
	await expect(w.locator('.lss-head').getByRole('button', { name: 'Stop' })).toBeVisible();
	await expect(w.locator('.lss-actions')).toHaveCount(0);
	const rings = await w.locator('.lss-ring').evaluateAll((els, tileBottom) =>
		els.map((r) => {
			const b = r.getBoundingClientRect();
			const inside = [...r.querySelectorAll('.top, .bottom')].every((t) => {
				const x = t.getBoundingClientRect();
				return t.scrollWidth <= Math.ceil(x.width) + 1 && x.left >= b.left - 1 && x.right <= b.right + 1;
			});
			return { size: Math.round(b.height), inside, below: b.bottom <= tileBottom };
		}), box.y + box.height);
	for (const r of rings) {
		expect(r.inside).toBe(true);
		expect(r.below).toBe(true);
		expect(r.size).toBeGreaterThanOrEqual(130);
	}
	// The name of a gauge is its tooltip.
	await expect(w.locator('.lss-gauge.ctx')).toHaveAttribute('title', /^Context — /);
	await w.screenshot({ path: 'test-results/lss-real-dashboard.png' });
});
