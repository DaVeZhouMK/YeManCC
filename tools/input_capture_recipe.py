"""Restore same-row shared recipe fields in detailed input capture samples."""

import json

_MARKER = 'accelSharedRecipeSchema'
_TEXTS = ('sourceSha256', 'sourceScope', 'provider', 'validationScope')
_PATHS = ('sourcePath', 'sourceBundle')
_LEGACY = 'legacyFieldOverride'


DECK_IMPL_DEFAULTS = dict(modelSelectorImplemented=False, inputConsumerImplemented=True,
                          controllerReportCaptureImplemented=True, calibrationOwnerImplemented=True)


DECK_TEXT_DEFAULTS = dict(
    reason='controller-route-implemented;fresh-selected-source-and-runtime-owner-still-required',
    verificationScope='software-route-and-current-model-binding;not-physical-or-output-acceptance')


def deck_capability_states(row,cap):
    """Text stands alone; the implementation marker requires valid text."""
    text=impl='unmarked'
    if isinstance(cap,dict):
        if 'deckTextV1' in cap:
            valid=(row.get('kind')=='sample' and row.get('inputSource')=='neptune-hid' and
                   'deckContextRefreshV1' not in row and 'deckRefreshReasonV1' not in row and
                   cap['deckTextV1'] is True and not DECK_TEXT_DEFAULTS.keys() & cap.keys() and
                   type(cap.get('schema')) is int and cap['schema']==1 and
                   cap.get('deviceClass')=='HandheldCompanion.Devices.SteamDeck' and
                   cap.get('controllerProvider')=='neptune-hid' and cap.get('sourceRoute')=='controller-specific')
            text='reported' if valid else 'invalid'
        if 'deckImplV1' in cap:
            valid=(text=='reported' and cap['deckImplV1'] is True and not DECK_IMPL_DEFAULTS.keys() & cap.keys())
            impl='reported' if valid else 'invalid'
    return text,impl


def expand_sample_capability(row):
    """Never partially expand a receipt with a malformed marker."""
    matrix=row.get('hcMatrixCandidate')
    cap=matrix.get('motionCapability') if isinstance(matrix,dict) else None
    if not isinstance(cap,dict):
        return None
    text,impl=deck_capability_states(row,cap)
    if 'invalid' in (text,impl):
        return None
    if text=='unmarked':
        return cap
    restored=dict(cap)
    del restored['deckTextV1']
    restored.update(DECK_TEXT_DEFAULTS)
    if impl=='reported':
        del restored['deckImplV1']
        restored.update(DECK_IMPL_DEFAULTS)
    return restored


def expand_sample_lane(row):
    """No previous sample or inferred controller state is needed."""
    lane=row.get('testLane')
    if not isinstance(lane,dict):
        return None
    if 'deckLaneV1' not in lane:
        return lane
    if (row.get('kind')!='sample' or row.get('inputSource')!='neptune-hid' or
            'deckContextRefreshV1' in row or 'deckRefreshReasonV1' in row or
            len(lane)!=4 or lane['deckLaneV1'] is not True or
            lane.get('motionTriggered') is not False or lane.get('pairProven') is not False or
            lane.get('proofId')!='pair-unproven-safe-zero'):
        return None
    result=dict(lane)
    del result['deckLaneV1']
    result.update(motionTriggerResolved=True,aimingSightsTriggerResolved=True,
                  calibrationPairProven=False,calibrationOnlyProcess=False,
                  sameProvider=False,selectorBound=False)
    return result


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


def _valid_shared_axes(receipt):
    gyro, accel = receipt.get('gyro'), receipt.get('accel')
    if not isinstance(gyro, dict) or not isinstance(accel, dict):
        return False
    if type(gyro.get('id')) is not str or type(accel.get('id')) is not str:
        return False
    if any(key in accel for key in (*_TEXTS, *_PATHS, _LEGACY)):
        return False
    if (any(type(gyro.get(key)) is not str for key in _TEXTS) or
            any(key in gyro and type(gyro[key]) is not str for key in _PATHS) or
            type(gyro.get(_LEGACY)) is not bool):
        return False
    return True


def _full_sample_recipe(recipe):
    # Native can leave an unbound ID or digest empty. Validate structure
    # without equating provider family, provider ID or physical binding.
    if not isinstance(recipe,dict) or recipe.get('admissionIndependent') is not True or 'accelSharedRecipeSchema' in recipe:
        return False
    for key in ('gyro','accel'):
        axis=recipe.get(key)
        if not isinstance(axis,dict) or type(axis.get('legacyFieldOverride')) is not bool:
            return False
        if any(not isinstance(axis.get(k),str) for k in ('id','provider','sourceSha256','sourceScope','validationScope')):
            return False
        if any(k in axis and not isinstance(axis[k],str) for k in ('sourcePath','sourceBundle')):
            return False
    return True


def recipe_binding_state(row,expanded):
    matrix=row['hcMatrixCandidate']
    receipt=matrix.get('recipeReceipt')
    if not _full_sample_recipe(expanded):
        return 'invalidMatrix'
    if 'hcSelectorCandidate' not in row:
        return 'matrixOnlyCompact' if 'accelSharedRecipeSchema' in receipt else 'matrixOnlyFull'
    selector=row['hcSelectorCandidate']
    full=selector.get('effectiveRecipeReceipt') if isinstance(selector,dict) else None
    if (not _full_sample_recipe(full) or type(selector.get('resolved')) is not bool or
            selector.get('providerBindingProven') is not False):
        return 'invalidSelector'
    if matrix['resolved'] is not selector['resolved']:
        return 'matrixMismatch'
    try:
        same=json.dumps(full,sort_keys=True,allow_nan=False)==json.dumps(expanded,sort_keys=True,allow_nan=False)
    except (RecursionError,ValueError,TypeError):
        return 'recipeMismatch'
    return 'selectorMatch' if same else 'recipeMismatch'


def deck_empty_recipe(row):
    # Return only fixed V2 defaults, never variable V1 metadata. A bad or
    # unknown schema must not result in a partially restored Deck sample.
    matrix=row.get('hcMatrixCandidate')
    receipt=matrix.get('recipeReceipt') if isinstance(matrix,dict) else None
    if not isinstance(receipt,dict) or _MARKER not in receipt:
        return 'unmarked',None
    version=receipt[_MARKER]
    if type(version) is int and version==1:
        # V1 keeps variable metadata inline on gyro and can occur on a
        # selector refresh. Validate without emitting paths or assigning
        # the fixed V2 expansion cost to this older representation.
        if (type(matrix.get('resolved')) is not bool or matrix.get('providerBindingProven') is not False or
                receipt.get('admissionIndependent') is not True or not _valid_shared_axes(receipt)):
            return 'invalid',None
        # Only compare a selector actually present on this row. A missing
        # selector on a regular delta does not require history reconstruction.
        if 'hcSelectorCandidate' in row and recipe_binding_state(row,expand_recipe_receipt(receipt))!='selectorMatch':
            return 'invalid',None
        return 'unmarked',None
    if (type(version) is not int or version!=2 or row.get('kind')!='sample' or
            row.get('connected') is not True or row.get('inputSource')!='neptune-hid' or
            'hcSelectorCandidate' in row or 'deckContextRefreshV1' in row or 'deckRefreshReasonV1' in row or
            type(matrix.get('resolved')) is not bool or matrix.get('providerBindingProven') is not False):
        return 'invalid',None
    full=expand_recipe_receipt(receipt)
    return ('reported',full) if full is not None else ('invalid',None)


def deck_zero_spaces(row):
    if 'deckZeroSpacesV1' not in row:
        return 'unmarked',None
    motion=row.get('controllerMotion')
    event=row.get('event')
    matrix=row.get('hcMatrixCandidate')
    cap=matrix.get('motionCapability') if isinstance(matrix,dict) else None
    if (row['deckZeroSpacesV1'] is not True or row.get('connected') is not True or
            any(k in row for k in ('offset','playerSpace','worldSpace','hcSelectorCandidate')) or
            not isinstance(event,dict) or event.get('deckZeroAxesV1') is not True or
            expand_sample_event(row) is None or not isinstance(motion,dict) or
            motion.get('calibrationOwner')!='neptune-session' or
            any(motion.get(k) is not False for k in ('sampleObserved','processed','sourcePairProven')) or
            any(k in motion for k in ('physicalIdentity','captureEpoch','powerGeneration','rawGeneration',
                                      'capturedAt','seqV1','processorV1')) or
            not isinstance(cap,dict) or cap.get('controllerSampleObserved') is not False):
        return 'invalid',None
    return 'reported',dict(offset=dict(x=0.0,y=0.0,z=0.0),
                           playerSpace=dict(x=0.0,y=0.0),worldSpace=dict(x=0.0,y=0.0))


def deck_zero_candidate(row,spaces=None):
    matrix=row.get('hcMatrixCandidate')
    if not isinstance(matrix,dict) or 'deckZeroCandidateV1' not in matrix:
        return 'unmarked',None
    if spaces is None:
        spaces=deck_zero_spaces(row)[0]
    if (matrix['deckZeroCandidateV1'] is not True or spaces!='reported' or
            row.get('matrixAdmission') is not False or matrix.get('resolved') is not False or
            matrix.get('providerBindingProven') is not False or 'gyro' in matrix or 'accel' in matrix):
        return 'invalid',None
    return 'reported',dict(gyro=dict(gx=0.0,gy=0.0,gz=0.0),accel=dict(x=0.0,y=0.0,z=0.0))


def deck_sample_defaults(row):
    """Emit only dictionary-defined additions, never the source's inline values."""
    if not isinstance(row,dict) or row.get('kind')!='sample' or row.get('inputSource')!='neptune-hid':
        return dict(state='not-deck-sample')
    matrix=row.get('hcMatrixCandidate')
    cap=matrix.get('motionCapability') if isinstance(matrix,dict) else None
    additions={}
    invalid=[]
    spaces,vectors=deck_zero_spaces(row)
    if spaces=='invalid':
        invalid.append('deckZeroSpacesV1')
    candidate,axes=deck_zero_candidate(row,spaces)
    if candidate=='invalid':
        invalid.append('deckZeroCandidateV1')
    elif candidate=='reported':
        additions['hcMatrixCandidate']=dict(removeMarker='deckZeroCandidateV1',fields=axes)
    recipe,full=deck_empty_recipe(row)
    if recipe=='invalid':
        invalid.append(_MARKER)
    elif recipe=='reported':
        additions['hcMatrixCandidate.recipeReceipt']=dict(removeMarker=_MARKER,markerValue=2,fields={},
            axisFields={axis:{k:v for k,v in full[axis].items() if k!='id'} for axis in ('gyro','accel')})
    for key,state in zip(('deckTextV1','deckImplV1'),deck_capability_states(row,cap)):
        if state=='invalid':
            invalid.append(key)
    for name,marker,original,expand in (
            ('testLane','deckLaneV1',row.get('testLane'),expand_sample_lane),
            ('event','deckZeroAxesV1',row.get('event'),expand_sample_event),
            ('hcMatrixCandidate.motionCapability','deckTextV1',cap,expand_sample_capability)):
        if not isinstance(original,dict) or marker not in original:
            continue
        restored=expand(row)
        if restored is None:
            if marker!='deckTextV1':
                invalid.append(marker)
        else:
            additions[name]=dict(removeMarker=marker,fields={k:v for k,v in restored.items() if k not in original})
            if marker=='deckTextV1' and 'deckImplV1' in original:
                additions[name]['additionalRemoveMarkers']=['deckImplV1']
    if invalid:
        return dict(state='invalid-marker',invalidMarkers=invalid)
    if not additions:
        return dict(state='unmarked')
    return dict(state='restored',byObject=additions,
                **({'atSample':dict(removeMarker='deckZeroSpacesV1',fields=vectors)} if spaces=='reported' else {}),
                scope='Fixed same-row defaults only. Not an assertion of writer, device, motion or delivery.')


def expand_recipe_receipt(receipt):
    """Return the full projection, or None for a malformed or unknown compact receipt."""
    if not isinstance(receipt, dict):
        return None
    if _MARKER not in receipt:
        return receipt
    if type(receipt[_MARKER]) is not int:
        return None
    if receipt[_MARKER]==2:
        if (set(receipt)!={_MARKER,'admissionIndependent','gyro','accel'} or
                receipt['admissionIndependent'] is not True or
                any(receipt[axis]!={'id':''} for axis in ('gyro','accel'))):
            return None
        axis=dict(id='',sourceSha256='',provider='',legacyFieldOverride=False,
                  sourceScope='frozen-hc-device-source',
                  validationScope='declared-source-recipe;physical-axis-not-claimed')
        return dict(gyro=axis,accel=axis.copy(),admissionIndependent=True)
    if receipt[_MARKER] != 1:
        return None
    if not _valid_shared_axes(receipt):
        return None
    gyro, accel = receipt['gyro'], receipt['accel']
    result = {key: value for key, value in receipt.items() if key != _MARKER}
    result['accel'] = {**accel, **{key: gyro[key] for key in (*_TEXTS, *_PATHS, _LEGACY) if key in gyro}}
    return result
