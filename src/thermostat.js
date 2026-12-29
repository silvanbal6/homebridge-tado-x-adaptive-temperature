// Describes the thermostat for Homebridge's own Matter support. No network or Tado code here.
import {readFileSync} from 'node:fs';
import {adaptiveServer} from './adaptive.js';
const {version}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
// Handles 1 to 5 as on the Aqara W200, whose layout Apple Home is known to accept.
// Matter needs a temperature for each. Apple Home replaces these with its own.
const presets=[['Occupied',21],['Unoccupied',16],['GoingToSleep',21],['Sleep',18],['Vacation',13]];
export function thermostat(api,log,{id:own,name},matter,changed,{min=5,max=25,...details}){
  const {deviceTypes,deviceRequirements,types,uuid}=api.matter;
  const T=types.Thermostat;
  // The limits of the Tado itself, so Apple Home offers nothing that it would not do.
  const low=Math.round(min*100),high=Math.round(max*100),within=degrees=>Math.min(high,Math.max(low,degrees*100));
  const list=presets.map(([scenario,degrees],i)=>({
    presetHandle:Uint8Array.of(i+1),presetScenario:T.PresetScenario[scenario],name:null,builtIn:true,heatingSetpoint:within(degrees)
  }));
  // Do not change this text, or Apple Home loses its pairing and presets.
  const id=uuid.generate('homebridge-tado-x-adaptive-temperature:thermostat:'+own);
  const automatic={automatic:true,supportsNames:true};
  return {
    UUID:id,displayName:name,manufacturer:'tado',model:'Smart Thermostat X',firmwareRevision:version,
    serialNumber:'TADOX-'+id.replaceAll('-','').slice(0,12),...details,
    // Without handlers Homebridge leaves this class in place.
    deviceType:deviceTypes.Thermostat.with(adaptiveServer(deviceRequirements.Thermostat.ThermostatServer,matter,log,changed)),
    clusters:{thermostat:{
      localTemperature:null,occupiedHeatingSetpoint:within(20),systemMode:T.SystemMode.Heat,thermostatRunningState:{heat:false},
      controlSequenceOfOperation:T.ControlSequenceOfOperation.HeatingOnly,
      absMinHeatSetpointLimit:low,absMaxHeatSetpointLimit:high,minHeatSetpointLimit:low,maxHeatSetpointLimit:high,
      numberOfPresets:10,activePresetHandle:null,presets:list,
      presetTypes:[...['Occupied','Unoccupied','Sleep','Vacation','GoingToSleep'].map(scenario=>[scenario,1]),['UserDefined',5]]
        .map(([scenario,numberOfPresets])=>({presetScenario:T.PresetScenario[scenario],numberOfPresets,presetTypeFeatures:automatic}))
    }}
  };
}
// In Matter a thermostat does not report humidity itself. This sensor sits next to it in the same device.
export function humiditySensor(api,own,{displayName,manufacturer,model,serialNumber,firmwareRevision}){
  const {deviceTypes,uuid}=api.matter;
  return {
    UUID:uuid.generate('homebridge-tado-x-adaptive-temperature:humidity:'+own),displayName:`${displayName} humidity`,
    manufacturer,model,serialNumber,firmwareRevision,deviceType:deviceTypes.HumiditySensor,
    clusters:{relativeHumidityMeasurement:{measuredValue:null,minMeasuredValue:0,maxMeasuredValue:10000}}
  };
}
