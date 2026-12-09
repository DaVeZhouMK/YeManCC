"""Compare the four extracted-directory consumers on physical and aliased tails."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from fixtures.sleep_residency.output_scope import bind_output_environment, fixture_temporary_directory


def main():
    repo = Path(__file__).resolve().parent.parent
    ts = '2026-10-11T17:16:'
    text = ''.join(f'[2026-10-11 17:16:{second}] Local Device Found\n type: 0db0 1902\n'
                   f' path: sdl://{second}\n Product: Sample\n' + '\n' * 8 for second in (23, 24)).encode()
    tail = b'\n' * (2 * 1024 * 1024 - len(text)) + text
    canonical = b'\r\n' + tail
    claim = dict(schema=1, canonical='steam/logs/controller.txt', canonicalBytes=len(canonical),
                 canonicalOffsetBytes=2, bytes=len(tail), sha256=hashlib.sha256(tail).hexdigest())
    native = [dict(event='input-host-started', time=ts+'21', pid=27, physicalNamespace={'interfaces': [
        dict(vendorId=3504, productId=6402, productKnown=True, interfacePath=str(i)) for i in range(5)]})]
    for i, second in enumerate((22, 26)):
        pair = {'from': i, 'to': i+1, 'time': ts+str(second), 'pid': 27}
        native.append(dict(event='input-host-persona-transition', **pair))
        native.extend(dict(action='persona-physical-mode-handoff', phase=phase, **pair) for phase in
                      ('captured', 'retained', 'old-source-released', 'source-rebind-allowed', 'complete'))
    virtual = [dict(event='msi-dinput-enumeration', time=ts+'21', candidates=[
                   dict(selectedMain=True, interfacePath='sample', vendorId=3504, productId=6402, hidUsagePage=1, hidUsage=5)]),
               dict(event='hidhide.msi-source-shadow', interfacePath='sample', recordUsbInstance='fixture'),
               dict(event='hidhide.visibility-snapshot', targetInventory=[dict(interfacePath='sample', vid=3504, pid=6402, usagePage=1, usage=5)])]
    with fixture_temporary_directory(repo, prefix='ymcc-steam-tail-fallback-') as tmp:
        top = Path(tmp)
        env = os.environ.copy()
        bind_output_environment(top, env)
        root = top / 'input'
        (root / 'steam/logs').mkdir(parents=True)
        (root / claim['canonical']).write_bytes(canonical)
        (root / 'YeManCC-export-manifest.txt').write_text('processId=27\nnativeSha256='
            '138e8fdb9c9c0863087596d6aa2bd33176381d9a7b600465129af079d9505d41\nexportedAtLocal='+ts+'27\n')
        for name, rows in [('native-lifecycle.log', native), ('native-detail.log', []), ('virtual-gamepad.log', virtual)]:
            (root / name).write_text(''.join(json.dumps(row)+'\n' for row in rows))
        receipt = root / 'log-export-snapshot.json'
        receipt.write_text(json.dumps({'steamControllerTailSuffix': claim}))
        physical = root / 'steam-controller.log'
        physical.write_bytes(tail)

        def run(args):
            return subprocess.check_output(['node', *args], cwd=repo, env=env)

        def reports():
            result = []
            for i, script in enumerate(('analyze_msi_c_acceptance_20261011.mjs', 'build_msi_controller_visibility_fixture.mjs')):
                output = top / f'{i}.json'
                run(['tools/'+script, str(root), str(output)])
                result.append(json.loads(output.read_bytes()))
            result.append(json.loads(run(['-e', "console.log(JSON.stringify(require('./tools/msi_focus_capture_segments_20261012_fa1322.cjs').analyze(process.argv[1])))", str(root)])))
            result.append(json.loads(run(['tools/steam_controller_consumer_evidence.mjs', '--input', str(root)])))
            return result

        before = reports()
        physical.rename(top / 'original-tail')
        after = reports()
        assert before == after
        assert before[0]['steam']['anomalousObservations'] == 2
        assert len(before[1]['steamEvidence']) == 2
        assert before[2]['steam-controller.log'].get('missing') is not True
        assert 'steam-controller.log' in json.dumps(before[3])
        receipt.write_text(json.dumps({'steamControllerTailSuffix': dict(claim, sha256='0'*64)}))
        helper = "require('./tools/steam_controller_tail_fallback.cjs').readControllerTailFallback(process.argv[1])"
        failure = subprocess.run(['node', '-e', helper, str(root)], cwd=repo, env=env, capture_output=True)
        assert failure.returncode != 0 and b'does not match the retained bytes' in failure.stderr
        receipt.write_text('{}')
        run(['-e', "if (("+helper+") !== null) process.exit(1)", str(root)])
    print('4 consumer reports identical; invalid range rejected; unrecorded tail stays missing')


if __name__ == '__main__':
    main()
