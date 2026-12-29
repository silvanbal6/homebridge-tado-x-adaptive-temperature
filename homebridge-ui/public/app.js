(()=>{
  const $=id=>document.getElementById(id),hb=window.homebridge;
  let blocks,config,saved,timer,busy=false,screen='',known=[],fresh;
  const cards=new Map();
  const put=(node,text)=>{if(node.textContent!==text)node.textContent=text};
  const fail=text=>{put($('error'),text||'');$('error').hidden=!text};
  function panel(){
    // Pairing and its result stay on screen, also when news comes in.
    const shown=screen||(known.length?'linked':'setup');
    for(const id of ['setup','pair','done','failed','linked'])$(id).hidden=id!==shown;
    $('back').hidden=$('leave').hidden=!known.length;
    if(shown==='setup')put($('title'),known.length?'Add another thermostat':'Link your first Tado X thermostat');
  }
  // A number with a small unit, a dash without one, or Off.
  function value(node,number,unit){
    const cell=node.firstElementChild,text=number+(unit||'');
    if(cell.textContent===text)return;
    const small=document.createElement('small');small.textContent=unit||'';
    cell.className=number==='Off'?'off':'';
    cell.replaceChildren(...number==='Off'?[power.cloneNode(true)]:[],number,...unit?[small]:[]);
  }
  const power=(()=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#i-power');svg.append(use);return svg})();
  function card(id){
    const node=$('one').content.firstElementChild.cloneNode(true),at=name=>node.querySelector(name);
    const more=at('.more');
    let force=false;
    const ask=open=>{
      at('.confirm').hidden=!open;more.setAttribute('aria-expanded',open);
      if(open){at('.no').focus();at('.confirm').scrollIntoView({block:'nearest'})}else more.focus();
    };
    more.addEventListener('click',()=>ask(at('.confirm').hidden));
    at('.no').addEventListener('click',()=>ask(false));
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
      put(at('h3'),name);at('.more').setAttribute('aria-label',`Unlink ${name}`);
      node.classList.toggle('lost',!now);node.classList.toggle('new',id===fresh);
      value(at('.current'),now?now.current.toFixed(1):'–',now&&'°C');
      value(at('.target'),!now?'–':now.heat?String(now.target):'Off',now?.heat&&'°C');
      const wet=now&&now.humidity!==null;
      value(at('.humidity'),wet?String(now.humidity):'–',wet&&'%');
      put(at('.why'),now?'':error||'No contact');at('.why').hidden=!!now;
    }
    const lost=all.filter(t=>!t.now).length;
    put($('count'),String(all.length));$('table').classList.toggle('long',all.length>4);
    put($('state'),lost?`${lost} of ${all.length} without contact`:all.length===1?'Connected':'All thermostats connected');$('state').classList.toggle('lost',lost>0);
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
    const all=[...document.querySelectorAll('.tado button:not(#stop),.tado form input')];all.forEach(b=>b.disabled=true);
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
    const name=$('name').value.trim();
    let cancelled=false,why;
    put($('linking'),`Linking ${name}…`);put($('stop'),'Cancel pairing');$('stop').disabled=false;
    $('stop').onclick=()=>{cancelled=true;$('stop').disabled=true;put($('stop'),'Cancelling…');hb.request('/cancel').catch(()=>{})};
    step(0);go('pair',$('linking'));
    clearTimeout(timer);busy=true;
    try{fresh=await hb.request('/link',{code:code(),name})}catch(e){why=e?.message||'Something went wrong. Try again.'}
    busy=false;
    if(why){
      later(5000);
      if(cancelled)return go('setup',$('name'));
      put($('reason'),why);$('tip').hidden=!/new code/.test(why);
      return go('failed',$('failed').querySelector('h2'));
    }
    step(3);
    $('form').reset();check();put($('new'),name);
    put($('next'),$('restart').hidden?'Next, add it to Apple Home with its own code from the Homebridge UI.':'Next, choose Save and restart Homebridge. Then add it to Apple Home with its own code from the Homebridge UI.');
    screen='pair';await refresh();
    // Long enough to see the last step being ticked off.
    setTimeout(()=>go('done',$('done').querySelector('h2')),700);
  });
  // The server says how far it is: searching, connecting, adding, done.
  function step(now){
    $('fill').style.width=[28,63,90,100][now]+'%';
    [...$('steps').children].forEach((li,i)=>{li.className=i<now?'done':i===now?'active':'';if(i===now)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current')});
  }
  hb.addEventListener('linking',e=>{if(busy)step(e.data.step)});
  const go=(to,focus)=>{screen=to;fail();panel();focus?.focus()};
  const list=()=>{
    go('');
    const node=cards.get(fresh);node?.scrollIntoView({block:'nearest'});
    // Marked once, not every time the list comes back.
    setTimeout(()=>{fresh=undefined;node?.classList.remove('new')},3000);
  };
  for(const id of ['add','another'])$(id).addEventListener('click',()=>go('setup',$('name')));
  for(const id of ['back','home','leave'])$(id).addEventListener('click',list);
  $('again').addEventListener('click',()=>{go('setup',$('code'));$('code').select()});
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
