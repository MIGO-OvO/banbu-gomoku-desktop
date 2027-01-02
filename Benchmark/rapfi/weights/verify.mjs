// The live referee uses src/game.ts. Replay with the generator's board and foul detector.
import { Board } from '../../../vcf-generator/lib/board.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = fileURLToPath(new URL('.', import.meta.url));
const dir = resolve(process.argv[2] ?? here + 'results');
const rows = name => readFileSync(resolve(dir, name+'.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse);
const book = JSON.parse(readFileSync(here+'openings.json','utf8')).openings;
function play(board, rule, ply, v) {
  if (!v) return 'timeout';
  if (!/^[A-HJ-P]([1-9]|1[0-5])$/.test(v)) return 'illegal';
  const q = (15-Number(v.slice(1)))*15+'ABCDEFGHJKLMNOP'.indexOf(v[0]);
  const who = 1 + ply%2;
  if (board.cells[q] || (rule === 'renju' && !board.legal(q, who, 'renju'))) return 'illegal';
  board.put(q, who);
  const exact = rule==='standard' || (rule==='renju' && who===1);
  if (board.lengths(q, who).some(n => exact ? n===5 : n>=5)) return 'win';
  return ply===224 ? 'draw' : 'ok';
}
function replay(moves, rule) {
  assert.ok(book[rule]);
  const b = new Board(15);
  for (const [i,m] of moves.entries()) {
    assert.equal(m.slice(0,2), i%2 ? 'W ' : 'B ');
    assert.equal(play(b,rule,i,m.slice(2)), 'ok');
  }
  return b;
}
const roots = rows('roots'), games = rows('games');
const modes = ['210901','220723','mix9svq'];
assert.equal(games.length,18);
assert.equal(roots.length,12);
for (const key of ['R0','Q0','S0','F0']) {
  const group = roots.filter(r=>r.key===key);
  assert.deepEqual(group.map(r=>r.cfg.model).sort(), modes);
  for (const r of group) {
    assert.equal(r.limit, 1000);
    assert.equal(r.cfg.threads,4);
    assert.equal(r.cfg.memoryMiB,128);
    assert.deepEqual(r.moves, group[0].moves);
    assert.ok(r.nps>0 && r.ms>0);
    assert.ok(r.trace[0].includes(r.cfg.model==='220723' ? 'SF 250.00' : 'SF 200.00'));
    assert.equal(r.trace.some(x=>x.includes('Evaluator Eval')),r.cfg.model==='mix9svq');
    assert.ok(['ok','win'].includes(play(replay(r.moves,r.cfg.rule), r.cfg.rule, r.moves.length, r.move)));
  }
}
let plies = 0;
const pairs = new Map();
for (const g of games) {
  const board = replay(g.opening, g.rule);
  assert.deepEqual(g.opening,book[g.rule].moves);
  const sides = [g.model, g.rap];
  const pair = g.rule+'/'+sides.sort().join('/');
  if (!pairs.has(pair)) pairs.set(pair, new Set());
  assert.ok(sides.every(s=>modes.includes(s)) && sides.includes(g.black) && g.history.length);
  pairs.get(pair).add(g.black);
  for (const [i,h] of g.history.entries()) {
    const n = i+g.opening.length;
    assert.equal(h.side,n%2?'W':'B');
    assert.equal(h.model,n%2?sides.find(s=>s!==g.black):g.black);
    const v = play(board,g.rule,n,h.move);
    if (i+1===g.history.length) {
      assert.notEqual(v,'ok');
      assert.equal(v,g.reason);
      assert.equal(g.winner,v==='draw'?null:v==='win'?h.model:sides.find(s=>s!==h.model));
    } else assert.equal(v,'ok');
    plies++;
  }
}
assert.equal(pairs.size,9);
for (const set of pairs.values()) assert.equal(set.size,2);
console.log({roots:roots.length,pairs:pairs.size,games:games.length,plies});

const avg = a => a.reduce((s,x)=>s+x,0)/a.length;
function median(a) {
  a.sort((a,b)=>a-b);
  return avg([a[Math.floor((a.length-1)/2)],a[Math.floor(a.length/2)]]);
}
for (const mode of modes) {
  const r = roots.filter(x=>x.cfg.model===mode);
  const turns = games.flatMap(g=>g.history.filter(h=>h.model===mode));
  console.log(mode, {
    nps:median(r.map(x=>x.nps)), firstMs:median(r.map(x=>x.first)), rootMs:median(r.map(x=>x.ms)),
    turns:turns.length, meanGameMs:avg(turns.map(h=>h.ms)), over:games.reduce((n,g)=>n+g.history.filter(h=>h.model===mode && h.ms>g.ms).length,0)
  });
}
for (const [a,b] of [['220723','210901'],['mix9svq','210901'],['mix9svq','220723']]) {
  console.log(a,b,Object.keys(book).map(rule=>{
    const pair=games.filter(g=>g.rule===rule && g.model===a && g.rap===b);
    assert.equal(pair.length,2);
    return {rule,wins:pair.filter(g=>g.winner===a).length,draws:pair.filter(g=>g.winner===null).length,
      technical:pair.filter(g=>g.reason==='illegal'||g.reason==='timeout').length};
  }));
}
