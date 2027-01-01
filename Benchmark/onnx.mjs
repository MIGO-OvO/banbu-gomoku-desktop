// A single policy forward pass per position, without MCTS or tactical features.
import * as ort from "onnxruntime-web";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const here=fileURLToPath(new URL(".",import.meta.url));
const out=resolve(process.env.BANBU_RESULTS??here+"local");
mkdirSync(out,{recursive:true});
const bytes=readFileSync(here+"../.cache/bench/katagomo_b24c256h8tflrs.onnx");
const sha=createHash("sha256").update(bytes).digest("hex");
assert.equal(sha,"92ec1e7cf101e41c128ec8b0093f6eec893ee5fa757730edeb619e5334c8147c");
ort.env.wasm.numThreads=1;
const start=performance.now();
const session=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
const load=performance.now()-start;
const positions=JSON.parse(readFileSync(here+"positions.json","utf8"));
const letters="ABCDEFGHJKLMNOP";
const index=v=>(15-Number(v.slice(1)))*15+letters.indexOf(v[0]);
const vertex=i=>letters[i%15]+(15-Math.floor(i/15));
async function forward(p) {
  const spatial=new Float32Array(22*225), global=new Float32Array(39);
  spatial.fill(1,0,225);
  const blocked=new Set(p.forbidden.map(index));
  for (const m of p.moves) {
    const i=index(m.slice(2));
    spatial[(m[0]===p.side?225:450)+i]=1;
    blocked.add(i);
  }
  global[3]=Number(p.rule==="standard");
  global[4]=Number(p.rule==="renju");
  global[5]=global[4]*(p.side==="B"?-1:1);
  const input={ input_spatial:new ort.Tensor("float32",spatial,[1,22,15,15]), input_global:new ort.Tensor("float32",global,[1,39]) };
  const t=performance.now();
  const result=await session.run(input);
  const ms=performance.now()-t;
  const logits=result.out_policy.data.slice(0,225);
  assert.ok(logits.every(Number.isFinite));
  const top=Array.from(logits.keys()).filter(i=>!blocked.has(i)).sort((a,b)=>logits[b]-logits[a]).slice(0,5).map(vertex);
  return {pos:p.id,ms,top,hit:p.answers.length?p.answers.includes(top[0]):null};
}
const warm=await forward(positions[0]);
const cases=[];
for (const p of positions) cases.push(await forward(p));
writeFileSync(out+"/onnx.json", JSON.stringify({sha,version:ort.env.versions,load,warm,inputs:session.inputMetadata,outputs:session.outputMetadata,cases},null,2)+"\n");
await session.release();
console.log("b24 WASM policy",cases.length);
