// Starts a simulated Tado X device, see device/thermostat.js.
import {fork} from 'node:child_process';
import {join} from 'node:path';
export async function simulate(base,children,serial,port,discriminator,passcode,kind='thermostat'){
  const child=fork(join(import.meta.dirname,'../device/thermostat.js'),[serial,port,discriminator,passcode,kind,join(base,serial)],{silent:true});
  children.add(child);let next=0;const waiting=new Map();
  const code=await new Promise((done,fail)=>{child.on('message',m=>{if(m.ready)done(m.code);else waiting.get(m.id)?.(m)});child.once('exit',()=>fail(Error('device stopped')));child.stderr.on('data',d=>process.stderr.write(d))});
  const ask=what=>new Promise(done=>{const id=++next;waiting.set(id,done);child.send({id,get:true,...what})});
  return {code,ask,set:set=>ask({set}),stop:()=>new Promise(r=>{child.once('exit',r);child.kill('SIGKILL')})};
}
