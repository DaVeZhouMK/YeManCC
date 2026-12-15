"""Convert a Win5 Chinese field-observation template into checker input.

Requires the operator/triager's explicit selection of the original ZIP and
plain-text note. This is a conversion, not a product, clock, or archive check.
"""
import argparse
from datetime import date, time
import hashlib
import json
from pathlib import Path
import re

from check_win5_isolation_field import action_window, parse_device_time, validate_operator_cycle
from measure_log_zip_delta import verified_zip_stream

UNKNOWN = ('', '未记录', '不确定', '没观察')
SWITCH = dict(zip(('开', '关'), ('on', 'off')))
RESPONSES = dict(zip(('有响应', '无响应'), ('responded', 'no-response')))
VIRTUAL_TYPES = {'关闭': 'disabled', '关闭虚拟手柄': 'disabled', 'SteamDeck': 'steamdeck',
                 'PS5': 'dualsense-edge', 'DualSense Edge': 'dualsense-edge', 'Xbox': 'elite', 'Xbox Elite': 'elite'}
LABELS = ('设备日期 / UTC 偏移', '机型', '游戏 / 显示模式', '是否同一游戏进程', '普通隔离', '虚拟手柄', '虚拟手柄类型', '高频日志', '测试按键',
          '打开前按键时间', '发出打开动作时间', '浮层打开时按键时间', '发出关闭动作时间', '关闭后按键时间',
          '按下导出时间', '浮层实际消失时间', '未复现或其他现象')
RESPONSE_PART = re.compile(r'(?:^|\s|[;；])(?P<name>YMCC|游戏)\s*[:：]\s*(?P<value>[^；;\s]*)\s*(?:[;；]|$)')
# A colon surrounded by a known label is the only line delimiter; a clock's
# internal colons must stay in the original value.
FIELD = re.compile(r'^(?P<key>[^:：]+)[:：](?P<value>.*)$')
# The retired delivery template embedded a colon-delimited marker in its label.
LEGACY_IDENTITY_FIELDS = (
    ('testPackageSha', re.compile(r'测试包 ZIP SHA-256（应为 `[0-9a-f]{64}`）[:：](.*)')),
    ('runningMarker', re.compile(r'导出 `runningNativeBuild\.compiledMarker`（应为 `YMCC-NATIVE-BUILD:v1:[0-9a-f]{64}`）[:：](.*)')),
    ('writerAgreement', re.compile(r'marker writer PID / birth 与 exportOperation PID / birth 一致[:：](.*)')),
    ('fieldArchiveSha', re.compile(r'原始回传 ZIP SHA-256[:：](.*)')),
)
MINUTE = re.compile(r'[0-9]{2}:[0-9]{2}')
CLOCK = re.compile(r'[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?')
DEVICE_HEADER = re.compile(r'(?P<date>[0-9]{4}-[0-9]{2}-[0-9]{2})\s*(?:/|\s)\s*(?P<offset>[+-][0-9]{2}:[0-9]{2})')


def known_choice(value, choices, field, unknown):
    if value in UNKNOWN:
        return unknown
    if value not in choices:
        raise ValueError(f'明确填写 {field} 或写未记录，不保留多项候选')
    return choices[value]


def read_template(text, *, zip_sha256):
    fields = {}
    legacy = set()
    for line in text.splitlines():
        line = line.strip()
        if not line or line in ('```', '```text'):
            continue
        for name, pattern in LEGACY_IDENTITY_FIELDS:
            old = pattern.fullmatch(line)
            if old is None:
                continue
            if name in legacy:
                raise ValueError('重复旧版旁注身份标签')
            legacy.add(name)
            claim = old[1].strip()
            if name == 'fieldArchiveSha' and claim not in UNKNOWN:
                if not re.fullmatch(r'[0-9a-fA-F]{64}', claim) or claim.lower() != zip_sha256:
                    raise ValueError('旧版旁注的原始回传 ZIP SHA-256 与配对原件不符')
            break
        else:
            old = None
        if old is not None:
            continue
        match = FIELD.fullmatch(line)
        if match is None or (key := match['key'].strip()) not in LABELS:
            raise ValueError('请只传模板正文，保留标签；本工具不解读自由文本')
        if key in fields:
            raise ValueError(f'重复旁注标签: {key}')
        fields[key] = match['value'].strip()
    if not fields:
        raise ValueError('未找到模板旁注')

    header = fields.get('设备日期 / UTC 偏移', '')
    device = DEVICE_HEADER.fullmatch(header) if header not in UNKNOWN else None
    if header not in UNKNOWN and device is None:
        raise ValueError('设备日期和偏移请用 YYYY-MM-DD / +08:00，或写未记录')
    if device:
        date.fromisoformat(device['date'])
        parse_device_time(device['date'] + 'T00:00:00' + device['offset'])

    unjoined = {}

    def raw_time(label, value):
        if value in UNKNOWN:
            return None
        if MINUTE.fullmatch(value) or (device is None and CLOCK.fullmatch(value)):
            time.fromisoformat(value)  # Validate the supplied label; never pad it for matching.
            unjoined[label] = dict(rawLabel=value, reason='minute-precision-only' if MINUTE.fullmatch(value)
                                   else 'missing-device-date-or-offset')
            return None
        if CLOCK.fullmatch(value):
            value = device['date'] + 'T' + value + device['offset']
        _, offset = parse_device_time(value)
        if device and offset != device['offset']:
            raise ValueError('旁注时间 UTC 偏移与设备偏移不一致')
        return value

    def press(label, expected):
        text = fields.get(label, '')
        result = dict.fromkeys(expected, 'unknown')
        if text in UNKNOWN:
            return None, result
        first = RESPONSE_PART.search(text)
        if first is None:
            return raw_time(label, text), result
        stamp, rest = text[:first.start()].strip(), text[first.start():].strip()
        seen = set()
        for token in re.split('[;；]', rest):
            m = FIELD.fullmatch(token.strip())
            if m is None or (name := m['key'].strip()) not in expected or name in seen:
                raise ValueError(f'{label}: 响应必须是相应标签且不重复')
            seen.add(name)
            result[name] = known_choice(m['value'].strip(), RESPONSES, name, 'unknown')
        return raw_time(label, stamp), result

    baseline, a = press('打开前按键时间', ('游戏',))
    overlay, b = press('浮层打开时按键时间', ('YMCC', '游戏'))
    returned, c = press('关闭后按键时间', ('游戏',))
    game_mode = fields.get('游戏 / 显示模式','')
    if ' / ' in game_mode:
        game, mode = game_mode.rsplit(' / ', 1)
    else:
        game, mode = game_mode, '未记录'
    note = dict(schemaVersion=1, fieldZipSha256=zip_sha256,
                game=game.strip() or '未记录', displayMode=mode.strip() or '未记录',
                testButton=fields['测试按键'] if fields.get('测试按键', '') not in UNKNOWN else None,
                conversionV1=dict(unjoinedClockLabels=unjoined),
                sameGameInstance=known_choice(fields.get('是否同一游戏进程',''), {'是':True,'否':False}, '同一游戏进程', None),
                times=dict(baselinePress=baseline,overlayOpen=raw_time('发出打开动作时间', fields.get('发出打开动作时间','')),
                           overlayPress=overlay,overlayClose=raw_time('发出关闭动作时间', fields.get('发出关闭动作时间','')),
                           returnPress=returned,exportRequested=raw_time('按下导出时间', fields.get('按下导出时间',''))),
                responses=dict(baselineGame=a['游戏'], overlayYmcc=b['YMCC'], overlayGame=b['游戏'],returnGame=c['游戏']),
                settings={key:known_choice(fields.get(label,''),SWITCH,label,'unknown') for key,label in (
                    ('ordinaryIsolation','普通隔离'),('virtualController','虚拟手柄'),('highFrequencyLogs','高频日志'))})
    model = fields.get('机型', '')
    if model not in UNKNOWN:
        note['deviceModel'] = model
    persona = known_choice(fields.get('虚拟手柄类型', ''), VIRTUAL_TYPES, '虚拟手柄类型', None)
    if persona is not None:
        note['virtualControllerType'] = persona
    if '浮层实际消失时间' in fields:
        note['overlayDisappeared'] = raw_time('浮层实际消失时间', fields['浮层实际消失时间'])
    other = fields.get('未复现或其他现象', '')
    if other not in UNKNOWN and other.isprintable():
        note['otherObservationV1'] = dict(state='truncated' if len(other) > 512 else 'retained', text=other[:512])
    return note


def load_paired_template(archive, note_path):
    with note_path.open('rb') as file:
        raw = file.read(16385)
    if len(raw) > 16384:
        raise ValueError('旁注超过 16 KiB')
    with verified_zip_stream(archive) as (_, sha):
        note = read_template(raw.decode('utf-8-sig'), zip_sha256=sha)
    note['conversionV1'].update(noteSha256=hashlib.sha256(raw).hexdigest(),
                                scope='explicit triager-selected note/ZIP pair; no observed build, time-zone or input authority')
    return note


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--zip', type=Path, required=True, help='the ZIP explicitly paired with this note by the operator or triager')
    p.add_argument('--note', type=Path, required=True)
    p.add_argument('--out', type=Path, required=True, help='new JSON destination')
    p.add_argument('--action-window', nargs=2, required=True, metavar=('START', 'END_EXCLUSIVE'))
    args = p.parse_args()
    try:
        bounds = action_window(*args.action_window)
        note = load_paired_template(args.zip, args.note)
        validate_operator_cycle(note, *bounds)
        with args.out.open('x', encoding='utf-8') as file:
            json.dump(note,file,ensure_ascii=False,indent=2)
            file.write('\n')
    except (ValueError, OSError) as exc:
        p.error(str(exc))


if __name__ == '__main__':
    main()
