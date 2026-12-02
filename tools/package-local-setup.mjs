import { makeClientZip } from './package-browser-helper.mjs';

export function packageLocalSetup() {
  const files = ['Start-PromptSpace.cmd','Setup-PromptSpace.ps1','requirements.txt','server.py'];
  return makeClientZip(files.map(file=>[file,new URL('../services/crawl4ai/'+file,import.meta.url)]));
}
