// Independently reconstruct every game with the product's Renju foul and five-in-a-row code.
import { rolldown } from "rolldown";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = resolve(process.env.BANBU_RESULTS ?? root + "local/cross");
const input = (name) => JSON.parse(readFileSync(root + name + ".json", "utf8"));
const rows = (name) => {
  const path = resolve(out, name + ".jsonl");
  return existsSync(path) ? readFileSync(path, "utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
};
const bundle = await rolldown({ input: root + "../src/game.ts" });
const { output } = await bundle.generate({ format:"esm" });
const { emptyBoard, evaluateRenjuMove, winningLinesAt } =
  await import("data:text/javascript;base64," + Buffer.from(output[0].code).toString("base64"));
await bundle.close();

const player = side => side === "B" ? "black" : "white";
const pos = v => ({row:15-Number(v.slice(1)),col:"ABCDEFGHJKLMNOP".indexOf(v[0])});
function apply(board, rule, side, v, n) {
  if (!v) return "timeout";
  if (v === "pass" || v === "resign" || v === "invalid") return "illegal";
  const p=pos(v);
  if (board[p.row]?.[p.col]!==null) return "illegal";
  if (rule==="renju" && side==="B" && !evaluateRenjuMove(board,p).legal) return "illegal";
  board[p.row][p.col]=player(side);
  if (winningLinesAt(board,p,rule).length) return "win";
  return n===225 ? "draw" : "ok";
}
const games=rows("games"), cases=rows("positions");
const pairs=new Map(), incidents=[];
let plies=0;
assert.equal(new Set(games.map(g=>g.id)).size,games.length);
for(const g of games) {
  const b=emptyBoard(), pair=g.id.split("/").slice(0,-1).join("/");
  if (!pairs.has(pair)) pairs.set(pair,[]);
  pairs.get(pair).push(g);
  for(const [i,m] of g.opening.entries()) {
    assert.equal(m[0],i%2?"W":"B");
    assert.equal(apply(b,g.rule,m[0],m.slice(2),i+1),"ok");
  }
  assert.ok(g.history.length);
  for (const [i,h] of g.history.entries()) {
    const n=g.opening.length+i+1;
    assert.equal(h.side,n%2?"B":"W");
    assert.equal(h.model===g.black,h.side==="B");
    assert.ok([g.rap,g.model].includes(h.model));
    assert.ok(h.ms>0 && h.cpuMs>=0 && h.rss>0);
    if (h.wr!=null) assert.ok(h.wr>=-1e-12 && h.wr<=1+1e-12);
    if (g.visits && h.model===g.model) assert.ok(h.visits>=400);
    const verdict=apply(b,g.rule,h.side,h.move,n);
    assert.equal(verdict,i+1===g.history.length?g.reason:"ok",g.id+" turn "+n);
    if (verdict!=="ok") {
      const other=h.model===g.rap?g.model:g.rap;
      assert.equal(g.winner,verdict==="draw"?null:verdict==="win"?h.model:other);
      if(verdict==="illegal" || verdict==="timeout") {
        const violation=verdict==="illegal" && h.side==="B" && h.move!=="pass" && g.rule==="renju" ?
          evaluateRenjuMove(b,pos(h.move)).reason : h.move ?? "no-frame";
        incidents.push({id:g.id,ply:n,engine:h.model,move:h.move,side:h.side,verdict,violation});
      }
    }
    plies++;
  }
}
const incomplete=[];
for(const [key,pair] of pairs) {
  if (pair.length!==2) { incomplete.push(key); continue; }
  assert.deepEqual(pair[0].opening,pair[1].opening);
  assert.notEqual(pair[0].black,pair[1].black);
  assert.equal(pair[0].ms,pair[1].ms);
  assert.equal(pair[0].rule,pair[1].rule);
}
const positions=new Map([...input("positions"),...input("challenge")].map(p=>[p.id,p]));
for (const t of cases) {
  const p=positions.get(t.pos),b=emptyBoard();
  assert.equal(t.cfg.rule,p.rule);
  for(const m of p.moves) {
    const q=pos(m.slice(2));
    b[q.row][q.col]=player(m[0]);
  }
  assert.equal(apply(b,p.rule,p.side,t.move,p.moves.length+1),t.verdict);
}
for (const log of ["positions","parallel","clocks"]) {
  const data=rows(log);
  assert.equal(new Set(data.map(x=>x.id)).size,data.length);
}
const summary={games:games.length,pairs:pairs.size-incomplete.length,plies,incomplete,positions:cases.length,incidents};
console.log({ ...summary,incidents:incidents.length });
if(!process.argv.includes("--partial")) {
  assert.deepEqual(incomplete,[]);
  assert.ok(games.length>0);
  writeFileSync(resolve(out,"validation.json"),JSON.stringify(summary,null,2)+"\n");
}
