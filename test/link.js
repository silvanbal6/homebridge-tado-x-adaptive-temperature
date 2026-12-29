import {test} from 'node:test';
import assert from 'node:assert/strict';
import {link} from '../src/link.js';
import {pairingCode,values} from '../src/tado.js';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function setup(options={}){
  const now={current:19.4,target:20,heat:true,auto:false,heating:true,humidity:48},writes=[],shows=[],lines=[];
  const say=level=>(...a)=>lines.push(level+' '+a.join(' '));
  const room={target:20,heat:true};
  const it={now,writes,shows,lines,room,down:false,lag:false};
  it.sync=link({delay:5,every:1e6,settle:80,log:{info:say('info'),warn:say('warn'),error:say('error')},
    tado:{limit:v=>Math.min(25,Math.max(5,v)),close:async()=>{it.closed=true},watch(f){it.report=f},
      async read(){if(it.unlinked)throw Object.assign(Error('no'),{code:'UNLINKED'});if(it.down)throw Error('down');return {...now}},
      async write(change){if(it.gate)await it.gate;if(it.down)throw Error('down');if(it.refuse)throw Object.assign(Error('no'),{code:'REFUSED'});writes.push(change);if(!it.lag)Object.assign(now,change)}},
    async show(values){
      shows.push(values);
      // As the Matter server does: tell about a change, also when it came from here.
      if(values.target!==undefined&&values.target!==room.target||values.heat!==undefined&&values.heat!==room.heat){
        for(const k of ['target','heat'])if(values[k]!==undefined)room[k]=values[k];
        it.sync.changed({...room});
      }
    },...options});
  it.apple=change=>{Object.assign(room,change);it.sync.changed({...room})};
  return it;
}
test('starts with what the Tado has and sends nothing',async()=>{
  const t=setup();t.now.target=22.5;t.room.target=16;
  await t.sync.run();await sleep(20);
  assert.equal(t.room.target,22.5);assert.deepEqual(t.writes,[]);
  // Turned by hand on the wall.
  t.now.target=18;await t.sync.run();await sleep(20);
  assert.equal(t.room.target,18);assert.deepEqual(t.writes,[]);
  await t.sync.stop();assert.equal(t.closed,true);
});
test('sends a change from Apple Home once, the last one wins',async()=>{
  const t=setup();await t.sync.run();
  t.apple({target:21});t.apple({target:21.5});await sleep(30);
  assert.deepEqual(t.writes.map(w=>w.target),[21.5]);
  t.apple({heat:false});await sleep(30);
  assert.equal(t.now.heat,false);
  // A preset while it is off waits until the heating is on again.
  t.apple({target:16});await sleep(30);
  assert.equal(t.writes.length,2);
  t.apple({heat:true});await sleep(30);
  assert.deepEqual([t.now.target,t.now.heat],[16,true]);
  await t.sync.stop();
});
test('keeps targets within what the Tado accepts',async()=>{
  const t=setup();await t.sync.run();
  t.apple({target:28});await sleep(30);await t.sync.run();
  assert.equal(t.now.target,25);assert.equal(t.room.target,28);assert.equal(t.writes.length,1);
  await t.sync.stop();
});
test('ignores the old value the Tado still reports, but not for ever',async()=>{
  const t=setup();await t.sync.run();t.lag=true;
  t.apple({target:23});await sleep(30);await t.sync.run();
  assert.equal(t.room.target,23);
  await sleep(80);await t.sync.run();
  assert.equal(t.room.target,20);assert.equal(t.writes.length,1);
  assert.ok(t.lines.some(l=>/warn The Tado did not keep/.test(l)));
  await t.sync.stop();
});
test('survives losing contact, keeps the wish and hides old temperatures',async()=>{
  const t=setup({every:20,stale:50});await t.sync.run();
  t.down=true;t.apple({target:17});await sleep(150);
  assert.deepEqual(t.writes,[]);assert.deepEqual(t.shows.at(-1),{current:null,humidity:null,heating:false});
  assert.equal(t.lines.filter(l=>/warn No contact/.test(l)).length,1);
  assert.equal(t.lines.filter(l=>/error No contact/.test(l)).length,1);
  t.down=false;await sleep(80);
  assert.equal(t.now.target,17);assert.equal(t.writes.length,1);assert.equal(t.shows.at(-1).current,19.4);
  await t.sync.stop();const n=t.shows.length;await sleep(50);assert.equal(t.shows.length,n);
});
test('a change on the Tado itself during an outage wins',async()=>{
  const t=setup({every:20,stale:50});await t.sync.run();
  t.down=true;t.apple({target:22});await sleep(80);
  t.now.target=17;t.down=false;await sleep(80);
  assert.deepEqual(t.writes,[]);assert.equal(t.room.target,17);
  await t.sync.stop();
});
test('switching back while the first change is still being sent',async()=>{
  const t=setup();await t.sync.run();let open;t.gate=new Promise(r=>{open=r});
  t.apple({heat:false});await sleep(20);t.apple({heat:true});await sleep(20);open();await sleep(60);
  assert.deepEqual(t.writes.map(w=>w.heat),[false,true]);assert.equal(t.now.heat,true);assert.equal(t.room.heat,true);
  await t.sync.stop();
});
test('a refused change is dropped and reading goes on',async()=>{
  const t=setup({every:20});await t.sync.run();t.refuse=true;t.now.current=18;
  t.apple({target:23});await sleep(100);
  assert.equal(t.lines.filter(l=>/refused/.test(l)).length,1);assert.equal(t.lines.some(l=>/No contact/.test(l)),false);
  assert.equal(t.room.target,20);assert.equal(t.shows.at(-1).current,18);
  await t.sync.stop();
});
const reading=(t,wet)=>values({thermostat:{state:{thermostat:{localTemperature:1940,occupiedHeatingSetpoint:2000,systemMode:4,...t}}},
  humidity:wet===undefined?undefined:{state:{relativeHumidityMeasurement:{measuredValue:wet}}}});
test('reads a thermostat, also one that does not say whether it heats',()=>{
  assert.deepEqual(reading({thermostatRunningState:{heat:false}},4812),{current:19.4,target:20,heat:true,auto:false,heating:false,humidity:48});
  assert.deepEqual([reading({}).heating,reading({localTemperature:2100}).heating,reading({piHeatingDemand:0}).heating,reading({systemMode:0}).heating],[true,false,false,false]);
  assert.deepEqual([reading({}).humidity,reading({},null).humidity,reading({systemMode:1}).auto],[null,null,true]);
  assert.throws(()=>reading({localTemperature:null}),/no usable/);
});
test('takes the digits or the QR text of a Matter code',()=>{
  assert.equal(pairingCode('3497-011-2332'),'34970112332');
  assert.equal(pairingCode(' mt:Y.K90AFN00KA0648G00 '),'MT:Y.K90AFN00KA0648G00');
  for(const bad of ['','1234567','abc','3497011233x',undefined])assert.throws(()=>pairingCode(bad),/11 digits/);
});
test('an unlinked thermostat shows nothing, sends nothing and picks up the link by itself',async()=>{
  const t=setup({every:20});t.unlinked=true;
  await t.sync.run();t.apple({target:23});await sleep(60);
  assert.deepEqual(t.shows,[{current:null,humidity:null,heating:false}]);
  assert.equal(t.lines.length,1);assert.match(t.lines[0],/no longer linked/);
  t.unlinked=false;await sleep(60);
  assert.deepEqual(t.writes,[]);assert.equal(t.room.target,20);assert.equal(t.shows.at(-1).current,19.4);
  t.unlinked=true;await sleep(60);
  assert.deepEqual(t.shows.at(-1),{current:null,humidity:null,heating:false});
  await t.sync.stop();
});
test('reads at once when the thermostat reports a change, together with the rest',async()=>{
  const t=setup();await t.sync.run();const before=t.shows.length;
  t.now.target=22;t.report();t.now.humidity=50;t.report();t.report();await sleep(30);
  assert.equal(t.shows.length,before+1);assert.equal(t.room.target,22);assert.equal(t.shows.at(-1).humidity,50);
  assert.ok(t.lines.includes('info Changed on the Tado: %s 22 °C'));
  // Its report about a change from Apple Home is not sent back.
  t.apple({target:19});t.report();await sleep(20);t.report();await sleep(20);
  assert.deepEqual(t.writes.map(w=>w.target),[19]);assert.equal(t.room.target,19);
  assert.equal(t.lines.filter(l=>/Changed on/.test(l)).length,1);
  // The room is warm enough, so the Tado stops asking for heat. That changes nothing else.
  t.now.heating=false;t.report();await sleep(20);
  assert.deepEqual(t.shows.slice(-2).map(s=>s.heating),[true,false]);assert.equal(t.writes.length,1);assert.equal(t.room.heat,true);
  await t.sync.stop();const n=t.shows.length;t.report();await sleep(20);assert.equal(t.shows.length,n);
});
