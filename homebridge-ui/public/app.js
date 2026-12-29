(()=>{
  const $=id=>document.getElementById(id),hb=window.homebridge;
  let blocks,config,saved,timer,busy=false,adding=false,known=[];
  const cards=new Map();
  const put=(node,text)=>{if(node.textContent!==text)node.textContent=text};
  const fail=text=>{put($('error'),text||'');$('error').hidden=!text};
  function panel(){
    const setup=adding||!known.length;
    $('setup').hidden=!setup;$('linked').hidden=setup;$('back').hidden=!known.length;
    if(!busy)say();
  }
  const say=(title=known.length?'Add another thermostat':'Link your first Tado X thermostat',text='Link each thermostat separately. Each one becomes its own thermostat in Apple Home.')=>{put($('title'),title);put($('text'),text)};
  function value(node,number,unit){
    const small=document.createElement('small');small.textContent=unit||'';
    if(node.textContent!==number+small.textContent)node.replaceChildren(number,small);
  }
  function card(id){
    const node=$('one').content.firstElementChild.cloneNode(true),at=name=>node.querySelector(name);
    const ask=open=>{at('.confirm').hidden=!open;at('.ask').hidden=open;(open?at('.no'):at('.ask')).focus()};
    let force=false;
    at('.ask').addEventListener('click',()=>ask(true));at('.no').addEventListener('click',()=>ask(false));
    at('.yes').addEventListener('click',async()=>{
      put(at('.yes'),'Unlinking…');
      const done=await act('/unlink',{id,force});
      if(!done&&!force){
        // For example a thermostat that is broken or was reset.
        force=true;put(at('.confirm h3'),'Unlink it here anyway?');
        put(at('.confirm p'),'The thermostat may keep an unused link. You can remove that in the Tado app.');
      }
      put(at('.yes'),force?'Unlink anyway':'Unlink');
      if(done)await refresh();else later(15000);
    });
    $('list').append(node);
    return node;
  }
  function show(all){
    known=all;
    for(const [id,node] of cards)if(!all.some(t=>t.id===id)){node.remove();cards.delete(id)}
    for(const {id,name,now,error} of all){
      if(!cards.has(id))cards.set(id,card(id));
      const node=cards.get(id),at=q=>node.querySelector(q);
      put(at('h3'),name);
      put(at('.badge'),now?'Connected':'No contact');at('.badge').classList.toggle('lost',!now);
      value(at('.current'),now?now.current.toFixed(1):'–',now&&'°C');
      value(at('.target'),!now?'–':now.heat?String(now.target):'Off',now?.heat&&'°C');
      const wet=now&&now.humidity!==null;
      value(at('.humidity'),wet?String(now.humidity):'–',wet&&'%');
      put(at('.why'),error||'');at('.why').hidden=!error;
    }
    panel();
  }
  const later=ms=>{clearTimeout(timer);timer=setTimeout(refresh,ms)};
  // Keeps itself up to date, so nobody has to press "check again".
  async function refresh(){
    if(busy)return;
    try{const {thermostats}=await hb.request('/status');if(!busy)show(thermostats)}
    catch(e){fail(e?.message||'Something went wrong. Trying again…')}
    later(5000);
  }
  async function act(path,body){
    clearTimeout(timer);busy=true;fail();
    const all=[...document.querySelectorAll('.tado button,.tado form input')];all.forEach(b=>b.disabled=true);
    try{await hb.request(path,body);return true}
    catch(e){fail(e?.message||'Something went wrong. Try again.')}
    finally{busy=false;all.forEach(b=>b.disabled=false);check()}
  }
  const isQr=text=>/^mt:/i.test(text.trim()),digits=()=>$('code').value.replace(/\D/g,'').slice(0,21);
  const code=()=>isQr($('code').value)?$('code').value.trim():digits();
  const check=()=>{$('link').disabled=!$('name').value.trim()||!(isQr($('code').value)||[11,21].includes(digits().length))};
  $('name').addEventListener('input',check);
  $('code').addEventListener('input',()=>{
    if(!/^m/i.test($('code').value.trim())){const d=digits();$('code').value=[d.slice(0,4),d.slice(4,7),d.slice(7)].filter(Boolean).join('-')}
    check();
  });
  $('form').addEventListener('submit',async e=>{
    e.preventDefault();check();if($('link').disabled)return;
    say('Linking your thermostat…','This can take a minute or two. Keep this window open.');put($('link'),'Linking…');
    const done=await act('/link',{code:code(),name:$('name').value});
    put($('link'),'Link thermostat');
    if(done){$('form').reset();check();adding=false;$('restart').hidden=false;await refresh()}
    else{say();$('code').select();later(5000)}
  });
  $('add').addEventListener('click',()=>{adding=true;fail();panel();$('name').focus()});
  $('back').addEventListener('click',()=>{adding=false;fail();panel()});
  $('adaptive').addEventListener('change',async()=>{
    config.adaptiveTemperature=$('adaptive').checked;
    // Say what turning it on does before it is saved.
    if(config.adaptiveTemperature)$('how').open=true;
    await keep();
  });
  // Homebridge's own Save button works only when there is something to save.
  async function keep(){
    await hb.updatePluginConfig(blocks);
    const same=saved!==undefined&&(config.adaptiveTemperature===true)===saved;
    $('restart').hidden=same;
    if(same)hb.disableSaveButton?.();else hb.enableSaveButton?.();
  }
  hb.addEventListener('ready',async()=>{
    // Take over the colour that Homebridge uses for its main buttons.
    const sample=document.createElement('button');sample.className='btn btn-primary';document.body.append(sample);
    const colour=getComputedStyle(sample).backgroundColor;sample.remove();
    if(!/^rgba\(.*, 0\)$|transparent/.test(colour)){
      const style=document.querySelector('.tado').style;
      style.setProperty('--accent',colour);
      style.setProperty('--link',document.body.classList.contains('dark-mode')?`color-mix(in srgb,${colour} 45%,#fff)`:colour);
    }
    blocks=await hb.getPluginConfig();
    if(blocks.length){[config]=blocks;saved=config.adaptiveTemperature===true;hb.disableSaveButton?.()}
    else{config={platform:'TadoXAdaptiveTemperature',name:'Tado X'};blocks.push(config);await keep()}
    $('adaptive').checked=config.adaptiveTemperature===true;
    await refresh();
  });
})();
