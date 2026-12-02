import { build } from 'esbuild';
import { readdir, mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mimeOf } from '../src/static.mjs';
import { packageBrowserHelper } from './package-browser-helper.mjs';
import { packageLocalSetup } from './package-local-setup.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const web=resolve(root,'web');
const output=resolve(root,'dist');
const files=await readdir(web,{recursive:true,withFileTypes:true});
const assets={};
for (const file of files) {
  if (!file.isFile() || !mimeOf(file.name)) continue;
  const path=resolve(file.parentPath,file.name);
  const key=path.slice(web.length).replaceAll('\\','/');
  assets[key]=(await readFile(path)).toString('base64');
}
if (!assets['/index.html']) throw new Error('Missing web/index.html');
assets['/browser-helper.zip']=(await packageBrowserHelper()).toString('base64');
assets['/local-crawl4ai.zip']=(await packageLocalSetup()).toString('base64');
await mkdir(resolve(output,'server'),{recursive:true});
await build({
  entryPoints:[resolve(root,'src/worker.mjs')], bundle:true, outfile:resolve(output,'server/index.js'),
  format:'esm', platform:'browser', target:'es2022', minify:true, legalComments:'inline',
  plugins:[{name:'static-files',setup(api) {
    api.onResolve({filter:/^promptspace-static$/},()=>({path:'files',namespace:'static-files'}));
    api.onLoad({filter:/./,namespace:'static-files'},()=>({contents:'export default '+JSON.stringify(assets),loader:'js'}));
  }}]
});
const manifest=resolve(root,'.openai/hosting.json');
try {
  await mkdir(resolve(output,'.openai'),{recursive:true});
  await copyFile(manifest,resolve(output,'.openai/hosting.json'));
} catch (error) { if (error.code !== 'ENOENT') throw error; }
console.log('Worker assembled with '+Object.keys(assets).length+' static resources.');
