<script lang="ts">
	import { t } from '$lib/i18n';
	import type { LssSections } from '$lib/types';

	let { config = $bindable() }: { config: { sections: LssSections } } = $props();
	const keys: (keyof LssSections)[] = ['status', 'memory', 'details', 'actions', 'menu', 'activity'];
</script>

<div class="field">
	<span>{$t('ws.sections')}</span>
	<div class="chips">
		{#each keys as key (key)}
			<label class="chip"><input type="checkbox" bind:checked={config.sections[key]} />{$t(`lss.section.${key}`)}</label>
		{/each}
	</div>
</div>
<p class="hint">{$t('lss.settingsHint')}</p>
