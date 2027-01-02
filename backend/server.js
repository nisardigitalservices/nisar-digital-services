const express=require('express'),cors=require('cors'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const {Pool}=require('pg');
const {notifyPartner,notifyApprovedPartners}=require('./whatsapp');
const catalog=require('./services.json'),pvcCatalog=require('./pvc-catalog.json'),app=express();
app.use(cors());app.use(express.json({limit:'8mb'}));
// DATABASE_URL must be the complete PostgreSQL connection URI copied from the
// database provider (Render Internal Database URL or Neon Primary connection string).
// Render Internal Database URLs may use a private hostname without a public DNS suffix.
const databaseUrl=String(process.env.DATABASE_URL||'').trim();
let databaseHost='';
try { if(databaseUrl) databaseHost=new URL(databaseUrl).hostname; } catch {}
if(!databaseUrl) console.warn('DATABASE_URL is missing. Add the full PostgreSQL connection URL in Render > backend service > Environment.');
else if(!/^postgres(?:ql)?:$/.test((()=>{try{return new URL(databaseUrl).protocol}catch{return ''}})())) console.warn('DATABASE_URL is not a valid PostgreSQL URL. Copy the complete Internal Database URL / Primary connection string, including postgres:// or postgresql://.');
else if(!databaseHost) console.warn('DATABASE_URL hostname could not be read. Copy the complete Internal Database URL from the Render database dashboard.');
const pool=new Pool({connectionString:databaseUrl||undefined,ssl:databaseUrl?{rejectUnauthorized:false}:false,max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:15000});
const defaults={partners:[],wallet:{requests:[],wallets:{},commissionBalances:{},history:[],pvcFormFeesPaid:{}},services:[],resets:[],catalog:[],emailOtps:[],pvcOrders:[],documents:[],specialRequests:[],announcements:[]};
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
 if(!databaseUrl)throw new Error('DATABASE_URL is missing. In Render, open the PostgreSQL database and copy its complete Internal Database URL (or Neon Primary connection string) into the backend service Environment as DATABASE_URL.');
  if(!/^postgres(?:ql)?:$/.test((()=>{try{return new URL(databaseUrl).protocol}catch{return ''}})()))throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL. It must start with postgres:// or postgresql:// and include username, password, host and database name.');
  if(!databaseHost)throw new Error('DATABASE_URL hostname could not be read. Copy the complete Internal Database URL from the Render database dashboard.');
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
function feeFor(service){if(Number.isFinite(Number(service.entryCharge)))return Math.max(0,Number(service.entryCharge));return ['official-directory','official-information'].includes(String(service.linkType||''))?0:30}
function commissionFor(role,charge,service){const r=String(role||'').trim().toLowerCase();return Number(charge)>0?(r==='retailer'?3:r==='distributor'?5:0):0}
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
  const language=String((q.body||{}).language||'').toLowerCase();
  const languageName=NDS_LANGUAGES[language]||'the same language used by the customer';
  if(question.length<2)return s.status(400).json({message:'Please type a service question.'});
  const liveCatalog=await getCatalog();
  const lower=question.toLowerCase();
  const isCountQuestion=/(total|how many|number of|count|कितने|कुल|कितनी|ఎన్ని|మొత్తం|எத்தனை|कितना)\s*(services?|सेवाएं|सेवाएँ|सर्विस|సేవలు|சேவைகள்)?/.test(lower)
    || /(services?|सर्विसेस?|सेवाएं|सेवाएँ|సేవలు|சேவைகள்).*(total|count|कितने|कुल|ఎన్ని|மொத்தம்)/.test(lower);
  if(isCountQuestion){
    const count=liveCatalog.length;
    const answer=(language==='hi'||/[अ-ह]/.test(question))
      ?`NISAR DIGITAL SERVICES पोर्टल पर इस समय कुल ${count.toLocaleString('en-IN')} सेवाएँ उपलब्ध हैं।`
      :(language==='te'||/[ఀ-౿]/.test(question))
      ?`NISAR DIGITAL SERVICES పోర్టల్‌లో ప్రస్తుతం మొత్తం ${count.toLocaleString('en-IN')} సేవలు అందుబాటులో ఉన్నాయి.`
      :`NISAR DIGITAL SERVICES currently has ${count.toLocaleString('en-IN')} services in its live catalogue.`;
    return s.json({answer,services:[]});
  }

  const flightIntent=/(flight|air ticket|airline|విమాన|విమాన టికెట్|ఫ్లైట్|फ्लाइट|हवाई टिकट)/i.test(question);
  const busIntent=/(bus|బస్సు|बस|பேருந்து)/i.test(question);
  const aliases=[
   [/voter|votar|vote|epic|मतदाता|वोटर|ఓటరు|వోటర్|வாக்காளர்|ಮತದಾರ|ভোটার|ووٹر/gi,'voter id'],
   [/pvc|পি ভি সি|पीवीसी|పీవీసీ|பிவிசி/gi,'pvc card'],
   [/aadhaar|aadhar|आधार|ఆధార్|ஆதார்|ಆಧಾರ್/gi,'aadhaar'],
   [/pan card|pan|पैन|పాన్/gi,'pan card'],
   [/driving licence|driving license|dl|ड्राइविंग लाइसेंस|డ్రైవింగ్ లైసెన్స్/gi,'driving licence'],
   [/ration|rice card|राशन|రేషన్/gi,'ration card'],
   [/ayushman|आयुष्मान|ఆయుష్మాన్/gi,'ayushman card'],
   [/passport|पासपोर्ट|పాస్‌పోర్ట్/gi,'passport']
  ];
  let normalized=lower;
  for(const [pattern,replacement] of aliases)if(pattern.test(lower))normalized+=' '+replacement;
  const stop=new Set(['how','what','where','when','for','the','and','can','get','apply','please','tell','about','service','information','need','want','process','करना','कैसे','क्या','है','बताओ','जानकारी','kaise','kese','karna','hai','h','batao','chahiye','price','charges','cost','apply']);
  const terms=[...new Set(normalized.replace(/[^a-z0-9\s-]/g,' ').split(/\s+/).filter(w=>w.length>1&&!stop.has(w)))];
  const candidateCatalog=flightIntent
    ?liveCatalog.filter(item=>/flight booking services/i.test(String(item.category||'')) || /flight|air ticket|irctc air/i.test(String(item.name||'')))
    :busIntent
    ?liveCatalog.filter(item=>/bus/i.test(String(item.name||'')) || /bus/i.test(String(item.category||'')))
    :liveCatalog;
  const scoreItem=item=>{
   const name=String(item.name||'').toLowerCase(),cat=String(item.category||'').toLowerCase(),note=String(item.note||'').toLowerCase();
   let score=0;
   for(const t of terms){if(name.includes(t))score+=10;if(cat.includes(t))score+=1;if(note.includes(t))score+=0.25;}
   if(lower.includes(name)&&name.length>2)score+=20;
   if(flightIntent && (/flight|air ticket|irctc air/.test(name)||/flight booking services/.test(cat)))score+=30;
   if(busIntent && /bus/.test(name))score+=30;
   if(/pvc/.test(lower)&&/voter|epic/.test(lower)&&/voter|epic/.test(name))score+=30;
   return score;
  };
  let ranked=candidateCatalog.map(item=>({item,score:scoreItem(item)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
  // Do not let a broad category match mix unrelated services into the answer.
  if(flightIntent)ranked=ranked.filter(x=>/flight|air ticket|irctc air/i.test(String(x.item.name||'')) || /flight booking services/i.test(String(x.item.category||'')));
  if(busIntent)ranked=ranked.filter(x=>/bus/i.test(String(x.item.name||'')) || /bus/i.test(String(x.item.category||'')));
  const matches=ranked.slice(0,8).map(x=>x.item);
  const pvcMatches=(Array.isArray(pvcCatalog)?pvcCatalog:[])
   .flatMap(group=>(group.cards||[]).map(card=>({category:group.category,name:card})))
   .filter(card=>terms.some(t=>card.name.toLowerCase().includes(t)) || (/pvc/.test(lower)&&/voter|epic/.test(lower)&&/voter|epic/.test(card.name.toLowerCase()))).slice(0,8);
  const serviceContext=matches.map(item=>({
   id:item.id,name:item.name,category:item.category,scope:item.scope||'',
   entryCharge:feeFor(item),registrationFee:Number(item.registrationFee||0),
   registrationFeeType:item.registrationFeeType||'',
   linkType:item.linkType||'',note:item.note||'',status:item.status||'',linkNote:item.linkNote||''
  }));
  const pvcContext=pvcMatches.map(item=>({name:item.name,category:item.category,customerPriceINR:300}));
  const prompt=`You are NISAR DIGITAL SERVICES customer-support assistant.
Reply only in ${languageName}, matching the customer's language and script. Understand typos, Hinglish and transliteration.
ANSWER ONLY WHAT WAS ASKED. If the customer asks about flight booking, list only flight booking services from the supplied matching records. Never include bus services, unrelated services or a general catalogue dump in a flight answer. If they ask for one service, answer only about that service. If they ask for a list in a category, list only matching records from that category.
LIVE CATALOGUE MATCHES (source of truth; latest database records): ${JSON.stringify(serviceContext)}
PVC CARD DATA: ${JSON.stringify(pvcContext)}
CHARGES: Quote only the exact entryCharge provided for the matching service. The IRCTC Air flight booking service portal entry charge is ₹100. Do not say ₹30 for IRCTC Air. If the matching record has no entryCharge, say its NISAR portal charge is not listed/confirmed; never borrow another service's price. Registration fee is separate and only mention it if the record explicitly has one. Do not show retailer/distributor commission to customers.
PVC: For Voter ID PVC, guide the customer to login, open PVC Card Services, select Voter ID Card (Digital EPIC Card), fill the portal order form and submit. The current PVC order interface price is ₹300 per card; make clear this is the NISAR portal PVC order price, not a government fee. Do not request sensitive personal details in chat.
For a question about total services, answer with the live catalogue count supplied in context; do not ask for clarification. Do not invent services, prices, documents, government charges, deadlines or guarantees. Do not claim this chat submits an application. Do not expose direct URLs. Keep answers concise, clear and relevant.
Customer question: ${question}`;
  let answer=null;
  try{answer=await geminiGenerate(prompt);}catch(aiError){console.error('NISAR Gemini assistant generation failed:',aiError.message);}
  if(!answer){
   answer=language==='hi'?'माफ़ कीजिए, अभी AI जवाब सेवा से उत्तर नहीं मिल पाया। कृपया थोड़ी देर बाद फिर पूछें।'
    :language==='te'?'క్షమించండి, ప్రస్తుతం AI సమాధానం అందుబాటులో లేదు. కొద్దిసేపటి తర్వాత మళ్లీ ప్రయత్నించండి.'
    :'Sorry, the AI reply service did not return an answer just now. Please try again shortly.';
  }
  s.json({answer,services:matches.map(item=>({name:item.name,category:item.category}))});
 }catch(e){console.error('NISAR assistant error:',e&&e.stack||e);s.status(503).json({message:'Service assistant is temporarily unavailable. Please try again or contact support.'});}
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
 const qty=Math.max(1,Math.min(100,Number(b.quantity)||1)),amount=300*qty,commission=(String(q.partner.role).toLowerCase()==='retailer'?2:String(q.partner.role).toLowerCase()==='distributor'?3:0)*qty,m=String(q.partner.mobile),reference='NDS-PVC-'+Date.now()+'-'+crypto.randomBytes(2).toString('hex').toUpperCase();
 let order,balance=0,commissionBalance=0;const c=await pool.connect();
 try{
  await c.query('BEGIN');
  const wr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='wallet' FOR UPDATE"),wallet=wr.rows[0]?.state_value||defaults.wallet;
  if(!(wallet.pvcFormFeesPaid||{})[q.partner.partnerId]){await c.query('ROLLBACK');return s.status(403).json({message:'Activate ALL PVC CARD DELIVERY first. The one-time ₹200 form fee has not been paid.'});}
  const current=Number(wallet.wallets[m]||0);if(current<amount){await c.query('ROLLBACK');return s.status(402).json({message:`Insufficient wallet balance. ₹${amount} is required for this PVC card order.`,required:amount,balance:current});}
  wallet.wallets[m]=current-amount;wallet.commissionBalances=wallet.commissionBalances||{};wallet.commissionBalances[m]=Number(wallet.commissionBalances[m]||0)+commission;
  const serviceName=card==='OTHER PVC CARD'?String(b.otherCardName).trim():card;
  wallet.history.push({id:'PVC'+Date.now(),mobile:m,partnerId:q.partner.partnerId,amount:-amount,type:'PVC card order',serviceName,reference,status:'PVC order payment deducted',createdAt:new Date().toISOString()});
  wallet.history.push({id:'PVCCOM'+Date.now(),mobile:m,partnerId:q.partner.partnerId,amount:commission,type:'PVC order commission credited',serviceName,reference,status:'role-based commission credited to Commission Balance',createdAt:new Date().toISOString()});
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
// NISAR 14 Special Services: paid manual application summaries + safe API adapters.
// These PDFs are clearly marked as non-government application records; no ID/card is fabricated.
const specialServices={
 'manual-pan':{name:'Manual PAN Application',kind:'manual',price:200},
 'manual-aadhaar':{name:'Manual Aadhaar Application',kind:'manual',price:200},
 'manual-gazette':{name:'Gazette Application',kind:'manual',price:200},
 'manual-voter':{name:'Manual Voter Application',kind:'manual',price:200},
 'rc-find':{name:'RC Find / RC PDF',kind:'automatic',price:80,provider:'RC_LOOKUP_URL'},
 'dl-find':{name:'DL Find / DL PDF',kind:'automatic',price:80,provider:'DL_LOOKUP_URL'},
 'pan-find':{name:'PAN Find',kind:'automatic',price:80,provider:'PAN_LOOKUP_URL'},
 'voter-find':{name:'Voter ID Find',kind:'automatic',price:120,provider:'VOTER_LOOKUP_URL'},
 'ayushman-card':{name:'Ayushman Card',kind:'automatic',price:80,provider:'AYUSHMAN_LOOKUP_URL'},
 'farmer-id':{name:'Farmer ID',kind:'automatic',price:150,provider:'FARMER_LOOKUP_URL'},
 'eshram-card':{name:'e-Shram Card',kind:'automatic',price:120,provider:'ESHRAM_LOOKUP_URL'},
 'udid-card':{name:'UDID Card',kind:'automatic',price:150,provider:'UDID_LOOKUP_URL'},
 'mobile-details':{name:'Mobile Details',kind:'automatic',price:200,provider:'MOBILE_LOOKUP_URL'},
 'pan-aadhaar-find':{name:'PAN to Aadhaar Find',kind:'automatic',price:450,provider:'PAN_AADHAAR_LOOKUP_URL'}
};
// One-time activation for the complete 14 Special Services module (per Partner ID).
// Existing per-service prices and commissions below remain unchanged.
app.post('/api/special-services/activate',partnerAuth,async(q,s)=>{
 const mobile=q.partner.mobile,partnerId=q.partner.partnerId,fee=300;let result={alreadyPaid:false,balance:0};
 await updateState('wallet',wallet=>{
  wallet.wallets=wallet.wallets||{};wallet.history=wallet.history||[];wallet.specialServicesActivationFees=wallet.specialServicesActivationFees||{};
  const current=Number(wallet.wallets[mobile]||0);
  if(wallet.specialServicesActivationFees[partnerId]){result={alreadyPaid:true,balance:current,paidAt:wallet.specialServicesActivationFees[partnerId]};return wallet;}
  if(current<fee){result={insufficient:true,balance:current,required:fee};return wallet;}
  const now=new Date().toISOString();wallet.wallets[mobile]=current-fee;wallet.specialServicesActivationFees[partnerId]=now;
  wallet.history.push({id:'SPACT-'+partnerId+'-'+Date.now(),mobile,partnerId,amount:-fee,type:'Special Services one-time activation',serviceName:'14 Special Services — one-time activation',status:'₹300 activation paid; all 14 services unlocked',createdAt:now});
  result={alreadyPaid:false,balance:wallet.wallets[mobile],paidAt:now};return wallet;
 });
 if(result.insufficient)return s.status(402).json({message:`One-time activation requires ₹300. Current wallet balance ₹${result.balance}. Please recharge and try again.`,required:300,balance:result.balance});
 s.json({message:result.alreadyPaid?'14 Special Services are already activated.':'₹300 one-time activation successful. All 14 Special Services are unlocked.',alreadyPaid:result.alreadyPaid,activationFee:result.alreadyPaid?0:300,balance:result.balance,paidAt:result.paidAt});
});
app.get('/api/special-services',partnerAuth,(q,s)=>s.json({services:Object.entries(specialServices).map(([id,x])=>({id,...x,available:x.kind==='manual'?x.price!==null:!!process.env[x.provider]}))}));
app.get('/api/special-services/history',partnerAuth,async(q,s)=>{const rows=await getState('specialRequests');s.json({entries:rows.filter(x=>x.partnerId===q.partner.partnerId).slice(-100).reverse().map(({photoData,...x})=>({...x,hasPhoto:!!photoData}))})});
app.post('/api/special-services/submit',partnerAuth,async(q,s)=>{
 const b=q.body||{},id=String(b.serviceId||''),cfg=specialServices[id];
 const activationWallet=await getWallet();if(!(activationWallet.specialServicesActivationFees||{})[q.partner.partnerId])return s.status(403).json({message:'Activate 14 Special Services first. The one-time ₹300 activation has not been paid.'});
 if(!cfg||cfg.kind!=='manual')return s.status(400).json({message:'Invalid manual service.'});
 if(cfg.price===null)return s.status(409).json({message:'Manual Voter ID price is not configured. No amount has been deducted.'});
 const fullName=String(b.fullName||'').trim();if(fullName.length<2)return s.status(400).json({message:'Applicant full name is required.'});
 const details=b.details&&typeof b.details==='object'?b.details:{};const safeDetails={};let photoData='';for(const [k,v] of Object.entries(details).slice(0,30)){if(k==='photoData'){const raw=String(v||'');if(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(raw)&&raw.length<1800000)photoData=raw;continue;}const value=String(v??'').trim().slice(0,500);if(value)safeDetails[String(k).slice(0,60)]=value;}
 const reference='NDS-APP-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex').toUpperCase(),mobile=q.partner.mobile,role=String(q.partner.role||'').toLowerCase(),commission=role==='retailer'?2:role==='distributor'?4:0,amount=cfg.price;
 const c=await pool.connect();let balance=0;try{await c.query('BEGIN');const wr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='wallet' FOR UPDATE"),wallet=wr.rows[0]?.state_value||defaults.wallet;const sr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='specialRequests' FOR UPDATE"),rows=sr.rows[0]?.state_value||[];const idem=String(b.idempotencyKey||'').slice(0,100);if(idem&&rows.some(x=>x.partnerId===q.partner.partnerId&&x.idempotencyKey===idem)){await c.query('ROLLBACK');return s.status(409).json({message:'This request was already submitted.'});}
 const current=Number(wallet.wallets?.[mobile]||0);if(current<amount){await c.query('ROLLBACK');return s.status(402).json({message:`Insufficient wallet balance. Required ₹${amount}; available ₹${current}.`});}
 wallet.wallets=wallet.wallets||{};wallet.wallets[mobile]=current-amount+commission;wallet.commissionBalances=wallet.commissionBalances||{};wallet.commissionBalances[mobile]=Number(wallet.commissionBalances[mobile]||0)+commission;wallet.history=wallet.history||[];const now=new Date().toISOString();wallet.history.push({id:'SP-'+Date.now(),mobile,partnerId:q.partner.partnerId,amount:-amount,type:'Special service payment',serviceName:cfg.name,reference,status:'Application summary generated',createdAt:now});if(commission)wallet.history.push({id:'SPCOM-'+Date.now(),mobile,partnerId:q.partner.partnerId,amount:commission,type:'Service commission credited to wallet',serviceName:cfg.name,reference,status:'Credited to wallet',createdAt:now});
 rows.push({reference,serviceId:id,serviceName:cfg.name,partnerId:q.partner.partnerId,partnerRole:q.partner.role,fullName,details:safeDetails,photoData,amount,commission,balanceAfterPayment:wallet.wallets[mobile],status:'Application summary ready',idempotencyKey:idem,createdAt:now});await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='wallet'",[JSON.stringify(wallet)]);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='specialRequests'",[JSON.stringify(rows)]);await c.query('COMMIT');balance=wallet.wallets[mobile];
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}s.status(201).json({message:'Payment successful. Non-government application summary is ready.',reference,amount,commission,balance,pdfUrl:'/api/special-services/'+reference+'/pdf'});
});
app.post('/api/special-services/lookup',partnerAuth,async(q,s)=>{const activationWallet=await getWallet();if(!(activationWallet.specialServicesActivationFees||{})[q.partner.partnerId])return s.status(403).json({message:'Activate 14 Special Services first. The one-time ₹300 activation has not been paid.'});const b=q.body||{},id=String(b.serviceId||''),cfg=specialServices[id];if(!cfg||cfg.kind!=='automatic')return s.status(400).json({message:'Invalid automatic service.'});const endpoint=process.env[cfg.provider];if(!endpoint)return s.status(503).json({status:'provider_not_configured',message:'Authorized provider API is not configured. No wallet amount has been deducted.'});return s.status(501).json({status:'provider_adapter_required',message:'Provider URL is configured, but its documented authentication and response schema must be connected before lookups can run. No amount has been deducted.'});});
function jpegDimensions(buf){try{let i=2;while(i<buf.length){if(buf[i]!==0xFF){i++;continue;}const marker=buf[i+1];i+=2;if(marker===0xD8||marker===0xD9)continue;const len=buf.readUInt16BE(i);if([0xC0,0xC1,0xC2,0xC3,0xC5,0xC6,0xC7,0xC9,0xCA,0xCB,0xCD,0xCE,0xCF].includes(marker))return {height:buf.readUInt16BE(i+3),width:buf.readUInt16BE(i+5)};i+=len;} }catch(_){}return {width:600,height:800};}
function pdfEscape(v){return String(v??'').replace(/[^\x20-\x7E]/g,' ').replace(/([\\()])/g,'\\$1').slice(0,150)}
app.get('/api/special-services/:reference/pdf',partnerAuth,async(q,s)=>{
 const rows=await getState('specialRequests'),x=rows.find(v=>v.reference===q.params.reference&&v.partnerId===q.partner.partnerId);
 if(!x)return s.status(404).json({message:'Application not found.'});
 const labels={fullName:'Applicant Name',fatherName:'Father / Husband Name',dob:'Date of Birth',gender:'Gender',mobile:'Mobile Number',aadhaarNumber:'Aadhaar Number',address:'Address',oldName:'Existing Name',newName:'New Name',changeReason:'Reason for Change',state:'State',district:'District',mandal:'Mandal / Taluk',village:'Village',postOffice:'Post Office',pinCode:'PIN Code',epicNumber:'EPIC Number',age:'Age',assembly:'Assembly Constituency',partNumber:'Part Number',localLanguage:'Preferred Language'};
 const lines=['PRIVATE APPLICATION SUMMARY','NOT A GOVERNMENT-ISSUED ID OR CERTIFICATE','',`Reference: ${x.reference}`,`Service: ${x.serviceName}`,`Applicant: ${x.fullName}`,`Amount paid: INR ${x.amount}`,`Date: ${new Date(x.createdAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}`,'','APPLICANT-PROVIDED DETAILS:'];
 for(const [k,v] of Object.entries(x.details||{}))lines.push(`${labels[k]||k}: ${v}`);
 lines.push('','This document records information submitted by the applicant. It is not issued, authenticated, or endorsed by any government department.');
 const photo=x.photoData&&/^data:image\/jpeg;base64,/.test(x.photoData)?Buffer.from(x.photoData.split(',')[1],'base64'):null;const photoSize=photo?jpegDimensions(photo):{width:600,height:800};
 const wrapped=[];for(const line of lines){const value=String(line);if(!value){wrapped.push('');continue;}let rest=value;while(rest.length>78){let cut=rest.lastIndexOf(' ',78);if(cut<35)cut=78;wrapped.push(rest.slice(0,cut));rest=rest.slice(cut).trimStart();}wrapped.push(rest);}const textLines=wrapped.slice(0,46);let stream='BT /F1 9 Tf 42 800 Td 13 TL '+textLines.map((l,i)=>(i?'T* ':'')+'('+pdfEscape(l)+') Tj').join(' ')+' ET';
 let objects=[];let imageObj='';
 if(photo&&photo.length<1300000){imageObj=`/XObject << /Im1 6 0 R >>`;const scale=Math.min(115/photoSize.width,145/photoSize.height),iw=Math.max(1,photoSize.width*scale),ih=Math.max(1,photoSize.height*scale);stream+=`\nq ${iw.toFixed(2)} 0 0 ${ih.toFixed(2)} 430 610 cm /Im1 Do Q`;}
 objects.push('<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> ${imageObj} >> /Contents 5 0 R >>`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream,'binary')} >>\nstream\n${stream}\nendstream`);
 if(photo&&photo.length<1300000)objects.push(`<< /Type /XObject /Subtype /Image /Width ${photoSize.width} /Height ${photoSize.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${photo.length} >>\nstream\n${photo.toString('binary')}\nendstream`);
 let pdf='%PDF-1.4\n',offs=[0];for(let i=0;i<objects.length;i++){offs.push(Buffer.byteLength(pdf,'binary'));pdf+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}const xref=Buffer.byteLength(pdf,'binary');pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;for(let i=1;i<offs.length;i++)pdf+=String(offs[i]).padStart(10,'0')+' 00000 n \n';pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;s.set('Content-Type','application/pdf');s.set('Content-Disposition',`attachment; filename="${x.reference}.pdf"`);s.send(Buffer.from(pdf,'binary'));
});

// Resume and Marriage Proposal APIs (used by document-services.html)
app.get('/api/document-services/history',partnerAuth,async(q,s)=>{const rows=await getState('documents');s.json({entries:rows.filter(x=>x.partnerId===q.partner.partnerId).slice(-100).reverse().map(({photoData,...x})=>({...x,editAvailable:!x.editedAt}))})});
app.post('/api/document-services/submit',partnerAuth,async(q,s)=>{
 const b=q.body||{},kind=String(b.kind||''),fullName=String(b.fullName||'').trim();
 if(!['resume','marriage-proposal'].includes(kind))return s.status(400).json({message:'Invalid document type.'});
 if(fullName.length<2)return s.status(400).json({message:'Enter applicant full name.'});
 const idem=String(q.get('idempotency-key')||b.idempotencyKey||'').slice(0,120),reference='NDS-DOC-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex').toUpperCase(),mobile=q.partner.mobile,commission=String(q.partner.role).toLowerCase()==='retailer'?2:String(q.partner.role).toLowerCase()==='distributor'?3:0;
 let balance=0,amount=0;const c=await pool.connect();try{await c.query('BEGIN');
  const wr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='wallet' FOR UPDATE"),wallet=wr.rows[0]?.state_value||defaults.wallet;
  const dr=await c.query("SELECT state_value FROM nds_app_state WHERE state_key='documents' FOR UPDATE"),docs=dr.rows[0]?.state_value||[];
  const prior=idem&&docs.find(x=>x.partnerId===q.partner.partnerId&&x.idempotencyKey===idem);
  if(prior){await c.query('ROLLBACK');return s.json({message:'This document payment was already processed.',reference:prior.reference,amount:prior.amount,commission:prior.commission,balance:wallet.wallets[mobile]||0});}
  wallet.documentActivationFees=wallet.documentActivationFees||{};const feeKey=q.partner.partnerId+':'+kind,activation=wallet.documentActivationFees[feeKey]?0:50;amount=activation+50;
  const current=Number(wallet.wallets[mobile]||0);if(current<amount){await c.query('ROLLBACK');return s.status(402).json({message:`Insufficient wallet balance. ₹${amount} is required (₹${activation} activation + ₹50 document entry). Current balance ₹${current}.`});}
  wallet.wallets[mobile]=current-amount+commission;if(activation)wallet.documentActivationFees[feeKey]=new Date().toISOString();
  wallet.commissionBalances=wallet.commissionBalances||{};wallet.commissionBalances[mobile]=Number(wallet.commissionBalances[mobile]||0)+commission;
  const now=new Date().toISOString(),label=kind==='resume'?'Resume':'Marriage Proposal';
  wallet.history=wallet.history||[];wallet.history.push({id:'DOC-'+Date.now(),mobile,partnerId:q.partner.partnerId,amount:-amount,type:label+' document',serviceName:label,reference,status:'Document payment deducted',createdAt:now});
  if(commission)wallet.history.push({id:'DOCCOM-'+Date.now(),mobile,partnerId:q.partner.partnerId,amount:commission,type:'Service commission credited to wallet',serviceName:label,reference,status:'Credited to Valid Wallet Balance',createdAt:now});
  docs.push({reference,partnerId:q.partner.partnerId,partnerRole:q.partner.role,kind,fullName,details:b.details&&typeof b.details==='object'?b.details:{},photoData:typeof b.photoData==='string'?b.photoData:'',template:Math.max(1,Math.min(20,Number(b.template)||1)),color:String(b.color||'pink').slice(0,30),amount,activationFee:activation,commission,balanceAfterPayment:wallet.wallets[mobile],editAvailable:true,idempotencyKey:idem,createdAt:now});
  await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='wallet'",[JSON.stringify(wallet)]);await c.query("UPDATE nds_app_state SET state_value=$1::jsonb,updated_at=NOW() WHERE state_key='documents'",[JSON.stringify(docs)]);await c.query('COMMIT');balance=wallet.wallets[mobile];
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 s.status(201).json({message:'Payment successful. Document saved to history.',reference,amount,commission,balance});
});
app.get('/api/document-services/:reference',partnerAuth,async(q,s)=>{const rows=await getState('documents'),entry=rows.find(x=>x.reference===q.params.reference&&x.partnerId===q.partner.partnerId);if(!entry)return s.status(404).json({message:'Document not found.'});s.json({entry:{...entry,editAvailable:!entry.editedAt}})});
app.put('/api/document-services/:reference',partnerAuth,async(q,s)=>{const b=q.body||{};let result='missing';await updateState('documents',rows=>{const x=rows.find(v=>v.reference===q.params.reference&&v.partnerId===q.partner.partnerId);if(!x)return rows;if(x.editedAt){result='edited';return rows;}x.fullName=String(b.fullName||x.fullName).trim();x.details=b.details&&typeof b.details==='object'?b.details:x.details;x.photoData=typeof b.photoData==='string'?b.photoData:'';x.template=Math.max(1,Math.min(20,Number(b.template)||x.template||1));x.color=String(b.color||x.color||'pink').slice(0,30);x.editedAt=new Date().toISOString();result='ok';return rows;});if(result==='missing')return s.status(404).json({message:'Document not found.'});if(result==='edited')return s.status(409).json({message:'The one allowed edit has already been used.'});s.json({message:'Document updated successfully. You can download the updated PDF from History.'})});
// NISAR Notification Manager — additive PostgreSQL-backed state; does not alter partner/wallet records.
app.get('/api/announcements',async(q,s)=>{try{const rows=await getState('announcements');s.json({announcements:(Array.isArray(rows)?rows:[]).filter(x=>x&&x.active).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')))});}catch(e){console.error('Public announcements:',e.message);s.status(500).json({message:'Unable to load announcements.'});}});
app.get('/api/admin/announcements',admin,async(q,s)=>{try{const rows=await getState('announcements');s.json({announcements:Array.isArray(rows)?rows:[]});}catch(e){s.status(500).json({message:'Unable to load announcements.'});}});
app.post('/api/admin/announcements',admin,async(q,s)=>{try{const title=String(q.body?.title||'').trim().replace(/\s+/g,' ');if(!title||title.length>100)return s.status(400).json({message:'Enter a notification title (1–100 characters).'});const item={id:'NDS-ANN-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),title,active:true,createdAt:new Date().toISOString()};await updateState('announcements',rows=>[item,...(Array.isArray(rows)?rows:[])].slice(0,100));s.status(201).json({message:'Announcement published.',announcement:item});}catch(e){console.error('Publish announcement:',e.message);s.status(500).json({message:'Unable to publish announcement.'});}});
app.post('/api/admin/announcements/:id/toggle',admin,async(q,s)=>{try{let found=false;const rows=await updateState('announcements',items=>(Array.isArray(items)?items:[]).map(x=>{if(x.id===q.params.id){found=true;return {...x,active:!x.active};}return x;}));if(!found)return s.status(404).json({message:'Announcement not found.'});s.json({message:'Announcement status updated.',announcements:rows});}catch(e){s.status(500).json({message:'Unable to update announcement.'});}});
app.use('/api',(q,s)=>s.status(404).json({message:'API route not found'}));app.use((e,q,s,n)=>{console.error(e);s.status(500).json({message:'Internal server error'})});
const PORT=process.env.PORT||3000;
initDb().then(()=>app.listen(PORT,()=>console.log('NISAR API connected to PostgreSQL and listening on '+PORT))).catch(e=>{console.error('Database initialization failed:',e.message);if(/ENOTFOUND|getaddrinfo/i.test(String(e.message)))console.error('ACTION REQUIRED: Render could not resolve the DATABASE_URL host. In the PostgreSQL database dashboard copy the full Internal Database URL, then set it as DATABASE_URL in the nisar-digital-services-api service Environment. Save and redeploy. Do not change application data or create a new database.');process.exit(1)});
