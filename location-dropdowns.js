/* NISAR DIGITAL SERVICES: nationwide cascading address selector.
   Administrative hierarchy: LGD mirror; village names: LGD village dataset;
   post offices: India Post PIN directory interface. */
(function () {
  'use strict';
  const LGD = 'https://india-lgd-index-api.vercel.app/v1';
  const INDIA_API = 'https://api.dharun.dev/v1';
  const VILLAGE = INDIA_API + '/lgd/villages?subdistrict=';
  const POST = INDIA_API + '/pincode';
  const cache = new Map();
  const norm = v => String(v || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const first = (o, keys) => {
    for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
    return '';
  };
  const NAME_KEYS = ['name','name_english','english_name','stateName','state_name','districtName',
    'district_name','subdistrict_name','sub_district_name','village_name','title'];
  const CODE_KEYS = ['lgd_code','lgdCode','code','state_code','district_code','subdistrict_code',
    'sub_district_code','village_code','id'];
  async function getJSON(url) {
    if (cache.has(url)) return cache.get(url);
    const promise = fetch(url, { mode:'cors', cache:'force-cache' }).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).catch(e => { cache.delete(url); throw e; });
    cache.set(url, promise);
    return promise;
  }
  function rows(payload) {
    if (Array.isArray(payload)) return payload;
    for (const k of ['data','states','districts','subdistricts','sub_districts','villages','items','results','PostOffice']) {
      if (Array.isArray(payload && payload[k])) return payload[k];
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
    const labels=[state,district,city,post,village].map(x=>x.closest('label')).filter(Boolean);
    if(labels.length===5){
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
      if(level<=3) { fill(post,'Select City / Mandal first',[],true); fill(village,'Select City / Mandal first',[],true); }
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
    async function loadPostOffices(){
      try {
        const all=[]; let offset=0, total=Infinity;
        while(offset<total && offset<5000){
          const url=POST+'?'+new URLSearchParams({district:district.value,state:state.value,limit:'100',offset:String(offset)});
          const payload=await getJSON(url);
          const batch=rows(payload);
          if(!batch.length) break;
          batch.forEach(x=>{ const n=first(x,['name','Name','office','postOffice']); const pin=first(x,['pincode','Pincode','pin']); if(n) all.push({name:String(n),code:String(pin||n)}); });
          total=Number(payload && payload.meta && payload.meta.total || (offset+batch.length));
          offset+=batch.length;
          if(batch.length<100) break;
        }
        const offices=uniq(all);
        if(!offices.length) throw new Error('No post office records for selected district/state');
        fill(post,'Select Post Office',offices,false);
      } catch(err) {
        fill(post,'Post Office list unavailable — tap to retry',[],false);
        post.disabled=false;
        console.error('NISAR post offices:',err);
      }
    }
    async function loadVillages(){
      try {
        const selected=mandals.find(x=>norm(x.name)===norm(city.value));
        if(!selected) throw new Error('Mandal LGD code not found');
        const payload=await getJSON(VILLAGE+encodeURIComponent(selected.code));
        const villageRows=rows(payload);
        const villages=uniq(villageRows.map(x=>({name:nameOf(x),code:codeOf(x)||nameOf(x)})));
        if(!villages.length) throw new Error('Village list empty for selected Mandal');
        fill(village,'Select Village',villages,false);
      } catch(err) {
        fill(village,'Village list unavailable — tap to retry',[],false);
        village.disabled=false;
        console.error('NISAR villages:',err);
      }
    }
    city.addEventListener('change',async e=>{
      e.stopImmediatePropagation(); clear(3);
      if(!city.value)return;
      await Promise.all([loadPostOffices(),loadVillages()]);
    },true);
    post.addEventListener('change',e=>{ e.stopImmediatePropagation(); },true);
    village.addEventListener('change',e=>{ e.stopImmediatePropagation(); },true);
    post.addEventListener('focus',()=>{ if(post.options.length===1 && city.value) loadPostOffices(); },{once:false});
    village.addEventListener('focus',()=>{ if(village.options.length===1 && city.value) loadVillages(); },{once:false});
    loadStates();
  }
  function init(){
    ensure(document.querySelector('#partnerRegisterForm'),{
      state:'#partnerState',district:'#partnerDistrict',city:'[name="city"]',
      post:'[name="postOffice"]',village:'[name="village"]',after:'[name="email"]'
    });
    ensure(document.querySelector('#applyForm'),{
      state:'#customerState',district:'#customerDistrict',city:'[name="customerCity"]',
      post:'[name="customerPostOffice"]',village:'[name="customerVillage"]',
      cityName:'customerCity',postName:'customerPostOffice',villageName:'customerVillage',after:'[name="customerEmail"]'
    });
    ensure(document.querySelector('#pvcOrderForm'),{
      state:'#pvcState',district:'#pvcDistrict',city:'[name="mandal"]',
      post:'[name="postOffice"]',village:'[name="village"]',
      cityName:'mandal',after:'[name="district"]'
    });
    ensure(document.querySelector('#docForm'),{
      state:'#docState',district:'#docDistrict',city:'#docCityMandal',
      post:'#docPostOffice',village:'#docVillage',
      cityName:'cityMandal',postName:'postOffice',villageName:'village',after:'[name="address"]'
    });
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init);
  else init();
})();