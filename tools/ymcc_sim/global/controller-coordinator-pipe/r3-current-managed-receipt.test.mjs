import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {optimizeManagedReceipt} from './r3-current-managed-receipt.mjs';
const source=fs.readFileSync(new URL('../../../fixtures/input_lifecycle_integration/ManagedEntry.cs',import.meta.url),'utf8');
test('actual fixture entry restores exactly after receipt-only optimization',()=>{const r=optimizeManagedReceipt(source);assert.equal(r.restore(r.text),source);assert.notEqual(r.originalSha256,r.optimizedSha256);assert(r.text.includes('else ManagedFixtureReceiptJson.Write(stream, receipt);'));assert(r.text.includes('ManagedFixtureReceiptJson.WriteAndCompare(stream, receipt)'));});
test('original final flush and exclusive CreateNew remain byte identical',()=>{const r=optimizeManagedReceipt(source);for(const line of ['using var stream = new FileStream(options.Receipt, FileMode.CreateNew, FileAccess.Write, FileShare.None);','await stream.FlushAsync().ConfigureAwait(false);','Console.Error.WriteLine("fixture receipt write failed: " + ex.GetType().Name);'])assert.equal(r.text.split(line).length,2);});
test('duplicate original writer is refused',()=>assert.throws(()=>optimizeManagedReceipt(source+source)));
test('changed receipt serializer is refused',()=>assert.throws(()=>optimizeManagedReceipt(source.replace('await JsonSerializer.SerializeAsync(stream, receipt,','await JsonSerializer.SerializeAsync(stream, changedReceipt,'))));
test('nonexclusive or overwriting output is refused',()=>{assert.throws(()=>optimizeManagedReceipt(source.replace('new FileStream(options.Receipt, FileMode.CreateNew, FileAccess.Write, FileShare.None)','new FileStream(options.Receipt, FileMode.Create, FileAccess.Write, FileShare.None)')));assert.throws(()=>optimizeManagedReceipt(source.replace('new FileStream(options.Receipt, FileMode.CreateNew, FileAccess.Write, FileShare.None)','new FileStream(options.Receipt, FileMode.CreateNew, FileAccess.Write, FileShare.Read)')));});
test('missing final flush is refused',()=>assert.throws(()=>optimizeManagedReceipt(source.replace('await stream.FlushAsync().ConfigureAwait(false);',''))));
test('ambiguous receipt stream or flush is refused',()=>{
 const stream='using var stream = new FileStream(options.Receipt, FileMode.CreateNew, FileAccess.Write, FileShare.None);';
 const flush='await stream.FlushAsync().ConfigureAwait(false);';
 assert.throws(()=>optimizeManagedReceipt(source+'\n'+stream),/Exactly one owned exclusive fresh receipt stream/);
 assert.throws(()=>optimizeManagedReceipt(source.replace(flush,flush+'\n'+flush)),/Exactly one original receipt flush/);
});
test('reordered flush or intervening branch is refused',()=>{
 const write='await JsonSerializer.SerializeAsync(stream, receipt, new JsonSerializerOptions { WriteIndented = true }).ConfigureAwait(false);';
 const flush='await stream.FlushAsync().ConfigureAwait(false);';
 assert.throws(()=>optimizeManagedReceipt(source.replace(write,'__WRITE__').replace(flush,write).replace('__WRITE__',flush)),/adjacent and ordered/);
 assert.throws(()=>optimizeManagedReceipt(source.replace(flush,'if (canPublish) '+flush)),/adjacent and ordered/);
});

test('a duplicate generated writer is refused',()=>assert.throws(()=>optimizeManagedReceipt(source+'\ninternal static class ManagedFixtureReceiptJson {}')));
