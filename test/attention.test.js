import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,validate} from '../lib/config.js';
import {request,command} from '../lib/request.js';
test('video runtime disables the attention path that produces blank frames with BF16 companions',()=>{
 const cfg=defaults();
 for(const [name,profile] of Object.entries(cfg.models))profile.modelPath='/models/'+name+'.gguf';
 for(const tags of [[],['HQ']]){
  const cmd=command('/bin/sd',request({prompt:'a red ball',tags},cfg),cfg,'/out.webm','CUDA0');
  const at=cmd.args.indexOf('--flash-attn');assert.ok(at>=0);assert.equal(cmd.args[at+1],'off');
 }
});
test('advanced attention override is validated rather than silently accepted',()=>{
 const cfg=defaults();cfg.flashAttention='invalid';assert.throws(()=>validate(cfg),/attention/i);
});

test('fresh installs have no runtime or model bindings, and saved bindings survive validation',()=>{
 const cfg=defaults();assert.equal(cfg.backend,'comfy');
 for(const key of ['ffmpegExecutable','ffprobeExecutable','comfySource','comfyPython'])assert.equal(cfg[key],'');
 for(const profile of Object.values(cfg.models)){
  for(const key of ['modelPath','textEncoderPath','videoVaePath','audioVaePath'])assert.equal(profile[key],'');
 }
 assert.throws(()=>request({prompt:'test'},cfg),/Connect the standard model/);
 cfg.models.standard.modelPath='/models/my-ltx.gguf';
 assert.equal(validate(cfg).models.standard.modelPath,cfg.models.standard.modelPath);
 assert.throws(()=>validate({...cfg,backend:'unknown'}),/backend/);
});
