import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, constants} from 'node:fs';
import {mkdir, readFile, rename, open, lstat, realpath, readdir, link, rm, writeFile} from 'node:fs/promises';
import {dirname, resolve, relative, isAbsolute, join} from 'node:path';

const DEFAULT_CHUNK_BYTES = 16 * 1024 * 1024;
const DEFAULT_CONCURRENCY = 6;
const DEFAULT_PARALLEL_MIN_BYTES = 32 * 1024 * 1024;
const MAX_CHUNK_RETRIES = 8;

const sleep = (ms, signal) => new Promise((done, fail) => {
 if (signal?.aborted) return fail(signal.reason);
 const timer = setTimeout(done, ms);
 signal?.addEventListener('abort', () => { clearTimeout(timer); fail(signal.reason); }, {once: true});
});

// Each plugin owns its catalog, downloads and lifecycle. No models load here.
export class RecommendedModels {
 constructor(catalogUrl, root, fetcher=fetch, options={}){
  this.catalogUrl=catalogUrl;
  this.root=resolve(root);
  this.fetcher=fetcher;
  this.options=options;
  this.jobs=new Map();
  this.closed=false;
 }
 async catalog(){return JSON.parse(await readFile(this.catalogUrl,'utf8'));}
 async list(){return {...await this.catalog(),directory:this.root,jobs:[...this.jobs.values()].map(({promise,controller,...job})=>job)};}
 async downloadModel(modelId, {signal, rootDir, onProgress}={}){
  if(this.closed)throw Error('Plugin is unloaded.');
  const model=(await this.catalog()).models.find(m=>m.id===modelId);
  if(!model)throw Error('Recommended model not found.');
  if(!model.files.length||model.files.some(f=>!f.downloadable))throw Error('This setup contains locally converted files. Use the existing model importer; exact hashes are shown in Recommended.');
  const baseRoot=rootDir?resolve(rootDir):this.root;
  const directory=resolve(baseRoot,model.id);
  const job={modelId:model.id,status:'running',progress:'Preparing download',received:0,total:model.files.reduce((s,f)=>s+(f.size||0),0),directory,paths:[]};
  const notify=()=>onProgress?.({...job});
  await mkdir(directory,{recursive:true});
  for(const file of model.files){
   signal?.throwIfAborted();
   const path=await this.download(file,directory,signal,job,baseRoot,notify);
   job.paths.push({role:file.role,path,target:file.target});
   notify();
  }
  const receipt={modelId:model.id,files:model.files.map((f,i)=>({...f,path:job.paths[i].path})),verifiedAt:new Date().toISOString()};
  const temp=join(directory,'.receipt-'+randomUUID()+'.json');
  const handle=await open(temp,'wx',0o600);try{await handle.writeFile(JSON.stringify(receipt,null,2)+'\n');}finally{await handle.close();}
  await rename(temp,join(directory,'download-receipt.json'));
  job.status='complete';job.progress='Verified. Add these files using the model importer below.';
  notify();
  return job;
 }
 async action(action,payload={}){
  if(this.closed)throw Error('Plugin is unloaded.');
  if(action==='recommended')return this.list();
  if(action==='recommendedCancel'){this.jobs.get(payload.id)?.controller.abort();return this.list();}
  if(action!=='recommendedDownload')throw Error('Unknown recommended-model operation.');
  if([...this.jobs.values()].some(j=>j.status==='running'))throw Error('Wait for the current download or cancel it.');
  const model=(await this.catalog()).models.find(m=>m.id===payload.id);
  if(!model)throw Error('Recommended model not found.');
  if(!model.files.length||model.files.some(f=>!f.downloadable))throw Error('This setup contains locally converted files. Use the existing model importer; exact hashes are shown in Recommended.');
  const baseRoot=payload.rootDir?resolve(payload.rootDir):this.root;
  const directory=resolve(baseRoot,model.id),id=randomUUID(),controller=new AbortController();
  const job={id,modelId:model.id,status:'running',progress:'Preparing download',received:0,total:model.files.reduce((s,f)=>s+(f.size||0),0),directory,paths:[],controller};
  this.jobs.set(id,job);
  job.promise=(async()=>{
   await mkdir(directory,{recursive:true});
   for(const file of model.files){
    controller.signal.throwIfAborted();
    const path=await this.download(file,directory,controller.signal,job,baseRoot);
    job.paths.push({role:file.role,path,target:file.target});
   }
   const receipt={modelId:model.id,files:model.files.map((f,i)=>({...f,path:job.paths[i].path})),verifiedAt:new Date().toISOString()};
   const temp=join(directory,'.receipt-'+randomUUID()+'.json');
   const handle=await open(temp,'wx',0o600);try{await handle.writeFile(JSON.stringify(receipt,null,2)+'\n');}finally{await handle.close();}
   await rename(temp,join(directory,'download-receipt.json'));
   job.status='complete';job.progress='Verified. Add these files using the model importer below.';
  })().catch(e=>{job.status=controller.signal.aborted?'cancelled':'failed';job.progress=e.message;}).finally(()=>{delete job.promise;});
  return {id};
 }
 async safePath(directory,target){
  if(typeof target!=='string'||!target||target.includes('\\')||target.split('/').some(x=>!x||x==='.'||x==='..')||isAbsolute(target))throw Error('Invalid catalog destination.');
  // Every existing path component must be real, never a symlink to another file.
  const root=await realpath(directory),path=resolve(root,target);
  if(relative(root,path).startsWith('..')||isAbsolute(relative(root,path)))throw Error('Destination escapes model directory.');
  for(const part of [path,dirname(path)]){try{if((await lstat(part)).isSymbolicLink())throw Error('Model destination cannot be a symlink.');}catch(e){if(e.code!=='ENOENT')throw e;}}
  const parts=relative(root,dirname(path)).split('/').filter(Boolean);let cursor=root;
  for(const part of parts){cursor=join(cursor,part);await mkdir(cursor,{recursive:true});if((await lstat(cursor)).isSymbolicLink())throw Error('Model destination cannot be a symlink.');}
  return path;
 }
 async digest(path,file,signal){
  const sha=createHash('sha256'),git=file.gitBlob?createHash('sha1'):null;
  if(git)git.update('blob '+(await lstat(path)).size+'\0');
  for await(const block of createReadStream(path,{signal})){sha.update(block);git?.update(block);}
  const digest=sha.digest('hex');
  if(file.sha256&&digest!==file.sha256)throw Error('SHA-256 mismatch: '+file.name);
  if(file.gitBlob&&git.digest('hex')!==file.gitBlob)throw Error('Git blob mismatch: '+file.name);
  const size=(await lstat(path)).size;if(file.size!=null&&size!==file.size)throw Error('Size mismatch: '+file.name);
  return digest;
 }
 async download(file,directory,signal,job,baseRoot=this.root,notify){
  if(!/^[\w.-]+\/[\w.-]+$/.test(file.repo)||!/^[a-f0-9]{40}$/.test(file.revision)||!(file.sha256||file.gitBlob))throw Error('Catalog download requires a repository, immutable revision and content hash.');
  const path=await this.safePath(directory,file.target),part=await this.safePath(directory,file.target+'.part');
  try{await lstat(path);job.progress='Verifying '+file.name;notify?.();await this.digest(path,file,signal);job.received+=(await lstat(path)).size;notify?.();return path;}catch(e){if(e.code!=='ENOENT')throw e;}
  const sibling=await this.findVerifiedSibling(file,path,signal,baseRoot);
  if(sibling){
   try{
    await link(sibling,path);
    job.progress='Reused verified '+file.name;
    job.received+=(await lstat(path)).size;
    notify?.();
    return path;
   }catch(e){if(!['EXDEV','EPERM','EACCES','ENOTSUP','EEXIST'].includes(e?.code))throw e;}
  }
  const url='https://huggingface.co/'+file.repo+'/resolve/'+file.revision+'/'+file.file.split('/').map(encodeURIComponent).join('/');
  const useParallel=(this.fetcher===fetch||this.options.parallelChunks===true)&&Number.isInteger(file.size)&&file.size>=(this.options.parallelMinBytes??DEFAULT_PARALLEL_MIN_BYTES);
  if(useParallel){
   const ok=await this.downloadParallel(file,url,directory,path,part,signal,job,notify);
   if(ok)return path;
  }
  let offset=0;try{offset=(await lstat(part)).size;}catch(e){if(e.code!=='ENOENT')throw e;}
  const response=await this.fetcher(url,{headers:offset?{Range:'bytes='+offset+'-'}:{},signal});
  if(response.status===416&&file.size===offset){await this.digest(part,file,signal);await rename(part,path);job.received+=offset;notify?.();return path;}
  if(!response.ok||!response.body)throw Error('Download failed ('+response.status+'): '+file.name);
  if(offset&&response.status===206&&!response.headers.get('content-range')?.startsWith('bytes '+offset+'-'))throw Error('Invalid resumed download range.');
  if(response.status!==206)offset=0;
  const handle=await open(part,(offset?constants.O_APPEND:constants.O_TRUNC)|constants.O_CREAT|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
  job.received+=offset;job.progress='Downloading '+file.name;notify?.();
  try{for await(const block of response.body){signal?.throwIfAborted();await handle.writeFile(block);job.received+=block.byteLength;notify?.();}}finally{await handle.close();}
  job.progress='Verifying '+file.name;notify?.();await this.digest(part,file,signal);signal?.throwIfAborted();
  await rename(part,path);return path;
 }
 async downloadParallel(file,url,directory,path,part,signal,job,notify){
  const chunkSize=this.options.chunkSize??DEFAULT_CHUNK_BYTES;
  const concurrency=Math.max(1,this.options.concurrency??DEFAULT_CONCURRENCY);
  const statePath=await this.safePath(directory,file.target+'.chunks.json');
  let state=null;
  try{
   const parsed=JSON.parse(await readFile(statePath,'utf8'));
   if(parsed&&parsed.size===file.size&&parsed.sha256===(file.sha256||null)&&parsed.gitBlob===(file.gitBlob||null)&&Array.isArray(parsed.chunks)){
    await lstat(part);
    state=parsed;
   }
  }catch{}
  if(!state){
   let prefix=0;
   try{
    const info=await lstat(part);
    if(!info.isSymbolicLink()&&info.isFile()&&info.size>0&&info.size<=file.size)prefix=info.size;
   }catch(e){if(e.code!=='ENOENT')throw e;}
   const chunks=[];
   if(prefix>0)chunks.push({start:0,end:prefix-1,done:true});
   for(let cursor=prefix;cursor<file.size;cursor+=chunkSize){
    chunks.push({start:cursor,end:Math.min(file.size-1,cursor+chunkSize-1),done:false});
   }
   state={size:file.size,sha256:file.sha256||null,gitBlob:file.gitBlob||null,chunkSize,chunks};
  }
  const doneBytes=state.chunks.filter(c=>c.done).reduce((s,c)=>s+(c.end-c.start+1),0);
  job.received+=doneBytes;
  job.progress='Downloading '+file.name;
  notify?.();
  const pending=state.chunks.filter(c=>!c.done);
  if(pending.length>0){
   const handle=await open(part,constants.O_CREAT|constants.O_RDWR|constants.O_NOFOLLOW,0o600);
   let stateQueue=Promise.resolve();
   const persistState=()=>{
    stateQueue=stateQueue.catch(()=>{}).then(async()=>{
     const tmp=statePath+'.'+randomUUID()+'.tmp';
     await writeFile(tmp,JSON.stringify(state),{mode:0o600});
     await rename(tmp,statePath);
    });
    return stateQueue;
   };
   let fallbackSingle=false;
   let nextIndex=0;
   try{
    const fetchChunk=async chunk=>{
     const expected=chunk.end-chunk.start+1;
     for(let attempt=0;attempt<=MAX_CHUNK_RETRIES;attempt++){
      signal?.throwIfAborted();
      try{
       const res=await this.fetcher(url,{headers:{Range:`bytes=${chunk.start}-${chunk.end}`},signal});
       if(res.status===200&&chunk.start===0){
        fallbackSingle=true;
        try{await res.body?.cancel();}catch{}
        return;
       }
       if(res.status===429||res.status>=500)throw Error('HTTP '+res.status);
       if(res.status!==206||!res.body)throw Error('Download failed ('+res.status+'): '+file.name);
       const parts=[];let got=0;
       for await(const block of res.body){
        signal?.throwIfAborted();
        const buf=Buffer.from(block);
        parts.push(buf);
        got+=buf.byteLength;
        job.received+=buf.byteLength;
        notify?.();
       }
       if(got!==expected){
        job.received-=got;
        throw Error(`Short chunk (${got}/${expected})`);
       }
       const combined=parts.length===1?parts[0]:Buffer.concat(parts,expected);
       await handle.write(combined,0,expected,chunk.start);
       chunk.done=true;
       await persistState();
       return;
      }catch(err){
       if(signal?.aborted)throw err;
       if(attempt===MAX_CHUNK_RETRIES||/^Download failed \(4\d\d\)/.test(err.message))throw err;
       await sleep(Math.min(15000,1000*(attempt+1)),signal);
      }
     }
    };
    // Probe first pending chunk before fanning out so non-Range servers fall back cleanly.
    const first=pending[nextIndex++];
    await fetchChunk(first);
    if(fallbackSingle){
     job.received-=doneBytes;
     await handle.close();
     await rm(statePath,{force:true}).catch(()=>{});
     return false;
    }
    const workers=Array.from({length:Math.min(concurrency,Math.max(0,pending.length-nextIndex))},async()=>{
     while(true){
      signal?.throwIfAborted();
      const idx=nextIndex++;
      if(idx>=pending.length)return;
      await fetchChunk(pending[idx]);
     }
    });
    await Promise.all(workers);
    await stateQueue;
   }finally{
    await handle.close().catch(()=>{});
   }
  }
  job.progress='Verifying '+file.name;notify?.();
  await this.digest(part,file,signal);
  signal?.throwIfAborted();
  await rename(part,path);
  await rm(statePath,{force:true}).catch(()=>{});
  return true;
 }
 async findVerifiedSibling(file,targetPath,signal,baseRoot=this.root){
  if(!(file.sha256||file.gitBlob))return null;
  let entries;
  try{entries=await readdir(baseRoot,{withFileTypes:true});}catch{return null;}
  for(const entry of entries){
   if(!entry.isDirectory())continue;
   const candidate=join(baseRoot,entry.name,file.target);
   if(candidate===targetPath)continue;
   try{
    const info=await lstat(candidate);
    if(info.isSymbolicLink()||!info.isFile())continue;
    if(file.size!=null&&info.size!==file.size)continue;
    await this.digest(candidate,file,signal);
    return candidate;
   }catch(e){if(signal?.aborted)throw e;}
  }
  return null;
 }
 async dispose(){this.closed=true;for(const job of this.jobs.values())job.controller.abort();await Promise.allSettled([...this.jobs.values()].map(j=>j.promise).filter(Boolean));}
}

const instances=new WeakMap();
export function recommendedFor(owner,moduleUrl,root){let instance=instances.get(owner);if(!instance){instance=new RecommendedModels(new URL('./recommended-models.json',moduleUrl),join(root,'recommended-models'));instances.set(owner,instance);}return instance;}
export async function disposeRecommended(owner){await instances.get(owner)?.dispose();}
