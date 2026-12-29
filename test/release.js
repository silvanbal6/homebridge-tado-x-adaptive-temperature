import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const root=join(import.meta.dirname,'..');
const read=file=>readFileSync(join(root,file),'utf8');
const {version,name}=JSON.parse(read('package.json'));
const notes=v=>spawnSync(process.execPath,['.github/notes.mjs',v],{cwd:root,encoding:'utf8'});
test('the version is the same everywhere and has a list of changes',()=>{
  const lock=JSON.parse(read('package-lock.json'));
  assert.deepEqual([lock.version,lock.packages[''].version],[version,version]);
  const {status,stdout}=notes(version);
  assert.equal(status,0);
  assert.ok(stdout.trim());
  assert.doesNotMatch(stdout,/^## /m);
});
test('a version without a list of changes cannot be released',()=>{
  assert.equal(notes('0.0.0').status,1);
});
test('the release workflow uploads the file that npm makes',()=>{
  assert.ok(read('.github/workflows/release.yml').includes(`"${name}-$VERSION.tgz"`));
});
