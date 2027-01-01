// Load the project's TypeScript rules with the bundler already installed by Vite.
import { rolldown } from "rolldown";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { Board, coordinates } from "../vcf-generator/lib/board.mjs";
import { solve } from "../vcf-generator/lib/solve.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const bundle = await rolldown({ input: here + "rules-entry.ts" });
const { output } = await bundle.generate({ format:"esm" });
const { buildSolutionLine, emptyBoard, otherPlayer, isLegalMove, isWinningMove, winningLinesAt, forbiddenPoints, verifyVcfProof, searchVct, verifyVctProof } =
  await import("data:text/javascript;base64," + Buffer.from(output[0].code).toString("base64"));
await bundle.close();

const letters = "ABCDEFGHJKLMNOP";
const point = v => ({ col: letters.indexOf(v[0]), row: 15 - Number(v.slice(1)) });
const vertex = p => letters[p.col] + (15 - p.row);
const color = s => s === "B" ? "black" : "white";
const all = Array.from({length:225}, (_,i)=>({row:i/15|0,col:i%15}));
const parse = s => (s.match(/[A-O]\d+/g) ?? []).map(v => letters[v.charCodeAt(0)-65] + v.slice(1));
const place = (b,v,side) => {
  const {row,col} = point(v);
  assert.equal(b[row]?.[col],null);
  b[row][col]=side;
};
function build(moves) {
  const b = emptyBoard();
  for (const m of moves) place(b,m.slice(2),color(m[0]));
  return b;
}
function judge({ moves, rule, side, v }) {
  const board = build(moves), p = point(v), who = color(side);
  if (!isLegalMove(board,p,who,rule)) return "illegal";
  if (isWinningMove(board,p,who,rule)) return "win";
  return moves.length === 224 ? "draw" : "ok";
}
function signature(b) {
  const syms = [];
  for (let flip=0;flip<2;flip++) {
    for (let turn=0;turn<4;turn++) {
      syms.push(b.flat().map(x=>x?.[0]??".").join(""));
      b = b.map((r,i)=>r.map((_,j)=>b[14-j][i]));
    }
    b = b.map(row=>row.slice().reverse());
  }
  return syms.sort()[0];
}
function vcfProof(seq, who, i=0) {
  const node = { move:point(seq[i]), player:who, kind:i%2?"defense":"attack", children:[] };
  if (i+1 === seq.length) node.terminal="unanswerable-four";
  else node.children.push(vcfProof(seq,otherPlayer(who),i+1));
  return node;
}
function alternatives(p) {
  const b=build(p.moves), who=color(p.side), a=who==="black"?1:2;
  const flat=new Board(15,b.flat().map(x=>!x?0:x==="black"?1:2));
  const rule=p.rule==="standard"?"freestyle":p.rule;
  const at=q=>vertex(coordinates(q,15));
  const proofs={[p.proof[0]]:p.proof};
  for (const m of flat.forcingMoves(a,rule)) {
    if (at(m.at) in proofs) continue;
    const seq=[at(m.at)];
    if (m.wins.length===1 && flat.legal(m.wins[0],3-a,rule)) {
      const reply=m.wins[0];
      const sub=flat.withMove(m.at,a,()=>flat.withMove(reply,3-a,()=>
        solve(flat,a,{rule,maxDepth:Math.max(6,(p.proof.length+1)/2+2),timeMs:30000,nodeLimit:100000})));
      if (sub.status!=="win") continue;
      seq.push(at(reply));
      for (let node=sub.proof;node;node=node.replies?.[0]?.child) {
        seq.push(at(node.at));
        if (node.replies) seq.push(at(node.replies[0].at));
      }
    }
    // The generator proposes lines. Only the app verifier under the exact rule can accept them.
    if (verifyVcfProof(b,vcfProof(seq,who),who,p.rule).valid) proofs[seq[0]]=seq;
  }
  p.answers=Object.keys(proofs);
  p.verifiedLines=Object.values(proofs);
}
function generate() {
  const positions=[], seen=new Set();
  const records = here+"../public/records/";
  const games = readFileSync(records+readdirSync(records).find(s=>s.includes("人机大战五局.sgf")),"utf8")
    .split("(;").slice(1).map(g=>Array.from(g.matchAll(/([BW])\[([a-o])([a-o])\]/g),
      ([,s,x,y])=>s+" "+letters[x.charCodeAt(0)-97]+(112-y.charCodeAt(0))));
  const puzzles = JSON.parse(readFileSync(here+"../public/puzzles/vcf-batch-3003.json","utf8")).puzzles;
  for (const rule of ["renju","freestyle","standard"]) {
    const prefix = rule[0];
    function add(kind, moves, answers, source, difficulty, proof=[]) {
      const board=build(moves), side=moves.at(-1)[0]==="B"?"W":"B", who=color(side);
      const key=rule+side+signature(board);
      if (seen.has(key)) return false;
      if (all.some(p=>winningLinesAt(board,p,rule).length)) return false;
      assert.ok(answers.every(v=>isLegalMove(board,point(v),who,rule)));
      seen.add(key);
      const forbidden = rule==="renju" && side==="B" ? forbiddenPoints(board).map(vertex) : [];
      const n=positions.filter(p=>p.rule===rule && p.kind===kind).length+1;
      positions.push({ id:prefix+"_"+kind+n, rule, kind, side, difficulty, source, moves, answers, forbidden, proof });
      return true;
    }
    for (const [g,ply,kind] of [[1,6,"opening"],[2,11,"opening"],[3,32,"middle"],[1,43,"middle"],[5,94,"late"],[3,87,"late"]]) {
      assert.ok(add(kind,games[g-1].slice(0,ply),[],"Qi-Yixin "+g+"/"+ply,"open"));
    }
    for (const kind of ["win","defense"]) {
      for (const side of ["B","W"]) {
        const attack = kind==="win"?side:side==="B"?"W":"B";
        const black = attack==="B"?["E8","F8","G8","J8"]:["D8","H6","K9","E6","M8"];
        const white = attack==="W"?["E8","F8","G8","J8"]:["D8","H6","K9","E6"];
        const count = side==="B"?8:9;
        if (black.length<5) black.push("M8");
        const moves=Array.from({length:count},(_,i)=>i%2?"W "+white[i>>1]:"B "+black[i>>1]);
        const board=build(moves);
        const wins = player => all.filter(p=>isWinningMove(board,p,color(player),rule)).map(vertex);
        assert.deepEqual(wins(attack),["H8"]);
        if (kind==="defense") assert.equal(wins(side).length,0);
        assert.ok(add(kind,moves,["H8"],"constructed single gap","easy"));
      }
    }
    const vct=["B C3","W G8","B E12","W J8","B K5","W H7","B L11","W H9","B A5"];
    const b=build(vct);
    const result=searchVct(b,"white",{rule,maxAttackMoves:3,timeBudgetMs:15000});
    assert.equal(result.proof?.threat,"three");
    assert.ok(verifyVctProof(b,result.proof,"white",rule).valid);
    assert.ok(add("vct",vct,[vertex(result.proof.move)],"constructed double three","medium",result.principalVariation.map(vertex)));
    for (const who of ["black","white"]) for (const [lo,hi,quota] of [[3,5,3],[7,9,4],[11,99,3]]) {
      let used=0;
      for (const [i,p] of puzzles.entries()) {
        if (p.side!==who) continue;
        const black=parse(p.blackStones), white=parse(p.whiteStones);
        const line=buildSolutionLine(black.map(point),white.map(point),who,parse(p.comment??"").map(point));
        if (!line) continue;
        const seq=line.line.map(vertex);
        if (seq.length<lo || seq.length>hi || seq.length%2===0) continue;
        if (black.length-white.length!==(who==="black"?0:1)) continue;
        const moves=black.flatMap((v,j)=>white[j]?["B "+v,"W "+white[j]]:["B "+v]);
        const b=build(moves);
        if (!verifyVcfProof(b,vcfProof(seq,who),who,rule).valid) continue;
        if (add("vcf",moves,[seq[0]],"vcf-batch-3003#"+(i+1),hi<=5?"medium":"hard",seq)) used++;
        if (used===quota) break;
      }
      console.log(rule,who,lo,used);
    }
  }
  assert.equal(new Set(positions.map(p=>p.id)).size,positions.length);
  for (const p of positions) if (p.kind==="vcf") alternatives(p);
  writeFileSync(here+"positions.json","[\n"+positions.map(p=>"  "+JSON.stringify(p)).join(",\n")+"\n]\n");
  console.log(positions.length,"positions");
}

function challenge() {
  const { puzzles }=JSON.parse(readFileSync(here+"../public/puzzles/kaibao/白先胜100题_puzzle.json","utf8").replace(/^﻿/,""));
  const extra=[], seen=new Set();
  for (const [i,p] of puzzles.entries()) {
    if (p.mode!==64 || p.side!==2) continue;
    const moves=parse(p.stones).map((v,j)=>(j%2?"W ":"B ")+v);
    if (moves.length%2!==1) continue;
    const b=build(moves), key=signature(b);
    if (seen.has(key) || all.some(q=>winningLinesAt(b,q,"renju").length)) continue;
    seen.add(key);
    const r=searchVct(b,"white",{rule:"renju",maxAttackMoves:5,timeBudgetMs:5000});
    console.log(i,r.status,r.nodes,r.elapsedMs);
    if (r.status!=="win" || !r.principalVariation.some(q=>q.threat==="three") ||
        !verifyVctProof(b,r.proof,"white","renju").valid) continue;
    extra.push({ id:"challenge"+(i+1),rule:"renju",side:"W",kind:"vct",difficulty:"hard",
      source:"白先胜100题_puzzle.json#"+(i+1),moves,answers:[vertex(r.proof.move)],forbidden:[],proof:r.principalVariation.map(vertex) });
    if (extra.length===12) break;
  }
  mkdirSync(here+"local",{recursive:true});
  writeFileSync(here+"local/challenge-candidates.json",JSON.stringify(extra,null,2)+"\n");
}
function verify() {
  const positions=JSON.parse(readFileSync(here+"positions.json","utf8"));
  const challenge=JSON.parse(readFileSync(here+"challenge.json","utf8"));
  const keys=new Set();
  for (const p of [...positions,...challenge]) {
    const b=build(p.moves),who=color(p.side);
    assert.equal(p.side,p.moves.at(-1)[0]==="B"?"W":"B");
    assert.ok(!all.some(q=>winningLinesAt(b,q,p.rule).length));
    const key=p.rule+p.side+signature(b);
    assert.ok(!keys.has(key));
    keys.add(key);
    for (const v of p.answers) assert.ok(isLegalMove(b,point(v),who,p.rule));
    if (p.kind==="vcf") {
      assert.deepEqual(p.answers,p.verifiedLines.map(l=>l[0]));
      for (const seq of p.verifiedLines) assert.ok(verifyVcfProof(b,vcfProof(seq,who),who,p.rule).valid);
    }
    if (p.kind==="win" || p.kind==="defense") {
      const wins=side=>all.filter(q=>isWinningMove(b,q,side,p.rule)).map(vertex);
      assert.deepEqual(wins(p.kind==="win"?who:otherPlayer(who)),p.answers);
      if (p.kind==="defense") assert.equal(wins(who).length,0);
    }
    if (p.kind==="vct") {
      const proof=p.proof.reduceRight((next,v,i)=>({
        move:point(v),player:i%2?otherPlayer(who):who,kind:i%2?"defense":"attack",
        children:next?[next]:[],...(!next?{terminal:"open-four",threat:"openFour"}:{})
      }),null);
      assert.equal(p.answers[0],p.proof[0]);
      assert.ok(verifyVctProof(b,proof,who,p.rule).valid,p.id);
    }
  }
  let plies=0;
  const results=process.env.BANBU_RESULTS??here+"local";
  const log=results+"/games.jsonl";
  const games=existsSync(log)?readFileSync(log,"utf8").trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[];
  for (const g of games) {
    const moves=[];
    for (const m of g.opening) {
      assert.equal(judge({moves,side:m[0],v:m.slice(2),rule:"renju"}),"ok");
      moves.push(m);
    }
    for (const [i,h] of g.history.entries()) {
      assert.equal(h.side,moves.length%2?"W":"B");
      assert.equal(h.model===g.black,h.side==="B");
      const verdict=h.move===null?"timeout":judge({moves,side:h.side,v:h.move,rule:"renju"});
      assert.equal(verdict,i===g.history.length-1?g.reason:"ok",g.id);
      if (verdict!=="ok" && verdict!=="draw") assert.equal(h.model===g.winner,verdict==="win");
      moves.push(h.side+" "+h.move);
      plies++;
    }
  }
  console.log(keys.size,"positions",games.length,"games",plies,"plies verified");
}
if (process.argv[2]==="verify") verify();
else if (process.argv[2]==="challenge") challenge();
else if (process.argv[2]==="judge") {
  for await (const line of createInterface({input:process.stdin})) console.log(judge(JSON.parse(line)));
} else generate();
