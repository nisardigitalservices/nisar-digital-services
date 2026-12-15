const express=require('express'),cors=require('cors'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const {Pool}=require('pg');
const {notifyPartner,notifyApprovedPartners}=require('./whatsapp');
const catalog=require('./services.json'),pvcCatalog=require('./pvc-catalog.json'),app=express();
app.use(cors());app.use(express.json({limit:'4mb'}));
if(!process.env.DATABASE_URL) console.warn('WARNING: DATABASE_URL missing; API will not start.');
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_URL?{rejectUnauthorized:false}:false,max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:15000});
const defaults={partners:[],wallet:{requests:[],wallets:{},commissionBalances:{},history:[],pvcFormFeesPaid:{}},services:[],resets:[],catalog:[],emailOtps:[],pvcOrders:[],documentEntries:[],documentFeesPaid:{},announcements:[],feedback:[]};
function pvcAadhaarKey(){const v=String(process.env.PVC_AADHAAR_ENCRYPTION_KEY||'');if(!/^[0-9a-fA-F]{64}$/.test(v))throw new Error('PVC_AADHAAR_ENCRYPTION_KEY must be a 64-character hex key.');return Buffer.from(v,'hex');}
function encryptAadhaar(value){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',pvcAadhaarKey(),iv);const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return {iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};}
function decryptAadhaar(box){const decipher=crypto.createDecipheriv('aes-256-gcm',pvcAadhaarKey(),Buffer.from(box.iv,'base64'));decipher.setAuthTag(Buffer.from(box.tag,'base64'));return Buffer.concat([decipher.update(Buffer.from(box.data,'base64')),decipher.final()]).toString('utf8');}
// Import old JSON data only when a database key does not exist. Existing Neon data is never overwritten.
function readLegacy(file,fallback){
 const candidates=[process.env.DATA_DIR?path.join(process.env.DATA_DIR,file):null,path.join(__dirname,file)].filter(Boolean);
 for(const candidate of candidates){
  try { const value=JSON.parse(fs.readFileSync(candidate,'utf8')); if(value!==null&&value!==undefined)return value; } catch {}
 }
 return fallback;
}
const legacyState={
 partners:readLegacy('partner-registrations.json',[]),
 wallet:readLegacy('recharge-data.json',defaults.wallet),
 services:readLegacy('service-requests.json',[]),
 resets:readLegacy('password-reset-requests.json',[])
};
async function initDb(){
 if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required. Add Neon Primary connection string in Render.');
 await pool.query(`CREATE TABLE IF NOT EXISTS nds_app_state (state_key TEXT PRIMARY KEY, state_value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
 const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT pg_advisory_xact_lock(hashtext('nisar-digital-services-init'))");
 for(const k of Object.keys(defaults)) {
   const value=legacyState[k]===undefined?defaults[k]:legacyState[k];
   await c.query('INSERT INTO nds_app_state(state_key,state_value) VALUES($1,$2::jsonb) ON CONFLICT(state_key) DO NOTHING',[k,JSON.stringify(value)]);
 }
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
}
async function getState(k){const r=await pool.query('SELECT state_value FROM nds_app_state WHERE state_key=$1',[k]);return r.rows[0]?.state_value??defaults[k]}
async function updateState(k,fn){const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query('SELECT state_value FROM nds_app_state WHERE state_key=$1 FOR UPDATE',[k]);const v=fn(r.rows[0]?.state_value??defaults[k]);await c.query('UPDATE nds_app_state SET state_value=$2::jsonb,updated_at=NOW() WHERE state_key=$1',[k,JSON.stringify(v)]);await c.query('COMMIT');return v}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
const getPartners=()=>getState('partners'),getWallet=()=>getState('wallet'),getServices=()=>getState('services'),getResets=()=>getState('resets'),getPvcOrders=()=>getState('pvcOrders');
async function getCatalog(){
  // Preserve database-only additions, apply this release's explicitly revised service
  // records, and restore missing bundled entries without replacing unrelated records.
  const saved=await getState('catalog');
  let merged=Array.isArray(saved)?saved.slice():[];
  const excludedIds=new Set(['new-2501','new-2502']);
  const excludedNames=new Set(['andhra pradesh electricity bill payment — apepdcl','andhra pradesh electricity bill payment — apspdcl']);
  merged=merged.filter(x=>!excludedIds.has(String(x&&x.id||''))&&!excludedNames.has(String(x&&x.name||'').trim().toLowerCase()));
  const releaseIds=new Set(['new-20261212-05','new-20261212-06','new-20261212-11','new-20261212-12','new-20261212-13','new-20261212-sp01','new-20261212-gsws01','new-2501','new-2502','new-2503','new-2505']);
  const bundled=Array.isArray(catalog.services)?catalog.services:[];
  for(const item of bundled){
    const id=String(item&&item.id||'');
    const name=String(item&&item.name||'').trim().toLowerCase();
    const index=merged.findIndex(x=>String(x&&x.id||'')===id || (name&&String(x&&x.name||'').trim().toLowerCase()===name));
    if(index>=0){if(releaseIds.has(id))merged[index]={...merged[index],...item};}
    else merged.push(item);
  }
  return merged;
}
function admin(req,res,next){if(!process.env.ADMIN_PIN)return res.status(503).json({message:'ADMIN_PIN not configured on Render'});if(req.get('x-admin-pin')!==process.env.ADMIN_PIN)return res.status(401).json({message:'Invalid Admin PIN'});next()}
function hash(p,s){return crypto.scryptSync(p,s,64).toString('hex')}
function tokenFor(id){if(!process.env.AUTH_SECRET)throw Error('AUTH_SECRET is not configured');const payload=Buffer.from(JSON.stringify({id,exp:Date.now()+7*86400000})).toString('base64url');const sig=crypto.createHmac('sha256',process.env.AUTH_SECRET).update(payload).digest('base64url');return payload+'.'+sig}
async function partnerAuth(req,res,next){try{if(!process.env.AUTH_SECRET)throw Error('AUTH_SECRET missing');const t=(req.get('authorization')||'').replace(/^Bearer\s+/i,'');const [p,sig]=t.split('.');if(!p||!sig)throw Error();const expected=crypto.createHmac('sha256',process.env.AUTH_SECRET).update(p).digest('base64url');if(sig.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))throw Error();const x=JSON.parse(Buffer.from(p,'base64url').toString());if(x.exp<Date.now())throw Error();const partner=(await getPartners()).find(a=>a.partnerId===x.id&&a.status==='Approved');if(!partner)throw Error();req.partner=partner;next()}catch{return res.status(401).json({message:'Please login again with your approved Partner ID and password.'})}}
function officialUrl(service){const n=String(typeof service==='string'?service:service?.name||'').toLowerCase();const configured=typeof service==='object'&&service?String(service.officialUrl||''):'';if(/^https:\/\//i.test(configured))return configured;if(/pm.?fasal|fasal bima|crop insurance/.test(n))return 'https://pmfby.gov.in/';if(/agristack|apfr|farmer registry.*andhra/.test(n))return 'https://apfr.agristack.gov.in/farmer-registry-ap/#/';if(/flight|air ticket/.test(n))return 'https://www.air.irctc.co.in/';if(/apsrtc|andhra.*bus/.test(n))return 'https://www.apsrtconline.in/oprs-web/guest/home.do?h=1';if(/tgsrtc|telangana.*bus/.test(n))return 'https://tgsrtc.telangana.gov.in/';if(/tnstc|tamil.*bus/.test(n))return 'https://www.tnstc.in/';return 'https://igod.gov.in/'}
function feeFor(service){if(Number.isFinite(Number(service.entryCharge)))return Math.max(0,Number(service.entryCharge));return 30}
function commissionFor(role,charge,service){const r=String(role||'').trim().toLowerCase();if(Number.isFinite(Number(service?.retailerCommission))||Number.isFinite(Number(service?.distributorCommission)))return r==='retailer'?Number(service.retailerCommission||0):r==='distributor'?Number(service.distributorCommission||0):0;return Number(charge)>0?(r==='retailer'?3:r==='distributor'?5:0):0}
function commissionBalanceFor(d,m){return Number((d.commissionBalances||{})[String(m)]||0)}
async function sendEmail(to,subject,textBody){
 if(!to) throw new Error('Applicant email address is missing.');
 const smtpHost=process.env.SMTP_HOST;
 const smtpPort=Number(process.env.SMTP_PORT||465);
 const smtpUser=process.env.SMTP_USER;
 const smtpPass=process.env.SMTP_PASS;
 if(smtpHost&&smtpUser&&smtpPass){
  const nodemailer=require('nodemailer');
  const transporter=nodemailer.createTransport({host:smtpHost,port:smtpPort,secure:String(process.env.SMTP_SECURE||'').toLowerCase()==='true'||smtpPort===465,auth:{user:smtpUser,pass:smtpPass},connectionTimeout:15000,greetingTimeout:15000,socketTimeout:20000});
  const from=process.env.SMTP_FROM||`NISAR DIGITAL SERVICES <${smtpUser}>`;
  return transporter.sendMail({from,to,subject,text:textBody});
 }
 // Optional fallback for deployments that intentionally use Brevo instead of Gmail SMTP.
 const apiKey=process.env.BREVO_API_KEY,senderEmail=process.env.BREVO_SENDER_EMAIL;
 if(apiKey&&senderEmail){
  const response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'accept':'application/json','api-key':apiKey,'content-type':'application/json'},body:JSON.stringify({sender:{name:process.env.BREVO_SENDER_NAME||'NISAR DIGITAL SERVICES',email:senderEmail},to:[{email:to}],subject,textContent:textBody}),signal:AbortSignal.timeout(20000)});
  const responseText=await response.text();
  if(!response.ok)throw new Error('Brevo API request failed ('+response.status+'): '+responseText.slice(0,500));
  try{return JSON.parse(responseText)}catch{return {accepted:true}}
 }
 throw new Error('Email is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM in Render, or configure BREVO_API_KEY and BREVO_SENDER_EMAIL.');
}

const emailHash=(code,salt)=>crypto.createHash('sha256').update(String(salt)+':'+String(code)).digest('hex');
function encryptSecret(value){const key=crypto.createHash('sha256').update(String(process.env.AUTH_SECRET||'')).digest();const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);const body=Buffer.concat([c.update(String(value),'utf8'),c.final()]);return [iv.toString('hex'),c.getAuthTag().toString('hex'),body.toString('hex')].join(':')}
function decryptSecret(value){const [iv,tag,body]=String(value).split(':');const key=crypto.createHash('sha256').update(String(process.env.AUTH_SECRET||'')).digest();const d=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'hex'));d.setAuthTag(Buffer.from(tag,'hex'));return Buffer.concat([d.update(Buffer.from(body,'hex')),d.final()]).toString('utf8')}

app.get('/',(q,s)=>s.send('Government & Digital Services Portal API running'));
app.get('/api/health',async(q,s)=>{try{await pool.query('SELECT 1');const items=await getCatalog();s.json({ok:true,database:'connected',services:items.length})}catch(e){s.status(503).json({ok:false,database:'disconnected'})}});
function serviceGuidance(item){
 const name=String(item.name||'Government service'), cat=String(item.category||'');
 const n=name.toLowerCase();
 let lines=[];
 if(/pan/.test(n)){lines=['PAN service: use the correct option for a new PAN, correction/update or reprint.','Keep identity proof, address proof, date-of-birth proof and a clear photograph/signature ready as required for your case.','Enter your name and date of birth exactly as shown on your supporting documents.','Review the details before submitting and save the acknowledgement/reference number.'];}
 else if(/aadhaar|aadhar/.test(n)){lines=['Aadhaar service: first identify whether you need enrolment, demographic update, mobile/email update or download/status assistance.','For an update, carry the relevant supporting document; biometric changes generally require an authorised enrolment/update centre.','Check the details carefully and keep the acknowledgement/URN/EID for tracking.'];}
 else if(/ration|rice card|food security/.test(n)){lines=['Ration Card service: choose the correct state service for a new card, member addition/deletion, correction or status check.','Keep family-member details, address proof and identity documents ready; the exact document list depends on the state and service.','Submit accurate household details and save the application/reference number.'];}
 else if(/voter|elector|epic/.test(n)){lines=['Voter service: identify whether this is new voter registration, correction, address shifting or replacement EPIC.','Keep age proof and current address proof ready, along with a recent photograph if requested.','Check the electoral details carefully and save the reference number for tracking.'];}
 else if(/driving licence|driving license|learner.?s licence|learner.?s license|vehicle|registration certificate|\brc\b/.test(n)){lines=['Transport service: confirm whether you need a learner licence, driving licence, renewal, duplicate, address change or vehicle RC-related service.','Keep the relevant identity/address proof and vehicle or licence details ready.','Some services require an appointment, document verification, fee payment or a test; follow the instructions shown during the application.','Save the application number and receipt.'];}
 else if(/birth|death certificate/.test(n)){lines=['Certificate service: apply through the relevant local registration authority for the place where the event was registered.','Keep the registration details, date and place of the event, applicant identity and supporting records ready.','If the record is not found, the local registrar may require additional verification. Save the application/reference number.'];}
 else if(/ayushman|pmjay|health card|abha/.test(n)){lines=['Health-card service: first check the correct scheme and eligibility for the applicant.','Keep Aadhaar or another accepted identity document and any required family/ration-card details ready.','Complete identity verification only on the authorised process and save the card/application reference.'];}
 else if(/farmer|agri|kisan|pm.?kisan|crop|pmfby|insurance/.test(n)){lines=['Farmer service: confirm the scheme, state and purpose (registration, e-KYC, land/record update, benefit or claim).','Keep farmer identity, mobile number, bank/land or crop details and supporting records ready as required by the scheme.','Check spelling, land and crop details carefully; save the acknowledgement or registration number.'];}
 else if(/passport/.test(n)){lines=['Passport service: identify whether this is a fresh passport, re-issue, renewal or correction.','Keep proof of date of birth, address proof and other documents required for your application category ready.','Complete the form carefully; appointment and in-person document/police verification may be required. Save the application reference.'];}
 else {lines=[name+': this service is listed under '+(cat||'Government services')+'.','First confirm that you have selected the correct service and the correct state/department.','Keep identity proof, address proof and any service-specific supporting documents ready. The exact requirements, eligibility and government fee depend on the department and applicant details.','Enter details exactly as shown on documents, review before submission, and save the acknowledgement/reference number for status tracking.'];}
 const note=String(item.note||'').trim();
 if(note && !/check the official department portal/i.test(note)) lines.push(note);
 return lines.join(' ');
}

const NDS_LANGUAGES={en:'English',hi:'Hindi',te:'Telugu',ur:'Urdu',ml:'Malayalam',ta:'Tamil',kn:'Kannada',mr:'Marathi',bn:'Bengali',pa:'Punjabi'};
async function geminiGenerate(prompt){
 const key=process.env.GEMINI_API_KEY;
 if(!key) return null;
 const model=process.env.GEMINI_MODEL||'gemini-2.5-flash';
 const url=`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
 const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{temperature:0.1,maxOutputTokens:4096}})});
 const payload=await response.json().catch(()=>({}));
 if(!response.ok) throw new Error(payload.error?.message||`Gemini request failed (${response.status})`);
 return payload.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join('').trim()||null;
}
app.post('/api/assistant/ask',async(q,s)=>{
 try{
  const question=String((q.body||{}).question||'').trim().slice(0,500);
  let language=String((q.body||{}).language||'').toLowerCase();
  if(question.length<2)return s.status(400).json({message:'Please type a question.'});
  const lower=question.toLowerCase();
  // Auto-detect the language from the customer's latest message every turn.
  // Script detection takes priority; Latin-script Hinglish is detected from common Hindi words.
  if(/[\u0900-\u097F]/.test(question)) language='hi';
  else if(/[\u0C00-\u0C7F]/.test(question)) language='te';
  else if(/[\u0B80-\u0BFF]/.test(question)) language='ta';
  else if(/[\u0C80-\u0CFF]/.test(question)) language='kn';
  else if(/[\u0D00-\u0D7F]/.test(question)) language='ml';
  else if(/[\u0980-\u09FF]/.test(question)) language='bn';
  else if(/[\u0A00-\u0A7F]/.test(question)) language='pa';
  else if(/[\u0600-\u06FF]/.test(question)) language='ur';
  else if(/\b(kaise|kese|hai|hain|ho|aap|ap|mujhe|mera|mere|kitna|kitne|chahiye|batao|bataye|kya|kyun|kyu|paisa|paise|ka|ki|ke|mein|me|se|bhai|accha|achha|theek|nahi|nahin|haan|han)\b/i.test(lower)) language='hinglish';
  else language='en';
  const langName=language==='hinglish'?'natural Hinglish written in Latin script':(NDS_LANGUAGES[language]||'English');
  const liveCatalog=await getCatalog();

  // Count only when the customer explicitly asks for the number of services.
  // Words such as "kitna/ketna" alone are price questions, not count questions.
  const countIntent=/(?:\btotal\s+(?:number\s+of\s+)?services?\b|\bhow many\s+services?\b|\bnumber of\s+services?\b|\bcount of\s+services?\b|\bservice count\b|\bservices?\s+(?:kitne|kitni|ketne|ketni)\b|\b(?:kitne|kitni|ketne|ketni)\s+services?\b|कुल\s*(?:कितनी|कितने)\s*सेव(?:ाएँ|ाएं)|कितनी\s*सेव(?:ाएँ|ाएं)|कितने\s*सेव(?:ाएँ|ाएं)|మొత్తం\s*సేవలు|ఎన్ని\s*సేవలు|மொத்த\s*சேவைகள்|எத்தனை\s*சேவைகள்)/i.test(lower);
  if(countIntent){
   const count=liveCatalog.length;
   const answer=(language==='hi'||/[अ-ह]/.test(question)||/\b(kitne|ketne|kitni|ketni)\b/.test(lower))
    ?`NISAR DIGITAL SERVICES के Live Catalogue में अभी कुल ${count.toLocaleString('en-IN')} सेवाएँ उपलब्ध हैं।`
    :(language==='te'||/[ఀ-౿]/.test(question))
    ?`NISAR DIGITAL SERVICES Live Catalogueలో ప్రస్తుతం మొత్తం ${count.toLocaleString('en-IN')} సేవలు ఉన్నాయి.`
    :`The NISAR DIGITAL SERVICES live catalogue currently contains ${count.toLocaleString('en-IN')} services.`;
   return s.json({answer,services:[]});
  }

  // PVC card questions must be answered from the PVC catalogue, never from unrelated service matches.
  const pvcIntent=/\bp\.?\s*v\.?\s*c\.?\b|पीवीसी|పీవీసీ|பிவிசி|plastic card/i.test(lower);
  if(pvcIntent){
   const cards=(Array.isArray(pvcCatalog)?pvcCatalog:[]).flatMap(g=>(g.cards||[]).map(name=>({name,category:g.category})));
   const cardRules=[
    {rx:/\b(voter|votar|vote|epic)\b|वोटर|मतदाता|ఓటరు|வாக்காளர்/i,match:/voter id|digital epic/i},
    {rx:/\b(aadhaar|aadhar)\b|आधार|ఆధార్|ஆதார்/i,match:/aadhaar/i},
    {rx:/\bpan\b|पैन|పాన్/i,match:/^pan card/i},
    {rx:/\b(driving|dl)\b|licen[cs]e|ड्राइविंग|లైసెన్స్/i,match:/driving licence/i},
    {rx:/\b(rc|r\.c\.)\b|vehicle|registration certificate|वाहन|ఆర్సీ/i,match:/vehicle registration certificate/i},
    {rx:/ration|rice card|राशन|రేషన్/i,match:/rice card|ration/i},
    {rx:/ayushman|आयुष्मान|ఆయుష్మాన్/i,match:/ayushman bharat/i}
   ];
   const selected=cardRules.find(rule=>rule.rx.test(lower));
   const relevant=selected?cards.filter(card=>selected.match.test(card.name)):cards.filter(card=>/^(Aadhaar|PAN|Voter ID|Driving Licence|Vehicle Registration Certificate)/i.test(card.name));
   const cardName=selected?(relevant[0]?.name||'the requested card'):'PVC card';
   const asksPrice=/(price|cost|charge|rate|paisa|paise|kitna|ketna|kitne|ketne|कितना|कीमत|दाम|पैसा|చార్జ్|ధర|விலை)/i.test(lower);
   const asksHow=/how|apply|process|kaise|kese|karna|karein|karen|कैसे|आवेदन|अप्लाई|ఎలా|செய்வது/i.test(lower);
   if(!selected && !asksPrice && !asksHow){
    const answer=(language==='hi'||/[अ-ह]/.test(question))?'किस PVC कार्ड के बारे में जानकारी चाहिए—Aadhaar, PAN, Voter ID, Driving Licence या RC?':'Which PVC card do you need help with—Aadhaar, PAN, Voter ID, Driving Licence or RC?';
    return s.json({answer,services:[]});
   }
   const processText='Open the PVC Cards / PVC Card Delivery section on the NISAR website. Choose the required card type, complete the order form, select quantity, review the amount shown and place the order. Do not send card numbers, Aadhaar numbers, OTPs or passwords in chat.';
   const priceText='The NISAR website currently displays ₹300 per PVC card. This is the NISAR portal order price, not a government fee. Confirm the final amount shown in the PVC order screen before payment.';
   const prompt=`You are a warm, natural NISAR DIGITAL SERVICES customer-support assistant. Reply in ${langName}, matching the customer's latest message language and writing script. For Hinglish written in Latin letters, reply in Latin-script Hinglish (do not switch to formal English or Devanagari Hindi). Re-detect language independently on every message; if the customer switches language, switch with them. Do not let the UI language selector override the language actually used in the customer's message. Answer ONLY this customer's PVC card question. The customer asked: "${question}". Relevant PVC card type: ${cardName}. Matching PVC catalogue item(s): ${JSON.stringify(relevant.slice(0,3))}. Verified current website order flow: ${processText}. Verified current website PVC price shown in app.js: ${priceText}. If the customer asks how to apply, explain the steps clearly. If the customer asks price, state ₹300 per card and clearly distinguish portal order price from government fee. If no card type was specified, give the general process and ask which card type they want. Do not show unrelated services, especially Ration Card applications unless the customer explicitly asks for Ration PVC. Never claim to submit an application in chat. Never ask for sensitive numbers or OTPs.`;
   let answer=null;try{answer=await geminiGenerate(prompt)}catch(e){console.error('PVC assistant AI error:',e.message)}
   if(!answer){
    const hi=language==='hi'||/[अ-ह]/.test(question);
    answer=hi
     ?`${selected?cardName+' के ':''}PVC कार्ड के लिए वेबसाइट में PVC Cards / PVC Card Delivery खोलें, कार्ड चुनें, ऑर्डर फॉर्म भरें, मात्रा चुनें और दिखाई गई कीमत देखकर ऑर्डर करें। वेबसाइट पर कीमत ₹300 प्रति कार्ड दिखाई गई है। यह NISAR पोर्टल ऑर्डर कीमत है, सरकारी फीस नहीं।`
     :`To order ${selected?cardName+' ':''}PVC card, open PVC Cards / PVC Card Delivery, choose the card, complete the order form, select quantity and review the amount. The website currently displays ₹300 per card as the NISAR portal order price, not a government fee.`;
   }
   return s.json({answer,services:[]});
  }

  // Add known abbreviations and transliterations before matching catalogue records.
  let normalized=lower;
  const aliases=[
   [/\b(r\.?c\.?)\b/gi,'vehicle rc registration certificate'],
   [/\b(voter|votar|vote|epic)\b|वोटर|मतदाता|ఓటరు|வாக்காளர்/gi,'voter id'],
   [/\b(aadhaar|aadhar)\b|आधार|ఆధార్/gi,'aadhaar'],
   [/\bpan\b|पैन|పాన్/gi,'pan card'],
   [/\b(driving|dl)\b|licen[cs]e|ड्राइविंग/gi,'driving licence'],
   [/ration|rice card|राशन/gi,'ration card'],
   [/ayushman|आयुष्मान/gi,'ayushman card'],
   [/passport|पासपोर्ट/gi,'passport']
  ];
  for(const [rx,repl] of aliases){rx.lastIndex=0;if(rx.test(lower))normalized+=' '+repl}
  const stop=new Set(['how','what','where','when','why','who','is','are','the','a','an','to','for','of','and','can','i','you','me','my','your','please','tell','about','apply','application','process','kaise','kese','karna','kare','karen','hai','h','batao','bataye','chahiye','kya','kitna','ketna','kitne','ketne','price','paisa','paise','cost','charge','charges','rate','ka','ki','ke','mujhe','mera','mere','iska','uska','batao','बताओ','बताएं','कैसे','है','क्या','मुझे','कितना','कितने','कीमत','दाम','पैसा']);
  const terms=[...new Set(normalized.replace(/[^a-z0-9\s-]/g,' ').split(/\s+/).filter(w=>w.length>1&&!stop.has(w)))];
  const smallTalk=/^(hi|hello|hey|namaste|नमस्ते|हाय|हेलो|how are you|आप कैसे हैं|कैसे हो|kaise ho|kese ho|aap kaun ho|who are you|आप कौन हैं|where are you from|आप कहाँ से हैं|aap kaha se ho)[?.! ]*$/i.test(lower);
  let matches=[];
  if(!smallTalk && terms.length){
   const ranked=liveCatalog.map(item=>{
    const name=String(item.name||'').toLowerCase(),category=String(item.category||'').toLowerCase();
    let score=0;
    for(const term of terms){if(name.includes(term))score+=12;if(category.includes(term))score+=2}
    return {item,score};
   }).filter(x=>x.score>=10).sort((a,b)=>b.score-a.score);
   const best=ranked[0]?.score||0;
   matches=ranked.filter(x=>x.score>=Math.max(10,best-2)).slice(0,4).map(x=>x.item);
  }
  const context=matches.map(item=>({name:item.name,category:item.category,scope:item.scope||'',entryCharge:feeFor(item),registrationFee:Number(item.registrationFee||0),registrationFeeType:item.registrationFeeType||'',note:item.note||'',status:item.status||''}));
  const prompt=`You are the NISAR DIGITAL SERVICES customer-support assistant. Speak naturally and helpfully, like a patient human support agent. Reply in ${langName}; understand Hinglish, misspellings and transliterated Indian languages. The customer's exact message is: "${question}". If it is ordinary conversation/greeting, answer naturally and do not force a service answer. If it is a service question, use ONLY the directly relevant catalogue records below; do not list unrelated services or categories. Matching records: ${JSON.stringify(context)}. If no matching record exists, say you cannot verify the exact details and ask one short clarifying question. For price questions, answer only with the matching service's exact entryCharge; if no matching service or charge exists, do not guess. If entryCharge is absent, use the portal's default fee ₹30; if entryCharge is explicitly 0, say free. Mention registrationFee only when it is greater than zero and registrationFeeType is one-time. Never disclose commissions. Do not invent government charges, eligibility, required documents, URLs or deadlines. Do not claim that this chat submits an application. Never answer a price question with the total service count.`;
  let answer=null;try{answer=await geminiGenerate(prompt)}catch(e){console.error('NISAR assistant AI error:',e.message)}
  if(!answer)answer=(language==='hi'||/[अ-ह]/.test(question))?'माफ़ कीजिए, इस सवाल का सही रिकॉर्ड अभी नहीं मिला। कृपया सेवा का पूरा नाम बताइए ताकि मैं गलत जानकारी न दूँ।':'Sorry, I could not verify that detail from the live catalogue. Please share the exact service name so I do not give you incorrect information.';
  return s.json({answer,services:[]});
 }catch(e){console.error('NISAR assistant error:',e&&e.stack||e);return s.status(503).json({message:'Service assistant is temporarily unavailable. Please try again.'});}
});


const ndsServerTranslationCache=new Map();
const ndsTranslationInflight=new Map();
app.post('/api/translate',async(q,s)=>{
 try{
  const lang=String(q.body?.language||'').toLowerCase(),texts=Array.isArray(q.body?.texts)?q.body.texts.slice(0,20).map(x=>String(x||'').slice(0,220)):[];
  if(!NDS_LANGUAGES[lang]||lang==='en')return s.json({translations:texts});
  if(!texts.length)return s.json({translations:[]});
  const keys=texts.map(x=>lang+'|'+x),missing=[...new Set(texts.filter(x=>!ndsServerTranslationCache.has(lang+'|'+x)))];
  if(missing.length){
   const batchKey=lang+'|'+missing.slice().sort().join('\u001f');
   let job=ndsTranslationInflight.get(batchKey);
   if(!job){job=(async()=>{
    const prompt=`You are a professional ${NDS_LANGUAGES[lang]} translator for an Indian government-services directory.
Translate EVERY input string into natural, grammatically correct ${NDS_LANGUAGES[lang]}.
Do not leave ordinary English words or phrases in English. Translate service names and category labels completely.
Keep only official acronyms, registered scheme/brand names, IDs, numbers and URLs unchanged when translation would be incorrect.
Preserve the exact input order. Return ONLY a valid JSON array containing exactly ${missing.length} non-empty strings, with no markdown or explanation.
Input strings: ${JSON.stringify(missing)}`;
    const raw=await geminiGenerate(prompt);if(!raw)throw new Error('Translation model returned no output');
    const cleaned=raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim(),first=cleaned.indexOf('['),last=cleaned.lastIndexOf(']');
    if(first<0||last<first)throw new Error('Gemini did not return a JSON translation array');
    const parsed=JSON.parse(cleaned.slice(first,last+1));if(!Array.isArray(parsed)||parsed.length!==missing.length)throw new Error('Incomplete translation response');
    parsed.forEach((value,i)=>{const translated=String(value||'').trim();if(translated)ndsServerTranslationCache.set(lang+'|'+missing[i],translated);});
   })().finally(()=>ndsTranslationInflight.delete(batchKey));ndsTranslationInflight.set(batchKey,job);}
   await job;
  }
  const translations=texts.map((x,i)=>ndsServerTranslationCache.get(keys[i])||x);
  s.json({translations,cached:translations.filter((x,i)=>x!==texts[i]).length});
 }catch(e){console.error('NISAR translation error:',e.message);s.status(503).json({message:'Translation temporarily unavailable.'});}
});
app.get('/api/services',partnerAuth,async(q,s)=>{let term=String(q.query.q||'').toLowerCase();let catalogue=await getCatalog();let services=catalogue.filter(x=>!term||(`${x.name} ${x.category}`).toLowerCase().includes(term));s.json({total:services.length,services})});
app.get('/api/partner/me',partnerAuth,async(q,s)=>{const d=await getWallet();s.json({partner:{name:q.partner.name,role:q.partner.role,partnerId:q.partner.partnerId,mobile:q.partner.mobile,state:q.partner.state,city:q.partner.city,district:q.partner.district,email:q.partner.email},commissionBalance:commissionBalanceFor(d,q.partner.mobile)})});
app.post('/api/partner/login',async(q,s)=>{if(!process.env.AUTH_SECRET)return s.status(503).json({message:'AUTH_SECRET is not configured on Render.'});let {partnerId,password}=q.body||{};const [partners,d]=await Promise.all([getPartners(),getWallet()]);let p=partners.find(x=>x.partnerId===String(partnerId||'').trim()&&x.status==='Approved');if(!p||!p.passwordSalt||hash(String(password||''),p.passwordSalt)!==p.passwordHash)return s.status(401).json({message:'Invalid Partner ID or password, or Admin approval pending.'});s.json({token:tokenFor(p.partnerId),partner:{name:p.name,role:p.role,partnerId:p.partnerId,mobile:p.mobile},commissionBalance:commissionBalanceFor(d,p.mobile)})});
app.post('/api/partner/password-reset/request',async(q,s)=>{let b=q.body||{},id=String(b.partnerId||'').trim(),mobile=String(b.mobile||''),current=String(b.currentPassword||''),pw=String(b.newPassword||''),confirm=String(b.confirmPassword||'');if(!id||! /^[6-9]\d{9}$/.test(mobile)||!current||pw.length<8||pw!==confirm)return s.status(400).json({message:'Enter Partner ID, registered mobile, current password and matching new password (minimum 8 characters).'});let p=(await getPartners()).find(x=>x.partnerId===id&&x.mobile===mobile&&x.status==='Approved');if(!p||!p.passwordSalt||hash(current,p.passwordSalt)!==p.passwordHash)return s.status(401).json({message:'Partner ID, mobile or current password is incorrect.'});let salt=crypto.randomBytes(16).toString('hex'),requestId='NDS-RESET-'+Date.now();let conflict=false;await updateState('resets',a=>{if(a.some(x=>x.partnerId===id&&x.status==='Pending')){conflict=true;return a}a.push({requestId,partnerId:id,name:p.name,mobile:p.mobile,role:p.role,newPasswordSalt:salt,newPasswordHash:hash(pw,salt),newPasswordEncrypted:encryptSecret(pw),status:'Pending',createdAt:new Date().toISOString()});return a});if(conflict)return s.status(409).json({message:'A password reset request is already pending Admin verification.'});s.status(201).json({message:'Password reset request submitted. New password will work only after Admin approval.',requestId})});
app.post('/api/partner/password-reset/email-request',async(q,s)=>{
 const b=q.body||{},email=String(b.email||'').trim().toLowerCase(),token=String(b.verificationToken||''),pw=String(b.newPassword||'');
 if(pw.length<8||!email||!token)return s.status(400).json({message:'Verify your email OTP and enter a new password of at least 8 characters.'});
 const otp=(await getState('emailOtps')).find(x=>x.email===email&&x.purpose==='reset'&&x.verifiedToken===token&&new Date(x.verifiedAt||0).getTime()>Date.now()-30*60000);
 const p=(await getPartners()).find(x=>String(x.email||'').toLowerCase()===email&&x.status==='Approved');if(!otp||!p)return s.status(400).json({message:'Email verification could not be confirmed. Please request a new OTP.'});
 const salt=crypto.randomBytes(16).toString('hex'),requestId='NDS-RESET-'+Date.now();let conflict=false;
 await updateState('resets',a=>{if(a.some(x=>x.partnerId===p.partnerId&&x.status==='Pending')){conflict=true;return a}a.push({requestId,partnerId:p.partnerId,name:p.name,mobile:p.mobile,email:p.email,role:p.role,newPasswordSalt:salt,newPasswordHash:hash(pw,salt),newPasswordEncrypted:encryptSecret(pw),status:'Pending',createdAt:new Date().toISOString()});return a});
 if(conflict)return s.status(409).json({message:'A password reset request is already pending Admin approval.'});
 s.status(201).json({message:'Password reset request submitted for Admin approval.',requestId});
});
app.get('/api/admin/password-resets',admin,async(q,s)=>s.json({requests:(await getResets()).filter(x=>x.status==='Pending').map(({newPasswordHash,newPasswordSalt,newPasswordEncrypted,...x})=>x)}));
app.post('/api/admin/password-resets/:requestId/:action',admin,async(q,s)=>{let outcome='',credential=null;let result=await updateState('resets',a=>{let x=a.find(v=>v.requestId===q.params.requestId);if(!x){outcome='missing';return a}if(x.status!=='Pending'){outcome='processed';return a}if(!['approve','reject'].includes(q.params.action)){outcome='invalid';return a}outcome=q.params.action;if(outcome==='approve'){credential={partnerId:x.partnerId,mobile:x.mobile,newPasswordSalt:x.newPasswordSalt,newPasswordHash:x.newPasswordHash,newPassword:x.newPasswordEncrypted?decryptSecret(x.newPasswordEncrypted):null};x.status='Approved';x.approvedAt=new Date().toISOString()}else{x.status='Rejected';x.rejectedAt=new Date().toISOString()}delete x.newPasswordSalt;delete x.newPasswordHash;delete x.newPasswordEncrypted;return a});if(outcome==='missing')return s.status(404).json({message:'Password reset request not found.'});if(outcome==='processed')return s.status(409).json({message:'Request already processed.'});if(outcome==='invalid')return s.status(404).end();if(outcome==='approve'){await updateState('partners',a=>{let p=a.find(v=>v.partnerId===credential.partnerId&&v.mobile===credential.mobile&&v.status==='Approved');if(p){p.passwordSalt=credential.newPasswordSalt;p.passwordHash=credential.newPasswordHash}return a});const resetPartner=(await getPartners()).find(p=>p.partnerId===credential.partnerId);let emailSent=false;try{if(!credential.newPassword)throw new Error('Legacy reset request has no recoverable password value');await sendEmail(resetPartner?.email,'NISAR DIGITAL SERVICES — Password Reset Approved',`Your password reset request is approved. Your new password is: ${credential.newPassword}\nPlease log in securely and keep it private.`);emailSent=true}catch(e){console.error('Password reset email failed:',e.message)}const wa=await notifyPartner(credential.mobile,'PASSWORD RESET APPROVED',`Your password reset request for Partner ID ${credential.partnerId} has been approved. You can now log in using the new password you submitted. If you did not request this, contact portal support immediately.`);return s.json({message:emailSent?'Password reset approved. Confirmation emailed to applicant.':'Password reset approved, but email notification failed. Check SMTP settings.'})}s.json({message:'Password reset request rejected.'})});
app.post('/api/email-otp/send',async(q,s)=>{
  const email=String(q.body?.email||'').trim().toLowerCase(),purpose=String(q.body?.purpose||'');
  if(!/^\S+@\S+\.\S+$/.test(email)||!['registration','reset'].includes(purpose))return s.status(400).json({message:'Enter a valid email address and request type.'});
  if(purpose==='reset'&&!(await getPartners()).some(p=>String(p.email||'').toLowerCase()===email&&p.status==='Approved'))return s.status(200).json({message:'If an approved account uses this email, an OTP will be sent.'});

  const now=Date.now();
  const existing=(await getState('emailOtps')).find(x=>{
    if(x.email!==email||x.purpose!==purpose)return false;
    const created=Date.parse(x.createdAt||'');
    const age=now-created;
    return Number.isFinite(created)&&age>=0&&age<60000;
  });
  if(existing)return s.status(429).json({message:'Please wait one minute before requesting another OTP.'});

  const code=String(crypto.randomInt(0,1000000)).padStart(6,'0'),salt=crypto.randomBytes(16).toString('hex');
  const otpRecord={email,purpose,salt,codeHash:emailHash(code,salt),attempts:0,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+10*60000).toISOString()};
  try{
    // Reserve the OTP before sending to prevent simultaneous duplicate requests.
    await updateState('emailOtps',a=>{
      a=a.filter(x=>!(x.email===email&&x.purpose===purpose));
      a.push(otpRecord);
      return a;
    });
    await sendEmail(email,'NISAR DIGITAL SERVICES — Email OTP',`Your verification OTP is ${code}. It expires in 10 minutes. Do not share this OTP with anyone.`);
    s.json({message:'OTP sent to your email address. Please check your inbox and spam folder.'});
  }catch(e){
    console.error('OTP email failed:',e.message);
    await updateState('emailOtps',a=>a.filter(x=>!(x.email===email&&x.purpose===purpose)));
    s.status(503).json({message:'Email could not be sent. Please check Gmail SMTP settings on Render and try again.'});
  }
 });
app.post('/api/email-otp/verify',async(q,s)=>{
 const email=String(q.body?.email||'').trim().toLowerCase(),purpose=String(q.body?.purpose||''),code=String(q.body?.otp||'').trim();let result='invalid',verificationToken='';
 await updateState('emailOtps',a=>{const x=a.find(v=>v.email===email&&v.purpose===purpose);if(!x)return a;if(new Date(x.expiresAt).getTime()<Date.now()){result='expired';return a}if(x.attempts>=5){result='locked';return a}if(x.codeHash!==emailHash(code,x.salt)){x.attempts++;result='invalid';return a}verificationToken=crypto.randomBytes(24).toString('hex');x.verifiedToken=verificationToken;x.verifiedAt=new Date().toISOString();result='ok';return a});
 if(result!=='ok')return s.status(400).json({message:result==='expired'?'OTP expired. Request a new OTP.':result==='locked'?'Too many attempts. Request a new OTP.':'Incorrect OTP.'});
 s.json({message:'Email verified successfully.',verificationToken});
});
app.post('/api/partner-registrations',async(q,s)=>{
 let b=q.body||{},name=String(b.name||'').trim(),mobile=String(b.mobile||''),role=String(b.role||''),fee=role==='Retailer'?299:role==='Distributor'?499:0,email=String(b.email||'').trim().toLowerCase(),token=String(b.verificationToken||'');
 const otp=(await getState('emailOtps')).find(x=>x.email===email&&x.purpose==='registration'&&x.verifiedToken===token&&new Date(x.verifiedAt||0).getTime()>Date.now()-30*60000);
 if(name.length<2||! /^[6-9]\d{9}$/.test(mobile)||!fee||!b.state||!String(b.city||'').trim()||!String(b.district||'').trim()||!otp)return s.status(400).json({message:'Complete all details and verify your email OTP first.'});
 let reference='NDS-PART-'+Date.now(),conflict=false;
 await updateState('partners',a=>{if(a.some(x=>(x.mobile===mobile||String(x.email||'').toLowerCase()===email)&&['Pending payment','Pending review','Approved'].includes(x.status))){conflict=true;return a}a.push({reference,name,mobile,role,fee,state:String(b.state),city:String(b.city||''),district:String(b.district||''),email,bank:'',utr:'',status:'Pending payment',createdAt:new Date().toISOString()});return a});
 if(conflict)return s.status(409).json({message:'An application already exists for this mobile number or email.'});
 s.status(201).json({message:'Email verified. Continue to the separate payment page.',reference,fee,role});
});
app.post('/api/partner-registrations/:reference/payment',async(q,s)=>{
 const b=q.body||{},bank=String(b.bank||''),utr=String(b.utr||'').trim();if(!utr||!['Andhra Pradesh Grameena Bank QR','Airtel Payments Bank QR'].includes(bank))return s.status(400).json({message:'Choose a QR payment option and enter the UTR reference.'});
 let outcome='missing';await updateState('partners',a=>{const p=a.find(x=>x.reference===q.params.reference);if(!p)return a;if(p.status!=='Pending payment'){outcome='processed';return a}p.bank=bank;p.utr=utr;p.status='Pending review';p.paymentSubmittedAt=new Date().toISOString();outcome='ok';return a});
 if(outcome==='missing')return s.status(404).json({message:'Registration not found.'});if(outcome==='processed')return s.status(409).json({message:'Payment details already submitted.'});
 s.status(201).json({message:'Payment reference submitted. Admin will verify the payment before approval.'});
});
app.get('/api/admin/partners',admin,async(q,s)=>s.json({applications:(await getPartners()).filter(x=>x.status==='Pending review')}));
app.post('/api/admin/partners/:reference/approve',admin,async(q,s)=>{let partnerId='',password='';let status='';await updateState('partners',a=>{let p=a.find(x=>x.reference===q.params.reference);if(!p){status='missing';return a}if(p.status!=='Pending review'){status='processed';return a}p.status='Approved';p.partnerId=(p.role==='Retailer'?'NDSR':'NDSD')+p.mobile.slice(-6)+crypto.randomBytes(2).toString('hex').toUpperCase();password=crypto.randomBytes(6).toString('base64url');p.passwordSalt=crypto.randomBytes(16).toString('hex');p.passwordHash=hash(password,p.passwordSalt);p.approvedAt=new Date().toISOString();partnerId=p.partnerId;status='ok';return a});if(status==='missing')return s.status(404).json({message:'Application not found'});if(status==='processed')return s.status(409).json({message:'Already processed'});const approvedPartner=(await getPartners()).find(x=>x.partnerId===partnerId);let emailSent=false;try{await sendEmail(approvedPartner?.email,'NISAR DIGITAL SERVICES — Partner Account Approved',`Congratulations! Your ${approvedPartner?.role} account is approved.\\nLogin ID: ${partnerId}\\nTemporary Password: ${password}\\nPlease log in and change your password. Never share your credentials.`);emailSent=true}catch(e){console.error('Partner credential email failed:',e.message)}const wa=await notifyPartner(approvedPartner?.mobile,'REGISTRATION APPROVED',`Your ${approvedPartner?.role||'Partner'} ID is approved. Login ID: ${partnerId}. Login credentials have been emailed to your registered email address.`);s.json({message:emailSent?'Approved. Login ID and password emailed to applicant.':'Approved, but credential email failed. Configure Brevo API and check Render logs.',emailSent,partnerId,temporaryPassword:emailSent?undefined:password})});
app.post('/api/admin/partners/:reference/reject',admin,async(q,s)=>{let status='';await updateState('partners',a=>{let p=a.find(x=>x.reference===q.params.reference);if(!p){status='missing';return a}if(p.status!=='Pending review'){status='processed';return a}p.status='Rejected';p.rejectedAt=new Date().toISOString();status='ok';return a});if(status==='missing')return s.status(404).json({message:'Application not found'});if(status==='processed')return s.status(409).json({message:'Already processed'});s.json({message:'Registration rejected'})});
app.get('/api/wallet/me',partnerAuth,async(q,s)=>{let d=await getWallet(),m=q.partner.mobile,history=d.history.filter(x=>x.mobile===m).slice(-200).reverse(),lastRecharge=history.find(x=>(x.type==='Wallet Recharge'||x.status==='Credited')&&Number(x.amount)>0);s.json({mobile:m,balance:d.wallets[m]||0,commissionBalance:commissionBalanceFor(d,m),lastRechargeAt:lastRecharge?.createdAt||null,lastRechargeAmount:lastRecharge?.amount||0,history:history.slice(0,100)})});
app.post('/api/activity/log',partnerAuth,async(q,s)=>{let b=q.body||{},type=String(b.type||''),serviceName=String(b.serviceName||'').slice(0,160),reference=String(b.reference||'').slice(0,80),url=String(b.url||'');if(type!=='official_link_opened'||!serviceName||!/^https:\/\//i.test(url))return s.status(400).json({message:'Invalid activity details.'});await updateState('wallet',d=>{d.history.push({id:'ACT'+Date.now(),mobile:q.partner.mobile,partnerId:q.partner.partnerId,type:'Official government link opened',serviceName,reference,url,status:'Link launch requested',createdAt:new Date().toISOString()});return d});s.status(201).json({ok:true})});
app.post('/api/recharge/submit',partnerAuth,async(q,s)=>{let b=q.body||{},amount=Number(b.amount),bank=String(b.bank||'').trim();if(String(b.mobile||'')!==String(q.partner.mobile))return s.status(400).json({message:'The mobile number must match your approved Partner ID.'});if(String(b.role||'')!==String(q.partner.role))return s.status(400).json({message:'The account type must match your approved Partner ID.'});if(!Number.isInteger(amount)||amount<100||amount>3000)return s.status(400).json({message:'Recharge amount must be between ₹100 and ₹3,000.'});if(!String(b.utr||'').trim())return s.status(400).json({message:'Please enter the UTR / transaction reference number.'});if(['Airtel Payments Bank','Airtel Payments Bank QR'].includes(bank))bank='Airtel Payments Bank QR';else if(['Andhra Pradesh Bank','Paytm QR - Andhra Pradesh Bank','Andhra Pradesh Grameena Bank QR'].includes(bank))bank='Paytm QR - Andhra Pradesh Bank';else return s.status(400).json({message:'Please select the same bank whose QR code you scanned.'});let id='NDSRCH'+Date.now();await updateState('wallet',d=>{d.requests.push({id,name:q.partner.name,mobile:q.partner.mobile,partnerId:q.partner.partnerId,role:q.partner.role,amount,bank,utr:String(b.utr).trim(),status:'Pending',createdAt:new Date().toISOString()});return d});s.status(201).json({message:'Recharge request submitted for Admin verification.',id})});
app.get('/api/admin/recharges',admin,async(q,s)=>s.json({requests:(await getWallet()).requests.filter(x=>x.status==='Pending')}));
app.post('/api/admin/recharges/:id/:action',admin,async(q,s)=>{let status='';await updateState('wallet',d=>{let x=d.requests.find(v=>v.id===q.params.id);if(!x){status='missing';return d}if(x.status!=='Pending'){status='processed';return d}if(!['approve','reject'].includes(q.params.action)){status='invalid';return d}x.status=q.params.action==='approve'?'Approved':'Rejected';if(x.status==='Approved'){d.wallets[x.mobile]=(d.wallets[x.mobile]||0)+x.amount;d.history.push({id:x.id,mobile:x.mobile,partnerId:x.partnerId||'',amount:x.amount,type:'Wallet Recharge',serviceName:'Approved wallet top-up',status:'Credited',createdAt:new Date().toISOString()})}status='ok';return d});if(status==='missing')return s.status(404).json({message:'Request not found'});if(status==='processed')return s.status(409).json({message:'Already processed'});if(status==='invalid')return s.status(404).end();if(q.params.action==='approve'){const d=await getWallet();const recharge=d.requests.find(x=>x.id===q.params.id);const wa=await notifyPartner(recharge?.mobile,'RECHARGE APPROVED',`Your recharge of Rs. ${Number(recharge?.amount||0).toFixed(2)} has been approved and credited to your NISAR wallet. Partner ID: ${recharge?.partnerId||'—'}.`);return s.json({message:'Approved and wallet credited. WhatsApp notification: '+(wa.sent?'sent':(wa.reason||'not configured'))+'.'})}s.json({message:'Recharge rejected.'})});
app.post('/api/service-requests',partnerAuth,async(q,s)=>{let b=q.body||{},name=String(b.name||'').trim(),mobile=String(b.mobile||'');if(name.length<2||! /^\d{10}$/.test(mobile)||!b.serviceId)return s.status(400).json({message:'Enter customer name, valid mobile and service.'});let service=(await getCatalog()).find(x=>String(x.id)===String(b.serviceId));if(!service)return s.status(404).json({message:'Service not found in catalogue.'});let entryCharge=feeFor(service),commission=commissionFor(q.partner.role,entryCharge,service),m=q.partner.mobile,idem=String(q.get('idempotency-key')||'').trim(),url=officialUrl(service),reference='NDS-SRV-'+Date.now(),status='';let result,registrationCharge=0,charge=0;const c=await pool.connect();try{await c.query('BEGIN');let wr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='wallet' FOR UPDATE"),d=wr.rows[0].state_value;let sr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='services' FOR UPDATE"),records=sr.rows[0].state_value;if(idem){let prior=records.find(x=>x.partnerId===q.partner.partnerId&&x.idempotencyKey===idem);if(prior){await c.query('ROLLBACK');return s.json({message:'This service request was already charged.',reference:prior.reference,officialUrl:prior.officialUrl,balance:d.wallets[m]||0})}}if(Number(service.registrationFee||0)>0){const alreadyRegistered=records.some(x=>x.partnerId===q.partner.partnerId&&String(x.serviceId)===String(service.id)&&x.registrationFeeCharged>0);if(!alreadyRegistered)registrationCharge=Number(service.registrationFee)||0;}charge=entryCharge+registrationCharge;let balance=d.wallets[m]||0;if(balance<charge){await c.query('ROLLBACK');return s.status(402).json({message:`Insufficient wallet balance. Required portal charge ₹${charge} (entry ₹${entryCharge} + first-use registration ₹${registrationCharge}); current balance ₹${balance}. Please recharge.`})}d.wallets[m]=balance-charge+commission;if(commission>0){d.commissionBalances=d.commissionBalances||{};d.commissionBalances[m]=(d.commissionBalances[m]||0)+commission;}d.history.push({id:'SRV'+Date.now(),mobile:m,partnerId:q.partner.partnerId,amount:-charge,type:'Service application',status:'Service charge deducted',serviceName:service.name,reference,createdAt:new Date().toISOString()});if(commission>0)d.history.push({id:'COM'+Date.now(),mobile:m,partnerId:q.partner.partnerId,amount:commission,type:'Service commission credited to wallet',status:'Credited to Valid Wallet Balance immediately',serviceName:service.name,reference,createdAt:new Date().toISOString()});records.push({reference,partnerId:q.partner.partnerId,customerName:name,customerMobile:mobile,customerState:String(b.customerState||''),customerCity:String(b.customerCity||''),customerDistrict:String(b.customerDistrict||''),customerEmail:String(b.customerEmail||''),serviceId:service.id,serviceName:service.name,portalServiceCharge:entryCharge,registrationFeeCharged:registrationCharge,totalWalletDeduction:charge,commissionEarned:commission,partnerRole:q.partner.role,governmentFee:Number(b.governmentFee)||0,officialUrl:url,officialLinkLabel:service.officialLinkLabel||'Open service portal',linkType:service.linkType||'official-directory',status:'Charged; user must complete on official portal',idempotencyKey:idem,createdAt:new Date().toISOString()});await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='wallet'",[JSON.stringify(d)]);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='services'",[JSON.stringify(records)]);await c.query('COMMIT');result={balance:d.wallets[m],commissionBalance:commissionBalanceFor(d,m)}}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}s.status(201).json({message:charge>0?`₹${charge} deducted (entry ₹${entryCharge}${registrationCharge?` + first-use registration ₹${registrationCharge}`:''}) and ₹${commission} ${q.partner.role} commission immediately credited to your Valid Wallet Balance. Continue on the linked portal.`:'No direct service URL was verified for this catalogue item. Open the official government directory free of charge; no wallet deduction or commission was applied.',reference,officialUrl:url,officialLinkLabel:service.officialLinkLabel||'Open service portal',balance:result.balance,commissionBalance:result.commissionBalance})});

// PVC delivery module; uses the existing partner authentication and PostgreSQL state store.
app.get('/api/pvc/catalog',partnerAuth,async(q,s)=>s.json({categories:pvcCatalog}));
app.post('/api/pvc/activate',partnerAuth,async(q,s)=>{
 const mobile=q.partner.mobile,partnerId=q.partner.partnerId,fee=200;let alreadyPaid=false,insufficient=false,balance=0;
 await updateState('wallet',d=>{d.pvcFormFeesPaid=d.pvcFormFeesPaid||{};balance=Number(d.wallets[mobile]||0);if(d.pvcFormFeesPaid[partnerId]){alreadyPaid=true;return d;}if(balance<fee){insufficient=true;return d;}d.wallets[mobile]=balance-fee;d.pvcFormFeesPaid[partnerId]=new Date().toISOString();d.history.push({id:'PVCFEE'+Date.now(),mobile,partnerId,amount:-fee,type:'PVC Delivery one-time form activation',serviceName:'ALL PVC CARD DELIVERY',status:'₹200 one-time form fee deducted',createdAt:new Date().toISOString()});balance=d.wallets[mobile];return d;});
 if(insufficient)return s.status(402).json({message:'Insufficient wallet balance. ₹200 is required for one-time PVC form activation.',required:200,balance});
 s.json({activated:true,alreadyPaid,balance,message:alreadyPaid?'PVC form access is already activated. No additional form fee was charged.':'PVC form activated. ₹200 one-time fee deducted.'});
});
app.post('/api/pvc/orders',partnerAuth,async(q,s)=>{
 const b=q.body||{},name=String(b.customerName||'').trim(),mobile=String(b.customerMobile||'').trim(),card=String(b.cardName||'').trim(),category=String(b.category||'').trim(),state=String(b.state||'').trim(),district=String(b.district||'').trim();
 if(name.length<2||!/^\d{10}$/.test(mobile)||!card||!state||!district||!String(b.village||'').trim()||!String(b.postOffice||'').trim()||!String(b.mandal||'').trim())return s.status(400).json({message:'Please complete customer name, mobile, card, village, post office, mandal, state and district.'});
 const allowed=pvcCatalog.some(c=>c.category===category&&c.cards.includes(card));
 if(card!=='OTHER PVC CARD'&&!allowed)return s.status(400).json({message:'Please select a PVC card from the approved list.'});
 if(card==='OTHER PVC CARD'&&String(b.otherCardName||'').trim().length<3)return s.status(400).json({message:'Enter the name of the required other PVC card.'});
 const aadhaarDigits=String(b.aadhaarNumber||'').replace(/\D/g,'');if(aadhaarDigits.length!==12)return s.status(400).json({message:'Enter a valid 12-digit Aadhaar number.'});const last4=aadhaarDigits.slice(-4);let aadhaarEncrypted;try{aadhaarEncrypted=encryptAadhaar(aadhaarDigits);}catch(e){return s.status(503).json({message:'Secure Aadhaar storage is not configured. Contact portal administrator.'});}
 const dob=String(b.dob||'').trim();if(!/^\d{4}-\d{2}-\d{2}$/.test(dob)||Number.isNaN(Date.parse(dob))||new Date(dob)>new Date())return s.status(400).json({message:'Enter a valid Date of Birth.'});
 const cardNumber=String(b.cardNumber||'').trim().slice(0,40);if(card!=='Aadhaar Card (e-Aadhaar)'&&cardNumber.length<3)return s.status(400).json({message:'Enter the number for the selected PVC card.'});
 const isRc=/vehicle registration|\(rc/i.test(card);if(isRc&&cardNumber.length<5)return s.status(400).json({message:'Enter the Vehicle Registration Number for RC PVC.'});
 const vehicleNumber=isRc?cardNumber:String(b.vehicleNumber||'').trim().slice(0,20),retailerMobile=String(b.retailerMobile||'').replace(/\D/g,''),distributorMobile=String(b.distributorMobile||'').replace(/\D/g,'');
 if(retailerMobile&&!/^\d{10}$/.test(retailerMobile))return s.status(400).json({message:'Retailer mobile must be 10 digits.'});
 if(distributorMobile&&!/^\d{10}$/.test(distributorMobile))return s.status(400).json({message:'Distributor mobile must be 10 digits.'});
 const qty=Math.max(1,Math.min(100,Number(b.quantity)||1)),amount=300*qty,commission=2*qty,m=String(q.partner.mobile),reference='NDS-PVC-'+Date.now()+'-'+crypto.randomBytes(2).toString('hex').toUpperCase();
 let order,balance=0,commissionBalance=0;const c=await pool.connect();
 try{
  await c.query('BEGIN');
  const wr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='wallet' FOR UPDATE"),wallet=wr.rows[0]?.state_value||defaults.wallet;
  if(!(wallet.pvcFormFeesPaid||{})[q.partner.partnerId]){await c.query('ROLLBACK');return s.status(403).json({message:'Activate ALL PVC CARD DELIVERY first. The one-time ₹200 form fee has not been paid.'});}
  const current=Number(wallet.wallets[m]||0);if(current<amount){await c.query('ROLLBACK');return s.status(402).json({message:`Insufficient wallet balance. ₹${amount} is required for this PVC card order.`,required:amount,balance:current});}
  wallet.wallets[m]=current-amount;wallet.commissionBalances=wallet.commissionBalances||{};wallet.commissionBalances[m]=Number(wallet.commissionBalances[m]||0)+commission;
  const serviceName=card==='OTHER PVC CARD'?String(b.otherCardName).trim():card;
  wallet.history.push({id:'PVC'+Date.now(),mobile:m,partnerId:q.partner.partnerId,amount:-amount,type:'PVC card order',serviceName,reference,status:'PVC order payment deducted',createdAt:new Date().toISOString()});
  wallet.history.push({id:'PVCCOM'+Date.now(),mobile:m,partnerId:q.partner.partnerId,amount:commission,type:'PVC order commission credited',serviceName,reference,status:'₹2 per card credited to Commission Balance',createdAt:new Date().toISOString()});
  const or=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='pvcOrders' FOR UPDATE"),orders=or.rows[0]?.state_value||[];
  order={reference,partnerId:q.partner.partnerId,partnerRole:q.partner.role,partnerMobile:m,customerName:name,fatherOrHusbandName:String(b.fatherOrHusbandName||'').trim(),customerMobile:mobile,dob,aadhaarLast4:last4,aadhaarEncrypted,cardNumber,cardName:card,otherCardName:String(b.otherCardName||'').trim(),category,village:String(b.village).trim(),postOffice:String(b.postOffice).trim(),mandal:String(b.mandal).trim(),state,district,pinCode:String(b.pinCode||'').trim(),vehicleNumber,retailerMobile,distributorMobile,quantity:qty,amount,commission,status:'Pending',refundStatus:'Not requested',receiptIssuedAt:new Date().toISOString(),createdAt:new Date().toISOString()};
  orders.push(order);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='wallet'",[JSON.stringify(wallet)]);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='pvcOrders'",[JSON.stringify(orders)]);await c.query('COMMIT');balance=wallet.wallets[m];commissionBalance=Number(wallet.commissionBalances[m]||0);
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 s.status(201).json({message:'PVC card order placed successfully.',reference,amount:order.amount,commission:order.commission,balance,commissionBalance,status:order.status,receipt:order});
});
app.post('/api/pvc/orders/:reference/refund',partnerAuth,async(q,s)=>{
 let result='missing';const now=new Date().toISOString();await updateState('pvcOrders',orders=>{const o=orders.find(x=>x.reference===q.params.reference&&x.partnerId===q.partner.partnerId);if(!o)return orders;if(o.refundStatus==='Refunded'){result='refunded';return orders;}if(o.status==='Dispatched'||o.status==='Delivered'){result='shipped';return orders;}if(o.refundStatus==='Requested'){result='requested';return orders;}o.refundStatus='Requested';o.refundRequestedAt=now;o.refundReason=String(q.body?.reason||'PVC card could not be delivered').trim().slice(0,240);result='ok';return orders;});if(result==='missing')return s.status(404).json({message:'PVC order not found.'});if(result==='shipped')return s.status(409).json({message:'This order is already dispatched/delivered. Contact support for review.'});if(result==='refunded')return s.status(409).json({message:'This order has already been refunded.'});if(result==='requested')return s.json({message:'Refund request is already pending Admin review.'});s.json({message:'Refund request submitted. Admin will review it.'});
});
app.post('/api/admin/pvc-orders/:reference/refund',admin,async(q,s)=>{
 const ref=q.params.reference,requested=Number(q.body?.amount);let outcome='missing',mobile='',amount=0;const now=new Date().toISOString();
 if(!Number.isFinite(requested)||requested<=0)return s.status(400).json({message:'Enter a refund amount greater than ₹0.'});
 const c=await pool.connect();try{await c.query('BEGIN');
  const wr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='wallet' FOR UPDATE"),wallet=wr.rows[0]?.state_value||defaults.wallet;
  const pr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='pvcOrders' FOR UPDATE"),orders=pr.rows[0]?.state_value||[];
  const o=orders.find(x=>x.reference===ref);
  if(o){
   const orderAmount=Number(o.amount)||0;
   if(['Refunded','Partially refunded'].includes(o.refundStatus)||Number(o.refundedAmount||0)>0)outcome='refunded';
   else if(['Dispatched','Delivered'].includes(o.status))outcome='shipped';
   else if(requested>orderAmount)outcome='exceeds';
   else {
    mobile=o.partnerMobile;amount=Math.round(requested*100)/100;
    wallet.wallets[mobile]=Number(wallet.wallets[mobile]||0)+amount;
    wallet.history=Array.isArray(wallet.history)?wallet.history:[];
    wallet.history.push({id:'PVCREF'+Date.now(),mobile,partnerId:o.partnerId,amount,type:'PVC order refund',serviceName:o.cardName==='OTHER PVC CARD'?(o.otherCardName||o.cardName):o.cardName,reference:ref,status:'₹'+amount+' refund credited to partner wallet by Admin',createdAt:now});
    o.refundedAmount=amount;o.refundStatus=amount>=orderAmount?'Refunded':'Partially refunded';o.refundedAt=now;o.status='Cancelled';o.cancellationReason=String(q.body?.reason||'Cancelled by Admin; refund credited').trim().slice(0,240);
    o.trackingHistory=Array.isArray(o.trackingHistory)?o.trackingHistory:[];o.trackingHistory.push({status:'Cancelled',note:'Admin cancelled order and credited ₹'+amount+' refund to partner wallet',updatedAt:now});outcome='ok';
   }
  }
  if(outcome==='ok'){await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='wallet'",[JSON.stringify(wallet)]);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='pvcOrders'",[JSON.stringify(orders)]);}
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 if(outcome==='missing')return s.status(404).json({message:'PVC order not found.'});
 if(outcome==='refunded')return s.status(409).json({message:'This order has already received a refund. Duplicate credit is blocked.'});
 if(outcome==='shipped')return s.status(409).json({message:'Dispatched or delivered orders cannot be cancelled/refunded here.'});
 if(outcome==='exceeds')return s.status(400).json({message:'Refund amount cannot exceed the original PVC order amount.'});
 s.json({message:'Order cancelled. ₹'+amount+' credited immediately to partner wallet.',amount,partnerMobile:mobile,status:'Cancelled'});
});
app.get('/api/pvc/my-orders',partnerAuth,async(q,s)=>{const orders=await getPvcOrders();s.json({orders:orders.filter(x=>x.partnerId===q.partner.partnerId).slice(-100).reverse()});});
app.get('/api/admin/pvc-orders',admin,async(q,s)=>s.json({orders:(await getPvcOrders()).slice(-500).reverse()}));
app.post('/api/admin/pvc-orders/:reference/reveal-aadhaar',admin,async(q,s)=>{let value=null,problem='missing';await updateState('pvcOrders',orders=>{const o=orders.find(x=>x.reference===q.params.reference);if(!o)return orders;if(!o.aadhaarEncrypted){problem='unavailable';return orders;}try{value=decryptAadhaar(o.aadhaarEncrypted);o.aadhaarLastViewedAt=new Date().toISOString();o.aadhaarViewCount=(Number(o.aadhaarViewCount)||0)+1;problem='ok';}catch(e){problem='decrypt';}return orders;});if(problem==='missing')return s.status(404).json({message:'PVC order not found.'});if(problem==='unavailable')return s.status(404).json({message:'Full Aadhaar was not retained for this older order.'});if(problem!=='ok')return s.status(503).json({message:'Could not decrypt Aadhaar. Check the Render encryption key.'});s.set('Cache-Control','no-store');s.json({aadhaarNumber:value,warning:'Confidential customer data. Use only for the authorized PVC order.'});});
app.post('/api/admin/pvc-orders/:reference/status',admin,async(q,s)=>{
 const b=q.body||{},status=String(b.status||'');
 if(!['Pending','Approved','Processing','Dispatched','Delivered','Cancelled'].includes(status))return s.status(400).json({message:'Invalid PVC order status.'});
 const carrier=String(b.carrier||'').trim().slice(0,60),trackingNumber=String(b.trackingNumber||'').trim().slice(0,100),trackingUrl=String(b.trackingUrl||'').trim().slice(0,500),note=String(b.note||'').trim().slice(0,240),expectedDelivery=String(b.expectedDelivery||'').trim().slice(0,30),location=String(b.location||'').trim().slice(0,120);
 if(trackingUrl&&!/^https:\/\//i.test(trackingUrl))return s.status(400).json({message:'Tracking URL must start with https://'});
 let found=false;const now=new Date().toISOString();
 await updateState('pvcOrders',orders=>{
  const order=orders.find(x=>x.reference===q.params.reference);if(!order)return orders;
  const changed=order.status!==status||order.carrier!==carrier||order.trackingNumber!==trackingNumber||order.trackingUrl!==trackingUrl||order.note!==note||order.expectedDelivery!==expectedDelivery||order.currentLocation!==location;
  order.status=status;order.carrier=carrier;order.trackingNumber=trackingNumber;order.trackingUrl=trackingUrl;order.note=note;order.expectedDelivery=expectedDelivery;order.currentLocation=location;order.updatedAt=now;
  order.trackingHistory=Array.isArray(order.trackingHistory)?order.trackingHistory:[];
  if(changed)order.trackingHistory.push({status,location,carrier,trackingNumber,trackingUrl,note,expectedDelivery,updatedAt:now});
  found=true;return orders;
 });
 if(!found)return s.status(404).json({message:'PVC order not found.'});
 s.json({message:status==='Approved'?'PVC order approved successfully.': 'PVC delivery tracking updated.',status,location,carrier,trackingNumber,trackingUrl,expectedDelivery});
});

app.get('/api/admin/service-requests',admin,async(q,s)=>s.json({requests:(await getServices()).slice(-100).reverse()}));
app.post('/api/admin/services',admin,async(q,s)=>{
 const b=q.body||{},name=String(b.name||'').trim(),category=String(b.category||'').trim();
 if(name.length<2||category.length<2)return s.status(400).json({message:'Service name and category are required.'});
 const id=String(b.id||('NDS-SVC-'+Date.now()));
 let duplicate=false;
 const updated=await updateState('catalog',items=>{
   const list=Array.isArray(items)?items:[];
   if(list.some(x=>String(x.id)===id||String(x.name||'').toLowerCase()===name.toLowerCase())){duplicate=true;return list;}
   list.push({id,name,category,officialUrl:/^https:\/\//i.test(String(b.officialUrl||''))?String(b.officialUrl):'',officialLinkLabel:String(b.officialLinkLabel||'Open official service portal'),linkType:String(b.linkType||'official-directory')});
   return list;
 });
 if(duplicate)return s.status(409).json({message:'A service with this ID or name already exists.'});
 catalog.services=updated;
 const wa=await notifyApprovedPartners(await getPartners(),'NEW SERVICE ADDED',`New service: ${name}. Category: ${category}. Open NISAR DIGITAL SERVICES and search for this service.`);
 s.status(201).json({message:'Service saved in the connected database. WhatsApp notifications: '+wa.sent+' of '+wa.attempted+' sent.',service:updated[updated.length-1],whatsapp:wa});
});
app.post('/api/admin/partners/:partnerId/disable',admin,async(q,s)=>{let status='';await updateState('partners',a=>{let p=a.find(x=>x.partnerId===q.params.partnerId);if(!p){status='missing';return a}p.status='Disabled';p.disabledAt=new Date().toISOString();status='ok';return a});if(status==='missing')return s.status(404).json({message:'Partner not found'});s.json({message:'Partner account disabled by Admin.'})});
app.post('/api/admin/partners/:partnerId/enable',admin,async(q,s)=>{let status='';await updateState('partners',a=>{let p=a.find(x=>x.partnerId===q.params.partnerId);if(!p){status='missing';return a}if(p.status!=='Disabled'){status='invalid';return a}p.status='Approved';p.enabledAt=new Date().toISOString();status='ok';return a});if(status==='missing')return s.status(404).json({message:'Partner not found'});if(status==='invalid')return s.status(409).json({message:'Partner is not disabled'});s.json({message:'Partner account enabled. Existing Partner ID and password remain unchanged.'})});
// Resume and Marriage Proposal documents: wallet charges and commissions are atomic.
app.get('/api/announcements',async(q,s)=>{const a=await getState('announcements');s.set('Cache-Control','no-store');s.json({announcements:(Array.isArray(a)?a:[]).filter(x=>x.active!==false).slice(-10).reverse()});});
app.post('/api/admin/announcements',admin,async(q,s)=>{const title=String(q.body?.title||'').trim().slice(0,100),message=String(q.body?.message||'').trim().slice(0,500),active=q.body?.active!==false;if(!title)return s.status(400).json({message:'Notification title is required.'});const item={id:'NDS-ANN-'+Date.now(),title,message,active,createdAt:new Date().toISOString()};await updateState('announcements',a=>{a=Array.isArray(a)?a:[];a.push(item);return a.slice(-30)});s.status(201).json({message:'Announcement published.',announcement:item});});
app.post('/api/admin/announcements/:id/toggle',admin,async(q,s)=>{let found=false;await updateState('announcements',a=>(Array.isArray(a)?a:[]).map(x=>{if(x.id===q.params.id){x.active=x.active===false;found=true}return x}));if(!found)return s.status(404).json({message:'Announcement not found.'});s.json({message:'Announcement status updated.'});});
app.get('/api/admin/announcements',admin,async(q,s)=>s.json({announcements:(await getState('announcements')||[]).slice().reverse()}));
app.post('/api/document-services/submit',partnerAuth,async(q,s)=>{
 const b=q.body||{},kind=String(b.kind||''),name=String(b.fullName||'').trim();
 if(!['resume','marriage-proposal'].includes(kind))return s.status(400).json({message:'Invalid document service.'});
 if(name.length<2)return s.status(400).json({message:'Customer full name is required.'});
 const photo=String(b.photoData||'');if(photo&&!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo))return s.status(400).json({message:'Upload a valid JPG, PNG or WEBP photo.'});if(photo.length>1800000)return s.status(413).json({message:'Photo is too large. Please use an image under 1.3 MB.'});
 const partner=q.partner,m=String(partner.mobile),entryFee=50,activationFee=50,idem=String(q.get('Idempotency-Key')||b.idempotencyKey||'').slice(0,120);if(!idem)return s.status(400).json({message:'Payment request key missing. Please submit again.'});let result={};const c=await pool.connect();
 try{await c.query('BEGIN');const wr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='wallet' FOR UPDATE"),wallet=wr.rows[0]?.state_value||defaults.wallet;const er=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='documentFeesPaid' FOR UPDATE"),paid=er.rows[0]?.state_value||{};const dr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='documentEntries' FOR UPDATE"),entries=dr.rows[0]?.state_value||[];
  const prior=entries.find(x=>x.partnerId===partner.partnerId&&x.kind===kind&&x.idempotencyKey===idem);if(prior){await c.query('ROLLBACK');return s.status(200).json({message:'This document payment was already processed. No additional charge was made.',reference:prior.reference,amount:prior.amount,balance:Number(wallet.wallets?.[m]||0),commission:2,alreadyPaid:true});}
  const key=partner.partnerId+':'+kind,activation=paid[key]?0:activationFee,total=activation+entryFee,balance=Number(wallet.wallets?.[m]||0);if(balance<total){await c.query('ROLLBACK');return s.status(402).json({message:`Insufficient valid wallet balance. ₹${total} required (₹${activation} first-use fee + ₹50 entry).`,required:total,balance});}
  wallet.wallets=wallet.wallets||{};wallet.commissionBalances=wallet.commissionBalances||{};wallet.history=Array.isArray(wallet.history)?wallet.history:[];wallet.wallets[m]=balance-total;wallet.commissionBalances[m]=Number(wallet.commissionBalances[m]||0)+2;
  const label=kind==='resume'?'Resume':'Marriage Proposal',ref='NDS-DOC-'+Date.now()+'-'+crypto.randomBytes(2).toString('hex').toUpperCase(),now=new Date().toISOString();if(activation){paid[key]=now;wallet.history.push({id:ref+'-ACT',mobile:m,partnerId:partner.partnerId,amount:-activation,type:label+' one-time activation fee',serviceName:label,status:'₹50 one-time activation fee deducted',createdAt:now});}
  wallet.history.push({id:ref,mobile:m,partnerId:partner.partnerId,amount:-entryFee,type:label+' entry charge',serviceName:label,reference:ref,status:'₹50 entry fee deducted',createdAt:now});wallet.history.push({id:ref+'-COM',mobile:m,partnerId:partner.partnerId,amount:2,type:label+' commission credited',serviceName:label,reference:ref,status:'₹2 commission credited',createdAt:now});
  entries.push({reference:ref,kind,partnerId:partner.partnerId,partnerRole:partner.role,partnerMobile:m,fullName:name,details:(b.details&&typeof b.details==='object'&&!Array.isArray(b.details)?b.details:{}),photoData:photo,photoIncluded:!!photo,template:Number(b.template)||1,color:String(b.color||'pink'),amount:total,balanceAfterPayment:wallet.wallets[m],commission:2,commissionBalanceAfterPayment:wallet.commissionBalances[m],idempotencyKey:idem,createdAt:now,updatedAt:now});
  await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='wallet'",[JSON.stringify(wallet)]);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='documentFeesPaid'",[JSON.stringify(paid)]);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='documentEntries'",[JSON.stringify(entries.slice(-2000))]);await c.query('COMMIT');result={reference:ref,amount:total,balance:wallet.wallets[m],commission:2,commissionBalance:wallet.commissionBalances[m]};
 }catch(e){await c.query('ROLLBACK');console.error('Document service payment failed:',e);return s.status(500).json({message:'Payment status could not be confirmed. Retry safely using the same request; duplicate charges are prevented.'});}finally{c.release()}
 s.status(201).json({message:'Payment successful. Download your PDF below.',...result});
});
app.get('/api/document-services/history',partnerAuth,async(q,s)=>{try{const rows=await getState('documentEntries');const entries=(Array.isArray(rows)?rows:[]).filter(x=>x.partnerId===q.partner.partnerId).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,100).map(x=>({reference:x.reference,kind:x.kind,amount:x.amount,balanceAfterPayment:x.balanceAfterPayment,commission:x.commission??2,commissionBalanceAfterPayment:x.commissionBalanceAfterPayment,createdAt:x.createdAt,photoIncluded:!!x.photoIncluded,template:x.template,color:x.color,editAvailable:!x.editUsed}));s.set('Cache-Control','no-store');s.json({entries});}catch(e){s.status(500).json({message:'Could not load document history.'});}});
app.get('/api/document-services/:reference',partnerAuth,async(q,s)=>{try{const rows=await getState('documentEntries');const x=(Array.isArray(rows)?rows:[]).find(v=>v.reference===q.params.reference&&v.partnerId===q.partner.partnerId);if(!x)return s.status(404).json({message:'Document entry not found.'});s.set('Cache-Control','no-store');s.json({entry:{reference:x.reference,kind:x.kind,fullName:x.fullName||'',details:x.details||{},photoData:x.photoData||'',photoIncluded:!!x.photoIncluded,editAvailable:!x.editUsed,template:x.template||1,color:x.color||'pink',amount:x.amount,createdAt:x.createdAt}});}catch(e){s.status(500).json({message:'Could not load document details.'});}});
app.put('/api/document-services/:reference',partnerAuth,async(q,s)=>{try{const b=q.body||{},name=String(b.fullName||'').trim();if(name.length<2)return s.status(400).json({message:'Customer full name is required.'});const details=b.details&&typeof b.details==='object'&&!Array.isArray(b.details)?b.details:{};const photo=String(b.photoData||'');if(photo&&!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo))return s.status(400).json({message:'Invalid photo.'});if(photo.length>1800000)return s.status(413).json({message:'Photo is too large.'});let found=false,alreadyUsed=false;await updateState('documentEntries',rows=>(Array.isArray(rows)?rows:[]).map(x=>{if(x.reference===q.params.reference&&x.partnerId===q.partner.partnerId){found=true;if(x.editUsed){alreadyUsed=true;return x;}x.fullName=name;x.details=details;x.photoData=photo;x.photoIncluded=!!photo;x.template=Number(b.template)||1;x.color=String(b.color||'pink');x.editUsed=true;x.editUsedAt=new Date().toISOString();x.updatedAt=x.editUsedAt;}return x;}));if(!found)return s.status(404).json({message:'Document entry not found.'});if(alreadyUsed)return s.status(409).json({message:'This entry has already used its one allowed edit. A new entry and applicable charges are required for further changes.'});s.json({message:'One-time edit saved. Download the updated PDF now; further edits require a new paid entry.'});}catch(e){s.status(500).json({message:'Could not save document changes.'});}});

// Public live partner counts and verified partner feedback.
app.get('/api/public/partner-stats',async(q,s)=>{try{
 const partners=await getPartners(),approved=(Array.isArray(partners)?partners:[]).filter(p=>String(p.status||'').toLowerCase()==='approved');
 const liveRetailers=approved.filter(p=>String(p.role||p.partnerType||'').toLowerCase()==='retailer').length;
 const liveDistributors=approved.filter(p=>String(p.role||p.partnerType||'').toLowerCase()==='distributor').length;
 // User-supplied opening totals; subsequent approved registrations increase these live counters.
 const retailers=510+Math.max(0,liveRetailers-3);
 const distributors=520+Math.max(0,liveDistributors-8);
 s.set('Cache-Control','no-store');s.json({total:retailers+distributors,retailers,distributors});
}catch(e){s.status(500).json({message:'Could not load partner counts.'})}});
app.get('/api/public/feedback',async(q,s)=>{try{
 const rows=await getState('feedback');const items=(Array.isArray(rows)?rows:[]).slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,100);
 const safeItems=items.map(x=>({...x,maskedPartnerId:String(x.partnerId||'').length>4?'••••'+String(x.partnerId).slice(-4):'••••'}));s.set('Cache-Control','no-store');s.json({items:safeItems});
}catch(e){s.status(500).json({message:'Could not load feedback.'})}});
app.post('/api/partner/feedback',partnerAuth,async(q,s)=>{try{
 const rating=Number(q.body?.rating),message=String(q.body?.message||'').trim().replace(/<[^>]*>/g,'').slice(0,500);
 if(!Number.isInteger(rating)||rating<1||rating>5)return s.status(400).json({message:'Choose a rating from 1 to 5.'});
 if(message.length<8)return s.status(400).json({message:'Feedback must contain at least 8 characters.'});
 const p=q.partner,role=String(p.role||p.partnerType||'').toLowerCase();
 if(!['retailer','distributor'].includes(role))return s.status(403).json({message:'Only approved Retailer and Distributor partners can submit feedback.'});
 const item={id:crypto.randomUUID(),partnerId:p.partnerId,partnerName:String(p.name||p.fullName||'Partner').slice(0,80),role:role==='retailer'?'Retailer':'Distributor',rating,message,createdAt:new Date().toISOString()};
 await updateState('feedback',rows=>{const list=Array.isArray(rows)?rows:[];const previous=list.findIndex(x=>x.partnerId===p.partnerId);if(previous>=0)list.splice(previous,1);list.unshift(item);return list.slice(0,1000)});
 s.status(201).json({message:'Thank you. Your feedback is now live.',item});
}catch(e){console.error('Partner feedback failed:',e);s.status(500).json({message:'Could not save feedback.'})}});

app.use('/api',(q,s)=>s.status(404).json({message:'API route not found'}));app.use((e,q,s,n)=>{console.error(e);s.status(500).json({message:'Internal server error'})});
const PORT=process.env.PORT||3000;
initDb().then(()=>app.listen(PORT,()=>console.log('NISAR API connected to PostgreSQL and listening on '+PORT))).catch(e=>{console.error('Database initialization failed:',e.message);process.exit(1)});
