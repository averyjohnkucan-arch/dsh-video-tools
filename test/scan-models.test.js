import test from 'node:test';
import assert from 'node:assert/strict';
import {link, mkdir, mkdtemp, open, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {matchFile, modelFiles} from '../lib/model-files.mjs';
import {scanModels} from '../lib/scan-models.js';

test('recursive video scan recognizes a complete distilled profile and keeps HQ separate', async t => {
  const root = await mkdtemp(join(tmpdir(),'video-discovery-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const modelRoot = join(root,'Models');
  const {models} = JSON.parse(await readFile(new URL('../lib/recommended-models.json', import.meta.url)));
  const standard = models.find(model=>model.id==='standard');
  const hq = models.find(model=>model.id==='HQ');
  for (const file of [...standard.files, hq.files.find(f=>f.role==='modelPath')]) {
    const inside = !file.name.includes('-dev-');
    const dir = inside ? join(modelRoot,file.role,'BF16') : join(root,'not-selected');
    await mkdir(dir,{recursive:true});
    const handle = await open(join(dir,file.name),'w');
    await handle.truncate(file.size);
    await handle.close();
    if (!inside) await symlink(join(dir,file.name),join(modelRoot,file.name));
  }
  const {profiles,warnings} = await scanModels(modelRoot);
  assert.equal(profiles.find(p=>p.id==='standard').issues.length,0);
  assert.equal(profiles.find(p=>p.id==='HQ').issues.length,1);
  assert.ok(warnings[0].includes('outside the selected folder'));
});

test('hardlinked shared weights across standard and HQ resolve with zero issues', async t => {
  const root = await mkdtemp(join(tmpdir(),'video-hardlink-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const stdDir = join(root,'standard');
  const hqDir = join(root,'HQ');
  await mkdir(stdDir,{recursive:true});
  await mkdir(hqDir,{recursive:true});
  const shared = join(stdDir,'shared-vae.safetensors');
  await writeFile(shared, Buffer.alloc(128, 7));
  await link(shared, join(hqDir,'shared-vae.safetensors'));
  const {files} = await modelFiles(root, new Set(['shared-vae.safetensors']));
  const stdMatch = matchFile(files, {name:'shared-vae.safetensors', size:128, target:'shared-vae.safetensors'}, {preferDir: stdDir});
  const hqMatch = matchFile(files, {name:'shared-vae.safetensors', size:128, target:'shared-vae.safetensors'}, {preferDir: hqDir});
  const defaultMatch = matchFile(files, {name:'shared-vae.safetensors', size:128});
  assert.equal(stdMatch.path, join(stdDir,'shared-vae.safetensors'));
  assert.equal(hqMatch.path, join(hqDir,'shared-vae.safetensors'));
  assert.ok(defaultMatch.path && !defaultMatch.issue);
});

test('distinct copies resolve when preferDir matches and still flag ambiguity in unrelated folders', async t => {
  const root = await mkdtemp(join(tmpdir(),'video-dup-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const stdDir = join(root,'standard');
  const hqDir = join(root,'HQ');
  const otherA = join(root,'copy-a');
  const otherB = join(root,'copy-b');
  await Promise.all([stdDir, hqDir, otherA, otherB].map(d => mkdir(d,{recursive:true})));
  await writeFile(join(stdDir,'model.safetensors'), Buffer.alloc(64, 1));
  await writeFile(join(hqDir,'model.safetensors'), Buffer.alloc(64, 2));
  const {files: setFiles} = await modelFiles(root, new Set(['model.safetensors']));
  const preferred = matchFile(setFiles, {name:'model.safetensors', size:64, target:'model.safetensors'}, {preferDir: stdDir});
  assert.equal(preferred.path, join(stdDir,'model.safetensors'));
  const ambiguous = matchFile(setFiles, {name:'model.safetensors', size:64});
  assert.equal(ambiguous.issue, 'model.safetensors (multiple exact-size candidates)');
  await writeFile(join(otherA,'dup.safetensors'), Buffer.alloc(64, 3));
  await writeFile(join(otherB,'dup.safetensors'), Buffer.alloc(64, 4));
  const {files: dupFiles} = await modelFiles(root, new Set(['dup.safetensors']));
  const unresolved = matchFile(dupFiles, {name:'dup.safetensors', size:64, target:'dup.safetensors'}, {preferDir: stdDir});
  assert.equal(unresolved.issue, 'dup.safetensors (multiple exact-size candidates)');
});
