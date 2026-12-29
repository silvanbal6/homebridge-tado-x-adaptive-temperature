// Talks to Tado X thermostats over the local network, with Matter. No Tado account or cloud.
// Each one has a folder of its own with its keys. It stays linked to the Tado app and Apple Home: Matter allows several links side by side.
import {cpSync,existsSync,mkdirSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
// Shared by the plugin and its settings page.
export const tadoDir=storage=>join(storage,'tado-x');
const linkFile=dir=>join(dir,'link.json'),detailsFile=dir=>join(dir,'thermostat.json'),statusFile=dir=>join(dir,'status.json');
function load(file){try{return JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code==='ENOENT')return undefined;throw e}}
function save(file,data){
  writeFileSync(file+'.new',JSON.stringify(data),{mode:0o600,flush:true});
  renameSync(file+'.new',file);
}
// The name of the folder with the keys, or undefined.
const current=dir=>load(linkFile(dir))?.store;
export const linked=dir=>current(dir)!==undefined;
export const folder=(root,id)=>{
  if(!/^[0-9a-f]{12}$/.test(id))throw Error('unknown thermostat');
  return join(root,id);
};
export const thermostats=root=>!existsSync(root)?[]:readdirSync(root).filter(id=>/^[0-9a-f]{12}$/.test(id)&&linked(join(root,id)))
  .map(id=>{const {name,since}=load(linkFile(join(root,id)));return {id,name,since}}).sort((a,b)=>a.since-b.since);
const cleanName=text=>{
  const name=String(text??'').replace(/\s+/g,' ').trim();
  if(!name||name.length>32)throw Error('give the thermostat a name of 1 to 32 characters');
  return name;
};
// What the running plugin last saw, for the settings page. Only one program can use the keys at a time.
export function status(dir,now=Date.now()){
  let last;try{last=load(statusFile(dir))}catch{}
  if(!last)return {};
  return last.now&&now-last.at>600000?{error:'the plugin is not running. Restart Homebridge'}:{now:last.now,error:last.error};
}
function within(ms,promise,text='the thermostat does not answer'){
  let timer;
  return Promise.race([promise,new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error(text)),ms)})]).finally(()=>clearTimeout(timer));
}
let library,alone=false;
// For a program without Homebridge in it, such as the settings page.
export const standalone=()=>{alone=true};
// Loaded late, so that MATTER_STORAGE_PATH is set by then.
const matter=()=>library??=(async()=>{
  const [main,node,nodejs]=await Promise.all([import('@matter/main'),import('@matter/main/node'),import('@matter/nodejs')]);
  // npm may give this plugin the very copy that Homebridge uses. Then the log and the process are up to Homebridge.
  let shared=false;
  if(!alone)try{shared=createRequire(realpathSync(process.argv[1])).resolve('@matter/main')===createRequire(import.meta.url).resolve('@matter/main')}catch{}
  if(!shared){
    main.Logger.level='fatal';
    for(const name of ['signals','exitcode','unhandlederrors'])main.Environment.default.vars.set('runtime.'+name,false);
  }
  return {...main,...node,...nodejs};
})();
// Opens the keys in a folder and starts the connection, without waiting for it.
async function open(store){
  const {ControllerBehavior,Environment,FileStorageDriver,Filesystem,FlatFileBlobStorageDriver,NodeJsFilesystem,ServerNode,StorageService}=await matter();
  // Its own storage, apart from what Homebridge keeps.
  const environment=new Environment('tado-x',Environment.default);
  environment.set(Filesystem,new NodeJsFilesystem(store));
  const storage=new StorageService(environment);
  storage.registerDriver(FileStorageDriver);storage.registerBlobDriver(FlatFileBlobStorageDriver);
  storage.defaultDriver=storage.defaultBlobDriver='file';
  const node=await ServerNode.create(ServerNode.RootEndpoint.with(ControllerBehavior),{
    environment,id:'homebridge',network:{port:0},controller:{adminFabricLabel:'Homebridge'},
    basicInformation:{vendorName:'Homebridge',productName:'Homebridge Tado X'}
  });
  try{await node.start()}catch(e){await node.close().catch(()=>{});throw e}
  return node;
}
const has=(endpoint,cluster)=>endpoint.behaviors.supported[cluster]!==undefined;
function parts(peer){
  const all=[...peer.endpoints],found=all.filter(e=>has(e,'thermostat'));
  if(!found.length)throw Error('this device only measures, so Apple Home cannot set a temperature on it. Link the radiator thermostat of the same room instead');
  // Humidity may sit next to the thermostat, in a sensor of its own.
  return {peer,thermostat:found[0],humidity:all.find(e=>has(e,'relativeHumidityMeasurement'))};
}
const OFF=0,AUTO=1,HEAT=4;
const degrees=v=>Number.isFinite(v)?v/100:undefined;
export function values({thermostat,humidity}){
  const t=thermostat.state.thermostat,now=degrees(t.localTemperature),target=degrees(t.occupiedHeatingSetpoint),mode=t.systemMode;
  if(now===undefined||target===undefined||!Number.isFinite(mode))throw Error('the thermostat gave no usable temperature or mode');
  const heat=mode!==OFF,wet=degrees(humidity?.state.relativeHumidityMeasurement.measuredValue);
  // Not every Tado X says whether it asks for heat. Then the difference in temperature has to tell.
  const heating=heat&&(t.thermostatRunningState?.heat??(Number.isFinite(t.piHeatingDemand)?t.piHeatingDemand>0:target>now));
  return {current:now,target,heat,auto:mode===AUTO,heating,humidity:wet===undefined?null:Math.round(wet)};
}
function about({peer,thermostat}){
  const {vendorName,productName,serialNumber,softwareVersionString}=peer.state.basicInformation,t=thermostat.state.thermostat;
  const details={manufacturer:vendorName,model:productName,serialNumber,firmwareRevision:softwareVersionString,
    min:degrees(t.minHeatSetpointLimit??t.absMinHeatSetpointLimit),max:degrees(t.maxHeatSetpointLimit??t.absMaxHeatSetpointLimit)};
  return Object.fromEntries(Object.entries(details).filter(([,v])=>v!==undefined&&v!==''));
}
// The 11 or 21 digits of a Matter code, or the text of its QR code.
export function pairingCode(text){
  const qr=String(text).trim().toUpperCase();
  if(/^MT:[0-9A-Z.-]{19,}$/.test(qr))return qr;
  const digits=String(text).replace(/[\s-]/g,'');
  if(!/^(\d{11}|\d{21})$/.test(digits))throw Error('the Matter code has 11 digits');
  return digits;
}
const causes=function*(e,depth=0){
  if(!e||depth>6)return;
  yield e;yield* causes(e.cause,depth+1);
  for(const other of e.errors??[])yield* causes(other,depth+1);
};
// The same thermostat always gets the same folder. Apple Home then still knows it after linking it again.
// Calls found when the thermostat answers and adding once the link is made. Aborting the signal undoes what was done so far.
export async function link(root,text,name,{seconds=60,signal,found:seen=()=>{},adding=()=>{}}={}){
  const code=pairingCode(text);name=cleanName(name);
  mkdirSync(root,{recursive:true,mode:0o700});
  for(const old of readdirSync(root))if(old.startsWith('new-'))rmSync(join(root,old),{recursive:true,force:true});
  const since=Date.now(),store='link-'+since.toString(36),fresh=join(root,'new-'+since.toString(36));
  mkdirSync(fresh,{mode:0o700});
  let node,peer,checking=false,patience;
  // While the thermostat checks the code it cannot be told to stop, and would refuse everyone for a minute. So cancelling waits for that.
  const halt=new AbortController(),stop=()=>halt.abort(signal.reason),cancel=()=>{if(checking)patience=setTimeout(stop,20000);else stop()};
  signal?.addEventListener('abort',cancel,{once:true});
  try{
    const {ManualPairingCodeCodec,QrPairingCodeCodec}=await import('@matter/main/types');
    // Finds a typing mistake without asking the thermostat, which only allows a few wrong codes.
    let found;
    try{[found]=code.startsWith('MT:')?QrPairingCodeCodec.decode(code):[ManualPairingCodeCodec.decode(code)]}
    catch{throw Error('this is not a valid Matter code. Check the digits')}
    // The library does not use the short number in an 11-digit code, and would try every device that is waiting for one.
    const only=found.shortDiscriminator===undefined?{}:{shortDiscriminator:found.shortDiscriminator};
    const {Seconds}=await matter();
    node=await open(fresh);
    const {ControllerCommissioningFlow}=await import('@matter/main/protocol');
    // Starts once the code is accepted. From then on the thermostat can be told.
    class Flow extends ControllerCommissioningFlow{constructor(...all){super(...all);checking=false;if(signal?.aborted)stop()}}
    signal?.throwIfAborted();
    node.peers.added.once(()=>{checking=true;seen()});
    try{peer=await node.peers.commission({pairingCode:code,...only,timeout:Seconds(seconds),commissioningFlowImpl:Flow,abort:halt.signal})}
    catch(e){
      signal?.throwIfAborted();
      const all=[...causes(e)],said=all.map(c=>`${c.constructor.name} ${c.message}`).join('\n');
      if(/table ?full/i.test(said))throw Error('the thermostat has no room for another link. Remove one in the Tado app first');
      if(/Pase|passcode|pake|InvalidParam|confirmation/i.test(said))throw Error('the thermostat did not accept this code. Ask for a new code and try again');
      if(/discover|No device|timed? ?out/i.test(said))throw Error('no thermostat with this code was found. Ask for a new code, and check that Homebridge can reach your Thread network');
      throw Error(`linking failed: ${e.message}`);
    }
    adding();
    const all=parts(peer),details=about(all),now=values(all);
    const own=details.serialNumber??peer.state.basicInformation.uniqueId??randomUUID();
    const id=createHash('sha256').update(own).digest('hex').slice(0,12),dir=folder(root,id);
    if(linked(dir))throw Error('this thermostat is already linked');
    await node.close();node=undefined;
    // The last chance to cancel. The rest happens at once.
    signal?.throwIfAborted();
    mkdirSync(dir,{recursive:true,mode:0o700});
    renameSync(fresh,join(dir,store));
    save(detailsFile(dir),details);save(statusFile(dir),{at:Date.now(),now});
    // Last, because from here on the plugin uses it.
    save(linkFile(dir),{store,name,since});
    peer=undefined;
    return id;
  }catch(e){
    // Do not leave a link behind that nobody has the keys to.
    if(peer){
      if(!node&&existsSync(fresh))node=await open(fresh).catch(()=>undefined);
      await within(20000,[...node?.peers??[]][0]?.decommission()??Promise.resolve()).catch(()=>{});
    }
    throw e;
  }finally{
    clearTimeout(patience);signal?.removeEventListener('abort',cancel);
    await node?.close().catch(()=>{});
    rmSync(fresh,{recursive:true,force:true});
  }
}
const forget=dir=>{for(const file of [linkFile,detailsFile,statusFile])rmSync(file(dir),{force:true})};
// Removes keys that are no longer in use.
function tidy(dir){
  const keep=current(dir);
  if(existsSync(dir))for(const name of readdirSync(dir))if(/^(link|unlink)-/.test(name)&&name!==keep)rmSync(join(dir,name),{recursive:true,force:true});
}
// Tells the thermostat to drop this link. With force only the keys here are removed.
export async function unlink(dir,{force=false,ms=30000}={}){
  const store=current(dir);
  if(!store)return;
  if(!force){
    // The running plugin has the keys open, so work with a copy.
    const copy=join(dir,'un'+store);
    rmSync(copy,{recursive:true,force:true});
    let node;
    try{
      cpSync(join(dir,store),copy,{recursive:true,filter:file=>!/lock/i.test(basename(file))});
      node=await open(copy);
      const [peer]=node.peers;
      // Without one, the thermostat itself has already dropped the link.
      if(peer?.lifecycle.isCommissioned)await within(ms,peer.decommission());
    }finally{await node?.close().catch(()=>{});rmSync(copy,{recursive:true,force:true})}
  }
  // The keys go when the plugin has closed them, see tidy.
  forget(dir);
}
export function openTado(dir,{timeout=15000}={}){
  let session,opening,notify=()=>{},ended=false,shown='',limits;
  const report=what=>{
    const text=JSON.stringify(what),at=Date.now();
    if(!linked(dir)||text===shown&&at-report.at<240000)return;
    try{save(statusFile(dir),{at,...what});shown=text;report.at=at}catch{}
  };
  async function close(){const old=session;session=undefined;await old?.node.close().catch(()=>{})}
  async function start(store){
    const node=await open(join(dir,store)),changed=()=>notify();
    session={store,node};
    const [peer]=node.peers;
    if(!peer?.lifecycle.isCommissioned)return;
    peer.lifecycle.connectionStateChanged.on(changed);
    Object.assign(session,parts(peer));
    const follow=(endpoint,cluster,names)=>{for(const name of names)endpoint?.events[cluster][name+'$Changed']?.on(changed)};
    follow(session.thermostat,'thermostat',['localTemperature','occupiedHeatingSetpoint','systemMode','thermostatRunningState','piHeatingDemand']);
    follow(session.humidity,'relativeHumidityMeasurement',['measuredValue']);
  }
  // Matter keeps the connection itself and gets a report of every change, so reading asks nothing of the thermostat.
  async function connected(){
    const store=current(dir);
    if(session&&session.store!==store)await close();
    if(!store){tidy(dir);throw Object.assign(Error('not linked to a thermostat'),{code:'UNLINKED'})}
    if(!session){
      tidy(dir);
      opening=start(store);
      try{await opening}catch(e){await close();throw e}finally{opening=undefined}
      if(ended){await close();throw Error('stopped')}
    }
    const {peer}=session;
    if(!peer?.lifecycle.isCommissioned)throw Error('the thermostat no longer knows this link. Unlink it in the plugin settings and link it again');
    const {lifecycle}=peer;
    if(!lifecycle.isConnected){
      let seen;
      try{await within(timeout,new Promise(done=>{seen=()=>{if(lifecycle.isConnected)done()};lifecycle.connectionStateChanged.on(seen);seen()}))}
      finally{lifecycle.connectionStateChanged.off(seen)}
    }
    return session;
  }
  const attempt=async work=>{
    try{return await work(await connected())}
    catch(e){if(!['REFUSED','UNLINKED'].includes(e.code))report({error:e.message});throw e}
  };
  return {
    read:()=>attempt(all=>{
      const now=values(all),details=about(all);
      limits=details;
      report({now});
      return now;
    }),
    // What the thermostat says about itself, with its limits. Kept, so it is the same after a start without contact.
    details(){try{return linked(dir)&&(limits=load(detailsFile(dir)))||{}}catch{return {}}},
    // Calls back when something changed. It does not say what: read it.
    watch(callback){notify=callback},
    limit:value=>Math.min(limits?.max??25,Math.max(limits?.min??5,Math.round(value*10)/10)),
    // Heat means a fixed target. In Auto, Tado's own schedule would change it again.
    write:({target,heat})=>attempt(async({thermostat})=>{
      const mode=thermostat.state.thermostat.systemMode;
      const change=heat?{occupiedHeatingSetpoint:Math.round(target*100),...(mode===HEAT?{}:{systemMode:HEAT})}:{systemMode:OFF};
      try{await within(timeout,thermostat.set({thermostat:change}))}
      catch(e){
        const {StatusResponseError}=await import('@matter/main/types');
        // Busy (0x9c) and Timeout (0x94) pass. Any other answer is a no.
        const no=[...causes(e)].find(c=>c instanceof StatusResponseError);
        throw no&&![0x94,0x9c].includes(no.code)?Object.assign(Error('the thermostat refused the change'),{code:'REFUSED'}):e;
      }
    }),
    async close(){
      ended=true;await opening?.catch(()=>{});
      if(session)report({error:'the plugin is not running. Restart Homebridge'});
      await close();
    }
  };
}
