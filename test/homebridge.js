// The plugin uses internal parts of Homebridge. These tests run against the installed Homebridge, so an update that
// moves one of them fails here instead of in someone's home.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import './helpers/offline.js';
import {hostMatter,placeBeside,identity,useIdentity} from '../src/adaptive.js';
const host=join(import.meta.dirname,'../node_modules/homebridge');
const load=file=>import(pathToFileURL(join(host,'dist',file)));
// The plugin finds Homebridge through the program that was started.
process.argv[1]=join(host,'bin/homebridge.js');
test('Homebridge still has the internal step that publishes a standalone accessory',async()=>{
  const {HomebridgeAPI}=await load('api.js'),{BaseMatterManager}=await load('matter/BaseMatterManager.js');
  const api=new HomebridgeAPI();
  let done=false;
  api._addPendingExternalRegistration('id',()=>{done=true});
  api._resolveExternalRegistration('id');
  assert.equal(done,true);
  const manager={};
  api._setMatterManager(manager);
  assert.equal(api._matterManager,manager);
  assert.equal(typeof BaseMatterManager.prototype.ownsAccessory,'function');
});
test('Homebridge still starts its Matter server in the way the model numbers need',async()=>{
  const {ServerLifecycle}=await load('matter/server/ServerLifecycle.js'),{CommissioningManager}=await load('matter/server/CommissioningManager.js');
  const original=ServerLifecycle.prototype.start,seen=[];
  try{
    ServerLifecycle.prototype.start=function(deps){seen.push(deps.commissioningManager)};
    await useIdentity('RU1');
    ServerLifecycle.prototype.start({config:{externalAccessory:true,serialNumber:'RU1'},commissioningManager:new CommissioningManager()});
    assert.deepEqual([seen[0].vendorId,seen[0].productId],[identity.vendorId,identity.productId]);
  }finally{ServerLifecycle.prototype.start=original}
  assert.equal(typeof original,'function');
});
test('Homebridge still puts accessories on a server in the way the humidity sensor needs',async()=>{
  const {MatterServer}=await load('matter/server.js'),original=MatterServer.prototype.registerAccessory,seen=[];
  assert.equal(typeof MatterServer.prototype.updateAccessoryState,'function');
  try{
    MatterServer.prototype.registerAccessory=async function(plugin,platform,item){seen.push(item)};
    const room={},sensor={},beside=await placeBeside(room,sensor,console),server=Object.create(MatterServer.prototype);
    await server.registerAccessory('plugin','platform',room);
    assert.deepEqual([seen.length,seen[0]===room,seen[1]===sensor,beside.server===server],[2,true,true,true]);
  }finally{MatterServer.prototype.registerAccessory=original}
  assert.equal(typeof original,'function');
});
test('Homebridge brings the Matter classes the thermostat is made with',async()=>{
  const matter=await hostMatter();
  for(const name of ['AttributeModel','CommandModel','EventModel','FieldModel','ClusterType','TlvAny'])assert.ok(matter[name],name);
});
