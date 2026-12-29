// The whole way with a real Homebridge: Apple Home's place is taken by a Matter controller, the Tado's by simulated thermostats.
// Everything stays on this computer, see helpers/loopback.js.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import '../helpers/loopback.js';
import {simulate} from '../helpers/device.js';
const base=mkdtempSync(join(tmpdir(),'tado-hb-')),children=new Set(),here=import.meta.dirname,plugin=join(here,'../..');
process.env.MATTER_STORAGE_PATH=join(base,'controller');
const {link,standalone,tadoDir}=await import('../../src/tado.js');
standalone();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(check,what,ms=40000)=>{for(const end=Date.now()+ms;Date.now()<end;await sleep(100)){const found=await check();if(found)return found}assert.fail('took too long: '+what)};
test('Homebridge puts two thermostats on Matter, each with its own Tado',{timeout:150000},async t=>{
  let controller,output='';
  t.after(async()=>{
    await controller?.close().catch(()=>{});
    for(const child of children)child.kill('SIGTERM');await sleep(1500);for(const child of children)child.kill('SIGKILL');
    rmSync(base,{recursive:true,force:true});setTimeout(()=>process.exit(),200).unref();
  });
  const storage=join(base,'hb');mkdirSync(storage);
  const devices=await Promise.all([simulate(base,children,'VA7',5631,300,21212121),simulate(base,children,'SU8',5632,600,31313131)]);
  await link(tadoDir(storage),devices[0].code,'Hall');await link(tadoDir(storage),devices[1].code,'Bedroom');
  writeFileSync(join(storage,'config.json'),JSON.stringify({
    bridge:{name:'Test',username:'0E:11:22:33:44:01',port:45901,pin:'246-81-357'},matterPorts:{start:45911,end:45920},accessories:[],
    platforms:[{platform:'TadoXAdaptiveTemperature',name:'Tado X',adaptiveTemperature:true,
      _bridge:{username:'0E:11:22:33:44:02',port:45902,hap:{enabled:false},matter:{enabled:false,externalsOnly:true}}}]}));
  const {MATTER_STORAGE_PATH,...env}=process.env;
  const homebridge=spawn(process.execPath,[join(plugin,'node_modules/homebridge/bin/homebridge.js'),'-U',storage,'-P',plugin,'--strict-plugin-resolution','-C'],
    {env:{...env,NODE_OPTIONS:`--import ${pathToFileURL(join(here,'../helpers/loopback.js'))}`}});
  children.add(homebridge);
  homebridge.stdout.on('data',d=>output+=d);homebridge.stderr.on('data',d=>output+=d);
  try{
    await until(()=>/\[Hall\] Tado: 19.4/.test(output)&&/\[Bedroom\] Tado: 19.4/.test(output),'both online');
    const {ControllerBehavior}=await import('@matter/main/node'),{Seconds,ServerNode}=await import('@matter/main');
    controller=await ServerNode.create(ServerNode.RootEndpoint.with(ControllerBehavior),{id:'apple',network:{port:0},controller:{adminFabricLabel:'Home'}});
    await controller.start();
    const codes=await until(()=>{const all=[...new Set(output.match(/\b\d{4}-?\d{3}-?\d{4}\b/g))];return all.length>=2&&all},'pairing codes');
    const {ManualPairingCodeCodec}=await import('@matter/main/types'),homes={};
    for(const code of codes.map(c=>c.replaceAll('-',''))){
      const {shortDiscriminator}=ManualPairingCodeCodec.decode(code);
      const peer=await controller.peers.commission({pairingCode:code,shortDiscriminator,timeout:Seconds(30)}),info=peer.state.basicInformation;
      assert.deepEqual([info.vendorId,info.productId],[0x115f,0x4801]);
      const all=[...peer.endpoints];
      homes[info.serialNumber]={thermostat:all.find(e=>e.behaviors.supported.thermostat),humidity:all.find(e=>e.behaviors.supported.relativeHumidityMeasurement)};
    }
    assert.deepEqual(Object.keys(homes).sort(),['SU8','VA7']);
    const [hall,bedroom]=[homes.VA7,homes.SU8],state=home=>home.thermostat.state.thermostat;
    assert.deepEqual([state(hall).localTemperature,state(hall).occupiedHeatingSetpoint,state(hall).presets.length,hall.humidity.state.relativeHumidityMeasurement.measuredValue],[1940,2000,5,4800]);
    // From Apple Home to the right Tado.
    await bedroom.thermostat.set({thermostat:{occupiedHeatingSetpoint:1750}});
    await until(async()=>(await devices[1].ask()).target===1750,'the bedroom Tado follows');
    assert.equal((await devices[0].ask()).target,2000);
    // A preset, which is how Adaptive Temperature changes the heating.
    await hall.thermostat.act(agent=>agent.thermostat.setActivePresetRequest({presetHandle:Uint8Array.of(2)}));
    await until(async()=>(await devices[0].ask()).target===1600,'the hall Tado follows the preset');
    // And back.
    await devices[0].set({occupiedHeatingSetpoint:2300});
    await until(()=>state(hall).occupiedHeatingSetpoint===2300,'Apple Home follows');
    assert.equal(state(bedroom).occupiedHeatingSetpoint,1750);
  }catch(e){console.log(output.replace(/\d{4}-?\d{3}-?\d{4}/g,'(code)').slice(-6000));throw e}
});
