// The Tado side against simulated Matter thermostats. They only exist on this computer, see helpers/loopback.js.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {existsSync,mkdtempSync,readdirSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import '../helpers/loopback.js';
import {simulate} from '../helpers/device.js';
const base=mkdtempSync(join(tmpdir(),'tado-x-'));
process.env.MATTER_STORAGE_PATH=join(base,'matter');
const {folder,link,linked,openTado,standalone,status,tadoDir,thermostats,unlink}=await import('../../src/tado.js');
standalone();
const root=tadoDir(base),sleep=ms=>new Promise(r=>setTimeout(r,ms)),children=new Set();
const until=async(check,ms=15000)=>{for(const end=Date.now()+ms;Date.now()<end;await sleep(50))if(await check())return;assert.fail('took too long: '+check)};
const device=(...what)=>simulate(base,children,...what);
// Talks to the settings page's server the way the Homebridge UI does.
function page(){
  const child=fork('homebridge-ui/server.js',[],{cwd:join(import.meta.dirname,'../..'),silent:true,execArgv:['--import',join(import.meta.dirname,'../helpers/loopback.js')],env:{...process.env,HOMEBRIDGE_STORAGE_PATH:base}});
  children.add(child);
  const it={child,output:'',steps:[],next:0,ended:new Promise(r=>child.once('exit',r)),waiting:new Map()};
  child.stdout.on('data',d=>it.output+=d);child.stderr.on('data',d=>it.output+=d);
  const ready=new Promise(r=>child.on('message',m=>{if(m.action==='ready')r();else if(m.action==='stream')it.steps.push(m.payload.data.step);else it.waiting.get(m.payload.requestId)?.(m.payload)}));
  it.ask=async(path,body)=>{
    await ready;const requestId=String(++it.next);
    return new Promise((done,fail)=>{it.waiting.set(requestId,({success,data})=>success?done(data):fail(Error(data.message)));child.send({action:'request',requestId,path,body})});
  };
  return it;
}
test('link several, read, control, reconnect and unlink',{timeout:170000},async t=>{
  t.after(()=>{for(const child of children)child.kill('SIGKILL');rmSync(base,{recursive:true,force:true});setTimeout(()=>process.exit(),200).unref()});
  let [hall,bath,sensor]=await Promise.all([device('VA1',5601,1111,20202021),device('RU2',5602,2222,30303031),device('SU3',5603,3333,40404041,'sensor')]);
  let ui=page();
  assert.deepEqual(await ui.ask('/status'),{thermostats:[]});
  await assert.rejects(ui.ask('/link',{code:'123',name:'Hall'}),/11 digits/);
  await assert.rejects(ui.ask('/link',{code:hall.code.slice(0,-1)+(Number(hall.code.at(-1))+1)%10,name:'Hall'}),/not a valid Matter code/);
  await assert.rejects(ui.ask('/link',{code:hall.code,name:' '}),/name of 1 to 32/);
  // Right place, wrong passcode.
  const {ManualPairingCodeCodec}=await import('@matter/main/types');
  await assert.rejects(link(root,ManualPairingCodeCodec.encode({discriminator:1111,passcode:12121212,flowType:0}),'Hall',{seconds:5}),/did not accept this code/);
  // A unit that only measures says so and keeps no link.
  await assert.rejects(ui.ask('/link',{code:sensor.code,name:'Bedroom'}),/only measures.*radiator thermostat/);
  await until(async()=>(await sensor.ask()).fabrics===0);
  // Cancelled while searching, and once the thermostat was found. Neither leaves a link behind.
  const none=ManualPairingCodeCodec.encode({discriminator:2816,passcode:12121212,flowType:0});
  let gone=assert.rejects(ui.ask('/link',{code:none,name:'Hall'}),/cancelled/);await sleep(500);await ui.ask('/cancel');await gone;
  // Also while the thermostat checks the code: it must be ready for the next try right away, not after a minute.
  for(const wait of [0,60,120,180,300]){
    let made;
    ui.steps.length=0;const linking=ui.ask('/link',{code:hall.code,name:'Hall'}).then(id=>{made=id});gone=assert.rejects(linking,/cancelled/);gone.catch(()=>{});
    await until(()=>ui.steps.length,45000);await sleep(wait);await ui.ask('/cancel');
    // A fast computer can be done linking before the longer waits are over. The page answers in order, so then the link is already known here.
    if(wait&&made)await ui.ask('/unlink',{id:made});else await gone;
  }
  await until(async()=>(await hall.ask()).fabrics===0);assert.deepEqual(thermostats(root),[]);
  ui.steps.length=0;
  const a=await ui.ask('/link',{code:hall.code,name:' Hall '}),b=await ui.ask('/link',{code:bath.code,name:'Bath'});
  assert.deepEqual(thermostats(root).map(({id,name})=>[id,name]),[[a,'Hall'],[b,'Bath']]);
  assert.deepEqual(ui.steps,[1,2,1,2]);
  const first={current:19.4,target:20,heat:true,auto:false,heating:true,humidity:48};
  assert.deepEqual(await ui.ask('/status'),{thermostats:[{id:a,name:'Hall',now:first},{id:b,name:'Bath',now:first}]});
  const file=join(folder(root,a),'link.json');assert.equal(statSync(file).mode&0o777,0o600);
  assert.ok(!readdirSync(root,{recursive:true,withFileTypes:true}).some(f=>f.isFile()&&readFileSync(join(f.parentPath,f.name)).includes(hall.code)),'the code is not saved');
  const [one,two]=[a,b].map(id=>openTado(folder(root,id),{timeout:12000}));
  assert.deepEqual(one.details(),{manufacturer:'tado',model:'Smart Thermostat X',serialNumber:'VA1',firmwareRevision:'243.1',min:5,max:25});
  assert.deepEqual(await Promise.all([one.read(),two.read()]),[first,first]);
  assert.equal((await hall.ask()).target,2000,'reading changes nothing');
  // Each change reaches its own thermostat.
  await one.write({target:21.5,heat:true});await two.write({target:18,heat:false});
  assert.deepEqual([await hall.ask(),await bath.ask()].map(s=>[s.target,s.mode]),[[2150,4],[2000,0]]);
  assert.equal((await two.read()).heat,false);
  await two.write({target:17,heat:true});assert.deepEqual([(await bath.ask()).target,(await bath.ask()).mode],[1700,4]);
  await assert.rejects(one.write({target:40,heat:true}),{code:'REFUSED'});
  assert.deepEqual([one.limit(40),one.limit(1),one.limit(20.04)],[25,5,20]);
  // Changed on the wall or in the Tado app.
  let reports=0;one.watch(()=>{reports++});
  await hall.set({occupiedHeatingSetpoint:1900});await until(()=>reports);
  await until(async()=>(await one.read()).target===19);
  reports=0;await hall.set({localTemperature:2010});await until(()=>reports);assert.equal((await one.read()).current,20.1);
  assert.equal(status(folder(root,a)).now.current,20.1);
  // One loses power. The other goes on, and the first comes back by itself.
  await hall.stop();
  await assert.rejects(one.write({target:22,heat:true}));
  assert.equal((await two.read()).target,17);
  hall=await device('VA1',5601,1111,20202021);
  await until(async()=>{try{return (await one.read()).current===19.4||(await one.read()).current===20.1}catch{return false}},60000);
  await one.write({target:22,heat:true});assert.equal((await hall.ask()).target,2200);
  // Unlinked in the page while the plugin runs. Linking it again gives the same thermostat.
  await ui.ask('/unlink',{id:a});
  await assert.rejects(one.read(),{code:'UNLINKED'});await until(async()=>(await hall.ask()).fabrics===0);
  assert.equal((await two.read()).target,17);
  await assert.rejects(ui.ask('/unlink',{id:'../x'}),/Unknown thermostat/);
  assert.equal(await ui.ask('/link',{code:hall.code,name:'Hall'}),a);
  // The simulated thermostat starts afresh once nothing is linked to it.
  assert.equal((await one.read()).target*100,(await hall.ask()).target);
  await one.close();assert.match(status(folder(root,a)).error,/not running/);
  assert.ok(!ui.output.includes(hall.code),'no code in the log');
  // The page is closed while unlinking. That still gets finished.
  void ui.ask('/unlink',{id:a});await sleep(100);ui.child.kill('SIGTERM');await ui.ended;
  assert.equal(linked(folder(root,a)),false);assert.equal((await hall.ask()).fabrics,0);
  // Gone for good: only with force.
  await bath.stop();
  await assert.rejects(unlink(folder(root,b),{ms:3000}));assert.equal(linked(folder(root,b)),true);
  await unlink(folder(root,b),{force:true});assert.equal(linked(folder(root,b)),false);
  await assert.rejects(two.read(),{code:'UNLINKED'});await two.close();
  assert.ok(!readdirSync(folder(root,b)).some(n=>/link/.test(n)),'no keys left');
  assert.ok(!existsSync(join(base,'matter','homebridge')));
});
