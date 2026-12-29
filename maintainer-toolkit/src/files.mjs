import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
const SKIP=new Set([".git","node_modules",".next","dist","build","out","coverage",".venv","venv","vendor","__pycache__"]);
export const MAX_SNAPSHOT_BYTES=10*1024*1024;

export async function scanLocal(directory,{maxEntries=20000,maxDepth=32}={}){
  if(!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>100000)throw new RangeError("maxEntries must be in 1..100000.");
  const root=resolve(directory);
  if(!(await lstat(root)).isDirectory())throw new TypeError("Audit path must be a directory, not a symbolic link or file.");
  const files=[];
  let entryCount=0,truncated=false;
  async function visit(current,relative,depth){
    if(depth>maxDepth){truncated=true;return;}
    const entries=await readdir(current,{withFileTypes:true});
    entries.sort((a,b)=>a.name.localeCompare(b.name));
    for(const item of entries){
      if(entryCount>=maxEntries){truncated=true;return;}
      entryCount++;
      if(item.isSymbolicLink())continue;
      const rel=relative?relative+"/"+item.name:item.name;
      if(item.isDirectory()){
        if(!SKIP.has(item.name.toLowerCase()))await visit(join(current,item.name),rel,depth+1);
      }else if(item.isFile())files.push(rel);
    }
  }
  await visit(root,"",0);
  return {paths:files,repository:basename(root)||root,truncated,scannedEntries:entryCount};
}
export async function readSnapshot(path){
  const info=await lstat(path);
  if(!info.isFile())throw new TypeError("Snapshot must be a regular file, not a symlink or directory.");
  if(info.size>MAX_SNAPSHOT_BYTES)throw new RangeError("Snapshot exceeds 10 MiB.");
  const raw=await readFile(path);
  if(raw.byteLength>MAX_SNAPSHOT_BYTES)throw new RangeError("Snapshot exceeds 10 MiB.");
  try{return JSON.parse(raw.toString("utf8"));}catch{throw new TypeError("Snapshot is not valid JSON.");}
}
