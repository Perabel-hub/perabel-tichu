import { createTableExecutor, readList, type OptionValues, type Table, type TableAction, type TableGame } from '@perabel-hub/game-core';
import { beats, classify, DECK, DOG, DRAGON, findPlays, isBomb, ONE, pointsOf, rankOf, type Combo } from './combos.js';

export const options = {
  target: { values: [300, 500, 1000], default: 1000 },
  grand: { values: [true, false], default: true },
} as const;

export interface TichuView {
  round: number;
  target: number;
  counts: number[];
  calls: (null | 'tichu' | 'grand')[];
  trick: { seat: number; cards: number[]; combo: Combo }[];
  passed: number[];
  wish: number | null;
  /** Seats in the order in which they ran out of cards. */
  out: number[];
  /** Cards collected by each seat, without their value. */
  piles: number[];
  history: { teams: [number, number]; calls: (null | 'tichu' | 'grand')[]; out: number[] }[];
}
export interface TichuHand {
  cards: number[];
  passed?: number[];
  received?: { from: number; card: number }[];
  /** Cards that may be played now, one example for each combination. */
  hints: number[][];
  canPass: boolean;
}
interface Secret { rest: number[][]; points: number[] }
type T = Table<TichuView, TichuHand, Secret, OptionValues<typeof options>>;

const sorted = (cards: number[]) => {
  const order = (card: number) => card === DOG ? 0 : card === ONE ? 1 : card === DRAGON ? 20 : rankOf(card) || 15;
  return [...cards].sort((a, b) => order(a) - order(b) || a - b);
};
const team = (seat: number) => seat % 2;
const top = (t: T) => t.view.trick.at(-1);
const count = (t: T) => t.hands.forEach((hand, i) => { t.view.counts[i] = hand.cards.length; });
/** Both partners went out first, or only one player still holds cards. */
const over = (t: T) => t.view.out.length >= 3 || (t.view.out.length === 2 && team(t.view.out[0]) === team(t.view.out[1]));

function deal(t: T) {
  const v = t.view, pack = t.shuffle(DECK);
  v.round++;
  t.state.hands = t.seats.map(i => ({ cards: sorted(pack.slice(i * 14, i * 14 + 8)), hints: [], canPass: false }));
  t.state.secret = { rest: t.seats.map(i => pack.slice(i * 14 + 8, i * 14 + 14)), points: [0, 0, 0, 0] };
  Object.assign(v, { calls: [null, null, null, null], trick: [], passed: [], wish: null, out: [], piles: [0, 0, 0, 0] });
  count(t);
  t.event('deal', { round: v.round });
  if (t.options.grand) t.ask('grand', t.seats);
  else exchange(t);
}

function exchange(t: T) {
  t.hands.forEach((hand, i) => { hand.cards = sorted([...hand.cards, ...t.secret.rest[i]]); });
  t.secret.rest = [];
  count(t);
  t.ask('pass', t.seats);
}

/** Cards that satisfy the wish, if the player has to. */
function wished(t: T, plays: number[][]) {
  const { wish } = t.view;
  return wish === null ? [] : plays.filter(cards => cards.some(card => rankOf(card) === wish));
}

function turn(t: T, seat: number) {
  t.hands.forEach((hand, i) => {
    hand.hints = [];
    hand.canPass = false;
    if (i !== seat) return;
    const plays = findPlays(hand.cards, top(t)?.combo), forced = wished(t, plays);
    hand.hints = forced.length ? forced : plays;
    hand.canPass = !!top(t) && !forced.length;
  });
  t.ask('play', seat);
}

const active = (t: T, from: number) => [0, 1, 2, 3].map(i => (from + i) % 4).find(i => t.hands[i].cards.length)!;

function follow(t: T, seat: number) {
  for (let i = 1; i <= 4; i++) {
    const next = (seat + i) % 4;
    if (next === top(t)!.seat) break;
    if (t.hands[next].cards.length && !t.view.passed.includes(next)) return turn(t, next);
  }
  // Nobody else wants the trick. Bombs may still land before it is collected.
  t.hands.forEach(hand => { hand.hints = []; hand.canPass = false; });
  t.pause('taken', 1800);
}

function play(t: T, seat: number, action: TableAction, bombOnly = false) {
  const v = t.view, hand = t.hands[seat];
  const cards = readList(action.cards, hand.cards), current = top(t);
  const combo = classify(cards, current?.combo);
  if (!combo || (combo.type === 'dog' && current)) throw new Error('함께 낼 수 없는 카드예요.');
  if (bombOnly && !isBomb(combo)) throw new Error('차례가 아닐 때는 폭탄만 낼 수 있어요.');
  if (!beats(combo, current?.combo)) throw new Error('바닥보다 높은 같은 종류의 조합을 내야 해요.');
  if (!bombOnly && wished(t, findPlays(hand.cards, current?.combo)).length && !cards.some(card => rankOf(card) === v.wish))
    throw new Error('참새가 부른 숫자를 내야 해요.');
  if (action.wish !== undefined && action.wish !== null) {
    if (!cards.includes(ONE) || !Number.isInteger(action.wish) || Number(action.wish) < 2 || Number(action.wish) > 14)
      throw new Error('부를 숫자를 확인해 주세요.');
  }
  hand.cards = hand.cards.filter(card => !cards.includes(card));
  if (cards.some(card => rankOf(card) === v.wish)) v.wish = null;
  if (cards.includes(ONE) && typeof action.wish === 'number') v.wish = action.wish;
  v.trick.push({ seat, cards: sorted(cards), combo });
  v.passed = [];
  count(t);
  t.event(isBomb(combo) ? 'bomb' : 'play', { seat, cards: sorted(cards) });
  if (!hand.cards.length) {
    v.out.push(seat);
    t.event('out', { seat, place: v.out.length });
  }
  if (combo.type === 'dog' || over(t)) t.pause('taken', combo.type === 'dog' ? 1200 : 1800);
  else follow(t, seat);
}

/** `to` receives the trick; only a dragon goes to somebody other than its winner. */
function collect(t: T, to: number) {
  const v = t.view, cards = v.trick.flatMap(p => p.cards), leader = top(t)!.seat;
  t.secret.points[to] += cards.reduce((sum, card) => sum + pointsOf(card), 0);
  v.piles[to] += cards.length;
  v.trick = [];
  v.passed = [];
  t.event('trick', { seat: to });
  if (over(t)) endRound(t);
  else turn(t, active(t, leader));
}

function endRound(t: T) {
  const v = t.view, gained: [number, number] = [0, 0];
  const first = v.out[0];
  if (v.out.length < 3) gained[team(first)] = 200;
  else {
    const last = t.seats.find(i => !v.out.includes(i))!;
    // The last player's hand goes to the opponents and their tricks to the winner.
    gained[1 - team(last)] += t.hands[last].cards.reduce((sum, card) => sum + pointsOf(card), 0);
    t.secret.points.forEach((points, i) => { gained[team(i === last ? first : i)] += points; });
  }
  v.calls.forEach((call, i) => { if (call) gained[team(i)] += (call === 'grand' ? 200 : 100) * (i === first ? 1 : -1); });
  t.seats.forEach(i => { t.scores[i] += gained[team(i)]; });
  v.history.push({ teams: gained, calls: [...v.calls], out: [...v.out] });
  t.event('round', { round: v.round, teams: gained });
  const [a, b] = t.scores;
  if (Math.max(a, b) >= v.target && a !== b) t.finishByScore(`${a} : ${b}`);
  else t.ask('roundEnd', t.seats, 20);
}

export const tichu: TableGame<TichuView, TichuHand, Secret, typeof options> = {
  gameType: 'tichu',
  counts: [4],
  options,
  anytime: ['tichu', 'bomb'],
  setup(t) {
    t.state.teams = [0, 1, 0, 1];
    t.state.view = {
      round: 0, target: Number(t.options.target), counts: [], calls: [], trick: [], passed: [], wish: null, out: [], piles: [], history: [],
    };
    deal(t);
  },
  act(t, seat, action) {
    const v = t.view, hand = t.hands[seat];
    if (action.type === 'tichu') {
      // A hand is short of 14 cards once its player has played, except while the first eight are being looked at.
      if (t.stage === 'roundEnd' || (t.stage !== 'grand' && hand.cards.length !== 14) || v.calls[seat])
        throw new Error('첫 카드를 내기 전에만 티츄를 부를 수 있어요.');
      v.calls[seat] = 'tichu';
      t.event('call', { seat, call: 'tichu' });
      return;
    }
    if (action.type === 'bomb') {
      const current = top(t);
      if (!['play', 'taken'].includes(t.stage) || !current || current.combo.type === 'dog' || over(t))
        throw new Error('지금은 폭탄을 낼 수 없어요.');
      play(t, seat, action, true);
      return;
    }
    if (t.stage === 'roundEnd' && action.type === 'ready') {
      if (t.answered(seat)) deal(t);
    } else if (t.stage === 'grand' && action.type === 'grand') {
      if (action.call === true) {
        if (v.calls[seat]) throw new Error('이미 티츄를 불렀어요.');
        v.calls[seat] = 'grand';
        t.event('call', { seat, call: 'grand' });
      }
      if (t.answered(seat)) exchange(t);
    } else if (t.stage === 'pass' && action.type === 'pass') {
      hand.passed = readList(action.cards, hand.cards, 3);
      if (!t.answered(seat)) return;
      const given = t.hands.map(h => h.passed!);
      t.hands.forEach((h, i) => {
        h.received = [1, 2, 3].map(step => ({ from: (i + step) % 4, card: given[(i + step) % 4][3 - step] }));
        h.cards = sorted([...h.cards.filter(card => !given[i].includes(card)), ...h.received.map(r => r.card)]);
        delete h.passed;
      });
      t.event('exchange');
      turn(t, t.seats.find(i => t.hands[i].cards.includes(ONE))!);
    } else if (t.stage === 'play' && action.type === 'play') play(t, seat, action);
    else if (t.stage === 'play' && action.type === 'skip') {
      if (!hand.canPass) throw new Error('지금은 패스할 수 없어요.');
      v.passed.push(seat);
      t.event('skip', { seat });
      follow(t, seat);
    } else if (t.stage === 'dragon' && action.type === 'dragon') {
      const to = action.to as number;
      if (!t.seats.includes(to) || team(to) === team(seat)) throw new Error('용으로 얻은 카드를 받을 상대를 선택해 주세요.');
      collect(t, to);
    } else throw new Error('지금은 할 수 없는 동작이에요.');
  },
  resume(t) {
    const last = top(t)!;
    if (last.combo.type === 'dog') {
      t.view.trick = [];
      if (over(t)) endRound(t);
      else turn(t, active(t, last.seat + 2));
    } else if (t.view.out.length === 2 && over(t)) endRound(t);
    else if (last.cards[0] === DRAGON) t.ask('dragon', last.seat);
    else collect(t, last.seat);
  },
  auto(t, seat) {
    const hand = t.hands[seat];
    switch (t.stage) {
      case 'grand': return { type: 'grand', call: false };
      case 'pass': return { type: 'pass', cards: hand.cards.slice(0, 3) };
      case 'roundEnd': return { type: 'ready' };
      case 'dragon': return { type: 'dragon', to: (seat + 1) % 4 };
      default: return hand.canPass ? { type: 'skip' } : { type: 'play', cards: hand.hints[0] };
    }
  },
};
export const execute = createTableExecutor(tichu);
