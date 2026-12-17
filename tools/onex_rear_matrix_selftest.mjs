import assert from 'node:assert/strict';
import fs from 'node:fs';

const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const family = report.models.filter(m => ['OneXPlayer','Aokzoe'].includes(m.family));
for (const model of family) {
    assert.equal(model.actualCompiledRoute, true);
    for (const key of model.keys)
        assert.equal(key.canonicalBound, true, model.deviceClass + ':' + key.keyId);
}
for (const suffix of ['X2MiniPro', 'X2', '3']) {
    const cls = 'HandheldCompanion.Devices.OneXPlayer' + suffix;
    const model = family.find(m => m.deviceClass === cls);
    assert.ok(model, cls);
    const mini = suffix === 'X2MiniPro';
    const op3 = suffix === '3';
    const keys = new Map(model.keys.map(key => [key.keyId, key]));
    for (const [id, mask] of [['turbo', 1 | 8 | 2], ['keyboard', 1 | 8 | (1 << 20)]]) {
        const key = keys.get(id);
        assert.equal(key.captureImplemented, true);
        assert.equal(key.captureRoute, op3 && id === 'keyboard' ? 'keyboard-vk' : 'keyboard-vk-or-vendor-click');
        assert.equal(key.keyboardRules.length, 1);
        const [rule] = key.keyboardRules;
        assert.equal(rule.keysMask, mask);
        assert.equal(rule.canonicalMaskDecimal, key.canonicalMaskDecimal);
        assert.equal(rule.outputBackBits, 0);
    }
    assert.equal(keys.has('gkey'), op3);
    for (const id of op3 ? ['home', 'gkey'] : ['home']) {
        const key = keys.get(id);
        assert.equal(key.captureImplemented, true);
        assert.equal(key.clickOnly, !op3);
        assert.equal(key.captureRoute, op3 ? 'onex-x2-vendor-held' : 'onex-x2-vendor-click');
        assert.equal(key.keyboardRules.length, 0);
    }
    for (const [id, index, mask] of [['l4', 1, 1024], ['r4', 2, 2048]]) {
        const key = model.keys.find(k => k.keyId === id);
        assert.ok(key, cls + ':' + id);
        assert.equal(key.captureImplemented, true);
        assert.equal(key.captureRoute, mini ? 'onex-mini-keyboard-or-vendor' : 'onex-x2-vendor-held');
        assert.equal(key.keyboardRules.length, mini ? 1 : 0);
        if (mini) {
            const [rule] = key.keyboardRules;
            assert.equal(rule.keysMask, mask);
            assert.equal(rule.outputBackBits, index);
            assert.equal(rule.canonicalMaskDecimal, key.canonicalMaskDecimal);
        }
    }
}
if (process.argv.includes('--family')) {
    for (const suffix of ['A1', 'A1Pro', 'A1X', 'A2']) {
        const cls = 'HandheldCompanion.Devices.AOKZOE' + suffix;
        const device = family.find(m => m.deviceClass === cls);
        assert.ok(device, cls);
        assert.deepEqual(device.keys.map(k => k.keyId).sort(),
            ['home','homekb','homelp','hometb','keyboard','turbo']);
        assert.ok(device.keys.every(k => k.captureRoute === 'keyboard-vk' && !k.backIndex));
        assert.deepEqual(device.ledEffects, ['solid','rainbow']);
    }
    const air = family.find(m => m.deviceClass === 'YeManCC.SourceDevices.OneXPlayerApexAir');
    assert.deepEqual(air.keys.map(k => k.keyId), ['turbo','keyboard']);
    assert.equal(air.keys[0].captureRoute, 'onex-common-raw-keyboard');
}
console.log(JSON.stringify({ familyCases: family.length, rearModels: 3, hardwareVerified: false }));
