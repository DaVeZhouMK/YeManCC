"""Exercise the SD reader with in-memory exports only."""
import io
import json
import runpy
from pathlib import Path
from zipfile import ZipFile


reader = runpy.run_path(str(Path(__file__).with_name('steamdeck_field_fixture.py')))
inspect = reader['inspect']


def check():
    with ZipFile(io.BytesIO(), 'w') as archive:
        for i, data in enumerate(('', '\n', '\r\n\r', '\ufeffa\r\nb\rc\n\n', 'x'*8191+'\r\nx\u2028y\x85z', 'a\ufeffb')):
            archive.writestr(str(i), data)
            assert list(reader['member_lines'](archive, str(i))) == reader['member'](archive, str(i)).splitlines()
        limit = reader['MAX_LOG_ROW_BYTES']
        for index, data in enumerate(('x'*65535+'\r\n'+'y'*65536+'\u2029\nend',
                                      '\ufeff'+'\u4e2d'*(limit//3)+'x\r\n\n',
                                      'a'*limit+'\x1c'+'b'*limit)):
            key = 'boundary'+str(index)
            archive.writestr(key,data)
            assert list(reader['member_lines'](archive,key))==reader['member'](archive,key).splitlines()
        for index, data in enumerate(('a'*(limit+1),'\u4e2d'*(limit//3+1)+'\nnext')):
            key = 'overflow'+str(index)
            archive.writestr(key,'ok\n'+data)
            stream = reader['member_lines'](archive,key)
            assert next(stream)=='ok'
            try:
                next(stream)
            except ValueError as exc:
                assert str(exc)=='oversize log row'
            else:
                raise AssertionError('oversized row was split or accepted')
        archive.writestr('bad', b'good\n\xff')
        try:
            list(reader['member_lines'](archive, 'bad'))
        except UnicodeDecodeError:
            pass
        else:
            raise AssertionError('invalid UTF-8 accepted')

    class Export(str):
        st_size = 3

        def stat(self):
            return self

        def open(self, mode):
            assert mode == 'rb'
            return io.BytesIO(self[:3].encode())

    paths = list(map(Export, ['111', '222', '333-copy', '333-original']))
    select = reader['latest_exports']
    assert select(paths, 2) == ['222', '333-original']
    assert select(paths) == ['111', '222', '333-original']
    assert select(paths, 1) == ['333-original']
    axes = 'ButtonBits LeftX LeftY RightX RightY LeftPressure RightPressure LeftStickX LeftStickY RightStickX RightStickY LeftTrigger RightTrigger AccelX AccelY AccelZ GyroPitch GyroYaw GyroRoll QuatW QuatX QuatY QuatZ'.split()
    report = dict.fromkeys(axes, 0)
    report.update(PacketCounter=3, Status='decoded-cached-steamdeck-report')
    identity = dict(runId='r', hostInstanceId='h', epoch=1, powerGeneration=2)
    cache = dict(report)
    transport = dict(identity, hostPid=42, persona='steamdeck', controllerGenerationCurrentBefore=True,
                     controllerGenerationCurrentAfter=True, snapshot=dict(LastInputReportLength=64,
                     InputReportCacheObservation='observed-primary-report-cache', LastSteamDeckPadReport=cache))
    row = dict(identity, writerPid=42, writerBirthFileTime='123', usbipTransport=transport, t=100,
               steamDeckPadSubmissions=dict(Version=1, TargetGeneration=1, Reports=12, LastSuccessfulReport=report))
    compare = reader['compare_pad_cache']
    assert compare(row) == 'matched'
    for name, lo, hi in [('ButtonBits', 0, 2**64-1), ('RightPressure', 0, 65535),
                         ('LeftTrigger', 0, 65535), ('AccelZ', -32768, 32767), ('LeftStickY', -32768, 32767)]:
        for value in (lo, hi, lo-1, hi+1, False, 0.0):
            report[name] = cache[name] = value
            assert compare(row) == ('matched' if type(value) is int and lo <= value <= hi else 'invalid-'+name)
        report[name] = cache[name] = 0
    for bad in (-1, True, 2**32):
        report['PacketCounter'] = cache['PacketCounter'] = bad
        assert compare(row) == 'unavailable'
    report['PacketCounter'] = cache['PacketCounter'] = 3
    for field in ('ButtonBits', 'LeftStickX', 'RightTrigger'):
        cache[field] = 1
        assert compare(row) == 'mismatch-' + field
        cache[field] = 0
    for key in ('epoch', 'powerGeneration', 'hostPid'):
        assert compare(dict(row, usbipTransport=dict(transport, **{key:float(transport[key])}))) == 'unbound'
    bad_length = dict(transport['snapshot'], LastInputReportLength=64.0)
    assert compare(dict(row, usbipTransport=dict(transport, snapshot=bad_length))) == 'unavailable'
    cache['PacketCounter'] = 4
    assert compare(row) == 'differentPacket'
    assert compare(dict(row, writerPid=43)) == 'unbound'
    with ZipFile(io.BytesIO(), 'w') as z:
        older = dict(row, t=99, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'], Reports=8))
        z.writestr('input-host-cost.log', '\n'.join(map(json.dumps, [row, older, dict(row, epoch=2)])))
        status = reader['pad_cost_snapshots'](z, {'h': {('r', 'h', 1, 'steamdeck', 'id', 2)}})
        assert status['matchedRows'] == 2 and status['latestByTarget'][0]['Reports'] == 12
        assert status['coverage']['firstMatchedAt'] == 99 and status['coverage']['lastMatchedAt'] == 100
        assert status['coverage']['declaredHistoryComplete'] is None
        seen_cost = {}
        bindings = {'h': {('r', 'h', 1, 'steamdeck', 'id', 2)}}
        reader['pad_cost_snapshots'](z, bindings, {}, seen_cost)
        for corrupt in [[], False, 'broken']:
            assert compare(dict(row, usbipTransport=corrupt)) == 'invalid-envelope'
            assert compare(dict(row, usbipTransport=dict(transport, snapshot=corrupt))) == 'invalid-envelope'
            assert compare(dict(row, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'],
                           LastSuccessfulReport=corrupt))) == 'invalid-envelope'
        with ZipFile(io.BytesIO(), 'w') as damaged:
            broken = [None, dict(row, hostInstanceId=[]), dict(row, steamDeckPadSubmissions=False)]
            damaged.writestr('input-host-cost.log', '{\n'+'\n'.join(map(json.dumps,broken+[row])))
            parsed_cost = reader['pad_cost_snapshots'](damaged, bindings, seen_cost)
            assert parsed_cost['malformedLines'] == 4 and parsed_cost['duplicateRows'] == 1
            assert [issue['line'] for issue in parsed_cost['malformedExamples']] == [1,2,3,4]
            assert parsed_cost['matchedRows'] == 1 and parsed_cost['latestByTarget'][0]['Reports'] == 12
        for key, value in [('epoch', True), ('powerGeneration', 2.0), ('writerPid', 42.0),
                           ('writerBirthFileTime', 123), ('TargetGeneration', True), ('Version', 1.0)]:
            bad = dict(row)
            if key in ('Version', 'TargetGeneration'):
                bad['steamDeckPadSubmissions'] = dict(row['steamDeckPadSubmissions'], **{key:value})
            else:
                bad[key] = value
            additions = {}
            with ZipFile(io.BytesIO(), 'w') as invalid:
                invalid.writestr('input-host-cost.log', '\n'.join(map(json.dumps, [dict(row, t=101), bad])))
                try:
                    reader['pad_cost_snapshots'](invalid, bindings, seen_cost, additions)
                except ValueError as error:
                    assert str(error) == 'invalid Host cost identity'
                else:
                    raise AssertionError('invalid Host cost row accepted')
                assert not additions
        repeat = reader['pad_cost_snapshots'](z, bindings, seen_cost)
        assert repeat['duplicateRows'] == 2 and not repeat['newCacheComparisons']
        assert not repeat['newPacketCounterDirections'] and not repeat['newPacketCounterExamples']
        assert status['newPacketCounterDirections']=={'positive':2}
        changes = []
        for i,(sent,received) in enumerate([(2**32-1,0),(0,2**32-1),(0,2**31)]+[(1,2)]*7):
            rec = dict(row['steamDeckPadSubmissions'],LastSuccessfulReport=dict(report,PacketCounter=sent),
                       CounterDiscontinuities=i)
            snap = dict(transport['snapshot'],LastSteamDeckPadReport=dict(cache,PacketCounter=received))
            changes.append(dict(row,t=200+i,usbipTransport=dict(transport,snapshot=snap),steamDeckPadSubmissions=rec))
        with ZipFile(io.BytesIO(), 'w') as shifts:
            shifts.writestr('input-host-cost.log','\n'.join(map(json.dumps,changes+[changes[0]])))
            stats = reader['pad_cost_snapshots'](shifts,bindings)
            assert stats['newPacketCounterDirections']==dict(positive=8,negative=1,halfRange=1)
            assert stats['duplicateRows']==1 and len(stats['newPacketCounterExamples'])==8
            assert [v['moduloDifference'] for v in stats['newPacketCounterExamples'][:3]]==[1,2**32-1,2**31]
            assert stats['newPacketCounterExamples'][1]['counterDiscontinuities']==1
        with ZipFile(io.BytesIO(), 'w') as generations:
            next_target = dict(row, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'], TargetGeneration=2))
            next_process = dict(row, writerBirthFileTime='124')
            generations.writestr('input-host-cost.log', '\n'.join(map(json.dumps,[row,next_target,next_process])))
            split = reader['pad_cost_snapshots'](generations, bindings, seen_cost)
            assert split['duplicateRows'] == 1 and sum(split['newCacheComparisons'].values()) == 2
            assert {(x['writerBirthFileTime'], x['targetGeneration']) for x in split['latestByTarget']} == {
                ('123',1), ('123',2), ('124',1)}
        with ZipFile(io.BytesIO(), 'w') as conflicting:
            changed = dict(row, steamDeckPadSubmissions=dict(row['steamDeckPadSubmissions'], Reports=999))
            conflicting.writestr('input-host-cost.log', json.dumps(changed))
            try:
                reader['pad_cost_snapshots'](conflicting, bindings, seen_cost)
            except ValueError as error:
                assert 'conflicting Host cost evidence' in str(error)
            else:
                raise AssertionError('conflicting repeated cost accepted')
        z.writestr('input-host-cost-retention.json', json.dumps(dict(historyComplete=False,
                   retention=dict(totalMaxBytes=20000000))))
        missing = reader['pad_cost_snapshots'](z, {})['coverage']
        assert missing['firstMatchedAt'] is None and missing['lastMatchedAt'] is None
        assert missing['overDeclaredLimit'] is False and missing['declaredHistoryComplete'] is False
    def exported(ordinal, count, previous=None):
        with ZipFile(io.BytesIO(), 'w') as z:
            flow = dict(version=2, scope='process-lifetime;native-screen-pads-only;not-downstream-receipt',
                        admittedDowns=1, frameSnapshotsWithContacts=count, blockedAtCoreDowns=0,
                        blockedFeedbackDowns=0, predatesReadyDowns=0)
            z.writestr('screen-touchpads-export-state.json', json.dumps(dict(state=dict(nativePadFlow=flow))))
            return reader['pad_flow'](z, dict(ordinal=str(ordinal)), previous)
    first = exported(1, 21)
    counters_for_pads = reader['pad_counter_evidence']
    window_counts = dict(newSd64PadWindows=1, touchMarkedSubmissions=4, clickMarkedSubmissions=2,
                         retainedInteriorGaps=0, exportInteriorGaps=0)
    assert counters_for_pads(first, window_counts) is None
    assert counters_for_pads(exported(2, 19, first), window_counts) is None
    sample = counters_for_pads(exported(2, 25, first), window_counts)
    assert sample['nativeContactFrameDelta'] == sample['newHostTouchSubmissions'] == 4
    assert not sample['frameCorrelationProven']
    assert first['delta'] is None
    assert exported(2, 21, first)['delta']['frameSnapshotsWithContacts'] == 0
    assert exported(3, 25, first)['delta']['frameSnapshotsWithContacts'] == 4
    assert exported(1, 22, first)['comparison'] == 'repeat-or-older'
    assert exported(2, 20, first)['comparison'] == 'counter-regression'
    with ZipFile(io.BytesIO(), 'w') as archive:
        assert reader['touchpad_export'](archive) is None
        archive.writestr('steam-touchpad-consumer.json', json.dumps(dict(
            available=False, status='unsupported', reason='unsupported-module-size', readBytes=0)))
        snapshot = reader['touchpad_export'](archive)
        assert snapshot['selectedControllerProven'] is None and snapshot['available'] is False
        assert snapshot['reason'] == 'unsupported-module-size' and snapshot['readBytes'] == 0
    capture = {(10, 1): (True, 'xinput', 0, 0),
               (11, 2): (True, 'xinput', 0, 1),
               (12, 3): (True, 'xinput', 1, 0),
               (13, 4): (True, 'xinput', 0, 0),
               (14, 5): (True, 'xinput', 0, 3),
               (15, 6): (False, 'none', 0, 0),
               (16, 7): (True, 'xinput', 0, 0),
               (17, 8): (True, 'xinput-hid', 0, 4),
               (18, 9): (True, 'xinput-hid', 0, 0)}
    window = reader['input_sources'](capture, 10, 18)
    primary, other, hid = window['sources']
    assert primary['segments'] == 3 and primary['firstNonzeroDelayMs'] == 1
    assert primary['pressedEdges'] == 2 and primary['releasedEdges'] == 0
    assert other['comparisons'] == 0 and window['disconnectedSamples'] == 1
    assert hid['pressedEdges'] == 0 and hid['releasedEdges'] == 1
    assert not reader['input_sources'](capture, 18, 20)['observed']
    gaps = {(1, 1): (True, 'xinput', 0, 0), (101, 2): (True, 'xinput', 0, 1),
            (202, 3): (True, 'xinput', 0, 0), (202, 4): (True, 'xinput', 0, 1),
            (203, 5): (True, 'xinput', 0, -1)}
    result = reader['input_sources'](gaps, 0, 203)
    group, = result['sources']
    assert group['longGaps'] == 1 and group['maxGapMs'] == 101
    assert group['maxChangedPairMs'] == 100 and group['comparisons'] == 1
    assert group['pressedEdges'] == 1 and not group['releasedEdges'] and result['unknownSamples'] == 1
    import hashlib
    payload = bytes((1, 0, 9, 64)) + bytes(60)
    arg = dict(kind='SubmitRawReport-argument', scope='actual-before-SDK-byte-array-argument',
               bytes=64, hexBytes=64, hex=payload.hex(), sha256=hashlib.sha256(payload).hexdigest())
    decode = reader['sd64_argument']
    assert decode(dict(sdkArguments=arg), dict(persona='steamdeck')) == payload
    assert decode(dict(sdkArguments=arg), dict(persona='elite')) is None
    for buttons, screen, bits in ((8, 0, 512), (1024, 0, 8192), (0, 1, 8192), (5, 0, 1280)):
        encoded = payload[:8] + bits.to_bytes(8, 'little') + payload[16:]
        sample = dict(canonical=dict(buttons=buttons, screenButtons=screen),
                      sdkArguments=dict(arg, hex=encoded.hex(), sha256=hashlib.sha256(encoded).hexdigest()))
        assert decode(sample, dict(persona='steamdeck')) == encoded
        sample['sdkArguments'] = arg
        try:
            decode(sample, dict(persona='steamdeck'))
        except ValueError as exc:
            assert 'Guide mismatch' in str(exc)
        else:
            raise AssertionError('Wrong button bits accepted')
    for bad in (dict(arg, hex=payload.hex()[:-2]), dict(arg, sha256='0'*64),
                dict(arg, scope='observation'), dict(arg, hexBytes=32),
                dict(arg, truncated=True), dict(arg, bytes=64.0), dict(arg, hexBytes=64.0),
                dict(arg, hex=bytes(64).hex(), sha256=hashlib.sha256(bytes(64)).hexdigest())):
        try:
            decode(dict(sdkArguments=bad), dict(persona='steamdeck'))
        except ValueError:
            continue
        raise AssertionError('Invalid report accepted')
    check_arg = reader['check_controller_argument']
    controls = dict(lx=-1, ly=1, rx=1, ry=-1, buttons=9, backButtons=0, screenButtons=0, lt=0, rt=1)
    raw_input = dict(ltRaw=0.1, rtRaw=1)
    axes = dict(X=0, Y=0, Rx=1, Ry=1, Z=0.1, Rz=1)
    elite = dict(canonical=controls, sdkArguments=dict(kind='SubmitState-argument',
        scope='actual-HMGamepadState;encoded-report-unavailable', state=dict(Axes=axes, Hat=2, Buttons=0)))
    encoded = bytes([0,0,255,255,26,255,1,1,12])+bytes(54)
    edge = dict(canonical=controls, sdkArguments=dict(arg, bytes=63, hexBytes=63, truncated=False,
        hex=encoded.hex(), sha256=hashlib.sha256(encoded).hexdigest()))
    for persona, sample in [('elite',elite),('dualsense-edge',edge)]:
        assert check_arg(sample,persona,raw_input).endswith('-raw-triggers')
        assert check_arg(sample,persona,{}).endswith('-raw-incomplete')
        for bad_controls, bad_raw in [(dict(controls, ly=-1),raw_input),
                                      (dict(controls, buttons=2),raw_input),
                                      (controls,dict(raw_input, ltRaw=0))]:
            try:
                check_arg(dict(sample,canonical=bad_controls),persona,bad_raw)
            except ValueError:
                continue
            raise AssertionError('wrong SDK controls admitted')
    def button_cases():
        def verify_edge(c, index, values, expect=True, corrupt=None):
            blob = bytearray(encoded)
            blob[6] = index & 255
            blob[7:10] = bytes(values)
            blob[27:31] = (((index & 0xffffff)*24024) & 0xffffffff).to_bytes(4,'little')
            if corrupt is not None:
                blob[corrupt] ^= 1
            arg = dict(edge['sdkArguments'],hex=blob.hex(),sha256=hashlib.sha256(blob).hexdigest())
            try:
                check_arg(dict(edge,canonical=c,encoderIndex=index,sdkArguments=arg),'dualsense-edge',raw_input)
            except ValueError:
                if expect:raise
            else:
                assert expect
        all_keys = dict(controls, buttons=0xf7f9, screenButtons=63, backButtons=15)
        for index in (0,255,256,0xffffff,0x1000000):
            verify_edge(all_keys,index,[241,255,245])
            for offset in (6,7,8,9,27,30):
                verify_edge(all_keys,index,[241,255,245],False,offset)
        for field,mapping in [('backButtons',[64,128,16,32]),('screenButtons',[1,4,16,64,32,128])]:
            for index,value in enumerate(mapping):
                c = dict(controls,**{field:1<<index})
                verify_edge(c,1,[1,12,value])
                verify_edge(c,1,[1,12,0],False)
        for c,mask in [(all_keys,2047),(dict(controls,backButtons=15),0),(dict(controls,screenButtons=1),1024)]:
            for actual in (mask,mask^1,False):
                arg = dict(elite['sdkArguments'],state=dict(Axes=axes,Hat=2,Buttons=actual))
                try:
                    check_arg(dict(elite,canonical=c,sdkArguments=arg),'elite',raw_input)
                except ValueError:
                    assert type(actual) is not int or actual!=mask
                else:
                    assert type(actual) is int and actual==mask
    button_cases()
    def check_elite_packets():
        state = dict(Axes=dict(X=0,Y=1,Rx=0,Ry=1,Z=0,Rz=1),Hat=8,Buttons=2047)
        packet = reader['elite_state_packet'](state)
        assert reader['elite_frame'](packet)==bytes.fromhex('0000ffff0000ffff0000ff03ff03080100')
        for delta in [dict(Hat=True),dict(Hat=9),dict(Buttons=2048),dict(Buttons=1.0),
                      dict(Axes=dict(state['Axes'],Z=-1)),dict(Axes=dict(state['Axes'],Rz=True)),
                      dict(Axes=dict(state['Axes'],X=float('nan'))),dict(GyroPitch=1)]:
            try:
                reader['elite_state_packet'](dict(state,**delta))
            except ValueError:
                continue
            raise AssertionError('invalid Elite state accepted')
        for invalid in [packet[:-1],packet+b'x',b'\x00\x08'+packet[2:],packet[:2]+b'\x09'+packet[3:]]:
            try:
                reader['elite_frame'](invalid)
            except ValueError:
                continue
            raise AssertionError('invalid Elite packet accepted')
    check_elite_packets()
    edge_frame = reader['edge_frame']
    pattern = bytes(range(63))
    framed = edge_frame(pattern)
    assert len(framed)==64 and framed[0]==1
    assert framed[1:49]==pattern[:48] and framed[49:53]==bytes([128,0,0,0])
    assert framed[53:]==pattern[52:]
    for size in (0,62,64,65):
        try:
            edge_frame(bytes(size))
        except ValueError:
            continue
        raise AssertionError('Invalid data-only report length admitted')
    for invalid in [[],[bytes(62)],[bytes(65)],[pattern]*513]:
        try:
            reader['replay_recorded_arguments'](invalid)
        except ValueError:
            continue
        raise AssertionError('invalid SDK replay batch')
    raw = bytearray(64)
    raw[:4] = bytes((1, 0, 9, 64))
    probe = dict(attempts=1, controls=dict(attempted=dict(calls=1, analogKnownCalls=1,
                 buttonsOrHex='0', buttonsAndHex='0', ltMax=0, rtMax=0)),
                 rawBytes=dict(orHex=raw.hex(), andHex=raw.hex()))
    validate = reader['sd64_summary_check']
    grouped = reader['pad_window_groups']
    quiet, down, held, up = (1, 5, 0, False), (6, 8, 2, True), (9, 10, 2, False), (11, 12, 0, False)
    assert grouped({1:[up, held, quiet, down]}) == dict(markedGroups=1, bounded=1, rightOnly=1, withClick=1)
    assert grouped({1:[quiet, down, up]})['openBoundary'] == 1
    assert grouped({1:[quiet, down], 2:[held, up]})['openBoundary'] == 2
    assert grouped({1:[quiet, down, (9, 10, None, False), up]})['openBoundary'] == 1
    assert grouped({1:[quiet, down, (9, 10, 1, False), up]})['bothSides'] == 1
    assert validate(probe, 'zero') == 'matched'
    for field in ('buttonsOrHex', 'buttonsAndHex', 'ltMax', 'rtMax'):
        original = probe['controls']['attempted'][field]
        probe['controls']['attempted'][field] = '1' if field.endswith('Hex') else 1
        assert validate(probe, 'zero') == field
        probe['controls']['attempted'][field] = original
    assert validate(dict(probe, attempts=2), 'zero') == 'partial'
    pad_bytes = raw.copy()
    pad_bytes[10] = 0x14
    both = pad_bytes.hex()
    controls = dict(probe['controls']['attempted'], buttonsOrHex='140000', buttonsAndHex='140000',
                    touchCalls=1, clickCalls=1, touchMaskOr=2, touchMaskAnd=2, clickMaskOr=2, clickMaskAnd=2)
    pad_probe = dict(probe, controls=dict(attempted=controls), rawBytes=dict(orHex=both, andHex=both))
    assert validate(pad_probe, 'zero') == 'matched'
    controls['touchMaskOr'] = 1
    assert validate(pad_probe, 'zero') == 'touchMaskOr'
    controls['clickCalls'] = 0
    assert 'clickCalls' in validate(pad_probe, 'zero')
    summary = dict(minLength=64, maxLength=64, coveredPrefixBytes=64, andHex=raw.hex())
    sd_window = dict(controls=dict(domain='SD64-button-bits;trigger-u16'), rawBytes=summary)
    for offset, label in ((47, 'zero'), (48, 'left'), (51, 'left'), (52, 'right'), (55, 'right'), (56, 'zero')):
        bits = raw.copy()
        bits[offset] = 1
        summary['orHex'] = bits.hex()
        assert reader['sd64_sticks'](sd_window) == label
    bits[48] = bits[52] = 1
    summary['orHex'] = bits.hex()
    assert reader['sd64_sticks'](sd_window) == 'bothInWindow'
    summary['coveredPrefixBytes'] = 32
    assert reader['sd64_sticks'](sd_window) == 'unknown'
    packet = reader['fps_packet'](dict(fpsSource='hwinfo-presented', fps=60,
                                       fpsObservedAt=100, fpsValidUntil=200, pid=7, processCreated='111'))
    valid = (('usable-row', 'no-game'), True, True, False, True, 120, packet)
    foreign = (('foreign-target', 'foreign-target'), True, True, False, True, 199, packet)
    rows = {(1, 2, 3, 1): valid, (1, 2, 3, 2): foreign,
            (1, 2, 3, 3): foreign[:5] + (200, packet),
            (1, 2, 4, 4): foreign, (1, 2, 3, 5): foreign[:-1] + (None,),
            (1, 2, 3, 6): foreign[:-1] + (reader['fps_packet']('{}'),)}
    rows[(1, 2, 3, 7)] = foreign[:-1] + (packet[:-1] + ('222',),)
    rows[(1, 2, 3, 8)] = foreign[:-1] + (packet[:-2] + (9, '111'),)
    assert reader['foreign_fps'](rows) == dict(matchesEarlierUsable=1, expired=1,
                                              unmatched=3, absent=1, unknown=1)
    low_proof = ('hwinfo-presented-1percent-low', 100, 0, 200, 4, '111')
    low_rows = {(1,2,3,1): valid+(low_proof,), (1,2,3,2): foreign+(low_proof,),
                (1,2,3,3): foreign+(low_proof[:3]+(300,4,'111'),),
                (1,2,3,4): foreign+(low_proof[:4]+(5,'222'),),
                (1,2,3,5): foreign[:5]+(200,packet,low_proof)}
    assert reader['foreign_fps'](low_rows, low=True) == dict(matchesEarlierUsable=1, unmatched=2, expired=1)
    offline = (('no-game', 'no-game'), True, False, True, False, 100)
    online = (('no-game', 'no-game'), True, True, False, True, 210)
    transitions = reader['monitor_transitions']
    assert transitions({(1, 2, 3, 2): online, (1, 2, 3, 1): offline})[0]['observedSpanMs'] == 110
    for changed in ((2, 2, 3, 2), (1, 3, 3, 2), (1, 2, 4, 2)):
        assert not transitions({(1, 2, 3, 1): offline, changed: online})
    assert not transitions({(1, 2, 3, 1): offline, (1, 2, 3, 2): online[:-1] + (90,)})
    counters = reader['writer_counters']
    before = counters(dict(logWriter=dict(rejected=1, failed=0, sharedQueue=dict(DroppedFull=3)),
                           parameterWindow=dict(loss=dict(queueRejectedAttempts=3, queueRejectedWindows=1))))
    after = counters(dict(logWriter=dict(rejected=2, failed=0, sharedQueue=dict(DroppedFull=5)),
                          parameterWindow=dict(loss=dict(queueRejectedAttempts=5, queueRejectedWindows=2))))
    details = reader['export_gap_details']({'host': {7: (8, after), 1: (4, before)}, 'other': {3: (9, before)}})
    gap, = details
    assert (gap['firstMissing'], gap['lastMissing']) == (5, 6)
    delta = gap['nonAtomicWriterDelta']
    assert delta['rejected'] == 1 and delta['DroppedFull'] == 2 and delta['failed'] == 0
    assert delta['DroppedBusy'] is None
    assert delta['queueRejectedWindows'] == 1 and delta['queueRejectedAttempts'] == 2
    reset, = reader['export_gap_details']({'host': {1: (4, after), 7: (8, before)}})
    assert reset['nonAtomicWriterDelta']['rejected'] is None
    writer = dict(writerPid=7, writerProcessCreation100ns='123')
    with ZipFile(io.BytesIO(), 'w') as log:
        activity = dict(writer, event='input-idle-window', virtualTargetEnabled=True,
                        windowStartTick=20, windowEndTick=30, hostAcceptedContent=dict(meaningfulFrames=3))
        for name in ('virtual-gamepad-samples.log', 'virtual-gamepad-samples.log.1'):
            log.writestr(name, '\n'.join(map(json.dumps, [
                activity, dict(activity, writerProcessCreation100ns='999', windowEndTick=99),
                dict(activity, virtualTargetEnabled=False, windowStartTick=10)])))
        result = reader['observed_activity'](log, (7, '123'), {1: (19, 21), 2: (30, 35)})
        assert result == dict(meaningfulFrames=3, activeWindows=1, sd64StickWindowsOverlapping=1)
    op = dict(writer, id='7-30-1', startedTickMs='30')
    for value in (0, 30, 2**64-1):
        assert reader['export_number'](value) == reader['export_number'](str(value)) == value
    for value in (False,True,1.0,1.5,-1,'+1',' 30','30.0','',2**64,str(2**64),None):
        try:
            reader['export_number'](value)
        except ValueError:
            pass
        else:
            raise AssertionError('ambiguous export boundary')

    for field, bad in [('writerPid', v) for v in (True, 7.0, '7', 0, -1, 2**32)] + [
            ('writerProcessCreation100ns', v) for v in ('0', '0123', ' 123', '1.23', 123, True, str(2**64))]:
        malformed = dict(op, **{field: bad})
        with ZipFile(io.BytesIO(), 'w') as z:
            z.writestr('YeManCC-export-manifest.txt',
                       f"processId={malformed['writerPid']}\nappVersion=test\nexportOperation=" + json.dumps(malformed))
            try:
                reader['export_identity'](z)
            except ValueError as error:
                assert str(error) == 'manifest writer identity'
            else:
                raise AssertionError('ambiguous process identity')
    for pid in (True, 1.0, '1'):
        assert not reader['matches_writer'](dict(writer, writerPid=pid), (1, '123'))
    assert not reader['matches_writer'](writer, (7, '124'))
    rows = [dict(writer, exportOperation=op, snapshotAvailable=True, busyDropsAtSnapshot=0)]
    binding = dict(runId='run', hostInstanceId='host', epoch=1, persona='elite', targetId='target',
                   requestId='frame-1', powerGeneration=1, configHash='hash', configRevision=1,
                   profileIdentity='profile')
    request = dict(requestId='frame-1', command='SUBMIT_FRAME', sequence=3, sampleSequence=1, monotonicTick=8)
    controls = dict(buttons=4096, backButtons=0, screenButtons=0, lx=0, ly=0, rx=0, ry=0, lt=0, rt=0)
    bound = dict(binding, commandSequence=3, sampleSequence=1, monotonicTick=8)
    witness = dict(outcome='returned', sample=dict(canonical=controls, request=bound, ordinal=1))
    receipt = dict(binding, command='SUBMIT_FRAME', sequence=3, status='frame-accepted', ok=True,
                   sdkFirstWitnesses=[witness])
    frame = dict(nativeReceiptJson=receipt, replayRequest=request, requestId='frame-1',
                 commandSequence=3, wireSampleSequence=1, wireMonotonicTick=8)
    for target, keys in (
        (frame, ('commandSequence', 'wireSampleSequence', 'wireMonotonicTick')),
        (request, ('sequence', 'sampleSequence', 'monotonicTick')),
        (receipt, ('sequence', 'epoch', 'powerGeneration', 'configRevision')),
        (bound, ('commandSequence', 'sampleSequence', 'monotonicTick', 'epoch', 'powerGeneration', 'configRevision')),
    ):
        for key in keys:
            value = target[key]
            for invalid in ([True, 1.0] if value == 1 else [float(value)]):
                target[key] = invalid
                try:
                    list(reader['sdk_receipts'](frame))
                except ValueError as error:
                    assert str(error) in ('invalid SDK sequence', 'invalid host binding counters')
                else:
                    raise AssertionError('ambiguous SDK counter admitted: ' + key)
                finally:
                    target[key] = value
    # Matching copies are not enough: all four sources can carry the same
    # out-of-contract identifier and would otherwise deduplicate together.
    def aligned(keys, good, bad):
        saved = [obj[key] for obj, key in keys]
        try:
            for value in (*good, *bad):
                for obj, key in keys:
                    obj[key] = value
                try:
                    assert len(list(reader['sdk_receipts'](frame))) == 1
                except ValueError:
                    assert value in bad
                else:
                    assert value in good, (keys[0][1], value)
        finally:
            for (obj, key), value in zip(keys, saved):
                obj[key] = value
    for group in (
        [(frame,'commandSequence'),(request,'sequence'),(receipt,'sequence'),(bound,'commandSequence')],
        [(frame,'wireSampleSequence'),(request,'sampleSequence'),(bound,'sampleSequence')],
        [(frame,'wireMonotonicTick'),(request,'monotonicTick'),(bound,'monotonicTick')],
        *([(receipt,key),(bound,key)] for key in ('epoch','powerGeneration','configRevision')),
    ):
        aligned(group, (1, 2**64-1), (0, -1, 2**64))
    aligned([(obj,'requestId') for obj in (frame,request,receipt,bound)],
            ('x'*160, '\U0001f3ae'*80), (1, True, '', 'a\x85b', 'x'*161, '\U0001f3ae'*81))
    for key, cap in (('runId',160), ('targetId',160), ('profileIdentity',96), ('persona',64)):
        aligned([(receipt,key),(bound,key)], ('x'*cap,), ('x'*(cap+1), 'abc\x00'))
    original = list(reader['sdk_receipts'](frame))
    for ordinal in ('1', '01'):
        witness['sample']['ordinal'] = ordinal
        assert list(reader['sdk_receipts'](frame)) == original
    for ordinal in (True, 1.0, -1, '1.0', ' 1', '1e0', '', None, 2**64, str(2**64)):
        witness['sample']['ordinal'] = ordinal
        try:
            list(reader['sdk_receipts'](frame))
        except ValueError as error:
            assert str(error) == 'invalid SDK ordinal'
        else:
            raise AssertionError('invalid SDK ordinal admitted')
    witness['sample']['ordinal'] = 1
    rows.append(dict(category='virtual-sdk-first-witness', firstSample=frame))
    elite = json.loads(json.dumps(frame))
    elite_sample = elite['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']
    elite_sample.pop('sdkArguments', None)
    elite_sample['canonical']['screenButtons'] = 1
    assert next(reader['sdk_receipts'](elite))[1]['nonzeroControls']
    elite_sample['canonical']['screenButtons'] = 2
    try:
        list(reader['sdk_receipts'](elite))
    except ValueError as error:
        assert str(error) == 'SDK controls unavailable'
    else:
        raise AssertionError('unsupported Elite screen button admitted')
    sd_frame = json.loads(json.dumps(frame))
    sd_receipt = sd_frame['nativeReceiptJson']
    sd_sample = sd_receipt['sdkFirstWitnesses'][0]['sample']
    sd_sample['request']['persona'] = sd_receipt['persona'] = 'steamdeck'
    sd_sample['sdkArguments'] = dict(arg, truncated=False)
    assert next(reader['sdk_receipts'](sd_frame))[1]['argumentCheck'] == 'sd64-integrity'
    for key, invalid in (('buttons', 65536), ('buttons', 1.0), ('backButtons', 16),
                         ('screenButtons', 64), ('lx', 10**400), ('ly', -1.01),
                         ('rx', True), ('ry', float('nan')), ('lt', -.01), ('rt', 1.01)):
        canonical = sd_sample['canonical']
        saved, canonical[key] = canonical[key], invalid
        packets = []
        try:
            list(reader['sdk_receipts'](sd_frame, packets))
        except ValueError as error:
            assert str(error) == 'SDK controls unavailable' and not packets
        else:
            raise AssertionError('invalid SD64 control admitted: '+key)
        finally:
            canonical[key] = saved
    assert next(reader['sdk_receipts'](sd_frame))[1]['argumentCheck'] == 'sd64-integrity'
    sd_sample['sdkArguments']['truncated'] = True
    try:
        list(reader['sdk_receipts'](sd_frame))
    except ValueError as error:
        assert 'Incomplete SD64' in str(error)
    else:
        raise AssertionError('Partial SD64 accepted during read-only inspection')
    first_key, first_value = next(reader['sdk_receipts'](frame))
    for field, changed in [('targetId','target-b'),('configHash','hash-b'),('configRevision',2),
                           ('powerGeneration',2),('profileIdentity','alternate'),('persona','steamdeck')]:
        second = json.loads(json.dumps(frame))
        second['nativeReceiptJson'][field] = changed
        second['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']['request'][field] = changed
        assert next(reader['sdk_receipts'](second))[0] != first_key
    changed = json.loads(json.dumps(frame))
    changed['nativeReceiptJson']['sdkFirstWitnesses'][0]['sample']['canonical']['buttons'] = 8192
    key2, value2 = next(reader['sdk_receipts'](changed))
    assert key2 == first_key and value2['witnessSha256'] != first_value['witnessSha256']
    for key in ('hostInstanceId', 'requestId', 'sampleSequence', 'commandSequence', 'monotonicTick'):
        original = bound[key]
        bound[key] = 'mismatch'
        try:
            list(reader['sdk_receipts'](frame))
        except ValueError:
            pass
        else:
            raise AssertionError(key)
        bound[key] = original
    for tick, rid, stage in [(10, 1, 'final'), (15, 2, 'inspection'), (20, 2, 'final')]:
        producer = dict(requestId=rid, stage=stage, persona='disabled', outcome='success',
                        resultScope='local-switch-verification')
        rows.append(dict(category='virtual-step-witness', capturedTickMs=tick,
                         firstSample=dict(observedFrom='input-host-switch-verification', producer=producer)))
    base = dict(writer, kind='sample', inputSource='neptune-hid', connected=True,
                busTick=1, lx=0, ly=0, rx=0, ry=0, lt=0, rt=0)
    samples = [dict(base, t=t, busTick=t, slot=0, buttons=int(t == 12), lx=int(t == 30))
               for t in (10, 11, 12, 13, 15, 20, 21, 30, 31)]
    samples.append(dict(base, t=12, buttons=0, writerProcessCreation100ns='124'))
    for field, bad in [('t', True), ('busTick', 10.0), ('connected', 1), ('slot', False),
                       ('buttons', 65536), ('lt', -1), ('rt', 256), ('lx', -32769),
                       ('ly', 32768), ('rx', False), ('ry', 0.0)]:
        with ZipFile(io.BytesIO(), 'w') as archive:
            archive.writestr('input-capture.jsonl', json.dumps(dict(samples[0], **{field: bad})))
            capture, powers = {}, {}
            try:
                reader['read_input'](archive, (7, '123'), 30, capture=capture, powers=powers)
            except ValueError as exc:
                assert 'invalid input' in str(exc)
            else:
                raise AssertionError(field)
            assert not capture and not powers
    power_scope = reader['sample_power_scope']
    generations = {(1,1):5, (2,2):6, (3,3):None}
    assert power_scope(generations, 1, 2, 6)['samePower'] is True
    assert power_scope(generations, 0, 2, 6)['samePower'] is False
    for start, stop in ((1,3),(3,4)):
        assert power_scope(generations, start, stop, 6)['samePower'] is None
    sd = {(1, 1): (0, 0), (3, 3): (1, 1), (104, 4): (0, 0)}
    history = {k: (True, 'neptune-hid', 0, state[0]) for k, state in sd.items()}
    history[2, 2] = (False, 'none', 0, 0)
    assert reader['input_window'](sd, 0, 104, history)['axisChanges'] is None
    del history[2, 2]
    assert reader['input_window'](sd, 0, 104, history)['axisChanges'] == 1
    for previous, current, pairs in [(1,1,1),(1,2,0),(None,2,0),(None,None,1)]:
        power_map = {(1,1):previous, (3,3):current}
        window = reader['input_window'](sd, 0, 3, history, power_map)
        source, = reader['input_sources'](history, 0, 3, power_map)['sources']
        assert source['comparisons'] == window['comparisons'] == pairs
        assert source['pressedEdges'] == pairs
    good = io.BytesIO()
    controls_seen = dict(calls=1, analogKnownCalls=1, buttonsOrHex='1000', ltMax=0, rtMax=0)
    window = dict(version=2, bindingGeneration=1, windowId=1, attempts=1, sdkReturned=1,
                  sdkThrew=0, pendingCompletions=0, liveFrame=dict(Calls=1), neutral=dict(Calls=0),
                  first=dict(ordinal=1), last=dict(ordinal=1), controls=dict(attempted=controls_seen))
    signal = dict(kind='host-virtual-signal', request=dict(binding, bindingGeneration=1), parameterWindow=window)
    tail = dict(signal, kind='host-virtual-signal-tail', parameterWindow=dict(
        window, version=1, windowId=2, first=dict(ordinal=2), last=dict(ordinal=2),
        liveFrame=dict(Calls=0), neutral=dict(Calls=1), controls=dict(attempted=dict(controls_seen, buttonsOrHex='0'))))
    with ZipFile(good, 'w') as z:
        failure = dict(event='hwinfo-management-failed', pid=7, writerProcessCreation100ns='123',
                       code=7, producerTimeout=dict(attempts=31, missingMappingAttempts=30))
        deferred = dict(event='hwinfo-recovery-launch-deferred', pid=7, writerProcessCreation100ns='123',
                        time='t1', policy='cancel-recovery-data-present', reason='shared-memory-data-present')
        lifecycle = [failure, dict(failure, writerProcessCreation100ns='999', code=15),
                     deferred, dict(deferred, time='t2', reason='other'),
                     dict(deferred, time='t3', writerProcessCreation100ns='999'),
                     dict(deferred, time='t4', event='hwinfo-recovery-retry-scheduled', retryAtTick=45)]
        complete = dict(event='hwinfo-management-complete', pid=7, writerProcessCreation100ns='123',
                        time='t5', code=0, ok=True, dataReady=True, recoveryAttemptId=1,
                        powerGeneration=4, recoveryPowerGeneration=4, recoveryDemandGeneration=3)
        wake = dict(deferred, policy='wait-then-decide', reason='post-resume-wait',
                    ageMs=46, waitMs=3000, powerLifecycle='ready', powerGeneration=47230111)
        edge = dict(wake, event='power-resume-notification', time='2026-12-19T02:11:22.077')
        wake['time'] = '2026-12-19T02:11:22.126'
        lifecycle.extend([dict(edge, time='2026-12-19T02:11:22.130'), edge,
                          dict(edge, writerProcessCreation100ns='999', time='2026-12-19T02:11:22.110'),
                          dict(edge, powerGeneration=47230112), dict(edge, time='invalid')])
        lifecycle.extend([wake, dict(wake, powerGeneration=47230113),
                          dict(wake, ageMs=3000, powerLifecycle='suspended'),
                          dict(wake, ageMs=True), dict(wake, waitMs=None)])
        lifecycle.extend([complete, dict(complete, writerProcessCreation100ns='999', time='t6'),
                          dict(complete, recoveryAttemptId=0), dict(complete, recoveryAttemptId=True),
                          dict(complete, recoveryAttemptId=2, dataReady=False)])
        for name in ('native-lifecycle.log', 'native-lifecycle.log.1'):
            z.writestr(name, '\n'.join(map(json.dumps, lifecycle)))
        z.writestr('input-host-signal.log.prev', json.dumps(signal))
        z.writestr('input-host-signal.log', '\n'.join(map(json.dumps, [tail, tail])))
        z.writestr('YeManCC-export-manifest.txt',
                   'processId=7\nappVersion=test\nexportOperation=' + json.dumps(op))
        machine = dict(resolved=True, deviceClass='HandheldCompanion.Devices.SteamDeck', board='test')
        snapshot = dict(session=1, relayEpoch=1, generation=1, seq=8, fpsActive=True, hwDown=True)
        z.writestr('monitor-export-state.json', json.dumps(dict(machine=machine, snapshot=snapshot)))
        detail = dict(writer, event='monitor-data-snapshot', snapshot=snapshot, producer=dict(healthy=False),
                      hwinfoFpsEvidence=dict(presented='no-game', displayed='no-game'))
        z.writestr('monitor-detail.log', json.dumps(detail))
        z.writestr('virtual-adaptation-session.jsonl', '\n'.join(map(json.dumps, rows)))
        for name in ('input-capture.jsonl', 'input-capture.jsonl.prev'):
            z.writestr(name, '\n'.join(map(json.dumps, samples)))
        seen = {}
        result = inspect(z, seen, {})
        windows = result['afterDisabledUntilNextObservedRequest']
        assert windows[1]['connectedSamples'] == 3 and windows[1]['buttonMaskChanges'] == 2
        assert windows[2]['connectedSamples'] == 2 and windows[2]['axisChanges'] == 1
        assert result['neptuneAfterLastObservedDisabledFinal'] == windows[2]
        assert result['newLocalFinals'][1]['physicalReturn'] is None
        assert not inspect(z, seen, {})['newLocalFinals']
    def switch_boundary(end, tick=31, duplicate=False, reverse=False):
        output = io.BytesIO()
        operation = dict(op, startedTickMs=str(end), id=f'7-{end}-1')
        with ZipFile(good) as src, ZipFile(output,'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'virtual-adaptation-session.jsonl':
                    records = list(map(json.loads,data.splitlines()))
                    records[0]['exportOperation'] = operation
                    producer = dict(records[-1]['firstSample']['producer'],requestId=3)
                    if duplicate:
                        records.append(dict(category='virtual-step-witness',capturedTickMs=31,
                            firstSample=dict(observedFrom='input-host-switch-verification',producer=producer)))
                    records.append(dict(category='virtual-step-witness',capturedTickMs=tick,
                        firstSample=dict(observedFrom='input-host-switch-verification',producer=producer)))
                    if reverse: records[-2:] = reversed(records[-2:])
                    for tick in (30,31):
                        records.append(dict(category='virtual-step-witness',capturedTickMs=tick,
                            firstSample=dict(observedFrom='input-host-release-visibility',producer={})))
                    data = '\n'.join(map(json.dumps,records))
                elif name == 'YeManCC-export-manifest.txt':
                    data = data.decode().replace(json.dumps(op),json.dumps(operation))
                dst.writestr(name,data)
        return output
    # A duplicate can hide a conflicting value before the otherwise valid
    # final field. Test decoded key equivalence and nested SDK records too.
    for member_name, key, shadow in (
        ('YeManCC-export-manifest.txt', b'"writerPid":', br'"writer\u0050id":999,'),
        ('monitor-export-state.json', b'"machine":', b'"machine":null,'),
        ('virtual-adaptation-session.jsonl', b'"writerPid":', b'"writerPid":999,'),
        ('virtual-adaptation-session.jsonl', b'"ordinal":', b'"ordinal":999,'),
    ):
        ambiguous = io.BytesIO()
        with ZipFile(switch_boundary(30)) as src, ZipFile(ambiguous,'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == member_name:
                    assert key in data, key
                    data = data.replace(key, shadow + key, 1)
                dst.writestr(name,data)
        bad, clean = reader['replay']([ambiguous, switch_boundary(30)])
        assert bad.get('rejected'), (member_name, key)
        assert bad['reason'] == 'duplicate JSON field'
        assert not clean.get('rejected') and clean['switchAndVisibilityAfterCutoff'] == 2

    overflow = io.BytesIO()
    with ZipFile(overflow, 'w') as archive:
        archive.writestr('YeManCC-export-manifest.txt', b'x'*(limit+1))
    rejected, following = reader['replay']([overflow, switch_boundary(30)])
    assert rejected['rejected'] and rejected['reason']=='oversize log row'
    assert not following.get('rejected')

    early, later, repeated = reader['replay']([switch_boundary(t) for t in (30,31,31)])
    assert early['switchAndVisibilityAfterCutoff']==2
    assert early['neptuneAfterLastObservedDisabledFinal']['requestId']==2
    assert [row['tick'] for row in early['releaseVisibilityFirstSamples']]==[30]
    assert later['switchAndVisibilityAfterCutoff']==0
    assert set(later['newLocalFinals'])=={3} and not repeated['newLocalFinals']
    assert later['neptuneAfterLastObservedDisabledFinal']['requestId']==3
    assert not later['latestFinalAmbiguous']
    for reverse in (True,False):
        tied = next(reader['replay']([switch_boundary(30,20,reverse=reverse)]))
        assert tied['latestFinalAmbiguous'] and tied['neptuneAfterLastObservedDisabledFinal'] is None
        assert set(tied['newLocalFinals']) == {1,2,3}
        assert tied['afterDisabledUntilNextObservedRequest'][3]['connectedSamples']==2
    assert later['newLocalFinals'][3]['capturedTickMs']==31
    ok, clash, same = reader['replay']([switch_boundary(32),switch_boundary(32,32),switch_boundary(32)])
    assert ok['newLocalFinals'][3]['capturedTickMs']==31 and clash['rejected']
    assert not same['newLocalFinals']
    assert next(reader['replay']([switch_boundary(32,32,True)]))['rejected']
    assert next(reader['replay']([switch_boundary(32,31,True)]))['newLocalFinals'][3]['capturedTickMs']==31
    assert [row['tick'] for row in later['releaseVisibilityFirstSamples']]==[30,31]
    for field, value in [('requestId',True),('requestId',2.0),('requestId',0),('replay',0),
                         ('powerGeneration',1.0),('capturedTickMs',True),('capturedTickMs',20.5),
                         ('startedTickMs',30.5),('snapshotAvailable',1),('missingBinding',None)]:
        corrupted = io.BytesIO()
        with ZipFile(good) as src, ZipFile(corrupted,'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'virtual-adaptation-session.jsonl':
                    records = list(map(json.loads,data.splitlines()))
                    if field == 'startedTickMs':
                        records[0]['exportOperation'][field] = value
                    elif field == 'missingBinding':
                        del records[0]['exportOperation']
                    elif field == 'snapshotAvailable':
                        records[0][field] = value
                    elif field == 'capturedTickMs':
                        records[-1][field] = value
                    else:
                        records[-1]['firstSample']['producer'][field] = value
                    data = '\n'.join(map(json.dumps,records))
                elif field == 'startedTickMs' and name == 'YeManCC-export-manifest.txt':
                    data = data.decode().replace(json.dumps(op),json.dumps(dict(op,startedTickMs=value)))
                dst.writestr(name,data)
        first_ok, bad, next_ok = reader['replay']([good, corrupted, good])
        assert bad.get('rejected') and bad['error']=='ValueError',field
        if field == 'missingBinding':
            assert bad['reason']=='missing session export identity'
        assert first_ok['newLocalFinals'] and not next_ok['newLocalFinals']
        assert first_ok['afterDisabledUntilNextObservedRequest']==next_ok['afterDisabledUntilNextObservedRequest']
    monitor = io.BytesIO()
    with ZipFile(good) as src, ZipFile(monitor, 'w') as dst:
        for name in ('YeManCC-export-manifest.txt', 'monitor-export-state.json', 'monitor-detail.log'):
            dst.writestr(name, src.read(name))
    isolated, = reader['replay']([monitor], 'SD')
    assert isolated['fpsHistory']['samples'] == 1 and 'newLocalFinals' not in isolated
    assert next(reader['replay']([monitor], 'Win5'))['rejected']
    # Exercise the disk manifest planner with in-memory ZIPs and interleaved births.
    from unittest.mock import patch
    later_birth = io.BytesIO()
    with ZipFile(monitor) as src, ZipFile(later_birth, 'w') as dst:
        for name in src.namelist():
            data = src.read(name)
            if name in ('YeManCC-export-manifest.txt','monitor-detail.log'):
                data = data.replace(b'"123"', b'"124"')
            dst.writestr(name, data)
    files = {Path('a'):monitor.getvalue(), Path('b'):later_birth.getvalue(), Path('bad'):b'bad'}
    def open_input(path):
        return ZipFile(io.BytesIO(files[path]))
    replay = reader['replay']
    with patch.dict(replay.__globals__, ZipFile=open_input):
        for names in ('aba','abba','a bad b a'.split()):
            paths = list(map(Path, names))
            batch = list(replay(paths, 'SD'))
            assert batch == list(replay(iter(paths), 'SD'))
            assert not batch[-1]['fpsHistory']['newStates']
            assert sum(bool(row.get('fpsHistory',{}).get('newStates')) for row in batch) == 2
        stream = replay([Path('a'), Path('bad'), Path('b')], 'SD')
        assert next(stream)['fpsHistory']['newStates']
        assert not stream.gi_frame.f_locals['histories']
        assert next(stream)['error'] == 'BadZipFile'
        assert next(stream)['fpsHistory']['newStates']
        stream.close()
        stream = replay([Path('a'), Path('bad')], 'SD')
        next(stream)
        files[Path('bad')] = files[Path('a')]
        assert next(stream)['rejected']
        stream.close()
        files[Path('bad')] = b'bad'
        stream = replay([Path('a'),Path('b')], 'SD')
        next(stream)
        files[Path('b')] = files[Path('a')]
        assert next(stream)['rejected']
    assert next(reader['replay']([monitor], 'ROG-Xbox-2025'))['rejected']
    nested = reader['nested_monitor']
    for board, resolved, accepted in [('LNVNB161216', False, True), ('wrong', False, False),
                                      ('LNVNB161216', 0, False), ('LNVNB161216', True, False)]:
        inner, outer = io.BytesIO(), io.BytesIO()
        with ZipFile(monitor) as src, ZipFile(inner, 'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'monitor-export-state.json':
                    record = json.loads(data)
                    record['machine'].update(resolved=resolved, deviceClass='', board=board, manufacturer='LENOVO')
                    data = json.dumps(record)
                dst.writestr(name, data)
        with ZipFile(outer, 'w') as wrapper:
            wrapper.writestr('YeManCC-logs-1.zip', inner.getvalue())
            wrapper.writestr('image.png', b'ignored')
        report, = reader['replay']([nested(outer)], 'Lenovo-unresolved')
        if accepted:
            assert report['device'] is None and report['machineResolved'] is False
            assert report['fpsHistory']['samples'] == 1 and 'newLocalFinals' not in report
        else:
            assert report['rejected']
        for mode in ('SD','Win5'):
            assert next(reader['replay']([nested(outer)], mode))['rejected']
    for names in [[], ['YeManCC-logs-1.zip','YeManCC-logs-2.zip'], ['YeManCC-logs-1/inner.zip']]:
        outer = io.BytesIO()
        with ZipFile(outer,'w') as wrapper:
            for name in names:
                wrapper.writestr(name,b'')
        try:
            nested(outer)
        except ValueError:
            pass
        else:
            raise AssertionError('ambiguous monitor log')
    rog = io.BytesIO()
    with ZipFile(monitor) as src, ZipFile(rog, 'w') as dst:
        for name in src.namelist():
            data = src.read(name)
            if name == 'monitor-export-state.json':
                record = json.loads(data)
                record['machine'].update(deviceClass='HandheldCompanion.Devices.XboxROGAllyX', board='RC73XA')
                data = json.dumps(record)
            dst.writestr(name, data)
    for mode, device, expected in (('MSI-A8','ClawBZ2EM','MS-1T8K'), ('MSI-C8','ClawA2VM','MS-1T52')):
        for board in ('MS-1T8K', 'MS-1T52', 'RC73XA'):
            exported = io.BytesIO()
            with ZipFile(monitor) as src, ZipFile(exported, 'w') as dst:
                for name in src.namelist():
                    data = src.read(name)
                    if name == 'monitor-export-state.json':
                        record = json.loads(data)
                        record['machine'].update(deviceClass='HandheldCompanion.Devices.'+device, board=board)
                        data = json.dumps(record)
                    dst.writestr(name, data)
            for selected in ('MSI-A8','MSI-C8'):
                report, = reader['replay']([exported], selected)
                if selected == mode and board == expected:
                    assert report['device'] == device and report['fpsHistory']['samples'] == 1
                else:
                    assert report['rejected']
        assert next(reader['replay']([rog], mode))['rejected']
    ally, = reader['replay']([rog], 'ROG-Xbox-2025')
    assert ally['board'] == 'RC73XA' and ally['fpsHistory']['samples'] == 1
    assert next(reader['replay']([rog], 'SD'))['rejected']
    assert next(reader['replay']([rog], 'ROG-Xbox-2025', sdk_replay=True))['rejected']
    assert next(reader['replay']([monitor]))['rejected']
    duplicate = io.BytesIO()
    with ZipFile(monitor) as src, ZipFile(duplicate, 'w') as dst:
        for name in src.namelist():
            prefix = b'processId=999\n' if name == 'YeManCC-export-manifest.txt' else b''
            dst.writestr(name, prefix + src.read(name))
    rejected, recovered = reader['replay']([duplicate, monitor], 'SD')
    assert rejected['rejected'] and rejected['error'] == 'ValueError'
    assert recovered == isolated
    conflict = io.BytesIO(good.getvalue())
    with ZipFile(conflict, 'a') as z:
        z.writestr('monitor-detail.log.1', json.dumps(dict(detail, hwinfoFpsEvidence={})))
    partial = io.BytesIO(good.getvalue())
    with ZipFile(partial, 'a') as z:
        z.writestr('monitor-detail.log.1', '{')
    reports = list(reader['replay']([io.BytesIO(b'bad zip'), conflict, good, partial]))
    assert [r['error'] for r in reports[:2]] == ['BadZipFile', 'ValueError']
    assert len(reports[2]['newLocalFinals']) == 2
    timeout, = reports[2]['exportHwinfoFailures']
    cancelled, other, planned, first, second, expired, invalid, missing, done, later = reports[2]['newRecoveryDecisions']
    assert done['dataReady'] and done['recoveryAttemptId'] == 1 and done['recoveryPowerGeneration'] == 4
    assert not later['dataReady'] and later['recoveryAttemptId'] == 2
    intervals = reader['recovery_intervals']
    start = dict(event='hwinfo-recovery-launch', result='queued', time='2026-12-18T06:52:48.818',
                 recoveryAttemptId=1, powerGeneration=4)
    finish = dict(done, time='2026-12-18T06:52:55.039')
    assert intervals([start, finish])[0]['wallMs'] == 6221
    for change in [dict(recoveryAttemptId=2), dict(powerGeneration=5), dict(recoveryPowerGeneration=5),
                   dict(time='invalid'), dict(time='2026-12-18T06:52:45.039')]:
        assert intervals([start, dict(finish, **change)]) == []
    assert intervals([start, finish, dict(finish, dataReady=False)]) == []
    failed = dict(finish, code=7, reason='shared-memory-timeout')
    retry = dict(start, event='hwinfo-recovery-retry-scheduled', code=7, time='2026-12-18T06:52:55.164')
    # A missing result or Python's True == 1 must never identify a recovery action.
    for left, right in [(None, None), (True, 1), (0, False), ('7', '7')]:
        unmatched, = intervals([start, dict(retry, code=left)], [dict(failed, code=right)])
        assert 'actionDelayMs' not in unmatched
    assert not intervals([dict(start, powerGeneration=1),
                          dict(finish, powerGeneration=1, recoveryPowerGeneration=True)])
    deferred = dict(event='hwinfo-recovery-launch-deferred', reason='post-resume-wait')
    assert not intervals([dict(deferred, powerGeneration=g) for g in (47230111, 47230113)])
    paired, = intervals([start, retry], [failed])
    assert paired['terminal'] == 'hwinfo-management-failed' and paired['actionDelayMs'] == 125
    discard = dict(retry, event='hwinfo-recovery-result-discarded', completedGeneration=4,
                   currentGeneration=4, completedDemandGeneration=1, demandGeneration=3)
    failed['recoveryDemandGeneration'] = 1
    queued = dict(start, recoveryAttemptId=2, time='2026-12-18T06:53:25.266')
    completed = dict(finish, recoveryAttemptId=2, recoveryDemandGeneration=1, time='2026-12-18T06:53:26.000')
    def scheduled(*extra):
        return intervals([start, retry, queued, *extra], [failed])[0]
    assert scheduled(completed)['scheduleToNextQueueWallMs'] == 30102
    for invalid_end in (dict(completed, recoveryDemandGeneration=2), dict(completed, powerGeneration=5),
                  dict(completed, recoveryAttemptId=3), dict(completed, time='invalid')):
        assert 'nextQueuedAttempt' not in scheduled(invalid_end)
    assert 'nextQueuedAttempt' not in scheduled(completed, completed)
    wrong_demand, = intervals([start, dict(discard, completedDemandGeneration=2)], [failed])
    assert 'action' not in wrong_demand
    discarded, = intervals([start, discard], [failed])
    assert discarded['demandChanged'] and not discarded['powerChanged']
    changed_power = dict(discard, powerGeneration=5, currentGeneration=5, demandGeneration=1)
    previous, = intervals([start, dict(start, powerGeneration=5), changed_power], [failed])
    assert previous['powerGeneration'] == 4 and previous['powerChanged'] and not previous['demandChanged']
    assert not intervals([dict(start, powerGeneration=5), changed_power], [failed])
    assert 'demandChanged' not in intervals([start, dict(discard, demandGeneration=None)], [failed])[0]
    assert intervals([start, finish], [failed]) == []
    for wrong in [dict(code=2), dict(recoveryAttemptId=2), dict(powerGeneration=5), dict(time=start['time'])]:
        assert 'action' not in intervals([start, dict(retry, **wrong)], [failed])[0]
    with ZipFile(io.BytesIO(), 'w') as log:
        timed = [dict(detail, time=start['time']), dict(detail, time=start['time']),
                 dict(detail, time=finish['time'], snapshot=dict(snapshot, seq=9)),
                 dict(detail, time='bad', snapshot=dict(snapshot, seq=10)),
                 dict(detail, time=finish['time'], writerPid=99, snapshot=dict(snapshot, seq=11))]
        log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, timed)))
        spans = intervals([start, finish])
        report = reader['fps_history'](log, (detail['writerPid'], detail['writerProcessCreation100ns']), snapshot, {}, spans)
        assert report['exportWallTime']['usable'] == 2 and report['exportWallTime']['unknown'] == 1
        assert spans[0]['monitorSamplesByWallTime'] == 2
        assert 'nextHealthySeq' not in spans[0]
    for generation in (1, 2):
        with ZipFile(io.BytesIO(), 'w') as log:
            down = dict(detail, time=start['time'], producer=dict(healthy=False, readable=False))
            up = dict(detail, time='2026-12-18T06:52:56.207', producer=dict(healthy=True, readable=True),
                      snapshot=dict(snapshot, seq=10, generation=generation, hwDown=False))
            log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, [down, up])))
            spans = intervals([start, retry], [failed])
            reader['fps_history'](log, (detail['writerPid'], detail['writerProcessCreation100ns']), snapshot, {}, spans)
            assert spans[0]['unreadableSamples'] == 1
            assert spans[0].get('nextHealthyWallMs') == (1168 if generation == 1 else None)
            if generation == 1:
                assert spans[0]['nextHealthyNoGame'] is True
                assert spans[0]['nextHealthyPublication'] == 'absent'
    writer_key = detail['writerPid'], detail['writerProcessCreation100ns']
    for field in ('session', 'relayEpoch', 'generation', 'seq'):
        for bad in (True, float(snapshot[field]), -1, 2**64, [], {}):
            wrong = dict(snapshot, **{field: bad})
            with ZipFile(io.BytesIO(), 'w') as log:
                rows = [detail, dict(detail, snapshot=wrong, producer=dict(healthy=True))]
                log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, rows)))
                prior = {}
                result = reader['fps_history'](log, writer_key, wrong, prior)
                assert result['exact'] is None and result['exactPublication'] is None
                assert result['samples'] == len(prior) == 1
                assert result['malformedLines'] == 1
                assert result['malformedExamples'][0]['reason'] == 'invalid-identity'
    with ZipFile(io.BytesIO(), 'w') as archive:
        clean_line = json.dumps(detail)
        shadow = clean_line.replace('"writerPid":', '"writerPid":999,"writerPid":', 1)
        archive.writestr('monitor-detail.log', shadow+'\n'+clean_line+'\n'+shadow)
        prior = {}
        result = reader['fps_history'](archive, writer_key, snapshot, prior)
        assert result['samples'] == len(prior) == 1
        assert result['malformedWriterScope'] == dict(unknown=2)
        assert result['invalidJsonAtMemberEnd'] == 0
        assert [r['reason'] for r in result['malformedExamples']] == ['duplicate-field-writer-unknown']*2
    def check_malformed_context():
        with ZipFile(io.BytesIO(), 'w') as archive:
            corrupt = [dict(detail, producer=[]), dict(detail, producer='bad'),
                       dict(detail, hwinfoFpsEvidence=dict(presented=['usable-row'])),
                       dict(detail, producer=dict(healthy=1)), dict(detail, producer=dict(readable=0))]
            archive.writestr('monitor-detail.log', '\n'.join([*map(json.dumps, corrupt),
                             '['*2000+']'*1999, '1'*5000+'!', json.dumps(detail)]))
            good_only = {}
            check_rows = reader['fps_history'](archive, writer_key, snapshot, good_only)
            assert check_rows['samples'] == len(good_only) == 1
            assert check_rows['malformedLines'] == 7
            assert [issue['reason'] for issue in check_rows['malformedExamples']] == [
                'invalid-producer','invalid-producer','invalid-fps-row-state','invalid-health-flags',
                'invalid-health-flags','invalid-json-writer-unknown','invalid-json-writer-unknown']
            assert check_rows['invalidJsonAtMemberEnd'] == 0
            assert check_rows['malformedWriterScope']==dict(exportWriter=5,unknown=2)
            assert check_rows['malformedContext'][-1]['before'] is None
            assert check_rows['malformedContext'][-1]['after']['pid']==writer_key[0]
        with ZipFile(io.BytesIO(), 'w') as archive:
            left = dict(detail,writerPid=17,writerProcessCreation100ns='172')
            right = dict(detail,writerPid=17,writerProcessCreation100ns='173')
            archive.writestr('monitor-detail.log.1',json.dumps(left)+'\n{')
            archive.writestr('monitor-detail.log','\n'.join([json.dumps(left),'{',json.dumps(right),json.dumps(detail)]))
            partial = reader['fps_history'](archive,writer_key,snapshot,{})
            first_bad, middle_bad = partial['malformedContext']
            assert first_bad['after'] is None and first_bad['before']['birth']=='172'
            assert middle_bad['before']['birth']=='172' and middle_bad['after']['birth']=='173'
            assert first_bad['utf8LineSha256']==middle_bad['utf8LineSha256']
            assert partial['malformedWriterScope']==dict(unknown=2) and partial['samples']==1
            assert partial['invalidJsonAtMemberEnd']==1
    check_malformed_context()
    def check_stage_receipts():
        operation = dict(id='test-case',writerPid=1,writerProcessCreation100ns='123')
        name = 'monitor-detail.log'
        content = '{}\n{\n'
        counters = dict(validJsonRows=1,invalidJsonRows=1)
        copy = dict(copyComplete=True,sourceSizeKnown=True,sourceBytesAtOpen=5,successfulReadBytes=5,
                    successfulWriteBytes=5,monitorWriterBoundary='captured-under-writer-lock')
        template = dict(entry=name,bytes=5,**counters,copyObservation=copy,originalBytesRetained=True,
                        status='inspected',evidenceScope='actual-staged-bytes-not-live-source',
                        oversizeTrailingRecordNotParsed=False,earlierBytesNotInspected=0,oversizeRowsNotParsed=0)
        def stage(files,op=operation):
            with ZipFile(io.BytesIO(),'w') as z:
                z.writestr(name,content)
                if files is not None:
                    z.writestr('log-export-snapshot.json',json.dumps(dict(archiveAttemptContext=dict(exportOperation=op),files=files)))
                return reader['monitor_copy_evidence'](z,operation,{name:counters})
        assert stage(None)['status']=='missing'
        assert stage([template],dict(operation,writerPid=True))['status']=='unbound'
        assert stage([template,template])['members'][name]['status']=='ambiguous'
        assert stage([])['members'][name]['status']=='missing-receipt'
        assert stage([dict(template,validJsonRows=True)])['members'][name]['status']=='incomplete'
        assert stage([dict(template,bytes=9)])['members'][name]['status']=='counts-or-size-differ'
        ok = stage([template])['members'][name]
        assert ok['status']=='counts-and-size-match' and ok['copySizesMatch'] and ok['writerBoundary']
        short = stage([dict(template,copyObservation=dict(copy,successfulWriteBytes=3))])['members'][name]
        assert not short['copySizesMatch']
        partial = dict(template,status='snapshot-partial-tail-retained',partialOrInvalidTrailingRecord=True,
                       recordBoundary='partial-or-invalid-tail-retained')
        retained = stage([partial])['members'][name]
        assert retained['reportedPartialTail'] and retained['status']=='counts-and-size-match'
        inconsistent = dict(partial,partialOrInvalidTrailingRecord=False)
        assert stage([inconsistent])['members'][name]['status']=='incomplete'
    check_stage_receipts()
    packet = dict(fpsSource='hwinfo-presented', fpsObservedAt=1, fps=1, fpsValidUntil=10,
                  pid=1, processCreated='42')
    def read_packets(packets, prior):
        with ZipFile(io.BytesIO(), 'w') as log:
            rows = [dict(detail, observedAtMs=2, snapshot=dict(snapshot, fps=v)) for v in packets]
            log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, rows)))
            return reader['fps_history'](log, writer_key, snapshot, prior)
    for invalid in (dict(packet, pid=True), dict(packet, fpsObservedAt=1.0), dict(packet, fps=True)):
        for split in (False, True):
            prior = {}
            if split:
                assert read_packets([packet], prior)['exactPublication'] == 'hwinfo-presented'
            before = prior.copy()
            try:
                read_packets([invalid] if split else [packet, invalid], prior)
            except ValueError as exc:
                assert 'conflicting FPS evidence' in str(exc)
            else:
                raise AssertionError('merged conflicting FPS types')
            assert prior == before
    assert read_packets([packet, dict(packet)], {})['samples'] == 1
    foreign_prior = {}
    for attempt in range(2):
        with ZipFile(io.BytesIO(), 'w') as log:
            rows = []
            for seq, (a, b) in enumerate([(True, True), (True, False), (False, True), (False, False),
                                          (1, True), (None, False), (False, 'true')], 1):
                selected = dict(presented=dict(atLeastOneFps=a), displayed=dict(atLeastOneFps=b))
                evidence = dict(presented='foreign-target', displayed='foreign-target', selectedRowsV1=selected)
                rows.append(dict(detail, producer=dict(healthy=seq != 2),
                                 snapshot=dict(snapshot, seq=seq, hwDown=seq == 3), hwinfoFpsEvidence=evidence))
            log.writestr('monitor-detail.log', '\n'.join(map(json.dumps, rows+rows)))
            result = reader['fps_history'](log, writer_key, snapshot, foreign_prior)
            assert result['samples'] == 7 and result['exportBothRowsForeign'] == {'absent': 7}
            assert result['newHealthCounts'].get('healthyActiveForeignWithoutFps', 0) == (0 if attempt else 5)
            assert result['newActiveBothForeignFps'] == ({} if attempt else {'absent': 7})
            assert result['newForeignRowsAtLeastOneFps'] == ({} if attempt else
                dict(both=1, neither=1, presentedOnly=1, displayedOnly=1, unknown=3))
    assert [d['powerGeneration'] for d in (first, second)] == [47230111, 47230113]
    assert all(d['resumeTimerRemainingMs'] == 2954 for d in (first, second))
    wake_window, other_window = reports[2]['exportResumeWindows']
    assert [e['wallOffsetMs'] for e in wake_window['notifications']] == [-49, 4]
    assert not other_window['notifications'] and other_window['powerGeneration'] == 47230113
    assert reports[3]['exportResumeWindows'] == reports[2]['exportResumeWindows']
    assert expired['resumeTimerRemainingMs'] == 0 and expired['powerLifecycle'] == 'suspended'
    assert all('resumeTimerRemainingMs' not in d for d in (invalid, missing, cancelled))
    assert cancelled['dataPresentCancellation'] and not other['dataPresentCancellation']
    assert planned['retryAtTick'] == 45 and 'dataPresentCancellation' not in planned
    assert not reports[3]['newRecoveryDecisions']
    assert timeout['reason'] == 'unknown'
    with ZipFile(io.BytesIO(), 'w') as log:
        events = [dict(failure, code=2, detail='HWiNFO64.exe was not found'),
                  dict(failure, code=15, detail='Recovery scope invalidated'),
                  dict(failure, code=7, detail='Fresh HWiNFO shared memory was not confirmed within 30 seconds')]
        log.writestr('native-lifecycle.log', '\n'.join(map(json.dumps, events)))
        assert [e['reason'] for e in reader['recovery_failures'](log, (7, '123'))] == [
            'executable-not-found', 'scope-invalidated', 'shared-memory-timeout']
    with ZipFile(io.BytesIO(), 'w') as log:
        interrupted = dict(failure, code=15, detail='Recovery observation interrupted after producer launch; observation did not stop the producer')
        confirmed = dict(complete, detail='continuing-producer-confirmed')
        events = [interrupted, confirmed, dict(confirmed, code=False), dict(confirmed, dataReady=False)]
        log.writestr('native-lifecycle.log', '\n'.join(map(json.dumps, events)))
        failures, decisions = reader['recovery_history'](log, (7, '123'))
        assert failures[0]['reason'] == 'observation-interrupted-after-launch'
        assert [v.get('reason') for v in decisions.values()] == ['continuing-producer-confirmed', None, None]
    assert timeout['code'] == 7 and timeout['timeout']['missingMappingAttempts'] == 30
    sdk, = reports[2]['newSdkWitnesses']
    assert sdk['nonzeroControls'] and sdk['game'] is None and sdk['driver'] is None
    assert not reports[3]['newSdkWitnesses']
    host = reports[2]['hostWindows']
    assert host['newWindows'] == host['attempts'] == 2
    assert host['exportRanges'] == [dict(persona='elite', firstOrdinal=1, lastOrdinal=2)]
    assert host['neutralCalls'] == host['nonzeroButtonOrTriggerWindows'] == 1
    assert reports[3]['hostWindows']['attempts'] == 0
    assert reports[2]['hostWindowRows'] == dict(new=2, duplicateInExport=1)
    assert reports[3]['hostWindowRows'] == dict(seenEarlier=2, duplicateInExport=1)
    # Disk batches can retire entire Host histories. Streams retain full evidence.
    files = {Path('good'): good.getvalue(), Path('partial'): partial.getvalue(),
             Path('incomplete'): monitor.getvalue()}
    with patch.dict(replay.__globals__, ZipFile=open_input):
        pair = [Path('good'), Path('partial')]
        reference = list(replay(iter(pair)))
        # Supply one synthetic argument to exercise scheduling without launching the SDK.
        original_receipts = replay.__globals__['sdk_receipts']
        calls = []
        def packet_receipts(frame, packets):
            for identity, evidence in original_receipts(frame):
                packets[identity] = bytes(27)
                yield identity, evidence
        def reject_monitor(*args, **kwargs):
            raise ValueError('injected monitor rejection')
        def probe_sdk(packets):
            calls.append(len(packets))
            if len(calls)==1:
                raise ValueError('injected SDK failure')
            return dict(reports=len(packets))
        with patch.dict(replay.__globals__, sdk_receipts=packet_receipts, replay_recorded_arguments=probe_sdk):
            trial = replay([pair[0]]*4, sdk_replay=True)
            with patch.dict(replay.__globals__, monitor_copy_evidence=reject_monitor):
                assert next(trial)['rejected'] and not calls
            assert next(trial)['rejected'] and calls==[1]
            accepted, repeated_sdk = trial
            assert calls==[1,1] and accepted['sdkPrivateReplay']['reports']==1
            assert accepted['fpsHistory']['newStates']==reference[0]['fpsHistory']['newStates']
            assert accepted['hostWindowRows']==reference[0]['hostWindowRows']
            assert not repeated_sdk['fpsHistory']['newStates'] and 'sdkPrivateReplay' not in repeated_sdk
        assert not reference[0].get('rejected') and reference[1]['hostWindowRows']['seenEarlier'] == 2
        batch = replay(pair)
        assert next(batch) == reference[0]
        assert len(batch.gi_frame.f_locals['host_history']) == 2
        assert next(batch) == reference[1]
        assert not batch.gi_frame.f_locals['host_history']
        batch.close()
        damaged = io.BytesIO()
        with ZipFile(good) as src, ZipFile(damaged, 'w') as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == 'virtual-adaptation-session.jsonl':
                    data += b'\n{'
                dst.writestr(name, data)
        files[Path('damaged')] = damaged.getvalue()
        batch = replay([pair[0], Path('damaged'), pair[1]])
        assert next(batch) == reference[0]
        assert next(batch)['error'] == 'JSONDecodeError'
        assert len(batch.gi_frame.f_locals['host_history']) == 2
        assert next(batch) == reference[1]
        assert not batch.gi_frame.f_locals['host_history']
        batch.close()
        fallback = [pair[0], Path('incomplete'), pair[1]]
        assert list(replay(fallback)) == list(replay(iter(fallback)))
        with patch.dict(replay.__globals__, session_hosts=lambda archive:set()):
            assert all(row.get('rejected') for row in replay(pair))
    history = {('host-window', ('run','host'), 1, 1): 1,
               ('pad-cost','run','host',1): 1, ('pad-cost','run','other',1): 2}
    reader['retire_host_history'](history, {'host'})
    assert history == {('pad-cost','run','other',1): 2}
    mouse = reader['mouse_context_summary']
    absent = dict(desktopIsolationTrialSupported=True, backend='ymcc', desktopInputPending=True,
                  desktopIsolationRequestInput=None, desktopMouseNoRequestStageV1='request-context-changed')
    classify = reader['no_request_stage']
    assert classify(absent) == 'request-context-changed'
    assert classify(dict(absent, desktopIsolationRequestInput=0)) is None
    assert classify(dict(absent, desktopIsolationRefreshTick=3)) == 'UNQUALIFIED'
    assert classify(dict(absent, desktopMouseNoRequestStageV1='invalid')) == 'UNQUALIFIED'
    del absent['desktopMouseNoRequestStageV1']
    assert classify(absent) == 'NOT_RECORDED'
    low = dict(fps1Source='hwinfo-displayed-1percent-low', fps1ObservedAt=100,
               fps1=0, fps1ValidUntil=150, pid=4, processCreated='123')
    parsed = reader['fps_packet'](json.dumps(low), 'fps1')
    for tick, expected in [(99,'future'), (100,low['fps1Source']), (149,low['fps1Source']), (150,'expired'), (151,'expired')]:
        assert reader['fps_publication'](parsed, tick, low=True) == expected
    assert reader['fps_publication'](reader['fps_packet'](dict(low, fps1=-1), 'fps1'), 115, True) == 'invalid'
    assert reader['fps_publication'](None, 100) == 'absent'
    for lane, label in enumerate(('presented', 'displayed')):
        source = 'hwinfo-lossless-' + label
        packet = (source, 100, 111.4, 150, 4, '123')
        assert reader['fps_publication'](packet, 115) == source
        assert reader['fps_publication'](packet, 150) == 'expired'
        assert reader['fps_lane'](source) == lane
        assert reader['fps_lane'](source + '-1percent-low', True) is None
        assert reader['fps_lane']('hwinfo-' + label + '-1percent-low', True) == lane
        pair = ['foreign-target', 'foreign-target']
        pair[lane] = 'usable-row'
        row = (tuple(pair), True, True, False, True, 110, packet)
        foreign = (('foreign-target', 'foreign-target'), True, True, False, True, 120, packet)
        lane_samples = {(1, 1): row, (1, 2): foreign}
        assert reader['foreign_fps'](lane_samples) == dict(matchesEarlierUsable=1)
        lane_samples[1, 1] = (tuple(reversed(pair)),) + row[1:]
        assert reader['foreign_fps'](lane_samples) == dict(unmatched=1)
    poll_changes = reader['poll_publication_transitions']
    history = {(1, 1, 12, i): (('usable-row', 'usable-row'), True, True, False, True, i*1000, None, None, 6)
               for i in (7, 8, 9)}
    published = (('usable-row', 'usable-row'), True, True, False, True, 10000,
                 ('hwinfo-presented', 10000, 60, 16000, 4, '123'), None, 10)
    history[1, 1, 12, 10] = published
    stale = (published[0], True, False, True, True, 9000, None, None, 3)
    recovered = reader['readable_recovery']
    pair = {(1,1,12,9): stale, (1,1,12,10): published}
    assert recovered(pair)[0]['publication'] == 'hwinfo-presented'
    for key in [(1,1,13,10), (1,1,12,11), (1,2,12,10)]:
        assert not recovered({(1,1,12,9): stale, key: published})
    assert not recovered({(1,1,12,9): stale[:-1]+(10,), (1,1,12,10): published})
    edges = reader['generation_health_edges']
    assert not edges(pair)
    before = (1,1,14,96)
    after = (1,1,17,97)
    foreign = (('foreign-target','foreign-target'), True, True, False, True, 10258, None, None, 105)
    def check_generation_gaps():
        gaps = reader['generation_fps_gaps']
        blank = published[:5] + (11000, None, None, 11)
        back = published[:5] + (13000, ('hwinfo-presented', 13000, 60, 16000, 4, '123'), None, 13)
        window = {before:published, after:blank, (1,1,17,98):blank[:5]+(12000,)+blank[6:]}
        resumed, = gaps({**window, (1,1,17,99):back})
        assert resumed['observedToPublicationMs']==2000 and resumed['missingSamples']==2
        assert resumed['nextObservation']=='hwinfo-presented'
        merge = reader['writer_generation_gaps']
        writer = (123, '134422233414939327')
        def counters(report):
            return tuple(report['writerGenerationFps'+name] for name in
                         ('GapCount','GapDelta','MissingSampleDelta','RecoveredDelta'))
        previous, prior, counted = {}, {}, set()
        def export(portion, expected):
            prior.update({writer+k: v for k,v in portion.items()})
            report = dict(samples=len(portion), exportGenerationFpsGaps=gaps(portion))
            merged = merge(report, writer, prior, previous)
            reader['count_generation_gaps'](report, counted, merged)
            assert report['newGenerationFpsGapStarts']==expected
            return report
        export({before:published},0)
        start = export({after:blank},1)
        assert not start['exportGenerationFpsGaps']
        assert counters(start)==(1,1,1,0)
        assert start['writerGenerationFpsGapUpdates'][0]['missingSamples']==1
        end = {(1,1,17,99):back}
        assert not export(end,0)['writerGenerationFpsGapUpdates']
        prior[(123,'134422233414939328',1,1,17,98)] = back
        assert not export(end,0)['writerGenerationFpsGapUpdates']
        filled = export({(1,1,17,98):window[1,1,17,98]},0)
        assert filled['writerGenerationFpsGapUpdates']==[resumed]
        assert counters(filled)==(1,0,1,1)
        repeat = dict(newStates={})
        assert not merge(repeat, writer, prior, previous)
        assert counters(repeat)==(1,0,0,0)
        assert not repeat['writerGenerationFpsGapUpdates'] and not repeat['writerGenerationFpsGapWithdrawals']
        assert list(previous.values())==[resumed]
        assert not export(window,0)['writerGenerationFpsGapUpdates']
        ambiguous = export({(1,1,16,97):blank},0)
        assert ambiguous['writerGenerationFpsGapWithdrawals']==[resumed]
        assert counters(ambiguous)==(0,-1,-2,-1)
        assert not export(window,0)['writerGenerationFpsGapWithdrawals']
        assert counters(export(end,0))==(0,0,0,0)
        # A duplicate end sequence invalidates the recovery, not the start.
        previous.clear()
        prior.clear()
        counted.clear()
        assert counters(export({**window,**end},1))==(1,1,2,1)
        assert counters(export({(1,1,18,99):back},0))==(1,0,0,-1)
        starts = set()
        for observations, expected in [(window,1),({**window,(1,1,17,99):back},0),(window,0)]:
            history = dict(exportGenerationFpsGaps=gaps(observations))
            reader['count_generation_gaps'](history, starts)
            assert history['newGenerationFpsGapStarts']==expected
        reader['count_generation_gaps'](history, set())
        assert history['newGenerationFpsGapStarts']==1
        for wrong in [(2,1,17,99),(1,2,17,99),(1,1,18,99),(1,1,17,100)]:
            assert gaps({**window,wrong:back})[0]['observedToPublicationMs'] is None
        for duplicate in [(1,1,15,96),(1,1,16,97)]:
            assert not gaps({**window,duplicate:blank})
        for index, value, reason in [(5,12000,'invalid-clock'),(5,True,'invalid-clock'),
                                     (2,False,'health-or-demand-change'),(1,False,'health-or-demand-change')]:
            end = back[:index]+(value,)+back[index+1:]
            truncated, = gaps({**window,(1,1,17,99):end})
            assert truncated['nextObservation']==reason and truncated['observedToPublicationMs'] is None
    check_generation_gaps()
    cross = {after:foreign, before:stale}
    edge, = edges(cross)
    assert edge['observedGapMs']==1258 and edge['pollAdvanceSeconds']==102
    assert edge['bothRowsForeign'] and edge['publication']=='absent' and not recovered(cross)
    for wrong in [(2,1,17,97),(1,2,17,97),(1,1,13,97),(1,1,17,98)]:
        assert not edges({before:stale,wrong:foreign})
    for duplicate in [(1,1,15,96),(1,1,16,97)]:
        assert not edges({**cross,duplicate:foreign})
    for index, value in [(5,9000),(8,3),(8,True),(4,False)]:
        damaged = foreign[:index]+(value,)+foreign[index+1:]
        assert not edges({before:stale,after:damaged})
    def check_resume_samples():
        from datetime import datetime, timedelta
        start = datetime(2026,12,20,14,58,2)
        wake = dict(firstWaitAt=start.isoformat(), remainingAtFirstWaitMs=3000)
        observe = reader['resume_monitor_samples']
        for delta, expected in [(2999,True),(3000,False),(3001,False)]:
            window = wake.copy()
            observe([window], [(start,before),(start+timedelta(milliseconds=delta),after)], cross)
            evidence = window['monitorByWallTime']
            assert evidence['firstDownMs']==0 and ('firstHealthy' in evidence)==expected
            assert 'firstFpsMs' not in evidence
        window = wake.copy()
        observe([window], [(start,before),(start,after)], cross)
        assert window['monitorByWallTime']==dict(samples=2,ambiguousTimes=2)
        window = wake.copy()
        second = dict(wake,firstWaitAt=(start+timedelta(seconds=1)).isoformat())
        observe([second,window],[(start,before),(start+timedelta(seconds=1),after)],{before:stale,after:published})
        assert 'firstFpsMs' not in window['monitorByWallTime']
        assert second['monitorByWallTime']['firstFpsMs']==0
        duplicates = [wake.copy(),wake.copy()]
        observe(duplicates,[(start,after)],cross)
        assert all('monitorByWallTime' not in w for w in duplicates)
    check_resume_samples()
    transition, = poll_changes(history)
    assert transition['emptySamples'] == 3 and transition['observedElapsedMs'] == 3000
    assert transition['pollAdvanceSeconds'] == 4
    del history[1, 1, 12, 9]
    assert not poll_changes(history)
    history[1, 1, 13, 9] = history[1, 1, 12, 8]
    assert not poll_changes(history)
    timeline = reader['isolation_timeline']
    entered = dict(time='2026-12-18T10:51:33.852', powerGeneration=12, currentPowerGeneration=12,
                   edge=24, desktopMouse=True, desktopMouseBackend='ymcc', reason='native-foreground-entered')
    loss = dict(entered, time='2026-12-18T10:51:33.979', reason='desktop-topology-unverified')
    returned = dict(entered, time='2026-12-18T10:51:34.913', reason='foreground-or-config-transition',
                    configurationReturned=True)
    terminal = dict(returned, time='2026-12-18T10:51:35.814', cycleForRestore=True,
                    cycleAccepted=True, refreshSeriesActive=False, refreshFailed=False)
    result, = timeline([entered, loss, loss, returned, terminal])
    assert result['afterEntryMs'] == 127 and result['configurationReturnedMs'] == 934
    assert result['refreshTerminalMs'] == 1835
    for changed in [dict(currentPowerGeneration=13), dict(edge=25), dict(cycleAccepted=False),
                    dict(refreshSeriesActive=True), dict(refreshFailed=True), dict(desktopMouse=False)]:
        assert 'refreshTerminalMs' not in timeline([entered, loss, returned, dict(terminal, **changed)])[0]
    waiting = dict(sequence=10, powerGeneration=4, mode='auto', requestedOn=True, on=False,
                   reason='desktop_exclusive_input_pending', policyReason='desktop_foreground',
                   desktopMousePendingRequestV1=dict(requestPowerGeneration=4, requestSequence=1))
    started = dict(waiting, sequence=11, on=True, reason='backend_started')
    changed_context = dict(waiting, **absent, desktopMouseNoRequestStageV1='request-context-changed')
    changed_context.pop('desktopMousePendingRequestV1')
    def outcomes(*rows):
        return mouse(rows, (7, '123'), {})[0]['exportChangedContextWaitOutcomes']
    repeated = dict(changed_context, sequence=11)
    assert outcomes(changed_context, repeated, dict(started, sequence=12)) == {'backendStarted': 1}
    assert outcomes(changed_context, repeated) == {'endOfExport': 1}
    assert outcomes(changed_context, dict(started, sequence=12)) == {'gapOrPowerChange': 1}
    assert outcomes(changed_context, dict(started, powerGeneration=5)) == {'gapOrPowerChange': 1}
    assert outcomes(changed_context, dict(started, on=False, policyReason='game_library_foreground',
                                          reason='backend_stopped')) == {'game_library_foreground': 1}
    summary, seen_mouse = mouse([waiting, started, waiting], (7, '123'), {})
    assert summary['newRows'] == 2 and summary['nextAfterAutoWaiting'] == dict(on=1)
    assert summary['exportAutoWaitingRequests'] == 1
    active = dict(started, time='2026-12-18T10:51:33.867')
    lost = dict(active, sequence=12, time='2026-12-18T10:51:33.981', requestedOn=False,
                on=False, policyReason='desktop_exclusive_input_lost', reason='backend_stopped')
    auto = mouse([lost, active, lost], (7, '123'), {})[0]
    assert auto['adjacentAutoLossCount'] == 1 and auto['adjacentAutoLosses'][0]['wallMs'] == 114
    earlier = dict(active, sequence=10, time='2026-12-19T02:40:09.723')
    latest = dict(active, time='2026-12-19T02:40:09.925')
    stopped = dict(lost, time='2026-12-19T02:40:09.973')
    repeated = [latest, earlier, stopped, latest]
    summary, observed = mouse(repeated, (7, '123'), {})
    pair, = summary['newAdjacentAutoLosses']
    assert pair['wallMs'] == 48 and pair['observedSpanMs'] == 250 and pair['observedOnRows'] == 2
    assert mouse(repeated, (7, '123'), observed)[0]['newAdjacentAutoLossCount'] == 0
    for change in [dict(sequence=8), dict(on=False), dict(mode='on'), dict(powerGeneration=77)]:
        single = mouse([dict(earlier, **change), latest, stopped], (7, '123'), {})[0]
        assert single['adjacentAutoLosses'][0]['observedOnRows'] == 1
    for stamp in ('invalid', '2026-12-19T02:40:10.000'):
        reversed_time = mouse([dict(earlier, time=stamp), latest, stopped], (7, '123'), {})[0]
        assert reversed_time['adjacentAutoLosses'][0]['observedSpanMs'] is None
    for change in [dict(mode='on'), dict(sequence=13), dict(powerGeneration=5), dict(on=True)]:
        assert not mouse([active, dict(lost, **change)], (7, '123'), {})[0]['adjacentAutoLosses']
    assert mouse([waiting], (7, '123'), seen_mouse)[0]['newRows'] == 0
    assert mouse([waiting], (7, '999'), seen_mouse)[0]['newRows'] == 1
    for changed in [dict(started, sequence=12), dict(started, powerGeneration=5)]:
        assert mouse([waiting, changed], (7, '123'), {})[0]['nextAfterAutoWaiting'] == dict(noAdjacentSamePower=1)
    assert mouse([dict(waiting, powerGeneration=5)], (7, '123'), {})[0]['exportAuto']['noRequestIdentity'] == 1
    try:
        mouse([dict(waiting, on=True)], (7, '123'), seen_mouse)
    except ValueError as error:
        assert 'conflicting mouse context' in str(error)
    else:
        raise AssertionError('conflicting mouse context accepted')
    with ZipFile(io.BytesIO(), 'w') as mixed:
        rows = [signal, signal, dict(signal, request=dict(signal['request'], hostInstanceId='different')),
                dict(signal, request=dict(signal['request'], configHash='different'))]
        mixed.writestr('input-host-signal.log', '\n'.join(map(json.dumps, rows)))
        counts = {}
        unmatched = reader['UnmatchedHostRows']()
        stats, new = reader['host_windows'](mixed, {'host': {reader['host_binding'](binding)}}, {}, row_counts=counts, unmatched=unmatched)
        assert unmatched.compare(None)['overlap'] is None and unmatched.total==2
        later = reader['UnmatchedHostRows']()
        later.add(json.dumps(rows[2]))
        later.add(json.dumps(rows[2]))
        assert later.compare(unmatched)==dict(status='compared',rows=2,overlap=1,unmatchedInPrevious=1,
                                             previouslyMatched=0,absentFromPrevious=1,absentNeutralReasons={})
        moved = reader['UnmatchedHostRows']()
        for item in [signal,signal,signal,rows[2]]:
            moved.add(json.dumps(item))
        assert moved.compare(unmatched)==dict(status='compared',rows=4,overlap=1,unmatchedInPrevious=3,
                                             previouslyMatched=2,absentFromPrevious=1,absentNeutralReasons={})
        assert moved.compare(None)['absentFromPrevious'] is None
        neutral = dict(version=2, attempts=1, sdkReturned=1, sdkThrew=0, pendingCompletions=0,
                       **{k:dict(Calls=int(k=='neutral')) for k in ('liveFrame','internalTouch','neutral','internalIdle','other')})
        command = dict(signal, reason='submit-neutral-command', outcome='returned', joinEligible=False, parameterWindow=neutral)
        release = dict(command, reason='release-neutral')
        prior_rows, current_rows = reader['UnmatchedHostRows'](), reader['UnmatchedHostRows']()
        prior_rows.add(json.dumps(command), matched=True)
        for item in (command,release,release):
            current_rows.add(json.dumps(item),row=item)
        assert current_rows.compare(prior_rows)['absentNeutralReasons']=={'release-neutral':2}
        assert current_rows.compare(current_rows)['absentNeutralReasons']=={}
        for bad in (dict(command,joinEligible=0),dict(command,outcome='threw'),dict(command,kind='host-virtual-signal-tail'),
                    *(dict(command,parameterWindow=dict(neutral,**patch)) for patch in
                      [dict(version=True),dict(attempts=True),dict(liveFrame=dict(Calls=1)),
                       dict(neutral=dict(Calls=True)),dict(sdkReturned=1.0),dict(other=None)])):
            assert reader['unmatched_neutral_reason'](bad) is None
        capped = reader['UnmatchedHostRows']()
        capped.limit = 1
        capped.add('old',matched=True)
        capped.add('other')
        assert not capped.matched and not capped.rows and moved.compare(capped)['previouslyMatched'] is None
        later.limit = 1
        later.add(json.dumps(rows[3]))
        assert not later.rows and later.total==3
        assert later.compare(unmatched)['status']=='fingerprint-limit'
        assert unmatched.compare(later)['overlap'] is None
        assert counts == dict(new=1, duplicateInExport=1, unwitnessedHost=1, unwitnessedBinding=1)
        assert len(new) == stats['newWindows'] == 1 and not stats['retainedPadWindowGroups']
    bindings = {'host': {reader['host_binding'](binding)}}
    with ZipFile(io.BytesIO(), 'w') as archive:
        archive.writestr('input-host-signal.log', json.dumps(signal))
        _, prior_windows = reader['host_windows'](archive, bindings, {})
    assert len(prior_windows) == 1
    def check_window_fields():
        for part in ('configHash','profileIdentity','hostInstanceId','runId','persona','targetId'):
            for invalid in (True,1,'',None):
                try:
                    reader['host_binding'](dict(binding,**{part:invalid}))
                except ValueError:
                    continue
                raise AssertionError('invalid binding text')
        for changes in [dict(loss=dict(queueRejectedAttempts=True)),dict(loss=dict(queueRejectedWindows=-1)),
                        dict(neutral=dict(Calls=False)),dict(neutral=dict(Calls=1)),
                        dict(first=dict(ordinal=1,tick=1.0)),dict(last=dict(ordinal=1,tick=False)),
                        dict(first=dict(ordinal=1,tick=2),last=dict(ordinal=1,tick=1)),
                        *[dict(controls=dict(attempted=dict(controls_seen,**{k:v}))) for k,v in
                          [('ltMax',False),('rtMax',65536),('buttonsOrHex','-1'),('buttonsOrHex','f'*17)]]]:
            altered = dict(signal,parameterWindow=dict(window,**changes))
            with ZipFile(io.BytesIO(),'w') as archive:
                archive.writestr('input-host-signal.log',json.dumps(altered))
                try:
                    reader['host_windows'](archive,bindings,{})
                except ValueError as err:
                    assert 'invalid host' in str(err)
                else:
                    raise AssertionError('malformed Host fields admitted')
    check_window_fields()
    for field in ('version', 'windowId', 'bindingGeneration', 'requestGeneration'):
        for invalid in (True, 1.0):
            if field == 'requestGeneration':
                changed = dict(signal, request=dict(signal['request'], bindingGeneration=invalid))
            else:
                changed = dict(signal, parameterWindow=dict(window, **{field:invalid}))
            for same_export in (True, False):
                batch = [signal, changed] if same_export else [changed]
                history = {} if same_export else prior_windows.copy()
                with ZipFile(io.BytesIO(), 'w') as archive:
                    archive.writestr('input-host-signal.log', '\n'.join(map(json.dumps, batch)))
                    try:
                        reader['host_windows'](archive, bindings, history)
                    except ValueError as error:
                        assert str(error) == 'invalid host window identity'
                    else:
                        raise AssertionError('non-integral host identity admitted')
                assert history == ({} if same_export else prior_windows)
    for endpoint in ('first','last'):
        for invalid in (True, 1.0, '1', None):
            altered = dict(window, **{endpoint:dict(ordinal=invalid)})
            with ZipFile(io.BytesIO(), 'w') as archive:
                archive.writestr('input-host-signal.log', json.dumps(dict(signal, parameterWindow=altered)))
                try:
                    reader['host_windows'](archive, {'host': {reader['host_binding'](binding)}}, {})
                except ValueError as error:
                    assert str(error) == 'invalid host ordinal'
                else:
                    raise AssertionError('invalid host ordinal admitted')
    for endpoint in ('first','last'):
        timed = dict(window, first=dict(ordinal=1,tick=10), last=dict(ordinal=1,tick=10))
        conflict = dict(timed, **{endpoint:dict(ordinal=1,tick=11)})
        for within in (True, False):
            original = dict(signal, parameterWindow=timed)
            duplicate = dict(signal, parameterWindow=conflict)
            with ZipFile(io.BytesIO(), 'w') as archive:
                archive.writestr('input-host-signal.log', json.dumps(original))
                bindings = {'host': {reader['host_binding'](binding)}}
                _, recorded = reader['host_windows'](archive, bindings, {})
            with ZipFile(io.BytesIO(), 'w') as archive:
                rows = [original,duplicate] if within else [duplicate]
                archive.writestr('input-host-signal.log', '\n'.join(map(json.dumps,rows)))
                try:
                    reader['host_windows'](archive, bindings, {} if within else recorded)
                except ValueError as error:
                    assert str(error) == 'conflicting host window'
                else:
                    raise AssertionError('changed Host timestamps merged')
    for ordinal in (1, 4):
        altered = dict(window, windowId=3, first=dict(ordinal=ordinal), last=dict(ordinal=ordinal),
                       loss=dict(queueRejectedAttempts=2))
        with ZipFile(io.BytesIO(), 'w') as z:
            z.writestr('input-host-signal.log', '\n'.join(map(json.dumps, [signal, dict(signal, parameterWindow=altered)])))
            try:
                stats, _ = reader['host_windows'](z, {'host': {reader['host_binding'](binding)}}, {})
            except ValueError as err:
                assert ordinal == 1 and str(err) == 'overlapping host windows'
            else:
                assert ordinal == 4 and stats['retainedInteriorGaps'] == stats['exportQueueRejectedAttempts'] == 2
                assert stats['exportInteriorGaps'] == 2
    def ordinal_window(ordinal, host='host'):
        sample = dict(window, windowId=ordinal, first=dict(ordinal=ordinal), last=dict(ordinal=ordinal))
        return dict(signal, parameterWindow=sample, request=dict(signal['request'], hostInstanceId=host))
    history = {}
    def read_windows(*signals):
        with ZipFile(io.BytesIO(), 'w') as log:
            log.writestr('input-host-signal.log', '\n'.join(map(json.dumps,signals)))
            hosts = {h:{reader['host_binding'](dict(binding,hostInstanceId=h))} for h in ('host','another')}
            summary, fresh = reader['host_windows'](log, hosts, history)
            history.update(fresh)
            return summary
    assert read_windows(ordinal_window(1), ordinal_window(4,'another'))['retainedInteriorGaps'] == 0
    split = read_windows(ordinal_window(4))
    assert split['exportInteriorGaps'] == 0 and split['retainedInteriorGaps'] == 2
    assert read_windows(ordinal_window(2), ordinal_window(3))['retainedInteriorGaps'] == 0
    assert reports[2]['fpsHistory']['exact'] == ('no-game', 'no-game')
    assert reports[2]['fpsHistory']['exactProducerHealthy'] is False
    assert reports[2]['fpsHistory']['newHealthCounts']['activeNoGameUnhealthy'] == 1
    assert not reports[3]['fpsHistory']['newHealthCounts']
    assert sum(reports[2]['fpsHistory']['newStates'].values()) == 1
    assert not reports[3]['fpsHistory']['newStates']
    assert reports[3]['fpsHistory']['malformedLines'] == 1
    for tail, middle, expected in [('{', '{}', 1), ('{}', '{', 0), ('{', '{', 1)]:
        with ZipFile(io.BytesIO(), 'w') as log:
            for member in ('monitor-detail.log.1', 'monitor-detail.log'):
                log.writestr(member, middle+'\n'+tail+'\n')
            result = reader['fps_history'](log, (7, '123'), snapshot, {})
            assert result['invalidJsonAtMemberEnd'] == 2*expected
            assert result['malformedLines'] == 2*((middle == '{') + (tail == '{'))

    assert reports[3]['fpsHistory']['malformedExamples'] == [dict(member='monitor-detail.log.1',
        line=1, utf8Bytes=1, reason='invalid-json-writer-unknown')]
    assert reports[2]['newHwinfoFailures'] == reports[2]['exportHwinfoFailures']
    assert not reports[3]['newHwinfoFailures']
    with ZipFile(io.BytesIO(), 'w') as log:
        log.writestr('monitor-detail.log', ('null\n'*10)+json.dumps(detail))
        issues = reader['fps_history'](log, (7, '123'), snapshot, {})
        assert issues['malformedLines'] == 10 and len(issues['malformedExamples']) == 8
    with ZipFile(io.BytesIO(), 'w') as empty:
        missing = reader['read_input'](empty, (7, '123'), 30)
        assert reader['input_window'](missing, 0, 30)['connectedSamples'] is None
        empty.writestr('input-capture.jsonl', json.dumps(samples[0]))
        single = reader['read_input'](empty, (7, '123'), 30)
        assert reader['input_window'](single, 0, 30)['axisChanges'] is None
        assert reader['input_window'](single, 10, 30)['connectedSamples'] == 0


def check_private_reports():
    # HMAxis projection and bit order are independent of the C# SDK report builder.
    import random
    import struct
    rng = random.Random(31)
    states = [struct.pack('<HB6f',b,h,*([v]*6)) for b,h,v in
              [(0,0,0.5),(1,1,0.0),(1024,8,1.0),(2047,2,0.25),(0,0,0.9)]]
    states += [struct.pack('<HB6f',1<<i,i%9,0,1,0.25,0.75,0.125,1) for i in range(11)]
    states += [struct.pack('<HB6f',rng.randrange(2048),rng.randrange(9),*[rng.random() for _ in range(6)])
               for _ in range(256)]
    sd = bytes([1,0,9,64])+bytes(60)
    edge = bytes(range(63))
    result = reader['replay_recorded_arguments']([sd,edge,sd,bytes(63),bytes([255])*63,edge,*states])
    assert result['reports']==278 and result['scope']=='private-memory-only'
    assert {k:v['reports'] for k,v in result['layouts'].items()}=={'sd64':2,'dualsense-edge':4,'elite-state':272}
    print(json.dumps(result))


if __name__ == '__main__':
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--sdk-memory',action='store_true',help='Also check isolated SDK report encoding')
    args=parser.parse_args()
    check()
    if args.sdk_memory:
        check_private_reports()
    print('Steam Deck field fixture windows PASS')
