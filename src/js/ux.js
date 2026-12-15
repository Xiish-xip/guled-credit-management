const UX = (()=>{
  const $ = UI.$;
  let timers = {};
  let undoTimer = null;
  let undoFn = null;

  const debounce=(fn,delay)=>{
    const key=fn.__key||(fn.__key='db'+Math.random().toString(36).slice(2));
    return (...args)=>{clearTimeout(timers[key]);timers[key]=setTimeout(()=>fn(...args),delay);};
  };

  const required=(msg='This field is required')=>(v)=>v!=null&&String(v).trim()!==''?true:msg;
  const positive=(msg='Must be greater than zero')=>(v)=>parseFloat(v)>0?true:msg;
  const nonNegative=(msg='Must not be negative')=>(v)=>parseFloat(v)>=0?true:msg;
  const email=(msg='Invalid email address')=>(v)=>!v||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)?true:msg;
  const maxLength=(len,msg)=>(v)=>!v||String(v).length<=len?true:(msg||`Maximum ${len} characters`);

  const validate=(rules,data)=>{
    const errors={};
    Object.keys(rules).forEach(field=>{
      for(const rule of rules[field]){
        const result=rule(data[field],data);
        if(result!==true){errors[field]=result;break;}
      }
    });
    return {valid:Object.keys(errors).length===0,errors};
  };

  const confirmModal=(title,message,onConfirm,opts={})=>{
    const html=`<div class="confirm-body">
      <div class="confirm-icon ${opts.danger===false?'info':'danger'}">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      </div>
      <div><div class="confirm-title">${UI.escapeHtml(title)}</div><div class="confirm-msg">${UI.escapeHtml(message)}</div></div>
    </div>`;
    UI.openModal(title,html,()=>{onConfirm&&onConfirm();return true;},opts.cancelLabel||'Cancel',opts.confirmLabel||'Confirm',{danger:opts.danger!==false});
  };

  const toastUndo=(message,undo,label='Undo')=>{
    if(undoTimer)clearTimeout(undoTimer);
    undoFn=undo;
    const el=$('#toast');if(!el)return;
    el.innerHTML=`<span style="flex:1">${UI.escapeHtml(message)}</span><button class="toast-undo" id="toastUndoBtn">${UI.escapeHtml(label)}</button>`;
    el.className='toast show info';
    const btn=$('#toastUndoBtn');if(btn)btn.onclick=()=>performUndo();
    undoTimer=setTimeout(()=>{el.classList.remove('show');undoFn=null;},4500);
  };
  const performUndo=()=>{if(undoFn){undoFn();undoFn=null;}const el=$('#toast');if(el)el.classList.remove('show');};

  const loading=(show,msg='Loading…')=>{
    let el=$('#globalLoader');
    if(!el){el=document.createElement('div');el.id='globalLoader';el.innerHTML='<div class="loader-spinner"></div><div class="loader-msg"></div>';document.body.appendChild(el);}
    const m=el.querySelector('.loader-msg');if(m)m.textContent=msg;
    el.classList.toggle('show',!!show);
  };

  // ---- In-app document preview + save to device ----
  const previewState={title:'',filename:'',html:''};
  let previewBound=false;
  const downloadFile=(filename,content,mime)=>{
    try{
      const blob=new Blob([content],{type:mime||'text/html;charset=utf-8'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();
      setTimeout(()=>{a.remove();URL.revokeObjectURL(url);},500);
      UI.toast('Saved to your device: '+filename,'success');
    }catch(e){UI.toast('This browser could not save the file. Use Print instead.','error');}
  };
  const closePreview=()=>{
    const o=document.getElementById('previewOverlay');if(o)o.hidden=true;
    const f=document.getElementById('previewFrame');if(f)f.srcdoc='';
    document.body.classList.remove('preview-open');
  };
  const bindPreview=()=>{
    if(previewBound)return;previewBound=true;
    const dl=document.getElementById('previewDownload'),pr=document.getElementById('previewPrint'),cl=document.getElementById('previewClose');
    if(dl)dl.onclick=()=>{
      if(previewState.pdfBuilder){
        try{
          const bytes=previewState.pdfBuilder();
          const blob=new Blob([bytes],{type:'application/pdf'});
          const filename=String(previewState.filename||'document').replace(/\.html$/,'')+'.pdf';
          const url=URL.createObjectURL(blob);
          const link=document.createElement('a');link.href=url;link.download=filename;document.body.appendChild(link);link.click();
          setTimeout(()=>{link.remove();URL.revokeObjectURL(url);},600);
          UI.toast('PDF saved to your device: '+filename,'success');
          return;
        }catch(error){UI.toast('Could not build the PDF: '+error.message,'error');return;}
      }
      downloadFile(previewState.filename,previewState.html);
    };
    if(pr)pr.onclick=()=>{const f=document.getElementById('previewFrame');try{f.contentWindow.focus();f.contentWindow.print();}catch(e){UI.toast('Open the preview and use your browser\'s print option.','warn');}};
    if(cl)cl.onclick=closePreview;
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.getElementById('previewOverlay')?.hidden)closePreview();});
  };
  const showPreview=(title,filename,html,pdfBuilder)=>{
    const overlay=document.getElementById('previewOverlay'),frame=document.getElementById('previewFrame'),titleEl=document.getElementById('previewTitle');
    if(!overlay||!frame){
      if(pdfBuilder){try{const bytes=pdfBuilder();const blob=new Blob([bytes],{type:'application/pdf'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=String(filename||'document').replace(/\.html$/,'')+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),600);return;}catch(e){}}
      downloadFile(filename,html);return;
    }
    bindPreview();
    previewState.title=title;previewState.filename=filename;previewState.html=html;previewState.pdfBuilder=pdfBuilder||null;
    if(titleEl)titleEl.textContent=title;
    overlay.hidden=false;document.body.classList.add('preview-open');
    frame.srcdoc=html;
  };
  const slug=value=>String(value||'document').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,60)||'document';
  // ---------- Built-in PDF writer (pure JavaScript, no libraries — saves real .pdf files) ----------
  const pdfClean=value=>String(value==null?'':value)
    .replace(/[\u00A0\u202F\u2007\u2009]/g,' ')
    .replace(/[\u2013\u2014]/g,'-')
    .replace(/[\u2018\u2019]/g,"'")
    .replace(/[\u201C\u201D]/g,'"')
    .replace(/\u2026/g,'...')
    .replace(/\u2022/g,'*')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g,'');
  const pdfEscape=str=>pdfClean(str).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
  const pdfHex=hex=>{
    const h=String(hex||'#2563eb').replace('#','');
    const n=h.length===3?h.split('').map(c=>c+c).join(''):h;
    const r=parseInt(n.slice(0,2),16)||0,g=parseInt(n.slice(2,4),16)||0,b=parseInt(n.slice(4,6),16)||0;
    return `${(r/255).toFixed(3)} ${(g/255).toFixed(3)} ${(b/255).toFixed(3)}`;
  };
  const pdfMix=hex=>`${((parseInt(String(hex||'#2563eb').replace('#','').padEnd(6,'0').slice(0,2),16)*0.16+255*0.84)|0)/255} ${((parseInt(String(hex||'#2563eb').replace('#','').padEnd(6,'0').slice(2,4),16)*0.16+255*0.84)|0)/255} ${((parseInt(String(hex||'#2563eb').replace('#','').padEnd(6,'0').slice(4,6),16)*0.16+255*0.84)|0)/255}`;
  const pdfGrey='0.392 0.455 0.545', pdfInk='0.059 0.09 0.165', pdfLine='0.855 0.878 0.906', pdfZebra='0.957 0.965 0.984';
  const pdfCharWidth=ch=>{
    if("ilI.,:;|!'`".includes(ch))return 0.28;
    if('mwMW'.includes(ch))return 0.84;
    if(/[A-Z]/.test(ch))return 0.68;
    if(/[0-9]/.test(ch))return 0.56;
    if(ch===' ')return 0.3;
    return 0.53;
  };
  const pdfTextWidth=(str,size,bold)=>[...pdfClean(str)].reduce((sum,ch)=>sum+pdfCharWidth(ch)*(bold?1.06:1),0)*size;
  const wrapPdfText=(str,maxWidth,size,bold,maxLines=3)=>{
    const words=pdfClean(str).split(/\s+/).filter(Boolean);
    const lines=[];let current='';
    const push=()=>{if(current){lines.push(current);current='';}};
    for(const word of words){
      const attempt=current?current+' '+word:word;
      if(pdfTextWidth(attempt,size,bold)<=maxWidth){current=attempt;continue;}
      push();
      if(pdfTextWidth(word,size,bold)<=maxWidth){current=word;continue;}
      let chunk='';
      for(const ch of word){
        if(pdfTextWidth(chunk+ch,size,bold)>maxWidth&&chunk){lines.push(chunk);chunk=ch;}
        else chunk+=ch;
      }
      current=chunk;
    }
    push();
    if(lines.length>maxLines){
      const kept=lines.slice(0,maxLines);
      let last=kept[maxLines-1];
      while(last.length>1&&pdfTextWidth(last+'...',size,bold)>maxWidth)last=last.slice(0,-1);
      kept[maxLines-1]=last+'...';
      return kept;
    }
    return lines.length?lines:[''];
  };
  const buildPdfBytes=spec=>{
    const W=spec.width||841.89,H=spec.height||595.28;
    const margin=spec.margin||/* keep tidy */26;
    const accent=spec.accent||'#2563eb';
    const accentRGB=pdfHex(accent),tintRGB=pdfMix(accent);
    const pages=[];let ops=null;let cursorY=margin;
    const f=n=>Number(n).toFixed(2);
    const Y=top=>H-top;
    const rgb=color=>ops.push(`${color} rg`);
    const rect=(x,top,w,h,color)=>{ops.push(`${color} rg ${f(x)} ${f(Y(top+h))} ${f(w)} ${f(h)} re f`);};
    const stroke=(x1,t1,x2,t2,color,width)=>{ops.push(`${color} RG ${f(width||0.5)} w ${f(x1)} ${f(Y(t1))} m ${f(x2)} ${f(Y(t2))} l S`);};
    const text=(x,top,str,opt={})=>{
      const size=opt.size||9,bold=!!opt.bold,color=opt.color||pdfInk;
      const width=pdfTextWidth(str,size,bold);
      let tx=x;if(opt.align==='right')tx=x-width;else if(opt.align==='center')tx=x-width/2;
      ops.push(`BT /${bold?'F2':'F1'} ${f(size)} Tf ${color} rg ${f(tx)} ${f(Y(top))} Td (${pdfEscape(str)}) Tj ET`);
      return width;
    };
    const newPage=()=>{ops=[];pages.push(ops);cursorY=margin;rect(0,0,W,6,accentRGB);};
    newPage();
    // header
    text(margin,margin+18,spec.company||'Guled Credit Management',{size:15,bold:true});
    text(W-margin,margin+18,spec.title||'',{size:12,bold:true,color:accentRGB,align:'right'});
    (spec.meta||[]).forEach((line,i)=>text(margin,margin+30+i*10.5,line,{size:7.6,color:pdfGrey}));
    cursorY=margin+30+(spec.meta||[]).length*10.5+4;
    stroke(margin,cursorY,W-margin,cursorY,accentRGB,1.2);
    cursorY+=12;
    // summary boxes
    if(Array.isArray(spec.summary)&&spec.summary.length){
      const gap=8;const avail=W-margin*2;
      const boxW=Math.min(190,(avail-gap*(spec.summary.length-1))/spec.summary.length);
      let bx=margin;
      spec.summary.forEach(item=>{
        rect(bx,cursorY,boxW,34,pdfZebra);
        stroke(bx,cursorY,bx,cursorY+34,pdfLine,0.5);
        text(bx+7,cursorY+11,pdfClean(item.label).toUpperCase(),{size:6.2,bold:true,color:pdfGrey});
        text(bx+7,cursorY+25,String(item.value||''),{size:11,bold:true});
        bx+=boxW+gap;
      });
      cursorY+=34+12;
    }
    // table
    const cols=spec.columns||[],rows=spec.rows||[];
    const availW=W-margin*2;
    const cellPad=3.2,lineHeight=8.6,fontSize=7.4;
    let widths=[];
    if(cols.length){
      const natural=cols.map((col,ci)=>{
        let max=pdfTextWidth(col.label||'',fontSize,true);
        rows.slice(0,300).forEach(row=>{const w=pdfTextWidth(row[ci]==null?'':row[ci],fontSize,false)+cellPad*2;if(w>max)max=w;});
        return Math.min(190,Math.max(34,max+cellPad*2));
      });
      const total=natural.reduce((a,b)=>a+b,0);
      if(total<=availW){const extra=(availW-total)/cols.length;widths=natural.map(w=>w+extra);}
      else{const scale=availW/total;widths=natural.map(w=>Math.max(28,w*scale));const sum=widths.reduce((a,b)=>a+b,0);if(sum<availW)widths[widths.length-1]+=availW-sum;}
    }
    const lastPageTop=H-margin-16;
    const drawTableHead=()=>{
      if(!cols.length)return;
      rect(margin,cursorY,availW,15,tintRGB);
      let x=margin;
      cols.forEach((col,ci)=>{
        const align=col.align||'left';
        if(align==='right')text(x+widths[ci]-cellPad,cursorY+10.2,col.label||'',{size:7.2,bold:true,align:'right'});
        else text(x+cellPad,cursorY+10.2,col.label||'',{size:7.2,bold:true});
        x+=widths[ci];
      });
      stroke(margin,cursorY+15,W-margin,cursorY+15,accentRGB,0.9);
      cursorY+=15;
    };
    const footSpace=22;
    if(!spec.hideTableHead)drawTableHead();
    rows.forEach((row,ri)=>{
      const wrapped=cols.map((col,ci)=>wrapPdfText(row[ci]==null?'':row[ci],Math.max(18,widths[ci]-cellPad*2),fontSize,false,3));
      const lines=Math.max(1,...wrapped.map(w=>w.length));
      const rowH=lines*lineHeight+5.2;
      if(cursorY+rowH>lastPageTop-footSpace){
        newPage();
        drawTableHead();
      }
      if(ri%2===1)rect(margin,cursorY,availW,rowH,pdfZebra);
      let x=margin;
      wrapped.forEach((cellLines,ci)=>{
        const align=cols[ci].align||'left';
        cellLines.forEach((line,li)=>{
          const ty=cursorY+9+li*lineHeight;
          if(align==='right')text(x+widths[ci]-cellPad,ty,line,{size:fontSize,align:'right'});
          else text(x+cellPad,ty,line,{size:fontSize});
        });
        x+=widths[ci];
      });
      stroke(margin,cursorY+rowH,W-margin,cursorY+rowH,pdfLine,0.4);
      cursorY+=rowH;
    });
    if(!rows.length){
      text(W/2,cursorY+24,spec.emptyText||'—',{size:9,color:pdfGrey,align:'center'});
      cursorY+=34;
    }
    if(spec.footerNote){cursorY+=12;text(margin,cursorY+8,spec.footerNote,{size:7.2,color:pdfGrey});}
    // footers on every page
    pages.forEach((pageOps,i)=>{
      ops=pageOps;
      const footerTop=H-18;
      stroke(margin,footerTop-8,W-margin,footerTop-8,pdfLine,0.4);
      text(margin,footerTop,pdfClean(spec.company||'Guled Credit Management')+' · '+pdfClean(spec.footerRight||'Computer-generated document'),{size:7,color:pdfGrey});
      text(W-margin,footerTop,`${(window.I18N_T?I18N_T('Page'):'Page')} ${i+1} / ${pages.length}`,{size:7,color:pdfGrey,align:'right'});
    });
    // serialize
    const pdfText=[];const offsets=[];
    const add=obj=>{offsets.push(pdfText.join('').length);pdfText.push(obj);};
    let objCount=4+pages.length*2;
    add('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    const pageIds=pages.map((_,i)=>`${5+i*2} 0 R`).join(' ');
    add(`2 0 obj\n<< /Type /Pages /Kids [${pageIds}] /Count ${pages.length} >>\nendobj\n`);
    add('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
    add('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');
    pages.forEach((pageOps,i)=>{
      const pageId=5+i*2,contentId=6+i*2;
      add(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);
      const content=pageOps.join('\n');
      add(`${contentId} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    });
    const header='%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    let body=header;const realOffsets=[];
    offsets.forEach((_,idx)=>{
      realOffsets.push(body.length);
      body+=pdfText[idx];
    });
    const xrefPos=body.length;
    body+=`xref\n0 ${objCount+1}\n0000000000 65535 f \n`;
    realOffsets.forEach(off=>{body+=String(off).padStart(10,'0')+' 00000 n \n';});
    body+=`trailer\n<< /Size ${objCount+1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
    const bytes=new Uint8Array(body.length);
    for(let i=0;i<body.length;i++)bytes[i]=body.charCodeAt(i)&0xFF;
    return bytes;
  };
  const tintHex=hex=>{const h=String(hex||'#2563eb').replace('#','');const p=n=>parseInt(n,16)||0;const r=(p(h.slice(0,2))*0.16+255*0.84)|0,g=(p(h.slice(2,4))*0.16+255*0.84)|0,b=(p(h.slice(4,6))*0.16+255*0.84)|0;return `${(r/255).toFixed(3)} ${(g/255).toFixed(3)} ${(b/255).toFixed(3)}`;};
  const pdfDocument=(title,meta,summary,columns,rows,extra={})=>{
    const company=Config.get('companyName')||'Guled Credit Management';
    return buildPdfBytes({
      width:extra.orientation==='portrait'?595.28:841.89,
      height:extra.orientation==='portrait'?841.89:595.28,
      accent:Config.get('accent')||'#2563eb',
      company,title,meta,summary,columns,rows,
      emptyText:extra.emptyText,
      footerNote:extra.footerNote,
      footerRight:extra.footerRight,
      hideTableHead:!!extra.hideTableHead
    });
  };
  const receiptPdf=data=>{
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    const money=UI.formatMoney;
    const rows=[
      [T('Customer'),data.customer||'—'],[T('DSR'),data.salesman||'—'],[T('Delivery Man'),data.delivery||'—'],
      [T('Date'),UI.formatDate(data.created)],[T('Due'),UI.formatDate(data.dueDate)],[T('Reference'),data.reference||'—'],
      [T('Amount'),money(data.amount)],[T('Paid'),money(data.paid)],[T('Balance Due'),money(data.balance)]
    ];
    return pdfDocument(`${T('Receipt')} ${data.invoice}`,[''],null,[{label:''},{label:'',align:'right'}],rows.map(r=>[r[0],r[1]]),{orientation:'portrait',footerNote:T('Thank you for your business.'),hideTableHead:true});
  };
  const statementPdf=view=>{
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    const cols=(view?.columns||[]);
    const columns=cols.map(c=>({label:T(c.label),align:c.align}));
    const rows=(view?.rows||[]).map(row=>cols.map(c=>{
      let value=row[c.key];
      if(c.type==='money')return UI.formatMoney(Number(value||0));
      if(c.type==='date')return value?UI.formatDate(value):'—';
      return value==null||value===''?'—':String(value);
    }));
    const meta=[T(view?.profileName||''),T(view?.profileMeta||'')].filter(Boolean);
    const rangeLabel=view?.rangeLabel?`${T('Period')}: ${T(view.rangeLabel)}`:null;
    if(rangeLabel)meta.push(rangeLabel);
    meta.push(`${T('Rows')}: ${rows.length}`);
    const summary=(view?.summary||[]).map(item=>({label:T(item.label),value:item.value}));
    return pdfDocument(T(view?.title||'Account statement'),meta,summary,columns,rows,{orientation:'landscape',footerRight:T('Computer-generated statement')});
  };
  const tablePdf=(title,columns,rows,opts={})=>{
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    const moneyKeys=new Set(opts.moneyKeys||[]),dateKeys=new Set(opts.dateKeys||[]);
    const cols=columns.map(([key,label])=>({key,label:T(label),align:moneyKeys.has(key)?'right':undefined}));
    const rowsOut=rows.map(row=>cols.map(c=>{
      const v=row[c.key];
      if(moneyKeys.has(c.key))return UI.formatMoney(Number(v||0));
      if(dateKeys.has(c.key)&&v)return UI.formatDate(v);
      return v==null||v===''?'—':String(v);
    }));
    const meta=[`${T('Exported')} ${new Date().toLocaleString()} · ${rows.length} ${T(rows.length===1?'row':'rows')}`];
    return pdfDocument(T(title),meta,[],cols,rowsOut,{orientation:'landscape',footerRight:T('Computer-generated document')});
  };

  const receiptHtml=(data)=>{
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    const company=Config.get('companyName')||'Guled Credit Management';
    const accent=Config.get('accent')||'#2563eb';
    const money=UI.formatMoney, date=UI.formatDate, esc=UI.escapeHtml;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receipt ${esc(data.invoice)}</title>
      <style>
        *{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:40px;color:#0f172a;margin:0;background:radial-gradient(900px 520px at 0% 0%,color-mix(in srgb,${accent} 10%,#f1f5f9),#f1f5f9 60%)}
        .receipt{max-width:640px;margin:0 auto;border:1px solid color-mix(in srgb,${accent} 25%,#e2e8f0);border-top:5px solid ${accent};padding:32px;border-radius:18px;background:linear-gradient(180deg,color-mix(in srgb,${accent} 6%,#fff),#fff 26%);box-shadow:0 24px 60px -30px color-mix(in srgb,${accent} 45%,transparent)}
        .header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:24px;border-bottom:2px solid color-mix(in srgb,${accent} 45%,#cbd5e1);padding-bottom:18px}
        .logo{font-size:22px;font-weight:900;letter-spacing:-.5px}.tag{font-size:11px;color:#64748b;margin-top:2px}
        .rno{text-align:right;font-size:13px;font-weight:700;color:${accent}}
        .details{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:24px;font-size:13px;line-height:1.8}
        .line{display:flex;justify-content:space-between;border-bottom:1px solid color-mix(in srgb,${accent} 12%,#e2e8f0);padding:10px 0;font-size:14px}
        .total{display:flex;justify-content:space-between;font-size:20px;font-weight:900;margin-top:18px;padding-top:16px;border-top:2px solid color-mix(in srgb,${accent} 45%,#cbd5e1);color:${accent}}
        .footer{margin-top:28px;font-size:11px;color:#64748b;text-align:center;border-top:1px dashed color-mix(in srgb,${accent} 30%,#cbd5e1);padding-top:14px}
        @media print{body{padding:0;background:#fff}.receipt{border:1px solid #cbd5e1;border-top:5px solid ${accent};box-shadow:none;background:#fff}}
      </style></head><body>
      <div class="receipt">
        <div class="header"><div><div class="logo">${esc(company)}</div><div class="tag">${esc(Config.get('companyTagline')||'Receivables Management')}</div></div><div class="rno">${esc(T('Receipt'))}<br>${esc(data.invoice)}</div></div>
        <div class="details">
          <div><strong>${esc(T('Customer'))}:</strong> ${esc(data.customer||'—')}<br><strong>${esc(T('DSR'))}:</strong> ${esc(data.salesman||'—')}<br><strong>${esc(T('Delivery Man'))}:</strong> ${esc(data.delivery||'—')}</div>
          <div><strong>${esc(T('Date'))}:</strong> ${date(data.created)}<br><strong>${esc(T('Due'))}:</strong> ${date(data.dueDate)}<br><strong>${esc(T('Reference'))}:</strong> ${esc(data.reference||'—')}</div>
        </div>
        <div class="line"><span>${esc(T('Amount'))}</span><span>${money(data.amount)}</span></div>
        <div class="line"><span>${esc(T('Paid'))}</span><span>${money(data.paid)}</span></div>
        <div class="line"><span>${esc(T('Balance Due'))}</span><span>${money(data.balance)}</span></div>
        <div class="total"><span>${esc(T('Total Due'))}</span><span>${money(data.balance)}</span></div>
        <div class="footer">${esc(T('Thank you for your business.'))}<br>${esc(company)}</div>
      </div></body></html>`;
  };

  const printReceipt=(data)=>{
    showPreview('Receipt '+data.invoice,'receipt_'+slug(data.invoice)+'.html',receiptHtml(data),()=>receiptPdf(data));
  };

  const statementHtml=(view)=>{
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    const company=Config.get('companyName')||'Guled Credit Management';
    const accent=Config.get('accent')||'#2563eb';
    const esc=UI.escapeHtml,money=UI.formatMoney,date=UI.formatDate;
    const rows=Array.isArray(view?.rows)?view.rows:[];
    const columns=Array.isArray(view?.columns)?view.columns:[];
    const companyMeta=[Config.get('companyPhone'),Config.get('companyEmail'),Config.get('companyAddress')].filter(Boolean).map(esc).join(' · ');
    const summary=(view.summary||[]).map(item=>`<div class="metric${item.accent?' accent':''}${item.danger?' metric-danger':''}"><span>${esc(item.label)}</span><strong>${esc(item.value)}</strong></div>`).join('');
    const head=columns.map(c=>`<th class="${c.align==='right'?'num':''}">${esc(T(c.label))}</th>`).join('');
    const body=rows.map(row=>{
      const kind=String(row.kind||'');
      const cls=/payment|cash collected/i.test(kind)?'credit':/opening balance/i.test(kind)?'opening':/goods returned/i.test(kind)?'return':/order|receivable/i.test(kind)?'debit':'';
      const cells=columns.map(c=>{
        let value=row[c.key];
        if(c.type==='money'){
          const amount=Number(value||0);
          if(!amount&&['debit','cash','returned','orderAmount'].includes(c.key))return '<td class="num">—</td>';
          return `<td class="num">${esc(money(amount))}</td>`;
        }
        if(c.type==='date')return `<td>${esc(date(value))}</td>`;
        return `<td>${esc(value==null||value===''?'—':value)}</td>`;
      }).join('');
      return `<tr class="${cls}">${cells}</tr>`;
    }).join('');
    const generated=new Date().toLocaleString();
    const title=esc(T(view.title||'Account statement'));
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title} — ${esc(view.profileName||'')}</title>
      <style>
        @page{size:A4 landscape;margin:7mm}
        *{box-sizing:border-box}
        body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;margin:0;background:radial-gradient(1000px 560px at -5% -10%,color-mix(in srgb,${accent} 10%,#f1f5f9),#f1f5f9 62%);color:#0f172a}
        .sheet{width:min(1120px,100%);margin:12px auto;background:linear-gradient(180deg,color-mix(in srgb,${accent} 5%,#fff),#fff 20%);padding:16px 18px;border-radius:12px;border:1px solid color-mix(in srgb,${accent} 18%,#e2e8f0);border-top:5px solid ${accent};box-shadow:0 22px 50px -28px color-mix(in srgb,${accent} 40%,transparent)}
        .head{display:flex;justify-content:space-between;gap:20px;border-bottom:2.5px solid color-mix(in srgb,${accent} 45%,#cbd5e1);padding-bottom:10px}
        .brand h1{margin:0;font-size:24px;letter-spacing:-.4px}
        .brand p{margin:4px 0 0;color:#64748b;font-size:11px;line-height:1.5}
        .doc{text-align:right;min-width:230px}
        .doc strong{display:block;font-size:18px;text-transform:uppercase;letter-spacing:.6px;color:${accent}}
        .doc span{display:block;color:#475569;font-size:11px;margin-top:3px}
        .profile{display:flex;justify-content:space-between;gap:16px;margin:10px 0 8px;padding:8px 11px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc}
        .profile h2{margin:0;font-size:17px}
        .profile p{margin:4px 0 0;color:#475569;font-size:11px;line-height:1.5}
        .profile .period{text-align:right;font-size:11px;color:#475569;white-space:nowrap}
        .summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px;margin-bottom:8px}
        .metric{border:1px solid #e2e8f0;border-radius:8px;padding:6px 9px;background:#fff}
        .metric span{display:block;color:#64748b;font-size:9px;text-transform:uppercase;letter-spacing:.5px;font-weight:800}
        .metric strong{display:block;margin-top:3px;font-size:13px;font-variant-numeric:tabular-nums}
        .metric.accent{background:linear-gradient(135deg,${accent},color-mix(in srgb,${accent} 70%,#0f172a));border-color:${accent};color:#fff}
        .metric.accent span{color:#cbd5e1}
        .metric.metric-danger{background:#fef2f2;border-color:#fecaca}
        .metric.metric-danger span{color:#b91c1c}
        table{width:100%;border-collapse:collapse;font-size:9px}
        thead{display:table-header-group}
        th{background:color-mix(in srgb,${accent} 14%,#fff);color:#0f172a;text-align:left;padding:5px 6px;font-size:8px;text-transform:uppercase;letter-spacing:.4px;white-space:nowrap;border-bottom:2px solid ${accent}}
        td{padding:4px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top}
        tbody tr:nth-child(even) td{background:#f8fafc}
        tbody tr.credit td{background:#f0fdf4}
        tbody tr.return td{background:#fff7ed}
        tbody tr.opening td{background:#eef2ff;font-weight:700}
        td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
        td:last-child{overflow-wrap:anywhere}
        tr{break-inside:avoid}
        .note{margin-top:8px;color:#64748b;font-size:9px;line-height:1.45}
        .signatures{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:18px}
        .signatures div{border-top:1px solid #94a3b8;padding-top:6px;color:#64748b;font-size:10px}
        .footer{margin-top:10px;padding-top:7px;border-top:1px dashed #cbd5e1;display:flex;justify-content:space-between;gap:20px;color:#64748b;font-size:8.5px}
        @media print{body{background:#fff}.sheet{width:auto;margin:0;padding:0;box-shadow:none;border-radius:0}}
        @media (max-width:700px){.summary{grid-template-columns:repeat(2,1fr)}.head,.profile{flex-direction:column}.doc,.profile .period{text-align:left}}
      </style></head><body>
      <div class="sheet">
        <div class="head"><div class="brand"><h1>${esc(company)}</h1><p>${esc(Config.get('companyTagline')||'Receivables Management')}${companyMeta?'<br>'+companyMeta:''}</p></div><div class="doc"><strong>${title}</strong><span>${esc(view.profileName||'')}</span><span>${esc(T('Generated'))} ${esc(generated)}</span></div></div>
        <div class="profile"><div><h2>${esc(view.profileName||'Account')}</h2><p>${esc(T(view.profileMeta||'Account activity and balance'))}</p></div><div class="period"><strong>${esc(T('Period'))}:</strong> ${esc(T(view.rangeLabel||'All available history'))}<br><strong>${esc(T('Rows'))}:</strong> ${rows.length}</div></div>
        <div class="summary">${summary}</div>
        <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
        <div class="note">${esc(T('Payments are credited to the invoice when recorded by the delivery team, DSR or office. Returned goods are shown as a separate credit. The running balance is calculated from the statement opening balance.'))}</div>
        <div class="signatures"><div>${esc(T('Prepared by / Date'))}</div><div>${esc(T('Customer or receiver / Date'))}</div></div>
        <div class="footer"><span>${esc(company)} · ${esc(Config.get('companyPhone')||'')} · ${esc(Config.get('companyEmail')||'')}</span><span>${esc(T('Computer-generated statement'))}</span></div>
      </div></body></html>`;
  };

  const printStatement=(view)=>{
    showPreview(view?.title||'Account statement','statement_'+slug(view?.profileName||'account')+'.html',statementHtml(view),()=>statementPdf(view));
  };

  const printTable=(title,columns,rows,opts={})=>{
    const T=text=>window.I18N_T?window.I18N_T(text):text;
    const company=Config.get('companyName')||'Guled Credit Management';
    const accent=Config.get('accent')||'#2563eb';
    const esc=UI.escapeHtml,money=UI.formatMoney,date=UI.formatDate;
    const moneyKeys=new Set(opts.moneyKeys||[]),dateKeys=new Set(opts.dateKeys||[]);
    const generated=new Date().toLocaleString();
    const head=columns.map(([key,label])=>`<th class="${moneyKeys.has(key)?'num':''}">${esc(T(label))}</th>`).join('');
    const body=rows.map((row,index)=>{
      const cells=columns.map(([key])=>{
        const value=row[key];
        if(moneyKeys.has(key))return `<td class="num">${esc(money(Number(value||0)))}</td>`;
        if(dateKeys.has(key)&&value)return `<td>${esc(date(value))}</td>`;
        return `<td>${esc(value==null||value===''?'—':value)}</td>`;
      }).join('');
      return `<tr class="${index%2?'alt':''}">${cells}</tr>`;
    }).join('');
    const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
      <style>
        @page{size:A4 landscape;margin:8mm}
        *{box-sizing:border-box}
        body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;margin:0;background:radial-gradient(1000px 560px at -5% -10%,color-mix(in srgb,${accent} 10%,#f1f5f9),#f1f5f9 62%);color:#0f172a}
        .sheet{width:min(1120px,100%);margin:12px auto;background:linear-gradient(180deg,color-mix(in srgb,${accent} 5%,#fff),#fff 20%);padding:16px 18px;border-radius:12px;border:1px solid color-mix(in srgb,${accent} 18%,#e2e8f0);border-top:5px solid ${accent};box-shadow:0 22px 50px -28px color-mix(in srgb,${accent} 40%,transparent)}
        .head{display:flex;justify-content:space-between;gap:20px;border-bottom:2.5px solid color-mix(in srgb,${accent} 45%,#cbd5e1);padding-bottom:10px}
        .brand h1{margin:0;font-size:22px;letter-spacing:-.4px}
        .brand p{margin:4px 0 0;color:#64748b;font-size:10.5px;line-height:1.5}
        .doc{text-align:right;min-width:200px}
        .doc strong{display:block;font-size:17px;text-transform:uppercase;letter-spacing:.6px;color:${accent}}
        .doc span{display:block;color:#475569;font-size:10.5px;margin-top:3px}
        table{width:100%;border-collapse:collapse;font-size:9px;margin-top:10px}
        thead{display:table-header-group}
        th{background:color-mix(in srgb,${accent} 14%,#fff);color:#0f172a;text-align:left;padding:5px 6px;font-size:8px;text-transform:uppercase;letter-spacing:.4px;white-space:nowrap;border-bottom:2px solid ${accent}}
        td{padding:4px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top}
        tbody tr.alt td{background:#f8fafc}
        td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
        tr{break-inside:avoid}
        .footer{margin-top:10px;padding-top:7px;border-top:1px dashed #cbd5e1;display:flex;justify-content:space-between;gap:20px;color:#64748b;font-size:8.5px}
        @media print{body{background:#fff}.sheet{width:auto;margin:0;padding:0;box-shadow:none;border-radius:0}}
      </style></head><body>
      <div class="sheet">
        <div class="head"><div class="brand"><h1>${esc(company)}</h1><p>${esc(Config.get('companyTagline')||'Receivables Management')}${[Config.get('companyPhone'),Config.get('companyEmail')].filter(Boolean).length?'<br>'+[Config.get('companyPhone'),Config.get('companyEmail')].filter(Boolean).map(esc).join(' · '):''}</p></div><div class="doc"><strong>${esc(T(title))}</strong><span>${esc(T('Generated'))} ${esc(generated)}</span><span>${rows.length} ${esc(T(rows.length===1?'row':'rows'))}</span></div></div>
        <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
        <div class="footer"><span>${esc(company)}</span><span>${esc(T('Computer-generated document'))}</span></div>
      </div></body></html>`;
    showPreview(title,'pdf_'+slug(title)+'.html',html,()=>tablePdf(title,columns,rows,opts));
  };

  return{debounce,validate,required,positive,nonNegative,email,maxLength,confirmModal,toastUndo,performUndo,loading,printReceipt,printStatement,printTable,downloadFile,closePreview};
})();
