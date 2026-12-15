import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
let passed=0,failed=0;
const now=Date.parse('2026-12-15T07:00:00Z');
class TestDate extends Date{static now(){return now}}
for(const file of ['pet-information-appointments/index.html','pet-information-firebase-test/appointments/index.html']){
 const s=fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
 const state=s.match(/^const state=.*$/m)[0];
 const when=s.match(/^function when\(v\)\{(?:[^\n]*\}|[\s\S]*?^\})/m)[0];
 const reminders=s.match(/^function visitAlerts\(v\)\{[\s\S]*?^\}/m)[0];
 const calendar=s.match(/^function cal\(v\)\{[\s\S]*?^\}/m)[0];
 let body='',alerts=[],clicks=0,filename='';
 const ctx={Date:TestDate,TextEncoder,Blob:class{constructor(parts){body=parts.join('')}},URL:{createObjectURL:()=> 'blob:fixture',revokeObjectURL(){}},document:{createElement:()=>({click(){clicks++;filename=this.download}})},alert:m=>alerts.push(m),setTimeout(){}};
 vm.createContext(ctx);vm.runInContext([state,when,reminders,calendar,'this.qa={when,visitAlerts,cal}'].join('\n'),ctx);
 const {when:parse,visitAlerts,cal}=ctx.qa;
 const fixture={id:'QA-fixture',clientName:'Synthetic, test; client',doctor:'Synthetic doctor',phone:'00000000',status:'confirmed',paymentStatus:'paid',preferredDate:'2026-12-15',preferredTime:'10:30'};
 const alertsFor=v=>Array.from(visitAlerts(v),x=>x.key);
 const test=(name,fn)=>{body='';alerts=[];clicks=0;try{fn();passed++;console.log('PASS '+file+' '+name)}catch(e){failed++;console.error('FAIL '+file+' '+name+': '+e.message)}};
 test('Kuwait time converted to UTC',()=>assert.equal(parse(fixture),Date.parse('2026-12-15T07:30:00Z')));
 test('final appointment takes precedence',()=>assert.equal(parse({...fixture,finalDate:'2026-12-16',finalTime:'13:15'}),Date.parse('2026-12-16T10:15:00Z')));
 test('missing date rejected',()=>assert.ok(Number.isNaN(parse({...fixture,preferredDate:''}))));
 test('nonexistent date rejected',()=>assert.ok(Number.isNaN(parse({...fixture,preferredDate:'2026-02-30'}))));
 test('invalid time rejected',()=>assert.ok(Number.isNaN(parse({...fixture,preferredTime:'25:15'}))));
 test('confirmed before reminder',()=>assert.deepEqual(alertsFor(fixture),['reminderBeforeDone']));
 test('before reminder completion respected',()=>assert.deepEqual(alertsFor({...fixture,reminderBeforeDone:true}),[]));
 test('unconfirmed no reminder',()=>assert.deepEqual(alertsFor({...fixture,status:'new',paymentStatus:'unpaid'}),[]));
 test('after reminder',()=>assert.deepEqual(alertsFor({...fixture,preferredTime:'08:59'}),['reminderAfterDone']));
 test('after reminder completion respected',()=>assert.deepEqual(alertsFor({...fixture,preferredTime:'08:59',reminderAfterDone:true}),[]));
 test('calendar exports exact UTC and one-hour alarm',()=>{cal(fixture);assert.equal(clicks,1);assert.equal(filename,'PawApp-Appointment.ics');assert.ok(body.includes('DTSTART:20261215T073000Z'));assert.ok(body.includes('DTEND:20261215T083000Z'));assert.ok(body.includes('TRIGGER:-PT60M'));assert.ok(body.includes('UID:QA-fixture@pawapp.net'))});
 test('invalid appointment no download',()=>{cal({...fixture,preferredDate:'bad'});assert.equal(clicks,0);assert.equal(alerts.length,1)});
 test('RFC text escaping and CRLF terminator',()=>{cal({...fixture,clientName:'QA, client; name',doctor:'QA\\doctor\nX-FAKE:injected'});const flat=body.replace(/\r\n[ \t]/g,'');assert.ok(flat.includes('SUMMARY:موعد باو أب - QA\\, client\\; name'));assert.ok(flat.includes('QA\\\\doctor\\nX-FAKE:injected'));assert.ok(!body.includes('\r\nX-FAKE:'));assert.ok(body.endsWith('\r\n'))});
 test('UTF-8 lines folded to at most 75 octets',()=>{cal({...fixture,clientName:'اختبار '.repeat(20)});assert.ok(body.split('\r\n').every(l=>Buffer.byteLength(l,'utf8')<=75))});
}
// Exercise the actual subscription logic with a mixed synthetic snapshot.
// Neither Firebase nor any network is initialized.
for(const [file,isTest] of [['pet-information-appointments/index.html',false],['pet-information-firebase-test/appointments/index.html',true]]){
 const s=fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
 const fn=s.match(/^function startListening\(\)\{[\s\S]*?^\}/m)[0];
 let querySeen=null,rendered=null;
 const rows=[{id:'QA-live',isTest:false},{id:'QA-test',isTest:true},{id:'QA-legacy'}];
 const ctx={db:{},collection:(_,name)=>({name}),query:(base,predicate)=>({...base,predicate}),where:(field,op,value)=>({field,op,value}),onSnapshot:(q,ok)=>{querySeen=q;ok({docs:rows.map(r=>({id:r.id,data:()=>r}))});return()=>{}},alert(){throw Error('unexpected error')},$(){return {textContent:''}}};
 vm.createContext(ctx);
 vm.runInContext('let all=[],unsubscribe=null; function render(){this.rendered=all.map(r=>r.id)}\n'+fn+'\nstartListening();this.qaRows=all.map(r=>r.id);',ctx);
 for(const [name,check] of [
  ['subscription constrained to matching environment',()=>assert.deepEqual(querySeen.predicate,{field:'isTest',op:'==',value:isTest})],
  ['opposite environment and unclassified rows cannot render',()=>assert.deepEqual(Array.from(ctx.qaRows),[isTest?'QA-test':'QA-live'])]
 ]){try{check();passed++;console.log('PASS '+file+' '+name)}catch(e){failed++;console.error('FAIL '+file+' '+name+': '+e.message)}}
}

console.log('CALENDAR: '+passed+' passed, '+failed+' failed');process.exitCode=failed?1:0;
