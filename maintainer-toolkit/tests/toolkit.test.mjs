import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { auditPaths, parseDate, triageSnapshot, renderReport, CHECK_IDS } from "../src/core.mjs";
import { scanLocal, readSnapshot } from "../src/files.mjs";
import { repositoryParts, fetchGitHubSnapshot } from "../src/github.mjs";

const asOf="2026-12-29T00:00:00Z";
const issue=(number,fields={})=>({number,title:"Issue "+number,state:"open",updated_at:"2026-11-01T00:00:00Z",labels:[],assignees:[],...fields});
const pr=(number,fields={})=>issue(number,{draft:false,...fields});
const snapshot=(issues=[],pullRequests=[],extra={})=>({repository:"example/fixture",asOf,issues,pullRequests,...extra});
const auditCheck=(report,id)=>report.checks.find(c=>c.id===id);
const temp=async run=>{
  const dir=await mkdtemp(join(tmpdir(),"maintainer-toolkit-"));
  try{await run(dir);}finally{await rm(dir,{recursive:true,force:true});}
};

test("audit recognizes conventional paths, including case differences",()=>{
  const report=auditPaths(["README.md","LICENSE","docs/CONTRIBUTING.md",".github/SECURITY.md",".github/workflows/ci.yaml","tests/core.test.mjs",".github/ISSUE_TEMPLATE/bug.yml",".github/PULL_REQUEST_TEMPLATE.md","CHANGELOG.md"]);
  assert.equal(report.checks.length,CHECK_IDS.length);
  assert.ok(report.checks.every(check=>check.status==="present"));
  assert.deepEqual(auditCheck(report,"ci").evidence,[".github/workflows/ci.yaml"]);
});
test("audit distinguishes partial scans from missing files and rejects traversal evidence",()=>{
  const report=auditPaths(["README.md","../LICENSE","/LICENSE"],{truncated:true});
  assert.equal(auditCheck(report,"license").status,"not-observed");
  assert.equal(auditCheck(report,"readme").status,"present");
  assert.ok(report.truncated);
  assert.equal(auditCheck(auditPaths([]),"readme").status,"missing");
});
test("audit does not interpret a non-workflow markdown file or arbitrary test folder as evidence",()=>{
  const report=auditPaths([".github/workflows/README.md","tests/notes.txt","vendor/docs.md"]);
  assert.equal(auditCheck(report,"ci").status,"missing");
  assert.equal(auditCheck(report,"tests").status,"missing");
  assert.equal(auditCheck(auditPaths(["test_widget.py"]),"tests").status,"present");
});
test("calendar validation rejects impossible dates",()=>{
  assert.throws(()=>parseDate("2026-02-30"),/real calendar/);
  assert.doesNotThrow(()=>parseDate("2024-02-29"));
  assert.throws(()=>parseDate("tomorrow"),/ISO/);
});
test("triage flags inactive, unlabelled and unassigned issues with stable order",()=>{
  const report=triageSnapshot(snapshot([issue(5),issue(2,{updated_at:"2026-11-01T00:00:00Z"}),issue(8,{updated_at:"2026-12-28T00:00:00Z",labels:[{name:"bug"}],assignees:[{login:"dev"}]})]));
  assert.deepEqual(report.items.map(i=>i.number),[2,5,8]);
  assert.deepEqual(report.items[0].signals,["inactive","unlabelled","unassigned"]);
  assert.equal(report.counts.inactive,2);
  assert.equal(report.counts.unassignedIssues,2);
});
test("draft PRs do not imply review readiness; unknown metadata is not treated as empty",()=>{
  const report=triageSnapshot(snapshot([issue(1,{labels:null,assignees:null})],[pr(2,{draft:true}),pr(3,{draft:false}),pr(4,{draft:null})]));
  assert.ok(!report.items[0].signals.includes("unlabelled"));
  assert.ok(!report.items.find(i=>i.number===2).signals.includes("check-review-status"));
  assert.ok(report.items.find(i=>i.number===3).signals.includes("check-review-status"));
  assert.ok(!report.items.find(i=>i.number===4).signals.includes("check-review-status"));
  assert.equal(report.counts.drafts,1);
});
test("closed items are excluded, duplicate open numbers rejected, and future timestamps are marked",()=>{
  const report=triageSnapshot(snapshot([issue(1,{state:"closed"}),issue(2,{updated_at:"2027-01-01T00:00:00Z"})]));
  assert.equal(report.items.length,1);
  assert.equal(report.items[0].ageDays,0);
  assert.ok(report.items[0].signals.includes("updated-after-snapshot"));
  assert.throws(()=>triageSnapshot(snapshot([issue(5)],[pr(5)])),/Duplicate/);
});
test("input validation rejects malformed snapshot and invalid threshold",()=>{
  assert.throws(()=>triageSnapshot({issues:[]}),/pullRequests/);
  assert.throws(()=>triageSnapshot(snapshot([issue(0)])),/positive integer/);
  assert.throws(()=>triageSnapshot(snapshot(),{staleDays:0}),/staleDays/);
});
test("markdown output sanitizes terminal control characters and potential mentions",()=>{
  const report=triageSnapshot(snapshot([issue(1,{title:"\u001b[31m <img> @somebody | [link]"})]));
  const markdown=renderReport(report,"markdown");
  assert.ok(!markdown.includes("\u001b"));
  assert.ok(!markdown.includes("<img>"));
  assert.ok(!markdown.includes("@somebody"));
  assert.ok(markdown.includes("\\|"));
  assert.equal(JSON.parse(renderReport(report,"json")).counts.issues,1);
});
test("local audit ignores dependencies and symbolic links",async()=>{
  await temp(async dir=>{
    await mkdir(join(dir,"node_modules","lib"),{recursive:true});
    await writeFile(join(dir,"node_modules","lib","LICENSE"),"not project license");
    await writeFile(join(dir,"README.md"),"example");
    await symlink(join(dir,"node_modules","lib","LICENSE"),join(dir,"LICENSE"));
    const scan=await scanLocal(dir);
    assert.deepEqual(scan.paths,["README.md"]);
    assert.equal(auditCheck(auditPaths(scan.paths),"license").status,"missing");
  });
});
test("local traversal marks limited results as partial",async()=>{
  await temp(async dir=>{
    await writeFile(join(dir,"README.md"),"x");
    await writeFile(join(dir,"LICENSE"),"x");
    const scan=await scanLocal(dir,{maxEntries:1});
    assert.equal(scan.paths.length,1);
    assert.equal(scan.truncated,true);
  });
});
test("snapshot reader rejects invalid JSON and symlinks",async()=>{
  await temp(async dir=>{
    const file=join(dir,"x.json");
    await writeFile(file,"{not json}");
    await assert.rejects(readSnapshot(file),/not valid JSON/);
    await symlink(file,join(dir,"link.json"));
    await assert.rejects(readSnapshot(join(dir,"link.json")),/regular file/);
  });
});
test("repository names reject URLs and path traversal",()=>{
  assert.deepEqual(repositoryParts("octocat/hello-world"),["octocat","hello-world"]);
  assert.throws(()=>repositoryParts("https://evil.invalid/path"),/owner\/name/);
  assert.throws(()=>repositoryParts("owner/.."),/owner\/name/);
});
test("live triage uses only fixed-host GETs, removes PR duplicates and respects pagination",async()=>{
  const calls=[];
  const fetchImpl=async(url,init)=>{
    calls.push({url:new URL(url),init});
    const p=Number(url.searchParams.get("page"));
    const isIssues=url.pathname.endsWith("/issues");
    const data=isIssues?(p===1?[issue(1),{...pr(2),pull_request:{}}]:[issue(3)]):[pr(2)];
    return new Response(JSON.stringify(data),{headers:isIssues&&p===1?{link:'<https://untrusted.invalid/next>; rel="next"'}:{}});
  };
  const result=await fetchGitHubSnapshot("octocat/example",{pages:2,fetchImpl,now:new Date(asOf),token:"synthetic-test-token"});
  assert.deepEqual(result.issues.map(i=>i.number),[1,3]);
  assert.deepEqual(result.pullRequests.map(i=>i.number),[2]);
  assert.equal(result.truncated,false);
  assert.equal(calls.length,3);
  for(const call of calls){
    assert.equal(call.url.origin,"https://api.github.com");
    assert.equal(call.init.method,"GET");
    assert.equal(call.init.redirect,"error");
    assert.equal(call.init.headers.Authorization,"Bearer synthetic-test-token");
  }
});
test("bounded pagination reports truncation without claiming complete results",async()=>{
  const fetchImpl=async()=>new Response("[]",{headers:{link:'<https://api.github.com/next>; rel="next"'}});
  const result=await fetchGitHubSnapshot("octocat/example",{pages:1,fetchImpl,now:new Date(asOf)});
  assert.equal(result.truncated,true);
});
test("rate limits are reported without echoing response bodies",async()=>{
  const fetchImpl=async()=>new Response("private response body",{status:429});
  await assert.rejects(fetchGitHubSnapshot("octocat/example",{fetchImpl}),error=>/rate-limited/.test(error.message)&&!/private response/.test(error.message));
});

const cli=fileURLToPath(new URL("../bin/maintainer-toolkit.mjs",import.meta.url));
function run(...args){return spawnSync(process.execPath,[cli,...args],{encoding:"utf8",env:{...process.env,GITHUB_TOKEN:""}});}
test("CLI audit supports JSON output and configurable required checks",async()=>{
  await temp(async dir=>{
    await writeFile(join(dir,"README.md"),"x");
    const passing=run("audit",dir,"--format","json","--require","readme");
    assert.equal(passing.status,0,passing.stderr);
    assert.equal(JSON.parse(passing.stdout).kind,"audit");
    const missing=run("audit",dir,"--require","license");
    assert.equal(missing.status,1);
    assert.equal(run("audit",dir,"--require","not-a-check").status,2);
  });
});
test("CLI snapshot mode is deterministic and rejects conflicting inputs",async()=>{
  await temp(async dir=>{
    const file=join(dir,"snapshot.json");
    await writeFile(file,JSON.stringify(snapshot([issue(1)])));
    const result=run("triage","--snapshot",file,"--format","json");
    assert.equal(result.status,0,result.stderr);
    assert.equal(JSON.parse(result.stdout).counts.issues,1);
    assert.equal(run("triage","--snapshot",file,"--repo","octocat/example").status,2);
    assert.equal(run("triage","--snapshot",file,"--pages","2").status,2);
  });
});


test("CLI help lists actual audit check IDs",()=>{
  const cli=fileURLToPath(new URL("../bin/maintainer-toolkit.mjs",import.meta.url));
  const run=spawnSync(process.execPath,[cli,"--help"],{encoding:"utf8"});
  assert.equal(run.status,0);
  assert.ok(run.stdout.includes("Audit check IDs: "+CHECK_IDS.join(", ")));
});
