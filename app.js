const API_BASE='https://nisar-digital-services-api.onrender.com';
const states=['All India','Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chhattisgarh','Goa','Gujarat','Haryana','Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal','Andaman and Nicobar Islands','Chandigarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Jammu and Kashmir','Ladakh','Lakshadweep','Puducherry'];
const DISTRICT_DATA_URL='https://raw.githubusercontent.com/CodingMation/indian-states-districts/main/data/india_states_districts.min.json';
let districtDataset=null, districtDatasetPromise=null;
const normalizeGeoName=v=>String(v||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/&/g,'and').replace(/[^a-z0-9]/g,'');
function districtNamesForState(state){
 if(!districtDataset||!state)return [];
 const target=normalizeGeoName(state), aliases={andamanandnicobarislands:['andamanandnicobar','andamanandnicobarislands'],dadraandnagarhavelianddamananddiu:['dadranagarhaveli','dadranagarhavelianddamananddiu'],delhi:['nctofdelhi','delhi'],jammuandkashmir:['jammuandkashmir','jandk'],puducherry:['pondicherry','puducherry']};
 const keys=[target,...(aliases[target]||[])]; let found=[];
 const getName=o=>typeof o==='string'?o:(o&&typeof o==='object'?(o.name||o.state||o.stateName||o.district||o.districtName||o.en||o.english||''):'');
 const getList=o=>{if(!o||typeof o!=='object')return null;for(const k of ['districts','district','children','items','data'])if(Array.isArray(o[k]))return o[k];return null;};
 const visit=(node)=>{if(!node)return;if(Array.isArray(node)){node.forEach(visit);return;}if(typeof node!=='object')return;
  const nm=normalizeGeoName(node.name||node.state||node.stateName||node.state_name||''); const list=getList(node);
  if(keys.includes(nm)&&list){found=list.map(getName).filter(Boolean);return;}
  for(const [k,v] of Object.entries(node)){if(typeof v==='object')visit(v);}
 };
 visit(districtDataset);
 if(!found.length&&Array.isArray(districtDataset)){
  found=districtDataset.filter(x=>keys.includes(normalizeGeoName(x.state||x.stateName||x.state_name||x.parent?.name))).map(getName).filter(Boolean);
 }
 return [...new Set(found)].sort((a,b)=>a.localeCompare(b,'en'));
}
async function loadDistrictDataset(){
 if(districtDataset)return districtDataset;
 if(!districtDatasetPromise)districtDatasetPromise=fetch(DISTRICT_DATA_URL,{cache:'force-cache'}).then(r=>{if(!r.ok)throw Error('District list could not be loaded');return r.json();}).then(d=>(districtDataset=d,d)).catch(e=>{districtDatasetPromise=null;console.warn('NISAR district data:',e.message);throw e;});
 return districtDatasetPromise;
}
async function populateDistrictSelect(selectId,stateValue){
 const select=$(selectId);if(!select)return;select.replaceChildren(new Option(stateValue?'Loading districts…':'Select state first',''));select.disabled=true;
 if(!stateValue)return;
 try{await loadDistrictDataset();const names=districtNamesForState(stateValue);select.replaceChildren(new Option(names.length?'Select district':'District list unavailable',''));names.forEach(n=>select.add(new Option(n,n)));select.disabled=!names.length;if(!names.length)select.title='Please retry after refreshing the page.';}
 catch{select.replaceChildren(new Option('Could not load districts — retry',''));select.disabled=true;}
}

const $=id=>document.getElementById(id); const api=p=>API_BASE+p;
let token='', partner=null, all=[], active='All';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function setMsg(id,msg){if($(id))$(id).textContent=msg;}
function headers(){return {'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})};}
async function request(path,opts={}){const r=await fetch(api(path),{...opts,headers:{...headers(),...(opts.headers||{})}});const d=await r.json().catch(()=>({message:'Invalid server response'}));if(!r.ok)throw Error(d.message||'Request failed');return d;}
function showGate(){ $('servicesPanel')?.setAttribute('hidden',''); $('partnerGate')?.removeAttribute('hidden'); $('headerLogout')?.setAttribute('hidden',''); $('headerPartnerLogin')?.removeAttribute('hidden'); }
const partnerAwarenessSlides=[
 {image:'partner-fraud-slide-1.png',title:'Never share OTP, password or PIN',description:'NISAR DIGITAL SERVICES will never ask you to share your OTP, password or PIN. Keep your account credentials private.'},
 {image:'partner-fraud-slide-2.png',title:'Pay only through verified channels',description:'Never send money to a personal number or an unknown account. Verify payment details through the official portal before paying.'},
 {image:'partner-fraud-slide-3.png',title:'Beware of fake calls and messages',description:'Do not trust callers or WhatsApp messages claiming to represent NISAR without verification. Never follow suspicious payment or login requests.'},
 {image:'partner-fraud-slide-4.png',title:'Verify website links before login',description:'Check the website address carefully before entering your Partner ID or password. Avoid unknown links and suspicious websites.'},
 {image:'partner-fraud-slide-5.png',title:'Protect customer documents and data',description:'Keep Aadhaar, PAN and other customer documents confidential. Share information only when required for the requested service.'},
 {image:'partner-fraud-slide-6.png',title:'Use only official support channels',description:'For help, use the support contact shown inside the official NISAR portal. Never share OTPs or passwords with anyone claiming to be support.'}
];
let partnerAwarenessIndex=0,partnerAwarenessTimer=null;
function renderPartnerAwareness(){const item=partnerAwarenessSlides[partnerAwarenessIndex],img=$('partnerAwarenessSlide'),title=$('partnerAwarenessTitle'),desc=$('partnerAwarenessDescription');if(img){img.onerror=()=>{if(!img.dataset.fallback){img.dataset.fallback='1';img.src=new URL('fraud-awareness.png',document.baseURI).href;}else{img.alt='Fraud awareness image unavailable — upload the six partner-fraud-slide PNG files to the website root.';}};img.dataset.fallback='';img.src=new URL(item.image+'?v=20261216',document.baseURI).href;img.alt='NISAR Digital Services fraud awareness: '+item.title;}if(title)title.textContent=item.title;if(desc)desc.textContent=item.description;document.querySelectorAll('.partner-awareness-dots span').forEach((dot,i)=>dot.classList.toggle('active',i===partnerAwarenessIndex));}
function showPartnerWelcome(){const d=$('partnerWelcomeDialog');if(!d||!$('partnerGate')||$('partnerGate').hidden)return;partnerAwarenessIndex=0;renderPartnerAwareness();try{if(!d.open)d.showModal();}catch{d.setAttribute('open','');}if(partnerAwarenessTimer)clearInterval(partnerAwarenessTimer);partnerAwarenessTimer=setInterval(()=>{partnerAwarenessIndex=(partnerAwarenessIndex+1)%partnerAwarenessSlides.length;renderPartnerAwareness();},2000);}
function closePartnerWelcome(){const d=$('partnerWelcomeDialog');if(partnerAwarenessTimer){clearInterval(partnerAwarenessTimer);partnerAwarenessTimer=null;}if(d?.open)d.close();}
function showDashboard(p){partner=p;$('partnerGate')?.setAttribute('hidden','');$('servicesPanel')?.removeAttribute('hidden');$('headerLogout')?.removeAttribute('hidden');$('headerPartnerLogin')?.setAttribute('hidden',''); if($('partnerWelcome'))$('partnerWelcome').textContent=`Welcome ${p.name} • ${p.role} ID: ${p.partnerId}`; const certButton=$('downloadDistributorCertificate');if(certButton){certButton.hidden=!(['Retailer','Distributor'].includes(p.role)&&p.partnerId);certButton.textContent='Download '+p.role+' ID Certificate';} if($('applyPartnerId'))$('applyPartnerId').value=p.partnerId||''; loadServices();loadWallet();}
function getOfficialServiceUrl(service){if(service&&/^https:\/\//i.test(String(service.officialUrl||'')))return service.officialUrl;const n=String(service?.name||service||'').toLowerCase();if(/uti.*pan|pan.*uti/.test(n))return 'https://www.pan.utiitsl.com/';if(/aadhaar|aadhar|uidai/.test(n))return 'https://myaadhaar.uidai.gov.in/';if(/\bpan\b|e-pan/.test(n))return 'https://tinpan.proteantech.in/services/pan/pan-index';if(/voter|epic/.test(n))return 'https://voters.eci.gov.in/';if(/passport/.test(n))return 'https://www.passportindia.gov.in/psp/';if(/driving licence|driving license|sarathi/.test(n))return 'https://sarathi.parivahan.gov.in/';if(/\brc\b|vehicle registration|parivahan/.test(n))return 'https://parivahan.gov.in/';if(/pm.?kisan/.test(n))return 'https://pmkisan.gov.in/';if(/ration|nfsa/.test(n))return 'https://nfsa.gov.in/';if(/ayushman/.test(n))return 'https://beneficiary.nha.gov.in/';return 'https://services.india.gov.in/';}
function animateWalletBalance(el,target){if(!el)return;const end=Math.max(0,Number(target)||0),duration=850,start=performance.now();el.textContent='₹0.00';function frame(now){const progress=Math.min(1,(now-start)/duration),eased=1-Math.pow(1-progress,3),value=end*eased;el.textContent='₹'+value.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});if(progress<1)requestAnimationFrame(frame);}requestAnimationFrame(frame);}
async function loadWallet(){const b=$('validBalance'),c=$('commissionBalance'),body=$('walletHistory'),updated=$('walletUpdated'),last=$('lastRechargeDate');if(!token)return;try{const d=await request('/api/wallet/me');if(b)animateWalletBalance(b,d.balance);if(c)c.textContent='₹'+Number(d.commissionBalance||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});const sb=$('sidebarValidBalance');if(sb)animateWalletBalance(sb,d.balance);const cpb=$('commissionPageBalance');if(cpb)cpb.textContent='₹'+Number(d.commissionBalance||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});if(last)last.textContent=d.lastRechargeAt?new Date(d.lastRechargeAt).toLocaleString('en-IN'):'No approved recharge yet';const rows=Array.isArray(d.history)?d.history:[];if(body){body.innerHTML=rows.length?rows.map(x=>{const amount=Number(x.amount||0),cls=amount>0?'wallet-amount-credit':amount<0?'wallet-amount-debit':'wallet-amount-neutral',sign=amount>0?'+':'';const date=x.createdAt?new Date(x.createdAt).toLocaleString('en-IN'):'—';const kind=x.type|| (x.status==='Credited'?'Wallet Recharge':'Wallet Transaction');const details=[x.serviceName,x.reference,x.id].filter(Boolean).join(' • ');return `<tr><td>${esc(date)}</td><td>${esc(kind)}</td><td>${esc(details||'—')}</td><td class="${cls}">${sign}₹${Math.abs(amount).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td>${esc(x.status||'Recorded')}</td></tr>`;}).join(''):'<tr><td colspan="5">No wallet transactions yet. Approved recharges and service deductions will appear here.</td></tr>';}if(updated)updated.textContent='Updated '+new Date().toLocaleString('en-IN');}catch(e){if(body)body.innerHTML=`<tr><td colspan="5">Wallet could not be loaded: ${esc(e.message)}. Tap Refresh to try again.</td></tr>`;}}
async function loadServices(){try{const d=await request('/api/services');all=d.services||[];render();}catch(e){setMsg('count','Services load nahi hui: '+e.message);}}
function render(){const q=($('search')?.value||'').toLowerCase(),stateName=$('state')?.value||'All India';const visibleAll=all.filter(s=>String(s.name||'').trim().toUpperCase()!=='HYY'&&!/\bpvc\b/i.test(String(s.name||'')));const stateAliases={'Andhra Pradesh':['andhra pradesh','andhra','ap state'],'Arunachal Pradesh':['arunachal pradesh'],'Assam':['assam'],'Bihar':['bihar'],'Chhattisgarh':['chhattisgarh'],'Goa':['goa'],'Gujarat':['gujarat'],'Haryana':['haryana'],'Himachal Pradesh':['himachal pradesh'],'Jharkhand':['jharkhand'],'Karnataka':['karnataka'],'Kerala':['kerala'],'Madhya Pradesh':['madhya pradesh'],'Maharashtra':['maharashtra'],'Manipur':['manipur'],'Meghalaya':['meghalaya'],'Mizoram':['mizoram'],'Nagaland':['nagaland'],'Odisha':['odisha','orissa'],'Punjab':['punjab'],'Rajasthan':['rajasthan'],'Sikkim':['sikkim'],'Tamil Nadu':['tamil nadu'],'Telangana':['telangana','telangana state'],'Tripura':['tripura'],'Uttar Pradesh':['uttar pradesh'],'Uttarakhand':['uttarakhand','uttaranchal'],'West Bengal':['west bengal'],'Andaman and Nicobar Islands':['andaman and nicobar'],'Chandigarh':['chandigarh'],'Dadra and Nagar Haveli and Daman and Diu':['dadra and nagar haveli','daman and diu'],'Delhi':['delhi','nct of delhi'],'Jammu and Kashmir':['jammu and kashmir'],'Ladakh':['ladakh'],'Lakshadweep':['lakshadweep'],'Puducherry':['puducherry','pondicherry']};const stateTerms=Object.entries(stateAliases);const containsTerm=(hay,term)=>new RegExp('(^|[^a-z])'+term+'([^a-z]|$)','i').test(hay);const nationalService=s=>/aadhaar|aadhar|pan card|voter.?id|digital epic|driving licen[cs]e|\bdl\b|vehicle registration|\brc\b|passport|digilocker|abha|e.?shram|udid|umang|income tax|gst registration|epfo|uan|pm.?kisan|national scholarship|irctc|fastag/i.test(String(s.name||''));const stateFiltered=stateName==='All India'?visibleAll:visibleAll.filter(s=>{const scope=String(s.scope||''),hay=(scope+' '+String(s.category||'')+' '+String(s.name||'')).toLowerCase();if(nationalService(s)||/all india|india-wide|pan-india/i.test(scope))return true;const mentioned=stateTerms.filter(([name,terms])=>terms.some(t=>containsTerm(hay,t))).map(([name])=>name);if(mentioned.length)return mentioned.includes(stateName);if(/india\s*\/\s*state-specific/i.test(scope))return true;return false;});const list=stateFiltered.filter(s=>(active==='All'||s.category===active)&&(`${s.name} ${s.category}`).toLowerCase().includes(q));$('count').textContent=`Showing ${list.length} of ${stateFiltered.length} services • ${stateName}`;const rawCats=[...new Set(stateFiltered.map(x=>x.category))].filter(x=>String(x||'').trim().toUpperCase()!=='DDD');const cats=['All',...rawCats];const aadhaarIndex=cats.findIndex(x=>String(x||'').trim().toLowerCase()==='aadhaar services');const pvcTab='<button class="filter pvc-services-filter" type="button" data-pvc-services="true" data-original="PVC Card Services">PVC Card Services</button>';const categoryIcons={'Bank Services':'🏦','Electricity Services':'⚡','Andhra Pradesh Government Services':'🏛️','Farmer & Agriculture Services':'🌾','Bus Booking Services':'🚌','Flight Booking Services':'✈️','PDF & Online Tools':'🧰'};let filterHtml=cats.map(x=>`<button class="filter ${active===x?'active':''}" data-cat="${esc(x)}" data-original="${esc(x)}">${categoryIcons[x]?categoryIcons[x]+' ':''}${esc(x==='All'?'All':x)}</button>`).join('');$('filters').innerHTML=filterHtml;if(aadhaarIndex>=0){const buttons=[...$('filters').querySelectorAll('[data-cat]')];const aadhaarButton=buttons.find(b=>String(b.dataset.cat).trim().toLowerCase()==='aadhaar services');if(aadhaarButton)aadhaarButton.insertAdjacentHTML('afterend',pvcTab);}else $('filters').insertAdjacentHTML('beforeend',pvcTab);$('filters').querySelectorAll('[data-pvc-services]').forEach(b=>b.onclick=()=>$('openPvcIntro')?.click());$('filters').querySelectorAll('[data-cat]').forEach(b=>b.onclick=()=>{active=b.dataset.cat;render();});$('services').innerHTML=list.slice(0,120).map(s=>`<div class="service"><span>${esc(s.icon||'📄')}</span><div><b data-original="${esc(s.name)}">${esc(s.name)}</b><small data-original="${esc(s.category||'')}">${esc(s.category||'')}</small></div><button class="primary apply" data-original="Apply Now" data-id="${esc(s.id)}">Apply Now</button></div>`).join('')||'<p>No services found for this state/category.</p>';$('services').querySelectorAll('.apply').forEach(b=>b.onclick=()=>openApply(b.dataset.id));ndsTranslateServiceCards();}
const ndsTranslationCache={};
const NDS_TRANSLATION_CACHE_KEY='nds_translation_cache_v3';
let ndsServiceTranslationRun=0;
function ndsReadPersistentTranslations(){try{return JSON.parse(localStorage.getItem(NDS_TRANSLATION_CACHE_KEY)||'{}')||{};}catch{return {};}}
function ndsWritePersistentTranslations(cache){try{localStorage.setItem(NDS_TRANSLATION_CACHE_KEY,JSON.stringify(cache));}catch{/* Large caches remain available in memory for this session. */}}
async function ndsTranslateTexts(lang,texts,namespace='service'){
 const unique=[...new Set(texts.map(x=>String(x||'').trim()).filter(Boolean))],persistent=ndsReadPersistentTranslations(),result={},key=x=>namespace+'|'+lang+'|'+x,missing=[];
 for(const x of unique){const k=key(x);if(ndsTranslationCache[k])result[x]=ndsTranslationCache[k];else if(persistent[k]){result[x]=persistent[k];ndsTranslationCache[k]=persistent[k];}else missing.push(x);}
 const chunks=[];for(let i=0;i<missing.length;i+=20)chunks.push(missing.slice(i,i+20));let next=0;
 async function worker(){while(next<chunks.length){const chunk=chunks[next++];let ok=false;for(let attempt=0;attempt<2&&!ok;attempt++){try{const r=await fetch(api('/api/translate'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({language:lang,texts:chunk})});if(!r.ok)throw Error('Translation HTTP '+r.status);const d=await r.json();if(!Array.isArray(d.translations)||d.translations.length!==chunk.length)throw Error('Incomplete translation batch');chunk.forEach((x,j)=>{const t=String(d.translations[j]||'').trim();if(t&&t!==x){result[x]=t;ndsTranslationCache[key(x)]=t;persistent[key(x)]=t;}});ok=true;}catch(e){if(attempt===1)console.warn('NISAR translation batch failed:',e.message);else await new Promise(resolve=>setTimeout(resolve,350));}}}}
 await Promise.all(Array.from({length:Math.min(5,chunks.length)},()=>worker()));ndsWritePersistentTranslations(persistent);return result;
}
async function ndsTranslateServiceCards(){
 const run=++ndsServiceTranslationRun,lang=$('language')?.value||'en';
 const applyMap=(map)=>{if(run!==ndsServiceTranslationRun||lang!==($('language')?.value||'en'))return;document.querySelectorAll('#services [data-original],#filters [data-original]').forEach(n=>{const original=n.dataset.original||'';n.textContent=lang==='en'?original:(map[original]||ndsTranslationCache['service|'+lang+'|'+original]||original);});};
 if(lang==='en'){applyMap({});return;}
 const visible=[...document.querySelectorAll('#services [data-original],#filters [data-original]')].map(n=>n.dataset.original||'');
 const quick=await ndsTranslateTexts(lang,visible,'service');applyMap(quick);
 // Warm the cache for the complete catalogue in the selected language. Later
 // service cards and the Apply dialog can use cached text immediately.
 const allTexts=(all||[]).flatMap(x=>[x.name,x.category||'']).filter(Boolean);
 const background=allTexts.filter(x=>!ndsTranslationCache['service|'+lang+'|'+String(x).trim()]);
 if(background.length){ndsTranslateTexts(lang,background,'service').then(map=>applyMap(map)).catch(e=>console.warn('NISAR catalogue translation warm-up:',e.message));}
}
function feeFor(s){if(Number.isFinite(Number(s?.entryCharge)))return Math.max(0,Number(s.entryCharge));return ['official-directory','official-information'].includes(String(s.linkType||''))?0:30;}
let chosen=null;
function openApply(id){chosen=all.find(x=>String(x.id)===String(id));if(!chosen)return;/* Never carry a previously submitted service URL into another service form. */const priorMessage=$('formMessage');if(priorMessage)priorMessage.replaceChildren();const selectedLanguage=$('language')?.value||'en';$('applyName').textContent=selectedLanguage==='en'?chosen.name:(ndsTranslationCache['service|'+selectedLanguage+'|'+String(chosen.name||'').trim()]||chosen.name);$('applyCategory').textContent=selectedLanguage==='en'?(chosen.category||''):(ndsTranslationCache['service|'+selectedLanguage+'|'+String(chosen.category||'').trim()]||chosen.category||'');if(selectedLanguage!=='en'){ndsTranslateTexts(selectedLanguage,[chosen.name,chosen.category||''],'service').then(t=>{if(chosen&&String(chosen.id)===String(id)&&($('language')?.value||'en')===selectedLanguage){$('applyName').textContent=t[chosen.name]||chosen.name;$('applyCategory').textContent=t[chosen.category||'']||chosen.category||'';}});}$('applyForm').dataset.id=chosen.id;$('nisarCharge').textContent=feeFor(chosen)===0?'₹0 — directory/information link only':`₹${feeFor(chosen)} per entry (Retailer commission ₹${2} / Distributor commission ₹${3})`+(Number(chosen.registrationFee||0)>0?` • First-use registration fee ₹${Number(chosen.registrationFee)} (one-time per partner)`:'');if($('applyPartnerId'))$('applyPartnerId').value=partner?.partnerId||'';$('applyDialog').showModal();}

// ALL PVC CARD DELIVERY module
let pvcCategories=[],pvcActiveCategory='',pvcSelectedCard=null;
function showPvcWorkspace(){
 $('pvcIntroDialog')?.close();$('pvcWorkspace').hidden=false;$('pvcEntryCard').hidden=true;$('serviceDirectory').hidden=true;
 $('transactionHistoryPage').hidden=true;$('commissionSummaryPage').hidden=true;
 $('pvcWorkspace').scrollIntoView({behavior:'smooth',block:'start'});
 loadPvcOrders();
}
async function loadPvcCatalog(){
 try{
  const d=await request('/api/pvc/catalog');pvcCategories=Array.isArray(d.categories)?d.categories:[];
  if(!pvcActiveCategory)pvcActiveCategory=pvcCategories[0]?.category||'';
  renderPvcCatalog();
 }catch(e){$('pvcCardGrid').textContent='PVC card list could not be loaded: '+e.message;}
}
function renderPvcCatalog(){
 const tabs=$('pvcCategoryTabs'),grid=$('pvcCardGrid');if(!tabs||!grid)return;
 tabs.innerHTML=pvcCategories.map(c=>`<button type="button" class="pvc-category-tab ${c.category===pvcActiveCategory?'active':''}" data-pvc-category="${esc(c.category)}">${esc(c.category)}</button>`).join('');
 tabs.querySelectorAll('[data-pvc-category]').forEach(b=>b.addEventListener('click',()=>{pvcActiveCategory=b.dataset.pvcCategory;renderPvcCatalog();}));
 const cat=pvcCategories.find(c=>c.category===pvcActiveCategory);
 grid.innerHTML=(cat?.cards||[]).map(card=>`<button type="button" class="pvc-card-choice" data-pvc-card="${esc(card)}"><span>▣</span><b>${esc(card)}</b><small>₹300 • Order PVC card</small></button>`).join('')+
 `<button type="button" class="pvc-card-choice pvc-other-card" data-pvc-card="OTHER PVC CARD"><span>＋</span><b>OTHER PVC CARD</b><small>Request another PVC card</small></button>`;
 grid.querySelectorAll('[data-pvc-card]').forEach(b=>b.addEventListener('click',()=>openPvcOrder(b.dataset.pvcCard,pvcActiveCategory)));
}
function pvcCardFieldConfig(card){
 const n=String(card||'').toLowerCase();
 if(n.includes('aadhaar'))return {label:'Customer Aadhaar Number',placeholder:'Enter 12-digit Aadhaar number',pattern:'[0-9]{12}',max:12,vehicle:false,show:false};
 if(n.includes('pan'))return {label:'PAN Number',placeholder:'e.g. ABCDE1234F',pattern:'[A-Za-z]{5}[0-9]{4}[A-Za-z]',max:10,vehicle:false,show:true};
 if(n.includes('voter')||n.includes('epic'))return {label:'Voter ID / EPIC Number',placeholder:'Enter EPIC number',pattern:'[A-Za-z0-9-]{6,20}',max:20,vehicle:false,show:true};
 if(n.includes('driving')||n.includes('(dl')||n.includes('licence'))return {label:'Driving Licence Number',placeholder:'Enter DL number',pattern:'.{5,25}',max:25,vehicle:false,show:true};
 if(n.includes('vehicle registration')||n.includes('(rc')||n.includes('ration')&&n.includes('vehicle'))return {label:'Vehicle Registration Number',placeholder:'e.g. AP00AB1234',pattern:'[A-Za-z0-9 -]{5,20}',max:20,vehicle:true,show:true};
 if(n.includes('ration')||n.includes('rice card')||n.includes('food security'))return {label:'Ration Card Number',placeholder:'Enter Ration Card number',pattern:'.{3,30}',max:30,vehicle:false,show:true};
 if(n.includes('e-shram'))return {label:'e-Shram UAN Number',placeholder:'Enter e-Shram UAN',pattern:'[0-9]{12}',max:12,vehicle:false,show:true};
 if(n.includes('udid'))return {label:'UDID Number',placeholder:'Enter UDID number',pattern:'.{4,30}',max:30,vehicle:false,show:true};
 if(n.includes('epfo'))return {label:'UAN Number',placeholder:'Enter UAN number',pattern:'[0-9]{12}',max:12,vehicle:false,show:true};
 if(n.includes('abha'))return {label:'ABHA Number',placeholder:'Enter ABHA number',pattern:'[0-9-]{8,20}',max:20,vehicle:false,show:true};
 if(n.includes('ayushman')||n.includes('pm-jay'))return {label:'Ayushman / PM-JAY ID',placeholder:'Enter card ID',pattern:'.{3,30}',max:30,vehicle:false,show:true};
 if(n.includes('student')||n.includes('school')||n.includes('college')||n.includes('apaar')||n.includes('abc id')||n.includes('hall ticket')||n.includes('library'))return {label:'Student / Academic ID Number',placeholder:'Enter student or academic ID',pattern:'.{3,30}',max:30,vehicle:false,show:true};
 return {label:'Card / Scheme ID Number',placeholder:'Enter the selected card number',pattern:'.{3,40}',max:40,vehicle:false,show:true};
}
function openPvcOrder(card,category){
 pvcSelectedCard=card;$('pvcOrderForm').reset();
 $('pvcSelectedCardTitle').textContent=card==='OTHER PVC CARD'?'Other PVC Card Order':card;
 $('pvcSelectedCategory').textContent=category||'Other PVC Card';
 $('otherPvcNameWrap').hidden=card!=='OTHER PVC CARD';
 $('pvcOrderForm').elements.quantity.value='1';
 $('pvcOrderForm').elements.cardName && ($('pvcOrderForm').elements.cardName.value=card);
 $('pvcOrderMessage').textContent='';
 $('pvcState').replaceChildren(new Option('Select state',''));
 states.filter(x=>x!=='All India').forEach(x=>$('pvcState').add(new Option(x,x)));
 $('pvcDistrict').replaceChildren(new Option('Select state first',''));$('pvcDistrict').disabled=true;
 const cfg=pvcCardFieldConfig(card),cardWrap=$('pvcCardNumberWrap'),cardInput=$('pvcCardNumber'),cardLabel=$('pvcCardNumberLabel'),vehicleHelp=$('pvcVehicleHelp');
 if(cardWrap&&cardInput&&cardLabel){cardWrap.hidden=!cfg.show;cardLabel.textContent=cfg.label;cardInput.placeholder=cfg.placeholder;cardInput.pattern=cfg.pattern;cardInput.maxLength=cfg.max;cardInput.required=cfg.show;cardInput.value='';}
 if(vehicleHelp)vehicleHelp.hidden=!cfg.vehicle;
 $('pvcOrderDialog').showModal();
}
async function loadPvcOrders(){
 const body=$('pvcOrdersBody');if(!body||!token)return;
 try{const d=await request('/api/pvc/my-orders');const rows=d.orders||[];
  body.innerHTML=rows.length?rows.map(o=>{
   const trackUrl=/^https:\/\//i.test(String(o.trackingUrl||''))?String(o.trackingUrl):'';
   const history=Array.isArray(o.trackingHistory)?o.trackingHistory:[];
   const last=history.length?history[history.length-1]:null;
   const lastUpdate=last?.updatedAt||o.updatedAt||o.createdAt;
   const trackCell=o.trackingNumber?`${esc(o.trackingNumber)}${trackUrl?`<small><a href="${esc(trackUrl)}" target="_blank" rel="noopener noreferrer">Track Shipment ↗</a></small>`:''}`:'Not shipped yet';
   const timeline=history.length?`<details><summary>${history.length} tracking update(s)</summary>${history.slice().reverse().map(h=>`<small><b>${esc(h.status||'Update')}</b> — ${h.updatedAt?esc(new Date(h.updatedAt).toLocaleString('en-IN')):''}${h.location?`<br><b>Location:</b> ${esc(h.location)}`:''}${h.carrier?` • ${esc(h.carrier)}`:''}${h.note?`<br>${esc(h.note)}`:''}</small>`).join('')}</details>`:'';
   const receiptBtn=`<button type="button" data-pvc-receipt="${esc(o.reference)}">Print Receipt</button>`;const refundBtn=!['Dispatched','Delivered'].includes(o.status)&&o.refundStatus!=='Refunded'?`<button type="button" data-pvc-refund="${esc(o.reference)}">Request Refund</button>`:'';return `<tr><td>${esc(o.reference)}</td><td>${esc(o.customerName)}<small>${esc(o.customerMobile)}</small></td><td>${esc(o.cardName==='OTHER PVC CARD'?o.otherCardName:o.cardName)}</td><td>₹${Number(o.amount||0).toLocaleString('en-IN')}</td><td><b>${esc(o.status==='Approved'?'Successful':(o.status||'Pending'))}</b>${o.note?`<small>${esc(o.note)}</small>`:''}${timeline}</td><td>${esc(o.currentLocation||o.carrier||'—')}</td><td>${trackCell}</td><td>${esc(o.expectedDelivery||'Not provided')}</td><td>${lastUpdate?esc(new Date(lastUpdate).toLocaleString('en-IN')):'—'}</td><td>${receiptBtn}${refundBtn}<small>${esc(o.refundStatus||'')}</small></td></tr>`;
  }).join(''):'<tr><td colspan="10">No PVC orders yet.</td></tr>';
  body.querySelectorAll('[data-pvc-receipt]').forEach(b=>b.addEventListener('click',()=>printPvcReceipt(rows.find(o=>o.reference===b.dataset.pvcReceipt))));
  body.querySelectorAll('[data-pvc-refund]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Submit refund request for this PVC order?'))return;try{const r=await request('/api/pvc/orders/'+encodeURIComponent(b.dataset.pvcRefund)+'/refund',{method:'POST',body:JSON.stringify({reason:'PVC card could not be delivered'})});alert(r.message||'Refund request submitted');await loadPvcOrders();}catch(e){alert(e.message)}}));
 }catch(e){body.innerHTML=`<tr><td colspan="9">${esc(e.message)}</td></tr>`;}
}
function printPvcReceipt(o){if(!o)return;const w=window.open('','_blank','width=700,height=800');if(!w){alert('Please allow pop-ups to print the receipt.');return;}const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));w.document.write(`<!doctype html><html><head><title>PVC Receipt ${safe(o.reference)}</title><style>body{font:14px Arial;padding:28px;color:#172b45}h1{font-size:22px}table{width:100%;border-collapse:collapse}td{padding:9px;border-bottom:1px solid #ddd}.muted{color:#667}</style></head><body><h1>NISAR DIGITAL SERVICES</h1><h2>PVC ORDER PAYMENT RECEIPT</h2><p><b>Order ID:</b> ${safe(o.reference)}</p><table>${[['Date',o.createdAt?new Date(o.createdAt).toLocaleString('en-IN'):''],['Customer',o.customerName],['Customer Mobile',o.customerMobile],['Date of Birth',o.dob],['PVC Card',o.cardName==='OTHER PVC CARD'?o.otherCardName:o.cardName],['Card Number',o.cardNumber],['Vehicle Number',o.vehicleNumber],['Retailer Mobile',o.retailerMobile],['Distributor Mobile',o.distributorMobile],['Quantity',o.quantity],['Amount Paid','₹'+o.amount],['Payment Status','Paid from partner wallet'],['Order Status',o.status]].map(x=>`<tr><td><b>${safe(x[0])}</b></td><td>${safe(x[1])}</td></tr>`).join('')}</table><p class="muted">Keep this receipt as proof of order. Delivery tracking updates are available in your partner dashboard.</p><script>window.onload=()=>window.print()</script></body></html>`);w.document.close();}
$('openPvcIntro')?.addEventListener('click',()=>{$('pvcActivationMessage').textContent='';$('pvcIntroDialog').showModal();});
$('closePvcIntro')?.addEventListener('click',()=>$('pvcIntroDialog').close());
$('continuePvcActivation')?.addEventListener('click',async()=>{
 const btn=$('continuePvcActivation');btn.disabled=true;$('pvcActivationMessage').textContent='Checking wallet and activating PVC access…';
 try{const d=await request('/api/pvc/activate',{method:'POST',body:JSON.stringify({})});$('pvcActivationMessage').textContent=d.message;await loadWallet();await loadPvcCatalog();setTimeout(showPvcWorkspace,350);}
 catch(e){$('pvcActivationMessage').textContent=e.message;}
 finally{btn.disabled=false;}
});
$('pvcBackToServices')?.addEventListener('click',()=>{$('pvcWorkspace').hidden=true;$('pvcEntryCard').hidden=false;$('serviceDirectory').hidden=false;$('serviceDirectory').scrollIntoView({behavior:'smooth',block:'start'});});
$('closePvcOrder')?.addEventListener('click',()=>$('pvcOrderDialog').close());
$('pvcState')?.addEventListener('change',e=>populateDistrictSelect('pvcDistrict',e.target.value));
$('refreshPvcOrders')?.addEventListener('click',loadPvcOrders);
$('pvcOrderForm')?.addEventListener('submit',async e=>{
 e.preventDefault();const form=e.currentTarget,data=Object.fromEntries(new FormData(form));
 data.cardName=pvcSelectedCard;data.category=pvcSelectedCard==='OTHER PVC CARD'?'Other PVC Card':pvcActiveCategory;
 const qty=Math.max(1,Number(data.quantity)||1),btn=$('submitPvcOrder');btn.disabled=true;btn.textContent=`Pay ₹${300*qty} & Place PVC Order`;
 try{const d=await request('/api/pvc/orders',{method:'POST',body:JSON.stringify(data)});$('pvcOrderMessage').textContent=`${d.message} Order: ${d.reference}. Amount: ₹${d.amount}. Commission credited: ₹${d.commission}.`;await loadWallet();await loadPvcOrders();btn.textContent='Order Placed';$('pvcOrderDialog').close();form.reset();}
 catch(err){$('pvcOrderMessage').textContent=err.message;btn.textContent=`Pay ₹${300*qty} & Place PVC Order`;}
 finally{btn.disabled=false;}
});
$('pvcOrderForm')?.elements.quantity?.addEventListener('input',e=>{const qty=Math.max(1,Number(e.target.value)||1);$('submitPvcOrder').textContent=`Pay ₹${300*qty} & Place PVC Order`;});

function addAgentMessage(text,who='bot',html=false){const box=$('agentMessages');if(!box)return;const item=document.createElement('div');item.className='agent-bubble '+(who==='user'?'agent-user':'agent-bot');if(html)item.innerHTML=text;else item.textContent=text;box.appendChild(item);box.scrollTop=box.scrollHeight;}
async function askAgent(question){const q=String(question||'').trim();if(!q)return;addAgentMessage(q,'user');const send=$('agentForm')?.querySelector('button');if(send)send.disabled=true;try{const response=await fetch(api('/api/assistant/ask'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q,language:$('language')?.value||'en'})});const d=await response.json().catch(()=>({}));if(!response.ok)throw Error(d.message||'Assistant temporarily unavailable');addAgentMessage(esc(d.answer||'Please try asking about the service by its exact name and state.')+(d.services?.length?'<div class="agent-results">'+d.services.map(x=>`<div><b>${esc(x.name)}</b><small>${esc(x.category||'Government service')}</small></div>`).join('')+'</div>':''),'bot',true);}catch(e){const lang=$('language')?.value||'en';const fallback={en:'The service assistant is temporarily unavailable. Please try again in a moment. Your question has not been submitted anywhere.',hi:'सेवा सहायक अभी अस्थायी रूप से उपलब्ध नहीं है। कृपया थोड़ी देर बाद फिर से पूछें। आपका सवाल कहीं जमा नहीं किया गया है।',te:'సేవా సహాయకుడు ప్రస్తుతం తాత్కాలికంగా అందుబాటులో లేరు. దయచేసి కొద్దిసేపటి తర్వాత మళ్లీ ప్రయత్నించండి. మీ ప్రశ్న ఎక్కడా సమర్పించబడలేదు.',ur:'سروس اسسٹنٹ فی الحال عارضی طور پر دستیاب نہیں ہے۔ براہ کرم کچھ دیر بعد دوبارہ کوشش کریں۔ آپ کا سوال کہیں جمع نہیں کیا گیا۔',ml:'സേവന സഹായി ഇപ്പോൾ താൽക്കാലികമായി ലഭ്യമല്ല. ദയവായി കുറച്ച് കഴിഞ്ഞ് വീണ്ടും ശ്രമിക്കുക. നിങ്ങളുടെ ചോദ്യം എവിടെയും സമർപ്പിച്ചിട്ടില്ല.',ta:'சேவை உதவியாளர் தற்காலிகமாக கிடைக்கவில்லை. சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும். உங்கள் கேள்வி எங்கும் சமர்ப்பிக்கப்படவில்லை.',kn:'ಸೇವಾ ಸಹಾಯಕರು ತಾತ್ಕಾಲಿಕವಾಗಿ ಲಭ್ಯವಿಲ್ಲ. ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ. ನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಎಲ್ಲಿಯೂ ಸಲ್ಲಿಸಲಾಗಿಲ್ಲ.',mr:'सेवा सहाय्यक सध्या तात्पुरता उपलब्ध नाही. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा. तुमचा प्रश्न कुठेही सबमिट केलेला नाही.',bn:'সেবা সহায়ক সাময়িকভাবে উপলব্ধ নয়। অনুগ্রহ করে কিছুক্ষণ পরে আবার চেষ্টা করুন। আপনার প্রশ্ন কোথাও জমা দেওয়া হয়নি।',pa:'ਸੇਵਾ ਸਹਾਇਕ ਇਸ ਵੇਲੇ ਅਸਥਾਈ ਤੌਰ ਤੇ ਉਪਲਬਧ ਨਹੀਂ ਹੈ। ਕਿਰਪਾ ਕਰਕੇ ਕੁਝ ਸਮੇਂ ਬਾਅਦ ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ। ਤੁਹਾਡਾ ਸਵਾਲ ਕਿਤੇ ਵੀ ਜਮ੍ਹਾਂ ਨਹੀਂ ਕੀਤਾ ਗਿਆ।'};addAgentMessage(fallback[lang]||fallback.en,'bot');}finally{if(send)send.disabled=false;}}
async function init(){states.forEach(s=>{if($('state'))$('state').add(new Option(s,s));if($('partnerState')&&s!=='All India')$('partnerState').add(new Option(s,s));if($('customerState')&&s!=='All India')$('customerState').add(new Option(s,s));});$('partnerState')?.addEventListener('change',e=>populateDistrictSelect('partnerDistrict',e.target.value));$('customerState')?.addEventListener('change',e=>populateDistrictSelect('customerDistrict',e.target.value));if($('search'))$('search').oninput=render;if($('state'))$('state').onchange=render;$('refreshWallet')?.addEventListener('click',loadWallet);
const rechargeModal=$('rechargeModal');
$('openRechargeModal')?.addEventListener('click',()=>{if(rechargeModal)rechargeModal.hidden=false;});
$('closeRechargeModal')?.addEventListener('click',()=>{if(rechargeModal)rechargeModal.hidden=true;});
rechargeModal?.addEventListener('click',e=>{if(e.target===rechargeModal)rechargeModal.hidden=true;});
$('workspaceRefreshWallet')?.addEventListener('click',loadWallet);
function showWorkspaceView(view){
 const pages=['serviceDirectory','transactionHistoryPage','commissionSummaryPage','pvcWorkspace'];
 pages.forEach(id=>{const el=$(id);if(el)el.hidden=(id!==view);});
 if(view==='transactionHistoryPage'){
  const wallet=$('walletPanel'),content=$('transactionHistoryContent');
  if(wallet&&content){const head=wallet.querySelector('.wallet-history-head'),table=wallet.querySelector('.wallet-table-wrap');if(head&&table)content.replaceChildren(head.cloneNode(true),table.cloneNode(true));}
 }
 if(view==='commissionSummaryPage'){
  const source=$('walletHistory'),target=$('commissionHistory');
  if(source&&target){const rows=[...source.querySelectorAll('tr')].filter(r=>/commission/i.test(r.innerText));target.replaceChildren(...(rows.length?rows.map(r=>r.cloneNode(true)):[Object.assign(document.createElement('tr'),{innerHTML:'<td colspan="5">No commission transactions recorded yet.</td>'})]));}
 }
 const target=$(view);target?.scrollIntoView({behavior:'smooth',block:'start'});
}
$('sidebarValidRecharge')?.addEventListener('click',()=>{const modal=$('rechargeModal');if(modal)modal.hidden=false;});
$('sidebarRefreshBalance')?.addEventListener('click',()=>loadWallet());
$('sidebarTransactionHistory')?.addEventListener('click',()=>showWorkspaceView('transactionHistoryPage'));
$('sidebarCommissionSummary')?.addEventListener('click',()=>showWorkspaceView('commissionSummaryPage'));
$('navServicesDashboard')?.addEventListener('click',e=>{e.preventDefault();showWorkspaceView('serviceDirectory');});
$('backToWorkspace')?.addEventListener('click',()=>showWorkspaceView('serviceDirectory'));
$('backFromCommission')?.addEventListener('click',()=>showWorkspaceView('serviceDirectory'));
$('agentForm')?.addEventListener('submit',e=>{e.preventDefault();const input=$('agentQuestion'),q=input?.value||'';if(input)input.value='';askAgent(q);});$('agentClear')?.addEventListener('click',()=>{if($('agentMessages'))$('agentMessages').innerHTML='<div class="agent-bubble agent-bot">Chat cleared. Ask me about any service.</div>';});
$('close')?.addEventListener('click',()=>{$('applyDialog')?.close();});
$('applyDialog')?.addEventListener('click',e=>{if(e.target===$('applyDialog'))$('applyDialog').close();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('applyDialog')?.open)$('applyDialog').close();});
function downloadPartnerApplicationCertificate(data, reference){
 const role=String(data.role||'Partner');
 const safe=(v)=>String(v||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const date=new Date().toLocaleDateString('en-IN',{day:'2-digit',month:'long',year:'numeric'});
 const html=`<!doctype html><html><head><meta charset="utf-8"><title>NISAR DIGITAL SERVICES - Application Acknowledgement</title><style>body{font-family:Arial,sans-serif;background:#f3f6fb;padding:30px;color:#18243a}.cert{max-width:850px;margin:auto;background:#fff;border:8px double #254b80;padding:42px;text-align:center}.brand{font-size:27px;font-weight:bold;color:#173f73}.sub{letter-spacing:3px;color:#63748b}.line{border-top:2px solid #254b80;margin:24px 0}.label{color:#53657b}.value{font-size:20px;font-weight:bold;margin:8px}.stamp{display:inline-block;border:2px solid #b7791f;color:#9a5d0a;padding:10px 18px;margin:18px;font-weight:bold}.note{font-size:13px;line-height:1.6;color:#53657b}@media print{body{background:#fff;padding:0}.cert{max-width:none}}</style></head><body><main class="cert"><div class="brand">NISAR DIGITAL SERVICES</div><div class="sub">ALL INDIA DIGITAL SERVICES PORTAL</div><div class="line"></div><h1>PARTNER APPLICATION ACKNOWLEDGEMENT</h1><p>This acknowledges that the following partner application has been received.</p><div class="label">Applicant Name</div><div class="value">${safe(data.name)}</div><div class="label">Application Type</div><div class="value">${safe(role)} ID</div><div class="label">Application Reference</div><div class="value">${safe(reference)}</div><div class="label">Registration Fee</div><div class="value">₹${role==='Retailer'?'299':'499'}</div><div class="label">Submitted On</div><div class="value">${date}</div><div class="stamp">PAYMENT / ADMIN APPROVAL PENDING</div><div class="line"></div><p class="note">This is an application acknowledgement issued by NISAR DIGITAL SERVICES. It is not a government certificate, government identity card, or confirmation that a Partner ID has been approved. Partner access is available only after payment verification and Admin approval.</p></main></body></html>`;
 const blob=new Blob([html],{type:'text/html;charset=utf-8'});
 const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='NISAR-Partner-Application-Acknowledgement.html';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function downloadApprovedPartnerCertificate(p){
 const safe=(v)=>String(v||'').replace(/[&<>\"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c]));
 const issued=p.approvedAt?new Date(p.approvedAt).toLocaleDateString('en-IN',{day:'2-digit',month:'long',year:'numeric'}):new Date().toLocaleDateString('en-IN',{day:'2-digit',month:'long',year:'numeric'});
 const html=`<!doctype html><html><head><meta charset="utf-8"><title>NISAR DIGITAL SERVICES - Partner ID Certificate</title><style>body{font-family:Arial,sans-serif;background:#f3f6fb;padding:28px;color:#18243a}.cert{max-width:900px;margin:auto;background:#fff;border:9px double #254b80;padding:42px;text-align:center}.brand{font-size:28px;font-weight:bold;color:#173f73}.sub{letter-spacing:3px;color:#63748b}.line{border-top:2px solid #254b80;margin:24px 0}.label{color:#53657b;margin-top:13px}.value{font-size:21px;font-weight:bold;margin:7px}.stamp{display:inline-block;border:2px solid #18764a;color:#18764a;padding:10px 18px;margin:20px;font-weight:bold}.note{font-size:13px;line-height:1.6;color:#53657b}@media print{body{background:#fff;padding:0}.cert{max-width:none}}</style></head><body><main class="cert"><div class="brand">NISAR DIGITAL SERVICES</div><div class="sub">ALL INDIA DIGITAL SERVICES PORTAL</div><div class="line"></div><h1>${safe(String(p.role||'Partner').toUpperCase())} ID CERTIFICATE</h1><p>This confirms that the following ${safe(p.role||'Partner')} account has been approved on the NISAR DIGITAL SERVICES portal.</p><div class="label">Applicant Name</div><div class="value">${safe(p.name)}</div><div class="label">${safe(p.role||'Partner')} ID</div><div class="value">${safe(p.partnerId)}</div><div class="label">Registered Mobile Number</div><div class="value">${safe(p.mobile)}</div><div class="label">State / District</div><div class="value">${safe([p.state,p.district].filter(Boolean).join(' / '))}</div><div class="label">Approval Date</div><div class="value">${safe(issued)}</div><div class="stamp">NISAR PORTAL ACCOUNT APPROVED</div><div class="line"></div><p class="note">This is an internal partner account certificate issued by NISAR DIGITAL SERVICES. It is not a government certificate, government identity document, or government authorization. It is valid only as confirmation of the ${safe(p.role||'Partner')} account status within this portal.</p><button onclick="window.print()">Print / Save as PDF</button></main></body></html>`;
 const blob=new Blob([html],{type:'text/html;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='NISAR-'+String(p.role||'Partner').replace(/[^A-Za-z0-9-]/g,'-')+'-ID-Certificate.html';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}
$('downloadDistributorCertificate')?.addEventListener('click',()=>{if(['Retailer','Distributor'].includes(partner?.role)&&partner?.partnerId)downloadApprovedPartnerCertificate(partner);}); $('sidebarDownloadCertificate')?.addEventListener('click',()=>{if(['Retailer','Distributor'].includes(partner?.role)&&partner?.partnerId)downloadApprovedPartnerCertificate(partner);else alert('Please login with an approved Retailer or Distributor ID.');});
let partnerEmailToken='';
$('sendPartnerOtp')?.addEventListener('click',async()=>{
  const email=$('partnerRegisterForm')?.elements.email.value.trim()||'';
  const button=$('sendPartnerOtp'),status=$('partnerOtpStatus');
  if(!email){if(status)status.textContent='Please enter your email address first.';window.alert('Please enter your email address first.');return;}
  if(button?.disabled)return;
  if(button)button.disabled=true;
  if(status)status.textContent='Sending OTP…';
  try{
    const d=await request('/api/email-otp/send',{method:'POST',body:JSON.stringify({email,purpose:'registration'})});
    partnerEmailToken='';
    if($('partnerContinue'))$('partnerContinue').disabled=true;
    if(status)status.textContent=d.message||'OTP sent. Please check your inbox and spam folder.';
    window.alert(d.message||'OTP sent. Please check your inbox and spam folder.');
  }catch(e){
    if(status)status.textContent=e.message;
    window.alert(e.message);
  }finally{
    if(button)button.disabled=false;
  }
});
$('verifyPartnerOtp')?.addEventListener('click',async()=>{const email=$('partnerRegisterForm').elements.email.value.trim(),otp=$('partnerOtp').value.trim();try{const d=await request('/api/email-otp/verify',{method:'POST',body:JSON.stringify({email,purpose:'registration',otp})});partnerEmailToken=d.verificationToken;$('partnerContinue').disabled=false;$('partnerOtpStatus').textContent='Email verified successfully.';}catch(e){partnerEmailToken='';$('partnerContinue').disabled=true;$('partnerOtpStatus').textContent=e.message;}});
$('partnerRegisterForm')?.addEventListener('submit',async e=>{e.preventDefault();if(!partnerEmailToken){setMsg('partnerRegisterMessage','Please verify your email OTP first.');return;}const data=Object.fromEntries(new FormData(e.currentTarget));data.verificationToken=partnerEmailToken;try{const d=await request('/api/partner-registrations',{method:'POST',body:JSON.stringify(data)});sessionStorage.setItem('nds_partner_payment',JSON.stringify({reference:d.reference,role:d.role,fee:d.fee,name:data.name}));location.href='partner-payment.html';}catch(err){setMsg('partnerRegisterMessage',err.message);}});
$('closePartnerWelcome')?.addEventListener('click',closePartnerWelcome);$('continuePartnerWelcome')?.addEventListener('click',closePartnerWelcome);$('partnerWelcomeDialog')?.addEventListener('click',e=>{if(e.target===$('partnerWelcomeDialog'))closePartnerWelcome();});$('partnerWelcomeDialog')?.addEventListener('cancel',()=>{if(partnerAwarenessTimer){clearInterval(partnerAwarenessTimer);partnerAwarenessTimer=null;}});

const partnerLoginForm=$('partnerLoginForm');partnerLoginForm?.setAttribute('autocomplete','off');partnerLoginForm?.querySelectorAll('input').forEach(i=>i.setAttribute('autocomplete','off'));let explicitLoginClick=false;partnerLoginForm?.querySelector('button[type=submit]')?.addEventListener('click',()=>{explicitLoginClick=true;});partnerLoginForm?.addEventListener('submit',async e=>{e.preventDefault();if(!explicitLoginClick){setMsg('loginMessage','Please tap the Login button to continue.');return;}explicitLoginClick=false;const data=Object.fromEntries(new FormData(e.currentTarget));if(!data.partnerId||!data.password){setMsg('loginMessage','Enter both Partner ID and Password.');return;}const button=e.currentTarget.querySelector('button[type=submit]');if(button)button.disabled=true;try{const d=await request('/api/partner/login',{method:'POST',body:JSON.stringify(data)});token=d.token;sessionStorage.setItem('nds_partner_token',d.token);localStorage.setItem('nds_partner_token',d.token);showDashboard(d.partner);}catch(err){setMsg('loginMessage',err.message);}finally{if(button)button.disabled=false;}});
$('headerLogout')?.addEventListener('click',()=>{token='';partner=null;localStorage.removeItem('nds_partner_token');sessionStorage.removeItem('nds_partner_token');showGate();window.scrollTo({top:0,behavior:'smooth'});});
document.querySelectorAll('[data-open-partner]').forEach(b=>b.onclick=()=>{const role=b.dataset.openPartner;$('partnerRole').value=role;$('partnerRegisterTitle').textContent=role+' ID Application';$('partnerFee').textContent=role==='Retailer'?'₹299':'₹499';$('partnerRegisterDialog').showModal();});
$('closePartnerRegister')?.addEventListener('click',()=>$('partnerRegisterDialog').close());
$('partnerRole')?.addEventListener('change',()=>{if($('partnerFee'))$('partnerFee').textContent=$('partnerRole').value==='Distributor'?'₹499':'₹299';});
$('partnerBank')?.addEventListener('change',()=>{const bank=$('partnerBank').value,box=$('partnerQrBox'),img=$('partnerQrImage'),caption=$('partnerQrCaption');if(!bank){box.hidden=true;img.removeAttribute('src');caption.textContent='';return;}img.src=bank==='Airtel Payments Bank QR'?'airtel-qr.jpg':'paytm-qr.jpg';img.alt=bank;caption.textContent=bank;box.hidden=false;});
$('applyDialog')?.addEventListener('close',()=>{const box=$('formMessage');if(box)box.replaceChildren();});
$('applyForm')?.addEventListener('submit',async e=>{e.preventDefault();const responseBox=$('formMessage');if(responseBox)responseBox.replaceChildren();const submittedService=chosen;if(!submittedService)return;const submittedServiceId=String(submittedService.id);const data=Object.fromEntries(new FormData(e.currentTarget));data.serviceId=submittedService.id;data.serviceName=submittedService.name;data.category=submittedService.category;data.state=data.customerState;data.officialUrl=getOfficialServiceUrl(submittedService);try{const d=await request('/api/service-requests',{method:'POST',headers:{'Idempotency-Key':(crypto.randomUUID?crypto.randomUUID():String(Date.now())+'-'+Math.random())},body:JSON.stringify(data)});await loadWallet();/* A delayed response from a previous service must never appear in the newly opened service form. */if(!chosen||String(chosen.id)!==submittedServiceId||$('applyForm')?.dataset.id!==submittedServiceId)return;const box=$('formMessage');if(!box)return;box.replaceChildren();setMsg('formMessage',d.message+' Reference: '+d.reference);const a=document.createElement('a');a.href=d.officialUrl;a.target='_blank';a.rel='noopener';a.textContent=d.officialLinkLabel||'Open linked portal';box.appendChild(document.createElement('br'));box.appendChild(a);}catch(err){if(chosen&&String(chosen.id)===submittedServiceId)setMsg('formMessage',err.message);}});
const savedPartnerToken=sessionStorage.getItem('nds_partner_token')||localStorage.getItem('nds_partner_token')||'';
if(savedPartnerToken){
 token=savedPartnerToken;
 try{const session=await request('/api/partner/me');showDashboard(session.partner);}
 catch(err){token='';partner=null;sessionStorage.removeItem('nds_partner_token');localStorage.removeItem('nds_partner_token');showGate();showPartnerWelcome();}
}else{token='';partner=null;showGate();showPartnerWelcome();}
}

/* Main portal language UI: translates visible fixed interface copy; service records/API data are preserved. */
const ndsLanguageCopy={
en:{heroTitle:'Government & Digital Services',heroText:'A complete digital service platform for Retailers and Distributors. Access government and digital services, manage applications, track transactions and grow your business with reliable support — all from one platform.',login:'Retailer / Distributor Login',browse:'Find a service to apply',explore:'Explore Government & Digital Services',search:'Search service',state:'State / Union Territory',wallet:'Wallet & Commission',recharge:'Wallet Recharge',refresh:'Refresh Balance & History',history:'Wallet Transaction History',assistant:'NISAR Service Assistant',support:'Need help?',logout:'Logout',directory:'ALL INDIA SERVICE DIRECTORY',workspace:'Services Dashboard',commission:'Commission Summary'},
hi:{heroTitle:'सरकारी और डिजिटल सेवाएँ',heroText:'अपनी आवश्यक सरकारी या डिजिटल सेवा खोजें। आवेदन आधिकारिक सरकारी पोर्टल पर पूरा किया जाता है।',login:'रिटेलर / डिस्ट्रीब्यूटर लॉगिन',browse:'आवेदन के लिए सेवा खोजें',explore:'सरकारी और डिजिटल सेवाएँ देखें',search:'सेवा खोजें',state:'राज्य / केंद्र शासित प्रदेश',wallet:'वॉलेट और कमीशन',recharge:'वॉलेट रिचार्ज',refresh:'बैलेंस और हिस्ट्री रीफ्रेश करें',history:'वॉलेट लेन-देन इतिहास',assistant:'NISAR सेवा सहायक',support:'मदद चाहिए?',logout:'लॉगआउट',directory:'अखिल भारतीय सेवा निर्देशिका',workspace:'सेवा डैशबोर्ड',commission:'कमीशन सारांश'},
te:{heroTitle:'ప్రభుత్వ మరియు డిజిటల్ సేవలు',heroText:'మీకు అవసరమైన ప్రభుత్వ లేదా డిజిటల్ సేవను కనుగొనండి. దరఖాస్తును అధికారిక ప్రభుత్వ పోర్టల్‌లో పూర్తి చేయాలి.',login:'రిటైలర్ / డిస్ట్రిబ్యూటర్ లాగిన్',browse:'దరఖాస్తు కోసం సేవను కనుగొనండి',explore:'ప్రభుత్వ మరియు డిజిటల్ సేవలు',search:'సేవను వెతకండి',state:'రాష్ట్రం / కేంద్రపాలిత ప్రాంతం',wallet:'వాలెట్ మరియు కమిషన్',recharge:'వాలెట్ రీచార్జ్',refresh:'బ్యాలెన్స్ మరియు చరిత్రను రిఫ్రెష్ చేయండి',history:'వాలెట్ లావాదేవీల చరిత్ర',assistant:'NISAR సేవా సహాయకుడు',support:'సహాయం కావాలా?',logout:'లాగ్ అవుట్',directory:'అఖిల భారత సేవల డైరెక్టరీ',workspace:'సేవల డాష్‌బోర్డ్',commission:'కమిషన్ వివరాలు'},
ur:{heroTitle:'سرکاری اور ڈیجیٹل خدمات',heroText:'اپنی مطلوبہ سرکاری یا ڈیجیٹل سروس تلاش کریں۔ درخواست سرکاری پورٹل پر مکمل کی جاتی ہے۔',login:'ریٹیلر / ڈسٹری بیوٹر لاگ اِن',browse:'درخواست کے لیے سروس تلاش کریں',explore:'سرکاری اور ڈیجیٹل خدمات',search:'سروس تلاش کریں',state:'ریاست / مرکز کے زیر انتظام علاقہ',wallet:'والٹ اور کمیشن',recharge:'والٹ ریچارج',refresh:'بیلنس اور ہسٹری تازہ کریں',history:'والٹ لین دین کی ہسٹری',assistant:'NISAR سروس اسسٹنٹ',support:'مدد چاہیے؟',logout:'لاگ آؤٹ',directory:'آل انڈیا سروس ڈائریکٹری',workspace:'سروس ڈیش بورڈ',commission:'کمیشن کا خلاصہ'},
ml:{heroTitle:'സർക്കാർ, ഡിജിറ്റൽ സേവനങ്ങൾ',heroText:'ആവശ്യമായ സർക്കാർ അല്ലെങ്കിൽ ഡിജിറ്റൽ സേവനം കണ്ടെത്തുക. അപേക്ഷ ഔദ്യോഗിക സർക്കാർ പോർട്ടലിൽ പൂർത്തിയാക്കണം.',login:'റീട്ടെയിലർ / വിതരണക്കാരൻ ലോഗിൻ',browse:'അപേക്ഷിക്കാനുള്ള സേവനം കണ്ടെത്തുക',explore:'സർക്കാർ, ഡിജിറ്റൽ സേവനങ്ങൾ',search:'സേവനം തിരയുക',state:'സംസ്ഥാനം / കേന്ദ്രഭരണ പ്രദേശം',wallet:'വാലറ്റും കമ്മീഷനും',recharge:'വാലറ്റ് റീചാർജ്',refresh:'ബാലൻസും ചരിത്രവും പുതുക്കുക',history:'വാലറ്റ് ഇടപാട് ചരിത്രം',assistant:'NISAR സേവന സഹായി',support:'സഹായം വേണോ?',logout:'ലോഗ് ഔട്ട്',directory:'അഖിലേന്ത്യാ സേവന ഡയറക്ടറി',workspace:'സേവന ഡാഷ്ബോർഡ്',commission:'കമ്മീഷൻ സംഗ്രഹം'},
ta:{heroTitle:'அரசு மற்றும் டிஜிட்டல் சேவைகள்',heroText:'தேவையான அரசு அல்லது டிஜிட்டல் சேவையைக் கண்டறியவும். விண்ணப்பத்தை அதிகாரப்பூர்வ அரசு இணையதளத்தில் முடிக்க வேண்டும்.',login:'சில்லறை / விநியோகஸ்தர் உள்நுழைவு',browse:'விண்ணப்பிக்க சேவையைத் தேடுங்கள்',explore:'அரசு மற்றும் டிஜிட்டல் சேவைகள்',search:'சேவையைத் தேடுங்கள்',state:'மாநிலம் / யூனியன் பிரதேசம்',wallet:'வாலெட் மற்றும் கமிஷன்',recharge:'வாலெட் ரீசார்ஜ்',refresh:'இருப்பு மற்றும் வரலாற்றைப் புதுப்பிக்கவும்',history:'வாலெட் பரிவர்த்தனை வரலாறு',assistant:'NISAR சேவை உதவியாளர்',support:'உதவி தேவையா?',logout:'வெளியேறு',directory:'அகில இந்திய சேவை அடைவு',workspace:'சேவை டாஷ்போர்டு',commission:'கமிஷன் சுருக்கம்'},
kn:{heroTitle:'ಸರ್ಕಾರಿ ಮತ್ತು ಡಿಜಿಟಲ್ ಸೇವೆಗಳು',heroText:'ನಿಮಗೆ ಬೇಕಾದ ಸರ್ಕಾರಿ ಅಥವಾ ಡಿಜಿಟಲ್ ಸೇವೆಯನ್ನು ಹುಡುಕಿ. ಅರ್ಜಿಯನ್ನು ಅಧಿಕೃತ ಸರ್ಕಾರಿ ಪೋರ್ಟಲ್‌ನಲ್ಲಿ ಪೂರ್ಣಗೊಳಿಸಬೇಕು.',login:'ಚಿಲ್ಲರೆ / ವಿತರಕ ಲಾಗಿನ್',browse:'ಅರ್ಜಿ ಸಲ್ಲಿಸಲು ಸೇವೆ ಹುಡುಕಿ',explore:'ಸರ್ಕಾರಿ ಮತ್ತು ಡಿಜಿಟಲ್ ಸೇವೆಗಳು',search:'ಸೇವೆಯನ್ನು ಹುಡುಕಿ',state:'ರಾಜ್ಯ / ಕೇಂದ್ರಾಡಳಿತ ಪ್ರದೇಶ',wallet:'ವಾಲೆಟ್ ಮತ್ತು ಕಮಿಷನ್',recharge:'ವಾಲೆಟ್ ರೀಚಾರ್ಜ್',refresh:'ಬ್ಯಾಲೆನ್ಸ್ ಮತ್ತು ಇತಿಹಾಸ ರಿಫ್ರೆಶ್ ಮಾಡಿ',history:'ವಾಲೆಟ್ ವಹಿವಾಟಿನ ಇತಿಹಾಸ',assistant:'NISAR ಸೇವಾ ಸಹಾಯಕ',support:'ಸಹಾಯ ಬೇಕೇ?',logout:'ಲಾಗ್ ಔಟ್',directory:'ಅಖಿಲ ಭಾರತ ಸೇವಾ ಡೈರೆಕ್ಟರಿ',workspace:'ಸೇವೆಗಳ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್',commission:'ಕಮಿಷನ್ ಸಾರಾಂಶ'},
mr:{heroTitle:'सरकारी आणि डिजिटल सेवा',heroText:'आवश्यक सरकारी किंवा डिजिटल सेवा शोधा. अर्ज अधिकृत सरकारी पोर्टलवर पूर्ण करावा.',login:'रिटेलर / वितरक लॉगिन',browse:'अर्जासाठी सेवा शोधा',explore:'सरकारी आणि डिजिटल सेवा',search:'सेवा शोधा',state:'राज्य / केंद्रशासित प्रदेश',wallet:'वॉलेट आणि कमिशन',recharge:'वॉलेट रिचार्ज',refresh:'शिल्लक आणि इतिहास रिफ्रेश करा',history:'वॉलेट व्यवहार इतिहास',assistant:'NISAR सेवा सहाय्यक',support:'मदत हवी आहे?',logout:'लॉगआउट',directory:'अखिल भारतीय सेवा निर्देशिका',workspace:'सेवा डॅशबोर्ड',commission:'कमिशन सारांश'},
bn:{heroTitle:'সরকারি ও ডিজিটাল পরিষেবা',heroText:'প্রয়োজনীয় সরকারি বা ডিজিটাল পরিষেবা খুঁজুন। আবেদনটি সরকারি পোর্টালে সম্পূর্ণ করতে হবে।',login:'রিটেলার / ডিস্ট্রিবিউটর লগইন',browse:'আবেদনের জন্য পরিষেবা খুঁজুন',explore:'সরকারি ও ডিজিটাল পরিষেবা',search:'পরিষেবা খুঁজুন',state:'রাজ্য / কেন্দ্রশাসিত অঞ্চল',wallet:'ওয়ালেট ও কমিশন',recharge:'ওয়ালেট রিচার্জ',refresh:'ব্যালেন্স ও ইতিহাস রিফ্রেশ করুন',history:'ওয়ালেট লেনদেনের ইতিহাস',assistant:'NISAR পরিষেবা সহায়ক',support:'সাহায্য দরকার?',logout:'লগআউট',directory:'সর্বভারতীয় পরিষেবা ডিরেক্টরি',workspace:'পরিষেবা ড্যাশবোর্ড',commission:'কমিশনের সারাংশ'},
pa:{heroTitle:'ਸਰਕਾਰੀ ਅਤੇ ਡਿਜ਼ੀਟਲ ਸੇਵਾਵਾਂ',heroText:'ਆਪਣੀ ਲੋੜੀਂਦੀ ਸਰਕਾਰੀ ਜਾਂ ਡਿਜ਼ੀਟਲ ਸੇਵਾ ਲੱਭੋ। ਅਰਜ਼ੀ ਸਰਕਾਰੀ ਪੋਰਟਲ ਉੱਤੇ ਪੂਰੀ ਕਰੋ।',login:'ਰਿਟੇਲਰ / ਡਿਸਟ੍ਰੀਬਿਊਟਰ ਲੌਗਇਨ',browse:'ਅਰਜ਼ੀ ਲਈ ਸੇਵਾ ਲੱਭੋ',explore:'ਸਰਕਾਰੀ ਅਤੇ ਡਿਜ਼ੀਟਲ ਸੇਵਾਵਾਂ',search:'ਸੇਵਾ ਲੱਭੋ',state:'ਰਾਜ / ਕੇਂਦਰ ਸ਼ਾਸਿਤ ਪ੍ਰਦੇਸ਼',wallet:'ਵਾਲਿਟ ਅਤੇ ਕਮਿਸ਼ਨ',recharge:'ਵਾਲਿਟ ਰੀਚਾਰਜ',refresh:'ਬਕਾਇਆ ਅਤੇ ਇਤਿਹਾਸ ਤਾਜ਼ਾ ਕਰੋ',history:'ਵਾਲਿਟ ਲੈਣ-ਦੇਣ ਦਾ ਇਤਿਹਾਸ',assistant:'NISAR ਸੇਵਾ ਸਹਾਇਕ',support:'ਮਦਦ ਚਾਹੀਦੀ ਹੈ?',logout:'ਲੌਗ ਆਉਟ',directory:'ਆਲ ਇੰਡੀਆ ਸੇਵਾ ਡਾਇਰੈਕਟਰੀ',workspace:'ਸੇਵਾ ਡੈਸ਼ਬੋਰਡ',commission:'ਕਮਿਸ਼ਨ ਸੰਖੇਪ'}
};

const ndsOriginalTextNodes=new WeakMap();
function ndsCaptureDashboardText(){
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;
 while((n=walker.nextNode())){const p=n.parentElement;if(p&&!p.closest('script,style,textarea,input,select,option,.brand,#services,#filters,#agentMessages')&&!ndsOriginalTextNodes.has(n))ndsOriginalTextNodes.set(n,n.nodeValue);}
}
async function ndsTranslateDashboardText(){
 const lang=$('language')?.value||'en';
 const excluded='script,style,textarea,input,select,option,.brand,#services,#filters,#agentMessages';
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 const nodes=[];let node;
 while((node=walker.nextNode())){
  const parent=node.parentElement;if(!parent||parent.closest(excluded))continue;
  const original=ndsOriginalTextNodes.get(node)??node.nodeValue;
  if(!original.trim()||original.trim().length<2)continue;
  if(!ndsOriginalTextNodes.has(node))ndsOriginalTextNodes.set(node,original);
  nodes.push({node,original});
 }
 if(lang==='en'){nodes.forEach(x=>x.node.nodeValue=x.original);return;}
 const unique=[...new Set(nodes.map(x=>x.original.trim()))];
  const translations=await ndsTranslateTexts(lang,unique,'dashboard');
  if(lang!==($('language')?.value||'en'))return;
  nodes.forEach(x=>{const lead=x.original.match(/^\s*/)?.[0]||'',trail=x.original.match(/\s*$/)?.[0]||'';x.node.nodeValue=lead+(translations[x.original.trim()]||x.original.trim())+trail;});
}

function ndsApplyLanguage(){
 ndsCaptureDashboardText();
 const lang=$('language')?.value||'en',t=ndsLanguageCopy[lang]||ndsLanguageCopy.en;
 const put=(selector,key)=>{const el=document.querySelector(selector);if(el&&t[key])el.textContent=t[key];};
 put('#heroTitle','heroTitle');put('#heroText','heroText');put('#headerPartnerLogin','login');put('#headerLogout','logout');
 put('#browseTitle','browse');put('.service-browser-title h2','explore');put('.service-browser-title .eyebrow','directory');
 put('#walletPanel .wallet-top h2','wallet');put('#refreshWallet','refresh');put('#walletPanel .wallet-history-head h3','history');
 put('#serviceAgent .agent-head b','assistant');put('#dashboardSupport h2','support');
 const search=$('search');if(search)search.placeholder=t.search;
 const stateLabel=document.querySelector('#state')?.closest('label');if(stateLabel&&t.state)stateLabel.firstChild.textContent=t.state;
 document.documentElement.lang=lang;
 if(all.length)render();
 const ph={en:'Ask about any government or digital service...',hi:'किसी भी सरकारी या डिजिटल सेवा के बारे में पूछें...',te:'ఏదైనా ప్రభుత్వ లేదా డిజిటల్ సేవ గురించి అడగండి...',ur:'کسی بھی سرکاری یا ڈیجیٹل سروس کے بارے میں پوچھیں...',ml:'ഏതെങ്കിലും സർക്കാർ അല്ലെങ്കിൽ ഡിജിറ്റൽ സേവനത്തെക്കുറിച്ച് ചോദിക്കൂ...',ta:'எந்த அரசு அல்லது டிஜிட்டல் சேவையைப் பற்றியும் கேளுங்கள்...',kn:'ಯಾವುದೇ ಸರ್ಕಾರಿ ಅಥವಾ ಡಿಜಿಟಲ್ ಸೇವೆಯ ಬಗ್ಗೆ ಕೇಳಿ...',mr:'कोणत्याही सरकारी किंवा डिजिटल सेवांबद्दल विचारा...',bn:'যেকোনো সরকারি বা ডিজিটাল পরিষেবা সম্পর্কে জিজ্ঞাসা করুন...',pa:'ਕਿਸੇ ਵੀ ਸਰਕਾਰੀ ਜਾਂ ਡਿਜੀਟਲ ਸੇਵਾ ਬਾਰੇ ਪੁੱਛੋ...'};
 const question=$('agentQuestion');if(question)question.placeholder=ph[lang]||ph.en;
 const clear=$('agentClear');if(clear)clear.textContent=({hi:'साफ करें',te:'తొలగించు',ur:'صاف کریں',ml:'മായ്ക്കുക',ta:'அழி',kn:'ಅಳಿಸಿ',mr:'पुसून टाका',bn:'মুছুন',pa:'ਸਾਫ਼ ਕਰੋ'})[lang]||'Clear';
 ndsTranslateDashboardText();
}
$('language')?.addEventListener('change',ndsApplyLanguage);
document.addEventListener('DOMContentLoaded',ndsApplyLanguage);

document.addEventListener('DOMContentLoaded',init);

$('state')?.addEventListener('change',()=>{active='All';render();});


// Live partner counters and rotating partner-experience highlights.
const ndsReviewParts={
 Retailer:{
  open:['The service directory makes it easier to','I find the partner workspace useful for','The application tools help me to','Having services in one place makes it simpler to','The wallet and history section is helpful when I','The service categories make it convenient to','The portal layout helps me','I appreciate having a clear way to','For my day-to-day customer work, it is useful to','The online workspace gives me a convenient way to'],
  detail:['find the right service for a customer','review the steps before starting an application','keep track of service requests and payments','check transaction details after a customer request','guide customers through available digital services','organise routine work from a single dashboard','look up service information without switching between many pages','review my wallet activity and service deductions','locate support information when I need assistance','manage customer service tasks more consistently'],
  end:['The overall process feels clear and organised.','It is a practical help during busy working hours.','The arrangement makes routine tasks easier to follow.','I can explain the next steps to customers more confidently.','It brings useful information together in one place.','The clear presentation makes everyday work more manageable.']
 },
 Distributor:{
  open:['The partner dashboard is useful for','I appreciate the convenient way to','The service directory helps our team','Having account information together makes it easier to','The portal gives us a clear view for','The organised workspace is helpful when','The available partner tools make it simpler to','I find the service categories useful for','The account and transaction sections help with','For coordinating our retailer network, it is useful to'],
  detail:['review activity across our partner network','locate service information for different customer needs','keep service and transaction details organised','guide retailers towards the right service options','check account activity and available support details','follow customer requests through the application process','review wallet and commission information separately','coordinate routine digital service work','find the information needed to support our retailers','manage common partner tasks from one workspace'],
  end:['The overall layout is clear and practical.','It makes routine coordination more manageable.','The information is arranged in a straightforward way.','This is a useful addition to our daily workflow.','It helps keep important steps easy to follow.','The single workspace is convenient for regular operations.']
 }
};
const ndsReviewItems=[];
for(const role of ['Retailer','Distributor']){
 const parts=ndsReviewParts[role];
 for(let i=0;i<520;i++){
  const message=parts.open[i%10]+' '+parts.detail[Math.floor(i/10)%10]+'. '+parts.end[Math.floor(i/100)%6];
  ndsReviewItems.push({role,message});
 }
}
let ndsReviewIndex=0;
let ndsLiveReviews=[];
function ndsRotateReview(){
 // Always show all 99 illustrative examples first, then cycle through real partner feedback.
 const samples=ndsReviewItems.slice(0,99);
 const pool=[...samples,...ndsLiveReviews];
 if(!pool.length)return;
 const item=pool[ndsReviewIndex%pool.length];
 ndsReviewIndex++;
 document.querySelectorAll('[data-nds-reviews]').forEach(section=>{
  const msg=section.querySelector('[data-review-message]'),by=section.querySelector('[data-review-by]');
  if(msg)msg.textContent=item.message;
  if(by)by.textContent=item.isLive?(item.partnerName+' • '+item.role+' • Verified partner feedback'):(item.role+' • Illustrative example');
 });
}
async function ndsLoadPartnerStats(){
 try{const r=await fetch(API_BASE+'/api/public/partner-stats',{cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();
  document.querySelectorAll('[data-nds-counts]').forEach(section=>{for(const key of ['total','retailers','distributors']){const el=section.querySelector('[data-count="'+key+'"]');if(el)el.textContent=Number(d[key]||0).toLocaleString('en-IN')}});
 }catch{}
}
async function ndsLoadFeedback(section){
 try{
  const r=await fetch(API_BASE+'/api/public/feedback',{cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();
  if(Array.isArray(d.items)){
   ndsLiveReviews=d.items.map(item=>({message:String(item.message||''),role:String(item.role||'Partner'),partnerName:String(item.partnerName||'Registered partner'),isLive:true})).filter(item=>item.message);
  }
 }catch{}
}
document.addEventListener('DOMContentLoaded',()=>{
 const agentLauncher=document.getElementById('agentLauncher'),agentPanel=document.getElementById('serviceAgent');
 if(agentLauncher&&agentPanel){agentLauncher.addEventListener('click',()=>{const opening=agentPanel.hidden;agentPanel.hidden=!opening;agentLauncher.setAttribute('aria-expanded',String(opening));});}const helpNav=document.getElementById('navHelpAssistant');if(helpNav&&agentPanel){helpNav.addEventListener('click',ev=>{ev.preventDefault();agentPanel.hidden=false;agentLauncher?.setAttribute('aria-expanded','true');agentPanel.scrollIntoView({behavior:'smooth',block:'start'});});}
 document.querySelectorAll('.nds-gallery-track').forEach(track=>{const galleryImages=[...track.querySelectorAll('img')];if(!galleryImages.length)return;let galleryIndex=0;galleryImages.forEach((img,i)=>img.classList.toggle('is-active',i===0));setInterval(()=>{galleryImages[galleryIndex].classList.remove('is-active');galleryIndex=(galleryIndex+1)%galleryImages.length;galleryImages[galleryIndex].classList.add('is-active');},1000);});
 ndsLoadPartnerStats();ndsRotateReview();setInterval(ndsLoadPartnerStats,10000);setInterval(ndsRotateReview,1000);
 const sections=[...document.querySelectorAll('[data-nds-reviews]')];
 sections.forEach(section=>{
  ndsLoadFeedback(section);setInterval(()=>ndsLoadFeedback(section),30000);
  const form=section.querySelector('[data-feedback-form]');if(!form)return;
  form.addEventListener('submit',async ev=>{ev.preventDefault();const status=section.querySelector('[data-feedback-status]'),submit=form.querySelector('button[type="submit"]');
   const auth=token||sessionStorage.getItem('nds_partner_token')||localStorage.getItem('nds_partner_token')||'';
   if(!auth){status.textContent='Please log in with your approved Retailer or Distributor ID before submitting feedback.';return}
   submit.disabled=true;status.textContent='Submitting…';
   try{const fd=new FormData(form);const response=await fetch(API_BASE+'/api/partner/feedback',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+auth},body:JSON.stringify({rating:Number(fd.get('rating')),message:String(fd.get('message')||'')})});
    const result=await response.json();if(!response.ok)throw Error(result.message||'Could not submit feedback.');form.reset();status.textContent=result.message||'Feedback submitted.';await ndsLoadFeedback(section);
   }catch(err){status.textContent=err.message||'Please try again after logging in.'}finally{submit.disabled=false}
  });
 });
});
