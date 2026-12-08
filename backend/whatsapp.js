/**
 * NISAR DIGITAL SERVICES — resilient WhatsApp Cloud API notifications.
 * Configure credentials and approved template names privately in Render.
 * Templates must accept two body parameters: {{1}} title and {{2}} details.
 */
const GRAPH_API_VERSION=process.env.WHATSAPP_GRAPH_API_VERSION||process.env.WA_GRAPH_API_VERSION||'v23.0';
function config(){
 return {token:process.env.WHATSAPP_ACCESS_TOKEN||process.env.WA_ACCESS_TOKEN,phoneId:process.env.WHATSAPP_PHONE_NUMBER_ID||process.env.WA_PHONE_NUMBER_ID,language:process.env.WHATSAPP_TEMPLATE_LANGUAGE||process.env.WA_TEMPLATE_LANGUAGE||'en'};
}
function templateFor(event){
 const e=String(event||'').toUpperCase();
 if(e.includes('REGISTRATION'))return process.env.WA_TEMPLATE_REGISTRATION||process.env.WHATSAPP_TEMPLATE_REGISTRATION||'nisar_registration_approved';
 if(e.includes('PASSWORD'))return process.env.WA_TEMPLATE_PASSWORD_RESET||process.env.WHATSAPP_TEMPLATE_PASSWORD_RESET||'nisar_password_reset_approved';
 if(e.includes('RECHARGE'))return process.env.WA_TEMPLATE_RECHARGE||process.env.WHATSAPP_TEMPLATE_RECHARGE||'nisar_recharge_approved';
 return process.env.WA_TEMPLATE_SERVICE_UPDATE||process.env.WHATSAPP_TEMPLATE_SERVICE_UPDATE||'nisar_service_update';
}
function normalizeNumber(value){let n=String(value||'').replace(/\D/g,'');if(n.length===10)n='91'+n;return /^[1-9]\d{7,14}$/.test(n)?n:'';}
async function sendTemplate(to,templateName,languageCode,bodyParameters){
 const c=config();if(!c.token||!c.phoneId)throw new Error('WhatsApp is not configured: set WA_ACCESS_TOKEN and WA_PHONE_NUMBER_ID in Render.');
 const number=normalizeNumber(to);if(!number)throw new Error('Recipient mobile number is invalid.');
 if(!templateName)throw new Error('Approved WhatsApp template name is missing.');
 const response=await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${c.phoneId}/messages`,{method:'POST',headers:{Authorization:`Bearer ${c.token}`,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to:number,type:'template',template:{name:templateName,language:{code:languageCode||c.language},components:[{type:'body',parameters:(bodyParameters||[]).map(value=>({type:'text',text:String(value).slice(0,1024)}))}]}}),signal:AbortSignal.timeout(20000)});
 const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result?.error?.message||`WhatsApp API error (${response.status})`);return result;
}
async function notifyPartner(to,eventTitle,details){
 try{const result=await sendTemplate(to,templateFor(eventTitle),'', [String(eventTitle||'NISAR DIGITAL SERVICES'),String(details||'')]);return {sent:true,result};}
 catch(error){console.warn('WhatsApp notification not sent:',error.message);return {sent:false,reason:error.message};}
}
async function notifyApprovedPartners(partners,eventTitle,details){
 const approved=(Array.isArray(partners)?partners:[]).filter(p=>p&&p.status==='Approved'&&p.mobile);
 let sent=0;const failures=[];
 for(const partner of approved){const result=await notifyPartner(partner.mobile,eventTitle,details);if(result.sent)sent++;else failures.push({partnerId:partner.partnerId||'',reason:result.reason});}
 return {sent,attempted:approved.length,failed:failures.length,failures};
}
module.exports={notifyPartner,notifyApprovedPartners,sendWhatsAppTemplate:sendTemplate};
