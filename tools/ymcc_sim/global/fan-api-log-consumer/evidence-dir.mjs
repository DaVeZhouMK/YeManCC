import fs from 'node:fs';
import path from 'node:path';

const workspace=path.resolve('G:/YeManCC-Work');

export function freshFanEvidenceDir(raw) {
 const drive=typeof raw==='string'?path.parse(raw).root:'';
 if(!/^[a-z]:[\\/]$/i.test(drive)||raw.slice(drive.length).split(/[\\/]/).some(part=>!part||/[ .]$|[<>:"|?*\x00-\x1f]/.test(part)||/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])(?:[ .]|$)/i.test(part)))throw Error('FRESH_ABSOLUTE_EVIDENCE_DIR_REQUIRED');
 const dir=path.resolve(raw),parent=path.dirname(dir),relative=path.relative(workspace,dir);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('EVIDENCE_DIR_OUTSIDE_WORKSPACE');
 if(fs.lstatSync(dir,{throwIfNoEntry:false}))throw Error('FRESH_ABSOLUTE_EVIDENCE_DIR_REQUIRED');
 const entry=fs.lstatSync(parent,{throwIfNoEntry:false});
 if(!entry?.isDirectory()||entry.isSymbolicLink()||path.relative(parent,fs.realpathSync.native(parent)))throw Error('PLAIN_EXISTING_EVIDENCE_PARENT_REQUIRED');
 return dir;
}
