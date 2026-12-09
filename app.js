'use strict';
const $ = id => document.getElementById(id);
let assets = [], bg = 'checker', current = null, pollBusy = false;
const imageCache = new Map();
const pendingLabels = new Map();
const statusNames = {queued:'等待处理',processing:'AI 正在抠图',ready:'可检查 / 可导出',failed:'处理失败'};
async function api(path, body) {
  const r = await fetch(path, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}
function notice(message) {$('notice').textContent = message;}
function url(a, kind='result') {return `/asset/${a.id}/${kind}.png?v=${a.updated}`;}
function image(src) {return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(Error('图片加载失败'));im.src=src;});}
function readFile(file) {return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('文件读取失败'));r.readAsDataURL(file);});}
function download(href, filename) {const a=document.createElement('a');a.href=href;a.download=filename;document.body.append(a);a.click();a.remove();}
function node(tag, cls, text) {const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
async function refresh() {
  if(pollBusy)return;pollBusy=true;
  try {
    const next=await api('/api/assets');
    const changed=JSON.stringify(next)!==JSON.stringify(assets);
    assets=next;
    if(changed){render();if(!$('photoPage').hidden)await loadPhotoImages();}
    const h=await api('/api/health');
    $('sample').hidden=h.sample===false;
    $('loadFive').hidden=h.demo===false;
    $('engine').textContent=h.model ? `${h.engine} · 模型已就绪` : '模型未安装，请运行 setup_model.py';
    if($('notice').textContent.startsWith('本地服务未连接'))notice('本地服务已连接，可以继续操作。');
  } catch(e){notice('本地服务未连接：'+e.message);} finally{pollBusy=false;}
}
async function previewUpscale(asset, button) {
  button.disabled = true;
  try {
    const response = await fetch('/api/upscale', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id: asset.id})
    });
    if (!response.ok) throw Error((await response.json()).error);
    const blob = await response.blob();
    const href = URL.createObjectURL(blob);
    const dialog = node('dialog');
    const preview = node('div');
    preview.style.cssText = 'display:flex;gap:16px;align-items:start';
    const original = await image(url(asset)).catch(() => null);
    const enhanced = node('img');
    enhanced.src = href;
    const [x0,y0,x1,y1] = asset.bounds;
    const crop = offscreen(x1-x0,y1-y0);
    if (original) crop.getContext('2d').drawImage(original,x0,y0,x1-x0,y1-y0,0,0,crop.width,crop.height);
    for (const [title, picture] of [['原抠图',crop],['AI 超分 2×',enhanced]]) {
      const pane = node('div');
      picture.style.cssText = 'width:min(35vw,360px);height:auto;background:#dfe4dd';
      pane.append(node('p','',title),picture);
      preview.append(pane);
    }
    const save = node('button','','下载增强 PNG');
    save.onclick = () => download(href, (asset.label || '角色') + ' - 2x.png');
    const use = node('button','','另存到素材库');
    use.onclick = async () => {
      use.disabled = true;
      try {
        if (blob.size > 20*1024*1024) throw Error('增强文件超过导入上限，请先下载 PNG');
        await api('/api/upload',{name:(asset.label || '角色')+' - 2x.png',image:await readFile(blob),engine:'anime'});
        await refresh();
        use.textContent = '已另存，可在素材库选择';
      } catch (error) { alert(error.message); use.disabled = false; }
    };
    const close = node('button','','关闭');
    close.onclick = () => dialog.close();
    dialog.onclose = () => { URL.revokeObjectURL(href); dialog.remove(); };
    dialog.append(node('h2','','角色画质对比'),preview,save,use,close);
    document.body.append(dialog);
    dialog.showModal();
  } catch (error) { notice('增强失败：'+error.message); }
  finally { button.disabled = false; button.textContent = 'AI 增强 2×'; }
}
function render() {
  $('grid').replaceChildren();$('drop').hidden=assets.length>0;
  const done=assets.filter(a=>a.status==='ready').length;
  $('stats').textContent=`${assets.length} 个角色 · ${done} 个已完成`;
  for(const a of assets) {
    const card=node('article','card'), views=node('div','images');
    for(const [kind,title] of [['source','原图'],['result','透明结果']]) {
      const pane=node('div',kind==='result'?bg:'');
      if(kind==='source'||a.status==='ready') {const im=node('img');im.src=url(a,kind);im.alt=a.name;pane.append(im);}
      else pane.append(node('span','status',statusNames[a.status]));
      pane.append(node('em','',title));views.append(pane);
    }
    const body=node('div','card-body'), input=node('input');input.value=pendingLabels.has(a.id)?pendingLabels.get(a.id):a.label;input.placeholder='填写游戏 ID';input.setAttribute('aria-label','角色 ID');
    input.oninput=()=>pendingLabels.set(a.id,input.value);
    const saveID=node('button','','保存 ID');
    saveID.onclick=async()=>{saveID.disabled=true;try{await api('/api/label',{id:a.id,label:input.value});pendingLabels.delete(a.id);notice('角色 ID 已保存。');await refresh();}catch(e){notice(e.message);}finally{saveID.disabled=false;}};
    const state=node('p','status'+(a.status==='failed'?' error':''),a.error||`${statusNames[a.status]}${a.seconds!==undefined?' · '+a.seconds+' 秒':''} · ${a.engine==='import'?'透明导入':a.engine==='anime'?'Anime':'BiRefNet'}`);
    const actions=node('div','card-actions'), edit=node('button','',a.status==='failed'?'框选重试':'检查 / 修边');
    edit.disabled=['queued','processing'].includes(a.status);edit.onclick=()=>openEditor(a).catch(e=>notice(e.message));actions.append(edit);
    if(!edit.disabled){const retry=node('button','','重新抠图');retry.onclick=async()=>{if(!confirm('使用当前选择的模型重新抠图？会覆盖这个角色的修边结果。'))return;try{await api('/api/retry',{id:a.id,engine:$('model').value});await refresh();}catch(e){notice(e.message);}};actions.append(retry);}
    if(a.status==='ready'){const save=node('a','button','↓ PNG');save.href=url(a);save.download=(a.label||'角色')+'.png';actions.append(save);const enhance=node('button','','AI 增强 2×');enhance.onclick=()=>{enhance.textContent='增强中…';previewUpscale(a,enhance);};actions.append(enhance);}
    const idRow=node('div','id-row');idRow.append(input,saveID);body.append(idRow,state,actions);card.append(views,body);$('grid').append(card);
  }
}
let importBusy=false;
function importReport(rows,title='导入结果'){
 const dialog=node('dialog'),heading=node('h2','',title),list=node('div');list.style.cssText='max-height:60vh;overflow:auto;min-width:460px';
 const counts={};for(const r of rows){counts[r.status]=(counts[r.status]||0)+1;list.append(node('p','',`${r.name} — ${r.status}${r.reason?'：'+r.reason:''}`));}
 const summary=node('p','',`共 ${rows.length} 个文件；`+Object.entries(counts).map(([k,v])=>`${k} ${v}`).join('，'));
 const save=node('button','','下载明细 CSV');save.onclick=()=>{const quote=x=> '"'+String(/^[=+@-]/.test(String(x))?'\t'+x:x).replaceAll('"','""')+'"';const csv='\ufeff'+[['文件名','状态','原因'],...rows.map(r=>[r.name,r.status,r.reason||''])].map(r=>r.map(quote).join(',')).join('\r\n');const u=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));download(u,'导入核对明细.csv');setTimeout(()=>URL.revokeObjectURL(u),1000);};
 const close=node('button','','关闭');close.onclick=()=>{dialog.close();dialog.remove();};dialog.addEventListener('cancel',()=>dialog.remove());dialog.append(heading,summary,list,save,close);document.body.append(dialog);dialog.showModal();
}
async function upload(files) {
 if(importBusy){notice('上一批仍在导入，请等完成后再选文件。');return;}
 importBusy=true;const rows=[];
 try{for(let i=0;i<files.length;i++) {
  const f=files[i];notice(`正在导入 ${i+1}/${files.length}：${f.name}`);
  try{if(f.size>20*1024*1024)throw Error('超过 20MB');const a=await api('/api/upload',{name:f.name,image:await readFile(f),engine:$('model').value});rows.push({name:f.name,status:a.status==='ready'?'已完成':'已接收，等待抠图'});}
  catch(e){rows.push({name:f.name,status:'导入失败',reason:e.message});}
 }await refresh();notice(`本批选中 ${files.length} 张，已接收 ${rows.filter(r=>r.status!=='导入失败').length} 张；详情见导入结果。`);importReport(rows);}finally{importBusy=false;}
}
// Compare filenames without uploading again. Repeated filenames are matched by occurrence.
for(const parent of [document.querySelector('.toolbar'),document.querySelector('.materials')]){
 const button=node('button','','核对漏导文件'),input=node('input');input.type='file';input.multiple=true;input.hidden=true;
 button.onclick=()=>input.click();input.onchange=async()=>{try{await ensureLayout();const files=[...input.files],all=await api('/api/assets'),pool=new Map();for(const a of all){const key=a.name.normalize('NFC');if(!pool.has(key))pool.set(key,[]);pool.get(key).push(a);}
 importReport(files.map(f=>{const a=pool.get(f.name.normalize('NFC'))?.shift(),layers=a?project.people.filter(p=>p.id===a.id):[],shown=layers.filter(p=>!p.hidden);return {name:f.name,status:!a?'素材库未找到':a.status==='failed'?'抠图失败':a.status!=='ready'?'等待/正在抠图':!layers.length?'已完成但未加入画布':!shown.length?'画布中已隐藏':'已在画布',reason:a?.error||(!a?'请单独重新导入；历史失败原因无法恢复':shown.length?`画布 ${shown.length} 个图层；可能与其他人物重叠，可在图层列表按文件名或 ID 查找`:'')};}),'源文件 → 素材库 → 当前画布核对（按文件名，不重复导入）');}catch(e){notice(e.message);}finally{input.value='';}};parent.append(button,input);
}
$('files').onchange=async e=>{await upload([...e.target.files]);e.target.value='';};
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
document.addEventListener('drop',e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();if(!$('cutPage').hidden)upload([...e.dataTransfer.files]);});
$('bg').onchange=e=>{bg=e.target.value;render();if(current)drawEditor();};
$('sample').onclick=async()=>{try{const r=await fetch('/sample.png');if(!r.ok)throw Error('示例不可用');await upload([new File([await r.blob()],'已有角色示例.png',{type:'image/png'})]);}catch(e){notice(e.message);}};

// Editing always works in original image coordinates; history is one snapshot per stroke.
let tool='inspect', original=null, mask=null, startMask=null, undo=[], stroke=null, dirty=false, editBusy=false;
const edit=$('editCanvas'), ec=edit.getContext('2d');
function offscreen(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
function maskSnapshot(){return mask.getContext('2d').getImageData(0,0,mask.width,mask.height);}
function remember(){undo.push(maskSnapshot());const limit=Math.max(1,Math.min(10,Math.floor(64*1024*1024/(mask.width*mask.height*4))));while(undo.length>limit)undo.shift();}
async function openEditor(a) {
  if(current&&dirty&&!confirm('放弃尚未保存的修边？'))return;
  original=await image(url(a,'source'));mask=offscreen(original.width,original.height);
  const mc=mask.getContext('2d');mc.fillStyle='white';mc.fillRect(0,0,mask.width,mask.height);
  if(a.status==='ready')mc.drawImage(await image(url(a,'mask')),0,0);
  current=a;startMask=maskSnapshot();undo=[];dirty=false;stroke=null;
  edit.width=mask.width;edit.height=mask.height;$('zoom').value='1';
  $('editorTitle').textContent=a.label+' · 检查与修边';$('editor').showModal();setTool(a.status==='failed'?'crop':'inspect');resizeEditor();drawEditor();
}
function setTool(t){tool=t;document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===t));edit.style.cursor=t==='inspect'?'default':'crosshair';if(current)drawEditor();}
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));
function resizeEditor(){if(!current)return;const fit=Math.min(($('editor').clientWidth-65)/edit.width,window.innerHeight*.58/edit.height,2);edit.style.width=edit.width*fit*Number($('zoom').value)+'px';edit.style.height=edit.height*fit*Number($('zoom').value)+'px';}
$('zoom').onchange=resizeEditor;
function drawEditor(){
  if(!original||!mask)return;
  const mc=mask.getContext('2d'), data=mc.getImageData(0,0,mask.width,mask.height);
  const alpha=offscreen(mask.width,mask.height),ac=alpha.getContext('2d');
  for(let i=0;i<data.data.length;i+=4)data.data[i+3]=data.data[i];
  ac.putImageData(data,0,0);ac.globalCompositeOperation='source-in';ac.drawImage(original,0,0);
  ec.clearRect(0,0,edit.width,edit.height);
  if(bg==='checker'){const size=Math.max(6,Math.round(edit.width/40));for(let y=0;y<edit.height;y+=size)for(let x=0;x<edit.width;x+=size){ec.fillStyle=((x/size+y/size)%2<1)?'#fff':'#dfe4dd';ec.fillRect(x,y,size,size);}}
  else {ec.fillStyle={white:'#fff',dark:'#26303a',green:'#63966e'}[bg];ec.fillRect(0,0,edit.width,edit.height);}
  if(tool==='crop'){ec.globalAlpha=.5;ec.drawImage(original,0,0);ec.globalAlpha=1;}
  ec.drawImage(alpha,0,0);
  if(stroke&&tool==='crop'){ec.strokeStyle='#f4aa31';ec.lineWidth=Math.max(2,edit.width/250);ec.strokeRect(stroke.x,stroke.y,stroke.last.x-stroke.x,stroke.last.y-stroke.y);}
}
function point(e,c=edit){const r=c.getBoundingClientRect();return {x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};}
function brush(p,q){const ctx=mask.getContext('2d');ctx.strokeStyle=tool==='erase'?'black':'white';ctx.fillStyle=ctx.strokeStyle;ctx.lineCap='round';ctx.lineJoin='round';ctx.lineWidth=Number($('brush').value)*edit.width/edit.getBoundingClientRect().width;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();ctx.beginPath();ctx.arc(q.x,q.y,ctx.lineWidth/2,0,Math.PI*2);ctx.fill();dirty=true;drawEditor();}
edit.onpointerdown=e=>{if(editBusy||tool==='inspect')return;edit.setPointerCapture(e.pointerId);const p=point(e);if(tool==='isolate'){isolateMask(p);return;}stroke={...p,last:p};if(tool!=='crop'){remember();brush(p,p);}};
edit.onpointermove=e=>{if(!stroke)return;const p=point(e);if(tool!=='crop')brush(stroke.last,p);stroke.last=p;if(tool==='crop')drawEditor();};
edit.onpointercancel=()=>{stroke=null;drawEditor();};
edit.onpointerup=async()=>{
  if(!stroke)return;const s=stroke;stroke=null;
  if(tool==='crop'){
    const box=[Math.round(Math.min(s.x,s.last.x)),Math.round(Math.min(s.y,s.last.y)),Math.round(Math.max(s.x,s.last.x)),Math.round(Math.max(s.y,s.last.y))];
    if(box[2]-box[0]<8||box[3]-box[1]<8){drawEditor();return;}
    if(!confirm('用框选区域重新抠图？这将替换当前蒙版。')){drawEditor();return;}
    editBusy=true;
    try{await api('/api/retry',{id:current.id,box,engine:$('model').value});dirty=false;current=null;$('editor').close();await refresh();notice('已加入框选重抠队列。框外会透明，请包含完整帽子、魔杖和衣摆。');}
    catch(e){alert(e.message);}finally{editBusy=false;}
  }
};
$('undo').onclick=()=>{if(undo.length){mask.getContext('2d').putImageData(undo.pop(),0,0);dirty=true;drawEditor();}};
$('resetMask').onclick=()=>{remember();mask.getContext('2d').putImageData(startMask,0,0);dirty=true;drawEditor();};
$('saveMask').onclick=async()=>{if(!current||editBusy)return;editBusy=true;$('saveMask').disabled=true;try{await api('/api/mask',{id:current.id,image:mask.toDataURL()});dirty=false;current=null;$('editor').close();await refresh();}catch(e){alert(e.message);}finally{editBusy=false;$('saveMask').disabled=false;}};
function closeEditor(){if(editBusy)return;if(dirty&&!confirm('放弃尚未保存的修边？'))return;dirty=false;current=null;$('editor').close();}
$('closeEditor').onclick=closeEditor;$('editor').addEventListener('cancel',e=>{e.preventDefault();closeEditor();});


function isolateMask(point){
 const ctx=mask.getContext('2d'),w=mask.width,h=mask.height,data=ctx.getImageData(0,0,w,h),seed=Math.floor(point.y)*w+Math.floor(point.x);
 if(seed<0||seed>=w*h||data.data[seed*4]<16){$('editHint').textContent='请点击人物衣服内部的实心区域。';return;}
 remember();const keep=connectedMask(data.data,w,h,seed);
 for(let i=0;i<keep.length;i++)if(!keep[i])data.data[i*4]=data.data[i*4+1]=data.data[i*4+2]=0;
 ctx.putImageData(data,0,0);dirty=true;drawEditor();$('editHint').textContent='已移除与点击区域分离的部分。请检查头发、配饰和鞋子；相连镜片仍需擦除。误删可撤销，确认后保存修边。';
}
function connectedMask(rgba,w,h,seed){
 const keep=new Uint8Array(w*h),queue=new Int32Array(w*h);let head=0,tail=1;queue[0]=seed;keep[seed]=1;
 while(head<tail){const i=queue[head++],x=i%w,y=Math.floor(i/w);
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const nx=x+dx,ny=y+dy;if(nx<0||nx>=w||ny<0||ny>=h)continue;const j=ny*w+nx;if(!keep[j]&&rgba[j*4]>=16){keep[j]=1;queue[tail++]=j;}}
 }return keep;
}

function enhancedByOriginal(items) {
  const originals = new Map(items.map(a => [a.id, a]));
  const versions = new Map();
  for (const asset of items) {
    const original = originals.get(asset.enhanced_from);
    if (original && asset.status === 'ready' && original.status === 'ready' &&
        asset.enhanced_version === original.updated) {
      versions.set(original.id, asset);
    }
  }
  return versions;
}

$('batchUpscale').onclick = async () => {
  const button = $('batchUpscale');
  button.disabled = true;
  try {
    const items = await api('/api/assets');
    const versions = enhancedByOriginal(items);
    const candidates = items.filter(a => a.status === 'ready' && !a.enhanced_from && !versions.has(a.id));
    const rows = [];
    for (const [index, asset] of candidates.entries()) {
      button.textContent = `增强中 ${index+1}/${candidates.length}`;
      notice(`正在增强 ${asset.label}，完成后可在合照排版中一键替换。`);
      try {
        await api('/api/upscale/save', {id: asset.id});
        rows.push({name: asset.label, status: '已增强'});
      } catch (error) {
        rows.push({name: asset.label, status: '增强失败', reason: error.message});
      }
    }
    await refresh();
    if (rows.length) importReport(rows, '批量增强结果');
    notice(rows.length ? '批量增强结束。打开合照排版，点击“一键替换为增强版”。' : '没有需要增强的新素材。');
  } catch (error) {
    notice('批量增强失败：'+error.message);
  } finally {
    button.disabled = false;
    button.textContent = '批量 AI 增强 2×';
  }
};
