// Test process only. Prevent LAN discovery on the build host.
import os from 'node:os';
import {syncBuiltinESMExports} from 'node:module';
os.networkInterfaces=()=>({});
syncBuiltinESMExports();
