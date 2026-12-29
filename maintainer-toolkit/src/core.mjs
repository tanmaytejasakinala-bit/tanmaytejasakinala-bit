const CHECKS = [
  {id:"readme", title:"Project README", names:["readme.md","readme.rst","readme.txt","readme"], action:"Explain what the project does, installation, and a minimal working example."},
  {id:"license", title:"License file", names:["license","license.md","license.txt","licence","copying"], action:"Confirm ownership and choose an appropriate license before authorizing reuse."},
  {id:"contributing", title:"Contribution guide", names:["contributing","contributing.md",".github/contributing.md","docs/contributing.md"], action:"Document setup, tests, bug reporting and pull-request expectations."},
  {id:"security", title:"Security policy", names:["security.md",".github/security.md","docs/security.md"], action:"Explain how to report vulnerabilities privately and which versions receive support."},
  {id:"ci", title:"Automation workflow", prefix:".github/workflows/", extensions:[".yml",".yaml"], action:"Run real build and test checks on pull requests."},
  {id:"tests", title:"Test files", testPath:true, action:"Add regression tests for meaningful behavior and run them through CI."},
  {id:"issue-template", title:"Issue template", names:[".github/issue_template.md","issue_template.md"], prefix:".github/issue_template/", extensions:[".md",".yml",".yaml"], action:"Provide a structured bug-report form asking for reproducible evidence."},
  {id:"pr-template", title:"Pull-request template", names:[".github/pull_request_template.md","pull_request_template.md","docs/pull_request_template.md"], prefix:".github/pull_request_template/", extensions:[".md"], action:"Ask contributors for problem, scope, verification and limitations."},
  {id:"changelog", title:"Change or release notes", names:["changelog","changelog.md","changes.md","release_notes.md","docs/changelog.md"], action:"Document user-visible changes and known limitations in releases."}
];
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
export const cleanText = value => String(value ?? "").replace(CONTROL," ").replace(/\s+/g," ").trim();
const normalizePath = value => String(value).replaceAll("\\","/").replace(/^\.\/+/,"");
export const CHECK_IDS = Object.freeze(CHECKS.map(check=>check.id));

export function auditPaths(paths, metadata={}) {
  if (!Array.isArray(paths) || paths.some(path=>typeof path!=="string")) throw new TypeError("Expected an array of relative file paths.");
  const map=new Map();
  for(const raw of paths){
    const path=normalizePath(raw);
    if(!path||path.startsWith("/")||path.split("/").includes("..")) continue;
    const key=path.toLowerCase();
    if(!map.has(key)) map.set(key,path);
  }
  const entries=[...map.entries()].sort(([a],[b])=>a.localeCompare(b));
  const checks=CHECKS.map(check=>{
    const evidence=entries.filter(([key])=>{
      if(check.names?.includes(key)) return true;
      if(check.prefix&&key.startsWith(check.prefix)&&check.extensions?.some(ext=>key.endsWith(ext))) return true;
      if(check.testPath){
        return /(?:^|\/)(?:tests?|__tests__|specs?)\/[^/]+\.(?:[cm]?[jt]sx?|py|go|rs|java|rb|php|cs|sh)$/i.test(key)
        || /(?:^|\/)(?:test_[^/]+\.py|[^/]+(?:\.test|\.spec|_test)\.(?:[cm]?[jt]sx?|py|go|rs|java|rb|php|cs|sh))$/i.test(key);
      }
      return false;
    }).map(([,path])=>cleanText(path));
    return {id:check.id,title:check.title,status:evidence.length?"present":metadata.truncated?"not-observed":"missing",evidence:evidence.slice(0,5),...(evidence.length>5?{additionalMatches:evidence.length-5}:{}),recommendation:evidence.length?null:check.action};
  });
  return {kind:"audit",repository:cleanText(metadata.repository||"local repository"),scannedFiles:entries.length,truncated:Boolean(metadata.truncated),checks,limitations:["File presence is evidence only. It does not establish test quality, security, licensing rights, or ecosystem adoption.","This is a conventional GitHub-oriented checklist, not a compliance score."]};
}
export function parseDate(value,field="date"){
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) throw new TypeError(field+" must be an ISO date or ISO timestamp.");
  const [year,month,day]=value.slice(0,10).split("-").map(Number);
  const probe=new Date(0);
  probe.setUTCFullYear(year,month-1,day);
  probe.setUTCHours(0,0,0,0);
  if(probe.getUTCFullYear()!==year||probe.getUTCMonth()!==month-1||probe.getUTCDate()!==day) throw new TypeError(field+" must be a real calendar date.");
  const ms=Date.parse(value.length===10?value+"T00:00:00Z":value);
  if(!Number.isFinite(ms)) throw new TypeError(field+" is invalid.");
  return ms;
}
function labelsFor(item){
  if(!Array.isArray(item.labels)) return null;
  return [...new Set(item.labels.map(label=>cleanText(typeof label==="string"?label:label?.name)).filter(Boolean))];
}
function assigneesFor(item){
  if(!Array.isArray(item.assignees)) return null;
  return item.assignees.map(value=>cleanText(typeof value==="string"?value:value?.login)).filter(Boolean);
}
export function triageSnapshot(snapshot,options={}){
  if(!snapshot||!Array.isArray(snapshot.issues)||!Array.isArray(snapshot.pullRequests)) throw new TypeError("Snapshot must contain issues and pullRequests arrays.");
  if(snapshot.issues.length+snapshot.pullRequests.length>5000) throw new RangeError("Snapshot limit is 5,000 combined items.");
  const staleDays=options.staleDays??30;
  if(!Number.isSafeInteger(staleDays)||staleDays<1||staleDays>3650) throw new RangeError("staleDays must be a whole number from 1 through 3650.");
  const now=parseDate(options.asOf??snapshot.asOf,"asOf");
  const seen=new Set(),items=[];
  for(const [type,source] of [["issue",snapshot.issues],["pull-request",snapshot.pullRequests]]){
    for(const item of source){
      if(!item||!Number.isSafeInteger(item.number)||item.number<1||typeof item.title!=="string"||!item.title.trim()) throw new TypeError("Every item must have a positive integer number and nonblank title.");
      if(item.state!=null&&!["open","closed"].includes(item.state)) throw new TypeError("Invalid item state.");
      if(item.state==="closed") continue;
      if(seen.has(item.number)) throw new TypeError("Duplicate open item number #"+item.number+".");
      seen.add(item.number);
      const updated=parseDate(item.updated_at,"updated_at"),ageDays=Math.max(0,Math.floor((now-updated)/86400000));
      const labels=labelsFor(item),assignees=assigneesFor(item);
      const draft=type==="pull-request"&&typeof item.draft==="boolean"?item.draft:null;
      const signals=[];
      if(updated>now)signals.push("updated-after-snapshot");
      if(ageDays>=staleDays)signals.push("inactive");
      if(labels?.length===0)signals.push("unlabelled");
      if(type==="issue"&&assignees?.length===0)signals.push("unassigned");
      if(draft===true)signals.push("draft");
      if(type==="pull-request"&&draft===false&&ageDays>=staleDays)signals.push("check-review-status");
      items.push({number:item.number,type,title:cleanText(item.title).slice(0,512),updatedAt:new Date(updated).toISOString(),ageDays,labels,assignees,draft,signals});
    }
  }
  items.sort((a,b)=>Number(b.signals.includes("inactive"))-Number(a.signals.includes("inactive"))||b.ageDays-a.ageDays||a.number-b.number);
  return {kind:"triage",repository:cleanText(snapshot.repository||"provided snapshot"),asOf:new Date(now).toISOString(),staleDays,truncated:Boolean(snapshot.truncated),counts:{issues:items.filter(i=>i.type==="issue").length,pullRequests:items.filter(i=>i.type==="pull-request").length,inactive:items.filter(i=>i.signals.includes("inactive")).length,unlabelled:items.filter(i=>i.signals.includes("unlabelled")).length,unassignedIssues:items.filter(i=>i.signals.includes("unassigned")).length,drafts:items.filter(i=>i.draft===true).length},items,limitations:["Inactivity means time since last reported update, not abandonment or low quality.","Review status, mergeability, urgency, and security severity are not inferred. Human maintainers decide next actions.","Missing labels or assignees are signals only; some projects deliberately leave them unset.","A truncated snapshot lists only the retrieved items."]};
}
const md=value=>cleanText(value).replace(/([\\\x60*_{}\[\]()#+.!|>])/g,"\\$1").replace(/</g,"&lt;").replace(/@/g,"@\u200b");
export function renderReport(report,format="text"){
  if(format==="json")return JSON.stringify(report,null,2)+"\n";
  if(!["text","markdown"].includes(format))throw new RangeError("Format must be text, markdown, or json.");
  const markdown=format==="markdown";
  const lines=[(markdown?"# "+md(report.repository):cleanText(report.repository))+" — maintainer "+report.kind];
  if(report.truncated)lines.push("","WARNING: partial data; absent items may not have been scanned.");
  if(report.kind==="audit"){
    lines.push("","Files scanned: "+report.scannedFiles,"");
    for(const check of report.checks){
      lines.push("- "+check.status.toUpperCase()+": "+(markdown?md(check.title):check.title)+" ("+check.id+")");
      if(check.evidence.length)lines.push("  Evidence: "+check.evidence.map(v=>markdown?md(v):v).join(", "));
      if(check.recommendation)lines.push("  Next: "+check.recommendation);
    }
  } else if(report.kind==="triage"){
    lines.push("","Snapshot: "+report.asOf+" | inactivity threshold: "+report.staleDays+" days");
    lines.push("Open issues: "+report.counts.issues+"; open PRs: "+report.counts.pullRequests+"; inactive: "+report.counts.inactive,"");
    for(const item of report.items){
      lines.push("- "+(item.type==="issue"?"Issue":"PR")+" #"+item.number+": "+(markdown?md(item.title):cleanText(item.title))+" — "+item.ageDays+"d since update; "+(item.signals.join(", ")||"no tracked signals"));
    }
    if(!report.items.length)lines.push("No open items in the snapshot.");
  }else throw new TypeError("Unknown report kind.");
  lines.push("",markdown?"## Limitations":"Limitations",...report.limitations.map(limit=>"- "+limit));
  return lines.join("\n")+"\n";
}
