#!/usr/bin/env node
import { parseArgs } from "node:util";
import { auditPaths, CHECK_IDS, cleanText, renderReport, triageSnapshot } from "../src/core.mjs";
import { scanLocal, readSnapshot } from "../src/files.mjs";
import { fetchGitHubSnapshot } from "../src/github.mjs";

const HELP=[
  "Maintainer Toolkit — read-only repository checks and triage",
  "",
  "Usage:",
  "  maintainer-toolkit audit [directory] [--format text|markdown|json]",
  "                          [--require readme,license,tests] [--max-entries 20000]",
  "  maintainer-toolkit triage --snapshot snapshot.json [--as-of 2026-12-29]",
  "  maintainer-toolkit triage --repo owner/name [--pages 2]",
  "                          [--stale-days 30] [--format text|markdown|json]",
  "",
  "Audit check IDs: "+CHECK_IDS.join(", "),
  "Local audit and snapshot modes do not contact the internet.",
  "Live triage uses bounded GitHub API GET requests; GITHUB_TOKEN is optional.",
  "Exit status: 0 report generated; 1 required audit check missing; 2 invalid input or request failure.",
  "Reports contain observations and proposed next steps, not a compliance or popularity score."
].join("\n");
function int(value,name,min,max){
  if(typeof value!=="string"||!/^\d+$/.test(value))throw new TypeError(name+" must be a whole number.");
  const result=Number(value);
  if(!Number.isSafeInteger(result)||result<min||result>max)throw new RangeError(name+" must be in "+min+".."+max+".");
  return result;
}
async function main(argv){
  const [command,...args]=argv;
  if(!command||command==="--help"||command==="-h"){console.log(HELP);return;}
  if(command==="--version"){console.log("0.1.0");return;}
  if(!["audit","triage"].includes(command))throw new TypeError("Unknown command. See --help.");
  const general={format:{type:"string",default:"text"},help:{type:"boolean",short:"h"}};
  const options=command==="audit"?{...general,require:{type:"string"},"max-entries":{type:"string",default:"20000"}}:
    {...general,repo:{type:"string"},snapshot:{type:"string"},pages:{type:"string"},"stale-days":{type:"string",default:"30"},"as-of":{type:"string"}};
  const {values,positionals}=parseArgs({args,options,strict:true,allowPositionals:command==="audit"});
  if(values.help){console.log(HELP);return;}
  if(!["text","markdown","json"].includes(values.format))throw new TypeError("Invalid --format. Use text, markdown, or json.");
  let report;
  if(command==="audit"){
    if(positionals.length>1)throw new TypeError("Provide at most one directory.");
    const required=values.require?values.require.split(",").map(v=>v.trim()).filter(Boolean):[];
    if(values.require!==undefined&&!required.length)throw new TypeError("--require needs at least one check ID.");
    for(const id of required)if(!CHECK_IDS.includes(id))throw new TypeError("Unknown required check: "+id+". Available: "+CHECK_IDS.join(", "));
    const scan=await scanLocal(positionals[0]||".",{maxEntries:int(values["max-entries"],"--max-entries",1,100000)});
    report=auditPaths(scan.paths,scan);
    console.log(renderReport(report,values.format).trimEnd());
    if(required.some(id=>report.checks.find(check=>check.id===id)?.status!=="present"))process.exitCode=1;
    return;
  }
  if(Boolean(values.repo)===Boolean(values.snapshot))throw new TypeError("Choose exactly one of --repo or --snapshot.");
  if(values.snapshot&&values.pages!==undefined)throw new TypeError("--pages applies to --repo only.");
  const snapshot=values.snapshot?await readSnapshot(values.snapshot):await fetchGitHubSnapshot(values.repo,{pages:int(values.pages??"2","--pages",1,5),token:process.env.GITHUB_TOKEN});
  report=triageSnapshot(snapshot,{staleDays:int(values["stale-days"],"--stale-days",1,3650),asOf:values["as-of"]});
  console.log(renderReport(report,values.format).trimEnd());
}
try{await main(process.argv.slice(2));}
catch(error){
  let message=cleanText(error?.message||"Unknown error.");
  if(process.env.GITHUB_TOKEN)message=message.replaceAll(process.env.GITHUB_TOKEN,"[redacted]");
  console.error("maintainer-toolkit: "+message);
  process.exitCode=2;
}
