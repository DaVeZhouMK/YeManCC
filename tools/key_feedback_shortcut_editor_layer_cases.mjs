import assert from 'node:assert/strict';

export async function shortcutEditorLayerFeedback(page, input, expected, reachByDirection, mode) {
  const opener = page.getByRole('button', { name: '设置手柄快捷键', exact: true });
  const editor = page.locator('[data-gp-modal="controller-shortcut-editor"]');
  const top = page.locator('#shortcut-editor-test-modal button');
  const clear = () => page.evaluate(() => { window.__sectionFeedback.sounds.length = 0; });
  const sounds = () => page.evaluate(() => window.__sectionFeedback.sounds.slice());
  const writes = () => page.evaluate(() => window.__previewCalls.filter(row => row.cmd === 'settings.write').length);
  const flush = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const cover = () => page.evaluate(() => {
    const modal = document.createElement('section');
    modal.id = 'shortcut-editor-test-modal';
    modal.dataset.gpModal = '';
    modal.style.cssText = 'position:fixed;inset:0;z-index:99999';
    const button = modal.appendChild(document.createElement('button'));
    button.textContent = 'Upper layer';
    document.body.appendChild(modal);
    button.focus();
  });
  const uncover = () => page.locator('#shortcut-editor-test-modal').evaluate(el => el.remove());
  const holdRead = () => page.evaluate(() => { window.__fixture.shortcutCard = { read: { mode: 'hold', calls: 0 } }; });
  const readHeld = () => page.waitForFunction(() => typeof window.__fixture.shortcutCard.read.release === 'function');
  const release = () => page.evaluate(() => window.__fixture.shortcutCard.read.release());
  const ownsFocus = locator => locator.evaluate(el => document.activeElement === el);
  const firstRule = page.locator('.shortcut-toggle').first();
  await firstRule.waitFor();
  await flush();
  const before = await writes();

  if (mode === 'shortcut-editor-entry-layer') {
    await opener.focus(); await cover(); await clear();
    await opener.dispatchEvent('click'); await flush();
    assert.equal(await editor.count(), 0, 'Covered opener cannot mount an editor');
    assert.deepEqual(await sounds(), []);
    await uncover();

    await reachByDirection(page, input, expected, firstRule, opener, ['up', 'right', 'up']);
    assert.deepEqual(await input('confirm'), expected('ShowModal'));
    await editor.locator('.rule-row').first().waitFor();
    await input('back'); await editor.waitFor({ state: 'detached' });
    assert.deepEqual(await sounds(), expected('HideModal'));
    assert.equal(await ownsFocus(opener), true, 'Normal B silently restores the opener');

    await clear(); await opener.tap(); await editor.locator('.rule-row').first().waitFor();
    assert.deepEqual(await sounds(), expected('ShowModal'));
    const exit = editor.getByRole('button', { name: '关闭页面', exact: true });
    await clear(); await exit.evaluate(el => { el.inert = true; el.click(); }); await flush();
    assert.equal(await editor.count(), 1, 'An inert exit cannot close the editor');
    assert.deepEqual(await sounds(), []);
    await exit.evaluate(el => { el.inert = false; });
    await exit.tap(); await editor.waitFor({ state: 'detached' });
    assert.deepEqual(await sounds(), expected('HideModal'));

    await opener.tap(); await editor.locator('.rule-row').first().waitFor();
    const diagram = editor.getByRole('button', { name: '手柄图示', exact: true });
    await diagram.focus();
    assert.deepEqual(await input('confirm'), expected('DefaultOk'));
    const dropdown = page.locator('[data-gp-dropdown-menu]');
    await dropdown.waitFor();
    await exit.dispatchEvent('click');
    assert.equal(await editor.count(), 1, 'The open dropdown owns the layer, not the editor exit');
    assert.deepEqual(await input('back'), expected('DefaultOk'));
    await dropdown.waitFor({ state: 'detached' });
    assert.equal(await editor.count(), 1, 'B only dismisses the dropdown');

    const add = editor.locator('.new-action');
    await add.tap();
    const unsaved = editor.locator('[data-gp-modal="controller-editor-unsaved"]');
    const discard = unsaved.locator('[data-close-choice="discard"]');
    await exit.tap(); await unsaved.waitFor();
    await cover(); await clear();
    await discard.dispatchEvent('click');
    await unsaved.locator('[data-close-choice="cancel"]').dispatchEvent('click');
    await flush();
    assert.equal(await unsaved.count(), 1, 'An old prompt cannot discard or cancel behind another modal');
    assert.equal(await ownsFocus(top), true);
    assert.deepEqual(await sounds(), []);
    await uncover();
    await unsaved.locator('[data-close-choice="cancel"]').focus();
    assert.deepEqual(await input('back'), expected('HideModal'));
    assert.equal(await ownsFocus(exit), true, 'Cancelling returns silently to the previous editor control');
    await exit.tap(); await unsaved.waitFor(); await clear();
    await discard.tap(); await editor.waitFor({ state: 'detached' });
    assert.deepEqual(await sounds(), expected('HideModal'), 'Discard dismisses only the unsaved prompt audibly');
    assert.equal(await ownsFocus(opener), true, 'Discard returns silently to the opener');
  } else {
    await holdRead(); await clear(); await opener.tap(); await readHeld();
    assert.deepEqual(await sounds(), expected('ShowModal'));
    await cover(); await release(); await editor.locator('.rule-row').first().waitFor(); await flush();
    assert.equal(await ownsFocus(top), true, 'A late initial read must not steal the newer modal focus');
    assert.deepEqual(await sounds(), expected('ShowModal'));
    assert.deepEqual(await input('back'), []);
    assert.equal(await editor.count(), 1, 'Covered editor does not consume B');
    await uncover();
    await editor.getByRole('button', { name: '关闭页面', exact: true }).focus();
    await holdRead(); await input('back'); await readHeld(); await cover(); await release();
    await editor.waitFor({ state: 'detached' }); await flush();
    assert.equal(await ownsFocus(top), true, 'A covered close must not steal the newer modal focus');
    assert.deepEqual(await sounds(), []);
    await uncover();
  }
  assert.equal(await writes(), before, 'Opening and closing do not save settings');
}
