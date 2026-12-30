import assert from 'node:assert/strict';
import test from 'node:test';
import { tichu } from '../dist/tichu/tichu.js';
import { beats, classify, DECK, DOG, DRAGON, findPlays, ONE, PHOENIX, pointsOf } from '../dist/tichu/combos.js';
import { contract, playOut, table } from './table.mjs';

const choose = (t, seat) => {
  const hand = t.hands[seat];
  if (t.state.stage === 'grand') return { type: 'grand', call: t.random(8) === 0 };
  if (t.state.stage !== 'play' || (hand.canPass && t.random(4) === 0) || !hand.hints.length) return undefined;
  const cards = hand.hints[t.random(hand.hints.length)];
  return { type: 'play', cards, ...(cards.includes(ONE) ? { wish: 2 + t.random(13) } : {}) };
};
contract(test, tichu, choose);
const c = (rank, suit = 0) => suit * 13 + rank - 2;
const kind = (cards, top) => { const x = classify(cards, top); return x && [x.type, x.rank]; };

test('recognises combinations with and without the phoenix', () => {
  assert.deepEqual(kind([c(5), c(5, 1)]), ['pair', 5]);
  assert.deepEqual(kind([c(5), PHOENIX]), ['pair', 5]);
  assert.deepEqual(kind([c(5), c(5, 1), PHOENIX]), ['triple', 5]);
  assert.deepEqual(kind([c(5), c(5, 1), c(9), c(9, 1), PHOENIX]), ['fullHouse', 9]);
  assert.deepEqual(kind([c(5), c(5, 1), c(5, 2), c(9), PHOENIX]), ['fullHouse', 5]);
  assert.deepEqual(kind([c(5), c(5, 1), c(6), c(6, 1)]), ['stairs', 6]);
  assert.deepEqual(kind([c(5), c(5, 1), c(6), PHOENIX]), ['stairs', 6]);
  assert.deepEqual(kind([ONE, c(2), c(3), c(4), c(5, 1)]), ['straight', 5]);
  assert.deepEqual(kind([c(3), c(4), c(6, 1), c(7), PHOENIX]), ['straight', 7]);
  assert.deepEqual(kind([c(11), c(12), c(13), c(14, 1), PHOENIX]), ['straight', 14]);
  assert.deepEqual(kind([c(3), c(4), c(5), c(6), PHOENIX]), ['straight', 7]);
  assert.deepEqual(kind([c(3), c(4), c(5), c(6), c(7)]), ['flush', 7]);
  assert.deepEqual(kind([c(3), c(3, 1), c(3, 2), c(3, 3)]), ['four', 3]);
  for (const bad of [[c(3), c(3, 1), c(3, 2), PHOENIX], [c(3), c(4)], [ONE, PHOENIX], [DOG, c(3)], [DRAGON, PHOENIX],
    [c(3), c(3, 1), c(5), c(5, 1)], [c(3), c(4), c(5), c(6)], [c(3), c(4), c(6), c(8, 1), PHOENIX]]) assert.equal(classify(bad), null);
});
test('orders singles and bombs', () => {
  const one = (card, top) => classify([card], top), four = r => classify([0, 1, 2, 3].map(s => c(r, s)));
  assert.ok(beats(one(PHOENIX, one(c(14))), one(c(14))));
  assert.ok(!beats(one(PHOENIX, one(DRAGON)), one(DRAGON)));
  assert.ok(beats(one(DRAGON), one(PHOENIX, one(c(14)))));
  assert.ok(beats(four(2), one(DRAGON)));
  assert.ok(beats(four(3), four(2)) && !beats(four(2), four(3)));
  const flush = (from, size) => classify(Array.from({ length: size }, (_, i) => c(from + i)));
  assert.ok(beats(flush(2, 5), four(14)) && beats(flush(2, 6), flush(8, 5)) && !beats(flush(2, 5), flush(3, 5)));
  assert.ok(!beats(classify([c(5), c(5, 1)]), one(c(3))));
});
test('the enumerator finds only legal plays and never misses a wish', () => {
  const hand = [ONE, c(2), c(3), c(4), c(5), c(5, 1), c(6, 2), PHOENIX, DRAGON];
  const all = findPlays(hand);
  assert.ok(all.every(cards => classify(cards)));
  assert.ok(all.some(cards => classify(cards).type === 'straight' && classify(cards).size === 7));
  assert.deepEqual(findPlays([c(5), c(6)], classify([c(9)])), []);
  assert.deepEqual(findPlays([PHOENIX, c(6)], classify([c(9)])), [[PHOENIX]]);
});
test('deals 56 cards worth 100 points and exchanges three each', () => {
  assert.equal(DECK.reduce((sum, card) => sum + pointsOf(card), 0), 100);
  const t = table(tichu, { seed: 2 }).start();
  assert.ok(t.hands.every(h => h.cards.length === 8));
  for (let i = 0; i < 4; i++) t.send(i, { type: 'grand', call: false });
  const given = t.hands.map(h => h.cards.slice(0, 3));
  for (let i = 0; i < 4; i++) t.send(i, { type: 'pass', cards: given[i] });
  assert.equal(new Set(t.hands.flatMap(h => h.cards)).size, 56);
  assert.deepEqual(t.hands[1].received.find(r => r.from === 0).card, given[0][0]);
  assert.deepEqual(t.hands[2].received.find(r => r.from === 0).card, given[0][1]);
  assert.deepEqual(t.hands[3].received.find(r => r.from === 0).card, given[0][2]);
  assert.ok(t.hands[t.state.players.indexOf(t.state.turnIds[0])].cards.includes(ONE));
});
const position = (hands, turn, view = {}) => table(tichu, { options: { grand: false } }).start().edit(s => {
  s.hands = hands.map(cards => ({ cards, hints: [], canPass: false }));
  s.stage = 'play'; s.step++; s.turnIds = ['p' + turn]; s.secret = { rest: [], points: [0, 0, 0, 0] };
  Object.assign(s.view, { counts: hands.map(h => h.length), ...view });
});
test('the dog passes the lead to the partner', () => {
  const t = position([[DOG, c(3)], [c(4)], [c(5)], [c(6)]], 0).send(0, { type: 'play', cards: [DOG] }).settle();
  assert.deepEqual(t.state.turnIds, ['p2']);
});
test('a wish has to be met when it can be', () => {
  const t = position([[c(3), c(9)], [c(4), c(7), c(9, 1)], [c(5), c(8)], [c(6), c(2)]], 1, { wish: 7 });
  assert.throws(() => t.send(1, { type: 'play', cards: [c(4)] }));
  t.send(1, { type: 'play', cards: [c(7)] });
  assert.equal(t.view.wish, null);
});
test('a trick won with the dragon is given to an opponent', () => {
  let t = position([[DRAGON, c(3)], [c(4), c(5)], [c(5, 1), c(6)], [c(6, 1), c(7)]], 0).send(0, { type: 'play', cards: [DRAGON] });
  for (const seat of [1, 2, 3]) t.send(seat, { type: 'skip' });
  t.settle();
  assert.equal(t.state.stage, 'dragon');
  assert.throws(() => t.send(0, { type: 'dragon', to: 2 }));
  t.send(0, { type: 'dragon', to: 3 });
  assert.equal(t.state.secret.points[3], 25);
  assert.deepEqual(t.state.turnIds, ['p0']);
});
test('bombs work out of turn, even while the trick is being collected', () => {
  const bomb = [0, 1, 2, 3].map(s => c(2, s));
  const t = position([[c(14), c(3)], [c(4), c(5)], [...bomb, c(6)], [c(7), c(8)]], 0).send(0, { type: 'play', cards: [c(14)] });
  assert.throws(() => t.send(2, { type: 'bomb', cards: [c(6)] }));
  t.send(1, { type: 'skip' }).send(2, { type: 'skip' }).send(3, { type: 'skip' });
  assert.equal(t.state.stage, 'taken');
  t.send(2, { type: 'bomb', cards: bomb });
  assert.deepEqual(t.state.turnIds, ['p3']);
});
test('a double victory is worth 200 and calls count', () => {
  const t = position([[c(9)], [c(4), c(5)], [c(10)], [c(6), c(7)]], 0, { calls: ['tichu', null, null, 'grand'] });
  t.send(0, { type: 'play', cards: [c(9)] }).send(1, { type: 'skip' }).send(2, { type: 'play', cards: [c(10)] }).settle();
  assert.deepEqual(t.view.history[0].teams, [300, -200]);
});
test('without a double victory every round shares out 100 points', () => {
  let rounds = 0;
  for (let seed = 20; seed < 26; seed++) for (const { teams, calls, out } of playOut(table(tichu, { seed }), choose).view.history) {
    if (out.length < 3) continue;
    const bonus = calls.reduce((sum, call, i) => sum + (call ? (call === 'grand' ? 200 : 100) * (i === out[0] ? 1 : -1) : 0), 0);
    assert.equal(teams[0] + teams[1] - bonus, 100);
    rounds++;
  }
  assert.ok(rounds > 5);
});

test('tichu may be called at any moment before the first card', () => {
  const t = table(tichu, { seed: 2 }).start().send(0, { type: 'tichu' });
  assert.throws(() => t.send(0, { type: 'grand', call: true }));
  assert.equal(t.view.calls[0], 'tichu');
  for (let i = 0; i < 4; i++) t.send(i, { type: 'grand', call: i === 1 });
  assert.equal(t.state.stage, 'pass');
  assert.throws(() => t.send(1, { type: 'tichu' }));
  const full = DECK.slice(0, 14), late = position([full, [DRAGON, c(3)], [c(5)], [c(6)]], 1).edit(s => { s.stage = 'dragon'; });
  late.send(0, { type: 'tichu' });
  assert.equal(late.view.calls[0], 'tichu');
  assert.throws(() => late.send(2, { type: 'tichu' }));
  late.edit(s => { s.view.calls = [null, null, null, null]; s.stage = 'roundEnd'; });
  assert.throws(() => late.send(0, { type: 'tichu' }));
});
