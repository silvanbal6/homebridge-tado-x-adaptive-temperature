// Keeps the Matter thermostat and the Tado in step. The Tado is always right, except for a change made in Apple Home
// that it has not received yet. Nothing that was stored before a restart is ever sent to it.
const same=(a,b)=>a.heat===b.heat&&(!a.heat||Math.abs(a.target-b.target)<0.05);
const text=({target,heat})=>heat?`${target} °C`:'Off';
export function link({tado,show:display,log,every=30000,delay=400,settle=60000,stale=300000}){
  let shown,known,wanted,writing,sent,timer,running,again=false,soon=false,stopped=false,failedSince,reported;
  const show=async values=>{try{await display(values)}catch(e){log.error('Cannot pass the Tado values to Apple Home:',e.message)}};
  const limited=state=>({...state,target:tado.limit(state.target)});
  const plan=ms=>{if(!stopped){clearTimeout(timer);timer=setTimeout(run,ms)}};
  // The thermostat reports several values at once, so wait a moment and read them together.
  tado.watch?.(()=>{
    if(running)again=true;
    else if(!soon&&!wanted){soon=true;plan(delay)}
  });
  // Apple Home changed the thermostat, or this link did after reading the Tado. Only the first is news to the Tado.
  function changed(state){
    shown=state;
    const next=limited(state);
    if(!known&&!wanted)return;
    if(writing&&same(next,writing)){wanted=writing;return}
    if(!writing&&same(next,sent??known)){wanted=undefined;return}
    wanted=next;
    if(running)again=true;else plan(delay);
  }
  async function cycle(){
    if(wanted&&failedSince){
      // Someone may have changed the Tado itself while there was no contact. That is newer than what still waits here.
      const change=wanted,state=await tado.read();
      if(!same(state,known)&&!(sent&&same(state,sent))&&wanted===change){
        wanted=undefined;
        if(!same(state,change))log.info('Not sent, because the Tado was changed in the meantime: %s',text(change));
      }
    }
    if(wanted){
      const change=writing=wanted;
      try{
        await tado.write(change);
        sent={...change,until:Date.now()+settle};
        log.info('Tado set to %s',text(change));
      }catch(e){
        if(e.code!=='REFUSED')throw e;
        log.warn('The Tado refused %s',text(change));
      }finally{writing=undefined}
      if(wanted===change)wanted=undefined;
    }
    const state=await tado.read();
    if(stopped)return;
    const summary=`${state.current} °C${state.humidity===null?'':`, ${state.humidity} % humidity`}, ${state.heat?`target ${state.target} °C`:'off'}${state.auto?' on its own schedule':''}`;
    if(!known||failedSince)log.info('Tado: %s',summary);
    failedSince=undefined;reported=false;
    const values={current:state.current,humidity:state.humidity,heating:state.heating};
    // Right after a change the Tado can still report the old value.
    if(sent&&!same(state,sent)&&Date.now()<sent.until)return show(values);
    if(sent&&!same(state,sent))log.warn('The Tado did not keep %s and is now at %s',text(sent),text(state));
    else if(known&&!sent&&!same(state,known))log.info('Changed on the Tado: %s',text(state));
    sent=undefined;known={target:state.target,heat:state.heat};
    if(!wanted&&!(shown&&same(limited(shown),known)))
      Object.assign(values,known.heat?known:{heat:false});
    await show(values);
  }
  async function run(){
    clearTimeout(timer);soon=false;
    if(running||stopped)return running;
    running=cycle().catch(async e=>{
      if(stopped)return;
      if(e.code==='UNLINKED'){
        known=wanted=sent=failedSince=undefined;
        if(reported!=='unlinked'){log.warn('This thermostat is no longer linked. Link it again in the plugin settings, or remove it from Apple Home.');await show({current:null,humidity:null,heating:false})}
        reported='unlinked';
        return;
      }
      failedSince??=Date.now();
      if(!reported)log.warn('No contact with the Tado: %s. Trying again.',e.message);
      const old=Date.now()-failedSince>=stale;
      if(old&&reported!=='stale'){log.error('No contact with the Tado for a while. Apple Home no longer shows its temperature.');await show({current:null,humidity:null,heating:false})}
      reported=old?'stale':true;
    });
    await running;
    running=undefined;
    // After a failure wait for the next round, so a change is not retried every moment.
    plan(reported==='unlinked'?Math.min(every,5000):again&&!failedSince?delay:every);
    again=false;
  }
  return {changed,run,async stop(){stopped=true;clearTimeout(timer);await tado.close()}};
}
