const ORIGIN="https://api.github.com";
const OWNER=/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME=/^[A-Za-z0-9_.-]{1,100}$/;
const MAX_RESPONSE=24*1024*1024;
export function repositoryParts(repository){
  if(typeof repository!=="string")throw new TypeError("Repository must be owner/name.");
  const parts=repository.split("/");
  if(parts.length!==2||!OWNER.test(parts[0])||!NAME.test(parts[1])||[".",".."].includes(parts[1]))throw new TypeError("Repository must be a GitHub owner/name without a URL or extra path.");
  return parts.map(encodeURIComponent);
}
async function boundedJson(response){
  const declared=Number(response.headers.get("content-length"));
  if(declared>MAX_RESPONSE)throw new RangeError("GitHub response exceeded 24 MiB.");
  if(!response.body)throw new TypeError("GitHub response had no body.");
  const reader=response.body.getReader(),parts=[];let total=0;
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>MAX_RESPONSE){await reader.cancel();throw new RangeError("GitHub response exceeded 24 MiB.");}
      parts.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{throw new TypeError("GitHub returned invalid JSON.");}
}
function minimal(item,type){
  return {number:item.number,title:item.title,state:item.state,updated_at:item.updated_at,
    labels:Array.isArray(item.labels)?item.labels.map(l=>typeof l==="string"?l:l?.name):null,
    assignees:Array.isArray(item.assignees)?item.assignees.map(a=>typeof a==="string"?a:a?.login):null,
    ...(type==="pulls"?{draft:typeof item.draft==="boolean"?item.draft:null}:{})};
}
export async function fetchGitHubSnapshot(repository,{pages=2,token,fetchImpl=globalThis.fetch,now=new Date()}={}){
  if(!Number.isSafeInteger(pages)||pages<1||pages>5)throw new RangeError("Pages must be a whole number from 1 through 5.");
  const [owner,name]=repositoryParts(repository);
  const headers={"Accept":"application/vnd.github+json","User-Agent":"maintainer-toolkit-cli","X-GitHub-Api-Version":"2026-03-10"};
  if(token)headers.Authorization="Bearer "+token;
  async function get(type,page){
    const url=new URL(ORIGIN+"/repos/"+owner+"/"+name+"/"+type);
    url.search=new URLSearchParams({state:"open",sort:"updated",direction:"asc",per_page:"100",page:String(page)});
    const response=await fetchImpl(url,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!response.ok){
      if(response.status===403||response.status===429)throw new Error("GitHub denied or rate-limited the request (HTTP "+response.status+"). Wait and retry, or check read-only access.");
      if(response.status===404)throw new Error("Repository not found or not accessible.");
      throw new Error("GitHub request failed (HTTP "+response.status+").");
    }
    const data=await boundedJson(response);
    if(!Array.isArray(data))throw new TypeError("Expected an array from GitHub.");
    const next=/(?:^|,)\s*<[^>]+>\s*;\s*rel="next"/i.test(response.headers.get("link")||"");
    return {data,next};
  }
  async function list(type){
    const values=[];
    let next=false;
    for(let page=1;page<=pages;page++){
      const result=await get(type,page);
      for(const item of result.data){
        if(!item||typeof item!=="object")throw new TypeError("Invalid GitHub list item.");
        if(type==="issues"&&item.pull_request)continue;
        values.push(minimal(item,type));
      }
      next=result.next;
      if(!next)break;
    }
    return {values,truncated:next};
  }
  // Sequential bounded GET requests; do not follow pagination URLs or redirects.
  const issues=await list("issues");
  const pullRequests=await list("pulls");
  return {repository,asOf:now.toISOString(),issues:issues.values,pullRequests:pullRequests.values,truncated:issues.truncated||pullRequests.truncated};
}
