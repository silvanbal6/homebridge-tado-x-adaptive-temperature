// Runs only while the settings page is open. It links and unlinks thermostats; it never changes the heating.
import {HomebridgePluginUiServer,RequestError} from '@homebridge/plugin-ui-utils';
import {join} from 'node:path';
// Matter also looks in ~/.matter, which a Homebridge service may not be able to read.
process.env.MATTER_STORAGE_PATH??=join(process.env.HOMEBRIDGE_STORAGE_PATH??'.','matter');
const {folder,link,standalone,status,tadoDir,thermostats,unlink}=await import('../src/tado.js');
standalone();
const explain=text=>text[0].toUpperCase()+text.slice(1).replace(/([^.])$/,'$1.');
// The page asks for news every few seconds, which would fill the Homebridge log.
console.log=()=>{};
class Server extends HomebridgePluginUiServer{
  busy;
  constructor(){
    super();
    const root=tadoDir(this.homebridgeStoragePath);
    // Closing the page ends this process. Finish linking first: the thermostat would keep a link that nobody has the keys to.
    process.on('SIGTERM',async()=>{await this.busy?.catch(()=>{});process.exit()});
    const on=(path,work)=>this.onRequest(path,async body=>{try{return await work(body??{})}catch(e){throw new RequestError(explain(e.message),{})}});
    const alone=work=>{
      if(this.busy)throw Error('still working on the previous step');
      return this.busy=work().finally(()=>{this.busy=undefined});
    };
    on('/status',()=>({thermostats:thermostats(root).map(({id,name})=>{
      const {now,error}=status(folder(root,id));
      return {id,name,now,error:error&&explain(error)};
    })}));
    on('/link',({code,name})=>alone(()=>link(root,code,name)));
    on('/unlink',({id,force})=>alone(()=>unlink(folder(root,String(id)),{force:force===true})));
    this.ready();
  }
}
new Server();
