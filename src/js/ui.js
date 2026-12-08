const UI = (()=>{
  const $ = (s,r=document)=>r.querySelector(s);
  const $$ = (s,r=document)=>Array.from(r.querySelectorAll(s));
  const escapeHtml=(t)=>{const d=document.createElement('div');d.textContent=t==null?'':t;return d.innerHTML;};

  let toastTimer=null;
  const toast=(msg,type='info')=>{
    const el=$('#toast');if(!el)return;
    el.textContent=msg;
    if(window.applyI18n)window.applyI18n(el);
    el.className='toast show '+(type||'info');
    if(toastTimer)clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>el.classList.remove('show'),3200);
  };

  const formatMoney=(v,currency=null)=>{
    const c=currency||Config.get('currency')||'USD';
    const dec=Config.get('showDecimals')!==false;
    try{return new Intl.NumberFormat(Config.get('locale')||'en-US',{style:'currency',currency:c,minimumFractionDigits:dec?2:0,maximumFractionDigits:dec?2:0}).format(v||0);}
    catch(e){return (v||0).toFixed(dec?2:0);}
  };
  const formatNumber=(v)=>new Intl.NumberFormat(Config.get('locale')||'en-US').format(v||0);
  const formatDate=(d)=>{
    if(!d)return '—';
    const raw=String(d),iso=/^\d{4}-\d{2}-\d{2}/.test(raw),dt=new Date(iso?raw.slice(0,10)+'T12:00:00Z':raw);if(isNaN(dt))return raw;
    const locale=Config.get('locale')||'en-US',format=Config.get('dateFormat')||'MMM d, yyyy';
    try{
      const year=dt.getUTCFullYear(),month=String(dt.getUTCMonth()+1).padStart(2,'0'),day=String(dt.getUTCDate()).padStart(2,'0');
      if(format==='yyyy-MM-dd')return `${year}-${month}-${day}`;
      if(format==='dd/MM/yyyy')return `${day}/${month}/${year}`;
      if(format==='MM/dd/yyyy')return `${month}/${day}/${year}`;
      const options={year:'numeric',timeZone:'UTC'};
      options.month='short';
      options.day='numeric';
      if(format==='EEE, MMM d, yyyy')options.weekday='short';
      return new Intl.DateTimeFormat(locale,options).format(dt);
    }catch(e){return dt.toISOString().slice(0,10);}
  };
  const statusClass=s=>'status-'+(s||'pending');
  const statusLabel=s=>({paid:'Paid',pending:'Pending',partial:'Partial',overdue:'Overdue'}[s]||(s?s.charAt(0).toUpperCase()+s.slice(1):'—'));

  const resize=(cv,h)=>{
    const dpr=window.devicePixelRatio||1;const w=cv.parentElement.clientWidth||300;
    cv.width=w*dpr;cv.height=h*dpr;cv.style.width=w+'px';cv.style.height=h+'px';
    const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);return{ctx,w,h};
  };
  const cssVar=(name,fallback)=>{const v=getComputedStyle(document.documentElement).getPropertyValue(name).trim();return v||fallback;};
  const uiScale=()=>{const v=parseFloat(cssVar('--uiScale','1'));return Number.isFinite(v)&&v>0?v:1;};
  const scale=n=>{const v=n*uiScale();return Math.round(v*100)/100;};
  const emptyCanvas=(ctx,w,h,msg)=>{ctx.fillStyle=cssVar('--muted','#64748b');ctx.font=`${scale(13)}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;ctx.textAlign='center';ctx.fillText(msg||'No data yet',w/2,h/2);};

  const drawBar=(id,labels,values,color)=>{
    const cv=$('#'+id);if(!cv)return;const H=scale(170);const{ctx,w}=resize(cv,H);
    ctx.clearRect(0,0,w,H);
    if(!labels.length||values.every(v=>!v)){emptyCanvas(ctx,w,H);return;}
    const pad=scale(48),gap=scale(14),max=Math.max(...values,1);const bw=Math.max(scale(6),(w-pad*2-gap*(labels.length-1))/labels.length);
    ctx.font=`${scale(10)}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif`;
    labels.forEach((l,i)=>{
      const x=pad+i*(bw+gap);const h=(values[i]/max)*scale(110);const base=H-scale(30);
      const grad=ctx.createLinearGradient(0,base-h,0,base);grad.addColorStop(0,color||cssVar('--accent','#2563eb'));grad.addColorStop(1,(color||cssVar('--accent','#2563eb'))+'88');
      ctx.fillStyle=grad;ctx.beginPath();ctx.roundRect?ctx.roundRect(x,base-h,bw,h,scale(4)):ctx.rect(x,base-h,bw,h);ctx.fill();
      ctx.fillStyle=cssVar('--muted','#64748b');ctx.textAlign='center';
      ctx.fillText(values[i]?compactNum(values[i]):'0',x+bw/2,base-scale(8)-h);
      ctx.fillText(truncate(l,10),x+bw/2,H-scale(12));
    });
  };

  const drawMulti=(id,labels,series)=>{
    const cv=$('#'+id);if(!cv)return;const H=scale(180);const{ctx,w}=resize(cv,H);
    ctx.clearRect(0,0,w,H);
    const max=Math.max(1,...series.flatMap(s=>s.values));
    if(!labels.length||series.every(s=>s.values.every(v=>!v))){emptyCanvas(ctx,w,H);return;}
    const padL=scale(44),padR=scale(12),padB=scale(26),padT=scale(12);const chartW=w-padL-padR;const chartH=H-padB-padT;
    const groupW=chartW/labels.length;const barW=Math.min(scale(18),(groupW-scale(8))/series.length);
    // gridlines
    ctx.strokeStyle=cssVar('--border','#e2e8f0');ctx.lineWidth=1;ctx.font=`${scale(9)}px sans-serif`;ctx.fillStyle=cssVar('--muted','#64748b');
    for(let g=0;g<=4;g++){const y=padT+chartH*(g/4);ctx.beginPath();ctx.moveTo(padL,y);ctx.lineTo(w-padR,y);ctx.stroke();ctx.textAlign='right';ctx.fillText(compactNum(max*(1-g/4)),padL-scale(6),y+scale(3));}
    labels.forEach((l,i)=>{
      const gx=padL+i*groupW;
      series.forEach((s,j)=>{
        const v=s.values[i]||0;const h=(v/max)*chartH;const x=gx+(groupW-barW*series.length-scale(4)*(series.length-1))/2+j*(barW+scale(4));
        ctx.fillStyle=s.color;ctx.beginPath();ctx.roundRect?ctx.roundRect(x,padT+chartH-h,barW,h,scale(3)):ctx.rect(x,padT+chartH-h,barW,h);ctx.fill();
      });
      ctx.fillStyle=cssVar('--muted','#64748b');ctx.textAlign='center';ctx.fillText(l,gx+groupW/2,H-scale(8));
    });
  };

  const drawPie=(id,labels,values,colors)=>{
    const cv=$('#'+id);if(!cv)return;const H=scale(170);const{ctx,w}=resize(cv,H);
    ctx.clearRect(0,0,w,H);const total=values.reduce((a,v)=>a+v,0);
    if(!total){emptyCanvas(ctx,w,H);return;}
    const cx=w/2,cy=H/2,r=Math.min(w,H)*0.30;let start=-Math.PI/2;
    values.forEach((v,i)=>{const slice=(v/total)*Math.PI*2;ctx.beginPath();ctx.moveTo(cx,cy);ctx.arc(cx,cy,r,start,start+slice);ctx.closePath();ctx.fillStyle=colors[i]||`hsl(${(i*55)%360},70%,60%)`;ctx.fill();start+=slice;});
    ctx.beginPath();ctx.arc(cx,cy,r*0.58,0,Math.PI*2);ctx.fillStyle=cssVar('--surface','#fff');ctx.fill();
    ctx.fillStyle=cssVar('--text','#0f172a');ctx.font=`800 ${scale(16)}px -apple-system,sans-serif`;ctx.textAlign='center';ctx.fillText(compactNum(total),cx,cy+scale(2));
    ctx.fillStyle=cssVar('--muted','#64748b');ctx.font=`${scale(9)}px sans-serif`;ctx.fillText('total',cx,cy+scale(16));
  };

  const compactNum=(n)=>{
    n=Number(n)||0;const a=Math.abs(n);
    if(a>=1e9)return (n/1e9).toFixed(1).replace(/\.0$/,'')+'B';
    if(a>=1e6)return (n/1e6).toFixed(1).replace(/\.0$/,'')+'M';
    if(a>=1e3)return (n/1e3).toFixed(1).replace(/\.0$/,'')+'k';
    return String(Math.round(n));
  };
  const truncate=(s,n)=>{s=String(s||'');return s.length>n?s.slice(0,n-1)+'…':s;};

  // Searchable dropdowns: wraps a native <select> with a button + filterable panel.
  const enhanceSelect=(select)=>{
    if(!select||select.tagName!=='SELECT')return;
    if(select.__comboSync){try{select.__comboSync();}catch(e){}return;}
    if(select.closest('.combo'))return;
    select.__combo=true;
    const wrap=document.createElement('div');wrap.className='combo';
    select.parentNode.insertBefore(wrap,select);
    wrap.appendChild(select);
    const btn=document.createElement('button');btn.type='button';btn.className='combo-btn';btn.setAttribute('aria-haspopup','listbox');
    btn.innerHTML='<span class="combo-val"></span><span class="combo-caret"></span>';
    const panel=document.createElement('div');panel.className='combo-panel';panel.hidden=true;
    panel.innerHTML='<input type="search" class="combo-search" placeholder="Type to filter…" autocomplete="off"><div class="combo-list" role="listbox"></div>';
    wrap.appendChild(btn);wrap.appendChild(panel);
    const search=panel.querySelector('.combo-search'),list=panel.querySelector('.combo-list');
    const showSearch=()=>select.options.length>=3;
    const currentLabel=()=>select.selectedOptions[0]?.textContent||select.options[0]?.textContent||'—';
    const sync=()=>{btn.querySelector('.combo-val').textContent=truncate(currentLabel(),34);btn.disabled=select.disabled;};
    const close=()=>{panel.hidden=true;btn.setAttribute('aria-expanded','false');};
    const RENDER_LIMIT=200;
    let highlight=-1;
    const paintHighlight=()=>{
      const items=[...list.querySelectorAll('.combo-option')];
      items.forEach((b,i)=>b.classList.toggle('active',i===highlight));
      const el=items[highlight];
      if(el&&el.scrollIntoView)try{el.scrollIntoView({block:'nearest'});}catch(e){}
      const target=items[highlight]||items[0];
      if(target)list.setAttribute('aria-activedescendant',target.dataset.value||'');
      else list.removeAttribute('aria-activedescendant');
    };
    const renderList=()=>{
      const q=(search.value||'').trim().toLowerCase();
      const emptyOption=[...select.options].find(o=>String(o.value)==='');
      const matches=[...select.options].filter(o=>String(o.value)!==''&&(!q||String(o.textContent).toLowerCase().includes(q)));
      const visible=matches.slice(0,RENDER_LIMIT);
      const more=matches.length>visible.length?`<div class="combo-more">${matches.length.toLocaleString()} matches — showing the first ${RENDER_LIMIT}. Type to narrow it down.</div>`:'';
      const pin=emptyOption?`<button type="button" class="combo-option combo-clear${select.value===''?' selected':''}" data-value="">${escapeHtml(String(emptyOption.textContent))}</button>`:'';
      const body=visible.length?visible.map(o=>`<button type="button" class="combo-option${o.selected?' selected':''}" data-value="${escapeHtml(String(o.value))}">${escapeHtml(String(o.textContent))}</button>`).join('')+more:(emptyOption?'':'<div class="combo-empty">No matches</div>');
      list.innerHTML=pin+body;
      list.querySelectorAll('.combo-option').forEach(b=>b.onclick=()=>{
        select.value=b.dataset.value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
        sync();close();
      });
      highlight=Math.max(0,list.querySelectorAll('.combo-option').length?0:-1);
      paintHighlight();
    };
    const open=()=>{
      document.querySelectorAll('.combo-panel:not([hidden])').forEach(p=>{const w=p.closest('.combo');const b=w&&w.querySelector('.combo-btn');p.hidden=true;if(b)b.setAttribute('aria-expanded','false');});
      if(select.disabled)return;
      search.hidden=!showSearch();
      search.value='';
      renderList();
      panel.classList.remove('flip-up','flip-right');
      panel.hidden=false;
      const rect=btn.getBoundingClientRect(),vw=window.innerWidth||document.documentElement.clientWidth,vh=window.innerHeight||document.documentElement.clientHeight;
      if(rect.left+Math.max(rect.width,200)>vw-8)panel.classList.add('flip-right');
      if(rect.bottom+Math.min(panel.offsetHeight||240,260)>vh-8&&rect.top>panel.offsetHeight+16)panel.classList.add('flip-up');
      btn.setAttribute('aria-expanded','true');
      if(showSearch())search.focus();
    };
    btn.onclick=e=>{e.preventDefault();panel.hidden?open():close();};
    select.addEventListener('change',sync);
    search.oninput=renderList;
    search.onkeydown=e=>{
      const items=[...list.querySelectorAll('.combo-option')];
      if(e.key==='Escape'){e.preventDefault();close();btn.focus();}
      else if(e.key==='ArrowDown'){e.preventDefault();if(!items.length)return;highlight=(highlight+1)%items.length;paintHighlight();}
      else if(e.key==='ArrowUp'){e.preventDefault();if(!items.length)return;highlight=(highlight-1+items.length)%items.length;paintHighlight();}
      else if(e.key==='Home'){e.preventDefault();if(items.length){highlight=0;paintHighlight();}}
      else if(e.key==='End'){e.preventDefault();if(items.length){highlight=items.length-1;paintHighlight();}}
      else if(e.key==='Enter'){e.preventDefault();const pick=items[highlight]||items[0];if(pick)pick.click();}
      else if(e.key==='Tab'){close();}
    };
    select.__comboSync=sync;
    if(window.MutationObserver){try{const watcher=new MutationObserver(()=>sync());watcher.observe(select,{childList:true});}catch(e){}}
    sync();
  };
  const enhanceSearchInputs=(root=document)=>{
    (root||document).querySelectorAll('input[type="search"]').forEach(input=>{
      if(input.dataset.searchEnhanced)return;
      input.dataset.searchEnhanced='1';
      const clear=document.createElement('button');
      clear.type='button';clear.className='search-clear';clear.setAttribute('aria-label','Clear search');clear.innerHTML='&times;';
      const box=input.closest('.search-box');
      if(box){box.appendChild(clear);}
      else{
        const shell=document.createElement('span');
        shell.className='search-shell';
        input.parentNode.insertBefore(shell,input);
        shell.appendChild(input);
        shell.appendChild(clear);
      }
      const sync=()=>{clear.hidden=!input.value;};
      input.addEventListener('input',sync);
      clear.addEventListener('click',()=>{input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));sync();input.focus();});
      sync();
    });
  };
  const enhanceAllSelects=(root=document)=>{
    (root||document).querySelectorAll('select').forEach(enhanceSelect);
    enhanceSearchInputs(root);
  };
  document.addEventListener('click',event=>{
    document.querySelectorAll('.combo-panel:not([hidden])').forEach(panel=>{
      const wrap=panel.closest('.combo');
      if(wrap&&!wrap.contains(event.target)){
        panel.hidden=true;
        const btn=wrap.querySelector('.combo-btn');
        if(btn)btn.setAttribute('aria-expanded','false');
      }
    });
  });

  // columns: [{key,label,type,width,align}]  type: text|money|date|status|active|badge|html
  const openActionsModal=(innerHtml,title)=>{
    openModal(title||'Actions',`<div class="actions-stack">${innerHtml}</div>`,()=>true,'Close','',{hideSave:true});
  };
  const table=(container,columns,rows,opts={})=>{
    if(!container)return;
    const {rowActions,empty,onRowClick}=opts;
    const cols=columns.slice();
    if(rowActions)cols.push({key:'__actions',label:'Actions',type:'html',width:'1%'});
    const html=['<table><thead><tr>'];
    cols.forEach(c=>{html.push(`<th${c.width?` style="width:${c.width}"`:''}${c.align?` class="ta-${c.align}"`:''}>${c.type==='html'&&c.label===''?'':escapeHtml(c.label)}</th>`);});
    html.push('</tr></thead><tbody>');
    if(!rows.length){
      const e=empty||{};
      html.push(`<tr><td colspan="${cols.length}"><div class="empty">
        <svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/></svg>
        <h3>${escapeHtml(e.title||'No records yet')}</h3>
        <p>${escapeHtml(e.text||'Nothing to show here. Add your first record to get started.')}</p>
        ${e.action?`<button class="btn-primary" id="emptyActionBtn">${escapeHtml(e.action.label)}</button>`:''}
      </div></td></tr>`);
    } else {
      rows.forEach((r,i)=>{
        html.push(`<tr${onRowClick?' class="clickable"':''} data-i="${i}">`);
        cols.forEach(c=>{
          if(c.type==='html'){
            if(c.key==='__actions'){
              const actions=String(rowActions(r,i)||'');
              if(actions.includes('<button')){
                html.push(`<td class="actions-cell"><button type="button" class="btn-outline btn-sm row-action-trigger"><span class="row-action-dots" aria-hidden="true">&#8943;</span> Actions</button><template class="row-actions-template">${actions}</template></td>`);
              }else{
                html.push(`<td class="actions-cell">${actions}</td>`);
              }
              return;
            }
            html.push(`<td>${c.render?c.render(r):(r[c.key]||'')}</td>`);return;
          }
          let v=r[c.key];
          if(c.type==='money')html.push(`<td class="ta-right num">${formatMoney(v)}</td>`);
          else if(c.type==='date')html.push(`<td>${formatDate(v)}</td>`);
          else if(c.type==='status')html.push(`<td><span class="badge-status ${statusClass(v)}">${escapeHtml(statusLabel(v))}</span></td>`);
          else if(c.type==='active')html.push(`<td><span class="badge-status ${v?'status-paid':'status-pending'}">${v?'Active':'Inactive'}</span></td>`);
          else if(c.type==='badge')html.push(`<td><span class="badge-soft">${escapeHtml(v==null?'—':v)}</span></td>`);
          else if(c.render)html.push(`<td>${c.render(r)}</td>`);
          else html.push(`<td>${escapeHtml(v==null||v===''?'—':v)}</td>`);
        });
        html.push('</tr>');
      });
    }
    html.push('</tbody>');
    if(opts.totals){
      const foot=cols.map(c=>{
        const cell=opts.totals[c.key];
        if(cell==null||c.key==='__actions'||c.key==='__sel')return '<td></td>';
        if(c.type==='money')return `<td class="ta-right num">${formatMoney(cell)}</td>`;
        return `<td${c.align?` class="ta-${c.align}"`:''}>${escapeHtml(String(cell))}</td>`;
      }).join('');
      html.push(`<tfoot><tr>${foot}</tr></tfoot>`);
    }
    html.push('</table>');
    container.innerHTML=html.join('');
    if(empty&&empty.action&&!rows.length){const b=$('#emptyActionBtn',container);if(b)b.onclick=empty.action.onClick;}
    container.querySelectorAll('.row-action-trigger').forEach(btn=>{
      btn.onclick=event=>{
        event.stopPropagation();
        const cell=btn.closest('td');
        const template=cell?cell.querySelector('.row-actions-template'):null;
        const inner=template?template.innerHTML:'';
        const rowLabel=(cell&&cell.parentElement?cell.parentElement.querySelector('td'):null);
        const label=rowLabel?String(rowLabel.textContent||'').trim().replace(/\s+/g,' ').slice(0,44):'';
        openActionsModal(inner,label?'Actions — '+label:'Actions');
      };
    });
    if(onRowClick)$$('tbody tr',container).forEach(tr=>{if(tr.dataset.i!=null)tr.onclick=(e)=>{if(e.target.closest('button,input,a'))return;onRowClick(rows[parseInt(tr.dataset.i)],parseInt(tr.dataset.i));};});
  };

  const openModal=(title,bodyHtml,onSave,cancelLabel='Cancel',saveLabel='Save',opts={})=>{
    const m=$('#modal');
    $('#modalTitle').textContent=title;$('#modalBody').innerHTML=bodyHtml;
    try{if(window.applyI18n)window.applyI18n($('#modalBody'));}catch(e){}
    try{enhanceAllSelects($('#modalBody'));}catch(e){}
    $('#modalCancel').textContent=cancelLabel;$('#modalSave').textContent=saveLabel;
    const saveBtn=$('#modalSave');
    saveBtn.style.display=opts.hideSave?'none':'';
    saveBtn.className=opts.danger?'btn-danger':'btn-primary';
    if(!m.open)m.showModal();
    const close=()=>m.close();
    saveBtn.onclick=()=>{const res=onSave?onSave():true;if(res!==false)close();};
    $('#modalClose').onclick=close;$('#modalCancel').onclick=close;$('#modalBackdrop').onclick=close;
  };
  const closeModal=()=>{const m=$('#modal');if(m&&m.open)m.close();};

  const pagination=(container,total,page,perPage,onPage)=>{
    if(!container)return;
    const pages=Math.ceil(total/perPage)||1;
    if(total<=perPage){container.innerHTML='';return;}
    const btn=(p,label,cls,disabled)=>`<button class="${cls||''}" data-p="${p}" ${disabled?'disabled':''}>${label||p}</button>`;
    let html=btn(page-1,'‹','',page<=1);
    const nums=[];for(let p=1;p<=pages;p++){if(p===1||p===pages||Math.abs(p-page)<=1)nums.push(p);else if(nums[nums.length-1]!=='…')nums.push('…');}
    nums.forEach(p=>{if(p==='…')html+='<span class="page-gap">…</span>';else html+=btn(p,p,p===page?'active':'');});
    html+=btn(page+1,'›','',page>=pages);
    container.innerHTML=html;
    $$('button[data-p]',container).forEach(b=>b.onclick=()=>{const p=parseInt(b.dataset.p);if(p>=1&&p<=pages&&p!==page)onPage(p);});
  };

  const setBadge=(id,n)=>{const el=$(id);if(el){el.textContent=n;el.style.display=n>0?'inline-flex':'none';}};
  const toggleView=(id)=>{$$('.view').forEach(v=>{v.classList.add('hidden');v.setAttribute('aria-hidden','true');});const el=$(id);if(el){el.classList.remove('hidden');el.setAttribute('aria-hidden','false');}window.scrollTo(0,0);};
  const setSidebarOpen=(open)=>{const s=$('#sidebar');if(open)s.classList.add('open');else s.classList.remove('open');$('#overlay').classList.toggle('open',open);};
  const setPageTitle=(title,sub)=>{const t=$('#pageTitle'),s=$('#pageSub');if(t)t.textContent=title;if(s)s.textContent=sub;};

  const skeleton=(rows=5)=>Array.from({length:rows}).map(()=>'<tr>'+Array.from({length:6}).map(()=>'<td><div class="skeleton skeleton-text"></div></td>').join('')+'</tr>').join('');

  return{$,$$,toast,formatMoney,formatNumber,formatDate,table,renderChart:drawBar,renderMulti:drawMulti,renderPie:drawPie,openModal,closeModal,pagination,setBadge,toggleView,setSidebarOpen,setPageTitle,escapeHtml,statusClass,statusLabel,compactNum,skeleton,enhanceSelect,enhanceAllSelects};
})();
