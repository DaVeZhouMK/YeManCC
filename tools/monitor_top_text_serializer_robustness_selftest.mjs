import assert from 'node:assert/strict';
import {publisherInputs,runPublisher,sha,requirePublisher,robustCode} from './fixtures/monitor_top_string.mjs';
const input=publisherInputs(true);
requirePublisher(input);
const code=robustCode(input);
runPublisher(input,'text_serializer_robustness',code,execute=>{
 const result=execute().value;
 result.instrumentedSourceSha256=sha(code);
 return result;
},['/Zi']);
