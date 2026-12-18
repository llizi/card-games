import { describe, expect, it } from 'vitest';
import {
  analyzeHand,
  chooseBestReturnCard,
  chooseBestTributeCard,
  decideBotAction,
  removeCardsFromHand,
  scoreCardRemovalForReturn,
} from '../../../src/ai';
import {
  DAGUAI_CONFIG,
  applyAction,
  createMatch,
  dealHands,
  evaluatePlay,
  toPlayerView,
  type AiDifficulty,
  type Card,
  type CardCountVisibility,
  type FlushTieBreakMode,
  type GameAction,
  type GameState,
  type GuailuziMode,
  type JiefengMode,
  type PlayerView,
  type RuleOptions,
  type RulePresetId,
  type TargetLevel,
  type TeamId,
  type TributeLeadMode,
  type TributeRequirement,
  type WildcardRankMode,
} from '../../../src/engine';
import {
  assertCardConservation,
  buildControlledPlayingState,
  buildControlledTributeState,
  computeActionSeed,
  deepFreeze,
  expectOk,
  makeJokerCard,
  makeRegularCard,
  requireDefined,
  runFullMatch,
  withForbiddenMathRandom,
  type RunMatchParams,
} from './helpers';

interface RuntimeBotCaller {
  call(view: unknown, difficulty: unknown, seed: unknown): GameAction;
}

const runtimeBotCaller: RuntimeBotCaller = { call: decideBotAction };

const ALL_DIFFICULTIES: readonly AiDifficulty[] = ['easy', 'normal', 'hard'];

describe('E2E Engine — F18..F19: Masked-View Tactical Team AI & Seeded Full-Match Soak', () => {
  describe('F18: Masked-View Tactical Team AI', () => {
    it('[T1][F18] decideBotAction returns legal applyAction-accepted actions across all 4 active phases for both modes and all 3 difficulties', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];

      for (const mode of modes) {
        const playingLead = createMatch({ mode, seed: 1801 });
        const leadView = toPlayerView(playingLead, 0);

        for (const difficulty of ALL_DIFFICULTIES) {
          const leadAction = decideBotAction(leadView, difficulty, 1801);
          expect(leadAction.type).toBe('play');
          expect(applyAction(playingLead, leadAction).ok).toBe(true);
        }

        const firstLead = decideBotAction(leadView, 'normal', 1801);
        const playingRespond = expectOk(applyAction(playingLead, firstLead));
        const respondSeat = requireDefined(playingRespond.currentTurnSeat, 'respondSeat');
        const respondView = toPlayerView(playingRespond, respondSeat);

        for (const difficulty of ALL_DIFFICULTIES) {
          const respondAction = decideBotAction(respondView, difficulty, 1802);
          expect(['play', 'pass']).toContain(respondAction.type);
          expect(applyAction(playingRespond, respondAction).ok).toBe(true);
        }

        const tribute = buildControlledTributeState({
          mode,
          pinnedHands: {
            1: [makeRegularCard('spades', 14, 0), makeRegularCard('hearts', 14, 0)],
          },
          finishOrder: mode === 'daguai' ? [0, 2, 4] : [0, 2],
        });
        const giverSeat = tribute.currentTurnSeat;
        const tributeView = toPlayerView(tribute, giverSeat);
        const eligibleIds =
          tributeView.phase === 'tribute' && tributeView.tribute.myRequirement !== null
            ? tributeView.tribute.myRequirement.eligibleCardIds
            : [];

        for (const difficulty of ALL_DIFFICULTIES) {
          const tributeAction = decideBotAction(tributeView, difficulty, 1803);
          expect(tributeAction.type).toBe('submit_tribute');
          if (tributeAction.type === 'submit_tribute') {
            expect(eligibleIds).toContain(tributeAction.cardId);
          }
          expect(applyAction(tribute, tributeAction).ok).toBe(true);
        }

        let returning: GameState = tribute;
        while (returning.phase === 'tribute') {
          const req: TributeRequirement = requireDefined(
            returning.tribute.pendingRequirements[0],
            'req',
          );
          returning = expectOk(
            applyAction(returning, {
              type: 'submit_tribute',
              seat: req.giverSeat,
              cardId: requireDefined(req.eligibleCardIds[0], 'cid'),
            }),
          );
        }
        expect(returning.phase).toBe('return_tribute');
        const recipientSeat = requireDefined(returning.currentTurnSeat, 'recipientSeat');
        const returnView = toPlayerView(returning, recipientSeat);
        const ownedIds = new Set(returnView.hand.map((c) => c.id));

        for (const difficulty of ALL_DIFFICULTIES) {
          const returnAction = decideBotAction(returnView, difficulty, 1804);
          expect(returnAction.type).toBe('submit_return_tribute');
          if (returnAction.type === 'submit_return_tribute') {
            expect(ownedIds.has(returnAction.cardId)).toBe(true);
          }
          expect(applyAction(returning, returnAction).ok).toBe(true);
        }

        const roundOver = buildControlledPlayingState({
          mode,
          options: { targetLevel: 5 },
          hands:
            mode === 'daguai'
              ? [
                  [],
                  [makeRegularCard('spades', 8, 0)],
                  [],
                  [makeRegularCard('hearts', 9, 0)],
                  [makeRegularCard('clubs', 10, 0)],
                  [makeRegularCard('diamonds', 11, 0)],
                ]
              : [
                  [],
                  [makeRegularCard('spades', 8, 0)],
                  [makeRegularCard('clubs', 10, 0)],
                  [makeRegularCard('hearts', 9, 0)],
                ],
          finishOrder: mode === 'daguai' ? [0, 2] : [0],
          currentTurnSeat: mode === 'daguai' ? 4 : 2,
        });
        const overState = expectOk(
          applyAction(roundOver, {
            type: 'play',
            seat: mode === 'daguai' ? 4 : 2,
            cardIds: ['d0-clubs-10'],
          }),
        );
        expect(overState.phase).toBe('round_over');
        const overView = toPlayerView(overState, 0);

        for (const difficulty of ALL_DIFFICULTIES) {
          const nextAction = decideBotAction(overView, difficulty, 1805);
          expect(nextAction).toEqual({ type: 'start_next_round' });
          expect(applyAction(overState, nextAction).ok).toBe(true);
        }
      }
    });

    it('[T1][F18] masked-view hidden-hand invariance ensures permuting hidden opponent hands never changes decideBotAction', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      const visibilities: readonly CardCountVisibility[] = ['strict_10', 'always_visible'];

      for (const mode of modes) {
        for (const cardCountVisibility of visibilities) {
          const stateA = createMatch({
            mode,
            seed: 1802,
            options: { cardCountVisibility },
          });
          const swappedHands = stateA.hands.slice();
          const h1 = requireDefined(swappedHands[1], 'h1');
          const h3 = requireDefined(swappedHands[3], 'h3');
          swappedHands[1] = h3;
          swappedHands[3] = h1;
          const stateB: GameState = { ...stateA, hands: swappedHands };

          const viewA = toPlayerView(stateA, 0);
          const viewB = toPlayerView(stateB, 0);
          expect(viewA).toEqual(viewB);

          for (const difficulty of ALL_DIFFICULTIES) {
            expect(decideBotAction(viewA, difficulty, 777)).toEqual(
              decideBotAction(viewB, difficulty, 777),
            );
          }
        }
      }
    });

    it('[T1][F18] tactical team awareness covers one-shot finishes over teammate, partner-aware pass vs urgent opponent beat, and jiefengMode adaptation', () => {
      const oneShotHands: readonly (readonly Card[])[] = [
        [makeRegularCard('spades', 14, 0)],
        [makeRegularCard('spades', 14, 0), makeRegularCard('hearts', 14, 0)],
        [
          makeRegularCard('spades', 14, 0),
          makeRegularCard('hearts', 14, 0),
          makeRegularCard('clubs', 14, 0),
        ],
        [
          makeRegularCard('spades', 6, 0),
          makeRegularCard('hearts', 7, 0),
          makeRegularCard('clubs', 8, 0),
          makeRegularCard('diamonds', 9, 0),
          makeRegularCard('spades', 10, 0),
        ],
      ];
      const teammateLeads: readonly (readonly Card[])[] = [
        [makeRegularCard('hearts', 5, 0)],
        [makeRegularCard('clubs', 5, 0), makeRegularCard('diamonds', 5, 0)],
        [
          makeRegularCard('spades', 5, 0),
          makeRegularCard('hearts', 5, 0),
          makeRegularCard('clubs', 5, 0),
        ],
        [
          makeRegularCard('hearts', 3, 0),
          makeRegularCard('clubs', 4, 0),
          makeRegularCard('diamonds', 5, 0),
          makeRegularCard('spades', 6, 1),
          makeRegularCard('hearts', 7, 1),
        ],
      ];

      for (let i = 0; i < oneShotHands.length; i += 1) {
        const myHand = requireDefined(oneShotHands[i], 'myHand');
        const partnerLead = requireDefined(teammateLeads[i], 'partnerLead');
        const state0 = buildControlledPlayingState({
          mode: 'zhongguai',
          hands: [
            [...partnerLead, makeRegularCard('diamonds', 3, 0)],
            [makeRegularCard('clubs', 3, 0), makeRegularCard('clubs', 4, 1)],
            myHand,
            [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 1)],
          ],
          currentTurnSeat: 0,
        });
        let s: GameState = expectOk(
          applyAction(state0, { type: 'play', seat: 0, cardIds: partnerLead.map((c) => c.id) }),
        );
        s = expectOk(applyAction(s, { type: 'pass', seat: 1 }));
        const view = toPlayerView(s, 2);

        for (const difficulty of ALL_DIFFICULTIES) {
          const action = decideBotAction(view, difficulty, 1803 + i);
          expect(action.type).toBe('play');
          if (action.type === 'play') {
            expect(action.cardIds.length).toBe(myHand.length);
          }
        }
      }

      const partnerStrongState = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [
            makeRegularCard('spades', 2, 0),
            makeRegularCard('spades', 4, 0),
            makeRegularCard('spades', 5, 0),
            makeRegularCard('spades', 6, 0),
          ],
          [
            makeRegularCard('hearts', 4, 0),
            makeRegularCard('hearts', 5, 0),
            makeRegularCard('hearts', 6, 0),
            makeRegularCard('hearts', 7, 0),
          ],
          [
            makeJokerCard('small', 0),
            makeRegularCard('clubs', 4, 0),
            makeRegularCard('clubs', 5, 0),
            makeRegularCard('clubs', 6, 0),
          ],
          [
            makeRegularCard('diamonds', 4, 0),
            makeRegularCard('diamonds', 5, 0),
            makeRegularCard('diamonds', 6, 0),
            makeRegularCard('diamonds', 7, 0),
          ],
        ],
        currentTurnSeat: 0,
      });
      let sPartner: GameState = expectOk(
        applyAction(partnerStrongState, { type: 'play', seat: 0, cardIds: ['d0-spades-2'] }),
      );
      sPartner = expectOk(applyAction(sPartner, { type: 'pass', seat: 1 }));
      expect(decideBotAction(toPlayerView(sPartner, 2), 'normal', 1810).type).toBe('pass');
      expect(decideBotAction(toPlayerView(sPartner, 2), 'hard', 1810).type).toBe('pass');

      const urgentOppState = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [makeRegularCard('spades', 4, 0), makeRegularCard('spades', 5, 0)],
          [makeRegularCard('hearts', 9, 0), makeRegularCard('hearts', 10, 0)],
          [
            makeRegularCard('clubs', 12, 0),
            makeRegularCard('clubs', 4, 0),
            makeRegularCard('clubs', 5, 0),
            makeRegularCard('clubs', 6, 0),
          ],
          [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
        ],
        currentTurnSeat: 1,
      });
      const sUrgent = expectOk(
        applyAction(urgentOppState, { type: 'play', seat: 1, cardIds: ['d0-hearts-9'] }),
      );
      expect(decideBotAction(toPlayerView(sUrgent, 2), 'normal', 1811).type).toBe('play');
      expect(decideBotAction(toPlayerView(sUrgent, 2), 'hard', 1811).type).toBe('play');

      const makeJiefengView = (jiefengMode: JiefengMode) => {
        const init = buildControlledPlayingState({
          mode: 'zhongguai',
          options: { jiefengMode },
          hands: [
            [makeRegularCard('spades', 7, 0)],
            [
              makeRegularCard('hearts', 3, 0),
              makeRegularCard('hearts', 4, 0),
              makeRegularCard('hearts', 5, 0),
              makeRegularCard('hearts', 6, 0),
            ],
            [
              makeRegularCard('spades', 10, 0),
              makeRegularCard('hearts', 8, 0),
              makeRegularCard('clubs', 8, 0),
              makeRegularCard('diamonds', 5, 0),
              makeRegularCard('spades', 5, 0),
            ],
            [
              makeRegularCard('diamonds', 3, 0),
              makeRegularCard('diamonds', 4, 0),
              makeRegularCard('clubs', 4, 0),
              makeRegularCard('diamonds', 6, 0),
            ],
          ],
          currentTurnSeat: 0,
        });
        let s: GameState = expectOk(
          applyAction(init, { type: 'play', seat: 0, cardIds: ['d0-spades-7'] }),
        );
        s = expectOk(applyAction(s, { type: 'pass', seat: 1 }));
        return toPlayerView(s, 2);
      };

      expect(decideBotAction(makeJiefengView('teammate'), 'hard', 1812).type).toBe('pass');
      expect(decideBotAction(makeJiefengView('next_seat'), 'hard', 1812).type).toBe('play');
    });

    it('[T1][F18] endgame blocking against 1-card opponent and partner feeding to 1-card teammate work on hard', () => {
      const blockLeadState = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [
            makeRegularCard('spades', 3, 0),
            makeRegularCard('hearts', 6, 0),
            makeRegularCard('clubs', 6, 0),
            makeRegularCard('spades', 14, 0),
          ],
          [makeRegularCard('diamonds', 12, 0)],
          [
            makeRegularCard('hearts', 4, 0),
            makeRegularCard('hearts', 5, 0),
            makeRegularCard('hearts', 7, 0),
            makeRegularCard('hearts', 8, 0),
          ],
          [
            makeRegularCard('clubs', 4, 0),
            makeRegularCard('clubs', 5, 0),
            makeRegularCard('clubs', 7, 0),
            makeRegularCard('clubs', 8, 0),
          ],
        ],
        currentTurnSeat: 0,
      });
      const leadBlockAction = decideBotAction(toPlayerView(blockLeadState, 0), 'hard', 1813);
      expect(leadBlockAction.type).toBe('play');
      if (leadBlockAction.type === 'play') {
        expect(leadBlockAction.cardIds).not.toEqual(['d0-spades-3']);
      }

      const blockRespondState = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [
            makeRegularCard('spades', 3, 0),
            makeRegularCard('spades', 6, 0),
            makeRegularCard('spades', 14, 0),
          ],
          [makeRegularCard('diamonds', 12, 0)],
          [
            makeRegularCard('hearts', 4, 0),
            makeRegularCard('hearts', 5, 0),
            makeRegularCard('hearts', 7, 0),
          ],
          [
            makeRegularCard('clubs', 5, 0),
            makeRegularCard('clubs', 7, 0),
            makeRegularCard('clubs', 8, 0),
          ],
        ],
        currentTurnSeat: 3,
      });
      const afterOppLead = expectOk(
        applyAction(blockRespondState, { type: 'play', seat: 3, cardIds: ['d0-clubs-5'] }),
      );
      const respondBlock = decideBotAction(toPlayerView(afterOppLead, 0), 'hard', 1814);
      expect(respondBlock).toEqual({ type: 'play', seat: 0, cardIds: ['d0-spades-14'] });

      const feedModes: readonly GuailuziMode[] = ['zhongguai', 'daguai'];
      for (const mode of feedModes) {
        const hands: readonly (readonly Card[])[] =
          mode === 'zhongguai'
            ? [
                [
                  makeRegularCard('spades', 3, 0),
                  makeRegularCard('spades', 8, 0),
                  makeRegularCard('spades', 14, 0),
                  makeJokerCard('small', 0),
                ],
                [],
                [makeRegularCard('hearts', 13, 0)],
                [
                  makeRegularCard('clubs', 4, 0),
                  makeRegularCard('clubs', 5, 0),
                  makeRegularCard('clubs', 6, 0),
                  makeRegularCard('clubs', 7, 0),
                  makeRegularCard('clubs', 9, 0),
                ],
              ]
            : [
                [
                  makeRegularCard('spades', 3, 0),
                  makeRegularCard('spades', 8, 0),
                  makeRegularCard('spades', 14, 0),
                  makeJokerCard('small', 0),
                ],
                [],
                [makeRegularCard('hearts', 13, 0)],
                [
                  makeRegularCard('clubs', 4, 0),
                  makeRegularCard('clubs', 5, 0),
                  makeRegularCard('clubs', 6, 0),
                  makeRegularCard('clubs', 7, 0),
                ],
                [
                  makeRegularCard('diamonds', 4, 0),
                  makeRegularCard('diamonds', 5, 0),
                  makeRegularCard('diamonds', 6, 0),
                ],
                [
                  makeRegularCard('hearts', 4, 0),
                  makeRegularCard('hearts', 5, 0),
                  makeRegularCard('hearts', 6, 0),
                ],
              ];
        const feedState = buildControlledPlayingState({
          mode,
          hands,
          finishOrder: [1],
          currentTurnSeat: 0,
        });
        const feedAction = decideBotAction(toPlayerView(feedState, 0), 'hard', 1815);
        expect(feedAction).toEqual({ type: 'play', seat: 0, cardIds: ['d0-spades-3'] });
      }
    });

    it('[T1][F18] conserves wildcards and bombs on early low-urgency turns and makes smart return and tied-rank tribute selections', () => {
      const earlyState = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { cardCountVisibility: 'strict_10' },
        hands: [
          [
            makeRegularCard('spades', 10, 0),
            makeRegularCard('spades', 12, 0),
            makeJokerCard('big', 0),
            makeRegularCard('spades', 7, 0),
            makeRegularCard('hearts', 7, 0),
            makeRegularCard('clubs', 7, 0),
            makeRegularCard('diamonds', 7, 0),
            makeRegularCard('spades', 3, 0),
            makeRegularCard('hearts', 3, 0),
            makeRegularCard('clubs', 4, 0),
            makeRegularCard('diamonds', 5, 0),
            makeRegularCard('spades', 6, 0),
          ],
          [
            makeRegularCard('hearts', 9, 0),
            makeRegularCard('hearts', 4, 0),
            makeRegularCard('hearts', 5, 0),
            makeRegularCard('hearts', 6, 0),
            makeRegularCard('hearts', 8, 0),
            makeRegularCard('hearts', 10, 0),
            makeRegularCard('hearts', 11, 0),
            makeRegularCard('hearts', 12, 0),
            makeRegularCard('hearts', 13, 0),
            makeRegularCard('hearts', 14, 0),
            makeRegularCard('clubs', 8, 0),
            makeRegularCard('clubs', 9, 0),
          ],
          [
            makeRegularCard('clubs', 3, 0),
            makeRegularCard('clubs', 5, 0),
            makeRegularCard('clubs', 6, 0),
            makeRegularCard('clubs', 10, 0),
            makeRegularCard('clubs', 11, 0),
            makeRegularCard('clubs', 12, 0),
            makeRegularCard('clubs', 13, 0),
            makeRegularCard('clubs', 14, 0),
            makeRegularCard('diamonds', 3, 0),
            makeRegularCard('diamonds', 4, 0),
            makeRegularCard('diamonds', 6, 0),
            makeRegularCard('diamonds', 8, 0),
          ],
          [
            makeRegularCard('diamonds', 9, 0),
            makeRegularCard('diamonds', 10, 0),
            makeRegularCard('diamonds', 11, 0),
            makeRegularCard('diamonds', 12, 0),
            makeRegularCard('diamonds', 13, 0),
            makeRegularCard('diamonds', 14, 0),
            makeRegularCard('spades', 4, 0),
            makeRegularCard('spades', 5, 0),
            makeRegularCard('spades', 8, 0),
            makeRegularCard('spades', 9, 0),
            makeRegularCard('spades', 11, 0),
            makeRegularCard('spades', 13, 0),
          ],
        ],
        currentTurnSeat: 1,
      });
      let s: GameState = expectOk(
        applyAction(earlyState, { type: 'play', seat: 1, cardIds: ['d0-hearts-9'] }),
      );
      s = expectOk(applyAction(s, { type: 'pass', seat: 2 }));
      s = expectOk(applyAction(s, { type: 'pass', seat: 3 }));
      const view0 = toPlayerView(s, 0);
      expect(view0.seats[1]?.visibleCardCount).toBeNull();

      const tacticalDifficulties: readonly AiDifficulty[] = ['normal', 'hard'];
      for (const difficulty of tacticalDifficulties) {
        const action = decideBotAction(view0, difficulty, 1816);
        expect(action.type).toBe('play');
        if (action.type === 'play') {
          expect(action.cardIds).not.toContain('d0-joker-big');
          expect(action.cardIds).toEqual(['d0-spades-10']);
        }
      }

      const returnHand: readonly Card[] = [
        makeRegularCard('spades', 3, 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('hearts', 6, 0),
        makeRegularCard('clubs', 7, 0),
        makeRegularCard('diamonds', 8, 0),
        makeRegularCard('spades', 9, 0),
        makeRegularCard('hearts', 2, 0),
        makeJokerCard('big', 0),
        makeRegularCard('spades', 14, 0),
        makeRegularCard('hearts', 14, 0),
      ];
      const chosenReturn = chooseBestReturnCard(returnHand, 2);
      expect(chosenReturn.id).toBe('d0-spades-3');

      const tiedTributeHand: readonly Card[] = [
        makeRegularCard('spades', 14, 0),
        makeRegularCard('hearts', 14, 0),
        makeRegularCard('spades', 11, 0),
        makeRegularCard('spades', 9, 0),
        makeRegularCard('spades', 6, 0),
        makeRegularCard('spades', 3, 0),
      ];
      const chosenTribute = chooseBestTributeCard(
        tiedTributeHand,
        ['d0-spades-14', 'd0-hearts-14'],
        2,
      );
      expect(chosenTribute.id).toBe('d0-hearts-14');
    });

    it('[T1][F18] public handAnalyzer helpers uphold disjoint partition, evaluatePlay agreement, permutation invariance, and return/tribute scoring', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      for (const mode of modes) {
        const hand = requireDefined(dealHands(mode, 1806)[0], `${mode} seat0`);
        const analysis = analyzeHand(hand, 2);

        expect(analysis.cardCount).toBe(27);
        expect(analysis.turnsToEmpty).toBe(analysis.groups.length);
        expect(
          analysis.roadCounts[1] +
            analysis.roadCounts[2] +
            analysis.roadCounts[3] +
            analysis.roadCounts[5],
        ).toBe(analysis.groups.length);

        const partitionedIds = new Set<string>();
        for (const group of analysis.groups) {
          expect(evaluatePlay(group.play.cards, 2).ok).toBe(true);
          expect(group.play.road).toBe(group.road);
          for (const card of group.play.cards) {
            expect(partitionedIds.has(card.id)).toBe(false);
            partitionedIds.add(card.id);
          }
        }
        expect(partitionedIds).toEqual(new Set(hand.map((c) => c.id)));

        const reversed = analyzeHand(hand.slice().reverse(), 2);
        expect(reversed.turnsToEmpty).toBe(analysis.turnsToEmpty);
        expect(reversed.handScore).toBe(analysis.handScore);
        expect(reversed.jokerCount).toBe(analysis.jokerCount);
      }

      const sampleHand: readonly Card[] = [
        makeRegularCard('spades', 3, 0),
        makeRegularCard('hearts', 2, 0),
        makeJokerCard('big', 0),
      ];
      const removed = removeCardsFromHand(sampleHand, ['d0-spades-3']);
      expect(removed.map((c) => c.id)).toEqual(['d0-hearts-2', 'd0-joker-big']);
      expect(sampleHand.length).toBe(3);

      const scoreLow = scoreCardRemovalForReturn(sampleHand, requireDefined(sampleHand[0], 'c0'), 2);
      const scoreTrump = scoreCardRemovalForReturn(sampleHand, requireDefined(sampleHand[1], 'c1'), 2);
      const scoreBig = scoreCardRemovalForReturn(sampleHand, requireDefined(sampleHand[2], 'c2'), 2);
      expect(scoreLow).toBeGreaterThan(scoreTrump);
      expect(scoreLow).toBeGreaterThan(scoreBig);
    });

    it('[T2][F18] decideBotAction throws Error on match_over and on non-acting or empty-hand phase states', () => {
      const playing = createMatch({ mode: 'zhongguai', seed: 1807 });
      expect(() => decideBotAction(toPlayerView(playing, 1), 'normal', 1)).toThrow(Error);

      const emptyHandView: PlayerView = { ...toPlayerView(playing, 0), hand: [] };
      expect(() => decideBotAction(emptyHandView, 'normal', 1)).toThrow(Error);

      const tribute = buildControlledTributeState({
        mode: 'zhongguai',
        pinnedHands: {},
        finishOrder: [0, 2],
      });
      expect(() => decideBotAction(toPlayerView(tribute, 0), 'normal', 1)).toThrow(Error);

      const giverView = toPlayerView(tribute, tribute.currentTurnSeat);
      if (giverView.phase === 'tribute' && giverView.tribute.myRequirement !== null) {
        const emptyEligibleView: PlayerView = {
          ...giverView,
          tribute: {
            ...giverView.tribute,
            myRequirement: {
              giverSeat: giverView.tribute.myRequirement.giverSeat,
              eligibleCardIds: [],
            },
          },
        };
        expect(() => decideBotAction(emptyEligibleView, 'normal', 1)).toThrow(Error);
      }

      let returning: GameState = tribute;
      while (returning.phase === 'tribute') {
        const req: TributeRequirement = requireDefined(
          returning.tribute.pendingRequirements[0],
          'req',
        );
        returning = expectOk(
          applyAction(returning, {
            type: 'submit_tribute',
            seat: req.giverSeat,
            cardId: requireDefined(req.eligibleCardIds[0], 'cid'),
          }),
        );
      }
      expect(() => decideBotAction(toPlayerView(returning, 1), 'normal', 1)).toThrow(Error);

      const recView = toPlayerView(returning, requireDefined(returning.currentTurnSeat, 'rec'));
      const emptyReturnView: PlayerView = { ...recView, hand: [] };
      expect(() => decideBotAction(emptyReturnView, 'normal', 1)).toThrow(Error);

      const matchOverInit = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { targetLevel: 'single_round' },
        hands: [
          [],
          [makeRegularCard('spades', 8, 0)],
          [makeRegularCard('clubs', 10, 0)],
          [makeRegularCard('hearts', 9, 0)],
        ],
        finishOrder: [0],
        currentTurnSeat: 2,
      });
      const matchOver = expectOk(
        applyAction(matchOverInit, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
      );
      expect(() => decideBotAction(toPlayerView(matchOver, 0), 'normal', 1)).toThrow(Error);
    });

    it('[T2][F18] decideBotAction fail-closed boundary guards reject malformed views, invalid difficulties, non-number seeds, and corrupt config', () => {
      const validView = toPlayerView(createMatch({ mode: 'daguai', seed: 1808 }), 0);

      expect(() => runtimeBotCaller.call(null, 'normal', 1)).toThrow(TypeError);
      expect(() => runtimeBotCaller.call([], 'normal', 1)).toThrow(TypeError);
      expect(() => runtimeBotCaller.call({}, 'normal', 1)).toThrow(TypeError);
      expect(() => runtimeBotCaller.call(validView, 'normal', '1')).toThrow(TypeError);
      expect(() => runtimeBotCaller.call({ ...validView, config: null }, 'normal', 1)).toThrow(
        TypeError,
      );
      expect(() => runtimeBotCaller.call({ ...validView, hand: null }, 'normal', 1)).toThrow(
        TypeError,
      );
      expect(() => runtimeBotCaller.call({ ...validView, seats: null }, 'normal', 1)).toThrow(
        TypeError,
      );
      expect(() => runtimeBotCaller.call({ ...validView, options: null }, 'normal', 1)).toThrow(
        TypeError,
      );
      expect(() =>
        runtimeBotCaller.call(
          { ...validView, config: { ...DAGUAI_CONFIG, seatTeams: 'bad' } },
          'normal',
          1,
        ),
      ).toThrow(TypeError);

      expect(() => runtimeBotCaller.call(validView, 'godlike', 1)).toThrow(RangeError);
      expect(() =>
        runtimeBotCaller.call(
          { ...validView, config: { ...DAGUAI_CONFIG, playerCount: 8 } },
          'normal',
          1,
        ),
      ).toThrow(RangeError);
      expect(() =>
        runtimeBotCaller.call(
          { ...validView, config: { ...DAGUAI_CONFIG, seatTeams: [0, 1] } },
          'normal',
          1,
        ),
      ).toThrow(RangeError);
      expect(() =>
        runtimeBotCaller.call(
          { ...validView, config: { ...DAGUAI_CONFIG, seatTeams: [0, 1, 0, 1, 0, 2] } },
          'normal',
          1,
        ),
      ).toThrow(RangeError);
      expect(() => runtimeBotCaller.call({ ...validView, viewerSeat: 6 }, 'normal', 1)).toThrow(
        RangeError,
      );
      expect(() => runtimeBotCaller.call({ ...validView, viewerSeat: -1 }, 'normal', 1)).toThrow(
        RangeError,
      );
      expect(() =>
        runtimeBotCaller.call({ ...validView, phase: 'unknown_phase' }, 'normal', 1),
      ).toThrow(Error);
    });

    it('[T2][F18] determinism, zero Math.random, deep-freeze immutability, edge seeds, and -0 viewerSeat normalization hold', () => {
      withForbiddenMathRandom(() => {
        const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
        const edgeSeeds: readonly number[] = [
          0,
          -0,
          -42,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
        ];

        for (const mode of modes) {
          const state = createMatch({ mode, seed: 1809 });
          const view = deepFreeze(toPlayerView(state, 0));
          for (const difficulty of ALL_DIFFICULTIES) {
            for (const seed of edgeSeeds) {
              const first = decideBotAction(view, difficulty, seed);
              const second = decideBotAction(view, difficulty, seed);
              expect(first).toEqual(second);
              expect(applyAction(state, first).ok).toBe(true);
            }
            expect(decideBotAction(view, difficulty, 0)).toEqual(
              decideBotAction(view, difficulty, -0),
            );
          }

          const negZeroAction = runtimeBotCaller.call(
            { ...toPlayerView(state, 0), viewerSeat: -0 },
            'normal',
            1,
          );
          if ('seat' in negZeroAction) {
            expect(Object.is(negZeroAction.seat, 0)).toBe(true);
          }
        }
      });
    });

    it('[T2][F18] handAnalyzer boundary cases handle empty hand, duplicates, 1-card, 6-joker hand, and RangeError throws', () => {
      const empty = analyzeHand([], 2);
      expect(empty.cardCount).toBe(0);
      expect(empty.turnsToEmpty).toBe(0);
      expect(empty.groups).toEqual([]);
      expect(empty.handScore).toBe(1000);

      const singleCard = makeRegularCard('spades', 8, 0);
      const dedup = analyzeHand([singleCard, singleCard, singleCard], 2);
      expect(dedup.cardCount).toBe(1);
      expect(dedup.turnsToEmpty).toBe(1);

      const sixJokers: readonly Card[] = [
        makeJokerCard('big', 0),
        makeJokerCard('big', 1),
        makeJokerCard('big', 2),
        makeJokerCard('small', 0),
        makeJokerCard('small', 1),
        makeJokerCard('small', 2),
      ];
      const jokerAnalysis = analyzeHand(sixJokers, 2);
      expect(jokerAnalysis.cardCount).toBe(6);
      expect(jokerAnalysis.jokerCount).toBe(6);
      expect(jokerAnalysis.bigJokerCount).toBe(3);
      expect(jokerAnalysis.smallJokerCount).toBe(3);
      for (const group of jokerAnalysis.groups) {
        expect(evaluatePlay(group.play.cards, 2).ok).toBe(true);
      }

      expect(() => chooseBestReturnCard([], 2)).toThrow(RangeError);
      expect(() => chooseBestTributeCard([singleCard], ['missing-id'], 2)).toThrow(RangeError);
      expect(chooseBestReturnCard([singleCard], 2)).toEqual(singleCard);
    });

    it('[T2][F18] decideBotAction stays 100% legal on tight 5-card responses across all 4 (wildcardRankMode x flushTieBreakMode) combinations', () => {
      const wildcardModes: readonly WildcardRankMode[] = ['strongest', 'weakest'];
      const flushModes: readonly FlushTieBreakMode[] = ['lexicographic', 'high_card'];

      for (const wildcardRankMode of wildcardModes) {
        for (const flushTieBreakMode of flushModes) {
          const init = buildControlledPlayingState({
            mode: 'zhongguai',
            teamLevels: [7, 7],
            options: { wildcardRankMode, flushTieBreakMode },
            hands: [
              [
                makeRegularCard('hearts', 14, 0),
                makeRegularCard('hearts', 12, 0),
                makeRegularCard('hearts', 8, 0),
                makeRegularCard('hearts', 5, 0),
                makeRegularCard('hearts', 3, 0),
                makeRegularCard('clubs', 3, 0),
              ],
              [
                makeRegularCard('spades', 14, 0),
                makeRegularCard('spades', 12, 0),
                makeRegularCard('spades', 9, 0),
                makeRegularCard('spades', 6, 0),
                makeRegularCard('spades', 4, 0),
                makeJokerCard('small', 0),
              ],
              [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 5, 0)],
              [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
            ],
            currentTurnSeat: 0,
          });

          const afterLead = expectOk(
            applyAction(init, {
              type: 'play',
              seat: 0,
              cardIds: [
                'd0-hearts-14',
                'd0-hearts-12',
                'd0-hearts-8',
                'd0-hearts-5',
                'd0-hearts-3',
              ],
            }),
          );
          const view1 = toPlayerView(afterLead, 1);

          for (const difficulty of ALL_DIFFICULTIES) {
            const action = decideBotAction(view1, difficulty, 1811);
            expect(['play', 'pass']).toContain(action.type);
            expect(applyAction(afterLead, action).ok).toBe(true);
          }
        }
      }
    });

    it('[T2][F18] decideBotAction handles strict_10 views where all non-self seats have visibleCardCount === null', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      for (const mode of modes) {
        const leadState = createMatch({
          mode,
          seed: 1812,
          options: { cardCountVisibility: 'strict_10' },
        });
        const leadView = toPlayerView(leadState, 0);
        for (const info of leadView.seats) {
          if (!info.isSelf) {
            expect(info.visibleCardCount).toBeNull();
          }
        }
        for (const difficulty of ALL_DIFFICULTIES) {
          const action = decideBotAction(leadView, difficulty, 1812);
          expect(action.type).toBe('play');
          expect(applyAction(leadState, action).ok).toBe(true);
        }

        const firstPlay = decideBotAction(leadView, 'normal', 1812);
        const respondState = expectOk(applyAction(leadState, firstPlay));
        const seat1 = requireDefined(respondState.currentTurnSeat, 'seat1');
        const respondView = toPlayerView(respondState, seat1);
        for (const info of respondView.seats) {
          if (!info.isSelf) {
            expect(info.visibleCardCount).toBeNull();
          }
        }
        for (const difficulty of ALL_DIFFICULTIES) {
          const action = decideBotAction(respondView, difficulty, 1813);
          expect(['play', 'pass']).toContain(action.type);
          expect(applyAction(respondState, action).ok).toBe(true);
        }
      }
    });

    it('[T3][F18] difficulty divergence and skill ordering prove pairwise divergence and hard > easy win rate across 10 mirrored pairs', () => {
      withForbiddenMathRandom(() => {
        let state = createMatch({
          mode: 'zhongguai',
          seed: 318001,
          options: { targetLevel: 'single_round' },
        });
        let easyVsNormalDiff = 0;
        let normalVsHardDiff = 0;
        let easyVsHardDiff = 0;
        let step = 0;

        while (state.phase === 'playing' && step < 120) {
          const seat = state.currentTurnSeat;
          const view = toPlayerView(state, seat);
          const actionSeed = computeActionSeed(318001, step, seat);
          const aEasy = decideBotAction(view, 'easy', actionSeed);
          const aNormal = decideBotAction(view, 'normal', actionSeed);
          const aHard = decideBotAction(view, 'hard', actionSeed);

          expect(applyAction(state, aEasy).ok).toBe(true);
          expect(applyAction(state, aNormal).ok).toBe(true);
          expect(applyAction(state, aHard).ok).toBe(true);

          const sEasy = JSON.stringify(aEasy);
          const sNormal = JSON.stringify(aNormal);
          const sHard = JSON.stringify(aHard);
          if (sEasy !== sNormal) {
            easyVsNormalDiff += 1;
          }
          if (sNormal !== sHard) {
            normalVsHardDiff += 1;
          }
          if (sEasy !== sHard) {
            easyVsHardDiff += 1;
          }

          state = expectOk(applyAction(state, aNormal));
          step += 1;
        }

        expect(easyVsNormalDiff).toBeGreaterThan(0);
        expect(normalVsHardDiff).toBeGreaterThan(0);
        expect(easyVsHardDiff).toBeGreaterThan(0);

        let hardWins = 0;
        let easyWins = 0;
        for (let i = 0; i < 10; i += 1) {
          const seed = 318100 + i;
          const team0Hard = runFullMatch({
            mode: 'zhongguai',
            seed,
            options: { targetLevel: 'single_round' },
            team0Difficulty: 'hard',
            team1Difficulty: 'easy',
          });
          if (team0Hard.winnerTeam === 0) {
            hardWins += 1;
          } else {
            easyWins += 1;
          }

          const team1Hard = runFullMatch({
            mode: 'zhongguai',
            seed,
            options: { targetLevel: 'single_round' },
            team0Difficulty: 'easy',
            team1Difficulty: 'hard',
          });
          if (team1Hard.winnerTeam === 1) {
            hardWins += 1;
          } else {
            easyWins += 1;
          }
        }

        expect(hardWins + easyWins).toBe(20);
        expect(hardWins).toBeGreaterThan(easyWins);
      });
    }, 20_000);

    it('[T3][F18] cross-feature AI legality spans mode x preset x jiefengMode x tributeLeadMode x cardCountVisibility x difficulty', () => {
      withForbiddenMathRandom(() => {
        const configs: readonly RunMatchParams[] = [
          {
            mode: 'daguai',
            seed: 318201,
            preset: 'traditional',
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              jiefengMode: 'next_seat',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'easy',
            team1Difficulty: 'normal',
          },
          {
            mode: 'daguai',
            seed: 318202,
            preset: 'shanghai_tv',
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              jiefengMode: 'teammate',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'hard',
            team1Difficulty: 'normal',
          },
          {
            mode: 'daguai',
            seed: 318203,
            preset: 'traditional',
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              jiefengMode: 'teammate',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'hard',
            team1Difficulty: 'hard',
          },
          {
            mode: 'zhongguai',
            seed: 418201,
            preset: 'traditional',
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              jiefengMode: 'next_seat',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'normal',
            team1Difficulty: 'hard',
          },
          {
            mode: 'zhongguai',
            seed: 418202,
            preset: 'shanghai_tv',
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              jiefengMode: 'teammate',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'easy',
            team1Difficulty: 'easy',
          },
          {
            mode: 'zhongguai',
            seed: 418203,
            preset: 'shanghai_tv',
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              jiefengMode: 'next_seat',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'hard',
            team1Difficulty: 'easy',
          },
        ];

        for (const cfg of configs) {
          const trace = runFullMatch(cfg);
          expect(trace.finalState.phase).toBe('match_over');
          expect(trace.totalActions).toBeGreaterThan(0);
          expect(trace.actionLog.some((a) => a.type === 'ask_card_count')).toBe(false);
        }
      });
    }, 20_000);
  });

  describe('F19: Seeded Full-Match Simulation Soak Suite', () => {
    it('[T1][F19] daguai (6P/3v3) multi-seed soak across traditional and shanghai_tv presets proves zero illegal actions and 162-card conservation', () => {
      withForbiddenMathRandom(() => {
        const specs: readonly RunMatchParams[] = [
          { mode: 'daguai', seed: 310001, preset: 'traditional', options: { targetLevel: 'single_round' }, dealerTeam: 0, team0Difficulty: 'normal', team1Difficulty: 'normal' },
          { mode: 'daguai', seed: 310002, preset: 'traditional', options: { targetLevel: 5 }, dealerTeam: 1, team0Difficulty: 'easy', team1Difficulty: 'normal' },
          { mode: 'daguai', seed: 310003, preset: 'traditional', options: { targetLevel: 'single_round' }, dealerTeam: 0, team0Difficulty: 'hard', team1Difficulty: 'hard' },
          { mode: 'daguai', seed: 310004, preset: 'traditional', options: { targetLevel: 5, mustPlayTargetLevel: false }, dealerTeam: 1, team0Difficulty: 'hard', team1Difficulty: 'easy' },
          { mode: 'daguai', seed: 310005, preset: 'shanghai_tv', options: { targetLevel: 'single_round' }, dealerTeam: 0, team0Difficulty: 'normal', team1Difficulty: 'hard' },
          { mode: 'daguai', seed: 310006, preset: 'shanghai_tv', options: { targetLevel: 5, mustPlayTargetLevel: false }, dealerTeam: 1, team0Difficulty: 'easy', team1Difficulty: 'easy' },
          { mode: 'daguai', seed: 310007, preset: 'shanghai_tv', options: { targetLevel: 'single_round' }, dealerTeam: 0, team0Difficulty: 'normal', team1Difficulty: 'easy' },
          { mode: 'daguai', seed: 310008, preset: 'shanghai_tv', options: { targetLevel: 5, mustPlayTargetLevel: false }, dealerTeam: 1, team0Difficulty: 'hard', team1Difficulty: 'normal' },
        ];

        for (const spec of specs) {
          const trace = runFullMatch(spec);
          expect(trace.finalState.phase).toBe('match_over');
          expect(trace.finalState.config.totalCards).toBe(162);
          expect(trace.totalRounds).toBeGreaterThanOrEqual(1);
          assertCardConservation(trace.finalState, `F19 daguai seed=${spec.seed}`);
        }
      });
    }, 30_000);

    it('[T1][F19] zhongguai (4P/2v2) multi-seed soak across traditional and shanghai_tv presets proves zero illegal actions and 108-card conservation', () => {
      withForbiddenMathRandom(() => {
        const specs: readonly RunMatchParams[] = [
          { mode: 'zhongguai', seed: 410001, preset: 'traditional', options: { targetLevel: 'single_round' }, dealerTeam: 0, team0Difficulty: 'normal', team1Difficulty: 'normal' },
          { mode: 'zhongguai', seed: 410002, preset: 'traditional', options: { targetLevel: 5 }, dealerTeam: 1, team0Difficulty: 'hard', team1Difficulty: 'normal' },
          { mode: 'zhongguai', seed: 410003, preset: 'traditional', options: { targetLevel: 'single_round' }, dealerTeam: 0, team0Difficulty: 'easy', team1Difficulty: 'hard' },
          { mode: 'zhongguai', seed: 410004, preset: 'traditional', options: { targetLevel: 5, mustPlayTargetLevel: false }, dealerTeam: 1, team0Difficulty: 'normal', team1Difficulty: 'easy' },
          { mode: 'zhongguai', seed: 410005, preset: 'traditional', options: { targetLevel: 'single_round' }, dealerTeam: 0, team0Difficulty: 'hard', team1Difficulty: 'hard' },
          { mode: 'zhongguai', seed: 410006, preset: 'shanghai_tv', options: { targetLevel: 'single_round' }, dealerTeam: 1, team0Difficulty: 'normal', team1Difficulty: 'normal' },
          { mode: 'zhongguai', seed: 410007, preset: 'shanghai_tv', options: { targetLevel: 5 }, dealerTeam: 0, team0Difficulty: 'easy', team1Difficulty: 'normal' },
          { mode: 'zhongguai', seed: 410008, preset: 'shanghai_tv', options: { targetLevel: 'single_round' }, dealerTeam: 1, team0Difficulty: 'hard', team1Difficulty: 'easy' },
          { mode: 'zhongguai', seed: 410009, preset: 'shanghai_tv', options: { targetLevel: 5, mustPlayTargetLevel: false }, dealerTeam: 0, team0Difficulty: 'hard', team1Difficulty: 'normal' },
          { mode: 'zhongguai', seed: 410010, preset: 'shanghai_tv', options: { targetLevel: 'single_round' }, dealerTeam: 1, team0Difficulty: 'easy', team1Difficulty: 'easy' },
        ];

        for (const spec of specs) {
          const trace = runFullMatch(spec);
          expect(trace.finalState.phase).toBe('match_over');
          expect(trace.finalState.config.totalCards).toBe(108);
          expect(trace.totalRounds).toBeGreaterThanOrEqual(1);
          assertCardConservation(trace.finalState, `F19 zhongguai seed=${spec.seed}`);
        }
      });
    }, 20_000);

    it('[T1][F19] full-ladder targetLevel 14 (2->A with 必打A) soak completes cleanly in both daguai and zhongguai', () => {
      withForbiddenMathRandom(() => {
        const daguai = runFullMatch({
          mode: 'daguai',
          seed: 310114,
          preset: 'traditional',
          options: { targetLevel: 14, mustPlayTargetLevel: true },
          team0Difficulty: 'normal',
          team1Difficulty: 'normal',
        });
        expect(daguai.finalState.phase).toBe('match_over');
        expect(daguai.totalRounds).toBeGreaterThanOrEqual(2);
        expect(daguai.tributePhases).toBeGreaterThanOrEqual(1);
        expect(daguai.returnTributeActions).toBeGreaterThanOrEqual(1);
        expect(daguai.upgradeRounds).toBeGreaterThanOrEqual(1);
        expect(daguai.maxTrumpPlayed).toBe(14);

        const zhongguai = runFullMatch({
          mode: 'zhongguai',
          seed: 410114,
          preset: 'traditional',
          options: { targetLevel: 14, mustPlayTargetLevel: true },
          team0Difficulty: 'normal',
          team1Difficulty: 'normal',
        });
        expect(zhongguai.finalState.phase).toBe('match_over');
        expect(zhongguai.totalRounds).toBeGreaterThanOrEqual(2);
        expect(zhongguai.tributePhases).toBeGreaterThanOrEqual(1);
        expect(zhongguai.returnTributeActions).toBeGreaterThanOrEqual(1);
        expect(zhongguai.upgradeRounds).toBeGreaterThanOrEqual(1);
        expect(zhongguai.maxTrumpPlayed).toBe(14);
      });
    }, 20_000);

    it('[T1][F19] difficulty-matrix soak exercises all pure and mixed difficulty pairings across both modes without Math.random', () => {
      withForbiddenMathRandom(() => {
        const pairings: readonly (readonly [GuailuziMode, AiDifficulty, AiDifficulty, number])[] = [
          ['daguai', 'easy', 'easy', 310201],
          ['daguai', 'normal', 'normal', 310202],
          ['daguai', 'hard', 'hard', 310203],
          ['zhongguai', 'hard', 'easy', 410204],
          ['zhongguai', 'hard', 'normal', 410205],
          ['zhongguai', 'normal', 'easy', 410206],
        ];

        for (const [mode, team0Difficulty, team1Difficulty, seed] of pairings) {
          const trace = runFullMatch({
            mode,
            seed,
            options: { targetLevel: 'single_round' },
            team0Difficulty,
            team1Difficulty,
          });
          expect(trace.finalState.phase).toBe('match_over');
          expect(trace.totalActions).toBeGreaterThan(0);
        }
      });
    }, 20_000);

    it('[T1][F19] bit-identical deterministic replay holds across paired runs in both daguai and zhongguai', () => {
      withForbiddenMathRandom(() => {
        const configs: readonly RunMatchParams[] = [
          { mode: 'daguai', seed: 310301, preset: 'traditional', options: { targetLevel: 5 } },
          { mode: 'daguai', seed: 310302, preset: 'shanghai_tv', options: { targetLevel: 'single_round' } },
          { mode: 'zhongguai', seed: 410301, preset: 'shanghai_tv', options: { targetLevel: 5 } },
          { mode: 'zhongguai', seed: 410302, preset: 'traditional', options: { targetLevel: 'single_round' } },
        ];

        for (const cfg of configs) {
          const runA = runFullMatch(cfg);
          const runB = runFullMatch(cfg);
          expect(runA.winnerTeam).toBe(runB.winnerTeam);
          expect(runA.totalRounds).toBe(runB.totalRounds);
          expect(runA.finalState.teamLevels).toEqual(runB.finalState.teamLevels);
          expect(runA.roundOutcomes).toEqual(runB.roundOutcomes);
          expect(runA.actionLog).toEqual(runB.actionLog);
        }
      });
    }, 30_000);

    it('[T2][F19] extreme seed boundaries (0, -0, -42, 2147483647, MAX_SAFE_INTEGER) complete full matches deterministically', () => {
      withForbiddenMathRandom(() => {
        const zeroRun = runFullMatch({
          mode: 'zhongguai',
          seed: 0,
          options: { targetLevel: 'single_round' },
        });
        const negZeroRun = runFullMatch({
          mode: 'zhongguai',
          seed: -0,
          options: { targetLevel: 'single_round' },
        });
        expect(negZeroRun.actionLog).toEqual(zeroRun.actionLog);
        expect(negZeroRun.winnerTeam).toBe(zeroRun.winnerTeam);

        const extremeCases: readonly (readonly [GuailuziMode, number])[] = [
          ['daguai', -42],
          ['zhongguai', 2_147_483_647],
          ['daguai', Number.MAX_SAFE_INTEGER],
        ];
        for (const [mode, seed] of extremeCases) {
          const trace = runFullMatch({
            mode,
            seed,
            options: { targetLevel: 'single_round' },
          });
          expect(trace.finalState.phase).toBe('match_over');
          assertCardConservation(trace.finalState, `extreme seed=${seed}`);
        }
      });
    }, 20_000);

    it('[T2][F19] non-default regional-options extreme soak completes cleanly with live tribute in both modes', () => {
      withForbiddenMathRandom(() => {
        const extremeOptions: Partial<RuleOptions> = {
          upgradeMode: 'shanghai_tv',
          targetLevel: 5,
          mustPlayTargetLevel: true,
          wildcardRankMode: 'weakest',
          flushTieBreakMode: 'high_card',
          jiefengMode: 'teammate',
          tributeLeadMode: 'highest_tribute_giver',
          cardCountVisibility: 'always_visible',
        };

        const daguai = runFullMatch({
          mode: 'daguai',
          seed: 310401,
          preset: 'shanghai_tv',
          options: extremeOptions,
        });
        expect(daguai.finalState.phase).toBe('match_over');
        expect(daguai.tributePhases).toBeGreaterThanOrEqual(1);

        const zhongguai = runFullMatch({
          mode: 'zhongguai',
          seed: 410401,
          preset: 'shanghai_tv',
          options: extremeOptions,
        });
        expect(zhongguai.finalState.phase).toBe('match_over');
        expect(zhongguai.tributePhases).toBeGreaterThanOrEqual(1);
      });
    }, 20_000);

    it('[T2][F19] mustPlayTargetLevel true vs false soak at targetLevel 5 keeps stored teamLevels bounded <= 5 across every step', () => {
      withForbiddenMathRandom(() => {
        const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
        const flags: readonly boolean[] = [true, false];

        let seed = 310500;
        for (const mode of modes) {
          for (const mustPlayTargetLevel of flags) {
            seed += 1;
            const trace = runFullMatch({
              mode,
              seed,
              options: { targetLevel: 5, mustPlayTargetLevel },
            });
            expect(trace.finalState.phase).toBe('match_over');
            expect(trace.maxTeamLevelObserved).toBeLessThanOrEqual(5);
          }
        }
      });
    }, 20_000);

    it('[T2][F19] dealerTeam 0 vs 1 symmetry on identical seed opens from seat 0 vs seat 1 and completes cleanly in both modes', () => {
      withForbiddenMathRandom(() => {
        const modes: readonly (readonly [GuailuziMode, number])[] = [
          ['daguai', 310601],
          ['zhongguai', 410601],
        ];
        for (const [mode, seed] of modes) {
          const d0 = runFullMatch({
            mode,
            seed,
            dealerTeam: 0,
            options: { targetLevel: 'single_round' },
          });
          const d1 = runFullMatch({
            mode,
            seed,
            dealerTeam: 1,
            options: { targetLevel: 'single_round' },
          });
          const first0 = requireDefined(d0.actionLog[0], 'd0 first action');
          const first1 = requireDefined(d1.actionLog[0], 'd1 first action');
          expect(first0.type === 'play' ? first0.seat : -1).toBe(0);
          expect(first1.type === 'play' ? first1.seat : -1).toBe(1);
          expect(d0.finalState.phase).toBe('match_over');
          expect(d1.finalState.phase).toBe('match_over');
        }
      });
    }, 20_000);

    it('[T2][F19] strict per-round step budget, zero ask_card_count, and round-start reset invariants hold across multi-round soak', () => {
      withForbiddenMathRandom(() => {
        const configs: readonly RunMatchParams[] = [
          { mode: 'daguai', seed: 310701, options: { targetLevel: 5 } },
          { mode: 'daguai', seed: 310702, options: { targetLevel: 'single_round' } },
          { mode: 'daguai', seed: 310703, options: { targetLevel: 5, mustPlayTargetLevel: false } },
          { mode: 'daguai', seed: 310704, options: { targetLevel: 'single_round' } },
          { mode: 'zhongguai', seed: 410701, options: { targetLevel: 5 } },
          { mode: 'zhongguai', seed: 410702, options: { targetLevel: 'single_round' } },
          { mode: 'zhongguai', seed: 410703, options: { targetLevel: 5, mustPlayTargetLevel: false } },
          { mode: 'zhongguai', seed: 410704, options: { targetLevel: 'single_round' } },
        ];

        for (const cfg of configs) {
          const trace = runFullMatch(cfg);
          expect(trace.maxStepsInAnyRound).toBeLessThanOrEqual(1_200);
          expect(trace.actionLog.some((a) => a.type === 'ask_card_count')).toBe(false);
          expect(trace.finalState.phase).toBe('match_over');
        }
      });
    }, 20_000);

    it('[T3][F19] stratified regional-rule and difficulty combinatorial soak covers every option value across both modes with live telemetry', () => {
      withForbiddenMathRandom(() => {
        const specs: readonly RunMatchParams[] = [
          {
            mode: 'daguai',
            seed: 1025,
            preset: 'traditional',
            dealerTeam: 0,
            options: {
              targetLevel: 14,
              mustPlayTargetLevel: true,
              wildcardRankMode: 'strongest',
              flushTieBreakMode: 'lexicographic',
              jiefengMode: 'next_seat',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'normal',
            team1Difficulty: 'normal',
          },
          {
            mode: 'daguai',
            seed: 310802,
            preset: 'shanghai_tv',
            dealerTeam: 1,
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              wildcardRankMode: 'weakest',
              flushTieBreakMode: 'high_card',
              jiefengMode: 'teammate',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'hard',
            team1Difficulty: 'hard',
          },
          {
            mode: 'daguai',
            seed: 310803,
            preset: 'traditional',
            dealerTeam: 0,
            options: {
              targetLevel: 'single_round',
              mustPlayTargetLevel: true,
              wildcardRankMode: 'weakest',
              flushTieBreakMode: 'high_card',
              jiefengMode: 'teammate',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'easy',
            team1Difficulty: 'easy',
          },
          {
            mode: 'daguai',
            seed: 310804,
            preset: 'shanghai_tv',
            dealerTeam: 1,
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: true,
              wildcardRankMode: 'strongest',
              flushTieBreakMode: 'lexicographic',
              jiefengMode: 'next_seat',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'hard',
            team1Difficulty: 'easy',
          },
          {
            mode: 'daguai',
            seed: 310805,
            preset: 'traditional',
            dealerTeam: 0,
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              wildcardRankMode: 'strongest',
              flushTieBreakMode: 'high_card',
              jiefengMode: 'teammate',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'normal',
            team1Difficulty: 'hard',
          },
          {
            mode: 'daguai',
            seed: 310806,
            preset: 'shanghai_tv',
            dealerTeam: 1,
            options: {
              targetLevel: 'single_round',
              mustPlayTargetLevel: false,
              wildcardRankMode: 'weakest',
              flushTieBreakMode: 'lexicographic',
              jiefengMode: 'next_seat',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'easy',
            team1Difficulty: 'normal',
          },
          {
            mode: 'zhongguai',
            seed: 2019,
            preset: 'shanghai_tv',
            dealerTeam: 0,
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: true,
              wildcardRankMode: 'weakest',
              flushTieBreakMode: 'lexicographic',
              jiefengMode: 'next_seat',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'normal',
            team1Difficulty: 'normal',
          },
          {
            mode: 'zhongguai',
            seed: 410802,
            preset: 'traditional',
            dealerTeam: 1,
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              wildcardRankMode: 'strongest',
              flushTieBreakMode: 'high_card',
              jiefengMode: 'teammate',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'hard',
            team1Difficulty: 'hard',
          },
          {
            mode: 'zhongguai',
            seed: 410803,
            preset: 'traditional',
            dealerTeam: 0,
            options: {
              targetLevel: 'single_round',
              mustPlayTargetLevel: true,
              wildcardRankMode: 'weakest',
              flushTieBreakMode: 'lexicographic',
              jiefengMode: 'teammate',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'easy',
            team1Difficulty: 'easy',
          },
          {
            mode: 'zhongguai',
            seed: 410804,
            preset: 'shanghai_tv',
            dealerTeam: 1,
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: false,
              wildcardRankMode: 'strongest',
              flushTieBreakMode: 'high_card',
              jiefengMode: 'next_seat',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'easy',
            team1Difficulty: 'hard',
          },
          {
            mode: 'zhongguai',
            seed: 410805,
            preset: 'traditional',
            dealerTeam: 0,
            options: {
              targetLevel: 5,
              mustPlayTargetLevel: true,
              wildcardRankMode: 'strongest',
              flushTieBreakMode: 'high_card',
              jiefengMode: 'teammate',
              tributeLeadMode: 'first_finisher',
              cardCountVisibility: 'strict_10',
            },
            team0Difficulty: 'hard',
            team1Difficulty: 'normal',
          },
          {
            mode: 'zhongguai',
            seed: 410806,
            preset: 'shanghai_tv',
            dealerTeam: 1,
            options: {
              targetLevel: 'single_round',
              mustPlayTargetLevel: false,
              wildcardRankMode: 'weakest',
              flushTieBreakMode: 'lexicographic',
              jiefengMode: 'next_seat',
              tributeLeadMode: 'highest_tribute_giver',
              cardCountVisibility: 'always_visible',
            },
            team0Difficulty: 'normal',
            team1Difficulty: 'easy',
          },
        ];

        const seenPresets = new Set<RulePresetId>();
        const seenTargets = new Set<TargetLevel>();
        const seenMustPlay = new Set<boolean>();
        const seenWildcards = new Set<WildcardRankMode>();
        const seenFlushes = new Set<FlushTieBreakMode>();
        const seenJiefeng = new Set<JiefengMode>();
        const seenTributeLeadMultiRound = new Set<TributeLeadMode>();
        const seenVisibility = new Set<CardCountVisibility>();
        const seenDealers = new Set<TeamId>();
        const seenDifficulties = new Set<AiDifficulty>();

        let totalRounds = 0;
        let tributePhases = 0;
        let returnTributeActions = 0;
        let jiefengCount = 0;
        let upgradeRounds = 0;
        let drawRounds = 0;

        for (const spec of specs) {
          const trace = runFullMatch(spec);
          expect(trace.finalState.phase).toBe('match_over');

          seenPresets.add(spec.preset ?? 'traditional');
          seenTargets.add(trace.finalState.options.targetLevel);
          seenMustPlay.add(trace.finalState.options.mustPlayTargetLevel);
          seenWildcards.add(trace.finalState.options.wildcardRankMode);
          seenFlushes.add(trace.finalState.options.flushTieBreakMode);
          seenJiefeng.add(trace.finalState.options.jiefengMode);
          if (trace.totalRounds >= 2) {
            seenTributeLeadMultiRound.add(trace.finalState.options.tributeLeadMode);
          }
          seenVisibility.add(trace.finalState.options.cardCountVisibility);
          seenDealers.add(spec.dealerTeam ?? 0);
          seenDifficulties.add(spec.team0Difficulty ?? 'normal');
          seenDifficulties.add(spec.team1Difficulty ?? 'normal');

          totalRounds += trace.totalRounds;
          tributePhases += trace.tributePhases;
          returnTributeActions += trace.returnTributeActions;
          jiefengCount += trace.jiefengEvents.length;
          upgradeRounds += trace.upgradeRounds;
          drawRounds += trace.drawRounds;
        }

        expect(seenPresets.size).toBe(2);
        expect(seenTargets.size).toBe(3);
        expect(seenMustPlay.size).toBe(2);
        expect(seenWildcards.size).toBe(2);
        expect(seenFlushes.size).toBe(2);
        expect(seenJiefeng.size).toBe(2);
        expect(seenTributeLeadMultiRound.size).toBe(2);
        expect(seenVisibility.size).toBe(2);
        expect(seenDealers.size).toBe(2);
        expect(seenDifficulties.size).toBe(3);

        expect(totalRounds).toBeGreaterThanOrEqual(20);
        expect(tributePhases).toBeGreaterThanOrEqual(5);
        expect(returnTributeActions).toBeGreaterThanOrEqual(5);
        expect(jiefengCount).toBeGreaterThanOrEqual(1);
        expect(upgradeRounds).toBeGreaterThanOrEqual(5);
        expect(drawRounds).toBeGreaterThanOrEqual(1);
      });
    }, 30_000);
  });
});
