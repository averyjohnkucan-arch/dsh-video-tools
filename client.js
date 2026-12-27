window.__ModuleLoader__.load({id:'dsh-video-tools',factory(require){
 const React=require('react'),h=React.createElement,{useState,useEffect}=React;let connection=window.__DSH_VIDEO_TOOLS__;
 async function api(action,payload={},signal){const send=()=>fetch(connection.path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+connection.token},body:JSON.stringify({action,payload}),signal});if(!connection)connection=await fetch('/plugins/dsh-video-tools/connection',{signal}).then(r=>r.json());let response=await send();if(response.status===401){connection=await fetch('/plugins/dsh-video-tools/connection',{signal}).then(r=>r.json());response=await send();}const value=await response.json();if(!response.ok)throw Error(value.error||'Video settings request failed');return value.result;}
 const {DisclosureRow,IconSparkleRegular}=require('@deepseek-ai/dsh-client-ui-primitives');
 const style='.dvt{font:inherit;color:var(--dsw-alias-label-primary)}.dvt h2{font-size:18px;font-weight:500}.dvt p{line-height:1.5;color:var(--dsw-alias-label-secondary)}.dvt label{display:flex;flex-direction:column;gap:6px;margin:12px 0}.dvt input,.dvt select,.dvt button{font:inherit;color:inherit;padding:8px;border:1px solid var(--dsw-alias-border-l3);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}.dvt fieldset{border:1px solid var(--dsw-alias-border-l3);border-radius:12px;padding:16px;margin:16px 0}.dvt button{cursor:pointer}.dvt [role=alert]{color:var(--dsw-alias-state-error-primary)}.dvt :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary)}';
 function VideoResult({phase,block,useDisclosure,callId,toolName='generate_video_clip'}){
  const {expanded,toggle}=useDisclosure(),settled=phase==='result',open=settled&&expanded;
  const [progress,setProgress]=useState(null);
  useEffect(()=>{setProgress(null);if(phase!=='start'||!callId)return;
   let alive=true,timer;const controller=new AbortController();
   const refresh=async()=>{try{const value=await api('progress',{callId},controller.signal);if(alive)setProgress(value);}catch{if(alive)setProgress(null);}finally{if(alive)timer=setTimeout(refresh,1000);}};
   void refresh();return()=>{alive=false;clearTimeout(timer);controller.abort();};
  },[phase,callId]);
  const stages={queued:'Queued',loading:'Loading',conditioning:'Conditioning',saving:'Saving',sampling:'Processing',decoding:'Decoding',encoding:'Encoding',finishing:'Finishing',restoring:'Restoring model'};
  const eta=Number.isFinite(progress?.etaSeconds)?(progress.etaSeconds<60?'<1 min':Math.ceil(progress.etaSeconds/60)+' min'):null;
  const progressText=progress&&['queued','running'].includes(progress.status)?(Number.isFinite(progress.percent)?'~'+progress.percent+'%':'')+(Number.isFinite(progress.percent)?' · ':'')+(stages[progress.stage]||'Processing')+' · '+(eta?'ETA '+(eta.startsWith('<')?eta:'~'+eta):'ETA estimating…'):null;
  const parts=settled&&Array.isArray(block.content)?block.content:[];
  const text=parts.filter(p=>p.type==='text').map(p=>p.text).join('\n');
  const files=parts.filter(p=>p.type==='file'&&p.attachment).map(p=>p.attachment);
  return h('div',{'data-video-tool-result':true},h('style',null,'.dvt-call-content{flex:1!important;width:100%!important;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(24px + var(--dsh-content-font-delta,0px))}.dvt-call-layout{width:100%}'),
   h(DisclosureRow,{contentClassName:'dvt-call-content',contentLayoutClassName:'dvt-call-layout',icon:h(IconSparkleRegular,{size:14}),title:settled?'Tool call':'Calling tools',open,expandable:settled,expandOnRowClick:true,keepContentWhenOpen:true,running:!settled,onToggle:settled?toggle:undefined,collapsedContent:!settled&&progressText?h('span',{'data-video-progress':true,role:'status',style:{marginLeft:'auto',paddingLeft:12,whiteSpace:'nowrap',font:'inherit',color:'var(--dsw-alias-label-secondary)'},title:'Approximate overall progress. ETA uses observed sampling speed and an estimated finishing allowance; loading and model restoration can vary.'},progressText):settled?h('span',{style:{marginLeft:8,color:block.isError?'var(--dsw-alias-state-error-primary)':'var(--dsw-alias-label-secondary)'}},block.isError?toolName+' · failed':toolName):undefined},
    open&&h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:240,overflow:'auto',margin:'8px 16px',fontSize:'var(--dsh-content-font-size-secondary,13px)',color:'var(--dsw-alias-label-secondary)'}},text)),
   !settled&&progress&&['queued','running'].includes(progress.status)&&h('progress',{'data-video-progress-bar':true,'aria-label':'Video render progress',max:100,value:Number.isFinite(progress.percent)?progress.percent:undefined,style:{display:'block',width:'100%',height:3,marginTop:3,accentColor:'var(--dsw-alias-label-secondary)'}}),
   ...files.map(file=>{const url='/plugins/dsh-video-tools/video?'+new URLSearchParams({id:file.attachmentId,name:file.name});return h('figure',{key:file.attachmentId,style:{margin:'12px 0'}},h('video',{controls:true,preload:'metadata',src:url,style:{display:'block',maxWidth:'100%',maxHeight:'65vh',borderRadius:8},'aria-label':'Generated video'}),h('figcaption',null,h('a',{href:url+'&download=1',download:file.name},'Download video')));})
  );
 }
 function CompletedVideos({turn,useVideoChat}){
  const snapshot=useVideoChat(value=>value),files=new Map();
  for(const key of snapshot?.locations.getTurn(typeof turn==='number'?turn:turn?.turn)||[]){const node=snapshot.nodes.get(key),root=node?.kind==='tool-call'?node.data.root:null;
   if(root?.kind!=='tool-result'||root.isError||!['video_tools','generate_video_clip','generate_video','render_video_solar'].includes(root.name))continue;
   for(const part of root.content||[])if(part.type==='file'&&part.attachment)files.set(part.attachment.attachmentId,part.attachment);
  }
  return files.size?h('section',{'data-generated-videos':true,'aria-label':'Generated videos'},...Array.from(files.values(),file=>{const url='/plugins/dsh-video-tools/video?'+new URLSearchParams({id:file.attachmentId,name:file.name});return h('figure',{key:file.attachmentId,style:{margin:'12px 0'}},h('video',{controls:true,preload:'metadata',src:url,style:{display:'block',maxWidth:'100%',maxHeight:'65vh',borderRadius:8},'aria-label':'Generated video'}),h('figcaption',null,h('a',{href:url+'&download=1',download:file.name},'Download video')));})):null;
 }
   function RecommendedModels({request,onUse}){
   const [catalog,setCatalog]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
   React.useEffect(()=>{let live=true;const refresh=()=>request('recommended').then(value=>{if(live){setCatalog(value);setError('');}}).catch(e=>{if(live)setError(e.message);});refresh();const timer=setInterval(refresh,2000);return()=>{live=false;clearInterval(timer);};},[]);
   async function run(action,payload){setBusy(true);setError('');try{await request(action,payload);setCatalog(await request('recommended'));}catch(e){setError(e.message);}finally{setBusy(false);}}
   return h('details',{'aria-label':'Recommended models',style:{margin:'16px 0',padding:12,border:'1px solid var(--dsw-alias-border-l3)',borderRadius:8}},h('summary',null,'Recommended models · exact revisions and hashes'),
    h('p',null,'These are the models from your saved setup. Download a pinned set or add existing files, then review and save in the normal importer. Downloads do not load models or change your current selection.'),
    error&&h('p',{role:'alert'},error),!catalog&&h('p',null,'Loading recommendations…'),
    catalog?.models.map(model=>{const job=catalog.jobs.filter(j=>j.modelId===model.id).at(-1),downloadable=model.files.length>0&&model.files.every(f=>f.downloadable);return h('div',{key:model.id,style:{margin:'14px 0',overflowWrap:'anywhere'}},h('strong',null,'Recommended · '+model.name),h('p',null,model.notes),model.revision&&h('code',null,model.revision),
     h('details',null,h('summary',null,'Files, sizes and exact identities'),model.files.map((f,i)=>h('div',{key:i,style:{margin:'8px 0'}},h('div',null,f.name+(f.size?' · '+(f.size/1073741824).toFixed(2)+' GiB':'')),f.repo&&h('div',null,f.repo+' @ '+f.revision),h('code',null,f.sha256?'SHA-256 '+f.sha256:f.gitBlob?'Git blob '+f.gitBlob:'Revision '+(f.revision||'Local file; select through importer')),!f.downloadable&&h('p',null,'Local conversion or assembled component; import the existing file.')))),
     downloadable&&h('button',{type:'button',disabled:busy||catalog.jobs.some(j=>j.status==='running'),onClick:()=>run('recommendedDownload',{id:model.id})},'Download / verify recommended'),
     onUse&&h('button',{type:'button',disabled:busy||job?.status==='running',onClick:()=>Promise.resolve(onUse(model,job?.status==='complete'?job:null)).catch(e=>setError(e.message))},job?.status==='complete'?'Add downloaded files':'Add existing model'),
     !downloadable&&h('p',null,'This set needs existing local files or the setup command described above.'),
     job&&h('div',{role:'status'},job.status+' · '+job.progress+(job.total?' · '+Math.min(100,Math.floor(job.received/job.total*100))+'%':''),job.directory&&h('code',{style:{display:'block'}},job.directory),job.status==='running'&&h('button',{type:'button',onClick:()=>run('recommendedCancel',{id:job.id})},'Cancel download')));})
   );
  }

 function Page(){const[draft,setDraft]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[scheduler,setScheduler]=useState(false),[jobs,setJobs]=useState([]),[readiness,setReadiness]=useState(null),[modelsDir,setModelsDir]=useState(''),[customMode,setCustomMode]=useState(false);
  useEffect(()=>{let alive=true,lastDoneId='';api('list').then(v=>{if(alive){setDraft(v.settings);setScheduler(v.scheduler);setJobs(v.jobs||[]);setReadiness(v.readiness||null);}},e=>{if(alive)setError(e.message);});const timer=setInterval(()=>api('list').then(v=>{if(!alive)return;setJobs(v.jobs||[]);setScheduler(v.scheduler);setReadiness(v.readiness||null);const done=(v.jobs||[]).findLast(j=>j.quality==='Auto-setup'&&j.status==='complete');if(done&&done.id!==lastDoneId){lastDoneId=done.id;setDraft(v.settings);setNotice('Auto-setup complete — all video settings saved and ready!');}},()=>{}),2000);return()=>{alive=false;clearInterval(timer);};},[]);
  const change=(key,value)=>setDraft(d=>({...d,[key]:value})),modelChange=(model,key,value)=>setDraft(d=>({...d,models:{...d.models,[model]:{...d.models[model],[key]:value}}}));
  const h3Labels={"modelPath":"Text / first-last-frame checkpoint (FL2VA)","referenceModelPath":"Reference-media checkpoint (Ref2VA)","textEncoderPath":"Text encoder","videoVaePath":"Video decoder","audioVaePath":"Audio decoder","steps":"Sampling steps","width":"Default width","height":"Default height","duration":"Default duration (seconds)","shiftVideo":"Video flow shift","shiftAudio":"Audio flow shift","crf":"MP4 compression (CRF)","quality":"Sampling budget","sampler":"Sampler","scheduler":"Sigma schedule","referenceImageSize":"Reference image sizing","memoryMode":"Memory / offload mode"};
  const field=(key,label,type='text',model)=>h('label',{key:(model||'')+key},label,h('input',{type,value:(model?draft.models[model][key]:draft[key])??'',onChange:e=>(model?(k,v)=>modelChange(model,k,v):change)(key,type==='number'?Number(e.target.value):e.target.value)}));
  const [folder,setFolder]=useState(''),[folders,setFolders]=useState(null),[scan,setScan]=useState(null);
  async function openFolder(path) {
   setBusy(true);setError('');
   try { const result=await api('browseFolders',{path}); setFolders(result);setFolder(result.path); }
   catch (error) { setError(error.message); }
   finally { setBusy(false); }
  }
  async function scanFolder() {
   setBusy(true);setError('');setNotice('');setScan(null);
   try { setScan(await api('scanModels',{path:folder}));setFolders(null); }
   catch (error) { setError(error.message); }
   finally { setBusy(false); }
  }
  function applyPaths(id, paths) {
   setDraft(d=>['standard','HQ'].includes(id)
    ? {...d,enabled:true,models:{...d.models,[id]:{...d.models[id],...paths}}}
    : {...d,enabled:true,[id]:{...d[id],...paths,enabled:true}});
   setNotice('Model paths added. Review runtime settings and save changes.');
  }
  const setupRunning=jobs.some(job=>job.quality==='Runtime setup'&&job.status==='running');
  const setupReceipt=jobs.findLast(job=>job.quality==='Runtime setup'&&job.status==='complete');
  async function applyAllFoundAndSave() {
   if(!scan||!draft)return;
   setBusy(true);setError('');setNotice('');
   try {
    let next=structuredClone(draft);
    next.enabled=true;
    for(const profile of scan.profiles){
     if(profile.issues.length)continue;
     if(['standard','HQ'].includes(profile.id))next.models[profile.id]={...next.models[profile.id],...profile.paths};
     else next[profile.id]={...next[profile.id],...profile.paths,enabled:true};
    }
    if(setupReceipt?.bindings){
     const {solarSource,...bindings}=setupReceipt.bindings;
     next={...next,...bindings,...(solarSource?{solar:{...next.solar,sourcePath:solarSource}}:{})};
    }
    const saved=await api('configure',{settings:next});
    setDraft(saved);
    const refreshed=await api('list');
    setReadiness(refreshed.readiness||null);
    setNotice('All found video models applied and saved.');
   }catch(e){setError(e.message);}
   finally{setBusy(false);}
  }
  async function startAutoSetup(preset) {
   setBusy(true);setError('');setNotice('');
   try {
    await api('autoSetup',{preset,modelsDir:modelsDir.trim()});
    setNotice('One-click Auto-Setup started. Follow live progress below.');
    const refreshed=await api('list');
    setJobs(refreshed.jobs||[]);
   }catch(e){setError(e.message);}
   finally{setBusy(false);}
  }
  const activeAutoJob=jobs.findLast(j=>j.quality==='Auto-setup');
  const autoRunning=activeAutoJob?.status==='running';
  const badge=(label,ok)=>h('span',{key:label,style:{display:'inline-block',marginRight:10,padding:'2px 8px',borderRadius:999,fontSize:12,border:'1px solid var(--dsw-alias-border-l3)',background:ok?'rgba(34,197,94,0.16)':'var(--dsw-alias-bg-layer-1)',color:ok?'#22c55e':'var(--dsw-alias-label-secondary)'}},label+': '+(ok?'Ready':'Not configured'));
  const quickSetup=h('fieldset',null,h('legend',null,'Quick One-Click Auto-Setup'),
   h('div',{style:{marginBottom:10}},badge('LTX-2.5',!!(readiness?.ltx?.configured&&readiness?.ltx?.enabled)),badge('MiniMax H3',!!(readiness?.h3?.configured&&readiness?.h3?.enabled)),badge('SolarRenderer',!!(readiness?.solar?.configured&&readiness?.solar?.enabled))),
   h('p',null,'Press one button to install the Comfy CUDA runtime, download & verify pinned weights (6-stream resumable, shared weights deduplicated), wire all paths, enable the pipelines, and save automatically.'),
   h('label',null,'Model download folder (optional — leave blank for DSH default)',h('input',{value:modelsDir,onChange:e=>setModelsDir(e.target.value),placeholder:'~/.dsh/dsh-video-tools/recommended-models or /path/to/models'})),
   h('div',{style:{display:'flex',flexWrap:'wrap',gap:8,marginTop:8}},
    h('button',{type:'button',disabled:busy||setupRunning||autoRunning,onClick:()=>startAutoSetup('ltx')},'Auto-Setup LTX-2.5 (Fast Clips · ~42 GB)'),
    h('button',{type:'button',disabled:busy||setupRunning||autoRunning,onClick:()=>startAutoSetup('h3')},'Auto-Setup MiniMax H3 (Full Motion + Audio · ~75 GB)'),
    h('button',{type:'button',disabled:busy||setupRunning||autoRunning,onClick:()=>startAutoSetup('all')},'Auto-Setup Both (LTX + MiniMax H3 + Solar · ~139 GB)')),
   activeAutoJob&&h('div',{role:'status',style:{marginTop:10}},
    h('div',null,'Auto-setup · '+activeAutoJob.status+' · '+activeAutoJob.progress+(activeAutoJob.total?' · '+Math.min(100,Math.floor((activeAutoJob.received||0)/activeAutoJob.total*100))+'%':'')),
    activeAutoJob.status==='running'&&h('progress',{max:100,value:activeAutoJob.total?Math.min(100,Math.floor((activeAutoJob.received||0)/activeAutoJob.total*100)):undefined,style:{display:'block',width:'100%',height:6,marginTop:6}}),
    activeAutoJob.status==='running'&&h('button',{type:'button',style:{marginTop:6},onClick:()=>api('cancel',{id:activeAutoJob.id}).catch(e=>setError(e.message))},'Cancel Auto-Setup')));
  const modelFolder = h('fieldset',null,h('legend',null,'Find local video models'),
   h('label',null,'Models folder on the Harness host',h('input',{value:folder,onChange:e=>setFolder(e.target.value),placeholder:'/path/to/Models'})),
   h('button',{disabled:busy,onClick:()=>openFolder(folder)},'Browse folders'),
   h('button',{disabled:busy||!folder.trim(),onClick:scanFolder},'Scan folder and subfolders'),
   folders&&h('div',null,
    h('button',{disabled:busy,onClick:()=>openFolder(folders.parent)},'Up'),
    h('button',{onClick:()=>setFolders(null)},'Close folders'),
    h('div',{style:{maxHeight:200,overflow:'auto'}},...folders.entries.map(entry=>
     h('button',{key:entry.path,disabled:busy,onClick:()=>openFolder(entry.path)},entry.name)))),
   scan&&h('div',{role:'status'},
    ...scan.warnings.map(w=>h('p',{key:w},w)),
    scan.profiles.some(p=>!p.issues.length)&&h('button',{type:'button',disabled:busy,onClick:applyAllFoundAndSave,style:{marginBottom:8}},'Use all found & save'),
    ...scan.profiles.map(profile=>h('details',{key:profile.id,open:!profile.issues.length},
     h('summary',null,profile.name + (profile.issues.length ? ' · ' + profile.issues.length + ' files needed' : ' · model files found')),
     profile.issues.length ? h('ul',null,...profile.issues.map(issue=>h('li',{key:issue},issue))) :
      h('button',{onClick:()=>applyPaths(profile.id,profile.paths)},'Use '+profile.name)))),
   h('p',null,'Scan a common parent if files are split across folders. Model matching uses supported filenames and byte sizes. ComfyUI or the portable engine is set up separately.'));
  async function installRuntime(mode) {
   setBusy(true);setError('');setNotice('');
   try {await api('installRuntime',{mode});setNotice('Runtime setup started. Follow the job status below.');}
   catch(error){setError(error.message);}
   finally {setBusy(false);}
  }
  function applySetupReceipt(){
   const {solarSource,...bindings}=setupReceipt.bindings;
   setDraft(d=>({...d,...bindings,...(solarSource?{solar:{...d.solar,sourcePath:solarSource}}:{})}));
   setNotice('Runtime paths updated in this draft.');
  }
  async function save(){setBusy(true);setError('');setNotice('');try{setDraft(await api('configure',{settings:draft}));const refreshed=await api('list');setReadiness(refreshed.readiness||null);setNotice('Video Generation settings saved.');}catch(e){setError(e.message);}finally{setBusy(false);}}
  return h('section',{className:'dvt'},h('style',null,style),h('h2',null,'Video Generation'),h('p',null,'Enable or disable Video Generation in Plugins. Configure LTX, MiniMax H3 and optional SolarRenderer below. The default is distilled LTX; HQ uses the separate Dev checkpoint and is significantly slower. Use the faster default for short, simple marketing and stock-style clips: one mostly static shot, sharp skin tones, crisp detail and gentle movement. Fast action and motion consistency are weaker areas; multi-shot scenes are not the intended use. HQ needs your explicit request or agreement and does not remove those limitations.'),error&&h('p',{role:'alert'},error),notice&&h('p',{role:'status'},notice),!draft?h('p',null,'Loading video settings…'):h(React.Fragment,null,quickSetup,modelFolder,h(RecommendedModels,{request:api,onUse:async(model,job)=>{if(!job){setNotice('Enter existing component paths in the matching section below.');return;}const values=Object.fromEntries(job.paths.map(f=>[f.role,f.path]));setDraft(d=>['standard','HQ'].includes(model.id)?{...d,models:{...d.models,[model.id]:{...d.models[model.id],...values}}}:{...d,[model.id]:{...d[model.id],...values}});setNotice('Downloaded paths assigned. Review runtime settings and save changes.');}}),h('label',null,'Enable Video Generation',h('input',{type:'checkbox',checked:draft.enabled,onChange:e=>change('enabled',e.target.checked)})),h('button',{disabled:busy,onClick:save},busy?'Saving…':'Save changes'),h('p',null,scheduler?'Model Scheduler connected':'Enable Model Scheduler for generation on all devices.'),...jobs.map(job=>h('div',{key:job.id,role:'status'},job.quality+' · '+job.status+' · '+job.progress,['queued','running'].includes(job.status)&&h('button',{onClick:()=>api('cancel',{id:job.id}).catch(e=>setError(e.message))},'Cancel'))),...['standard','HQ'].map(model=>h('fieldset',{key:model},h('legend',null,model==='HQ'?'HQ · slower LTX-2.5 Dev':'Default · faster distilled model'),field('name','Display name','text',model),field('modelPath','Diffusion checkpoint (.gguf / .safetensors)','text',model),h('details',null,h('summary',null,'Encoder and decoders'),field('textEncoderPath','LTX text encoder with projection','text',model),field('videoVaePath','Video decoder (conv VAE)','text',model),field('audioVaePath','Audio decoder and vocoder','text',model)),model==='HQ'&&h('details',null,h('summary',null,'HQ sampling settings'),field('steps','HQ sampling steps','number',model),field('guidance','HQ guidance','number',model)))),h('fieldset',null,h('legend',null,'Generate Video · MiniMax H3'),h('p',null,'Separate, much slower full-motion pipeline for complex movement, interactions, multiple subjects and native audio. Text, first/last-frame images, or image/video/audio references with Ref2VA. Local 2K regeneration is not exposed. Sampling presets change processing time; more steps do not guarantee better output. Enabling this does not start a job.'),h('label',null,'Enable MiniMax H3',h('input',{type:'checkbox',checked:draft.h3?.enabled||false,onChange:e=>change('h3',{...draft.h3,enabled:e.target.checked})})),...['modelPath','referenceModelPath','textEncoderPath','videoVaePath','audioVaePath','steps','width','height','duration','shiftVideo','shiftAudio','crf'].map(key=>h('label',{key},h3Labels[key],h('input',{type:['steps','width','height','duration','shiftVideo','shiftAudio','crf'].includes(key)?'number':'text',value:draft.h3?.[key]??'',onChange:e=>change('h3',{...draft.h3,[key]:['steps','width','height','duration','shiftVideo','shiftAudio','crf'].includes(key)?Number(e.target.value):e.target.value})}))),...Object.entries({quality:['fast','balanced','more_steps'],sampler:['res_multistep','euler'],scheduler:['simple','normal'],referenceImageSize:['match','max'],memoryMode:['lowvram','normalvram']}).map(([key,options])=>h('label',{key},h3Labels[key],h('select',{value:draft.h3?.[key]??options[0],onChange:e=>change('h3',{...draft.h3,[key]:e.target.value,...(key==='quality'?{steps:{fast:12,balanced:20,more_steps:30}[e.target.value]}:{})})},...options.map(value=>h('option',{key:value,value},value)))))),h('fieldset',null,h('legend',null,'Solar Renderer · MiniMax H3'),h('p',null,'Structure video plus optional first-frame image and an English description → styled silent video. Initial integration: one clip up to ~6.6 seconds, four sampling steps. No causal streaming or audio generation.'),h('label',null,'Enable SolarRenderer',h('input',{type:'checkbox',checked:draft.solar?.enabled||false,onChange:e=>change('solar',{...draft.solar,enabled:e.target.checked})})),...['sourcePath','modelPath','textEncoderPath','videoVaePath','audioVaePath','controlPath','fewstepPath'].map(key=>h('label',{key},'Solar '+key,h('input',{value:draft.solar?.[key]??'',onChange:e=>change('solar',{...draft.solar,[key]:e.target.value})})))),h('label',null,'Output resolution preset',h('select',{value:customMode?'custom':({'640x360':'360p','854x480':'480p','1280x720':'720p','1920x1080':'1080p','3840x2160':'4K'})[draft.width+'x'+draft.height]||'custom',onChange:e=>{setCustomMode(e.target.value==='custom');const size=({'360p':[640,360],'480p':[854,480],'720p':[1280,720],'1080p':[1920,1080],'4K':[3840,2160]})[e.target.value];if(size)setDraft(d=>({...d,width:size[0],height:size[1]}));}},...['360p','480p','720p','1080p','4K','custom'].map(v=>h('option',{key:v,value:v},v)))),h('details',null,h('summary',null,'Runtime and output defaults'),h('button',{disabled:busy||setupRunning,onClick:()=>installRuntime('portable')},'Install portable LTX runtime'),h('button',{disabled:busy||setupRunning,onClick:()=>installRuntime('comfy')},'Install Comfy CUDA runtime'),setupReceipt&&h('button',{onClick:applySetupReceipt},'Use installed runtime in this draft'),h('label',null,'Portable engine flash attention (off qualified)',h('select',{value:draft.flashAttention,onChange:e=>change('flashAttention',e.target.value)},...['off','on','auto'].map(value=>h('option',{key:value,value},value)))),h('label',null,'Video engine',h('select',{value:draft.backend,onChange:e=>change('backend',e.target.value)},h('option',{value:'comfy'},'Isolated video worker'),h('option',{value:'sdcpp'},'Portable C++ engine'))),field('comfyPython','Video Python executable'),field('comfySource','Cloned backend source'),field('sdExecutable','Portable fallback executable'),field('igpuExecutable','Optional Intel/Vulkan sd-cli executable'),field('ffprobeExecutable','ffprobe executable'),field('ffmpegExecutable','ffmpeg executable'),field('gpu','Main GPU index','number'),field('minFreeMiB','Minimum free GPU MiB','number'),field('timeoutMs','Job timeout (milliseconds)','number'),h('label',null,'Restore previous model',h('input',{type:'checkbox',checked:draft.restorePrevious,onChange:e=>change('restorePrevious',e.target.checked)})),h('label',null,'Allow GPU → connected iGPU → CPU fallback for automatic calls',h('input',{type:'checkbox',checked:draft.deviceFallback,onChange:e=>change('deviceFallback',e.target.checked)})),h('label',null,'Include audio by default',h('input',{type:'checkbox',checked:draft.audio,onChange:e=>change('audio',e.target.checked)})),h('label',null,'Output shape',h('select',{value:draft.shape,onChange:e=>change('shape',e.target.value)},h('option',{value:'landscape'},'Landscape'),h('option',{value:'square'},'Centered square crop'))),h('label',null,'Execution device',h('select',{value:draft.execution,onChange:e=>change('execution',e.target.value)},h('option',{value:'gpu'},'Dedicated GPU, with managed handoff'),h('option',{value:'igpu'},'Intel iGPU'),h('option',{value:'cpu'},'CPU'))),...['width','height','frames','fps','threads'].map(key=>field(key,key[0].toUpperCase()+key.slice(1),'number')),h('p',null,'Output dimensions are padded internally to multiples of 32, then cropped without stretching. Duration requests round up to 8n+1 frames. Presets through 4K are requests, not qualified hardware guarantees. Image conditioning and upscaling are unavailable. Device paths require qualification; errors never change checkpoints.'))));
 }
 return {inject:['slots','locale','sessions','uiConversation'],apply(ctx){ctx.slots.inject('conversation.chat.turnTail',()=>ctx.slots.register({name:'conversation.chat.turnTail',id:'dsh-video-tools.outputs',order:61,inject:sessionId=>({hooks:{videoChat:ctx.uiConversation.binding(ctx.sessions.binding(sessionId)).target('chat')}})},CompletedVideos));for(const key of ['generate_video_clip','generate_video','render_video_solar','video_tools'])ctx.slots.inject('tool.call.toolview',()=>ctx.slots.register({name:'tool.call.toolview',key},VideoResult));ctx.effect(()=>ctx.locale.register('dsh-video-tools',{en:{}}));ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'video-generation',order:67,label:()=> 'Video Generation'},Page));}};
}});
