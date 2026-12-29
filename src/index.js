import {join} from 'node:path';
import {humiditySensor,thermostat} from './thermostat.js';
import {hostMatter,placeBeside,useIdentity} from './adaptive.js';
import {link} from './link.js';
import {openTado,tadoDir,thermostats} from './tado.js';
const plugin='homebridge-tado-x-adaptive-temperature',platform='TadoXAdaptiveTemperature';
// Homebridge 2.6 only gives robot vacuums their own Matter server through its public API. Other devices end up
// behind a bridge, where Apple Home offers no Adaptive Temperature. So this calls the internal step that Homebridge uses for vacuums.
// It is not a documented API and may change in a Homebridge update.
async function publishStandalone(api,accessory){
  const event='publishExternalMatterAccessories';
  if(typeof api._addPendingExternalRegistration!=='function'||!api.listenerCount(event))
    throw Error('this Homebridge version cannot publish a standalone Matter thermostat. Tested with 2.6.0.');
  Object.assign(accessory,{_associatedPlugin:plugin,_associatedPlatform:platform});
  await new Promise(done=>{
    api._addPendingExternalRegistration(accessory.UUID,done);
    api.emit(event,[accessory],accessory.UUID);
  });
  // Homebridge logs a failure instead of returning it.
  if(!api._matterManager?.ownsAccessory?.(accessory.UUID))throw Error('Homebridge could not start its Matter server. See the Matter lines above in the log.');
}
// Several thermostats share one log, so each line says which one it is about.
const named=(log,name)=>Object.fromEntries(['info','warn','error'].map(level=>[level,(text,...more)=>log[level](`[%s] ${text}`,name,...more)]));
export class TadoXPlatform {
  // Replaced in tests, which run without Homebridge.
  static ServerLifecycle;
  static MatterServer;
  static openTado=openTado;
  static thermostats=thermostats;
  static every=5000;
  constructor(log,config,api){
    if(!config)return;
    const running=new Map();
    let timer,ended=false,told=false;
    api.on('shutdown',()=>{ended=true;clearTimeout(timer);for(const sync of running.values())void sync?.stop()});
    // Using another brand's model number is up to the user. Without it Apple Home shows a normal thermostat.
    const adaptive=config.adaptiveTemperature===true;
    const publish=async({id,name},dir)=>{
      const own=named(log,name);
      let accessory,sensor,beside,sync;
      try{
        const {SystemMode}=api.matter.types.Thermostat;
        const set=(cluster,values)=>api.matter.updateAccessoryState(accessory.UUID,cluster,values);
        const tado=TadoXPlatform.openTado(join(dir,id));
        sync=link({log:own,tado,
          async show({current,humidity,heating,target,heat}){
            const values={localTemperature:current===null?null:Math.round(current*100),thermostatRunningState:{heat:heating}};
            if(target!==undefined)values.occupiedHeatingSetpoint=Math.round(target*100);
            if(heat!==undefined)values.systemMode=heat?SystemMode.Heat:SystemMode.Off;
            await set('thermostat',values);
            await beside.server?.updateAccessoryState(sensor.UUID,'relativeHumidityMeasurement',{measuredValue:humidity===null?null:Math.round(humidity*100)});
          }});
        running.set(id,sync);
        accessory=thermostat(api,own,{id,name},await hostMatter(),sync.changed,tado.details());
        if(adaptive)await useIdentity(accessory.serialNumber,TadoXPlatform.ServerLifecycle);
        sensor=humiditySensor(api,id,accessory);
        beside=await placeBeside(accessory,sensor,own,TadoXPlatform.MatterServer);
        await publishStandalone(api,accessory);
        if(ended)return;
        own.info('The thermostat is online.');
        await sync.run();
      }catch(e){own.error('Cannot publish the thermostat: %s',e.message);await sync?.stop()}
    };
    // Also picks up a thermostat that is linked while Homebridge runs.
    const look=async()=>{
      const dir=tadoDir(api.user.storagePath());
      try{
        const all=TadoXPlatform.thermostats(dir);
        if(!all.length&&!running.size&&!told){told=true;log.warn('No Tado X thermostat is linked. Link one in the plugin settings.')}
        // One at a time: Homebridge gives each its own port.
        for(const one of all)if(!running.has(one.id)&&!ended){running.set(one.id,undefined);await publish(one,dir)}
      }catch(e){if(!told){told=true;log.error('Cannot read the linked thermostats: %s',e.message)}}
      if(!ended)timer=setTimeout(look,TadoXPlatform.every);
    };
    api.on('didFinishLaunching',async()=>{
      if(!api.matter){
        log.error('Matter is off for the bridge this plugin runs on. Enable Matter for it in Homebridge, then restart.');
        return;
      }
      if(!adaptive)log.info('Adaptive Temperature is off. You can turn it on in the plugin settings.');
      await look();
    });
  }
  configureAccessory(){}
  configureMatterAccessory(){}
}
export default api=>{
  // Matter also looks in ~/.matter, which a Homebridge service with ProtectHome cannot read, and then fails to start.
  // Keep it in Homebridge's own storage. A child bridge loads Matter before its plugin, so what counts there is the
  // value it inherits from the main process, which also loads this plugin. Hence a full restart after installing.
  process.env.MATTER_STORAGE_PATH??=join(api.user.storagePath(),'matter');
  api.registerPlatform(plugin,platform,TadoXPlatform);
};
