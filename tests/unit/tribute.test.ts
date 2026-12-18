import { describe, expect, it } from 'vitest';
import { createDeck, dealHands } from '../../src/engine/deck';
import { applyAction, createMatch, toPlayerView } from '../../src/engine/machine';
import { sortHand } from '../../src/engine/rank';
import { computeRoundOutcome } from '../../src/engine/scoring';
import {
  applyReturnTribute,
  applyTribute,
  computeTributePlan,
  createCollectingTributeState,
  getEligibleTributeCards,
  selectTributeRecipients,
} from '../../src/engine/tribute';
import type {
  ActionError,
  ActionErrorCode,
  Card,
  DecisiveRoundOutcome,
  GameState,
  GuailuziMode,
  PlayingPhaseState,
  RegularRank,
  ReturnTributePhaseState,
  RuleOptions,
  Suit,
  TributePhaseState,
  TributeRecord,
  TributeRequirement,
} from '../../src/engine/types';
import {
  DAGUAI_CONFIG,
  MODE_CONFIGS,
  resolveRuleOptions,
  ZHONGGUAI_CONFIG,
} from '../../src/engine/variants';
import type { Result, SeatIndex } from '../../src/shared';

interface RuntimeTributeBoundary {
  submitTribute(
    state: GameState,
    seat: SeatIndex,
    cardId: unknown,
  ): Result<TributePhaseState | ReturnTributePhaseState, ActionError>;
  submitReturn(
    state: GameState,
    seat: SeatIndex,
    cardId: unknown,
  ): Result<ReturnTributePhaseState | PlayingPhaseState, ActionError>;
}

const runtimeTributeBoundary: RuntimeTributeBoundary = {
  submitTribute: applyTribute,
  submitReturn: applyReturnTribute,
};

function reg(
  suit: Suit,
  rank: RegularRank,
  deckIndex = 0,
  id = `d${deckIndex}-${suit}-${rank}`,
): Card {
  return { id, kind: 'regular', suit, rank, deckIndex };
}

function joker(
  kind: 'small' | 'big',
  deckIndex = 0,
  id = `d${deckIndex}-joker-${kind}`,
): Card {
  return { id, kind: 'joker', joker: kind, deckIndex };
}

function expectOk<T>(result: Result<T, { code: ActionErrorCode; message: string }>): T {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`Expected ok result, received error ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function expectErrCode<T>(
  result: Result<T, { code: ActionErrorCode; message: string }>,
  expectedCode: ActionErrorCode,
): string {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error(`Expected error ${expectedCode}, received ok`);
  }
  expect(result.error.code).toBe(expectedCode);
  expect(result.error.message.length).toBeGreaterThan(0);
  return result.error.message;
}

function buildTributeState(params: {
  mode: GuailuziMode;
  finishOrder: readonly SeatIndex[];
  hands?: readonly (readonly Card[])[];
  trumpRank?: RegularRank;
  seed?: number;
  options?: Partial<RuleOptions>;
}): TributePhaseState {
  const config = MODE_CONFIGS[params.mode];
  const options = resolveRuleOptions(params.options);
  const trumpRank = params.trumpRank ?? 4;
  const seed = params.seed ?? 42;
  const rawHands = params.hands ?? dealHands(params.mode, seed);
  const hands = rawHands.map((hand) => sortHand(hand, trumpRank, 'rank'));

  const outcome = computeRoundOutcome({
    config,
    options,
    roundNumber: 1,
    finishOrder: params.finishOrder,
    dealerTeam: 0,
    teamLevels: [2, 2],
  });
  if (outcome.isDraw) {
    throw new Error('Expected decisive round outcome for tribute test setup');
  }

  const collecting = createCollectingTributeState(hands, outcome, config, trumpRank);
  const firstGiver = collecting.pendingRequirements[0]?.giverSeat;
  if (firstGiver === undefined) {
    throw new Error('Expected at least one pending tribute requirement');
  }

  return {
    phase: 'tribute',
    config,
    options,
    matchSeed: seed,
    roundSeed: seed + 100,
    roundNumber: 2,
    dealerTeam: outcome.nextDealerTeam,
    teamLevels: [trumpRank, 2],
    trumpRank,
    hands,
    currentTurnSeat: firstGiver,
    tribute: collecting,
    trick: null,
    finishOrder: [],
    completedTrickCount: 0,
    playedCards: [],
    roundTributeSwaps: [],
    lastCardCountReports: [],
    lastRoundOutcome: outcome,
    winnerTeam: null,
  };
}

function assertShoeConservation(state: GameState): void {
  const expectedIds = new Set(createDeck(state.config.mode).map((card) => card.id));
  const observedIds: string[] = [];
  for (const hand of state.hands) {
    for (const card of hand) {
      observedIds.push(card.id);
    }
  }
  if (state.phase === 'tribute') {
    for (const submitted of state.tribute.submitted) {
      observedIds.push(submitted.card.id);
    }
  }
  for (const played of state.playedCards) {
    observedIds.push(played.id);
  }
  expect(observedIds).toHaveLength(state.config.totalCards);
  expect(new Set(observedIds)).toEqual(expectedIds);
}

describe('engine/tribute', () => {
  describe('getEligibleTributeCards', () => {
    it('daguai (tributeExcludesJokers=false) follows 大怪 > 小怪 > 将牌 > A > ... > 2 and returns all tied copies', () => {
      const handAllBigJokers = [
        reg('spades', 14, 0),
        joker('big', 2),
        joker('small', 0),
        joker('big', 0),
        joker('big', 1),
      ];
      const snapshot = [...handAllBigJokers];
      const eligibleBig = getEligibleTributeCards(handAllBigJokers, 5, false);
      expect(handAllBigJokers).toEqual(snapshot);
      expect(eligibleBig.map((c) => c.id)).toEqual([
        'd0-joker-big',
        'd1-joker-big',
        'd2-joker-big',
      ]);

      const handSmallJoker = [reg('hearts', 5, 0), joker('small', 1), reg('spades', 14, 0)];
      expect(getEligibleTributeCards(handSmallJoker, 5, false).map((c) => c.id)).toEqual([
        'd1-joker-small',
      ]);

      const handNewTrumpBeatsAce = [
        reg('spades', 14, 0),
        reg('diamonds', 5, 1),
        reg('hearts', 5, 0),
        reg('clubs', 2, 0),
      ];
      expect(getEligibleTributeCards(handNewTrumpBeatsAce, 5, false).map((c) => c.id)).toEqual([
        'd0-hearts-5',
        'd1-diamonds-5',
      ]);

      const handTrump2 = [reg('clubs', 2, 0), reg('spades', 14, 0), reg('hearts', 3, 0)];
      expect(getEligibleTributeCards(handTrump2, 2, false).map((c) => c.id)).toEqual([
        'd0-clubs-2',
      ]);

      const handTrumpAce = [reg('diamonds', 14, 1), reg('spades', 14, 0), reg('hearts', 13, 0)];
      expect(getEligibleTributeCards(handTrumpAce, 14, false).map((c) => c.id)).toEqual([
        'd0-spades-14',
        'd1-diamonds-14',
      ]);
    });

    it('zhongguai (tributeExcludesJokers=true, 贡将不贡怪) exempts all jokers and picks max regular card', () => {
      const handWithAllJokersAndTrump = [
        joker('big', 0),
        joker('big', 1),
        joker('small', 0),
        joker('small', 1),
        reg('clubs', 7, 1),
        reg('spades', 14, 0),
        reg('hearts', 7, 0),
      ];
      expect(
        getEligibleTributeCards(handWithAllJokersAndTrump, 7, true).map((c) => c.id),
      ).toEqual(['d0-hearts-7', 'd1-clubs-7']);

      const handJokersAndAces = [
        joker('big', 0),
        joker('small', 0),
        reg('diamonds', 14, 1),
        reg('spades', 14, 0),
        reg('clubs', 13, 0),
      ];
      expect(getEligibleTributeCards(handJokersAndAces, 5, true).map((c) => c.id)).toEqual([
        'd0-spades-14',
        'd1-diamonds-14',
      ]);

      expect(getEligibleTributeCards([], 5, true)).toEqual([]);
      expect(
        getEligibleTributeCards([joker('big', 0), joker('small', 0)], 5, true),
      ).toEqual([]);
    });
  });

  describe('no anti-tribute (无抗贡)', () => {
    it('daguai still requires tribute when a single loser holds all 3 大怪 or 3 losers each hold 1 大怪', () => {
      const deck = createDeck('daguai');
      const bigJokers = deck.filter((c) => c.kind === 'joker' && c.joker === 'big');
      const rest = deck.filter((c) => !(c.kind === 'joker' && c.joker === 'big'));
      expect(bigJokers).toHaveLength(3);

      const singleHolderHands: Card[][] = [
        rest.slice(0, 27),
        [...bigJokers, ...rest.slice(27, 51)],
        rest.slice(51, 78),
        rest.slice(78, 105),
        rest.slice(105, 132),
        rest.slice(132, 159),
      ];
      const stateAll3 = buildTributeState({
        mode: 'daguai',
        finishOrder: [0, 3, 5, 2, 4],
        hands: singleHolderHands,
        trumpRank: 3,
      });
      expect(stateAll3.tribute.pendingRequirements).toHaveLength(1);
      expect(stateAll3.tribute.pendingRequirements[0]?.giverSeat).toBe(1);
      expect(stateAll3.tribute.pendingRequirements[0]?.eligibleCardIds).toHaveLength(3);

      const firstBigJoker = bigJokers[0];
      expect(firstBigJoker).toBeDefined();
      if (firstBigJoker !== undefined) {
        const afterSubmit = expectOk(applyTribute(stateAll3, 1, firstBigJoker.id));
        expect(afterSubmit.phase).toBe('return_tribute');
        assertShoeConservation(afterSubmit);
      }

      const b0 = bigJokers[0];
      const b1 = bigJokers[1];
      const b2 = bigJokers[2];
      if (b0 !== undefined && b1 !== undefined && b2 !== undefined) {
        const spreadHands: Card[][] = [
          rest.slice(0, 27),
          [b0, ...rest.slice(27, 53)],
          rest.slice(53, 80),
          [b1, ...rest.slice(80, 106)],
          rest.slice(106, 133),
          [b2, ...rest.slice(133, 159)],
        ];
        let stateSpread: GameState = buildTributeState({
          mode: 'daguai',
          finishOrder: [2, 4, 0],
          hands: spreadHands,
          trumpRank: 3,
        });
        stateSpread = expectOk(applyTribute(stateSpread, 1, b0.id));
        stateSpread = expectOk(applyTribute(stateSpread, 3, b1.id));
        stateSpread = expectOk(applyTribute(stateSpread, 5, b2.id));
        expect(stateSpread.phase).toBe('return_tribute');
        if (stateSpread.phase === 'return_tribute') {
          expect(stateSpread.tribute.pendingReturns.map((p) => [p.giverSeat, p.recipientSeat])).toEqual([
            [3, 2],
            [5, 4],
            [1, 0],
          ]);
        }
      }
    });

    it('zhongguai still requires tribute when a single loser holds both 大怪 (exempts jokers, submits max regular)', () => {
      const deck = createDeck('zhongguai');
      const bigJokers = deck.filter((c) => c.kind === 'joker' && c.joker === 'big');
      const rest = deck.filter((c) => !(c.kind === 'joker' && c.joker === 'big'));
      const hands: Card[][] = [
        rest.slice(0, 27),
        [...bigJokers, ...rest.slice(27, 52)],
        rest.slice(52, 79),
        rest.slice(79, 106),
      ];
      const state = buildTributeState({
        mode: 'zhongguai',
        finishOrder: [0, 3, 2],
        hands,
        trumpRank: 4,
      });
      const req = state.tribute.pendingRequirements[0];
      expect(req?.giverSeat).toBe(1);
      const firstBig = bigJokers[0];
      if (firstBig !== undefined) {
        const msg = expectErrCode(applyTribute(state, 1, firstBig.id), 'INVALID_TRIBUTE_CARD');
        expect(msg).toContain('贡将不贡怪');
      }
      const eligibleId = req?.eligibleCardIds[0];
      expect(eligibleId).toBeDefined();
      if (eligibleId !== undefined) {
        const next = expectOk(applyTribute(state, 1, eligibleId));
        expect(next.phase).toBe('return_tribute');
        assertShoeConservation(next);
      }
    });
  });

  describe('recipient selection and computeTributePlan deterministic pairing', () => {
    it('filters tribute recipients strictly to winningTeam before slicing', () => {
      expect(selectTributeRecipients([0, 1, 2, 4], 0, DAGUAI_CONFIG.seatTeams, 2)).toEqual([0, 2]);
      expect(selectTributeRecipients([0, 1, 3, 2, 4], 0, DAGUAI_CONFIG.seatTeams, 1)).toEqual([0]);
      expect(selectTributeRecipients([0, 2, 4], 0, DAGUAI_CONFIG.seatTeams, 3)).toEqual([0, 2, 4]);
      expect(selectTributeRecipients([1, 0, 3], 1, ZHONGGUAI_CONFIG.seatTeams, 1)).toEqual([1]);
      expect(selectTributeRecipients([1, 3], 1, ZHONGGUAI_CONFIG.seatTeams, 2)).toEqual([1, 3]);
      expect(selectTributeRecipients([0, 2], 0, ZHONGGUAI_CONFIG.seatTeams, 0)).toEqual([]);
    });

    it('sorts submissions by effective power descending and breaks ties strictly by clockwise distance from 头家', () => {
      const subA: TributeRecord = { giverSeat: 1, card: reg('spades', 14, 0) };
      const subB: TributeRecord = { giverSeat: 3, card: reg('diamonds', 6, 0) };
      const subC: TributeRecord = { giverSeat: 5, card: joker('small', 0) };
      const plan = computeTributePlan([subA, subB, subC], [0, 2, 4], 0, 6, 6);
      expect(plan.map((p) => [p.giverSeat, p.recipientSeat, p.tributeCard.id])).toEqual([
        [5, 0, 'd0-joker-small'],
        [3, 2, 'd0-diamonds-6'],
        [1, 4, 'd0-spades-14'],
      ]);

      const tied6PWrap: readonly TributeRecord[] = [
        { giverSeat: 1, card: reg('spades', 14, 0) },
        { giverSeat: 5, card: reg('diamonds', 14, 1) },
      ];
      expect(
        computeTributePlan(tied6PWrap, [4, 0], 4, 2, 6).map((p) => [p.giverSeat, p.recipientSeat]),
      ).toEqual([
        [5, 4],
        [1, 0],
      ]);

      const tied6PSeat5: readonly TributeRecord[] = [
        { giverSeat: 4, card: reg('spades', 14, 0) },
        { giverSeat: 2, card: reg('hearts', 14, 1) },
        { giverSeat: 0, card: reg('diamonds', 14, 2) },
      ];
      expect(
        computeTributePlan(tied6PSeat5, [5, 1, 3], 5, 2, 6).map((p) => [
          p.giverSeat,
          p.recipientSeat,
        ]),
      ).toEqual([
        [0, 5],
        [2, 1],
        [4, 3],
      ]);

      const tied4PSeat2: readonly TributeRecord[] = [
        { giverSeat: 1, card: reg('spades', 14, 0) },
        { giverSeat: 3, card: reg('diamonds', 14, 1) },
      ];
      expect(
        computeTributePlan(tied4PSeat2, [2, 0], 2, 2, 4).map((p) => [p.giverSeat, p.recipientSeat]),
      ).toEqual([
        [3, 2],
        [1, 0],
      ]);

      const tied4PSeat3: readonly TributeRecord[] = [
        { giverSeat: 2, card: reg('spades', 14, 0) },
        { giverSeat: 0, card: reg('clubs', 14, 1) },
      ];
      expect(
        computeTributePlan(tied4PSeat3, [3, 1], 3, 2, 4).map((p) => [p.giverSeat, p.recipientSeat]),
      ).toEqual([
        [0, 3],
        [2, 1],
      ]);
    });

    it('is strictly invariant across all 6 permutations of 3 submissions', () => {
      const items: readonly TributeRecord[] = [
        { giverSeat: 1, card: reg('clubs', 14, 0) },
        { giverSeat: 3, card: reg('diamonds', 14, 1) },
        { giverSeat: 5, card: reg('spades', 5, 0) },
      ];
      const perms: readonly (readonly [number, number, number])[] = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ];
      const baseline = computeTributePlan(items, [2, 4, 0], 2, 5, 6);
      for (const [i, j, k] of perms) {
        const a = items[i];
        const b = items[j];
        const c = items[k];
        if (a !== undefined && b !== undefined && c !== undefined) {
          expect(computeTributePlan([a, b, c], [2, 4, 0], 2, 5, 6)).toEqual(baseline);
        }
      }
    });
  });

  describe('full multi-loser tribute and return-tribute lifecycle', () => {
    it('supports L=3 out-of-order submissions, any-card returns (including exact tribute card), canonical swap order, and exact 162-card conservation', () => {
      const initial = buildTributeState({
        mode: 'daguai',
        finishOrder: [0, 2, 4],
        trumpRank: 5,
        seed: 123,
        options: { tributeLeadMode: 'first_finisher' },
      });
      const initialSnapshot = structuredClone(initial);
      assertShoeConservation(initial);
      expect(initial.tribute.recipientSeats).toEqual([0, 2, 4]);
      expect(initial.currentTurnSeat).toBe(1);

      const reqSeat5 = initial.tribute.pendingRequirements.find((r) => r.giverSeat === 5);
      const reqSeat1 = initial.tribute.pendingRequirements.find((r) => r.giverSeat === 1);
      const reqSeat3 = initial.tribute.pendingRequirements.find((r) => r.giverSeat === 3);
      const card5 = reqSeat5?.eligibleCardIds[0];
      const card1 = reqSeat1?.eligibleCardIds[0];
      const card3 = reqSeat3?.eligibleCardIds[0];
      if (card5 === undefined || card1 === undefined || card3 === undefined) {
        throw new Error('Expected eligible cards for all 3 losers');
      }

      const after1 = expectOk(applyTribute(initial, 5, card5));
      expect(initial).toEqual(initialSnapshot);
      expect(after1.phase).toBe('tribute');
      expect(after1.hands[5]).toHaveLength(26);
      expect(after1.hands[5]?.some((c) => c.id === card5)).toBe(false);
      expect(after1.currentTurnSeat).toBe(1);
      assertShoeConservation(after1);

      const after2 = expectOk(applyTribute(after1, 1, card1));
      expect(after2.phase).toBe('tribute');
      expect(after2.hands[1]).toHaveLength(26);
      expect(after2.currentTurnSeat).toBe(3);
      assertShoeConservation(after2);

      const returnPhase = expectOk(applyTribute(after2, 3, card3));
      expect(returnPhase.phase).toBe('return_tribute');
      if (returnPhase.phase !== 'return_tribute') {
        throw new Error('Expected return_tribute phase');
      }
      assertShoeConservation(returnPhase);
      expect(returnPhase.currentTurnSeat).toBe(0);
      expect(returnPhase.hands[0]).toHaveLength(28);
      expect(returnPhase.hands[2]).toHaveLength(28);
      expect(returnPhase.hands[4]).toHaveLength(28);
      expect(returnPhase.hands[1]).toHaveLength(26);
      expect(returnPhase.hands[3]).toHaveLength(26);
      expect(returnPhase.hands[5]).toHaveLength(26);

      const pair0 = returnPhase.tribute.pendingReturns.find((p) => p.recipientSeat === 0);
      const pair2 = returnPhase.tribute.pendingReturns.find((p) => p.recipientSeat === 2);
      const pair4 = returnPhase.tribute.pendingReturns.find((p) => p.recipientSeat === 4);
      if (pair0 === undefined || pair2 === undefined || pair4 === undefined) {
        throw new Error('Expected 3 pending returns');
      }

      const exactReceivedCardId = pair2.tributeCard.id;
      const retAfterFirst = expectOk(applyReturnTribute(returnPhase, 2, exactReceivedCardId));
      expect(retAfterFirst.phase).toBe('return_tribute');
      expect(retAfterFirst.hands[2]).toHaveLength(27);
      expect(retAfterFirst.hands[pair2.giverSeat]).toHaveLength(27);
      expect(
        retAfterFirst.hands[pair2.giverSeat]?.some((c) => c.id === exactReceivedCardId),
      ).toBe(true);
      assertShoeConservation(retAfterFirst);

      const highestCardInSeat4 = retAfterFirst.hands[4]?.[0];
      const lowestCardInSeat0 = retAfterFirst.hands[0]?.[retAfterFirst.hands[0].length - 1];
      if (highestCardInSeat4 === undefined || lowestCardInSeat0 === undefined) {
        throw new Error('Expected cards in recipient hands');
      }

      const retAfterSecond = expectOk(
        applyReturnTribute(retAfterFirst, 4, highestCardInSeat4.id),
      );
      expect(retAfterSecond.phase).toBe('return_tribute');
      assertShoeConservation(retAfterSecond);

      const playing = expectOk(applyReturnTribute(retAfterSecond, 0, lowestCardInSeat0.id));
      expect(playing.phase).toBe('playing');
      expect(playing.tribute).toBeNull();
      expect(playing.trick).toBeNull();
      expect(playing.currentTurnSeat).toBe(0);
      for (const hand of playing.hands) {
        expect(hand).toHaveLength(27);
      }
      assertShoeConservation(playing);
      expect(playing.roundTributeSwaps.map((s) => s.recipientSeat)).toEqual([0, 2, 4]);
    });

    it('honors tributeLeadMode highest_tribute_giver both by strict power and clockwise tie-break', () => {
      const deck = createDeck('zhongguai');
      const allAces = deck.filter((c) => c.kind === 'regular' && c.rank === 14);
      const nonAcesNonJokers = deck.filter(
        (c) => c.kind === 'regular' && c.rank !== 14 && c.rank !== 5,
      );
      const others = deck.filter((c) => c.kind === 'joker' || c.rank === 5);
      const trump5 = deck.find((c) => c.kind === 'regular' && c.rank === 5);
      const ace0 = allAces[0];
      const ace1 = allAces[1];
      if (ace0 === undefined || ace1 === undefined || trump5 === undefined) {
        throw new Error('Expected aces and trump 5 in deck');
      }
      const loserFiller = nonAcesNonJokers.slice(0, 52);
      const remaining = [
        ...allAces.slice(2),
        ...others,
        ...nonAcesNonJokers.slice(52),
      ];
      const tiedHands: Card[][] = [
        [ace0, ...loserFiller.slice(0, 26)],
        remaining.slice(0, 27),
        [ace1, ...loserFiller.slice(26, 52)],
        remaining.slice(27, 54),
      ];

      const tiedState = buildTributeState({
        mode: 'zhongguai',
        finishOrder: [3, 1],
        hands: tiedHands,
        trumpRank: 5,
        options: { tributeLeadMode: 'highest_tribute_giver' },
      });

      const s1 = expectOk(applyTribute(tiedState, 2, ace1.id));
      const s2 = expectOk(applyTribute(s1, 0, ace0.id));
      expect(s2.phase).toBe('return_tribute');
      if (s2.phase === 'return_tribute') {
        expect(s2.tribute.highestTributeGiverSeat).toBe(0);
        const r3Card = s2.hands[3]?.[0];
        const r1Card = s2.hands[1]?.[0];
        if (r3Card !== undefined && r1Card !== undefined) {
          const s3 = expectOk(applyReturnTribute(s2, 3, r3Card.id));
          const s4 = expectOk(applyReturnTribute(s3, 1, r1Card.id));
          expect(s4.phase).toBe('playing');
          expect(s4.currentTurnSeat).toBe(0);
          assertShoeConservation(s4);
        }
      }

      const remainingWithoutTrump = remaining.filter((c) => c.id !== trump5.id);
      const strictHands: Card[][] = [
        [ace0, ...loserFiller.slice(0, 26)],
        [ace1, ...remainingWithoutTrump.slice(0, 26)],
        [trump5, ...loserFiller.slice(26, 52)],
        remainingWithoutTrump.slice(26, 53),
      ];
      const strictState = buildTributeState({
        mode: 'zhongguai',
        finishOrder: [3, 1],
        hands: strictHands,
        trumpRank: 5,
        options: { tributeLeadMode: 'highest_tribute_giver' },
      });
      const p1 = expectOk(applyTribute(strictState, 0, ace0.id));
      const p2 = expectOk(applyTribute(p1, 2, trump5.id));
      expect(p2.phase).toBe('return_tribute');
      if (p2.phase === 'return_tribute') {
        expect(p2.tribute.highestTributeGiverSeat).toBe(2);
        const r3 = p2.hands[3]?.[0];
        const r1 = p2.hands[1]?.[0];
        if (r3 !== undefined && r1 !== undefined) {
          const p3 = expectOk(applyReturnTribute(p2, 3, r3.id));
          const p4 = expectOk(applyReturnTribute(p3, 1, r1.id));
          expect(p4.phase).toBe('playing');
          expect(p4.currentTurnSeat).toBe(2);
          assertShoeConservation(p4);
        }
      }
    });
  });

  describe('error codes and unified precedence', () => {
    it('enforces INVALID_SEAT -> INVALID_PHASE -> NOT_YOUR_TURN -> CARDS_NOT_IN_HAND -> INVALID_TRIBUTE_CARD / INVALID_RETURN_CARD', () => {
      const playing4P = createMatch({ mode: 'zhongguai', seed: 7 });
      expectErrCode(applyTribute(playing4P, 4, 'missing'), 'INVALID_SEAT');
      expectErrCode(applyTribute(playing4P, 0, 'missing'), 'INVALID_PHASE');
      expectErrCode(applyReturnTribute(playing4P, 5, 'missing'), 'INVALID_SEAT');
      expectErrCode(applyReturnTribute(playing4P, 0, 'missing'), 'INVALID_PHASE');

      const tribute4P = buildTributeState({
        mode: 'zhongguai',
        finishOrder: [0, 1, 2],
        trumpRank: 4,
        seed: 7,
      });

      expectErrCode(applyTribute(tribute4P, 4, 'missing'), 'INVALID_SEAT');
      expectErrCode(applyReturnTribute(tribute4P, 0, 'missing'), 'INVALID_PHASE');
      expectErrCode(applyTribute(tribute4P, 0, 'missing'), 'NOT_YOUR_TURN');
      expectErrCode(applyTribute(tribute4P, 1, 'missing'), 'NOT_YOUR_TURN');
      expectErrCode(applyTribute(tribute4P, 2, 'missing'), 'NOT_YOUR_TURN');
      expectErrCode(applyTribute(tribute4P, 3, 'non-existent-card'), 'CARDS_NOT_IN_HAND');

      const otherSeatCard = tribute4P.hands[0]?.[0];
      if (otherSeatCard !== undefined) {
        expectErrCode(applyTribute(tribute4P, 3, otherSeatCard.id), 'CARDS_NOT_IN_HAND');
      }

      const eligibleIds = new Set(tribute4P.tribute.pendingRequirements[0]?.eligibleCardIds ?? []);
      const nonEligibleOwned = tribute4P.hands[3]?.find((c) => !eligibleIds.has(c.id));
      if (nonEligibleOwned !== undefined) {
        expectErrCode(applyTribute(tribute4P, 3, nonEligibleOwned.id), 'INVALID_TRIBUTE_CARD');
      }

      const tribute6P = buildTributeState({
        mode: 'daguai',
        finishOrder: [0, 1, 2, 4],
        trumpRank: 4,
        seed: 9,
      });
      const reqSeat3 = tribute6P.tribute.pendingRequirements.find((r) => r.giverSeat === 3);
      const seat3Card = reqSeat3?.eligibleCardIds[0];
      if (seat3Card !== undefined) {
        const midTribute = expectOk(applyTribute(tribute6P, 3, seat3Card));
        expectErrCode(applyTribute(midTribute, 3, seat3Card), 'NOT_YOUR_TURN');
      }

      const validTributeId = tribute4P.tribute.pendingRequirements[0]?.eligibleCardIds[0];
      if (validTributeId === undefined) {
        throw new Error('Expected eligible card for seat 3');
      }
      const return4P = expectOk(applyTribute(tribute4P, 3, validTributeId));
      expect(return4P.phase).toBe('return_tribute');
      expectErrCode(applyTribute(return4P, 3, 'x'), 'INVALID_PHASE');
      expectErrCode(applyReturnTribute(return4P, 4, 'x'), 'INVALID_SEAT');
      expectErrCode(applyReturnTribute(return4P, 2, 'x'), 'NOT_YOUR_TURN');
      expectErrCode(applyReturnTribute(return4P, 3, 'x'), 'NOT_YOUR_TURN');
      expectErrCode(applyReturnTribute(return4P, 0, 'not-owned-card'), 'INVALID_RETURN_CARD');

      const seat1Card = return4P.hands[1]?.[0];
      if (seat1Card !== undefined) {
        expectErrCode(applyReturnTribute(return4P, 0, seat1Card.id), 'INVALID_RETURN_CARD');
      }
    });
  });

  describe('privacy masking in PlayerView during tribute, return_tribute, and playing', () => {
    it('masks pending eligibleCardIds to self and masks returnCard to swap participants only', () => {
      const state = buildTributeState({
        mode: 'daguai',
        finishOrder: [0, 2, 4],
        trumpRank: 6,
        seed: 55,
      });

      const viewGiver1 = toPlayerView(state, 1);
      expect(viewGiver1.phase).toBe('tribute');
      if (viewGiver1.phase === 'tribute') {
        expect(viewGiver1.tribute.pendingGiverSeats).toEqual([1, 3, 5]);
        expect(viewGiver1.tribute.myRequirement?.giverSeat).toBe(1);
        expect(viewGiver1.tribute.myRequirement?.eligibleCardIds.length).toBeGreaterThan(0);
      }

      const viewWinner0 = toPlayerView(state, 0);
      expect(viewWinner0.phase).toBe('tribute');
      if (viewWinner0.phase === 'tribute') {
        expect(viewWinner0.tribute.myRequirement).toBeNull();
        const serialized = JSON.stringify(viewWinner0);
        for (const req of state.tribute.pendingRequirements) {
          for (const id of req.eligibleCardIds) {
            expect(serialized).not.toContain(id);
          }
        }
      }

      let cur: GameState = state;
      const giverSeats: readonly SeatIndex[] = [1, 3, 5];
      for (const seat of giverSeats) {
        if (cur.phase !== 'tribute') break;
        const req: TributeRequirement | undefined = cur.tribute.pendingRequirements.find(
          (r) => r.giverSeat === seat,
        );
        const cardId: string | undefined = req?.eligibleCardIds[0];
        if (cardId !== undefined) {
          cur = expectOk(applyAction(cur, { type: 'submit_tribute', seat, cardId }));
        }
      }

      expect(cur.phase).toBe('return_tribute');
      if (cur.phase !== 'return_tribute') {
        throw new Error('Expected return_tribute phase');
      }
      const retState: ReturnTributePhaseState = cur;
      const firstReturn = retState.tribute.pendingReturns[0];
      if (firstReturn === undefined) {
        throw new Error('Expected pending return');
      }
      const retCard0 = retState.hands[firstReturn.recipientSeat]?.find(
        (c) => c.id !== firstReturn.tributeCard.id,
      );
      if (retCard0 === undefined) {
        throw new Error('Expected return card');
      }

      const midReturn = expectOk(
        applyAction(retState, {
          type: 'submit_return_tribute',
          seat: firstReturn.recipientSeat,
          cardId: retCard0.id,
        }),
      );
      expect(midReturn.phase).toBe('return_tribute');

      const allSixSeats: readonly SeatIndex[] = [0, 1, 2, 3, 4, 5];
      for (const viewer of allSixSeats) {
        const view = toPlayerView(midReturn, viewer);
        if (view.phase === 'return_tribute') {
          const swap = view.tribute.completedSwaps[0];
          expect(swap).toBeDefined();
          if (swap !== undefined) {
            expect(swap.tributeCard.id).toBe(firstReturn.tributeCard.id);
            if (viewer === swap.giverSeat || viewer === swap.recipientSeat) {
              expect(swap.returnCard?.id).toBe(retCard0.id);
            } else {
              expect(swap.returnCard).toBeNull();
              expect(JSON.stringify(view)).not.toContain(retCard0.id);
            }
          }
        }
      }

      let finalState: GameState = midReturn;
      while (finalState.phase === 'return_tribute') {
        const nextPending = finalState.tribute.pendingReturns[0];
        if (nextPending === undefined) break;
        const chosen = finalState.hands[nextPending.recipientSeat]?.[0];
        if (chosen === undefined) break;
        finalState = expectOk(
          applyAction(finalState, {
            type: 'submit_return_tribute',
            seat: nextPending.recipientSeat,
            cardId: chosen.id,
          }),
        );
      }

      expect(finalState.phase).toBe('playing');
      for (const viewer of allSixSeats) {
        const view = toPlayerView(finalState, viewer);
        expect(view.roundTributeSwaps).toHaveLength(3);
        for (const swap of view.roundTributeSwaps) {
          if (viewer === swap.giverSeat || viewer === swap.recipientSeat) {
            expect(swap.returnCard).not.toBeNull();
          } else {
            expect(swap.returnCard).toBeNull();
          }
        }
      }

      const decisiveCheck: DecisiveRoundOutcome | null =
        finalState.lastRoundOutcome !== null && !finalState.lastRoundOutcome.isDraw
          ? finalState.lastRoundOutcome
          : null;
      expect(decisiveCheck?.winningTeam).toBe(0);
    });

    it('isolates tribute and return_tribute GameState from deep mutations on PlayerView', () => {
      const initial = buildTributeState({
        mode: 'daguai',
        finishOrder: [0, 2, 4],
        trumpRank: 6,
        seed: 77,
      });

      const firstReq = initial.tribute.pendingRequirements[0];
      const firstCardId = firstReq?.eligibleCardIds[0];
      if (firstReq === undefined || firstCardId === undefined) {
        throw new Error('Expected initial tribute requirement');
      }

      const midTribute = expectOk(applyTribute(initial, firstReq.giverSeat, firstCardId));
      expect(midTribute.phase).toBe('tribute');
      if (midTribute.phase !== 'tribute') {
        throw new Error('Expected tribute phase with 2 remaining givers');
      }
      const midTributeSnap = structuredClone(midTribute);

      const pendingGiverSeat = midTribute.tribute.pendingRequirements[0]?.giverSeat;
      if (pendingGiverSeat === undefined) {
        throw new Error('Expected pending giver seat');
      }
      const tribView = toPlayerView(midTribute, pendingGiverSeat);
      expect(tribView.phase).toBe('tribute');
      if (tribView.phase !== 'tribute') {
        throw new Error('Expected tribute view');
      }
      const submittedRec = tribView.tribute.submitted[0];
      const viewReq = tribView.tribute.myRequirement;
      const viewHandCard = tribView.hand[0];
      if (submittedRec === undefined || viewReq === null || viewHandCard === undefined) {
        throw new Error('Expected submitted record, myRequirement, and hand card in view');
      }

      expect(Reflect.set(submittedRec.card, 'id', 'CORRUPTED_SUBMITTED_CARD')).toBe(true);
      expect(Reflect.set(submittedRec, 'giverSeat', 5)).toBe(true);
      expect(Reflect.set(viewReq.eligibleCardIds, 0, 'CORRUPTED_ELIGIBLE')).toBe(true);
      expect(Reflect.set(tribView.tribute.recipientSeats, 0, 5)).toBe(true);
      expect(Reflect.set(tribView.tribute.pendingGiverSeats, 0, 5)).toBe(true);
      expect(Reflect.set(viewHandCard, 'id', 'CORRUPTED_TRIBUTE_HAND')).toBe(true);
      expect(midTribute).toEqual(midTributeSnap);

      let cur: GameState = midTribute;
      while (cur.phase === 'tribute') {
        const req: TributeRequirement | undefined = cur.tribute.pendingRequirements[0];
        const cardId: string | undefined = req?.eligibleCardIds[0];
        if (req === undefined || cardId === undefined) break;
        cur = expectOk(applyTribute(cur, req.giverSeat, cardId));
      }
      expect(cur.phase).toBe('return_tribute');
      if (cur.phase !== 'return_tribute') {
        throw new Error('Expected return_tribute phase');
      }

      const firstPendingReturn = cur.tribute.pendingReturns[0];
      const returnCardChoice =
        firstPendingReturn === undefined
          ? undefined
          : cur.hands[firstPendingReturn.recipientSeat]?.find(
              (c) => c.id !== firstPendingReturn.tributeCard.id,
            );
      if (firstPendingReturn === undefined || returnCardChoice === undefined) {
        throw new Error('Expected pending return and card choice');
      }

      const midReturn = expectOk(
        applyReturnTribute(cur, firstPendingReturn.recipientSeat, returnCardChoice.id),
      );
      expect(midReturn.phase).toBe('return_tribute');
      if (midReturn.phase !== 'return_tribute') {
        throw new Error('Expected mid return_tribute phase');
      }
      const midReturnSnap = structuredClone(midReturn);

      const nextRecipientSeat = midReturn.tribute.pendingReturns[0]?.recipientSeat;
      if (nextRecipientSeat === undefined) {
        throw new Error('Expected remaining pending recipient');
      }
      const pendingView = toPlayerView(midReturn, nextRecipientSeat);
      expect(pendingView.phase).toBe('return_tribute');
      if (pendingView.phase !== 'return_tribute') {
        throw new Error('Expected return_tribute view for pending recipient');
      }
      const viewPending0 = pendingView.tribute.pendingReturns[0];
      const viewMyPending = pendingView.tribute.myPendingReturn;
      if (viewPending0 === undefined || viewMyPending === null) {
        throw new Error('Expected pendingReturns and myPendingReturn');
      }
      expect(viewPending0).not.toBe(viewMyPending);
      expect(viewPending0.tributeCard).not.toBe(viewMyPending.tributeCard);
      expect(Reflect.set(viewPending0.tributeCard, 'id', 'CORRUPTED_PENDING_TRIB')).toBe(true);
      expect(Reflect.set(viewMyPending.tributeCard, 'id', 'CORRUPTED_MY_PENDING_TRIB')).toBe(true);
      expect(Reflect.set(pendingView.tribute.recipientSeats, 0, 5)).toBe(true);

      const participantView = toPlayerView(midReturn, firstPendingReturn.recipientSeat);
      expect(participantView.phase).toBe('return_tribute');
      if (participantView.phase !== 'return_tribute') {
        throw new Error('Expected return_tribute view for completed swap participant');
      }
      const completedSwap = participantView.tribute.completedSwaps[0];
      if (completedSwap === undefined || completedSwap.returnCard === null) {
        throw new Error('Expected visible completedSwap for participant');
      }
      expect(Reflect.set(completedSwap.tributeCard, 'id', 'CORRUPTED_SWAP_TRIB')).toBe(true);
      expect(Reflect.set(completedSwap.returnCard, 'id', 'CORRUPTED_SWAP_RET')).toBe(true);

      expect(midReturn).toEqual(midReturnSnap);
    });

    it('guards non-string runtime cardId in applyTribute/applyReturnTribute and normalizes -0 seats to +0', () => {
      const tributeState = buildTributeState({
        mode: 'zhongguai',
        finishOrder: [1, 3],
        trumpRank: 4,
        seed: 88,
      });
      const tributeSnap = structuredClone(tributeState);

      for (const badCardId of [null, undefined, 123, {}, []]) {
        expectErrCode(
          runtimeTributeBoundary.submitTribute(tributeState, 0, badCardId),
          'CARDS_NOT_IN_HAND',
        );
      }
      expect(tributeState).toEqual(tributeSnap);

      const negZeroSeat: SeatIndex = -0;
      const req0 = tributeState.tribute.pendingRequirements.find((r) => r.giverSeat === 0);
      const req2 = tributeState.tribute.pendingRequirements.find((r) => r.giverSeat === 2);
      const card0 = req0?.eligibleCardIds[0];
      const card2 = req2?.eligibleCardIds[0];
      if (card0 === undefined || card2 === undefined) {
        throw new Error('Expected eligible cards for seats 0 and 2');
      }

      const after0 = expectOk(applyTribute(tributeState, negZeroSeat, card0));
      expect(after0.phase).toBe('tribute');
      if (after0.phase === 'tribute') {
        expect(Object.is(after0.tribute.submitted[0]?.giverSeat, 0)).toBe(true);
      }

      const returnState = expectOk(applyTribute(after0, 2, card2));
      expect(returnState.phase).toBe('return_tribute');
      if (returnState.phase !== 'return_tribute') {
        throw new Error('Expected return_tribute phase');
      }
      const returnSnap = structuredClone(returnState);
      for (const badCardId of [null, undefined, 123, {}, []]) {
        expectErrCode(
          runtimeTributeBoundary.submitReturn(returnState, 1, badCardId),
          'INVALID_RETURN_CARD',
        );
      }
      expect(returnState).toEqual(returnSnap);

      const recipient0State = buildTributeState({
        mode: 'zhongguai',
        finishOrder: [0, 1, 2],
        trumpRank: 4,
        seed: 89,
      });
      const giver3Card = recipient0State.tribute.pendingRequirements[0]?.eligibleCardIds[0];
      if (giver3Card === undefined) {
        throw new Error('Expected eligible card for seat 3');
      }
      const awaitingSeat0 = expectOk(applyTribute(recipient0State, 3, giver3Card));
      const seat0ReturnCard = awaitingSeat0.hands[0]?.[0];
      if (seat0ReturnCard === undefined) {
        throw new Error('Expected card for seat 0 return');
      }
      const finishedReturn = expectOk(
        applyReturnTribute(awaitingSeat0, negZeroSeat, seat0ReturnCard.id),
      );
      expect(finishedReturn.phase).toBe('playing');
      expect(Object.is(finishedReturn.roundTributeSwaps[0]?.recipientSeat, 0)).toBe(true);

      const plan = computeTributePlan(
        [{ giverSeat: negZeroSeat, card: reg('spades', 14, 0) }],
        [negZeroSeat],
        negZeroSeat,
        4,
        4,
      );
      expect(Object.is(plan[0]?.giverSeat, 0)).toBe(true);
      expect(Object.is(plan[0]?.recipientSeat, 0)).toBe(true);
    });
  });
});
