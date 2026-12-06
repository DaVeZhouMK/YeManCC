import assert from 'node:assert/strict';

export async function steamMappingReturnFeedback(page, input, expected, reachByDirection) {
  const integration = page.locator('[data-settings-section="integration"]');
  const opener = page.getByRole('button', { name: '设置映射', exact: true });
  const neighbor = page.locator('[data-steam-setting="menu-game-id-repair"]').getByRole('switch');
  const editor = page.locator('[data-gp-modal="controller-shortcut-editor"]');
  const exit = editor.getByRole('button', { name: '关闭页面', exact: true });
  const readied = () => editor.locator('[data-rule-id="feedback-rule"]').waitFor();
  const focusIs = target => target.evaluate(el => document.activeElement === el);
  const flush = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const heard = () => page.evaluate(() => window.__sectionFeedback.sounds.slice());
  const clear = () => page.evaluate(() => { window.__sectionFeedback.sounds.length = 0; });
  const changes = () => page.evaluate(() => window.__previewCalls.filter(call => call.cmd === 'settings.write' || call.cmd === 'input.frontendButton').length);
  const upper = page.locator('#steam-mapping-upper button');
  const cover = () => page.evaluate(() => {
    const panel = document.createElement('div');
    panel.id = 'steam-mapping-upper';
    panel.dataset.gpModal = '';
    panel.style.cssText = 'position:fixed;inset:0;z-index:99999';
    const button = panel.appendChild(document.createElement('button'));
    button.textContent = 'Upper layer';
    document.body.append(panel);
    button.focus();
  });
  await integration.tap();
  await opener.waitFor();
  const before = await changes();
  await reachByDirection(page, input, expected, neighbor, opener, ['down']);
  assert.deepEqual(await input('confirm'), expected('ShowModal'));
  await readied();
  await input('back');
  await editor.waitFor({ state: 'detached' });
  assert.deepEqual(await heard(), expected('HideModal'));
  assert.ok(await focusIs(opener), 'B silently returns to the original Steam mapping entry');
  assert.deepEqual(await input('back'), expected('BasicNav'));
  assert.ok(await focusIs(integration), 'A second B returns from the mapping row to its section');

  await clear(); await opener.tap(); await readied();
  assert.deepEqual(await heard(), expected('ShowModal'));
  await clear(); await exit.tap(); await editor.waitFor({ state: 'detached' });
  assert.deepEqual(await heard(), expected('HideModal'));
  assert.ok(await focusIs(opener), 'Touch close also restores the original entry');

  await opener.tap(); await readied();
  await page.evaluate(() => { window.__fixture.shortcutCard = { read: { mode: 'hold', calls: 0 } }; });
  await input('back');
  await page.waitForFunction(() => window.__fixture.shortcutCard.read.release);
  await cover();
  await page.evaluate(() => window.__fixture.shortcutCard.read.release());
  await editor.waitFor({ state: 'detached' }); await flush();
  assert.ok(await focusIs(upper), 'Covered close and mapping refresh cannot steal the new focus');
  assert.deepEqual(await heard(), []);
  assert.equal(await changes(), before, 'Opening and closing neither writes settings nor sends a Steam command');
}
