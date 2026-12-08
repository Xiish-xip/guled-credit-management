const Data = (()=>{
  const KEYS = {
    rcv:'guled_rcv_receivables',cust:'guled_rcv_customers',sales:'guled_rcv_salesmen',
    deli:'guled_rcv_deliverymen',assign:'guled_rcv_assignments',pay:'guled_rcv_payments',
    audit:'guled_rcv_audit',short:'guled_rcv_shortages'
  };
  let memory = {};
  let storageOk = false;
  let serverMode = false;
  let serverWriteQueue = Promise.resolve();
  const collectionName=key=>Object.keys(KEYS).find(name=>KEYS[name]===key)||'';
  try{ localStorage.setItem('__guled_test','1'); localStorage.removeItem('__guled_test'); storageOk = true; }catch(e){ storageOk = false; }

  const get=(key,def=[])=>{
    if(serverMode)return memory[key]||def;
    if(!storageOk){ return (memory[key] != null) ? memory[key] : def; }
    try{ const r = localStorage.getItem(key); return r ? JSON.parse(r) : def; }catch(e){ return def; }
  };
  const set=(key,val)=>{
    if(serverMode){
      memory[key]=val;
      const collection=collectionName(key);
      if(!collection||collection==='audit')return;
      const snapshot=JSON.parse(JSON.stringify(val));
      const sync=async()=>{
        try{await Auth.request('/api/data/'+collection,{method:'PUT',body:JSON.stringify({records:snapshot})});}
        catch(error){
          try{const fresh=await Auth.request('/api/bootstrap');hydrate(fresh.data||{});}catch(e){}
          window.dispatchEvent(new CustomEvent('auth-sync-error',{detail:{message:error.message}}));
        }
      };
      serverWriteQueue=serverWriteQueue.then(sync,sync);
      return;
    }
    if(!storageOk){ memory[key]=val; return; }
    try{ localStorage.setItem(key, JSON.stringify(val)); }catch(e){ memory[key]=val; }
  };
  const hydrate=(data={})=>{
    const mapping={rcv:'receivables',cust:'customers',sales:'salesmen',deli:'deliverymen',assign:'assignments',pay:'payments',audit:'audit',short:'shortages'};
    Object.entries(mapping).forEach(([short,long])=>{memory[KEYS[short]]=Array.isArray(data[short])?data[short]:Array.isArray(data[long])?data[long]:[];});
  };
  const enableServerMode=enabled=>{serverMode=!!enabled;if(!serverMode){memory={};serverWriteQueue=Promise.resolve();}};
  const refreshServerData=async()=>{const fresh=await Auth.request('/api/bootstrap');hydrate(fresh.data||{});return fresh;};
  const recordServerPayment=async(body)=>{const result=await Auth.recordPayment(body);if(!result||!result.queued){await refreshServerData();}return result;};
  const updateServerPayment=async(body)=>{const result=await Auth.request('/api/payments/update',{method:'POST',body:JSON.stringify(body)});if(!result||!result.queued){await refreshServerData();}return result;};

  const uid=()=>'g'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  const today=()=>new Date().toISOString().slice(0,10);
  const monthKey=(d)=>String(d||'').slice(0,7);

  const num=(v)=>{
    if(v==null||v===''||v==='-'||v==='N/A'||v==='NA')return 0;
    const s=String(v).replace(/[\(\)\[\]{}]/g,'').replace(/,/g,'').replace(/[^0-9.\-]/g,'').trim();
    const n=parseFloat(s);return isNaN(n)?0:n;
  };

  // ---- Field sanitization: remove commas, brackets, stray junk from ANY field ----
  const NAME_ALLOWED = /[^A-Za-z0-9\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF\s'&.\-]/g;
  const sanitizeName=(v)=>{
    if(v==null)return '';
    let s=String(v).replace(/[\[\]\(\)\{\}<>]/g,' ').replace(/[,;]/g,' ').replace(NAME_ALLOWED,' ');
    s=s.replace(/\s+/g,' ').trim().replace(/^[-.&'\s]+|[-.&'\s]+$/g,'');
    return s;
  };
  const sanitizeText=(v)=>{
    if(v==null)return '';
    let s=String(v).replace(/[\[\]\(\)\{\}<>]/g,' ').replace(/[,;]/g,' ').replace(/["`]/g,' ').replace(/\s+/g,' ').trim();
    return s;
  };
  const sanitizePhone=(v)=>{
    if(v==null)return '';
    let s=String(v).replace(/[^0-9+\-\s]/g,'').replace(/\s+/g,' ').trim();
    return s;
  };
  const titleCase=(s)=>String(s||'').split(' ').map(w=>w.length>2?w.charAt(0).toUpperCase()+w.slice(1).toLowerCase():(w.length===2&&/[A-Z]/.test(w)?w:w.toLowerCase())).join(' ');

  const cleanName=(raw)=>{
    const base=sanitizeName(raw);
    if(!base)return null;
    const tokens=base.split(' ').filter(t=>t.length>0);
    const GARBAGE=new Set(['S/N','JINA','LA','MTEJA','TAREHE','DENI','MALIPO','BALANCE','JUMLA','DELIVERY','NAME','DSR','TOTAL','DATE','INVOICE','CUSTOMER','AMOUNT','PAID','STATUS','DUE','NOTES','CREATED','REFERENCE','N/A']);
    const clean=tokens.filter(t=>!GARBAGE.has(t.toUpperCase()));
    if(clean.length===0)return null;
    const name=titleCase(clean.join(' '));
    if(name.length<2||/^\d+$/.test(name))return null;
    return name;
  };

  const thresholds=()=>{try{const t=Config.get('agingBuckets');return Array.isArray(t)&&t.length?t.slice(0,6).map(n=>Math.max(1,parseInt(n,10)||30)):[30,60,90];}catch(e){return[30,60,90];}};
  const agingLabels=()=>{const t=thresholds();return['current',...t.map((b,i)=>i===0?'1-'+b:(t[i-1]+1)+'-'+b),(t[t.length-1]+1)+'+' ];};
  const agingBucket=(dueDate)=>{
    const t=thresholds();
    const d=dueDate||today();const due=new Date(d);const t2=new Date(today());t2.setHours(0,0,0,0);due.setHours(0,0,0,0);
    const days=Math.ceil((due-t2)/(1000*60*60*24));
    if(days>=0)return 'current';
    const a=Math.abs(days);
    for(let i=0;i<t.length;i++){const start=i===0?1:t[i-1]+1;if(a<=t[i])return i===0?'1-'+t[i]:(t[i-1]+1)+'-'+t[i];}
    return (t[t.length-1]+1)+'+';
  };

  const daysOverdue=(dueDate)=>{
    if(!dueDate)return 0;
    const due=new Date(dueDate);const t=new Date(today());t.setHours(0,0,0,0);due.setHours(0,0,0,0);
    return Math.floor((t-due)/(1000*60*60*24));
  };
  const statusFor=(amount,paid,dueDate)=>{
    if(amount>0&&paid>=amount)return 'paid';
    if(paid>0)return 'partial';
    if(daysOverdue(dueDate)>0)return 'overdue';
    return 'pending';
  };
  const effectiveStatus=(x)=>{
    if((x.balance||0)<=0)return 'paid';
    if((x.paid||0)>0)return 'partial';
    return daysOverdue(x.dueDate)>0?'overdue':'pending';
  };

  const normalizeRecord=(r,td)=>{
    const amt=num(r.amount);const pd=num(r.paid);
    const balance=r.balance!=null?num(r.balance):(amt-pd);
    return {
      id:r.id||uid(),
      invoice:sanitizeText(r.invoice)||'INV-'+uid().slice(1,8).toUpperCase(),
      customerId:r.customerId||'',salesmanId:r.salesmanId||'',deliveryManId:r.deliveryManId||'',
      amount:amt,paid:pd,balance,
      status:r.status||(balance<=0?'paid':statusFor(amt,pd,r.dueDate)),dueDate:sanitizeText(r.dueDate)||'',
      created:sanitizeText(r.created)||td,sourceDate:sanitizeText(r.sourceDate)||'',notes:sanitizeText(r.notes)||'',currency:r.currency||'TZS',
      deliveryStatus:sanitizeText(r.deliveryStatus)||(r.isOpeningBalance?'delivered':'pending'),deliveryNotes:sanitizeText(r.deliveryNotes)||'',deliveredAt:sanitizeText(r.deliveredAt)||'',
      isOpeningBalance:r.isOpeningBalance===true,
      tax:num(r.tax),discount:num(r.discount),reference:sanitizeText(r.reference),
      agingBucket:agingBucket(r.dueDate||td),paymentHistory:r.paymentHistory||[]
    };
  };

  const normalizeCustomer=(c,td)=>({
    id:c.id||uid(),name:sanitizeName(c.name)||'Unlabelled Customer',aliases:Array.isArray(c.aliases)?c.aliases.map(sanitizeName).filter(Boolean):[],phone:sanitizePhone(c.phone),email:sanitizeText(c.email),
    address:sanitizeText(c.address),city:sanitizeName(c.city),group:sanitizeText(c.group)||'Retail',creditLimit:num(c.creditLimit),
    termsDays:c.termsDays||30,owes:num(c.owes),status:c.status||'active',created:c.created||td,
    code:sanitizeText(c.code).toUpperCase(),tin:sanitizeText(c.tin),contact:sanitizeName(c.contact),village:sanitizeName(c.village),visitDay:sanitizeText(c.visitDay),
    postalCode:sanitizeText(c.postalCode),routeName:sanitizeText(c.routeName),
    businessType:sanitizeText(c.businessType),businessShort:sanitizeText(c.businessShort).toUpperCase(),businessSubType:sanitizeText(c.businessSubType),
    geo:(c.geo&&isFinite(+c.geo.lat)&&isFinite(+c.geo.lng))?{lat:+c.geo.lat,lng:+c.geo.lng}:null,
    erp:(c.erp&&typeof c.erp==='object'&&!Array.isArray(c.erp))?c.erp:{}
  });

  const normalizeParty=(p,td,type)=>({
    id:p.id||uid(),name:sanitizeName(p.name)||('Unknown '+type),phone:sanitizePhone(p.phone),zone:sanitizeName(p.zone),
    region:sanitizeName(p.region),active:p.active!==false,vehicleType:sanitizeText(p.vehicleType)||'Van',
    commissionRate:num(p.commissionRate),created:p.created||td
  });

  const parseCreditsSeed=()=>{
    if(typeof SEED_DATA==='undefined'||!SEED_DATA)return null;
    const td=today();
    const {deliverymen=[],salesmen=[],customers=[],receivables=[],assignments=[]}=SEED_DATA;
    return {
      deliverymen:deliverymen.map(d=>normalizeParty(d,td,'Delivery Man')),
      salesmen:salesmen.map(s=>normalizeParty(s,td,'Salesman')),
      customers:customers.map(c=>normalizeCustomer(c,td)),
      assignments:assignments.map((a,i)=>({id:a.id||'a'+(i+1),deliveryManId:a.deliveryManId,salesmanId:a.salesmanId})),
      receivables:receivables.map(r=>normalizeRecord({...r,status:num(r.balance)<=0?'paid':statusFor(num(r.amount),num(r.paid),r.dueDate)},td))
    };
  };

  // Seed the opening ledger once on a genuinely fresh install. Keep browser data
  // intact across schema revisions instead of clearing it on an app update.
  const SCHEMA='3.3';
  const init=()=>{
    const all=[KEYS.rcv,KEYS.cust,KEYS.sales,KEYS.deli,KEYS.assign,KEYS.pay,KEYS.audit];
    if(serverMode){all.forEach(k=>{if(!Array.isArray(get(k)))memory[k]=[];});return{receivables:get(KEYS.rcv).length,customers:get(KEYS.cust).length,salesmen:get(KEYS.sales).length,deliverymen:get(KEYS.deli).length,payments:get(KEYS.pay).length,audit:get(KEYS.audit).length};}
    if(storageOk){
      let previousSchema=null,hasConfig=false,hasRecords=false,legacyPdfSeed=false;
      try{
        previousSchema=localStorage.getItem('guled_rcv_schema');
        hasConfig=localStorage.getItem('guled_rcv_config')!==null;
        hasRecords=all.some(k=>{const raw=localStorage.getItem(k);if(!raw)return false;try{const value=JSON.parse(raw);return Array.isArray(value)&&value.length>0;}catch(e){return false;}});
        if(previousSchema==='3.1'){
          const oldReceivables=JSON.parse(localStorage.getItem(KEYS.rcv)||'[]');
          const oldPayments=JSON.parse(localStorage.getItem(KEYS.pay)||'[]');
          const oldAudit=JSON.parse(localStorage.getItem(KEYS.audit)||'[]');
          legacyPdfSeed=oldReceivables.length>0&&oldPayments.length===0&&oldAudit.length===1&&oldAudit[0].details==='Loaded CREDITS.pdf data'&&oldReceivables.every(r=>String(r.notes||'').includes('Opening balance from CREDITS.pdf'));
        }
      }catch(e){}
      all.forEach(k=>{ if(!Array.isArray(get(k))) set(k,[]); });
      if(legacyPdfSeed||(!hasRecords&&!hasConfig&&(previousSchema===null||previousSchema==='3.0')))loadCreditsSeed();
      // Older imports used a generic fallback that hid which customer rows had no name.
      const existingCustomers=get(KEYS.cust);let unnamedCount=0;
      const clarifiedCustomers=existingCustomers.map(c=>{
        if(/^Unknown Customer(?:\s+\d+)?$/i.test(String(c.name||'').trim())){
          unnamedCount++;
          return{...c,name:'Unlabelled Customer '+unnamedCount};
        }
        return c;
      });
      if(unnamedCount){set(KEYS.cust,clarifiedCustomers);audit('cleanup','customer','legacy',`Clarified ${unnamedCount} old unknown customer labels; original names were missing`);}
      try{localStorage.setItem('guled_rcv_schema',SCHEMA);}catch(e){}
    }else{
      all.forEach(k=>{ if(!Array.isArray(get(k))) set(k,[]); });
      if(!all.some(k=>get(k).length))loadCreditsSeed();
    }
    return {
      receivables:get(KEYS.rcv).length, customers:get(KEYS.cust).length,
      salesmen:get(KEYS.sales).length, deliverymen:get(KEYS.deli).length,
      payments:get(KEYS.pay).length, audit:get(KEYS.audit).length
    };
  };

  const list=(key)=>get(key);
  const deltaCollections=new Set(['rcv','cust','sales','deli','assign','pay']);
  const deltaSyncError=async error=>{
    try{const fresh=await Auth.request('/api/bootstrap');hydrate(fresh.data||{});}catch(e){}
    window.dispatchEvent(new CustomEvent('auth-sync-error',{detail:{message:error.message}}));
  };
  const upsert=(key,item)=>{
    const arr=get(key);const i=arr.findIndex(x=>x.id===item.id);
    if(i>=0)arr[i]=item;else arr.push(item);
    if(serverMode){
      const collection=collectionName(key);
      if(!collection||!deltaCollections.has(collection)){memory[key]=arr;return item;}
      const snapshot=JSON.parse(JSON.stringify(item));
      const sync=async()=>{
        try{
          const res=await Auth.request('/api/data/'+collection+'/'+encodeURIComponent(item.id),{method:'PUT',body:JSON.stringify({record:snapshot})});
          if(res&&res.record){
            const j=memory[key].findIndex(x=>x.id===res.record.id);
            if(j>=0)memory[key][j]=res.record;else memory[key].push(res.record);
          }
        }catch(error){await deltaSyncError(error);}
      };
      serverWriteQueue=serverWriteQueue.then(sync,sync);
      return item;
    }
    if(!storageOk){memory[key]=arr;return item;}
    try{localStorage.setItem(key,JSON.stringify(arr));}catch(e){memory[key]=arr;}
    return item;
  };
  const remove=(key,id)=>{
    if(serverMode){
      const collection=collectionName(key);
      const arr=get(key);const i=arr.findIndex(x=>x.id===id);
      if(i>=0)arr.splice(i,1);
      if(!collection||!deltaCollections.has(collection)){return;}
      const sync=async()=>{
        try{await Auth.request('/api/data/'+collection+'/'+encodeURIComponent(id),{method:'DELETE'});}
        catch(error){await deltaSyncError(error);}
      };
      serverWriteQueue=serverWriteQueue.then(sync,sync);
      return;
    }
    set(key,get(key).filter(x=>x.id!==id));
  };
  const deleteRecords=async(collection,ids)=>{
    const result=await Auth.request('/api/delete-records',{method:'POST',body:JSON.stringify({collection,ids})});
    await refreshServerData();
    return result;
  };

  const audit=(action,entity,entityId,details,user='Super User')=>{
    const arr=get(KEYS.audit);
    const item={id:uid(),action,entity,entityId,details:sanitizeText(details)||'',user:serverMode?(Auth.currentUser()?.fullName||'User'):user,timestamp:new Date().toISOString()};
    arr.unshift(item);
    if(arr.length>1000)arr.length=1000;
    if(serverMode)Auth.request('/api/audit',{method:'POST',body:JSON.stringify(item)}).catch(()=>{});else set(KEYS.audit,arr);
  };

  const aggregate=()=>{
    const rcv=list(KEYS.rcv),cust=list(KEYS.cust),sales=list(KEYS.sales),deli=list(KEYS.deli),pay=list(KEYS.pay);
    const total=rcv.reduce((a,x)=>a+(x.amount||0),0);
    const collected=rcv.reduce((a,x)=>a+(x.paid||0),0);
    const outstanding=rcv.reduce((a,x)=>a+(x.balance||0),0);
    const open=rcv.filter(x=>(x.balance||0)>0);
    const overdueItems=open.filter(x=>x.dueDate&&new Date(x.dueDate)<new Date(new Date().toISOString().slice(0,10)));
    const overdueAmount=overdueItems.reduce((a,x)=>a+(x.balance||0),0);
    const paidCount=rcv.filter(x=>x.status==='paid'||(x.balance||0)<=0).length;
    const rate=total>0?Math.round((collected/total)*100):0;
    const avgInvoice=rcv.length?total/rcv.length:0;
    const largest=open.reduce((m,x)=>Math.max(m,x.balance||0),0);

    const bySalesman=sales.map(s=>{const r=rcv.filter(x=>x.salesmanId===s.id);return{id:s.id,name:s.name,total:r.reduce((a,x)=>a+(x.amount||0),0),collected:r.reduce((a,x)=>a+(x.paid||0),0),outstanding:r.reduce((a,x)=>a+(x.balance||0),0),count:r.length};}).sort((a,b)=>b.total-a.total);
    const byDeli=deli.map(d=>{const r=rcv.filter(x=>x.deliveryManId===d.id);return{id:d.id,name:d.name,total:r.reduce((a,x)=>a+(x.amount||0),0),collected:r.reduce((a,x)=>a+(x.paid||0),0),outstanding:r.reduce((a,x)=>a+(x.balance||0),0),count:r.length};}).sort((a,b)=>b.total-a.total);

    const statusDist={paid:0,pending:0,partial:0,overdue:0};
    rcv.forEach(x=>{const s=effectiveStatus(x);statusDist[s]=(statusDist[s]||0)+1;});

    const aging={};
    rcv.forEach(x=>{const b=x.agingBucket||agingBucket(x.dueDate);aging[b]=(aging[b]||0)+(x.balance||0);});

    const recent=[...rcv].sort((a,b)=>new Date(b.created||0)-new Date(a.created||0)).slice(0,8).map(x=>{
      const c=cust.find(y=>y.id===x.customerId);const s=sales.find(y=>y.id===x.salesmanId);const d=deli.find(y=>y.id===x.deliveryManId);
      return{...x,status:effectiveStatus(x),customer:c?c.name:'Unknown Customer',missingCustomer:!c,salesman:s?s.name:'-',delivery:d?d.name:'-'};
    });

    const topCustomers=Object.values(rcv.reduce((acc,x)=>{
      const c=cust.find(y=>y.id===x.customerId),key=c?c.id:'missing:'+x.id,name=c?c.name:'Unknown customer link';
      acc[key]=acc[key]||{id:key.startsWith('missing:')?'':key,name,outstanding:0,invoices:0,routes:new Set()};
      acc[key].outstanding+=(x.balance||0);acc[key].invoices+=1;
      const route=deli.find(y=>y.id===x.deliveryManId);if(route)acc[key].routes.add(route.name);
      return acc;
    },{})).map(x=>({...x,routes:[...x.routes]})).sort((a,b)=>b.outstanding-a.outstanding).slice(0,5);

    return {
      total,collected,outstanding,rate,avgInvoice,largest,
      overdue:overdueItems.length,overdueAmount,openCount:open.length,paidCount,
      bySalesman,byDeli,statusDist,aging,recent,topCustomers,
      counts:{rcv:rcv.length,cust:cust.length,sales:sales.length,deli:deli.length,pay:pay.length,open:open.length}
    };
  };

  const monthlyTrend=(months=6)=>{
    const rcv=list(KEYS.rcv),pay=list(KEYS.pay);
    const labels=[],billed=[],collectedArr=[];
    const now=new Date();
    for(let i=months-1;i>=0;i--){
      const d=new Date(now.getFullYear(),now.getMonth()-i,1);
      const key=d.toISOString().slice(0,7);
      labels.push(d.toLocaleDateString(undefined,{month:'short'}));
      billed.push(rcv.filter(x=>!x.isOpeningBalance&&monthKey(x.created)===key).reduce((a,x)=>a+(x.amount||0),0));
      collectedArr.push(pay.filter(p=>p.type!=='goods_return'&&monthKey(p.date)===key).reduce((a,p)=>a+(p.amount||0),0));
    }
    return {labels,billed,collected:collectedArr};
  };

  const importCSV=(text)=>{
    const parseLine=(line)=>{
      const out=[];let cur='';let q=false;
      for(let i=0;i<line.length;i++){const ch=line[i];
        if(ch==='"'){if(q&&line[i+1]==='"'){cur+='"';i++;}else q=!q;}
        else if(ch===','&&!q){out.push(cur);cur='';}
        else cur+=ch;
      }
      out.push(cur);return out;
    };
    const lines=text.replace(/\r/g,'').split('\n').filter(l=>l.trim()!=='');
    if(lines.length<2)return{ok:false,error:'Empty file'};
    const header=parseLine(lines[0]).map(h=>h.trim().replace(/"/g,''));
    const rows=lines.slice(1).map(l=>{const vals=parseLine(l);const obj={};header.forEach((h,i)=>{obj[h]=(vals[i]||'').trim();});return obj;});
    return{ok:true,rows,header};
  };

  const exportCSV=(key,rows)=>{
    const arr=Array.isArray(rows)?rows:get(key);if(!arr.length)return '';
    const cols=Object.keys(arr[0]);
    const esc=v=>{const s=String(v==null?'':v);return (s.includes(',')||s.includes('"')||s.includes('\n'))?'"'+s.replace(/"/g,'""')+'"':s;};
    return[cols.join(','),...arr.map(r=>cols.map(c=>esc(r[c])).join(','))].join('\n');
  };

  const loadCreditsSeed=()=>{
    if(serverMode)return{ok:false,error:'Use the administrator snapshot control while signed in.'};
    const parsed=parseCreditsSeed();
    if(!parsed)return{ok:false,error:'No CREDITS data available'};
    const map={'salesmen':KEYS.sales,'deliverymen':KEYS.deli,'customers':KEYS.cust,'assignments':KEYS.assign,'receivables':KEYS.rcv};
    Object.entries(parsed).forEach(([srcKey,data])=>{set(map[srcKey]||KEYS.audit,data||[]);});
    set(KEYS.pay,[]);
    try{Config.set('currency','TZS');}catch(e){}
    audit('bulk_import','system','all','Loaded linked Google Sheets opening snapshot');
    return{ok:true,counts:{deliverymen:parsed.deliverymen.length,salesmen:parsed.salesmen.length,customers:parsed.customers.length,receivables:parsed.receivables.length,assignments:parsed.assignments.length}};
  };

  const clearAll=()=>{
    [KEYS.rcv,KEYS.cust,KEYS.sales,KEYS.deli,KEYS.assign,KEYS.pay,KEYS.audit,KEYS.short].forEach(k=>set(k,[]));
    if(storageOk){try{localStorage.removeItem('guled_rcv_config');}catch(e){}}
  };

  const backup=()=>({
    meta:{app:'Guled Credit Management',version:'4.0.0',exported:new Date().toISOString()},
    receivables:list(KEYS.rcv),customers:list(KEYS.cust),salesmen:list(KEYS.sales),
    deliverymen:list(KEYS.deli),assignments:list(KEYS.assign),payments:list(KEYS.pay),audit:list(KEYS.audit),
    shortages:list(KEYS.short)
  });

  const restore=(obj)=>{
    if(!obj||typeof obj!=='object')return{ok:false,error:'Invalid backup file'};
    const map={receivables:KEYS.rcv,customers:KEYS.cust,salesmen:KEYS.sales,deliverymen:KEYS.deli,assignments:KEYS.assign,payments:KEYS.pay,audit:KEYS.audit,shortages:KEYS.short};
    let count=0;
    Object.entries(map).forEach(([src,key])=>{if(Array.isArray(obj[src])){set(key,obj[src]);count+=obj[src].length;}});
    audit('restore','system','all','Restored backup with '+count+' records');
    return{ok:true,count};
  };

  return {
    init,list,upsert,remove,deleteRecords,get,set,aggregate,monthlyTrend,importCSV,exportCSV,
    loadCreditsSeed,clearAll,backup,restore,audit,KEYS,num,uid,today,
    normalizeRecord,normalizeCustomer,normalizeParty,storageOk,
    enableServerMode,hydrate,refreshServerData,recordServerPayment,updateServerPayment,get serverMode(){return serverMode;},
    cleanName,sanitizeName,sanitizeText,sanitizePhone,titleCase,statusFor,agingBucket,agingLabels,effectiveStatus,daysOverdue
  };
})();
