// Examine contested answers. A certificate covers every legal first reply, then a verified VCF.
import { rolldown } from "rolldown";
import { fileURLToPath } from "node:url";
import { existsSync,readFileSync,writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { Board,coordinates } from "../../vcf-generator/lib/board.mjs";
import { solve } from "../../vcf-generator/lib/solve.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const out=resolve(process.env.BANBU_RESULTS??root+"local/cross");
const bundle=await rolldown({input:root+"rules-entry.ts"});
const {output}=await bundle.generate({format:"esm"});
const {emptyBoard,otherPlayer,isLegalMove,isWinningMove,verifyVcfProof}=
  await import("data:text/javascript;base64,"+Buffer.from(output[0].code).toString("base64"));
await bundle.close();
const read=file=>JSON.parse(readFileSync(file,"utf8"));
const cases=new Map([...read(root+"positions.json"),...read(root+"challenge.json")].map(p=>[p.id,p]));
const ABC="ABCDEFGHJKLMNOP";
const pt=v=>({row:15-Number(v.slice(1)),col:ABC.indexOf(v[0])});
const id=p=>ABC[p.col]+(15-p.row);
const all=Array.from({length:225},(_,i)=>({row:i/15|0,col:i%15}));
function chain(seq,who,i=0) {
  const p={move:pt(seq[i]),player:who,kind:i%2?"defense":"attack",children:[]};
  if(i+1===seq.length) p.terminal=seq.length===1 && seq.five?"five":"unanswerable-four";
  else p.children.push(chain(seq,otherPlayer(who),i+1));
  return p;
}
function certificate(p,move,saved) {
  const who=p.side==="W"?"white":"black",opp=otherPlayer(who);
  const b=emptyBoard(),rule=p.rule;
  for(const m of p.moves) {
    const q=pt(m.slice(2));
    b[q.row][q.col]=m[0]==="W"?"white":"black";
  }
  const first=pt(move);
  assert.ok(isLegalMove(b,first,who,rule));
  b[first.row][first.col]=who;
  const lines=[],replies={},start=performance.now();
  for(const q of all) {
    if(!isLegalMove(b,q,opp,rule)) continue;
    if(isWinningMove(b,q,opp,rule)) return {status:"refuted",reply:id(q)};
    b[q.row][q.col]=opp;
    const proves=seq=>seq.length===1 && isWinningMove(b,pt(seq[0]),who,rule) ||
        verifyVcfProof(b,chain(seq,who),who,rule).valid;
    let index=lines.findIndex(proves);
    if(saved) {
      assert.ok(proves(saved.lines[saved.replies[id(q)]]));
    } else if(index<0) {
      if(performance.now()-start>12000) return {status:"budget",reply:id(q)};
      const board=new Board(15,b.flat().map(c=>c==="black"?1:c==="white"?2:0));
      const result=solve(board,who==="black"?1:2,{maxDepth:9,timeMs:1500,nodeLimit:40000,
        rule:rule==="standard"?"freestyle":rule});
      if(result.status!=="win") return {status:result.status,reply:id(q)};
      const seq=[];
      for(let node=result.proof;node;node=node.replies?.[0]?.child) {
        seq.push(id(coordinates(node.at,15)));
        if(node.replies) seq.push(id(coordinates(node.replies[0].at,15)));
      }
      if(!proves(seq)) return {status:"unverified",reply:id(q)};
      index=lines.push(seq)-1;
    }
    replies[id(q)]=index;
    b[q.row][q.col]=null;
  }
  assert.ok(Object.keys(replies).length>0);
  return {status:"proved",lines,replies};
}
const file=out+"/proofs.json";
if(process.argv.includes("--check")) {
  const proofs=read(file);
  for(const r of proofs.filter(x=>x.status==="proved"))
    assert.equal(certificate(cases.get(r.pos),r.move,r).status,"proved");
  console.log("Verified",proofs.filter(r=>r.status==="proved").length,"certificates");
} else {
  const trials=read(out+"/contested.json");
  const results=existsSync(file)?read(file):[];
  for(const [pos,move] of trials) {
    if(results.some(r=>r.pos===pos && r.move===move)) continue;
    const r=certificate(cases.get(pos),move);
    console.log(pos,move,r.status,Object.keys(r.replies??{}).length);
    results.push({pos,move,...r});
    writeFileSync(file,JSON.stringify(results)+"\n");
  }
}
