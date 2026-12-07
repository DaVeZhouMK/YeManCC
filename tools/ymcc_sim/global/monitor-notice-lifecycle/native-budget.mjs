export const deadlineKey='YMCC_SIM_CASE_DEADLINE_EPOCH_MS';

export function stageBudget(cap, inherited=process.env[deadlineKey], now=Date.now()){
 if(inherited===undefined)return cap;
 const deadline=Number(inherited);
 if(!/^[1-9]\d*$/.test(inherited)||!Number.isSafeInteger(deadline))throw Error('NOTICE_NATIVE_DEADLINE_INVALID');
 const remaining=deadline-now;
 if(remaining<=0)throw Error('NOTICE_NATIVE_DEADLINE_EXHAUSTED');
 return Math.min(cap,remaining);
}
