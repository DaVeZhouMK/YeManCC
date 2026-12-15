/** Connect already filtered ordinary-ZIP observations to the frozen normalizer.
 * No original command/session is reconstructed; identities describe the new
 * projected array and retain the separate original archive identity.
 */
import {createHash} from 'node:crypto';
import {normalizeFanApiRecords} from './fan-api-log-consumer/normalize.mjs';
export function connectFanApiProjections(plan) {
 const original=plan.events??[],groups=new Map();
 for(const event of original) {
  if(event.event!=='fan-api.observation')continue;
  if(!groups.has(event.memberId))groups.set(event.memberId,[]);
  groups.get(event.memberId).push(event);
 }
 if(!groups.size) {
  plan.events=plan.status==='FAIL'?[]:original;
  return plan;
 }
 const projected=new Map();
 const batches=[];
 let fatal=plan.diagnostics.some(row=>row.status==='FAIL');
 for(const [memberId,rows] of groups) {
  const records=rows.map(row=>({atMs:row.atMs,event:row.fanApiRecord?.event,details:row.fanApiRecord?.details}));
  // Hash the exact JSON array without allocating its full serialized string.
  const digest=createHash('sha256').update('[');
  for(const [index,record] of records.entries()) {
   if(index)digest.update(',');
   digest.update(JSON.stringify(record));
  }
  const sha256=digest.update(']').digest('hex');
  const normalized=normalizeFanApiRecords(records,{sourceIdentity:{kind:'source-derived-fixture',sha256}});
  batches.push({memberId,sourceEventIds:rows.map(row=>row.id),projectedArrayIdentity:{kind:'source-derived-fixture',sha256},
   identityMeaning:'SHA of JSON.stringify(filtered reconstructed records); never the original ZIP or member-byte SHA',
   normalizedScope:normalized.scope,diagnostics:normalized.diagnostics});
  const diagnosticGroups=new Map();
  for(const diagnostic of normalized.diagnostics) {
   const status=diagnostic.severity==='reject'&&!['OBSERVATION_VERSION_MISSING','OBSERVATION_VERSION_UNSUPPORTED'].includes(diagnostic.code)?'FAIL':'INCOMPLETE';
   if(status==='FAIL'&&!fatal){fatal=true;projected.clear();}
   const code='FAN_API_'+diagnostic.code,key=`${status}:${code}`;
   const line=diagnostic.recordIndex?rows[diagnostic.recordIndex-1]?.line:undefined;
   let summary=diagnosticGroups.get(key);
   if(!summary) {
    summary={status,code,memberId,count:0};
    diagnosticGroups.set(key,summary);
    plan.diagnostics.push(summary);
   }
   summary.count++;
   if(line!==undefined&&(summary.firstLine===undefined||line<summary.firstLine))summary.firstLine=line;
  }
  // Keep every batch receipt, but a fatal plan cannot publish any replay event.
  if(!fatal)for(const event of normalized.events) {
   const source=rows[event.line-1];
   projected.set(source,{...event,id:source.id,memberId:source.memberId,line:source.line,
    sourceProjection:'ordinary-log-allowlisted-record',originalObservationTime:source.time??null,
    originalTimeBasis:source.timeBasis??null,originalAtMs:source.atMs,
    target:'owned-mock-only',timingStatus:source.timingStatus});
  }
 }
 plan.fanApiIngestion={ordinaryZipProjectionConnected:true,normalizerReadsOriginalZip:false,
   originalArchiveIdentity:plan.sourceArchive,originalMemberByteHashesAvailable:false,
   modelIdentityEstablished:false,originalUserIntentEstablished:false,originalSessionCorrelationEstablished:false,
   exactOriginalTimelineReplayed:false,physicalReceipts:0,batches};
 plan.status=fatal?'FAIL':plan.status!=='READY'||plan.diagnostics.length?'INCOMPLETE':'READY';
 plan.events=[];
 if(plan.status!=='FAIL')for(const source of original) {
  const event=source.event==='fan-api.observation'?projected.get(source):source;
  if(event)plan.events.push(event);
 }
 return plan;
}
