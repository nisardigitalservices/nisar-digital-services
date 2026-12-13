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
    const cityOld=form.querySelector(cfg.city);
    const postOld=form.querySelector(cfg.post);
    const villageOld=form.querySelector(cfg.village);
    const city=makeSelect(cityOld,form,cfg.cityName||'city',cfg.cityId||'ndsCityMandal','City / Mandal');
    const post=makeSelect(postOld,form,cfg.postName||'postOffice',cfg.postId||'ndsPostOffice','Post Office');
    const village=makeSelect(villageOld,form,cfg.villageName||'village',cfg.villageId||'ndsVillage','Village');
    const pinInput=makePinInput(post,form,cfg);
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
      } catch(e) {
        fill(state,'State list unavailable — retry',[],true);
        console.error('NISAR state directory:',e);
      }
    }
    state.addEventListener('change', async e=>{
      e.stopImmediatePropagation(); clear(1);
      if(!state.value)return;
      try {
        const selected=states.find(x=>norm(x.name)===norm(state.value));
        if(!selected) throw new Error('State LGD code not found');
        const p=await getJSON(LGD+'/districts?state='+encodeURIComponent(selected.code));
        districts=uniq(rows(p));
        if(!districts.length) throw new Error('District list empty');
        fill(district,'Select District',districts,false);
      } catch(err) { fill(district,'District list unavailable — retry',[],true); console.error('NISAR districts:',err); }
    },true);
    district.addEventListener('change',async e=>{
      e.stopImmediatePropagation(); clear(2);
      if(!district.value)return;
      try {
        const selected=districts.find(x=>norm(x.name)===norm(district.value));
        if(!selected) throw new Error('District LGD code not found');
        const p=await getJSON(LGD+'/subdistricts?district='+encodeURIComponent(selected.code));
        mandals=uniq(rows(p));
        if(!mandals.length) throw new Error('City / Mandal list empty');
        fill(city,'Select City / Mandal',mandals,false);
      } catch(err) { fill(city,'City / Mandal list unavailable — retry',[],true); console.error('NISAR mandals:',err); }
    },true);
    function districtAliases(value){
      const base=String(value||'').trim();
      const candidates=[base,
        base.replace(/\s+Kadapa$/i,'').trim(),
        base.replace(/\s+District$/i,'').trim(),
        base.replace(/\s+\(.*?\)$/,'').trim(),
        base.replace(/[.,]/g,'').replace(/\s+/g,' ').trim()];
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
    }
    async function loadPostOffices(){
      try {
        const aliases=districtAliases(district.value);
        const statesToTry=stateAliases(state.value);
        let all=[], lastError=null, usedFilter='';
        // The API's documented district filter is an exact match. Try postal-directory
        // spellings and both state name/code forms; paginate every successful match.
        for(const districtName of aliases){
          for(const stateName of statesToTry){
            try{
              const firstPage=await postalRequest({district:districtName,state:stateName,limit:'100',offset:'0'});
              let batch=rows(firstPage);
              if(!batch.length) continue;
              let combined=batch.slice();
              const total=Number(firstPage && firstPage.meta && firstPage.meta.total || batch.length);
              for(let offset=batch.length;offset<total && offset<10000;offset+=100){
                const page=await postalRequest({district:districtName,state:stateName,limit:'100',offset:String(offset)});
                const next=rows(page);
                if(!next.length) break;
                combined.push(...next);
              }
              all=combined;
              usedFilter=districtName+' / '+stateName;
              break;
            }catch(err){lastError=err;}
          }
          if(all.length) break;
        }
        // Last-resort: query the selected district without a state filter. This handles
        // source records where the postal state label differs from the LGD label.
        if(!all.length){
          for(const districtName of aliases){
            try{
              const firstPage=await postalRequest({district:districtName,limit:'100',offset:'0'});
              const batch=rows(firstPage);
              if(!batch.length) continue;
              let combined=batch.slice();
              const total=Number(firstPage && firstPage.meta && firstPage.meta.total || batch.length);
              for(let offset=batch.length;offset<total && offset<10000;offset+=100){
                const page=await postalRequest({district:districtName,limit:'100',offset:String(offset)});
                const next=rows(page);
                if(!next.length) break;
                combined.push(...next);
              }
              all=combined;
              usedFilter=districtName;
              break;
            }catch(err){lastError=err;}
          }
        }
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
        const offices=[...unique.values()].sort((a,b)=>a.name.localeCompare(b.name,'en')||a.pin.localeCompare(b.pin));
        if(!offices.length) throw lastError || new Error('No matching post offices. Tried '+aliases.join(', ')+'; last filter '+usedFilter);
        fill(post,'Select Post Office',offices.map(x=>({
          name:x.name,code:x.pin||''
        })),false);
      }catch(err){
        fill(post,'Post Office list unavailable — tap to retry',[],false);
        post.disabled=false;
        console.error('NISAR post offices:',err);
      }
    }
    async function loadVillages(){
      const pin=String(pinInput.value||'').replace(/\D/g,'').slice(0,6);
      const selectedMandal=mandals.find(x=>norm(x.name)===norm(city.value));
      const selectedPost=post.options[post.selectedIndex];
      const postName=selectedPost && selectedPost.value ? selectedPost.value : '';
      if(!/^\d{6}$/.test(pin)){
        fill(village,'Enter a valid 6-digit PIN Code',[],false);
        village.disabled=false;
        return;
      }
      if(!postName){
        fill(village,'Select Post Office first',[],true);
        return;
      }
      if(!selectedMandal || !selectedMandal.code){
        fill(village,'Select City / Mandal first',[],true);
        return;
      }
      fill(village,'Finding villages assigned to '+postName+'…',[],true);
      let lastError=null;
      const pinKeys=['pinCode','pincode','pin_code','PIN','PINCODE','pin','villagePinCode','village_pincode','pincodeNumber'];
      const officeKeys=[
        'postOfficeName','post_office_name','postOffice','post_office','postoffice',
        'officeName','office_name','officename','poName','po_name','deliveryPostOffice',
        'delivery_post_office','branchPostOffice','branch_post_office','postalOfficeName'
      ];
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
      function officeMatches(row){
        const rowOffice=String(first(row,officeKeys)||'').trim();
        // Strict association: a shared PIN alone is not enough to identify
        // which Branch/Sub Post Office serves a village.
        return !!rowOffice && norm(rowOffice)===norm(postName);
      }
      function validRow(row){
        const rowPin=String(first(row,pinKeys)||'').replace(/\D/g,'');
        if(rowPin && rowPin!==pin) return false;
        const rowSub=String(first(row,subdistrictKeys)||'');
        if(rowSub && rowSub!==String(selectedMandal.code)) return false;
        return officeMatches(row);
      }
      async function extract(payload){
        let raw=rows(payload);
        if(payload && payload.data && !Array.isArray(payload.data) && Array.isArray(payload.data.villages)) raw=payload.data.villages;
        return normaliseVillageRows(raw.filter(validRow));
      }
      // Query by selected PIN, but only accept records that explicitly identify
      // the selected Post Office. Other offices sharing the same PIN are excluded.
      try{
        const payload=await getJSON(VILLAGE+'?pincode='+encodeURIComponent(pin));
        const list=await extract(payload);
        if(list.length){
          fill(village,'Select Village ('+list.length+' for '+postName+')',list,false);
          return;
        }
        lastError=new Error('The village source returned no records explicitly mapped to '+postName);
      }catch(err){lastError=err;}
      // Some datasets expose office-name filters directly.
      try{
        const payload=await getJSON(VILLAGE+'?postoffice='+encodeURIComponent(postName)+'&pincode='+encodeURIComponent(pin));
        const list=await extract(payload);
        if(list.length){
          fill(village,'Select Village ('+list.length+' for '+postName+')',list,false);
          return;
        }
        lastError=new Error('No exact Post Office-to-Village mapping for '+postName);
      }catch(err){lastError=err;}
      console.warn('NISAR exact Post Office village mapping unavailable:',postName,pin,lastError);
      fill(village,'Exact village mapping unavailable for '+postName+' — refusing to show other offices’ villages',[],false);
      village.disabled=false;
    }
    city.addEventListener('change',async e=>{
      e.stopImmediatePropagation(); clear(3);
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