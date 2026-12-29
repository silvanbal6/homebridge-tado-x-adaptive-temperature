import {afterEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {format} from 'node:util';
import './helpers/offline.js';
import register,{TadoXPlatform} from '../src/index.js';
import {identity} from '../src/adaptive.js';
const {ServerNode,Endpoint,Environment,Logger,LogLevel}=await import('@matter/main');
const devices=await import('@matter/main/devices/thermostat');
const {HumiditySensorDevice}=await import('@matter/main/devices/humidity-sensor');
const {Thermostat}=await import('@matter/main/clusters/thermostat');
const {TlvAny,TlvObject,TlvOptionalField,TlvBoolean,TlvByteString,TlvUInt32}=await import('@matter/main/types');
Logger.level=LogLevel.ERROR;
// Through bytes, as over the network. A stream built in memory loses its booleans in matter.js.
const encode=o=>TlvAny.decode(TlvObject(Object.fromEntries(Object.entries(o).map(([n,v])=>[`f${n}`,
  TlvOptionalField(Number(n),typeof v==='boolean'?TlvBoolean:typeof v==='number'?TlvUInt32:TlvByteString)])))
  .encode(Object.fromEntries(Object.entries(o).map(([n,v])=>[`f${n}`,v]))));
const running=[],one={id:'aaaaaaaaaaaa',name:'Hall'};
const unlinked=()=>({details:()=>({}),limit:v=>v,close:async()=>{},read:async()=>{throw Object.assign(Error('no'),{code:'UNLINKED'})}});
afterEach(()=>{for(const api of running.splice(0))api.emit('shutdown')});
function setup(config,{matter=true,internal=true,starts=true,sensor=true,all=[one]}={}){
  TadoXPlatform.thermostats=()=>all;TadoXPlatform.every=20;
  const lines={info:[],warn:[],error:[]},published=[];
  const log=Object.fromEntries(Object.keys(lines).map(k=>[k,(...a)=>lines[k].push(format(...a))]));
  const api=Object.assign(new EventEmitter(),{user:{storagePath:()=>'/hb'}});
  if(matter)api.matter={
    deviceTypes:{Thermostat:devices.ThermostatDevice,HumiditySensor:HumiditySensorDevice},deviceRequirements:{Thermostat:devices.ThermostatRequirements},
    types:{Thermostat},uuid:{generate:text=>`${text.slice(-8)}-2222-4333-8444-${(/:humidity:/.test(text)?'2':'1').repeat(12)}`}
  };
  // The internal Homebridge 2.6 publishing step.
  if(internal){
    const pending=new Map();
    api._matterManager={ownsAccessory:id=>starts&&published.some(([,list])=>list[0].UUID===id)};
    api._addPendingExternalRegistration=(id,done)=>pending.set(id,done);
    api.on('publishExternalMatterAccessories',(list,id)=>{
      published.push([list[0]._associatedPlugin,list]);
      new TadoXPlatform.MatterServer().registerAccessory(list[0]._associatedPlugin,list[0]._associatedPlatform,list[0]).then(pending.get(id));
    });
  }
  // The server that gets the accessories, in this order.
  const placed=[],humidity=[];
  TadoXPlatform.MatterServer=class{
    async registerAccessory(plugin,platform,accessory){if(!sensor&&placed.length)throw Error('refused');placed.push(accessory)}
    async updateAccessoryState(...change){humidity.push(change)}
  };
  TadoXPlatform.ServerLifecycle=class{start(deps){return deps.commissioningManager}};
  let Platform;
  api.registerPlatform=(plugin,name,type)=>{assert.deepEqual([plugin,name],['homebridge-tado-x-adaptive-temperature','TadoXAdaptiveTemperature']);Platform=type};
  register(api);
  new Platform(log,config,api);
  if(api.matter)api.matter.updateAccessoryState??=async()=>{};
  running.push(api);
  return {api,lines,published,placed,humidity,launch:async()=>{api.emit('didFinishLaunching');for(let i=0;i<200&&!lines.info.some(l=>/online/.test(l))&&!lines.error.length&&!lines.warn.some(l=>/No Tado X/.test(l))&&config;i++)await new Promise(r=>setTimeout(r,20))}};
}
test('does nothing without a configuration',async()=>{
  const run=setup();
  await run.launch();
  assert.equal(run.published.length,0);
});
test('keeps Matter out of the home folder',()=>{
  delete process.env.MATTER_STORAGE_PATH;
  setup({});
  assert.equal(process.env.MATTER_STORAGE_PATH,'/hb/matter');
  process.env.MATTER_STORAGE_PATH='/chosen';
  setup({});
  assert.equal(process.env.MATTER_STORAGE_PATH,'/chosen');
});
TadoXPlatform.openTado=unlinked;
test('explains that Matter must be enabled',async()=>{
  const run=setup({},{matter:false});
  await run.launch();
  assert.match(run.lines.error[0],/Enable Matter/);
});
test('reports an unsupported Homebridge or a server that did not start',async()=>{
  for(const [option,message] of [[{internal:false},/Tested with 2\.6\.0/],[{starts:false},/could not start/]]){
    const run=setup({},option);
    await run.launch();
    assert.match(run.lines.error[0],message);
    assert.equal(run.lines.info.some(l=>/online/.test(l)),false);
  }
});
test('uses the known model numbers for this accessory only',async()=>{
  const run=setup({adaptiveTemperature:true});
  await run.launch();
  const {serialNumber}=run.published[0][1][0],server=new TadoXPlatform.ServerLifecycle();
  const start=config=>server.start({config,commissioningManager:{vendorId:0xfff1,productId:0x8001}});
  assert.deepEqual(start({externalAccessory:true,serialNumber}),identity);
  for(const other of [{externalAccessory:true,serialNumber:'other'},{serialNumber}])
    assert.deepEqual(start(other),{vendorId:0xfff1,productId:0x8001});
});
test('uses no model numbers of another brand unless that is turned on',async()=>{
  for(const config of [{},{adaptiveTemperature:false},{adaptiveTemperature:'true'}]){
    const run=setup(config);
    await run.launch();
    const {serialNumber}=run.published[0][1][0],commissioningManager={vendorId:0xfff1,productId:0x8001};
    new TadoXPlatform.ServerLifecycle().start({config:{externalAccessory:true,serialNumber},commissioningManager});
    assert.deepEqual(commissioningManager,{vendorId:0xfff1,productId:0x8001});
    assert.ok(run.lines.info.some(l=>/Adaptive Temperature is off/.test(l)));
  }
});
test('stays available when a thermostat is unlinked',async()=>{
  const run=setup({});
  await run.launch();
  assert.equal(run.published.length,1);
  for(let i=0;i<50&&!run.lines.warn.length;i++)await new Promise(r=>setTimeout(r,20));
  assert.match(run.lines.warn[0],/no longer linked/);
  run.api.emit('shutdown');
});
test('shows no made-up values and reads first',async()=>{
  const calls=[];
  const old=TadoXPlatform.openTado;
  TadoXPlatform.openTado=()=>({details:()=>({serialNumber:'RU1',model:'ST01'}),limit:v=>v,close:async()=>{},write:async()=>calls.push('write'),read:async()=>{calls.push('read');return {current:19.4,target:20,heat:true,auto:false,heating:true,humidity:48}}});
  try{
    const run=setup({}),updates=[];
    run.api.matter.updateAccessoryState=async(id,cluster,values,part)=>updates.push([cluster,values,part]);
    await run.launch();
    for(let i=0;i<50&&!run.humidity.length;i++)await new Promise(r=>setTimeout(r,20));
    const [{clusters:{thermostat,relativeHumidityMeasurement:inside},parts},sensor]=run.placed,{relativeHumidityMeasurement}=sensor.clusters;
    assert.equal(run.placed.length,2);assert.equal(inside,undefined);assert.notEqual(sensor.UUID,run.placed[0].UUID);
    assert.deepEqual([thermostat.localTemperature,relativeHumidityMeasurement.measuredValue],[null,null]);
    assert.equal(parts,undefined);
    assert.deepEqual(updates,[['thermostat',{localTemperature:1940,thermostatRunningState:{heat:true},occupiedHeatingSetpoint:2000,systemMode:4},undefined]]);
    assert.deepEqual(run.humidity,[[sensor.UUID,'relativeHumidityMeasurement',{measuredValue:4800}]]);
    assert.deepEqual(calls,['read']);
    const {serialNumber,model,manufacturer}=run.published[0][1][0];
    assert.deepEqual([serialNumber,model,manufacturer],['RU1','ST01','tado']);
    run.api.emit('shutdown');
  }finally{TadoXPlatform.openTado=old}
});
test('the thermostat works without the humidity sensor',async()=>{
  const run=setup({},{sensor:false});
  await run.launch();
  for(let i=0;i<50&&!run.lines.info.length;i++)await new Promise(r=>setTimeout(r,20));
  assert.match(run.lines.warn[0],/Cannot show the humidity: refused/);
  assert.ok(run.lines.info.includes('[Hall] The thermostat is online.'));
  assert.deepEqual(run.lines.error,[]);
  run.api.emit('shutdown');
});
test('publishes one external thermostat that follows and holds presets',async()=>{
  const run=setup({});
  await run.launch();
  assert.deepEqual(run.lines.error,[]);
  assert.equal(run.published.length,1);
  const [plugin,[accessory,...others]]=run.published[0];
  assert.equal(plugin,'homebridge-tado-x-adaptive-temperature');
  assert.equal(others.length,0);
  // Run the definition on a real Matter node, without network interfaces.
  const dir=mkdtempSync(join(tmpdir(),'tado-test-'));
  Environment.default.vars.set('storage.path',dir);
  const node=await ServerNode.create({id:'test',network:{port:55581}});
  try{
    const room=new Endpoint(accessory.deviceType,{id:'room',...accessory.clusters});
    await node.add(room);
    const beside=new Endpoint(run.placed[1].deviceType,{id:'humidity',...run.placed[1].clusters});
    await node.add(beside);
    assert.equal(beside.state.relativeHumidityMeasurement.measuredValue,null);
    const changes=[];room.events.thermostat.applePresetChanged.on(e=>void changes.push(e));
    const s=()=>room.state.thermostat,lock=async({thermostat,context:{transaction}})=>{await transaction.addResources(thermostat);await transaction.begin();return thermostat};
    // A change can lead to further ones. Give each its turn, also on a busy computer.
    const settle=async()=>{for(let i=0;i<4;i++){await new Promise(r=>setTimeout(r,25));await room.act(async agent=>{await lock(agent)})}};
    // Wait for a running change first, as Matter does for commands from the network.
    const act=async f=>{await room.act(async agent=>f(await lock(agent)));await settle()};
    const now=()=>Math.floor(Date.now()/1000),near=(a,b)=>assert.ok(Math.abs(a-b)<4,`${a} is not near ${b}`);
    const follow=(n,seconds=86400)=>act(t=>t.appleF3(encode({0:Uint8Array.of(n),1:seconds,2:false})));
    const holding=(resume,minutes)=>act(t=>t.appleF9(encode(minutes?{0:resume,1:minutes}:{0:resume})));
    const isHold=(resume,minutes=null)=>{
      assert.deepEqual([s().activePresetHandle,s().temperatureSetpointHold,s().temperatureSetpointHoldDuration,s().appleManualHold,s().appleResumeAtNextEvent],[null,1,minutes,2,resume]);
      if(minutes)near(s().setpointHoldExpiryTimestamp,now()+minutes*60);else assert.equal(s().setpointHoldExpiryTimestamp,null);
    };
    const isFollowing=(n,target)=>{
      assert.deepEqual([[...s().activePresetHandle],[...s().appleScheduledPreset],s().occupiedHeatingSetpoint],[[n],[n],target]);
      assert.deepEqual([s().temperatureSetpointHold,s().temperatureSetpointHoldDuration,s().setpointHoldExpiryTimestamp,s().appleManualHold,s().appleResumeAtNextEvent],[0,null,null,null,true]);
    };
    // Occupied, Unoccupied, GoingToSleep, Sleep and Vacation in the Matter preset scenario enumeration.
    assert.deepEqual(s().presets.map(p=>[p.presetScenario,p.heatingSetpoint]),[[1,2100],[2,1600],[6,2100],[3,1800],[5,1300]]);
    for(const [n,target] of [[1,2100],[2,1600],[4,1800],[5,1300]]){await follow(n);isFollowing(n,target);near(s().appleScheduledUntil,now()+86400)}
    // Apple Home makes its Activity from these events.
    const events=()=>changes.splice(0).map(e=>[e.reason,...e.presetHandle,e.presetScenario,e.heatingSetpoint,e.systemMode]);
    assert.deepEqual(events(),[[5,1,1,2100,4],[5,2,2,1600,4],[5,4,3,1800,4],[5,5,5,1300,4]]);
    await follow(5);assert.deepEqual(events(),[]);
    // A change by hand holds until the next event. Then the other two durations, and back.
    await room.set({thermostat:{occupiedHeatingSetpoint:2250}});await settle();
    isHold(true);assert.deepEqual([s().occupiedHeatingSetpoint,s().appleLastChange],[2250,1]);assert.deepEqual([...s().appleScheduledPreset],[5]);
    await holding(false,180);isHold(false,180);
    await holding(false);isHold(false);
    await holding(true);isHold(true);
    assert.deepEqual(events(),[[1,5,5,1300,4]]);
    // End Hold returns to the preset.
    await room.set({thermostat:{temperatureSetpointHold:0}});await settle();isFollowing(5,1300);
    assert.equal(s().appleLastChange,3);assert.deepEqual(events(),[[3,5,5,1300,4]]);
    // So does a new preset, and a hold that runs out.
    await room.set({thermostat:{occupiedHeatingSetpoint:2250}});await settle();await follow(1);isFollowing(1,2100);
    await holding(false,60);await act(t=>{t.state.setpointHoldExpiryTimestamp=now()});await settle();isFollowing(1,2100);
    // Writing the hold attributes directly.
    await room.set({thermostat:{temperatureSetpointHoldDuration:30}});await settle();isHold(false,30);
    await room.set({thermostat:{temperatureSetpointHoldDuration:90}});await settle();isHold(false,90);
    await room.set({thermostat:{appleResumeAtNextEvent:true}});await settle();isHold(true);
    await follow(1);
    // Apple also writes a cooling temperature. Editing the active preset moves the target, another one does not.
    await act(t=>{t.state.presets=t.state.presets.map(p=>({...p,coolingSetpoint:2500,heatingSetpoint:p.presetHandle[0]===1?2150:1500}))});
    isFollowing(1,2150);assert.equal(s().presets[1].coolingSetpoint,2500);
    await follow(2);isFollowing(2,1500);
    // Turning it off keeps the target and starts no hold.
    await room.set({thermostat:{appleEnabled:false}});await act(t=>t.appleF4(encode({})));
    assert.deepEqual([s().activePresetHandle,s().appleScheduledPreset,s().appleScheduledUntil,s().temperatureSetpointHold,s().occupiedHeatingSetpoint],[null,null,null,0,1500]);
    await room.set({thermostat:{occupiedHeatingSetpoint:2000}});await settle();assert.equal(s().temperatureSetpointHold,0);
    // Bad input changes nothing.
    await act(t=>{t.appleF3(encode({1:5}));t.appleF9(encode({}));t.appleF5(encode({}));t.appleF7(encode({}))});
    await assert.rejects(act(t=>t.appleF3(encode({0:Uint8Array.of(9),1:5}))));
    assert.equal(s().activePresetHandle,null);
    assert.deepEqual(run.lines.error,[]);
  }finally{await node.close();rmSync(dir,{recursive:true,force:true})}
});
test('takes over the limits of the Tado, also for what was saved with other limits',async()=>{
  const old=TadoXPlatform.openTado,dir=mkdtempSync(join(tmpdir(),'tado-test-'));
  Environment.default.vars.set('storage.path',dir);
  // The same thermostat after a restart, with what it had saved.
  const during=async(limits,check)=>{
    TadoXPlatform.openTado=()=>({details:()=>limits,limit:v=>v,close:async()=>{},read:async()=>{throw Error('no')}});
    const run=setup({});await run.launch();
    const {deviceType,clusters}=run.published[0][1][0],node=await ServerNode.create({id:'limits',network:{port:55582}});
    try{
      const room=new Endpoint(deviceType,{id:'room',...clusters});await node.add(room);
      const s=room.state.thermostat;
      await check(room,()=>[s.absMinHeatSetpointLimit,s.minHeatSetpointLimit,s.maxHeatSetpointLimit,s.absMaxHeatSetpointLimit],()=>s.presets.map(p=>p.heatingSetpoint));
    }finally{await node.close();run.api.emit('shutdown')}
  };
  const act=(room,f)=>room.act(async({thermostat,context:{transaction}})=>{await transaction.addResources(thermostat);await transaction.begin();f(thermostat)});
  const write=(room,first)=>act(room,thermostat=>{thermostat.state.presets=thermostat.state.presets.map((p,i)=>i?p:{...p,heatingSetpoint:first})});
  try{
    await during({min:5,max:30},async(room,limits)=>{
      assert.deepEqual(limits(),[500,500,3000,3000]);
      await write(room,2800);await act(room,thermostat=>thermostat.setActivePresetRequest({presetHandle:Uint8Array.of(1)}));
      assert.equal(room.state.thermostat.occupiedHeatingSetpoint,2800);
    });
    await during({min:5,max:25},async(room,limits,presets)=>{
      assert.deepEqual(limits(),[500,500,2500,2500]);
      assert.deepEqual([room.state.thermostat.occupiedHeatingSetpoint,presets()],[2500,[2500,1600,2100,1800,1300]]);
      assert.deepEqual([...room.state.thermostat.activePresetHandle],[1]);
      await write(room,2200);assert.equal(presets()[0],2200);
      await assert.rejects(write(room,2600));
    });
    // Without a linked bridge the plugin does not know them yet.
    await during({},async(room,limits)=>assert.deepEqual(limits(),[500,500,2500,2500]));
    await during({min:5,max:30},async(room,limits,presets)=>{
      assert.deepEqual(limits(),[500,500,3000,3000]);assert.equal(presets()[0],2200);
    });
  }finally{TadoXPlatform.openTado=old;rmSync(dir,{recursive:true,force:true})}
});
test('publishes each linked thermostat once, also one that is linked later',async()=>{
  const all=[],run=setup({adaptiveTemperature:true},{all});
  await run.launch();
  assert.match(run.lines.warn[0],/No Tado X thermostat is linked/);assert.equal(run.published.length,0);
  const until=async n=>{for(let i=0;i<100&&run.lines.info.filter(l=>/online/.test(l)).length<n;i++)await new Promise(r=>setTimeout(r,20));await new Promise(r=>setTimeout(r,80))};
  all.push(one,{id:'bbbbbbbbbbbb',name:'100% Bath'});await until(2);
  all.push({id:'cccccccccccc',name:'Attic'});await until(3);
  assert.deepEqual(run.published.map(([,[a]])=>a.displayName),['Hall','100% Bath','Attic']);
  assert.equal(new Set(run.placed.map(a=>a.UUID)).size,6);
  assert.ok(run.lines.info.includes('[100% Bath] The thermostat is online.'));
  // Each of them gets the model numbers, and nothing else does.
  for(const [,[{serialNumber}]] of run.published)
    assert.deepEqual(new TadoXPlatform.ServerLifecycle().start({config:{externalAccessory:true,serialNumber},commissioningManager:{vendorId:0xfff1,productId:1}}),identity);
  assert.equal(new Set(run.published.map(([,[a]])=>a.serialNumber)).size,3);
  assert.deepEqual(run.lines.error,[]);
});
