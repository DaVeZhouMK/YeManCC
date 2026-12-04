import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { buildEditorPreview } from './controller_shortcut_editor_preview.mjs';

assert(process.argv[2], 'Specify a fresh output directory');
const pickerOnly = process.argv.includes('--output-picker');
const triggerOnly = process.argv.includes('--trigger-timing');
const parametersOnly = process.argv.includes('--action-parameters');
const reloadOnly = process.argv.includes('--draft-reload');
const resetOnly = process.argv.includes('--reset-preview');
const disclosureOnly = process.argv.includes('--disclosure');
assert(process.argv.length === 3 || (process.argv.length === 4 && (pickerOnly || triggerOnly || parametersOnly || reloadOnly || resetOnly || disclosureOnly)), 'Unknown sequence feedback selection');
const out = path.resolve(process.argv[2]);
fs.mkdirSync(out);
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(path.join(runtime, '_sequence-feedback.cjs'))('playwright');
const initial = { version: 1, steps: [{ keys: [{ actionId: 'keyboard.letter', code: 'KeyA' }], holdMs: 80 }], mode: 'once', repeatCount: 1, intervalMs: 150 };
const rule = { id: 'sequence-test', origin: 'custom', enabled: true, actionId: 'keyboard.letter', inputs: [{ source: 'controller', code: 'y' }], trigger: 'repeat', holdMs: 300, intervalMs: 180, params: { key: 'KeyA', keySequence: JSON.stringify(initial), future: 'preserve' } };
const settingsPath = path.join(out, 'memory-settings.json');
const initialRule = disclosureOnly ? { ...rule, actionId: 'display.frameRateControl', trigger: 'press', params: { operation: 'toggle', fps: '60' } } : rule;
fs.writeFileSync(settingsPath, JSON.stringify({ input: { buttonMapping: { rules: { shortcutRulesInitialized: true, shortcutRules: [initialRule] } } }, gamepad: {}, quickApps: { apps: [] } }));
const preview = path.join(out, 'editor');
await buildEditorPreview({ settingsPath, out: preview, withGamepadEngine: true, recordingFeedback: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const checks = [], errors = [];
let page, scenario;
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true });
  page.setDefaultTimeout(5500);
  page.on('pageerror', error => errors.push(String(error)));
  const controller = action => page.evaluate(action => window.__editorPreview.controllerAction(action), action);
  const snapshot = () => page.evaluate(() => {
    const p = window.__editorPreview;
    return { cues: p.recordingCues, writes: p.writes, syncs: p.nativeWrites, rule: structuredClone(p.settings.input.buttonMapping.rules.shortcutRules[0]) };
  });
  const cue = name => ({ cue: name, document: 'controller-recording-fixture', power: [7, 2, 10] });
  const expectCues = async (...expected) => assert.deepEqual((await snapshot()).cues, expected.map(cue), scenario);
  const resetCues = () => page.evaluate(() => { window.__editorPreview.recordingCues = []; });
  const row = index => page.locator('.sequence-step').nth(index);
  const action = (index, name) => row(index).getByRole('button', { name, exact: true });
  const button = name => page.locator('.sequence-ending').getByRole('button', { name, exact: true });
  const once = button('执行一次'), toggle = button('循环 · 再按停止');
  const add = page.locator('.sequence-add-delay'), addKey = page.locator('.sequence-add-key');
  const confirm = page.locator('.keyboard-combo-confirm'), keyboard = page.locator('.keyboard-output-dialog');
  const apply = page.locator('[data-editor-action=apply]');
  const summary = page.locator('.output-summary');
  const key = code => keyboard.locator(`[data-key-code="${code}"]:is(button)`);
  if (disclosureOnly) for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
    const disclosure = page.locator('.output-help > summary');
    const body = page.locator('.output-help > .field-hint');
    await disclosure.waitFor();
    const initial = await snapshot();
    const check = async (label, action, open, ...cues) => {
      scenario = `${height}: ${label}`;
      await resetCues();
      await action();
      assert.equal(await disclosure.evaluate(el => el.parentElement.open), open, scenario);
      assert.equal(await body.isVisible(), open, scenario);
      await expectCues(...cues);
      const { writes, syncs, rule } = await snapshot();
      assert.deepEqual({ writes, syncs, rule }, { writes: 0, syncs: 0, rule: initial.rule }, scenario);
      checks.push(scenario);
    };
    await check('touch expands', () => disclosure.tap(), true, 'DefaultOk');
    await check('touch collapses', () => disclosure.tap(), false, 'DefaultOk');
    await check('direction reaches the collapsed disclosure', async () => {
      await summary.focus();
      await controller('nav-down');
      assert(await disclosure.evaluate(el => el === document.activeElement));
    }, false, 'BasicNav');
    await check('A expands', () => controller('confirm'), true, 'DefaultOk');
    await check('A collapses', () => controller('confirm'), false, 'DefaultOk');
    await check('keyboard preserves native activation', () => disclosure.press('Space'), true, 'DefaultOk');
    await check('scripted click still toggles silently', () => disclosure.evaluate(el => el.click()), false);
    await check('canceled touch does not change the disclosure', async () => {
      await disclosure.evaluate(el => el.addEventListener('click', event => event.preventDefault(), { capture: true, once: true }));
      await disclosure.tap();
    }, false);
    await check('covered A cannot reach the disclosure', async () => {
      await disclosure.focus();
      await page.evaluate(() => {
        const cover = document.createElement('div');
        cover.id = 'disclosure-cover';
        cover.dataset.gpModal = '';
        cover.style.cssText = 'position:fixed;inset:0;z-index:2000';
        cover.append(document.createElement('button'));
        document.body.append(cover);
      });
      await controller('confirm');
      await disclosure.evaluate(el => el.click());
      await page.locator('#disclosure-cover').evaluate(el => el.remove());
    }, false);
    await check('old power stamp changes the disclosure without a cue', async () => {
      await disclosure.focus();
      await page.evaluate(() => window.__editorPreview.controllerAction('confirm', [6, 2, 10]));
    }, true);
    await check('fresh A after a stale press confirms once', () => controller('confirm'), false, 'DefaultOk');
    await check('retired editor does not send a cue', async () => {
      const oldNode = await disclosure.elementHandle();
      await page.evaluate(() => window.__editorPreview.setCatalog('none'));
      await oldNode.evaluate(el => {
        if (el.isConnected) throw Error('Old editor is still connected');
        el.click();
      });
      await disclosure.waitFor();
    }, false);
  } else if (resetOnly) for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    for (const input of ['A', 'touch']) {
      await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
      await once.waitFor();
      const selector = page.getByRole('button', { name: '手柄图示', exact: true });
      const menu = page.locator('[role=listbox]:not([inert])');
      const option = name => menu.getByRole('option', { name, exact: true });
      const title = page.locator('.preview-column h3');
      const restore = page.locator('[data-editor-action=restore]');
      const saved = () => page.evaluate(() => {
        const p = window.__editorPreview;
        return { rules: structuredClone(p.settings.input.buttonMapping.rules.shortcutRules), revision: p.settings.input.revision, writes: p.writes, syncs: p.nativeWrites };
      });
      const click = async control => {
        if (input === 'touch') await control.tap();
        else {
          await control.scrollIntoViewIfNeeded();
          await control.focus();
          await controller('confirm');
        }
      };
      const check = async (label, run, ...cues) => {
        scenario = `${height}/${input}: ${label}`;
        await resetCues();
        await run();
        await expectCues(...cues);
        checks.push(scenario);
      };
      const open = () => click(selector);
      const base = await saved();
      await page.evaluate(() => window.__editorPreview.setPersona('xbox'));
      await check('open normalized Xbox preview', async () => {
        await open();
        assert.equal(await option('Xbox').getAttribute('aria-selected'), 'true');
        assert.equal(await title.innerText(), 'Xbox');
      }, 'DefaultOk');
      await check('same Xbox alias is silent and does not pin the inherited view', () => click(option('Xbox')));
      await page.evaluate(() => window.__editorPreview.setPersona('ps5'));
      await check('open normalized PS5 preview', async () => {
        await open();
        assert.equal(await option('PS5').getAttribute('aria-selected'), 'true');
      }, 'DefaultOk');
      await check('move direction only', async () => {
        await controller('nav-down');
        assert(await option('Xbox').evaluate(el => el === document.activeElement));
      }, 'BasicNav');
      await check('return leaves the PS5 preview unchanged', async () => {
        await controller('back');
        assert.equal(await title.innerText(), 'PS5');
      }, 'DefaultOk');
      await check('open ahead of actual diagram edit', open, 'DefaultOk');
      await check('select Steam Deck changes preview only', async () => {
        await click(option('Steam Deck'));
        assert.equal(await title.innerText(), 'Steam Deck');
        assert(await apply.isDisabled());
        assert.deepEqual(await saved(), base);
      }, 'DefaultOk');

      await check('restoring custom rules changes draft only', async () => {
        await click(restore);
        assert.equal(await page.locator('.rule-row').count(), 8);
        assert(await apply.isEnabled());
        assert.deepEqual(await saved(), base);
      }, 'DefaultOk');
      await check('repeat restore is silent with unsaved defaults', async () => {
        await click(restore);
        assert(await apply.isEnabled());
        assert.deepEqual(await saved(), base);
      });
      await click(apply);
      await page.waitForFunction(() => window.__editorPreview.nativeWrites === 1);
      await apply.evaluate(el => { if (!el.disabled) throw Error('Default save must finish'); });
      const defaults = await saved();
      await check('already saved defaults are unchanged by restore', async () => {
        await click(restore);
        assert(await apply.isDisabled());
        assert.deepEqual(await saved(), defaults);
      });

      await page.evaluate(async () => {
        const p = window.__editorPreview;
        const input = p.settings.input;
        input.buttonMapping.rules.shortcutRules[0].holdMs = 500;
        input.buttonMapping.rules.shortcutRules.push({ id: 'opaque-future', futureExtension: { keep: 'yes' } });
        input.revision++;
        await p.setCatalog('none');
      });
      await page.locator('.timing-row').filter({ hasText: '250 ms' }).waitFor();
      const legacy = await saved();
      await check('raw legacy timing is an effective repair despite equal display', async () => {
        await click(restore);
        assert(await apply.isEnabled());
        assert.deepEqual(await saved(), legacy);
      }, 'DefaultOk');
      await check('repeat raw repair emits no second confirmation', () => click(restore));
      await click(apply);
      await page.waitForFunction(() => window.__editorPreview.nativeWrites === 2);
      const repaired = await saved();
      assert.equal(repaired.rules[0].holdMs, 250);
      assert.deepEqual(repaired.rules.at(-1), { id: 'opaque-future', futureExtension: { keep: 'yes' } });
      assert.equal(repaired.writes, 2);
      await check('restored raw document stays clean', async () => {
        await click(restore);
        assert(await apply.isDisabled());
        assert.deepEqual(await saved(), repaired);
      });
      await page.evaluate(async () => {
        const p = window.__editorPreview, input = p.settings.input;
        input.buttonMapping.rules.shortcutRules[0].holdMs = 500;
        input.revision++;
        await p.setCatalog('none');
      });
      await page.locator('.timing-row').filter({ hasText: '250 ms' }).waitFor();
      await check('restage the explicit raw repair', () => click(restore), 'DefaultOk');
      await page.evaluate(() => {
        const p = window.__editorPreview, input = p.settings.input;
        input.buttonMapping.rules.shortcutRules[0].holdMs = 750;
        input.revision++;
      });
      const remote = await saved();
      await check('concurrent visible edit rejects the raw repair without overwrite', async () => {
        await click(apply);
        await page.locator('.status-bubble').filter({ hasText: '其他页面修改' }).waitFor();
        assert.deepEqual(await saved(), remote);
        assert.match(await page.locator('.timing-row').innerText(), /250 ms/);
        assert(await apply.isEnabled());
      });
    }
  } else if (reloadOnly) for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    for (const input of ['A', 'touch']) {
      await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
      await once.waitFor();
      const discard = page.locator('[data-editor-action=discard]');
      const restore = page.locator('[data-editor-action=restore]');
      const click = async control => {
        if (input === 'touch') await control.tap();
        else {
          await control.scrollIntoViewIfNeeded();
          await control.focus();
          await controller('confirm');
        }
      };
      const ports = () => page.evaluate(() => {
        const p = window.__editorPreview;
        return [p.settingsReads, p.summonReads, p.catalogReads, p.attempts || 0];
      });
      async function check(name, action, ...cues) {
        scenario = `${height}/${input}: ${name}`;
        await resetCues();
        await action();
        await expectCues(...cues);
        const state = await snapshot();
        assert.equal(state.writes, 0);
        assert.equal(state.syncs, 0);
        checks.push(scenario);
      }
      const cover = () => page.evaluate(() => {
        const el = document.createElement('div');
        el.id = 'draft-reload-cover';
        el.setAttribute('data-gp-modal', 'draft-reload-cover');
        el.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
        document.body.append(el);
      });
      const uncover = () => page.locator('#draft-reload-cover').evaluate(el => el.remove());
      const assertLoop = async () => assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
      await check('make loop draft', () => click(toggle), 'DefaultOk');
      await check('covered restore, discard and apply do not run', async () => {
        const before = await ports();
        await cover();
        for (const control of [restore, discard, apply]) await control.evaluate(el => el.click());
        await uncover();
        await assertLoop();
        assert(await apply.isEnabled());
        assert.deepEqual(await ports(), before);
      });
      await page.evaluate(() => {
        const p = window.__editorPreview;
        p.settingsReadPort = options => {
          p.requireReady = options?.requireReady;
          if (p.requireReady) throw Error('simulated read failure with runtime fallback');
          return structuredClone(p.settings);
        };
      });
      await check('fallback or failure preserves editable draft', async () => {
        const before = await ports();
        await click(discard);
        await page.locator('.status-bubble').filter({ hasText: '重新读取配置失败' }).waitFor();
        await assertLoop();
        assert(await apply.isEnabled());
        assert.equal(await page.evaluate(() => window.__editorPreview.requireReady), true);
        assert.deepEqual(await ports(), [before[0] + 1, ...before.slice(1)]);
      });
      await page.evaluate(() => {
        const p = window.__editorPreview;
        p.settingsReadPort = () => new Promise(resolve => {
          p.releaseRead = () => resolve(structuredClone(p.settings));
        });
      });
      await check('late covered read does not replace the draft', async () => {
        const before = await ports();
        await click(discard);
        await page.waitForFunction(() => window.__editorPreview.releaseRead);
        await cover();
        await page.evaluate(() => window.__editorPreview.releaseRead());
        await page.waitForFunction(() => !document.querySelector('[data-editor-action=discard]')?.disabled);
        await uncover();
        await assertLoop();
        assert.deepEqual(await ports(), [before[0] + 1, ...before.slice(1)]);
      });
      await page.evaluate(() => {
        const p = window.__editorPreview;
        p.settingsReadPort = undefined;
        p.settings.input.buttonMapping.rules.shortcutRules[0].holdMs = 750;
        p.settings.input.revision++;
      });
      await check('confirmed reload adopts the newer configuration once', async () => {
        const before = await ports();
        await click(discard);
        await page.locator('.status-bubble').filter({ hasText: '已取消全部未保存修改' }).waitFor();
        assert.equal(await once.getAttribute('aria-pressed'), 'true');
        assert.match(await page.locator('.timing-row').innerText(), /750 ms/);
        assert(await apply.isDisabled());
        assert.deepEqual(await ports(), [before[0] + 1, before[1] + 1, before[2] + 1, before[3]]);
      }, 'DefaultOk');
    }
  } else if (parametersOnly) for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    const field = label => page.locator('.parameter-grid label').filter({ hasText: label }).locator('.dd-trigger');
    const menu = page.locator('[role=listbox]:not([inert])');
    const option = name => menu.getByRole('option', { name, exact: true });
    const management = page.locator('[data-gp-modal="controller-action-management"]');
    const toggleRule = management.getByRole('switch'), deleteRule = management.locator('.action-delete');
    const row = page.locator('[data-rule-id="sequence-test"]');
    const parameterSwitch = page.locator('.parameter-grid [role=switch]');
    const dirty = () => page.locator('[data-editor-action=discard]').isEnabled();
    const focused = control => control.evaluate(el => el === document.activeElement);
    async function load(virtual, layout = 'popover', blocked = false) {
      await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
      await once.waitFor();
      await page.evaluate(async ({ virtual, layout, blocked }) => {
        const p = window.__editorPreview;
        const r = p.settings.input.buttonMapping.rules.shortcutRules[0];
        Object.assign(r, virtual ? { actionId: 'input.virtualGamepadToggle', enabled: false, trigger: 'press', params: { preset: blocked ? 'steamdeck' : 'elite', future: 'preserve' } }
          : { actionId: 'power.tdpAdjust', trigger: 'press', params: { direction: 'up', amount: '1', linearAcceleration: true, future: 'preserve' } });
        p.setLayout(layout);
        if (blocked) p.state({ virtualTargetPolicy: { steamDeckSelfOutputBlocked: true } });
        await p.setCatalog('none');
      }, { virtual, layout, blocked });
      await field(virtual ? '开启预设' : '每次调节').waitFor();
    }
    for (const input of ['A', 'touch']) {
      await load(false, input === 'A' ? 'dock' : 'popover');
      let stored = (await snapshot()).rule;
      const click = async control => {
        if (input === 'touch') await control.tap();
        else {
          await control.scrollIntoViewIfNeeded();
          await control.focus();
          await controller('confirm');
        }
      };
      async function check(label, action, cues, changed) {
        scenario = `${height}/${input}: ${label}`;
        await resetCues();
        await action();
        await expectCues(...cues);
        const state = await snapshot();
        assert.equal(state.writes, 0);
        assert.equal(state.syncs, 0);
        assert.deepEqual(state.rule, stored);
        assert.equal(await dirty(), changed);
        checks.push(scenario);
      }
      const amount = field('每次调节'), direction = field('增加方向');
      await direction.focus();
      await check('direction moves to amount with navigation cue only', async () => {
        await controller('nav-right');
        assert(await focused(amount));
      }, ['BasicNav'], false);
      await check('open parameter menu', () => click(amount), ['DefaultOk'], false);
      await check('same parameter is not edited', () => click(option('1W')), [], false);
      await check('reopen parameter', () => click(amount), ['DefaultOk'], false);
      await check('menu movement reaches new value', async () => {
        await controller('nav-down');
        assert(await focused(option('2W')));
      }, ['BasicNav'], false);
      await check('B closes parameter without changing it', async () => {
        await controller('back');
        assert(await focused(amount));
      }, ['DefaultOk'], false);
      await check('open parameter for actual change', () => click(amount), ['DefaultOk'], false);
      await check('accept amount in draft', async () => {
        await click(option('2W'));
        assert.equal(await amount.innerText(), '2W');
      }, ['DefaultOk'], true);
      await check('open management', async () => {
        await click(row);
        assert(await focused(toggleRule));
      }, ['ShowModal'], true);
      await check('covered parameter switch cannot edit', async () => {
        await parameterSwitch.evaluate(el => el.click());
        assert.equal(await parameterSwitch.getAttribute('aria-checked'), 'true');
      }, [], true);
      await check('management switch and remove cannot run under a later popup', async () => {
        await management.evaluate(el => {
          const cover = document.createElement('div');
          cover.setAttribute('data-gp-modal', 'fixture-cover');
          cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
          document.body.append(cover);
          el.querySelector('[role=switch]').click();
          el.querySelector('.action-delete').click();
          cover.remove();
        });
        assert.equal(await toggleRule.getAttribute('aria-checked'), 'true');
        assert.equal(await row.count(), 1);
      }, [], true);
      await check('disable action in draft', async () => {
        await click(toggleRule);
        assert.equal(await toggleRule.getAttribute('aria-checked'), 'false');
      }, ['ToggleOff'], true);
      await check('enable action in draft', () => click(toggleRule), ['ToggleOn'], true);
      await check('return to the original card', async () => {
        if (input === 'A') await controller('back');
        else await management.locator('.action-manage-cancel').tap();
        assert(await focused(row));
      }, ['HideModal'], true);
      await check('change boolean parameter in draft', async () => {
        await click(parameterSwitch);
        assert.equal(await parameterSwitch.getAttribute('aria-checked'), 'false');
      }, ['ToggleOff'], true);
      stored = await page.evaluate(() => {
        const p = window.__editorPreview, r = p.settings.input.buttonMapping.rules.shortcutRules[0];
        r.params.amount = '3';
        p.settings.input.revision++;
        const save = p.save;
        p.save = (...args) => { p.attempts = (p.attempts ?? 0) + 1; return save(...args); };
        return structuredClone(r);
      });
      await check('parameter conflict preserves both versions', async () => {
        await click(apply);
        await page.locator('.status-bubble').filter({ hasText: '其他页面修改' }).waitFor();
        assert.equal(await page.evaluate(() => window.__editorPreview.attempts), 1);
        assert.equal(await amount.innerText(), '2W');
      }, [], true);
      await check('reopen action for removal', () => click(row), ['ShowModal'], true);
      await check('removal is one draft confirmation, not modal close', async () => {
        await click(deleteRule);
        await row.waitFor({ state: 'detached' });
        assert.equal(await management.count(), 0);
        assert(await focused(page.locator('.new-action')));
      }, ['DefaultOk'], true);

      await load(true);
      stored = (await snapshot()).rule;
      const preset = field('开启预设');
      await check('open initially available virtual targets', () => click(preset), ['DefaultOk'], false);
      const steam = option('SteamDeck');
      await steam.evaluate((el, touch) => el.addEventListener('click', () => {
        window.__editorPreview.state({ virtualTargetPolicy: { steamDeckSelfOutputBlocked: true } });
      }, { once: true, capture: touch }), input === 'touch');
      await check('policy becomes blocked before draft acceptance', () => click(steam), [], false);
      if (await menu.count()) {
        await check('cancel menu after the blocked option retires', () => controller('back'), ['DefaultOk'], false);
      }
      await check('open revalidated virtual targets', async () => {
        await click(preset);
        assert(await menu.getByRole('option', { name: /SteamDeck.*本机不可用/ }).isDisabled());
      }, ['DefaultOk'], false);
      await check('valid virtual preset is accepted', () => click(option('PS5')), ['DefaultOk'], true);
      await check('manage with allowed preset', () => click(row), ['ShowModal'], true);
      await check('enable action using allowed preset', () => click(toggleRule), ['ToggleOn'], true);

      await load(true, 'popover', true);
      stored = (await snapshot()).rule;
      await check('open a saved disabled action with a blocked preset', () => click(row), ['ShowModal'], false);
      await check('blocked legacy preset cannot be enabled or dirty the draft', async () => {
        await click(toggleRule);
        assert.equal(await toggleRule.getAttribute('aria-checked'), 'false');
        await page.locator('.status-bubble').filter({ hasText: '本机不可用' }).waitFor();
      }, [], false);
    }
  } else if (triggerOnly) for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    const triggers = page.locator('.action-trigger-bubble');
    const trigger = label => triggers.getByRole('button', { name: label, exact: true });
    const timing = label => triggers.locator('label').filter({ hasText: label }).locator('.dd-trigger');
    const menu = page.locator('[role=listbox]:not([inert])');
    const option = label => menu.getByRole('option', { name: label, exact: true });
    const selected = () => triggers.locator('.seg-btn.active .seg-main').allTextContents();
    const load = async setup => {
      await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
      await once.waitFor();
      if (setup) await page.evaluate(setup);
    };
    const focused = control => control.evaluate(el => el === document.activeElement);
    const setPower = power => page.evaluate(power => { window.__editorPreview.recordingFeedbackPower = power; }, power);
    for (const input of ['touch', 'A']) {
      await load();
      const saved = await snapshot();
      const click = async control => {
        if (input === 'touch') await control.tap();
        else {
          await control.scrollIntoViewIfNeeded();
          await control.focus();
          await controller('confirm');
        }
      };
      const check = async (label, apply, cues, changed, settings = saved.rule) => {
        scenario = `${height}/${input}: ${label}`;
        await resetCues();
        await apply();
        await expectCues(...cues);
        const s = await snapshot();
        assert.deepEqual({ writes: s.writes, syncs: s.syncs, rule: s.rule }, { writes: 0, syncs: 0, rule: settings });
        assert.equal(await page.locator('[data-editor-action=discard]').isEnabled(), changed);
        checks.push(scenario);
      };
      const hold = timing('长按阈值'), interval = timing('连发间隔'), double = timing('双击窗口');
      await check('repeat reselect is silent', () => click(trigger('连发')), [], false);
      await check('open hold menu', () => click(hold), ['DefaultOk'], false);
      await check('same threshold closes silently', () => click(option('300 ms')), [], false);
      await check('open interval menu', () => click(interval), ['DefaultOk'], false);
      await check('repeat timing options include 40 ms', async () => {
        assert.equal(await option('40 ms').count(), 1);
        assert.equal(await option('0 ms').count(), 0);
        assert(await focused(option('40 ms')), 'legacy 180 ms is not a selectable interval');
        await controller('nav-down');
        assert(await focused(option('60 ms')));
      }, ['BasicNav'], false);
      await check('cancel interval menu', async () => {
        await controller('back');
        await menu.waitFor({ state: 'hidden' });
        assert(await focused(interval));
      }, ['DefaultOk'], false);
      await check('open interval again', () => click(interval), ['DefaultOk'], false);
      await check('apply changed interval', () => click(option('40 ms')), ['DefaultOk'], true);
      assert.equal(await interval.innerText(), '40 ms');
      await check('open hold menu for immediate repeat', () => click(hold), ['DefaultOk'], true);
      await check('accept immediate repeat', () => click(option('立即（0 ms）')), ['DefaultOk'], true);
      assert.match(await hold.innerText(), /0 ms/);
      if (input === 'A') {
        await trigger('连发').focus();
        await check('left reaches double without confirming', async () => {
          await controller('nav-left');
          assert(await focused(trigger('双击')));
          assert.deepEqual(await selected(), ['连发']);
        }, ['BasicNav'], true);
        await check('A confirms focused trigger', () => controller('confirm'), ['DefaultOk'], true);
      } else await check('touch confirms double trigger', () => click(trigger('双击')), ['DefaultOk'], true);
      assert.deepEqual(await selected(), ['双击']);
      await check('open double window', () => click(double), ['DefaultOk'], true);
      assert.equal(await option('100 ms').count(), 0);
      assert.equal(await option('3000 ms').count(), 0);
      await check('accept changed double window', () => click(option('2000 ms')), ['DefaultOk'], true);
      assert.equal(await double.innerText(), '2000 ms');
      await check('switch to non-repeat hold', () => click(trigger('长按')), ['DefaultOk'], true);
      assert.equal(await hold.innerText(), '100 ms');
      await check('open hold before coverage test', () => click(hold), ['DefaultOk'], true);
      assert.equal(await option('立即（0 ms）').count(), 0);
      await check('expanded menu blocks background trigger and covered option', async () => {
        await trigger('连发').evaluate(el => el.click());
        assert.deepEqual(await selected(), ['长按']);
        await menu.evaluate(el => {
          const top = document.createElement('div');
          top.setAttribute('data-gp-modal', 'fixture-cover');
          top.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
          document.body.append(top);
          el.querySelectorAll('.dd-option')[1].click();
          top.remove();
        });
        assert.equal(await hold.innerText(), '100 ms');
      }, [], true);
      await check('late closing-menu option is ignored', async () => {
        await menu.evaluate(el => {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          el.querySelectorAll('.dd-option')[1].click();
        });
        assert.equal(await hold.innerText(), '100 ms');
      }, [], true);
      await check('choose repeat again', () => click(trigger('连发')), ['DefaultOk'], true);
      await check('loop repairs repeat to press', () => click(toggle), ['DefaultOk'], true);
      assert.deepEqual(await selected(), ['按下']);
      assert.equal(await trigger('连发').count(), 0);
      await check('leaving loop restores repeat choice', () => click(once), ['DefaultOk'], true);
      await check('repeat is selectable again', () => click(trigger('连发')), ['DefaultOk'], true);
      await check('open interval before power change', () => click(interval), ['DefaultOk'], true);
      await setPower([8, 2, 10]);
      await check('old menu does not confirm in a new power generation', () => click(option('60 ms')), [], true);
      await setPower([7, 2, 10]);
      const remote = await page.evaluate(() => {
        const p = window.__editorPreview, r = p.settings.input.buttonMapping.rules.shortcutRules[0];
        r.intervalMs = 750;
        p.settings.input.revision++;
        const save = p.save;
        p.save = (...args) => { p.attempts = (p.attempts ?? 0) + 1; return save(...args); };
        return structuredClone(r);
      });
      await check('same timing field conflict preserves both versions', async () => {
        await click(apply);
        await page.locator('.status-bubble').filter({ hasText: '其他页面修改' }).waitFor();
        assert.equal(await page.evaluate(() => window.__editorPreview.attempts), 1);
        assert.notEqual(await interval.innerText(), '750 ms');
      }, [], true, remote);
    }
    scenario = `${height}: old repeat and loop conflict is not silently rewritten`;
    await load(async () => {
      const p = window.__editorPreview, r = p.settings.input.buttonMapping.rules.shortcutRules[0];
      const s = JSON.parse(r.params.keySequence);
      s.mode = 'toggle';
      r.params.keySequence = JSON.stringify(s);
      await p.setCatalog('none');
    });
    await trigger('按下').waitFor();
    assert.deepEqual(await selected(), []);
    assert.equal(await trigger('连发').count(), 0);
    assert(await apply.isDisabled());
    assert.equal((await snapshot()).rule.trigger, 'repeat');
    await resetCues();
    await trigger('按下').tap();
    await expectCues('DefaultOk');
    assert.deepEqual(await selected(), ['按下']);
    assert(await apply.isEnabled());
    checks.push(scenario);

    scenario = `${height}: explicit 500 ms summon survives save and reload`;
    await load(async () => {
      const p = window.__editorPreview, r = p.settings.input.buttonMapping.rules.shortcutRules[0];
      Object.assign(r, { origin: 'native-default', defaultKey: 'enabled', actionId: 'window.summon', trigger: 'hold',
        holdMs: 500, params: {}, inputs: [{ source: 'controller', code: 'lb' }, { source: 'controller', code: 'a' }] });
      await p.setCatalog('none');
    });
    const hold = timing('长按阈值');
    await hold.waitFor();
    assert.equal(await hold.innerText(), '500 ms');
    await hold.tap();
    await resetCues();
    await option('500 ms').tap();
    await expectCues('DefaultOk');
    assert(await apply.isEnabled());
    await apply.tap();
    await page.waitForFunction(() => window.__editorPreview.nativeWrites === 1);
    assert.equal((await snapshot()).rule.params.explicitSummonHold, true);
    await page.evaluate(() => window.__editorPreview.setCatalog('none'));
    await hold.waitFor();
    assert.equal(await hold.innerText(), '500 ms');
    await hold.tap();
    await resetCues();
    await option('500 ms').tap();
    await expectCues();
    assert(await apply.isDisabled());
    assert.equal((await snapshot()).writes, 1);
    checks.push(scenario);
  } else if (pickerOnly) for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    for (const input of ['touch', 'A']) {
      await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
      await once.waitFor();
      const macro = input === 'A';
      await page.evaluate(async macro => {
        const p = window.__editorPreview, r = p.settings.input.buttonMapping.rules.shortcutRules[0];
        if (macro) {
          const s = JSON.parse(r.params.keySequence);
          s.mode = 'toggle';
          s.intervalMs = 550;
          s.steps = [{ delayMs: 120 }, { ...s.steps[0], holdMs: 220 }, { delayMs: 170 }, { ...s.steps[0], holdMs: 430 }];
          r.params.keySequence = JSON.stringify(s);
          r.trigger = 'press';
        } else delete r.params.keySequence;
        await p.setCatalog('none');
      }, macro);
      await once.waitFor();
      const saved = (await snapshot()).rule;
      const click = async control => {
        if (input === 'touch') await control.tap();
        else {
          await control.scrollIntoViewIfNeeded();
          await control.focus();
          await controller('confirm');
        }
      };
      async function gesture(label, control, ...cues) {
        scenario = `${height}/${input}: ${label}`;
        await resetCues();
        await click(control);
        await expectCues(...cues);
        const state = await snapshot();
        assert.equal(state.writes, 0);
        assert.equal(state.syncs, 0);
        assert.deepEqual(state.rule, saved);
        checks.push(scenario);
      }
      await gesture('open output keyboard', summary, 'ShowModal');
      await gesture('reselect stored key', key('KeyA'));
      await keyboard.waitFor({ state: 'detached' });
      assert(await apply.isDisabled(), 'equivalent key leaves the draft clean');
      assert(await summary.evaluate(el => document.activeElement === el));

      await gesture('reopen for a changed output', summary, 'ShowModal');
      if (input === 'A') {
        scenario = `${height}/${input}: real keyboard navigation`;
        await resetCues();
        await controller('nav-right');
        assert(await key('KeyS').evaluate(el => document.activeElement === el), scenario);
        await expectCues('BasicNav');
        checks.push(scenario);
      }
      await gesture('move to combo mode', keyboard.getByRole('button', { name: '单个按键', exact: true }), 'DefaultOk');
      await gesture('same one-key combo', confirm);
      await keyboard.waitFor({ state: 'detached' });
      assert(await apply.isDisabled(), 'equivalent chord leaves the draft clean');

      await gesture('open for replacement', summary, 'ShowModal');
      if (macro) {
        await gesture('select combo mode', keyboard.getByRole('button', { name: '单个按键', exact: true }), 'DefaultOk');
        await gesture('append B to first chord', key('KeyB'), 'DefaultOk');
        await page.evaluate(() => {
          const next = document.createElement('button');
          next.id = 'new-focus-owner';
          next.textContent = 'New focus owner';
          document.body.append(next);
          document.addEventListener('click', () => next.focus(), { once: true });
        });
        await gesture('accept changed chord', confirm, 'DefaultOk');
      } else await gesture('replace single key', key('KeyB'), 'DefaultOk');
      await keyboard.waitFor({ state: 'detached' });
      if (macro) {
        assert(await page.locator('#new-focus-owner').evaluate(el => document.activeElement === el), 'keyboard dismissal must not steal newer focus');
        await page.locator('#new-focus-owner').evaluate(el => el.remove());
      }
      assert(await apply.isEnabled());
      scenario = `${height}/${input}: save preserves other fields`;
      await click(apply);
      await page.waitForFunction(() => window.__editorPreview.nativeWrites === 1);
      const state = await snapshot();
      assert.equal(state.writes, 1);
      assert.equal(state.rule.params.key, 'KeyB');
      assert.equal(state.rule.params.future, saved.params.future);
      for (const field of ['id', 'inputs', 'trigger', 'holdMs', 'intervalMs']) assert.deepEqual(state.rule[field], saved[field]);
      if (macro) {
        const expected = JSON.parse(saved.params.keySequence);
        expected.steps[1].keys.push({ actionId: 'keyboard.letter', code: 'KeyB' });
        assert.deepEqual(JSON.parse(state.rule.params.keySequence), expected);
      } else assert.equal(state.rule.params.keySequence, undefined);
      checks.push(scenario);
      if (!macro) {
        scenario = `${height}/${input}: concurrent key change wins over the captured draft`;
        await apply.evaluate(el => { if (!el.disabled) throw Error('First save is not settled'); });
        await summary.tap();
        await key('KeyC').tap();
        await keyboard.waitFor({ state: 'detached' });
        const remote = await page.evaluate(() => {
          const p = window.__editorPreview, r = p.settings.input.buttonMapping.rules.shortcutRules[0];
          r.params.key = 'KeyD';
          p.settings.input.revision++;
          const save = p.save;
          p.save = (...args) => { p.attempts = (p.attempts ?? 0) + 1; return save(...args); };
          return structuredClone(r);
        });
        await resetCues();
        await apply.tap();
        await page.locator('.status-bubble').filter({ hasText: '其他页面修改' }).waitFor();
        assert.equal(await page.evaluate(() => window.__editorPreview.attempts), 1);
        assert.deepEqual(await snapshot(), { cues: [], writes: 1, syncs: 1, rule: remote });
        assert.match(await summary.innerText(), /键盘 · C/);
        assert(await apply.isEnabled());
        checks.push(scenario);
      }
      console.log(`PASS output picker ${height}/${input}`);
    }
  } else for (const height of [720, 800]) {
    await page.setViewportSize({ width: 1280, height });
    for (const input of ['touch', 'A']) {
      await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
      await once.waitFor();
      const saved = (await snapshot()).rule;
      const draftOnly = async () => {
        const s = await snapshot();
        assert.equal(s.writes, 0);
        assert.equal(s.syncs, 0);
        assert.deepEqual(s.rule, saved);
      };
      async function step(label, target, expected, from, direction = 'nav-right') {
        scenario = `${height}/${input}: ${label}`;
        await resetCues();
        if (input === 'touch') await target.tap();
        else {
          await (from || target).scrollIntoViewIfNeeded();
          await (from || target).focus();
          if (from) {
            await controller(direction);
            assert(await target.evaluate(el => document.activeElement === el), scenario + ' focus');
            await expectCues('BasicNav');
            await resetCues();
          }
          await controller('confirm');
        }
        await expectCues(...expected);
        await draftOnly();
        checks.push(scenario);
      }
      await step('add delay', add, ['DefaultOk'], addKey);
      assert.equal(await page.locator('.sequence-step').count(), 2);
      await step('down', action(0, '下移步骤'), ['DefaultOk'], action(0, '复制步骤'), 'nav-left');
      assert.equal(await row(0).locator('.sequence-wait').count(), 1);
      await step('up', action(1, '上移步骤'), ['DefaultOk'], action(1, '复制步骤'), 'nav-left');
      assert.equal(await row(0).locator('.sequence-key').count(), 1);
      assert(await action(0, '删除步骤').isDisabled(), 'last key step is protected');
      await step('copy', action(0, '复制步骤'), ['DefaultOk'], action(0, '下移步骤'));
      assert.equal(await page.locator('.sequence-step').count(), 3);
      await step('equivalent reorder', action(0, '下移步骤'), [], action(0, '复制步骤'), 'nav-left');
      await step('delete', action(0, '删除步骤'), ['DefaultOk'], action(0, '复制步骤'));
      await step('same mode', once, [], toggle, 'nav-left');
      await step('loop mode', toggle, ['DefaultOk'], once);
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
      await step('same loop mode', toggle, []);
      await step('open existing chord', row(0).locator('.sequence-key'), ['ShowModal']);
      if (input === 'A') {
        scenario = `${height}/${input}: directions reach combo confirmation`;
        for (let i = 0; i < 5 && !(await confirm.evaluate(el => document.activeElement === el)); ++i) {
          await resetCues();
          await controller('nav-down');
          await expectCues('BasicNav');
        }
        assert(await confirm.evaluate(el => document.activeElement === el), scenario);
        checks.push(scenario);
      }
      await step('same chord', confirm, []);
      await keyboard.waitFor({ state: 'detached' });
      await step('open for real change', row(0).locator('.sequence-key'), ['ShowModal']);
      scenario = `${height}/${input}: keyboard owns the covered sequence`;
      await resetCues();
      await add.evaluate(el => el.click());
      assert.equal(await page.locator('.sequence-step').count(), 2);
      await expectCues();
      await draftOnly();
      checks.push(scenario);
      await step('choose B', page.locator('.keyboard-hit-layer [data-key-code="KeyB"]'), ['DefaultOk']);
      await step('confirm changed chord', confirm, ['DefaultOk']);
      await keyboard.waitFor({ state: 'detached' });
      assert.match(await row(0).locator('.sequence-key').innerText(), /A \+ B/);
      scenario = `${height}/${input}: trusted numeric change`;
      await resetCues();
      await row(1).locator('input').fill('2.5');
      await row(1).locator('input').press('Tab');
      await expectCues('DefaultOk');
      await draftOnly();
      checks.push(scenario);
      scenario = `${height}/${input}: clearing the numeric text is not an edit`;
      await resetCues();
      await row(1).locator('input').fill('');
      await row(1).locator('input').press('Tab');
      assert.equal(await row(1).locator('input').inputValue(), '2.5');
      await expectCues();
      await draftOnly();
      checks.push(scenario);
      scenario = `${height}/${input}: save or conflicting field`;
      await resetCues();
      if (input === 'touch') {
        await apply.tap();
        await page.waitForFunction(() => window.__editorPreview.nativeWrites === 1);
        await apply.waitFor({ state: 'visible' });
        const s = await snapshot();
        const seq = JSON.parse(s.rule.params.keySequence);
        assert.equal(s.writes, 1);
        assert.equal(s.rule.trigger, 'press');
        assert.equal(s.rule.params.future, 'preserve');
        assert.equal(seq.mode, 'toggle');
        assert.equal(seq.steps[1].delayMs, 2500);
        assert.deepEqual(seq.steps[0].keys.map(key => key.code), ['KeyA', 'KeyB']);
      } else {
        const remote = await page.evaluate(() => {
          const p = window.__editorPreview, r = p.settings.input.buttonMapping.rules.shortcutRules[0];
          const seq = JSON.parse(r.params.keySequence);
          seq.intervalMs = 990;
          r.params.keySequence = JSON.stringify(seq);
          p.settings.input.revision++;
          const save = p.save;
          p.save = (...args) => { p.attempts = (p.attempts ?? 0) + 1; return save(...args); };
          return structuredClone(r);
        });
        await apply.focus();
        await controller('confirm');
        await page.locator('.status-bubble').filter({ hasText: '其他页面修改' }).waitFor();
        assert.equal(await page.evaluate(() => window.__editorPreview.attempts), 1);
        assert.deepEqual(await snapshot(), { cues: [], writes: 0, syncs: 0, rule: remote });
        assert.match(await row(0).locator('.sequence-key').innerText(), /A \+ B/);
        assert(await apply.isEnabled(), 'unsaved sequence remains editable');
      }
      checks.push(scenario);
      console.log(`PASS ${height}/${input}`);
    }
    scenario = `${height}: step limit`;
    await page.goto(pathToFileURL(path.join(preview, 'editor.html')).href);
    await once.waitFor();
    await page.evaluate(async () => {
      const p = window.__editorPreview;
      const params = p.settings.input.buttonMapping.rules.shortcutRules[0].params;
      const sequence = JSON.parse(params.keySequence);
      for (let i = sequence.steps.length; i < 32; ++i) sequence.steps.push({ delayMs: 10 });
      params.keySequence = JSON.stringify(sequence);
      await p.setCatalog('none');
    });
    await row(31).waitFor();
    assert(await add.isDisabled());
    assert(await addKey.isDisabled());
    assert(await action(0, '复制步骤').isDisabled());
    const before = await snapshot();
    for (const control of [add, addKey, action(0, '复制步骤')]) {
      await control.evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    }
    assert.equal(await page.locator('.sequence-step').count(), 32);
    assert.equal(await keyboard.count(), 0);
    assert.deepEqual(await snapshot(), before);
    checks.push(scenario);
  }
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(out, 'ACCEPTANCE.json'), JSON.stringify({ pass: true, checks, resolutions: [720, 800], physicalInput: false, settingsIo: 'memory' }, null, 2));
} catch (error) {
  fs.writeFileSync(path.join(out, 'FAILURE.json'), JSON.stringify({ scenario, checks, errors, error: String(error) }, null, 2));
  if (page) await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
