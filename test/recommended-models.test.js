import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir,symlink,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {RecommendedModels} from '../lib/recommended-models.mjs';

const bytes=Buffer.from('small model fixture\n');
async function fixture(t,fetcher,override={}){
 const root=await mkdtemp(join(tmpdir(),'recommended-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const file={name:'weights.gguf',target:'weights.gguf',role:'modelPath',repo:'owner/model',revision:'a'.repeat(40),file:'weights.gguf',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),downloadable:true,...override};
 const catalog=join(root,'catalog.json');await writeFile(catalog,JSON.stringify({models:[{id:'sample',files:[file]}]}));
 const models=new RecommendedModels(pathToFileURL(catalog),join(root,'downloads'),fetcher);t.after(()=>models.dispose());return{models,root,file};
}
async function settled(models){await Promise.all([...models.jobs.values()].map(j=>j.promise));return(await models.list()).jobs.at(-1);}
test('downloads pinned bytes, verifies and records provenance; repeated use verifies existing files',async t=>{
 let requests=0;const{models,root}=await fixture(t,async url=>{requests++;assert.match(url,/\/resolve\/a{40}\/weights.gguf$/);return new Response(bytes);});
 await models.action('recommendedDownload',{id:'sample'});let job=await settled(models);assert.equal(job.status,'complete');assert.deepEqual(await readFile(job.paths[0].path),bytes);
 const receipt=JSON.parse(await readFile(join(job.directory,'download-receipt.json'),'utf8'));assert.equal(receipt.files[0].sha256,createHash('sha256').update(bytes).digest('hex'));
 await models.action('recommendedDownload',{id:'sample'});assert.equal((await settled(models)).status,'complete');assert.equal(requests,1);
});
test('resumes partial downloads and rejects wrong content without publishing a final file',async t=>{
 const{models,root}=await fixture(t,async(url,options)=>{assert.equal(options.headers.Range,'bytes=6-');return new Response(bytes.subarray(6),{status:206,headers:{'content-range':'bytes 6-'+(bytes.length-1)+'/'+bytes.length}});});
 await mkdir(join(root,'downloads/sample'),{recursive:true});await writeFile(join(root,'downloads/sample/weights.gguf.part'),bytes.subarray(0,6));
 await models.action('recommendedDownload',{id:'sample'});assert.equal((await settled(models)).status,'complete');
 const bad=await fixture(t,async()=>new Response(Buffer.alloc(bytes.length)));
 await bad.models.action('recommendedDownload',{id:'sample'});assert.equal((await settled(bad.models)).status,'failed');await assert.rejects(readFile(join(bad.root,'downloads/sample/weights.gguf')), {code:'ENOENT'});
});
test('refuses mutable revisions, path traversal, symlink destinations, and local-only artifacts',async t=>{
 for(const override of [{revision:'main'},{target:'../escape'},{downloadable:false}]){
  const{models}=await fixture(t,async()=>{throw Error('network must not run');},override);
  if(!override.downloadable&&'downloadable'in override)await assert.rejects(models.action('recommendedDownload',{id:'sample'}),/local/);
  else{await models.action('recommendedDownload',{id:'sample'});assert.equal((await settled(models)).status,'failed');}
 }
 const{models,root}=await fixture(t,async()=>{throw Error('network must not run');});await mkdir(join(root,'downloads/sample'),{recursive:true});await writeFile(join(root,'outside'),'private');await symlink(join(root,'outside'),join(root,'downloads/sample/weights.gguf'));
 await models.action('recommendedDownload',{id:'sample'});assert.equal((await settled(models)).status,'failed');assert.equal(await readFile(join(root,'outside'),'utf8'),'private');
});
test('disposal cancels pending network work and waits for teardown',async t=>{
 const{models}=await fixture(t,(url,{signal})=>new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});if(signal.aborted)reject(signal.reason);}));
 await models.action('recommendedDownload',{id:'sample'});await new Promise(resolve=>setImmediate(resolve));await models.dispose();assert.equal((await models.list()).jobs[0].status,'cancelled');await assert.rejects(models.action('recommended'),/unloaded/);
});
test('reuses verified sibling files via hardlink without duplicate downloads',async t=>{
 const root=await mkdtemp(join(tmpdir(),'recommended-dedup-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const shared={name:'shared.safetensors',target:'shared.safetensors',role:'textEncoderPath',repo:'owner/model',revision:'b'.repeat(40),file:'shared.safetensors',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),downloadable:true};
 const catalog=join(root,'catalog.json');await writeFile(catalog,JSON.stringify({models:[{id:'first',files:[shared]},{id:'second',files:[shared]}]}));
 let requests=0;
 const models=new RecommendedModels(pathToFileURL(catalog),join(root,'downloads'),async()=>{requests++;return new Response(bytes);});
 t.after(()=>models.dispose());
 await models.action('recommendedDownload',{id:'first'});
 const first=await settled(models);assert.equal(first.status,'complete');
 await models.action('recommendedDownload',{id:'second'});
 const second=await settled(models);assert.equal(second.status,'complete');
 assert.equal(requests,1);
 const s1=await lstat(first.paths[0].path),s2=await lstat(second.paths[0].path);
 assert.equal(s2.isSymbolicLink(),false);assert.equal(s1.ino,s2.ino);
});
test('parallel ranged chunk download and resume from legacy .part verifies sha256',async t=>{
 const root=await mkdtemp(join(tmpdir(),'recommended-parallel-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const payload=Buffer.alloc(1024,0x41);for(let i=0;i<payload.length;i++)payload[i]=(i*31+7)&0xff;
 const file={name:'chunked.bin',target:'chunked.bin',role:'modelPath',repo:'owner/model',revision:'c'.repeat(40),file:'chunked.bin',size:payload.length,sha256:createHash('sha256').update(payload).digest('hex'),downloadable:true};
 const catalog=join(root,'catalog.json');await writeFile(catalog,JSON.stringify({models:[{id:'p',files:[file]}]}));
 // Pre-seed legacy single-stream prefix (first 200 bytes)
 await mkdir(join(root,'downloads/p'),{recursive:true});
 await writeFile(join(root,'downloads/p/chunked.bin.part'),payload.subarray(0,200));
 const ranges=[];
 const models=new RecommendedModels(pathToFileURL(catalog),join(root,'downloads'),async(_url,opts)=>{
  const m=/^bytes=(\d+)-(\d+)$/.exec(opts.headers?.Range||'');assert.ok(m,'expected byte range');
  const start=Number(m[1]),end=Number(m[2]);ranges.push([start,end]);
  return new Response(payload.subarray(start,end+1),{status:206,headers:{'content-range':`bytes ${start}-${end}/${payload.length}`}});
 },{parallelChunks:true,parallelMinBytes:128,chunkSize:256,concurrency:4});
 t.after(()=>models.dispose());
 await models.action('recommendedDownload',{id:'p'});
 const job=await settled(models);
 assert.equal(job.status,'complete');
 assert.ok(ranges.length>=3);
 assert.equal(ranges[0][0],200,'resumes from legacy .part prefix');
 assert.deepEqual(await readFile(job.paths[0].path),payload);
});
test('VideoRuntime readiness(ltx) reports missing paths honestly and validates autoSetup presets',async t=>{
 const {VideoRuntime}=await import('../lib/runtime.js');
 const root=await mkdtemp(join(tmpdir(),'video-readiness-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const rt=new VideoRuntime({},root);await rt.init();t.after(()=>rt.dispose());
 const r0=await rt.readiness('ltx');
 assert.equal(r0.configured,false);assert.equal(r0.hqConfigured,false);assert.ok(r0.missing.includes('standard.modelPath'));
 await assert.rejects(()=>rt.autoSetup({preset:'invalid'}),/valid Auto-Setup preset/);
 await assert.rejects(()=>rt.autoSetup({preset:'ltx',modelsDir:'relative/path'}),/absolute path/);
});
