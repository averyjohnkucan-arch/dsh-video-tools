import {recommendedFor,disposeRecommended,RecommendedModels} from './recommended-models.mjs';
import {solarRequest,resolveVideoInput} from './solar.js';
import {h3Request} from './h3.js';
import {setStage,updateProgress,progressSnapshot,timingKey,meanStages} from './progress.js';
import {finishMedia} from './media.js';
import {access,mkdtemp,mkdir,writeFile,lstat,realpath,readFile,rename,rm} from 'node:fs/promises';import {createReadStream} from 'node:fs';import {join,relative,isAbsolute} from 'node:path';import {randomUUID} from 'node:crypto';import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {Settings} from './config.js';import {request,command} from './request.js';import {run,terminate} from './process.js';
export class VideoRuntime{
 constructor(ctx,root){this.ctx=ctx;this.settings=new Settings(root);this.jobs=new Map();this.closed=false;this.timings={};this.timingQueue=Promise.resolve();}
 async init(){await this.settings.init();try{this.timings=JSON.parse(await readFile(join(this.settings.root,'timings.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')this.timings={};}}
 list(){return {settings:this.settings.value,scheduler:typeof this.scheduler?.runExclusive==='function',jobs:[...this.jobs.values()].map(({controller,promise,child,...job})=>job)};}
 async readiness(pipeline){
  const cfg=this.settings.value;
  if(pipeline==='ltx'){
   const std=cfg.models?.standard||{},hq=cfg.models?.HQ||{};
   const missing=[];
   for(const key of [...(cfg.backend==='comfy'?['comfyPython','comfySource']:['sdExecutable']),'ffmpegExecutable','ffprobeExecutable'])try{if(!cfg[key])throw Error();await access(cfg[key]);}catch{missing.push('runtime.'+key);}
   for(const key of ['modelPath','textEncoderPath','videoVaePath','audioVaePath'])try{if(!std[key])throw Error();await access(std[key]);}catch{missing.push('standard.'+key);}
   let hqConfigured=true;
   for(const key of ['modelPath','textEncoderPath','videoVaePath','audioVaePath'])try{if(!hq[key])throw Error();await access(hq[key]);}catch{hqConfigured=false;}
   return {configured:missing.length===0,enabled:cfg.enabled,missing,hqConfigured,schedulerConnected:typeof this.scheduler?.runExclusive==='function',runtime:cfg.backend==='comfy'?'isolated local Comfy worker':'portable sd-cli',format:'MP4/H.264',audio:'jointly generated; optionally removed'};
  }
  const profile=pipeline==='h3'?cfg.h3:pipeline==='solar'?cfg.solar:null;
  const keys=profile?['modelPath','textEncoderPath','videoVaePath','audioVaePath',...(pipeline==='solar'?['sourcePath','controlPath','fewstepPath']:[])]:[];
  const missing=[];for(const key of ['comfyPython','comfySource','ffmpegExecutable','ffprobeExecutable'])try{if(!cfg[key])throw Error();await access(cfg[key]);}catch{missing.push('runtime.'+key);}for(const key of keys){try{if(!profile[key])throw Error();await access(profile[key]);}catch{missing.push(key);}}
  let referenceReady=false;if(pipeline==='h3')try{if(cfg.h3.referenceModelPath){await access(cfg.h3.referenceModelPath);referenceReady=true;}}catch{}
  return {configured:missing.length===0,enabled:cfg.enabled&&!!profile?.enabled,missing,referenceReady:pipeline==='h3'?referenceReady:undefined,schedulerConnected:typeof this.scheduler?.runExclusive==='function',runtime:'isolated local Comfy worker',format:'MP4/H.264',audio:pipeline==='solar'?'silent':'jointly generated; optionally removed'};
 }
 async autoSetup({preset='all',modelsDir=''}={}){
  const presets={ltx:['standard'],ltx_full:['standard','HQ'],h3:['h3'],both:['standard','HQ','h3','solar'],all:['standard','HQ','h3','solar']};
  const modelIds=presets[preset];
  if(!modelIds)throw Error('Choose a valid Auto-Setup preset (ltx, h3, or all).');
  const trimmedDir=typeof modelsDir==='string'?modelsDir.trim():'';
  if(trimmedDir&&(!isAbsolute(trimmedDir)||/[\r\n\0]/.test(trimmedDir)))throw Error('Model download folder must be an absolute path.');
  if(this.closed||[...this.jobs.values()].some(j=>j.status==='running'||j.status==='queued'))throw Error('Wait for the current video job or setup to finish.');
  const require=createRequire(import.meta.url);
  const ffmpegExecutable=require('ffmpeg-static');
  const ffprobeExecutable=require('@ffprobe-installer/ffprobe').path;
  await access(ffmpegExecutable);await access(ffprobeExecutable);
  const controller=new AbortController(),id=randomUUID();
  const job={id,quality:'Auto-setup',preset,status:'running',stage:'runtime',progress:'Checking Comfy CUDA runtime…',received:0,total:0,log:'',controller};
  this.jobs.set(id,job);
  const runtimeRoot=join(this.settings.root,'runtime','comfy');
  const script=fileURLToPath(new URL('../scripts/setup-runtime.py',import.meta.url));
  const defaultModelsRoot=join(this.settings.root,'recommended-models');
  const targetRoot=trimmedDir||defaultModelsRoot;
  job.promise=(async()=>{
   try{
    let receipt=null;
    try{
     const parsed=JSON.parse(await readFile(join(runtimeRoot,'receipt.json'),'utf8'));
     for(const p of [parsed.comfyPython,parsed.comfySource,parsed.solarSource].filter(Boolean))await access(p);
     receipt=parsed;
     job.progress='Comfy CUDA runtime already installed — reusing';
    }catch{
     job.progress='Installing Comfy CUDA runtime…';
     await run(process.platform==='win32'?'python':'python3',['-B',script,runtimeRoot],{
      signal:controller.signal,timeoutMs:7200000,onData:chunk=>{
       job.log=(job.log+chunk).slice(-12000);
       job.progress='Runtime: '+(chunk.trim().split('\n').at(-1)?.slice(0,220)||'installing…');
      },
     });
     receipt=JSON.parse(await readFile(join(runtimeRoot,'receipt.json'),'utf8'));
     await rm(join(runtimeRoot,'uv-cache'),{recursive:true,force:true}).catch(()=>{});
    }
    const {solarSource,...runtimeBindings}=receipt;
    let sdExecutable=this.settings.value.sdExecutable;
    if(!sdExecutable){
     const fallbackSd=join(this.settings.root,'engine','sdcpp-0518b34',process.platform==='win32'?'sd-cli.exe':'sd-cli');
     try{await access(fallbackSd);sdExecutable=fallbackSd;}catch{}
    }
    const baseSettings=structuredClone(this.settings.value);
    await this.configure({
     ...baseSettings,
     ...runtimeBindings,
     ffmpegExecutable,
     ffprobeExecutable,
     ...(sdExecutable?{sdExecutable}:{}),
     ...(solarSource?{solar:{...baseSettings.solar,sourcePath:solarSource}}:{}),
    });
    job.stage='downloading';
    const mgr=targetRoot===defaultModelsRoot
     ? recommendedFor(this,new URL('./runtime.js',import.meta.url),this.settings.root)
     : new RecommendedModels(new URL('./recommended-models.json',import.meta.url),targetRoot);
    const catalog=await mgr.catalog();
    const seen=new Set();
    let totalBytes=0;
    for(const mid of modelIds){
     const m=catalog.models.find(x=>x.id===mid);
     if(!m)continue;
     for(const f of m.files){
      const key=f.sha256||f.name;
      if(!seen.has(key)){seen.add(key);totalBytes+=f.size||0;}
     }
    }
    job.total=totalBytes;
    let completedBytes=0;
    for(const mid of modelIds){
     controller.signal.throwIfAborted();
     const m=catalog.models.find(x=>x.id===mid);
     const setTotal=m?.files.reduce((s,f)=>s+(f.size||0),0)||0;
     job.progress=`Downloading ${m?.name||mid}…`;
     const result=await mgr.downloadModel(mid,{
      signal:controller.signal,
      rootDir:targetRoot,
      onProgress:sub=>{
       job.progress=`${m?.name||mid}: ${sub.progress}`;
       job.received=Math.min(job.total||Number.MAX_SAFE_INTEGER,completedBytes+sub.received);
      },
     });
     completedBytes=Math.min(job.total||Number.MAX_SAFE_INTEGER,completedBytes+setTotal);
     job.received=completedBytes;
     const values=Object.fromEntries(result.paths.map(f=>[f.role,f.path]));
     const cur=structuredClone(this.settings.value);
     cur.enabled=true;
     if(cur.width===512&&cur.height===512){cur.width=640;cur.height=360;}
     if(mid==='standard'||mid==='HQ'){
      cur.models[mid]={...cur.models[mid],...values};
     }else if(mid==='h3'){
      cur.h3={...cur.h3,...values,enabled:true};
     }else if(mid==='solar'){
      cur.solar={...cur.solar,...values,...(solarSource?{sourcePath:solarSource}:{}),enabled:true};
     }
     await this.configure(cur);
    }
    job.received=job.total;
    job.stage='complete';
    job.status='complete';
    job.progress='Auto-setup complete — ready to generate video!';
   }catch(error){
    job.status=controller.signal.aborted?'cancelled':'failed';
    job.progress=error.message;
   }finally{delete job.promise;}
  })();
  return {id};
 }
 progress(callId){if(typeof callId!=='string'||!callId)return null;const matches=[...this.jobs.values()].filter(j=>j.callId===callId);return matches.length===1?progressSnapshot(matches[0]):null;}
 async device(binary,mode,signal){
  const {stdout}=await run(binary,['--list-devices'],{signal});const rows=stdout.split('\n').map(line=>line.split('\t')).filter(r=>r.length>1);
  if(mode==='cpu'){if(!rows.some(([name])=>name==='CPU'))throw Error('CPU backend unavailable.');return 'CPU';}
  if(mode==='igpu'){const intel=rows.find(([name,description])=>/^Vulkan\d+$/.test(name)&&/intel/i.test(description));if(!intel)throw Error('This video runtime does not expose the Intel iGPU.');return intel[0];}
  const nvidia=rows.find(([name,description])=>name===`CUDA${this.settings.value.gpu}`)||rows.find(([name,description])=>/^Vulkan\d+$/.test(name)&&/nvidia/i.test(description));if(!nvidia)throw Error('This video runtime does not expose the dedicated GPU.');return nvidia[0];
 }
 async installRuntime(mode) {
  if(!['portable','comfy'].includes(mode))throw Error('Choose a video runtime.');
  if(this.closed||[...this.jobs.values()].some(job=>job.status==='running'||job.status==='queued'))throw Error('Wait for the current video job.');
  const require=createRequire(import.meta.url);
  const ffmpegExecutable=require('ffmpeg-static');
  const ffprobeExecutable=require('@ffprobe-installer/ffprobe').path;
  await access(ffmpegExecutable);await access(ffprobeExecutable);
  if(this.closed||[...this.jobs.values()].some(job=>job.status==='running'||job.status==='queued'))throw Error('Wait for the current video job.');
  const controller=new AbortController(),id=randomUUID();
  const job={id,quality:'Runtime setup',status:'running',progress:'Preparing private runtime',log:'',controller};
  this.jobs.set(id,job);
  const root=join(this.settings.root,'runtime',mode);
  const script=fileURLToPath(new URL('../scripts/setup-runtime.py',import.meta.url));
  job.promise=(async()=>{
   try {
    await run(process.platform==='win32'?'python':'python3',['-B',script,root,...(mode==='portable'?['--portable-only']:[])],{
     signal:controller.signal,timeoutMs:7200000,onData:chunk=>{
      job.log=(job.log+chunk).slice(-12000);
      job.progress=chunk.trim().split('\n').at(-1)?.slice(0,250)||job.progress;
     },
    });
    const {solarSource,...runtime}=JSON.parse(await readFile(join(root,'receipt.json'),'utf8'));
    const current=this.settings.value;
    const bindings={...runtime,ffmpegExecutable,ffprobeExecutable};
    await this.settings.save({...current,...bindings,...(solarSource?{solar:{...current.solar,sourcePath:solarSource}}:{})});
    job.bindings={...bindings,solarSource};
    job.status='complete';job.progress='Video runtime installed';
   } catch(error){job.status=controller.signal.aborted?'cancelled':'failed';job.progress=error.message;}
   finally {delete job.promise;}
  })();
  return {id};
 }
 async configure(value){const wasEnabled=this.settings.value.enabled;const result=await this.settings.save(value);if(wasEnabled!==result.enabled)this.onEnabledChange?.();if(!result.enabled){for(const job of this.jobs.values())job.controller.abort();await Promise.allSettled([...this.jobs.values()].map(j=>j.promise).filter(Boolean));}return result;}
 async render(args,exec){
  if(this.closed||!this.settings.value.enabled)throw Error('Video Generation is disabled.');if(!exec.agent)throw Error('Generate video from an active conversation.');
  const cfg=structuredClone(this.settings.value),r=args.pipeline==='solar'?solarRequest(args,cfg):args.pipeline==='h3'?h3Request(args,cfg):request(args,cfg),p=r.profile;
  if(['h3','solar'].includes(r.pipeline)&&cfg.backend!=='comfy')throw Error('MiniMax H3 requires the isolated Comfy worker backend.');
  for(const file of [...(cfg.backend==='comfy'?[cfg.comfyPython,cfg.comfySource]:[cfg.sdExecutable]),cfg.ffmpegExecutable,cfg.ffprobeExecutable,p.modelPath,p.textEncoderPath,p.videoVaePath,p.audioVaePath,...(r.pipeline==='solar'?[p.sourcePath,p.controlPath,p.fewstepPath]:[])]){if(!file)throw Error('Connect the video runtime, models and shared encoders/decoders in Settings → Video Generation.');await access(file);}
  if(!this.scheduler?.runExclusive)throw Error('Enable Model Scheduler for managed generation on every device.');
  const requestedWorkspace=exec.workspace||exec.agent.session.header?.cwd||this.settings.root;await mkdir(requestedWorkspace,{recursive:true,mode:0o700});
  const workspace=await realpath(requestedWorkspace),parent=join(workspace,'dsh-videos');await mkdir(parent,{recursive:true,mode:0o700});if((await lstat(parent)).isSymbolicLink())throw Error('Video output directory cannot be a symlink.');
  const directory=await mkdtemp(join(parent,'job-')),extension=r.width%2||r.height%2?'webm':'mp4',output=join(directory,'result.'+extension),id=randomUUID(),controller=new AbortController(),signal=AbortSignal.any([controller.signal,...(exec.signal?[exec.signal]:[]),AbortSignal.timeout(cfg.timeoutMs)]);
  if(r.pipeline==='h3'){for(const prefix of ['first_frame','last_frame'])r[prefix==='first_frame'?'firstFramePath':'lastFramePath']=await resolveVideoInput(args,prefix,exec,this.ctx.attachments,workspace,directory,signal);}
  if(r.pipeline==='h3'&&r.referenceMode){
   r.referencePaths={images:[],videos:[],audios:[]};
   for(const type of ['images','videos','audios'])for(const [index,item] of r.references[type].entries()){
    const prefix=type==='images'?'image':type==='videos'?'video':'audio';
    const path=await resolveVideoInput({[prefix+'_path']:item.path,[prefix+'_attachment_id']:item.attachment_id},prefix,exec,this.ctx.attachments,workspace,directory,signal);
    // Give each image attachment a unique staged filename before the next read.
    let staged=path;if(item.attachment_id&&type==='images'){staged=join(directory,'reference-image-'+index+'.png');await writeFile(staged,await (await import('node:fs/promises')).readFile(path),{mode:0o600});}
    r.referencePaths[type].push({path:staged,includeAudio:item.include_audio===true});
   }
  }
  if(r.pipeline==='solar'){
   r.structurePath=await resolveVideoInput(args,'structure',exec,this.ctx.attachments,workspace,directory,signal);
   r.firstFramePath=await resolveVideoInput(args,'first_frame',exec,this.ctx.attachments,workspace,directory,signal);
  }
  if(r.pipeline==='h3'&&r.referenceMode){
   for(const type of ['videos','audios']){let total=0;for(const item of r.referencePaths[type]){
    const {stdout}=await run(cfg.ffprobeExecutable,['-v','error','-show_streams','-show_format','-of','json',item.path],{signal});const meta=JSON.parse(stdout),duration=Number(meta.format?.duration),stream=meta.streams?.find(s=>s.codec_type===(type==='videos'?'video':'audio'));
    if(!stream||!Number.isFinite(duration)||duration<2||duration>15.1)throw Error('H3 reference '+type+' must have the expected stream and last 2–15 seconds.');
    if(item.includeAudio&&!meta.streams.some(s=>s.codec_type==='audio'))throw Error('Requested reference video soundtrack is missing.');total+=duration;
   }if(total>15.1)throw Error('Combined H3 reference '+type+' duration exceeds 15 seconds.');}
  }
  if(this.closed||!this.settings.value.enabled)throw Error('Video Generation is disabled.');signal.throwIfAborted();
  const job={id,callId:exec.callId,stage:'queued',percent:null,quality:r.quality,name:p.name,status:'queued',execution:r.execution,progress:'Waiting for video device',log:'',created:Date.now(),directory,controller};job.timingKey=timingKey(r);job.estimatedStages=meanStages(this.timings[job.timingKey]);this.jobs.set(id,job);
  let raw;
  const work=async (leaseSignal,mode)=>{
   raw=join(directory,cfg.backend==='comfy'&&mode==='gpu'?'generated.mp4':'generated.webm');
   job.status='running';job.started=Date.now();setStage(job,'loading');const render=async mode=>{
    if(cfg.backend==='comfy'&&mode==='gpu'){
     const input=join(directory,'worker-request.json');await writeFile(input,JSON.stringify({config:cfg,request:r,output:raw}),{mode:0o600});
     job.execution=mode;job.device='CUDA'+cfg.gpu;job.progress='Loading video worker';
     await run(cfg.comfyPython,[fileURLToPath(new URL(r.pipeline==='solar'?'./solar-worker.py':r.pipeline==='h3'?'./h3-worker.py':'./comfy-worker.py',import.meta.url)),input],{subprocess:this.subprocess,signal:leaseSignal,timeoutMs:cfg.timeoutMs,onSpawn:child=>job.child=child,gpu:cfg.gpu,onGpuMemory:peak=>job.peakGpuMiB=Math.max(job.peakGpuMiB||0,peak),onMemory:peak=>job.peakRSSMiB=Math.max(job.peakRSSMiB||0,peak/1024),onData:chunk=>{job.log=(job.log+chunk).slice(-50000);updateProgress(job,chunk);job.progress=chunk.trim().split('\n').at(-1)?.slice(0,300)||job.progress;}});delete job.child;return;
    }
    const binary=mode==='igpu'?cfg.igpuExecutable:mode==='cpu'&&cfg.igpuExecutable?cfg.igpuExecutable:cfg.sdExecutable;if(!binary)throw Error('Connect an Intel/Vulkan video runtime in Video Generation settings.');
    const device=await this.device(binary,mode,leaseSignal);job.execution=mode;job.device=device;job.progress='Generating '+r.quality+' video on '+device;
    const cmd=command(binary,{...r,execution:mode},cfg,raw,device);job.command=cmd;
    await run(cmd.binary,cmd.args,{subprocess:this.subprocess,signal:leaseSignal,timeoutMs:cfg.timeoutMs,onSpawn:child=>job.child=child,gpu:mode==='gpu'?cfg.gpu:undefined,onGpuMemory:peak=>job.peakGpuMiB=Math.max(job.peakGpuMiB||0,peak),onMemory:peak=>job.peakRSSMiB=Math.max(job.peakRSSMiB||0,peak/1024),onData:chunk=>{job.log=(job.log+chunk).slice(-50000);updateProgress(job,chunk);job.progress=chunk.trim().split('\n').at(-1)?.slice(0,300)||job.progress;}});delete job.child;
   };
   await render(mode);
   setStage(job,'finishing');job.progress='Validating and finishing video';
   job.media=await finishMedia(cfg,r,raw,output,leaseSignal);setStage(job,'restoring');return output;
  };
  const driverFor=mode=>({key:'video-tools:'+id,name:'Video Generation · '+p.name,gpu:mode==='gpu'?cfg.gpu:mode,priority:'interactive',immediate:true,handoffSessionId:exec.agent.session?.id,fingerprint:id,load:async()=>{
   if(mode!=='gpu')return job;
   const memory=await run('nvidia-smi',[`--id=${cfg.gpu}`,'--query-gpu=memory.free','--format=csv,noheader,nounits'],{signal});
   const freeMiB=Number(memory.stdout.trim());
   if(!Number.isFinite(freeMiB)||freeMiB<cfg.minFreeMiB){
    const apps=await run('nvidia-smi',[`--id=${cfg.gpu}`,'--query-compute-apps=pid,process_name,used_memory','--format=csv,noheader'],{signal}).catch(()=>({stdout:''}));
    const active=apps.stdout.trim();
    throw Error(`Insufficient free dedicated GPU memory (${Number.isFinite(freeMiB)?Math.floor(freeMiB):'unknown'} MiB free, need ${cfg.minFreeMiB} MiB) after managed unloading${active?`; active GPU processes: ${active}`:''}. Video Generation does not stop external applications.`);
   }
   return job;
  },unload:async()=>{if(job.child)await terminate(job.child);}});
  job.promise=(async()=>{try{
   let handoff;
   const modes=['h3','solar'].includes(r.pipeline)?['gpu']:cfg.deviceFallback&&args.execution===undefined?(r.execution==='gpu'?['gpu',...(cfg.igpuExecutable?['igpu']:[]),'cpu']:r.execution==='igpu'?['igpu','cpu']:['cpu']):[r.execution];
   for(const mode of modes){
    signal.throwIfAborted();
    try{handoff=await this.scheduler.runExclusive(driverFor(mode),(_state,leaseSignal)=>work(AbortSignal.any([signal,leaseSignal]),mode),{signal,restorePrevious:cfg.restorePrevious});break;}
    catch(error){
     (job.attempts??=[]).push({device:mode,error:error.message});
     if(signal.aborted||mode===modes.at(-1)||!/out of memory|failed to allocate|not enough memory|alloc_buffer|does not expose|backend unavailable|Insufficient free|unmanaged GPU job/i.test(error.message))throw error;
     job.progress='Device unavailable; trying the next configured device with the same checkpoint';job.log+='\n'+mode+': '+error.message+'\n';
    }
   }
   signal.throwIfAborted();setStage(job,'saving');const attachment=await this.ctx.attachments.saveFileStream({data:createReadStream(output),signal,name:'generated-video.'+extension});
   job.status='complete';setStage(job,'complete');job.progress='Video ready';return {attachment,path:relative(workspace,output).split('\\').join('/'),quality:r.quality,profile:p.name,device:job.device,width:r.width,height:r.height,generationWidth:r.generationWidth,generationHeight:r.generationHeight,upscaled:false,audio:r.audio,frames:r.frames,fps:r.fps,duration:r.duration,rounded:r.rounded,requestedFrames:r.requestedFrames,effectiveSettings:r.effectiveSettings??null,peakRSSMiB:job.peakRSSMiB??null,peakGpuMiB:job.peakGpuMiB??null,seconds:(Date.now()-job.started)/1000,attempts:job.attempts??[],restoration:handoff.restoration};
  }catch(error){job.status=signal.reason?.name==='TimeoutError'||/timed out/i.test(error.message)?'timed-out':signal.aborted?'cancelled':'failed';job.progress=error.message;throw error;}finally{job.finished=Date.now();if(job.status==='complete'){const samples=this.timings[job.timingKey]??=[];samples.push(job.stageTimings||{});this.timings[job.timingKey]=samples.slice(-8);this.timingQueue=this.timingQueue.catch(()=>{}).then(async()=>{const target=join(this.settings.root,'timings.json'),temporary=target+'.tmp';await writeFile(temporary,JSON.stringify(this.timings),{mode:0o600});await rename(temporary,target);});await this.timingQueue.catch(()=>{});}const {controller:_,promise:__,child:___,...record}=job;await writeFile(join(directory,'job.json'),JSON.stringify(record,null,2),{mode:0o600}).catch(error=>{job.metadataError=error.message;});delete job.child;delete job.promise;}})();return job.promise;
 }
 async dispose(){await disposeRecommended(this);this.closed=true;for(const job of this.jobs.values())job.controller.abort();await Promise.allSettled([...this.jobs.values()].map(j=>j.promise).filter(Boolean));}
}
