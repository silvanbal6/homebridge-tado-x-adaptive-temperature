// Test process only. Keeps Matter on the computer itself, so nothing shows up on the real network and nothing real is found.
import os from 'node:os';
import {syncBuiltinESMExports} from 'node:module';
const real=os.networkInterfaces(),name=Object.keys(real).find(n=>/^lo/.test(n));
os.networkInterfaces=()=>({[name]:real[name].map(address=>({...address,internal:false}))});
syncBuiltinESMExports();
