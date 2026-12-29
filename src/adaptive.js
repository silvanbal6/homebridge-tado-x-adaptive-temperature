// The undocumented additions that Apple Home looks for before it offers Adaptive Temperature.
// Apple publishes nothing about them. The numbers, defaults and behaviour come from work by gongloo:
// https://gist.github.com/gongloo/925d6e84673be49084eebf0decccd4a1 and the Apache-2.0 licensed implementation in
// https://github.com/RiDDiX/home-assistant-matter-hub/pull/561. Any iOS update may change them.
import {createRequire} from 'node:module';
import {realpathSync} from 'node:fs';
import {dirname,join,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
// Apple Home only offers it for models it knows. This is the Aqara Thermostat Hub W200.
export const identity={vendorId:0x115f,productId:0x4801};
const load=file=>import(pathToFileURL(file));
const fromHost=()=>createRequire(realpathSync(process.argv[1]));
// The classes must be the very ones Homebridge uses, so they come from its copy of matter.js, not from a dependency.
export async function hostMatter(){
  const resolve=fromHost().resolve,esm=name=>load(resolve(name).replace(`${sep}cjs${sep}`,`${sep}esm${sep}`));
  const [model,types]=await Promise.all([esm('@matter/main/model'),esm('@matter/main/types')]);
  return {...model,...types};
}
// Homebridge has no setting for the model numbers. Set them on this accessory's own server only, just before it starts.
export async function useIdentity(serialNumber,ServerLifecycle){
  ServerLifecycle??=(await load(join(dirname(fromHost().resolve('homebridge')),'matter/server/ServerLifecycle.js'))).ServerLifecycle;
  const start=ServerLifecycle?.prototype?.start;
  if(typeof start!=='function')throw Error('this Homebridge version starts Matter differently. Tested with 2.6.0.');
  ServerLifecycle.prototype.start=function(deps){
    if(deps.config.externalAccessory===true&&deps.config.serialNumber===serialNumber){
      if(!deps.commissioningManager?.vendorId)throw Error('cannot set the Matter model numbers in this Homebridge version. Tested with 2.6.0.');
      Object.assign(deps.commissioningManager,identity);
    }
    return start.call(this,deps);
  };
}
// Homebridge puts one accessory on a standalone server. Add a second one next to it, before the server goes online.
// Without it the thermostat still works, so a failure is only a warning.
export async function placeBeside(accessory,extra,log,MatterServer){
  MatterServer??=(await load(join(dirname(fromHost().resolve('homebridge')),'matter/server.js'))).MatterServer;
  const register=MatterServer?.prototype?.registerAccessory,beside={};
  if(typeof register!=='function'){log.warn('This Homebridge version cannot show the humidity. Tested with 2.6.0.');return beside}
  MatterServer.prototype.registerAccessory=async function(plugin,platform,item){
    await register.call(this,plugin,platform,item);
    if(item!==accessory)return;
    try{await register.call(this,plugin,platform,extra);beside.server=this}catch(e){log.warn('Cannot show the humidity:',e.message)}
  };
  return beside;
}
const id=n=>0x13490000+n;
// Why the preset changed, as seen on the W200. The meaning of its other numbers is unknown.
const reasons={held:1,resumed:3,followed:5};
export function adaptiveServer(Base,{AttributeModel,CommandModel,EventModel,FieldModel,ClusterType,TlvAny},log,changed){
  const schema=Base.schema.clone();
  // Apple writes a cooling temperature into every preset, also for a thermostat that only heats. Matter would refuse
  // that, so allow it. The changed structure needs its own name, or the standard one is used after all.
  const preset=schema.datatypes.find(d=>d.name==='PresetStruct').clone();
  preset.name='AdaptivePresetStruct';
  for(const field of preset.children)if(/^(Heating|Cooling)Setpoint$/.test(field.name))field.conformance=`${field.conformance}, O`;
  schema.children.push(preset);
  for(const name of ['Presets','PersistedPresets']){
    const old=schema.attributes.find(a=>a.name===name)??schema.children.find(c=>c.name===name),copy=old.clone();
    copy.children.splice(copy.children.findIndex(c=>c.name==='entry'),1,new FieldModel({name:'entry',type:preset.name}));
    const at=schema.children.indexOf(old);
    if(at<0)schema.children.push(copy);else schema.children.splice(at,1,copy);
  }
  const field=(n,name,type,more)=>new FieldModel({id:n,name,type,conformance:'M',...more});
  const attribute=(n,name,type,access,quality,children)=>new AttributeModel({id:id(n),name,type,conformance:'M',access,quality,children});
  const RW='RW VO',R='R V';
  schema.children.push(
    attribute(0x02,'AppleEnabled','bool',RW,'N'),
    attribute(0x09,'AppleScheduledPreset','octstr',R,'X N'),
    attribute(0x0a,'AppleNextPreset','octstr',R,'X'),
    attribute(0x0b,'AppleScheduledUntil','epoch-s',R,'X N'),
    attribute(0x0c,'AppleManualHold','uint8',R,'X N'),
    attribute(0x0d,'AppleVersion','uint8',R),
    attribute(0x0e,'AppleResumeAtNextEvent','bool',RW,'N'),
    attribute(0x0f,'AppleLastChange','uint8',R,'N'),
    attribute(0x10,'AppleParticipation','list',RW,'T N',[new FieldModel({name:'entry',type:'struct',children:[
      field(0,'presetHandle','octstr'),field(1,'mode','uint8'),field(2,'enabled','bool')]})]),
    attribute(0x11,'AppleReady','struct',RW,'N',[field(0,'ready','bool'),field(1,'detail','uint8',{conformance:'O',quality:'X'})]),
    attribute(0x12,'AppleMayChangeMode','bool',RW,'N'),
    attribute(0x13,'AppleNoArrivalPrediction','bool',RW,'N'),
    ...[3,4,5,6,7,8,9].map(n=>new CommandModel({id:id(0xf0+n),name:`AppleF${n}`,direction:'request',response:'status',conformance:'M',access:'O',type:'any'})),
    // The home hub fills Activity in Apple Home from this event.
    new EventModel({id:id(0),name:'ApplePresetChanged',conformance:'M',priority:'info',access:'V',children:[
      field(0,'reason','uint8'),field(1,'presetHandle','octstr',{quality:'X'}),field(2,'presetScenario','enum8'),
      field(3,'coolingSetpoint','temperature',{conformance:'O'}),field(4,'heatingSetpoint','temperature',{conformance:'O'}),
      field(5,'systemMode','enum8')]})
  );
  const Extended=Base.for(ClusterType(schema),schema).with('Heating','Presets').set({
    appleEnabled:true,appleScheduledPreset:null,appleNextPreset:null,appleScheduledUntil:null,appleManualHold:null,
    appleVersion:1,appleResumeAtNextEvent:true,appleLastChange:reasons.followed,
    // Handle 3 is an internal "going to sleep" preset on the W200, which takes no part.
    appleParticipation:[1,2,3,4,5].map(n=>({presetHandle:Uint8Array.of(n),mode:n===3?0:1,enabled:n!==3})),
    appleReady:{ready:true,detail:null},appleMayChangeMode:false,appleNoArrivalPrediction:false,
    // Without these Apple Home does not show the active preset or how long a manual change lasts.
    temperatureSetpointHold:0,temperatureSetpointHoldDuration:null,setpointHoldExpiryTimestamp:null,
    setpointChangeSource:0,setpointChangeAmount:null,setpointChangeSourceTimestamp:946684800
  });
  const now=()=>Math.floor(Date.now()/1000);
  const same=(a,b)=>a!=null&&b!=null&&Buffer.compare(Buffer.from(a),Buffer.from(b))===0;
  const fields=payload=>{
    try{
      const value=Array.isArray(payload)?TlvAny.decodeAnyTlvStream(payload):undefined;
      return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
    }catch{return {}}
  };
  const timers=new WeakMap();
  return class AdaptiveThermostatServer extends Extended{
    async initialize(){
      const s=this.state,e=this.events,low=s.absMinHeatSetpointLimit,high=s.absMaxHeatSetpointLimit;
      // Presets are saved, but the limits may have changed since. One preset outside them and Matter refuses every later edit.
      const within=v=>Math.min(high,Math.max(low,v)),outside=p=>within(p.heatingSetpoint)!==p.heatingSetpoint;
      if(s.persistedPresets?.some(outside))
        s.persistedPresets=s.persistedPresets.map(p=>outside(p)?{...p,heatingSetpoint:within(p.heatingSetpoint)}:p);
      const active=s.activePresetHandle,moved=within(s.occupiedHeatingSetpoint)!==s.occupiedHeatingSetpoint;
      await super.initialize();
      // A target that only moves to stay within the limits is not a change by hand, so the preset stays active.
      if(moved&&active!==null)super.setActivePresetRequest({presetHandle:active});
      if(s.temperatureSetpointHold===1&&s.temperatureSetpointHoldDuration&&s.setpointHoldExpiryTimestamp===null)
        s.setpointHoldExpiryTimestamp=now()+s.temperatureSetpointHoldDuration*60;
      const after=(event,method)=>this.reactTo(event,method,{offline:true,lock:true});
      after(e.occupiedHeatingSetpoint$Changed,this.targetChanged);
      after(e.systemMode$Changed,this.modeChanged);
      after(e.activePresetHandle$Changed,this.activeChanged);
      after(e.persistedPresets$Changed,this.presetsChanged);
      after(e.temperatureSetpointHold$Changed,this.holdChanged);
      after(e.temperatureSetpointHoldDuration$Changed,this.durationChanged);
      after(e.appleResumeAtNextEvent$Changed,this.resumeChanged);
      after(e.setpointHoldExpiryTimestamp$Changed,this.startTimer);
      after(e.appleEnabled$Changed,this.enabledChanged);
      this.startTimer();
    }
    async [Symbol.asyncDispose](){clearTimeout(timers.get(this.endpoint));await super[Symbol.asyncDispose]?.()}
    get following(){return this.state.appleEnabled&&this.state.appleReady.ready}
    // Every way of choosing a preset ends up here, and following a preset always ends a manual hold.
    setActivePresetRequest({presetHandle},reason=reasons.followed){
      const s=this.state,before=s.activePresetHandle;
      super.setActivePresetRequest({presetHandle});
      s.appleScheduledPreset=presetHandle;
      if(presetHandle===null)s.appleScheduledUntil=null;
      else if(!same(before,presetHandle))this.report(reason);
      this.clearHold();
    }
    // For a change by hand this names the preset that was active until then.
    report(reason){
      const s=this.state,preset=s.persistedPresets.find(p=>same(p.presetHandle,s.appleScheduledPreset));
      s.appleLastChange=reason;
      if(!preset)return;
      const {presetHandle,presetScenario,coolingSetpoint,heatingSetpoint}=preset;
      this.events.applePresetChanged.emit({reason,presetHandle,presetScenario,systemMode:s.systemMode,
        ...coolingSetpoint!=null&&{coolingSetpoint},...heatingSetpoint!=null&&{heatingSetpoint}},this.context);
    }
    clearHold(){
      Object.assign(this.state,{temperatureSetpointHold:0,temperatureSetpointHoldDuration:null,
        setpointHoldExpiryTimestamp:null,appleManualHold:null,appleResumeAtNextEvent:true});
    }
    // The setpoint stays as it is. The scheduled preset is kept, so it can come back afterwards.
    hold(resume,minutes){
      const duration=!resume&&minutes>0?Math.min(1440,Math.trunc(minutes)):null,started=this.state.appleManualHold===null;
      Object.assign(this.state,{activePresetHandle:null,temperatureSetpointHold:1,temperatureSetpointHoldDuration:duration,
        setpointHoldExpiryTimestamp:duration&&now()+duration*60,appleManualHold:2,appleResumeAtNextEvent:resume});
      if(started)this.report(reasons.held);
    }
    resume(){
      const s=this.state,scheduled=s.appleScheduledPreset;
      if(this.following&&s.persistedPresets.some(p=>same(p.presetHandle,scheduled)))this.setActivePresetRequest({presetHandle:scheduled},reasons.resumed);
      else this.clearHold();
    }
    targetChanged(value,old){
      Object.assign(this.state,{setpointChangeSource:2,setpointChangeAmount:value-old,setpointChangeSourceTimestamp:now()});
      this.tell();
    }
    modeChanged(){this.tell()}
    tell(){const s=this.state;changed({target:s.occupiedHeatingSetpoint/100,heat:s.systemMode!==0})}
    enabledChanged(value){log.info('Apple Home turned Adaptive Temperature %s',value?'on':'off')}
    // Matter drops the active preset when someone sets a temperature by hand. Apple expects a hold in that case.
    activeChanged(value){
      const s=this.state,scenario=s.persistedPresets.find(p=>same(p.presetHandle,value))?.presetScenario;
      if(value!==null)log.info('Preset: %s',{1:'At Home',2:'Away',3:'Night',5:'Extended Away',6:'Going to sleep'}[scenario]??'other');
      else if(s.appleScheduledPreset!==null&&s.activePresetHandle===null&&s.temperatureSetpointHold===0&&this.following)this.hold(true);
    }
    presetsChanged(presets){
      const s=this.state,active=presets.find(p=>same(p.presetHandle,s.activePresetHandle));
      if(active&&active.heatingSetpoint!==s.occupiedHeatingSetpoint)super.setActivePresetRequest({presetHandle:active.presetHandle});
    }
    // Apple ends a hold by writing 0. Nothing is left to do when the change came from this class itself.
    holdChanged(value){
      const s=this.state;
      if(value===0){if(s.activePresetHandle===null&&s.temperatureSetpointHold===0)this.resume()}
      else if(s.appleManualHold===null&&this.following)this.hold(!s.temperatureSetpointHoldDuration,s.temperatureSetpointHoldDuration);
    }
    durationChanged(minutes){
      const s=this.state;
      if(minutes&&(s.temperatureSetpointHold===0||Math.abs((s.setpointHoldExpiryTimestamp??0)-now()-minutes*60)>5))this.hold(false,minutes);
      else if(!minutes)s.setpointHoldExpiryTimestamp=null;
    }
    resumeChanged(value){
      if(value&&this.state.temperatureSetpointHold===1)
        Object.assign(this.state,{temperatureSetpointHoldDuration:null,setpointHoldExpiryTimestamp:null});
    }
    startTimer(){
      clearTimeout(timers.get(this.endpoint));
      const until=this.state.setpointHoldExpiryTimestamp;
      if(until===null)return;
      timers.set(this.endpoint,setTimeout(this.callback(this.holdExpired,{offline:true,lock:true}),Math.max(0,until*1000-Date.now())).unref());
    }
    holdExpired(){
      const s=this.state,until=s.setpointHoldExpiryTimestamp;
      if(s.temperatureSetpointHold===1&&until!==null&&until<=now()+1)this.resume();
    }
    // Follow a preset: 0 the preset, 1 for how many seconds.
    appleF3(request){
      const {0:handle,1:seconds}=fields(request);
      if(handle!==null&&!(handle instanceof Uint8Array)&&!(handle instanceof ArrayBuffer))return;
      const presetHandle=handle&&Uint8Array.from(Buffer.from(handle));
      this.setActivePresetRequest({presetHandle});
      const duration=Number(seconds);
      this.state.appleScheduledUntil=presetHandle&&duration>0&&duration<0xffffffff?Math.min(now()+duration,0xfffffffe+946684800):null;
    }
    // Stop following presets.
    appleF4(){this.setActivePresetRequest({presetHandle:null})}
    appleF5(request){this.unknown(5,request)}
    appleF6(request){this.unknown(6,request)}
    appleF7(){}
    appleF8(request){this.unknown(8,request)}
    // How long a manual change lasts: 0 until the next event, otherwise 1 in minutes, or without end.
    appleF9(request){
      const {0:resume,1:minutes}=fields(request);
      if(typeof resume==='boolean'&&this.following)this.hold(resume,Number(minutes));
    }
    unknown(n,request){log.info('Apple Home sent an unknown command F%s: %s',n,JSON.stringify(fields(request)))}
  };
}
