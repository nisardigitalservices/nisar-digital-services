/* NISAR DIGITAL SERVICES: nationwide cascading address selector.
   Administrative hierarchy: LGD mirror; village names: LGD village dataset;
   post offices: India Post PIN directory interface. */
(function () {
  'use strict';
  const LGD = 'https://india-lgd-index-api.vercel.app/v1';
  const INDIA_API = 'https://api.dharun.dev/v1';
  const VILLAGE = INDIA_API + '/lgd/villages';
  const POST = INDIA_API + '/pincode';
  const cache = new Map();
  const postalCache = new Map();
  const norm = v => String(v || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const first = (o, keys) => {
    for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
    return '';
  };
  const NAME_KEYS = ['name','name_english','english_name','villageNameEnglish','village_name_english','villageName','villageNameLocal','village_name_english','village_name_local','villageName','villagename','stateName','state_name','districtName',
    'district_name','subdistrict_name','sub_district_name','village_name','villageNameEnglish','village_name_english','title'];
  const CODE_KEYS = ['lgd_code','lgdCode','code','state_code','district_code','subdistrict_code',
    'sub_district_code','village_code','id'];
  async function getJSON(url) {
    if (cache.has(url)) return cache.get(url);
    const promise = fetch(url, { mode:'cors', cache:'no-store' }).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json().then(body=>{
        if(body && body.error) throw new Error(body.error.message||'API error');
        return body;
      });
    }).catch(e => { cache.delete(url); throw e; });
    cache.set(url, promise);
    return promise;
  }
  function rows(payload) {
    if (Array.isArray(payload)) return payload;
    for (const k of ['data','states','districts','subdistricts','sub_districts','villages','items','results','PostOffice']) {
      if (Array.isArray(payload && payload[k])) return payload[k];
    }
    if (payload && payload.data && typeof payload.data === 'object') {
      for (const k of ['villages','items','results']) {
        if (Array.isArray(payload.data[k])) return payload.data[k];
      }
    }
    return [];
  }
  function nameOf(x) { return typeof x === 'string' ? x : String(first(x, NAME_KEYS) || ''); }
  function codeOf(x) { return String(first(x, CODE_KEYS) || ''); }
  function uniq(list) {
    const m = new Map();
    list.forEach(x => { const n=nameOf(x).trim(), c=codeOf(x); if(n && c) m.set(norm(n), {name:n,code:c,raw:x}); });
    return [...m.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'));
  }
  function fill(sel, placeholder, list, disabled) {
    if (!sel) return;
    sel.replaceChildren(new Option(placeholder,''));
    list.forEach(x => { const o=new Option(x.name,x.name); o.dataset.code=x.code; sel.add(o); });
    sel.disabled = !!disabled;
  }
  function makeSelect(old, form, name, id, labelText) {
    let sel=old;
    if (!sel || sel.tagName !== 'SELECT') {
      sel=document.createElement('select'); sel.name=name; sel.id=id; sel.required=true;
      const label=document.createElement('label'); label.append(document.createTextNode(labelText),sel);
      if(old && old.parentNode) old.parentNode.replaceChild(label,old);
      else form.append(label);
    } else {
      sel.required=true;
      const label=sel.closest('label');
      if(label && label.firstChild && label.firstChild.nodeType===3) label.firstChild.textContent=labelText;
    }
    return sel;
  }
  function makePinInput(post, form, cfg) {
    const id=cfg.pinId||'ndsPinCode';
    const name=cfg.pinName||'pinCode';
    let input=form.querySelector(cfg.pin||('#'+id));
    if(!input || input.tagName!=='INPUT'){
      input=document.createElement('input');
      input.type='text';
      input.id=id;
      input.name=name;
      input.inputMode='numeric';
      input.autocomplete='postal-code';
      input.maxLength=6;
      input.pattern='[0-9]{6}';
      input.placeholder='Enter 6-digit PIN code';
      input.required=true;
      const label=document.createElement('label');
      label.textContent='PIN Code';
      label.append(input);
      const postLabel=post.closest('label');
      if(postLabel && postLabel.parentNode) postLabel.after(label);
      else form.append(label);
    } else {
      input.maxLength=6;
      input.inputMode='numeric';
      input.autocomplete='postal-code';
      input.pattern='[0-9]{6}';
    }
    return input;
  }
  function ensure(form, cfg) {
    if(!form || form.dataset.ndsGeoReady==='1') return;
    const state=form.querySelector(cfg.state), district=form.querySelector(cfg.district);
    if(!state || !district) return;
    form.dataset.ndsGeoReady='1';
    let districtRequestId=0, mandalRequestId=0, postRequestId=0, villageRequestId=0;
    const cityOld=form.querySelector(cfg.city);
    const postOld=form.querySelector(cfg.post);
    const villageOld=form.querySelector(cfg.village);
    const city=makeSelect(cityOld,form,cfg.cityName||'city',cfg.cityId||'ndsCityMandal','City / Mandal');
    const post=makeSelect(postOld,form,cfg.postName||'postOffice',cfg.postId||'ndsPostOffice','Post Office');
    const village=makeSelect(villageOld,form,cfg.villageName||'village',cfg.villageId||'ndsVillage','Village');
    // Manual Post Office fallback for every form using this shared geo module.
    // A typed office becomes the selected value, so existing form submission fields remain compatible.
    const manualPostId=(cfg.postId||'ndsPostOffice')+'Manual';
    let manualPost=form.querySelector('#'+manualPostId);
    let manualPostWrap=form.querySelector('#'+manualPostId+'Wrap');
    if(!manualPostWrap){
      manualPostWrap=document.createElement('div'); manualPostWrap.id=manualPostId+'Wrap';
      manualPostWrap.className='nds-manual-postoffice-label';
      manualPostWrap.style.display='block'; manualPostWrap.style.width='100%'; manualPostWrap.style.marginTop='8px';
    }
    let manualPostCaption=manualPostWrap.querySelector('span');
    if(!manualPostCaption){ manualPostCaption=document.createElement('span'); manualPostCaption.textContent='Post Office not listed? Type it manually'; manualPostCaption.style.display='block'; manualPostWrap.append(manualPostCaption); }
    if(!manualPost){
      manualPost=document.createElement('input'); manualPost.type='text'; manualPost.id=manualPostId;
      manualPost.name=(cfg.postName||'postOffice')+'Manual'; manualPost.maxLength=120;
      manualPost.autocomplete='off'; manualPost.placeholder='Enter Post Office name manually';
      manualPost.setAttribute('aria-label','Enter Post Office name manually');
    }
    manualPost.style.display='block'; manualPost.style.width='100%'; manualPost.style.boxSizing='border-box';
    manualPost.style.minHeight='42px'; manualPost.style.marginTop='6px';
    if(manualPost.parentNode!==manualPostWrap) manualPostWrap.append(manualPost);
    const postLabel=post.closest('label');
    if(postLabel){ if(manualPostWrap.parentNode!==postLabel) postLabel.append(manualPostWrap); }
    else if(post.parentNode && manualPostWrap.parentNode!==post.parentNode) post.insertAdjacentElement('afterend',manualPostWrap);
    const syncManualPost=()=>{
      const typed=String(manualPost.value||'').trim().replace(/\s+/g,' ');
      if(!typed){ manualPost.required=false; post.required=true; return; }
      let option=[...post.options].find(o=>norm(o.value)===norm(typed));
      if(!option){ option=new Option(typed,typed); option.dataset.manual='true'; post.add(option); }
      post.value=option.value; post.disabled=false; post.required=false; manualPost.required=true;
    };
    manualPost.addEventListener('input',syncManualPost);
    manualPost.addEventListener('change',syncManualPost);
    manualPost.addEventListener('blur',syncManualPost);
    post.addEventListener('change',()=>{ if(!post.selectedOptions[0]?.dataset.manual){ manualPost.value=''; manualPost.required=false; post.required=true; } });
    form.addEventListener('submit',()=>{ if(manualPost.value.trim()) syncManualPost(); },true);
    form.addEventListener('click',e=>{ if(e.target && e.target.matches('button[type="submit"],input[type="submit"]') && manualPost.value.trim()) syncManualPost(); },true);
    // Manual village entry fallback. Keep it INSIDE the Village field label so
    // it moves with Village when the location controls are reordered in the grid.
    const manualVillageId=(cfg.villageId||'ndsVillage')+'Manual';
    let manualVillage=form.querySelector('#'+manualVillageId);
    let manualWrap=manualVillage && manualVillage.closest('.nds-manual-village-label');
    if(!manualWrap){
      manualWrap=document.createElement('div');
      manualWrap.className='nds-manual-village-label';
      manualWrap.style.display='block';
      manualWrap.style.width='100%';
      manualWrap.style.marginTop='8px';
      manualWrap.style.fontWeight='600';
    }
    // Remove any old plain-text caption from a previously misplaced wrapper.
    [...manualWrap.childNodes].forEach(node=>{ if(node.nodeType===3 && node.textContent.trim()) node.remove(); });
    let manualCaption=manualWrap.querySelector('.nds-manual-village-caption');
    if(!manualCaption){
      manualCaption=document.createElement('span');
      manualCaption.className='nds-manual-village-caption';
      manualCaption.textContent='Village not listed? Enter village name manually';
      manualCaption.style.display='block';
      manualWrap.prepend(manualCaption);
    }
    if(!manualVillage){
      manualVillage=document.createElement('input');
      manualVillage.type='text';
      manualVillage.id=manualVillageId;
      manualVillage.name=(cfg.villageName||'village')+'Manual';
      manualVillage.maxLength=100;
      manualVillage.autocomplete='address-level2';
      manualVillage.placeholder='Type your village name';
      manualVillage.setAttribute('aria-label','Enter village name manually');
    }
    manualVillage.style.display='block';
    manualVillage.style.width='100%';
    manualVillage.style.boxSizing='border-box';
    manualVillage.style.minHeight='42px';
    manualVillage.style.marginTop='6px';
    // Move any previously-created input/wrapper from its old grid position.
    if(manualVillage.parentNode!==manualWrap) manualWrap.append(manualVillage);
    const villageLabel=village.closest('label');
    if(villageLabel){
      if(manualWrap.parentNode!==villageLabel) villageLabel.append(manualWrap);
    } else if(village.parentNode){
      // Fallback for forms where the Village control is not wrapped in a label.
      if(manualWrap.parentNode!==village.parentNode || manualWrap.previousElementSibling!==village)
        village.insertAdjacentElement('afterend',manualWrap);
    }
    const syncManualVillage=()=>{
      const typed=String(manualVillage.value||'').trim().replace(/\s+/g,' ');
      if(!typed){
        manualVillage.required=false;
        village.required=true;
        return;
      }
      let option=[...village.options].find(o=>o.value===typed);
      if(!option){ option=new Option(typed,typed); option.dataset.manual='true'; village.add(option); }
      village.value=typed;
      village.disabled=false;
      // When a customer types a village manually, validate that field rather
      // than requiring a pre-existing dropdown option before submit can fire.
      village.required=false;
      manualVillage.required=true;
    };
    manualVillage.addEventListener('input',syncManualVillage);
    manualVillage.addEventListener('change',syncManualVillage);
    post.addEventListener('change',()=>{ manualVillage.value=''; manualVillage.required=false; village.required=true; });
    village.addEventListener('change',()=>{
      if(!village.selectedOptions[0]?.dataset.manual){
        manualVillage.value=''; manualVillage.required=false; village.required=true;
      }
    });
    form.addEventListener('submit',()=>{ if(manualVillage.value.trim()) syncManualVillage(); },true);
    form.addEventListener('click',e=>{
      if(e.target && e.target.matches('button[type="submit"],input[type="submit"]') && manualVillage.value.trim()) syncManualVillage();
    },true);
    manualVillage.addEventListener('blur',syncManualVillage);
    const pinInput=makePinInput(post,form,cfg);
    // Keep the PIN field at the same compact height as the Village select.
    // The manual-village control makes the Village label taller; prevent CSS
    // grid stretching from expanding the neighbouring PIN label/input.
    const pinLabel=pinInput.closest('label');
    if(pinLabel){
      pinLabel.classList.add('nds-pin-code-label');
      pinLabel.style.alignSelf='start';
      pinLabel.style.alignContent='start';
      pinLabel.style.height='fit-content';
      pinLabel.style.minHeight='0';
      pinLabel.style.display='grid';
      pinLabel.style.gap='7px';
    }
    pinInput.style.height='42px';
    pinInput.style.minHeight='42px';
    pinInput.style.maxHeight='42px';
    pinInput.style.alignSelf='start';
    pinInput.style.boxSizing='border-box';
    const labels=[state,district,city,post,pinInput,village].map(x=>x.closest('label')).filter(Boolean);
    if(labels.length===6){
      const parent=labels[0].parentNode;
      const anchor=cfg.after ? form.querySelector(cfg.after)?.closest('label') : null;
      if(anchor && anchor.parentNode===parent){
        let cursor=anchor;
        labels.forEach(label=>{ cursor.after(label); cursor=label; });
      } else {
        labels.forEach(label=>parent.appendChild(label));
      }
    }
    const clear=(level)=>{
      if(level<=1) fill(district,'Select state first',[],true);
      if(level<=2) fill(city,'Select district first',[],true);
      if(level<=3) {
        fill(post,'Select City / Mandal first',[],true);
        pinInput.value='';
        fill(village,'Select Post Office or PIN Code first',[],true);
      }
    };
    let states=[], districts=[], mandals=[];
    async function loadStates(){
      try {
        const p=await getJSON(LGD+'/states');
        states=uniq(rows(p));
        if(states.length<30) throw new Error('Expected nationwide state list; received '+states.length);
        const old=state.value;
        fill(state,'Select State',states,false);
        if(old) state.value=old;
        // If a state (e.g. Andhra Pradesh) is preselected in the HTML, load
        // its District list immediately without forcing the user to reselect it.
        if(state.value) await loadDistrictsForSelectedState();
      } catch(e) {
        fill(state,'State list unavailable — retry',[],true);
        console.error('NISAR state directory:',e);
      }
    }
    async function loadDistrictsForSelectedState(){
      const requestId=++districtRequestId, selectedState=state.value;
      clear(1);
      if(!selectedState)return;
      fill(district,'Loading districts…',[],true);
      try {
        const selected=states.find(x=>norm(x.name)===norm(selectedState));
        if(!selected) throw new Error('State LGD code not found: '+selectedState);
        const p=await getJSON(LGD+'/districts?state='+encodeURIComponent(selected.code));
        if(requestId!==districtRequestId || state.value!==selectedState)return;
        districts=uniq(rows(p));
        if(!districts.length) throw new Error('District list empty');
        fill(district,'Select District',districts,false);
      } catch(err) {
        if(requestId===districtRequestId && state.value===selectedState){
          fill(district,'District list unavailable — retry',[],false);
          console.error('NISAR districts:',err);
        }
      }
    }
    state.addEventListener('change',e=>{
      e.stopImmediatePropagation();
      loadDistrictsForSelectedState();
    },true);
    district.addEventListener('change',async e=>{
      e.stopImmediatePropagation();
      const requestId=++mandalRequestId, selectedDistrict=district.value;
      clear(2);
      if(!selectedDistrict)return;
      fill(city,'Loading City / Mandal…',[],true);
      try {
        const selected=districts.find(x=>norm(x.name)===norm(selectedDistrict));
        if(!selected) throw new Error('District LGD code not found');
        const p=await getJSON(LGD+'/subdistricts?district='+encodeURIComponent(selected.code));
        if(requestId!==mandalRequestId || district.value!==selectedDistrict)return;
        mandals=uniq(rows(p));
        if(!mandals.length) throw new Error('City / Mandal list empty');
        fill(city,'Select City / Mandal',mandals,false);
      } catch(err) {
        if(requestId===mandalRequestId && district.value===selectedDistrict){
          fill(city,'City / Mandal list unavailable — retry',[],false);
          console.error('NISAR mandals:',err);
        }
      }
    },true);
    district.addEventListener('focus',()=>{if(state.value && district.options.length===1)loadDistrictsForSelectedState();});
    district.addEventListener('click',()=>{if(state.value && district.options.length===1)loadDistrictsForSelectedState();});
    // Retry the Mandal request when a user reopens a failed/empty dropdown.
    city.addEventListener('focus',()=>{if(district.value && city.options.length===1)district.dispatchEvent(new Event('change',{bubbles:true}));});
    city.addEventListener('click',()=>{if(district.value && city.options.length===1)district.dispatchEvent(new Event('change',{bubbles:true}));});
    function districtAliases(value){
      const base=String(value||'').trim();
      const candidates=[base,
        base.replace(/\s+Kadapa$/i,'').trim(),
        base.replace(/\s+District$/i,'').trim(),
        base.replace(/\s+\(.*?\)$/,'').trim(),
        base.replace(/[.,]/g,'').replace(/\s+/g,' ').trim()];
      if(/annamayya/i.test(base))
        candidates.push('Annamayya','Annamayya District','Annamayya (Rayachoti)','Rayachoti','YSR Kadapa','Kadapa','Cuddapah');
      if(/ysr|kadapa|cuddapah/i.test(base))
        candidates.push('YSR','Y.S.R.','YSR Kadapa','Y.S.R. Kadapa','Kadapa','Cuddapah');
      const seen=new Set();
      return candidates.filter(x=>x && !seen.has(norm(x)) && seen.add(norm(x)));
    }
    function stateAliases(value){
      const base=String(value||'').trim();
      const candidates=[base];
      if(/^andhra pradesh$/i.test(base)) candidates.push('AP','Andhra Pradesh');
      if(/^telangana$/i.test(base)) candidates.push('TG','TS','Telangana');
      const seen=new Set();
      return candidates.filter(x=>x && !seen.has(norm(x)) && seen.add(norm(x)));
    }
    async function postalRequest(params){
      const url=POST+'?'+new URLSearchParams(params);
      if(postalCache.has(url)) return postalCache.get(url);
      const pending=(async()=>{
      let last;
      for(let attempt=0;attempt<4;attempt++){
        try{
          const response=await fetch(url,{mode:'cors',cache:'no-store'});
          if(response.status===429 || response.status>=500){
            last=new Error('Postal API HTTP '+response.status);
            await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
            continue;
          }
          if(!response.ok) throw new Error('Postal API HTTP '+response.status);
          const body=await response.json();
          if(body && body.error) throw new Error(body.error.message||'Postal API error');
          return body;
        }catch(err){
          last=err;
          if(attempt<3) await new Promise(resolve=>setTimeout(resolve,400*(attempt+1)));
        }
      }
      throw last||new Error('Postal API unavailable');
      })();
      postalCache.set(url,pending);
      try{return await pending;}catch(err){postalCache.delete(url);throw err;}
    }
    // India Post's public directory is a second source when the LGD-mirror postal API
    // is unavailable or has no matching district result (notably Annamayya).
    async function indiaPostDistrictRequest(districtName){
      const url='https://api.postalpincode.in/postoffice/'+encodeURIComponent(districtName);
      const response=await fetch(url,{mode:'cors',cache:'force-cache'});
      if(!response.ok) throw new Error('India Post directory HTTP '+response.status);
      const body=await response.json();
      const records=Array.isArray(body)?body:[];
      const offices=records.flatMap(x=>Array.isArray(x.PostOffice)?x.PostOffice:[]);
      if(!offices.length) throw new Error('India Post returned no Post Offices for '+districtName);
      return offices.map(x=>({name:first(x,['Name','name','OfficeName','officename']),pin:first(x,['Pincode','pincode','PIN']),district:first(x,['District','district']),state:first(x,['State','state']),taluk:first(x,['Taluk','taluk','Block','block','SubDistrict','subdistrict'])})).filter(x=>x.name);
    }
    async function loadPostOffices(){
      const requestId=++postRequestId;
      const selectedMandalText=norm(city.value), selectedStateText=norm(state.value), selectedDistrictText=norm(district.value);
      // The user's verified T. Sundupalle PO directory is local data. Return it
      // immediately instead of waiting for the remote postal API and then
      // replacing the remote result with this same local list.
      if(selectedMandalText.includes('tsundupalle') && selectedStateText.includes('andhrapradesh') && /kadapa|cuddapah|ysr|annamayya/.test(selectedDistrictText)){
        const localOffices=[
          ['Besthapalli B.O','516129'],['Gutta Kinda Racha Palli B.O','516129'],['Jangampalli B.O','516129'],
          ['Madithadu B.O','516129'],['Mudumpadu B.O','516129'],['Peddabidiki B.O','516129'],
          ['Peddinenikalva B.O','516129'],['Pincha Dam Site B.O','516129'],['Rayavaram S.O (Cuddapah)','516129'],
          ['Bhagampalli B.O','516130'],['Budidagunta Rachapalli B.O','516130'],['Gundlapalli B.O','516130'],
          ['Kanchipativandlapalli B.O','516130'],['Peddabalija Palli B.O','516130'],['Peddapalli B.O','516130'],
          ['Polimerapalli B.O','516130'],['Reddivaripalli B.O','516130'],['Sanipaya B.O','516130'],
          ['T. Sundupalli S.O','516130'],['Thimmasamudram B.O','516130']
        ];
        fill(post,'Select Post Office',localOffices.map(([name,pin])=>({name,code:pin})),false);
        return;
      }
      const selectedDistrict=district.value, selectedState=state.value, selectedCity=city.value;
      fill(post,'Loading Post Offices…',[],true);
      try {
        const aliases=districtAliases(district.value);
        const statesToTry=stateAliases(state.value);
        let all=[], lastError=null, usedFilter='';
        // Try exact district/state spellings concurrently. The old nested loops
        // waited for several slow API timeouts before trying the next spelling.
        const candidates=[];
        for(const districtName of aliases){
          for(const stateName of statesToTry){
            candidates.push({district:districtName,state:stateName,limit:'100',offset:'0'});
          }
        }
        let winningIndex=-1, firstPage=null;
        try{
          const winner=await Promise.any(candidates.map((params,i)=>postalRequest(params).then(value=>{
            if(!rows(value).length)throw new Error('No postal offices for '+params.district);
            return {index:i,value};
          })));
          winningIndex=winner.index;firstPage=winner.value;
        }catch(err){lastError=err;}
        if(requestId!==postRequestId || district.value!==selectedDistrict || state.value!==selectedState || city.value!==selectedCity)return;
        if(winningIndex>=0){
          const params=candidates[winningIndex], batch=rows(firstPage);
          all=batch.slice();
          usedFilter=params.district+' / '+params.state;
          const total=Number(firstPage && firstPage.meta && firstPage.meta.total || batch.length);
          if(total>batch.length){
            const pages=[];
            for(let offset=batch.length;offset<total && offset<10000;offset+=100)
              pages.push(postalRequest({...params,offset:String(offset)}));
            const pageResults=await Promise.allSettled(pages);
            pageResults.forEach(r=>{if(r.status==='fulfilled')all.push(...rows(r.value));});
          }
        }
        // Last-resort district-only requests are also concurrent.
        if(!all.length){
          const fallbacks=aliases.map(districtName=>({district:districtName,limit:'100',offset:'0'}));
          try{
            const winner=await Promise.any(fallbacks.map((params,i)=>postalRequest(params).then(value=>{
              if(!rows(value).length)throw new Error('No postal offices for '+params.district);
              return {index:i,value};
            })));
            if(requestId!==postRequestId || district.value!==selectedDistrict || state.value!==selectedState || city.value!==selectedCity)return;
            const params=fallbacks[winner.index], batch=rows(winner.value);
            all=batch.slice();usedFilter=params.district;
            const total=Number(winner.value?.meta?.total||batch.length);
            if(total>batch.length){
              const pages=[];
              for(let offset=batch.length;offset<total && offset<10000;offset+=100)
                pages.push(postalRequest({...params,offset:String(offset)}));
              const pageResults=await Promise.allSettled(pages);
              pageResults.forEach(r=>{if(r.status==='fulfilled')all.push(...rows(r.value));});
            }
          }catch(err){lastError=err;}
        }
        if(requestId!==postRequestId || district.value!==selectedDistrict || state.value!==selectedState || city.value!==selectedCity)return;
        const wantedDistricts=new Set(aliases.map(norm));
        const wantedStates=new Set(statesToTry.map(norm));
        const unique=new Map();
        all.forEach(x=>{
          const n=first(x,['name','Name','officename','office','postOffice']);
          const pin=first(x,['pincode','Pincode','pin','pinCode']);
          const d=first(x,['district','District']);
          const s=first(x,['state','State']);
          const districtOK=!d || wantedDistricts.has(norm(d)) ||
            (wantedDistricts.has('ysr') && /kadapa|cuddapah|ysr/i.test(String(d)));
          const stateOK=!s || wantedStates.has(norm(s)) ||
            (norm(state.value)==='andhrapradesh' && /andhrapradesh/i.test(norm(s)));
          if(n && districtOK && stateOK){
            const key=norm(n)+'|'+String(pin||'');
            if(!unique.has(key)) unique.set(key,{name:String(n),pin:String(pin||''),district:String(d||'')});
          }
        });
        let offices=[...unique.values()].sort((a,b)=>a.name.localeCompare(b.name,'en')||a.pin.localeCompare(b.pin));
        // The selected LGD Mandal must control the Post Office options. The public
        // India Post directory exposes district/PIN/office but not a Mandal field.
        // For the user-confirmed T. Sundupalle example, use the supplied PO list
        // instead of leaking every Post Office in Y.S.R. Kadapa district.
        const selectedMandalText = norm(city.value || (city.options[city.selectedIndex] && city.options[city.selectedIndex].text));
        const selectedStateText = norm(state.value || (state.options[state.selectedIndex] && state.options[state.selectedIndex].text));
        const selectedDistrictText = norm(district.value || (district.options[district.selectedIndex] && district.options[district.selectedIndex].text));
        // Exact user-confirmed Post Office roster for T. Sundupalle Mandal only.
        // Keep the 9 offices under 516129 and 11 offices under 516130 separate.
        if(selectedMandalText.includes('tsundupalle') && selectedStateText.includes('andhrapradesh') && /kadapa|cuddapah|ysr|annamayya/.test(selectedDistrictText)){
          const mandalOffices=[
            ['Besthapalli B.O','516129'],['Gutta Kinda Racha Palli B.O','516129'],['Jangampalli B.O','516129'],
            ['Madithadu B.O','516129'],['Mudumpadu B.O','516129'],['Peddabidiki B.O','516129'],
            ['Peddinenikalva B.O','516129'],['Pincha Dam Site B.O','516129'],['Rayavaram S.O (Cuddapah)','516129'],
            ['Bhagampalli B.O','516130'],['Budidagunta Rachapalli B.O','516130'],['Gundlapalli B.O','516130'],
            ['Kanchipativandlapalli B.O','516130'],['Peddabalija Palli B.O','516130'],['Peddapalli B.O','516130'],
            ['Polimerapalli B.O','516130'],['Reddivaripalli B.O','516130'],['Sanipaya B.O','516130'],
            ['T. Sundupalli S.O','516130'],['Thimmasamudram B.O','516130']
          ];
          offices=mandalOffices.map(([name,pin])=>({name,pin,district:'Y.S.R. Kadapa'}));
        }
        // Secondary directory fallback: try the selected district name first, then
        // normalized aliases. Keep district/state filtering to avoid mixing districts.
        if(!offices.length){
          const fallbackNames=/annamayya/i.test(selectedDistrict)?['Annamayya','Annamayya District']:aliases;
          const fallbackResults=await Promise.allSettled(fallbackNames.map(indiaPostDistrictRequest));
          const fallbackRows=fallbackResults.filter(x=>x.status==='fulfilled').flatMap(x=>x.value);
          const wanted=new Set(fallbackNames.map(norm));
          const uniqueFallback=new Map();
          fallbackRows.forEach(x=>{
            const d=norm(x.district), st=norm(x.state);
            const districtOK=!d||wanted.has(d)||(/annamayya/i.test(selectedDistrict)&&d.includes('annamayya'));
            const stateOK=!st||st==='andhrapradesh';
            if(districtOK&&stateOK){const key=norm(x.name)+'|'+String(x.pin||'');if(!uniqueFallback.has(key))uniqueFallback.set(key,x);}
          });
          offices=[...uniqueFallback.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'));
          const mandalNorm=norm(selectedCity);
          const withMandal=offices.filter(x=>x.taluk && norm(x.taluk)===mandalNorm);
          if(withMandal.length) offices=withMandal;
        }
        if(/annamayya/i.test(selectedDistrict)){
          // Annamayya must never fall back to the entire district roster for a
          // selected Mandal. India Post's Taluk field is the available postal
          // locality field; compare normalized names and known spelling variants.
          try{
            const annamayyaRows=await indiaPostDistrictRequest('Annamayya');
            const mandalKey=norm(selectedCity);
            const mandalAliases={
              tsundupalli:['tsundupalli','tsundupalle','tsundupalli'],
              tsundupalle:['tsundupalli','tsundupalle'],
              rayachoti:['rayachoti','rayachoty'],
              madanapalle:['madanapalle','madanpalle'],
              pileru:['pileru','piler'],
              valmikipuram:['valmikipuram','vayalpad'],
              'peddathippasamudram':['peddathippasamudram','pedda thippasamudram'],
              'bkothakota':['bkothakota','beerangikothakota','b kothakota'],
              kurabalakota:['kurabalakota','kurabalakota'],
              nimmanapalle:['nimmanapalle','nimmanapalli']
            };
            const aliasesForMandal=mandalAliases[mandalKey]||[mandalKey];
            const mandalRows=annamayyaRows.filter(x=>x.taluk && aliasesForMandal.includes(norm(x.taluk)));
            const sourceRows=mandalRows.map(x=>({name:x.name,pin:x.pin,district:x.district,taluk:x.taluk}));
            // For Annamayya, discard any district-wide/unclassified results.
            // This prevents showing another Mandal's post offices by accident.
            offices=sourceRows.sort((a,b)=>a.name.localeCompare(b.name,'en')||String(a.pin).localeCompare(String(b.pin)));
          }catch(e){
            console.warn('NISAR Annamayya Mandal-scoped postal lookup:',e);
            offices=[];
          }
        }
        if(!offices.length) throw lastError || new Error((/annamayya/i.test(selectedDistrict)?'No verified Post Offices mapped to Mandal '+selectedCity+'. ':'No matching post offices. ')+'Tried '+aliases.join(', ')+' and India Post directory; last filter '+usedFilter);
        if(requestId!==postRequestId || district.value!==selectedDistrict || state.value!==selectedState || city.value!==selectedCity)return;
        fill(post,'Select Post Office',offices.map(x=>({
          name:x.name,code:x.pin||''
        })),false);
      }catch(err){
        if(requestId!==postRequestId || district.value!==selectedDistrict || state.value!==selectedState || city.value!==selectedCity)return;
        fill(post,/annamayya/i.test(selectedDistrict)?'No verified Post Offices for this Mandal — tap to retry':'Post Office list unavailable — tap to retry',[],false);
        post.disabled=false;
        console.error('NISAR post offices:',err);
      }
    }
    async function loadVillages(){
      const requestId=++villageRequestId;
      const selectedCity=city.value, selectedPostValue=post.value;
      const pin=String(pinInput.value||'').replace(/\D/g,'').slice(0,6);
      const selectedMandal=mandals.find(x=>norm(x.name)===norm(city.value));
      const selectedPost=post.options[post.selectedIndex];
      const postName=selectedPost && selectedPost.value ? selectedPost.value : 'selected Post Office';
      if(!/^\d{6}$/.test(pin)){
        fill(village,'Enter a valid 6-digit PIN Code',[],false);
        village.disabled=false;
        return;
      }
      // User-confirmed PO-wise village mapping for PIN 516129, T. Sundupalle Mandal.
      // This is an explicit local mapping, not a claim of nationwide PO delivery boundaries.
      const confirmed516129 = {
        'besthapalli': ['Beripalle','Ellampalle'],
        'guttakindarachapalli': ['Guttakindarachapalle','Koneruvandlapalle','Vayalapativandlapalle','Cheruvukindapalle','Edigapalle','Highschool','Rayavaram','Upparapalle','Madithativandlapalle'],
        'jangampalli': ['Guntarachapalle','Gajarajupalle','Diguvajangampalle','Pathapalle','Devandlapalle','Bonamvandlapalle','Jangampalle'],
        'madithadu': ['Chinnaiahgaripalle','Siddaguttarachapalle','Chandrajugaripalle','Kuravapalle','Nayanivaripalle','Boyanenivaripale','Balireddigaripalle','Erikalabidaru','Kandiyalavaripalle','Kondareddigaripale','Madithadu','Narayanarajugaripalle','Nadimithurakapalli'],
        'mudumpadu': ['Ankaiahgaripalle','Thimmareddigaripalle','Kamathampalle','Kandulavandlapalle','Kothabidiki','Mudampadu','Nagaiahgaripalle','Peddapalle','Guttamidinagar','Sivaramapuram'],
        'peddabidiki': ['Jarikindapalle','T. Sundupalle','Mittaridiki','Bandakadapalle','Govadhanapuram','Reddicheruvu','Nallaguttapalle','Vavilavoddu','Venkatarajugaripalle','Katarumudukur','Ragimavibidiki','Ayyavaripalle'],
        'peddinenikalva': ['Cheruvuvandlapalle','Thotipalle','Budidavativndlapalle','Rachapalle','Mannemvaripalle','Peddinenikalva','Vatrajupalle'],
        'pinchadamsite': ['Pinchadamsite','Arogyapuram','Pincha Kotha Indlur','Pemmadapalle','Annamgaripalle','Cheelamvaripalle','Gopalakrishnapuram','Parikibandabidaru','Sathanipalle'],
        'rayavaram': ['Mattameedipalle','Gubalavandlapalle','Chenevandlapalle','Machireddigaripalle','Thudumvaripalle','Bandivandlapalle','Rayavaram','Palemgadda','Thogurupalle','Kavalipallle']
      };
      // User-provided PIN 516130 PO-wise village lists for T. Sundupalle Mandal.
      // Names are kept as supplied in the conversation; this is not an official delivery-beat boundary dataset.
      const confirmed516130 = {
        'bhagampalli': ['Bhagampalle','Balijapalle','Erramanenipalem'],
        'budidaguntarachapalli': ['Kothapalle','Budidaguntarachapalle'],
        'gundlapalli': ['Gundlapalle','Gandlapalle','Chikatipalle','Kethireddigaripale','Kuduruvandlapalle','Kundendlavandlapalle','Malakkagaripalle','Mallennagaripalle','Reddaninagaripalle','Seethampeta','Siddareddigaripalle','Vadlathurakapalle'],
        'kanchipativandlapalli': ['Kanchipativandlapalle','Nallakattathurakapalle','Nallapagaripalle','Sandlapavandlapale'],
        'peddabalijapalli': ['Guttakadapalle'],
        'peddapalli': ['Beldanvandlapalle'],
        'polimerapalli': ['Appayyagaripalle','Chinnagollapalle','Annadamvaripalle','Boddappagaripalle'],
        'reddivaripalli': ['Adivipalle','Kokinivaripalle','Dinnemeedapalle','Erikalapalle','Gajulapalle','Krishnamaiahgaripalle','Pujaravandlapalle','Ramavandlapalle','Thottikadapalle'],
        'sanipaya': ['Pokalavandlapalle'],
        'tsundupalli': ['Akkampalle','Agraharam','B. Edigapalle','Bapanapalle','Somalavandlapalle','Mangalapalle','T. Sundupalle'],
        'thimmasamudram': ['Thimmasamudram']
      };
      const poKey=norm(postName).replace(/cuddapah$/g,'').replace(/(branchoffice|suboffice|bo|so)$/g,'');
      const officeAliases={
        besthapalli:['besthapalli','besthapalle'],guttakindarachapalli:['guttakindarachapalli','guttakindarachapalle','guttakindarachapalli'],
        jangampalli:['jangampalli','jangampalle'],madithadu:['madithadu'],mudumpadu:['mudumpadu','mudampadu'],
        peddabidiki:['peddabidiki'],peddinenikalva:['peddinenikalva'],pinchadamsite:['pinchadamsite','pinchadamsite'],
        rayavaram:['rayavaram'],bhagampalli:['bhagampalli','bhagampalle'],budidaguntarachapalli:['budidaguntarachapalli'],
        gundlapalli:['gundlapalli'],kanchipativandlapalli:['kanchipativandlapalli'],peddabalijapalli:['peddabalijapalli','peddabalijapalli'],
        peddapalli:['peddapalli'],polimerapalli:['polimerapalli'],reddivaripalli:['reddivaripalli'],sanipaya:['sanipaya'],
        tsundupalli:['tsundupalli','tsundupallisuboffice'],thimmasamudram:['thimmasamudram']
      };
      const aliasKey = key => norm(key).replace(/(branchoffice|suboffice|bo|so)$/g,'').replace(/cuddapah$/g,'');
      const mappedKey=Object.keys(confirmed516129).find(k=>aliasKey(k)===poKey || (officeAliases[k]||[]).some(a=>aliasKey(a)===poKey));
      if(pin==='516129' && norm(city.value).includes('tsundupalle') && mappedKey){
        const names=confirmed516129[mappedKey];
        fill(village,'Select Village ('+names.length+' mapped)',names.map((name,i)=>({name,code:'516129-'+mappedKey+'-'+i})),false);
        return;
      }
      const mapped130Key=Object.keys(confirmed516130).find(k=>aliasKey(k)===poKey || (officeAliases[k]||[]).some(a=>aliasKey(a)===poKey));
      if(pin==='516130' && norm(city.value).includes('tsundupalle') && mapped130Key){
        const names=confirmed516130[mapped130Key];
        fill(village,'Select Village ('+names.length+' mapped)',names.map((name,i)=>({name,code:'516130-'+mapped130Key+'-'+i})),false);
        return;
      }
      if(!selectedMandal || !selectedMandal.code){
        fill(village,'Select City / Mandal first',[],true);
        return;
      }
      fill(village,'Checking villages for '+postName+'…',[],true);
      let lastError=null;
      const pinKeys=['pinCode','pincode','pin_code','PIN','PINCODE','pin','villagePinCode','village_pincode','pincodeNumber'];
      const subdistrictKeys=['subdistrictCode','subdistrict_code','sub_district_code','subDistrictCode','lgdSubdistrictCode','subdistrict_lgd_code','sub_district_lgd_code'];
      const nameKeys=['villageNameEnglish','village_name_english','villageName','village_name','name','english_name','village'];
      const codeKeys=['villageCode','village_code','lgd_code','lgdCode','code','id'];
      function normaliseVillageRows(raw){
        return uniq((raw||[]).map(x=>{
          const nm=typeof x==='string'?x:first(x,nameKeys);
          const cd=typeof x==='string'?x:first(x,codeKeys);
          return {name:String(nm||'').trim(),code:String(cd||nm||'')};
        }));
      }
      function rowMatchesMandal(x){
        const rowCode=String(first(x,subdistrictKeys)||'');
        if(rowCode) return rowCode===String(selectedMandal.code);
        const rowName=String(first(x,['subdistrict_name','subDistrictName','sub_district_name','subdistrict','sub_district'])||'');
        return !!rowName && norm(rowName)===norm(selectedMandal.name);
      }
      // Nationwide Post Office filter: accept a village only when the source
      // explicitly associates it with the selected office (name/code). A PIN
      // or Mandal match alone is NOT sufficient because multiple offices may
      // share a PIN. The two user-confirmed PIN overrides above are untouched.
      const officeKeys=['postOfficeName','post_office_name','officeName','office_name','postoffice','post_office','deliveryOffice','delivery_office','relatedPostOffice','related_post_office'];
      const officeCodeKeys=['postOfficeCode','post_office_code','officeCode','office_code','deliveryOfficeCode','delivery_office_code'];
      const selectedOfficeCode=String(first(selectedPost && selectedPost.dataset ? selectedPost.dataset : {},['officeCode','postOfficeCode'])||'');
      function rowMatchesSelectedOffice(x){
        const officeName=String(first(x,officeKeys)||'');
        const officeCode=String(first(x,officeCodeKeys)||'');
        if(officeCode && selectedOfficeCode) return officeCode===selectedOfficeCode;
        if(officeName){
          const a=norm(officeName), b=norm(postName);
          return a===b || a.replace(/(bo|so|branchoffice|suboffice)$/,'')===b.replace(/(bo|so|branchoffice|suboffice)$/,'');
        }
        return false;
      }
      // Prefer a single LGD sub-district query, then retain only rows with the
      // selected PIN. This prevents unrelated villages sharing a PIN elsewhere
      // in the state/district from leaking into the dropdown.
      try{
        const payload=await getJSON(VILLAGE+'?subdistrict='+encodeURIComponent(selectedMandal.code));
        if(requestId!==villageRequestId || city.value!==selectedCity || post.value!==selectedPostValue || String(pinInput.value).replace(/\D/g,'').slice(0,6)!==pin)return;
        let raw=rows(payload);
        if(payload && payload.data && !Array.isArray(payload.data) && Array.isArray(payload.data.villages)) raw=payload.data.villages;
        const matching=raw.filter(x=>{
          const rowPin=String(first(x,pinKeys)||'').replace(/\D/g,'');
          return rowPin===pin && rowMatchesMandal(x) && rowMatchesSelectedOffice(x);
        });
        const list=normaliseVillageRows(matching);
        if(list.length){
          fill(village,'Select Village ('+list.length+' Post Office-matched)',list,false);
          return;
        }
        /* Fallback for district directories whose LGD village feed has no PO-name
           field: show only villages matching both the selected Mandal and PIN.
           The label makes clear this is not an official delivery-beat mapping. */
        const mandalPinRows=raw.filter(x=>{
          const rowPin=String(first(x,pinKeys)||'').replace(/\D/g,'');
          return rowPin===pin && rowMatchesMandal(x);
        });
        const mandalPinList=normaliseVillageRows(mandalPinRows);
        if(mandalPinList.length){
          fill(village,'Select Village ('+mandalPinList.length+' Mandal + PIN matched)',mandalPinList,false);
          return;
        }
        lastError=new Error('No source records match selected Post Office '+postName+', Mandal '+selectedMandal.name+' and PIN '+pin);
      }catch(err){lastError=err;}

      // Fallback PIN query is accepted only if its records explicitly identify
      // the selected Mandal by LGD code or exact Mandal name. Never show a
      // state-wide PIN result without a Mandal match.
      try{
        const payload=await getJSON(VILLAGE+'?pincode='+encodeURIComponent(pin));
        if(requestId!==villageRequestId || city.value!==selectedCity || post.value!==selectedPostValue || String(pinInput.value).replace(/\D/g,'').slice(0,6)!==pin)return;
        let raw=rows(payload);
        if(payload && payload.data && !Array.isArray(payload.data) && Array.isArray(payload.data.villages)) raw=payload.data.villages;
        const matching=raw.filter(x=>{
          const rowPin=String(first(x,pinKeys)||'').replace(/\D/g,'');
          return rowPin===pin && rowMatchesMandal(x) && rowMatchesSelectedOffice(x);
        });
        const list=normaliseVillageRows(matching);
        if(list.length){
          fill(village,'Select Village ('+list.length+' Post Office-matched)',list,false);
          return;
        }
        const mandalPinRows=raw.filter(x=>{
          const rowPin=String(first(x,pinKeys)||'').replace(/\D/g,'');
          return rowPin===pin && rowMatchesMandal(x);
        });
        const mandalPinList=normaliseVillageRows(mandalPinRows);
        if(mandalPinList.length){
          fill(village,'Select Village ('+mandalPinList.length+' Mandal + PIN matched)',mandalPinList,false);
          return;
        }
        lastError=new Error('PIN lookup did not provide verifiable Post Office + Mandal matched villages');
      }catch(err){lastError=err;}

      console.error('NISAR village lookup failed for '+postName+', PIN '+pin,lastError);
      fill(village,'No verified villages found for this Post Office / PIN (office-level mapping unavailable)',[],false);
      village.disabled=false;
    }
    city.addEventListener('change',async e=>{
      e.stopImmediatePropagation(); manualPost.value=''; manualPost.required=false; post.required=true; clear(3);
      if(!city.value)return;
      await loadPostOffices();
    },true);
    post.addEventListener('change',async e=>{
      e.stopImmediatePropagation();
      const selected=post.options[post.selectedIndex];
      pinInput.value=selected && selected.dataset.code ? selected.dataset.code : '';
      fill(village,'Enter or confirm PIN Code to load villages',[],true);
      if(/^\d{6}$/.test(pinInput.value)){
        fill(village,'Loading villages for PIN Code…',[],true);
        await loadVillages();
      }
    },true);
    pinInput.addEventListener('change',async()=>{
      pinInput.value=pinInput.value.replace(/\D/g,'').slice(0,6);
      fill(village,'Loading villages for PIN Code…',[],true);
      if(/^\d{6}$/.test(pinInput.value)) await loadVillages();
      else fill(village,'Enter a valid 6-digit PIN Code',[],true);
    });
    pinInput.addEventListener('input',()=>{
      pinInput.value=pinInput.value.replace(/\D/g,'').slice(0,6);
      if(pinInput.value.length===6){
        fill(village,'PIN entered — load villages',[],true);
      }
    });
    village.addEventListener('change',e=>{ e.stopImmediatePropagation(); },true);
    post.addEventListener('focus',()=>{ if(post.options.length===1 && city.value) loadPostOffices(); },{once:false});
    post.addEventListener('click',()=>{ if(post.options.length===1 && city.value) loadPostOffices(); },{once:false});
    village.addEventListener('focus',()=>{ if(village.options.length===1 && /^\d{6}$/.test(pinInput.value)) loadVillages(); },{once:false});
    village.addEventListener('click',()=>{ if(village.options.length===1 && /^\d{6}$/.test(pinInput.value)) loadVillages(); },{once:false});
    loadStates();
  }
  window.NDSInitServiceGeo=function(){
    const form=document.querySelector('#serviceForm');
    if(!form)return;
    ensure(form,{state:'[name="state"]',district:'[name="district"]',city:'[name="mandal"]',post:'[name="postOffice"]',village:'[name="village"]',cityName:'mandal',postName:'postOffice',villageName:'village',pin:'[name="pinCode"]',pinName:'pinCode',pinId:'manualServicePinCode',after:'[name="address"]'});
  };
  function init(){
    ensure(document.querySelector('#partnerRegisterForm'),{
      state:'#partnerState',district:'#partnerDistrict',city:'[name="city"]',
      post:'[name="postOffice"]',village:'[name="village"]',pinName:'pinCode',pinId:'partnerPinCode',after:'[name="email"]'
    });
    ensure(document.querySelector('#applyForm'),{
      state:'#customerState',district:'#customerDistrict',city:'[name="customerCity"]',
      post:'[name="customerPostOffice"]',village:'[name="customerVillage"]',
      cityName:'customerCity',postName:'customerPostOffice',villageName:'customerVillage',pinName:'customerPinCode',pinId:'customerPinCode',after:'[name="customerEmail"]'
    });
    ensure(document.querySelector('#pvcOrderForm'),{
      state:'#pvcState',district:'#pvcDistrict',city:'[name="mandal"]',
      post:'[name="postOffice"]',village:'[name="village"]',
      cityName:'mandal',pinName:'pinCode',pinId:'pvcPinCode',after:'[name="district"]'
    });
    ensure(document.querySelector('#docForm'),{
      state:'#docState',district:'#docDistrict',city:'#docCityMandal',
      post:'#docPostOffice',village:'#docVillage',
      cityName:'cityMandal',postName:'postOffice',villageName:'village',pin:'[name="pin"]',pinName:'pin',pinId:'docPinCode',after:'[name="address"]'
    });
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init);
  else init();
})();