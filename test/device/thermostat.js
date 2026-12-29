// A simulated Tado X device in a process of its own. Told what to do over IPC.
import '../helpers/loopback.js';
const [serialNumber,port,discriminator,passcode,kind,dir]=process.argv.slice(2);
process.env.MATTER_STORAGE_PATH=dir;
const {Endpoint,Logger,ServerNode}=await import('@matter/main');
const {ThermostatDevice,ThermostatRequirements}=await import('@matter/main/devices/thermostat');
const {HumiditySensorDevice}=await import('@matter/main/devices/humidity-sensor');
const {TemperatureSensorDevice}=await import('@matter/main/devices/temperature-sensor');
Logger.level='fatal';
const node=await ServerNode.create({id:'device',network:{port:Number(port)},commissioning:{passcode:Number(passcode),discriminator:Number(discriminator)},
  productDescription:{name:'x',deviceType:0x301},basicInformation:{vendorName:'tado',productName:'Smart Thermostat X',serialNumber,softwareVersionString:'243.1'}});
const room=kind==='sensor'?new Endpoint(TemperatureSensorDevice,{id:'room',temperatureMeasurement:{measuredValue:1940}})
  :new Endpoint(ThermostatDevice.with(ThermostatRequirements.ThermostatServer.with('Heating')),{id:'room',thermostat:{
    localTemperature:1940,occupiedHeatingSetpoint:2000,systemMode:4,controlSequenceOfOperation:2,
    minHeatSetpointLimit:500,maxHeatSetpointLimit:2500,absMinHeatSetpointLimit:500,absMaxHeatSetpointLimit:2500}});
await node.add(room);
await node.add(new Endpoint(HumiditySensorDevice,{id:'humidity',relativeHumidityMeasurement:{measuredValue:4800}}));
await node.start();
process.on('message',async({id,set,get})=>{
  if(set)await room.set({thermostat:set});
  const t=room.state.thermostat;
  process.send({id,fabrics:Object.keys(node.state.commissioning.fabrics).length,...get&&t&&{target:t.occupiedHeatingSetpoint,mode:t.systemMode}});
});
process.on('disconnect',()=>process.exit());
process.send({ready:true,code:node.state.commissioning.pairingCodes.manualPairingCode});
