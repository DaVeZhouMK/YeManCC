"""Restore same-row shared recipe fields in detailed input capture samples."""

_MARKER = 'accelSharedRecipeSchema'
_TEXTS = ('sourceSha256', 'sourceScope', 'provider', 'validationScope')
_PATHS = ('sourcePath', 'sourceBundle')
_LEGACY = 'legacyFieldOverride'


def expand_sample_capability(row):
    """Decode the two literal fields only. Missing/contradictory markers confer no evidence."""
    matrix=row.get('hcMatrixCandidate')
    cap=matrix.get('motionCapability') if isinstance(matrix,dict) else None
    if not isinstance(cap,dict):
        return None
    if 'deckTextV1' not in cap:
        return cap
    if (row.get('kind')!='sample' or row.get('inputSource')!='neptune-hid' or
            'deckContextRefreshV1' in row or 'deckRefreshReasonV1' in row or
            cap['deckTextV1'] is not True or 'reason' in cap or 'verificationScope' in cap or
            type(cap.get('schema')) is not int or cap['schema']!=1 or
            cap.get('deviceClass')!='HandheldCompanion.Devices.SteamDeck' or
            cap.get('controllerProvider')!='neptune-hid' or cap.get('sourceRoute')!='controller-specific'):
        return None
    restored=dict(cap)
    del restored['deckTextV1']
    restored['reason']='controller-route-implemented;fresh-selected-source-and-runtime-owner-still-required'
    restored['verificationScope']='software-route-and-current-model-binding;not-physical-or-output-acceptance'
    return restored


def expand_sample_event(row):
    """Restore only explicit same-line Windows zeros, never controller data."""
    event=row.get('event')
    if not isinstance(event,dict):
        return None
    if 'deckZeroAxesV1' not in event:
        return event
    active=event.get('activeBindingGeneration')
    if (row.get('kind')!='sample' or row.get('inputSource')!='neptune-hid' or
            'deckContextRefreshV1' in row or 'deckRefreshReasonV1' in row or
            not isinstance(row.get('imu'),dict) or row['imu'].get('imuActive') is not False or
            len(row['imu'])!=1 or len(event)!=4 or event['deckZeroAxesV1'] is not True or
            event.get('sameBindingGeneration') is not False or event.get('currentBindingGeneration') is not False or
            type(active) is not int or not 0<=active<1<<64):
        return None
    result=dict(event)
    del result['deckZeroAxesV1']
    for axis in ('gyro','accel'):
        result[axis]=dict(sequence=0,rejectedNumericSamples=0,timestamp100ns=0,
                          hcTimeOfDayMs=0.0,receiptTick=0,bindingGeneration=0)
    return result


def expand_recipe_receipt(receipt):
    """Return the full projection, or None for a malformed or unknown compact receipt."""
    if not isinstance(receipt, dict):
        return None
    if _MARKER not in receipt:
        return receipt
    if type(receipt[_MARKER]) is not int or receipt[_MARKER] != 1:
        return None
    gyro, accel = receipt.get('gyro'), receipt.get('accel')
    if not isinstance(gyro, dict) or not isinstance(accel, dict):
        return None
    if type(gyro.get('id')) is not str or type(accel.get('id')) is not str:
        return None
    if any(key in accel for key in (*_TEXTS, *_PATHS, _LEGACY)):
        return None
    if (any(type(gyro.get(key)) is not str for key in _TEXTS) or
            any(key in gyro and type(gyro[key]) is not str for key in _PATHS) or
            type(gyro.get(_LEGACY)) is not bool):
        return None
    result = {key: value for key, value in receipt.items() if key != _MARKER}
    result['accel'] = {**accel, **{key: gyro[key] for key in (*_TEXTS, *_PATHS, _LEGACY) if key in gyro}}
    return result
