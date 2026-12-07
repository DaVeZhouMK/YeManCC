import assert from 'node:assert/strict';

export async function radialReturnFeedback(page, input, expected, reachByDirection, mode) {
  const edit = page.locator('[data-radial-edit]');
  const record = page.locator('.radial-entry-actions').getByRole('button', { name: /录制呼出按键/ });
  const editor = page.getByRole('dialog', { name: '编辑触摸轮盘' });
  const recorder = page.locator('.editor-overlay');
  const preview = page.locator('[data-radial-preview]');
  const upper = page.locator('#radial-return-upper button');
  const sounds = () => page.evaluate(() => window.__sectionFeedback.sounds.slice());
  const clear = () => page.evaluate(() => { window.__sectionFeedback.sounds.length = 0; });
  const flush = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const writes = () => page.evaluate(() => window.__previewCalls.filter(call => call.cmd === 'settings.write').length);
  const focusIs = target => target.evaluate(el => el === document.activeElement);
  const cover = () => page.evaluate(() => {
    const panel = document.createElement('div');
    panel.id = 'radial-return-upper';
    panel.dataset.gpModal = '';
    panel.style.cssText = 'position:fixed;inset:0;z-index:99999';
    const button = panel.appendChild(document.createElement('button'));
    button.textContent = 'Upper layer';
    document.body.append(panel);
    button.focus();
  });
  const uncover = () => upper.evaluate(el => el.parentElement.remove());
  const waitEditor = () => page.waitForFunction(() => document.activeElement?.matches('[data-radial-select="ymcc"]'));
  await edit.waitFor();
  const before = await writes();

  if (mode === 'radial-return-late') {
    await reachByDirection(page, input, expected, record, edit, ['left']);
    assert.deepEqual(await input('confirm'), expected('ShowModal'));
    await waitEditor();
    await page.evaluate(() => { window.__fixture.shortcutCard = { read: { mode: 'hold', calls: 0 } }; });
    await input('back');
    await page.waitForFunction(() => window.__fixture.shortcutCard.read.release);
    await editor.waitFor({ state: 'detached' });
    assert.deepEqual(await sounds(), expected('HideModal'));
    await cover(); await clear();
    await page.evaluate(() => window.__fixture.shortcutCard.read.release());
    await flush();
    assert.ok(await focusIs(upper), 'A late radial read cannot steal the new modal focus');
    assert.deepEqual(await sounds(), [], 'The read cannot replay the close cue');
    await uncover();

    await edit.tap(); await waitEditor(); await clear();
    await editor.locator('[data-editor-action="close"]').tap();
    await editor.waitFor({ state: 'detached' });
    assert.ok(await focusIs(edit), 'An ordinary close silently returns to its own entry');
    assert.deepEqual(await sounds(), expected('HideModal'));
  } else {
    await reachByDirection(page, input, expected, preview, record, ['left']);
    await cover(); await clear();
    await edit.dispatchEvent('click');
    await record.dispatchEvent('click');
    await flush();
    assert.equal(await editor.count() + await recorder.count(), 0, 'Covered radial entry cannot mount either editor');
    assert.ok(await focusIs(upper));
    assert.deepEqual(await sounds(), []);
    await uncover();

    await reachByDirection(page, input, expected, preview, record, ['left']);
    assert.deepEqual(await input('confirm'), expected('ShowModal'));
    await recorder.locator('.editor-save-state').filter({ hasText: '正在新建' }).waitFor();
    assert.deepEqual(await input('back'), expected('ShowModal'));
    const unsaved = recorder.getByRole('dialog', { name: '退出前保存修改' });
    await clear();
    await unsaved.locator('[data-close-choice="discard"]').tap();
    await recorder.waitFor({ state: 'detached' });
    assert.ok(await focusIs(record), 'Leaving the recorder returns to the recorder entry, not Edit menu');
    assert.deepEqual(await sounds(), expected('HideModal'));
  }
  assert.equal(await writes(), before, 'Opening, abandoning, and closing do not save configuration');
}
