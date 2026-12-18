import { createPrng, type Rng, type SeatIndex, type TeamId } from '../shared';
import {
  SUITS,
  canBeat,
  cardEffectiveRank,
  effectiveRankPower,
  enumerateLeadPlays,
  evaluatePlay,
  findBeatingPlays,
  type AiDifficulty,
  type Card,
  type EvaluatedPlay,
  type GameAction,
  type PlayerView,
  type PlayingPlayerView,
  type RegularRank,
  type ReturnTributePlayerView,
  type RoadLength,
  type SeatPublicInfo,
  type Suit,
  type TributePlayerView,
} from '../engine';
import {
  STRAIGHT_WINDOWS,
  analyzeHand,
  chooseBestReturnCard,
  chooseBestTributeCard,
  removeCardsFromHand,
  type HandAnalysis,
} from './handAnalyzer';

const ALL_SEATS: readonly SeatIndex[] = [0, 1, 2, 3, 4, 5];
const ROADS: readonly RoadLength[] = [1, 2, 3, 5];

interface HandProfile {
  readonly rankCounts: ReadonlyMap<RegularRank, number>;
  readonly suitCounts: Readonly<Record<Suit, number>>;
}

interface BossTracker {
  readonly unseenBigJokers: number;
  readonly unseenSmallJokers: number;
  readonly unseenTrumps: number;
  readonly deckCount: 2 | 3;
}

interface TableContext {
  readonly viewerSeat: SeatIndex;
  readonly nextUnfinishedSeat: SeatIndex | null;
  readonly nextUnfinishedInfo: SeatPublicInfo | null;
  readonly nextUnfinishedIsOpponent: boolean;
  readonly nextUnfinishedIsTeammate: boolean;
  readonly minOpponentVisibleCount: number | null;
  readonly minTeammateVisibleCount: number | null;
  readonly ourUnfinishedCount: number;
  readonly oppUnfinishedCount: number;
  readonly firstFinisherTeam: TeamId | null;
  readonly anyUnfinishedOpponentHasSingle: boolean;
}

interface ScoredCandidate {
  readonly play: EvaluatedPlay;
  readonly preScore: number;
}

function isValidDifficulty(value: unknown): value is AiDifficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function playCardIdsKey(play: EvaluatedPlay): string {
  return play.cards
    .map((card) => card.id)
    .sort(compareStrings)
    .join('|');
}

function createDecisionRng(view: PlayerView, seed: number): Rng {
  const base = createPrng(seed).nextInt(0x100000000);
  const trickStep = view.phase === 'playing' && view.trick !== null ? view.trick.plays.length : 0;
  let mixed = base;
  mixed = Math.imul(mixed ^ view.roundNumber, 0x9e3779b9) >>> 0;
  mixed = Math.imul(mixed ^ view.completedTrickCount, 0x85ebca6b) >>> 0;
  mixed = Math.imul(mixed ^ trickStep, 0xc2b2ae35) >>> 0;
  mixed = Math.imul(mixed ^ view.viewerSeat, 0x27d4eb2d) >>> 0;
  mixed = Math.imul(mixed ^ view.hand.length, 0x165667b1) >>> 0;
  return createPrng(mixed);
}

function seatAtOffset(
  fromSeat: SeatIndex,
  offset: number,
  playerCount: 4 | 6,
): SeatIndex | undefined {
  return ALL_SEATS[(fromSeat + offset) % playerCount];
}

function getSeatInfo(view: PlayingPlayerView, seat: SeatIndex): SeatPublicInfo | undefined {
  const direct = view.seats[seat];
  if (direct !== undefined && direct.seat === seat) {
    return direct;
  }
  return view.seats.find((info) => info.seat === seat);
}

function isTeammateSeat(view: PlayingPlayerView, viewerSeat: SeatIndex, seat: SeatIndex): boolean {
  return seat !== viewerSeat && view.config.seatTeams[seat] === view.viewerTeam;
}

function isOpponentSeat(view: PlayingPlayerView, seat: SeatIndex): boolean {
  const team = view.config.seatTeams[seat];
  return team !== undefined && team !== view.viewerTeam;
}

function nextUnfinishedSeatClockwise(
  view: PlayingPlayerView,
  fromSeat: SeatIndex,
): SeatIndex | null {
  const playerCount = view.config.playerCount;
  for (let offset = 1; offset < playerCount; offset += 1) {
    const seat = seatAtOffset(fromSeat, offset, playerCount);
    if (seat === undefined) continue;
    const info = getSeatInfo(view, seat);
    if (info !== undefined && !info.isFinished) {
      return seat;
    }
  }
  return null;
}

function predictJiefengSeat(view: PlayingPlayerView, winningSeat: SeatIndex): SeatIndex | null {
  const playerCount = view.config.playerCount;
  if (view.options.jiefengMode === 'teammate') {
    const winningTeam = view.config.seatTeams[winningSeat];
    if (winningTeam !== undefined) {
      for (let offset = 1; offset < playerCount; offset += 1) {
        const seat = seatAtOffset(winningSeat, offset, playerCount);
        if (seat === undefined) continue;
        const info = getSeatInfo(view, seat);
        if (info !== undefined && !info.isFinished && view.config.seatTeams[seat] === winningTeam) {
          return seat;
        }
      }
    }
  }
  return nextUnfinishedSeatClockwise(view, winningSeat);
}

function getActiveSeatsAfterMe(
  view: PlayingPlayerView,
  viewerSeat: SeatIndex,
  winningSeat: SeatIndex,
): {
  readonly activeOpponents: readonly SeatPublicInfo[];
  readonly activeTeammates: readonly SeatPublicInfo[];
} {
  const passedSet = new Set<SeatIndex>(view.trick?.passedSeats ?? []);
  const activeOpponents: SeatPublicInfo[] = [];
  const activeTeammates: SeatPublicInfo[] = [];
  const playerCount = view.config.playerCount;

  for (let offset = 1; offset < playerCount; offset += 1) {
    const seat = seatAtOffset(viewerSeat, offset, playerCount);
    if (seat === undefined || seat === winningSeat) {
      break;
    }
    const info = getSeatInfo(view, seat);
    if (info === undefined || info.isFinished || passedSet.has(seat)) {
      continue;
    }
    if (isOpponentSeat(view, seat)) {
      activeOpponents.push(info);
    } else if (isTeammateSeat(view, viewerSeat, seat)) {
      activeTeammates.push(info);
    }
  }

  return { activeOpponents, activeTeammates };
}

function buildTableContext(view: PlayingPlayerView, viewerSeat: SeatIndex): TableContext {
  const nextSeat = nextUnfinishedSeatClockwise(view, viewerSeat);
  const nextInfo = nextSeat !== null ? (getSeatInfo(view, nextSeat) ?? null) : null;

  let minOpponentVisibleCount: number | null = null;
  let minTeammateVisibleCount: number | null = null;
  let ourUnfinishedCount = 0;
  let oppUnfinishedCount = 0;
  let anyUnfinishedOpponentHasSingle = false;

  for (const info of view.seats) {
    if (info.isFinished) continue;
    if (info.team === view.viewerTeam) {
      ourUnfinishedCount += 1;
      if (info.seat !== viewerSeat && info.visibleCardCount !== null) {
        if (minTeammateVisibleCount === null || info.visibleCardCount < minTeammateVisibleCount) {
          minTeammateVisibleCount = info.visibleCardCount;
        }
      }
    } else {
      oppUnfinishedCount += 1;
      if (info.visibleCardCount !== null) {
        if (info.visibleCardCount === 1) {
          anyUnfinishedOpponentHasSingle = true;
        }
        if (minOpponentVisibleCount === null || info.visibleCardCount < minOpponentVisibleCount) {
          minOpponentVisibleCount = info.visibleCardCount;
        }
      }
    }
  }

  const firstFinisher = view.finishOrder[0];
  const firstFinisherTeam =
    firstFinisher !== undefined ? (view.config.seatTeams[firstFinisher] ?? null) : null;

  return {
    viewerSeat,
    nextUnfinishedSeat: nextSeat,
    nextUnfinishedInfo: nextInfo,
    nextUnfinishedIsOpponent: nextSeat !== null && isOpponentSeat(view, nextSeat),
    nextUnfinishedIsTeammate: nextSeat !== null && isTeammateSeat(view, viewerSeat, nextSeat),
    minOpponentVisibleCount,
    minTeammateVisibleCount,
    ourUnfinishedCount,
    oppUnfinishedCount,
    firstFinisherTeam,
    anyUnfinishedOpponentHasSingle,
  };
}

function buildHandProfile(hand: readonly Card[]): HandProfile {
  const rankCounts = new Map<RegularRank, number>();
  const suitCounts: Record<Suit, number> = {
    spades: 0,
    hearts: 0,
    clubs: 0,
    diamonds: 0,
  };

  for (const card of hand) {
    if (card.kind === 'regular') {
      rankCounts.set(card.rank, (rankCounts.get(card.rank) ?? 0) + 1);
      suitCounts[card.suit] += 1;
    }
  }

  return { rankCounts, suitCounts };
}

function buildBossTracker(view: PlayingPlayerView): BossTracker {
  let seenBigJokers = 0;
  let seenSmallJokers = 0;
  let seenTrumps = 0;

  const inspect = (cards: readonly Card[]): void => {
    for (const card of cards) {
      if (card.kind === 'joker') {
        if (card.joker === 'big') {
          seenBigJokers += 1;
        } else {
          seenSmallJokers += 1;
        }
      } else if (card.rank === view.trumpRank) {
        seenTrumps += 1;
      }
    }
  };

  inspect(view.playedCards);
  inspect(view.hand);

  return {
    unseenBigJokers: Math.max(0, view.config.deckCount - seenBigJokers),
    unseenSmallJokers: Math.max(0, view.config.deckCount - seenSmallJokers),
    unseenTrumps: Math.max(0, view.config.deckCount * 4 - seenTrumps),
    deckCount: view.config.deckCount,
  };
}

function isBossPlay(play: EvaluatedPlay, tracker: BossTracker): boolean {
  if (play.road === 1) {
    if (play.power === 14) return true;
    if (play.power === 13) return tracker.unseenBigJokers === 0;
    if (play.power === 12) {
      return tracker.unseenBigJokers === 0 && tracker.unseenSmallJokers === 0;
    }
    if (play.power === 11) {
      return (
        tracker.unseenBigJokers === 0 &&
        tracker.unseenSmallJokers === 0 &&
        tracker.unseenTrumps === 0
      );
    }
    return false;
  }

  if (play.road === 2) {
    if (play.power === 14) return true;
    if (play.power === 13) return tracker.unseenBigJokers < 2;
    if (play.power === 12) {
      return tracker.unseenBigJokers + tracker.unseenSmallJokers < 2;
    }
    return false;
  }

  if (play.road === 3) {
    if (play.power === 14) return true;
    if (play.power === 13) {
      return tracker.deckCount === 2 || tracker.unseenBigJokers < 3;
    }
    if (play.power === 12) {
      return tracker.unseenBigJokers + tracker.unseenSmallJokers < 3;
    }
    return false;
  }

  if (play.categoryTier === 6) {
    return (play.compareKey[0] ?? 0) >= 12;
  }
  return false;
}

function countPlayJokers(play: EvaluatedPlay): {
  readonly big: number;
  readonly small: number;
  readonly total: number;
} {
  let big = 0;
  let small = 0;
  for (const card of play.cards) {
    if (card.kind === 'joker') {
      if (card.joker === 'big') {
        big += 1;
      } else {
        small += 1;
      }
    }
  }
  return { big, small, total: big + small };
}

function playStrength(play: EvaluatedPlay): number {
  if (play.road !== 5) {
    return (play.power / 14) * 100;
  }

  const key0 = play.compareKey[0] ?? 0;
  switch (play.categoryTier) {
    case 1:
      return ((key0 - 5) / 9) * 18;
    case 2:
      return 20 + (key0 / 12) * 16;
    case 3:
      return 38 + (key0 / 12) * 16;
    case 4:
      return 58 + (key0 / 12) * 16;
    case 5:
      return 78 + ((key0 - 5) / 9) * 12;
    case 6:
      return 92 + (key0 / 14) * 8;
  }
}

function playResourceCost(play: EvaluatedPlay, trumpRank: RegularRank): number {
  let cost = 0;
  for (const card of play.cards) {
    const power = effectiveRankPower(cardEffectiveRank(card), trumpRank);
    if (power === 14) {
      cost += 34;
    } else if (power === 13) {
      cost += 24;
    } else if (power === 12) {
      cost += 10;
    } else if (power === 11) {
      cost += 4;
    }
  }

  if (play.road === 5) {
    if (play.categoryTier === 6) {
      cost += 42;
    } else if (play.categoryTier === 5) {
      cost += 30;
    } else if (play.categoryTier === 4) {
      cost += 20;
    }
  }

  cost += play.substitutions.length * 6;
  return cost;
}

function conservationMultiplier(urgency: number, remainingAfterPlay: number): number {
  if (urgency >= 0.85 || remainingAfterPlay <= 3) return 0.15;
  if (urgency >= 0.65 || remainingAfterPlay <= 6) return 0.42;
  if (remainingAfterPlay <= 11) return 0.72;
  return 1.0;
}

function structuralBreakagePenalty(
  play: EvaluatedPlay,
  profile: HandProfile,
  trumpRank: RegularRank,
): number {
  const usedRanks = new Map<RegularRank, number>();
  const usedSuits: Record<Suit, number> = {
    spades: 0,
    hearts: 0,
    clubs: 0,
    diamonds: 0,
  };

  for (const card of play.cards) {
    if (card.kind === 'regular') {
      usedRanks.set(card.rank, (usedRanks.get(card.rank) ?? 0) + 1);
      usedSuits[card.suit] += 1;
    }
  }

  let penalty = 0;
  for (const [rank, used] of usedRanks) {
    const total = profile.rankCounts.get(rank) ?? 0;
    if (used < total) {
      const power = effectiveRankPower(rank, trumpRank);
      if (total >= 5) {
        penalty += 28;
      } else if (total === 4) {
        penalty += 18;
      } else if (total === 3) {
        penalty += power >= 10 ? 21 : 16;
      } else if (total === 2) {
        penalty += power >= 10 ? 17 : 12;
      }
    }
  }

  if (play.road < 5) {
    const suits: readonly Suit[] = ['spades', 'hearts', 'clubs', 'diamonds'];
    for (const suit of suits) {
      if (profile.suitCounts[suit] === 5 && usedSuits[suit] > 0) {
        penalty += 7;
      }
    }
  }

  return penalty;
}

function preScoreLead(
  play: EvaluatedPlay,
  view: PlayingPlayerView,
  context: TableContext,
  profile: HandProfile,
  difficulty: 'normal' | 'hard',
): number {
  const jokers = countPlayJokers(play);
  const remainingAfter = view.hand.length - play.cards.length;
  const isHard = difficulty === 'hard';

  let leadUrgency = 0.25;
  if (context.minOpponentVisibleCount !== null) {
    if (context.minOpponentVisibleCount <= 2) {
      leadUrgency = 0.88;
    } else if (context.minOpponentVisibleCount <= 4) {
      leadUrgency = 0.68;
    }
  }
  if (context.oppUnfinishedCount === 1 && context.firstFinisherTeam !== view.viewerTeam) {
    leadUrgency = Math.min(1, leadUrgency + 0.2);
  }

  let score = 0;
  if (play.road === 5) {
    if (play.categoryTier <= 3) {
      score += jokers.total === 0 ? 24 : 10;
    } else {
      score += remainingAfter <= 4 ? 12 : -8;
    }
  } else if (play.road === 3) {
    score += jokers.total === 0 ? 15 : 4;
  } else if (play.road === 2) {
    score += jokers.total === 0 ? 10 : 1;
  } else {
    score += 3;
  }

  score -= playStrength(play) * 0.28;
  score -= playResourceCost(play, view.trumpRank) * conservationMultiplier(leadUrgency, remainingAfter);
  score -= structuralBreakagePenalty(play, profile, view.trumpRank);

  const nextCount = context.nextUnfinishedInfo?.visibleCardCount ?? null;
  if (context.nextUnfinishedIsOpponent && nextCount !== null) {
    const scale = isHard ? 1.0 : 0.65;
    if (nextCount === 1) {
      if (play.road === 1) {
        if (play.power <= 8) {
          score -= 72 * scale;
        } else if (play.power <= 10) {
          score -= 46 * scale;
        } else if (play.power === 11) {
          score += 10 * scale;
        } else {
          score += 18 * scale;
        }
      } else {
        score += 32 * scale;
      }
    } else if (nextCount === 2) {
      if (play.road === 2 && play.power <= 10) {
        score -= 38 * scale;
      } else if (play.road === 3 || play.road === 5) {
        score += 18 * scale;
      }
    } else if (nextCount === 3) {
      if (play.road === 3 && play.power <= 10) {
        score -= 30 * scale;
      } else if (play.road === 5) {
        score += 16 * scale;
      }
    } else if (nextCount === 5) {
      if (play.road === 5 && play.categoryTier <= 2) {
        score -= 24 * scale;
      }
    }
  }

  if (context.anyUnfinishedOpponentHasSingle && (!context.nextUnfinishedIsOpponent || nextCount !== 1)) {
    if (play.road === 1 && play.power <= 9) {
      score -= isHard ? 24 : 14;
    }
  }

  if (context.nextUnfinishedIsTeammate && nextCount !== null) {
    if (nextCount === 1 && play.road === 1 && play.power <= 10) {
      const feedScale = isHard ? 1.0 : 0.45;
      score += (48 - play.power * 4.2) * feedScale;
    } else if (isHard && nextCount === 2 && play.road === 2 && play.power <= 8 && jokers.total === 0) {
      score += 24 - play.power * 2.0;
    } else if (isHard && nextCount === 3 && play.road === 3 && play.power <= 7 && jokers.total === 0) {
      score += 16 - play.power * 1.4;
    }
  }

  return score;
}

function buildLeadShortlist(scored: readonly ScoredCandidate[], maxCount: number): readonly ScoredCandidate[] {
  const chosen: ScoredCandidate[] = [];
  const chosenPlays = new Set<EvaluatedPlay>();

  for (const road of ROADS) {
    let bestForRoad: ScoredCandidate | null = null;
    for (const item of scored) {
      if (item.play.road === road) {
        if (bestForRoad === null || item.preScore > bestForRoad.preScore) {
          bestForRoad = item;
        }
      }
    }
    if (bestForRoad !== null && !chosenPlays.has(bestForRoad.play)) {
      chosen.push(bestForRoad);
      chosenPlays.add(bestForRoad.play);
    }
  }

  const byScore = [...scored].sort((a, b) => b.preScore - a.preScore);
  for (const item of byScore) {
    if (chosen.length >= maxCount) break;
    if (!chosenPlays.has(item.play)) {
      chosen.push(item);
      chosenPlays.add(item.play);
    }
  }

  return chosen;
}

function selectLeadAction(
  view: PlayingPlayerView,
  viewerSeat: SeatIndex,
  difficulty: AiDifficulty,
  rng: Rng,
  context: TableContext,
): GameAction {
  const candidates = enumerateLeadPlays(view.hand, view.trumpRank, view.options);
  const firstCandidate = candidates[0];
  if (firstCandidate === undefined) {
    const firstCard = view.hand[0];
    if (firstCard === undefined) {
      throw new Error('手牌为空，无法出牌');
    }
    return { type: 'play', seat: viewerSeat, cardIds: [firstCard.id] };
  }

  if (candidates.length === 1) {
    return {
      type: 'play',
      seat: viewerSeat,
      cardIds: firstCandidate.cards.map((card) => card.id),
    };
  }

  if (difficulty === 'easy') {
    const nonJokerCandidates = candidates.filter((play) => countPlayJokers(play).total === 0);
    const pool = nonJokerCandidates.length > 0 ? nonJokerCandidates : candidates;

    if (rng.next() < 0.45) {
      const singlesAndPairs = pool.filter((play) => play.road === 1 || play.road === 2);
      const widePool = singlesAndPairs.length > 0 ? singlesAndPairs : pool;
      const limit = Math.min(10, widePool.length);
      const picked = widePool[rng.nextInt(limit)] ?? firstCandidate;
      return {
        type: 'play',
        seat: viewerSeat,
        cardIds: picked.cards.map((card) => card.id),
      };
    }

    const limit = Math.min(6, pool.length);
    const picked = pool[rng.nextInt(limit)] ?? firstCandidate;
    return {
      type: 'play',
      seat: viewerSeat,
      cardIds: picked.cards.map((card) => card.id),
    };
  }

  const profile = buildHandProfile(view.hand);
  const scored: ScoredCandidate[] = candidates.map((play) => ({
    play,
    preScore: preScoreLead(play, view, context, profile, difficulty),
  }));

  if (difficulty === 'normal') {
    let best = scored[0];
    if (best === undefined) {
      return {
        type: 'play',
        seat: viewerSeat,
        cardIds: firstCandidate.cards.map((card) => card.id),
      };
    }

    if (view.hand.length <= 6) {
      const baseAnalysis = analyzeHand(view.hand, view.trumpRank, view.options);
      const shortlist = buildLeadShortlist(scored, 4);
      let bestFinal = -Infinity;
      let bestPlay = best.play;
      for (const item of shortlist) {
        const remaining = removeCardsFromHand(
          view.hand,
          item.play.cards.map((card) => card.id),
        );
        const residual = analyzeHand(remaining, view.trumpRank, view.options);
        const finalScore = item.preScore + (residual.handScore - baseAnalysis.handScore) * 0.65;
        if (finalScore > bestFinal) {
          bestFinal = finalScore;
          bestPlay = item.play;
        }
      }
      return {
        type: 'play',
        seat: viewerSeat,
        cardIds: bestPlay.cards.map((card) => card.id),
      };
    }

    for (const item of scored) {
      if (item.preScore > best.preScore) {
        best = item;
      }
    }
    return {
      type: 'play',
      seat: viewerSeat,
      cardIds: best.play.cards.map((card) => card.id),
    };
  }

  const baseAnalysis = analyzeHand(view.hand, view.trumpRank, view.options);
  const tracker = buildBossTracker(view);
  const baseLeadShortlist = buildLeadShortlist(scored, 10);
  const leadShortlistKeys = new Set(baseLeadShortlist.map((item) => playCardIdsKey(item.play)));
  const shortlist: ScoredCandidate[] = [...baseLeadShortlist];
  for (const group of baseAnalysis.groups) {
    const key = playCardIdsKey(group.play);
    if (!leadShortlistKeys.has(key)) {
      leadShortlistKeys.add(key);
      shortlist.push({
        play: group.play,
        preScore: preScoreLead(group.play, view, context, profile, difficulty),
      });
    }
  }

  const leadLowUrgency =
    (context.minOpponentVisibleCount === null || context.minOpponentVisibleCount > 5) &&
    !(context.oppUnfinishedCount === 1 && context.firstFinisherTeam !== view.viewerTeam);

  let bestScore = -Infinity;
  let bestPlays: EvaluatedPlay[] = [];

  for (const item of shortlist) {
    const remaining = removeCardsFromHand(
      view.hand,
      item.play.cards.map((card) => card.id),
    );
    const residual = analyzeHand(remaining, view.trumpRank, view.options);
    const rawLeadDelta = residual.handScore - baseAnalysis.handScore;
    const expectedLeadDelta = 18.0 + item.play.cards.length * 0.8;
    const earlyLeadWild =
      item.play.substitutions.length > 0 && leadLowUrgency && remaining.length > 5;
    const leadDelta = earlyLeadWild ? Math.min(rawLeadDelta, expectedLeadDelta) : rawLeadDelta;
    let finalScore = item.preScore + leadDelta * 0.9;
    if (earlyLeadWild) {
      const jokers = countPlayJokers(item.play);
      if (jokers.big > 0) {
        finalScore -= jokers.big * 26;
      }
      if (jokers.small > 0) {
        finalScore -= jokers.small * 10;
      }
    }

    if (residual.turnsToEmpty === 1) {
      if (isBossPlay(item.play, tracker) || playStrength(item.play) >= 85) {
        finalScore += 56;
      } else {
        finalScore += 16;
      }
    } else if (residual.turnsToEmpty === 2 && isBossPlay(item.play, tracker)) {
      finalScore += 10;
    }

    if (finalScore > bestScore + 1e-6) {
      bestScore = finalScore;
      bestPlays = [item.play];
    } else if (Math.abs(finalScore - bestScore) <= 1e-6) {
      bestPlays.push(item.play);
    }
  }

  const chosenPlay =
    bestPlays.length > 1
      ? (bestPlays[rng.nextInt(bestPlays.length)] ?? bestPlays[0])
      : bestPlays[0];
  const resolved = chosenPlay ?? firstCandidate;

  return {
    type: 'play',
    seat: viewerSeat,
    cardIds: resolved.cards.map((card) => card.id),
  };
}

function computeRespondUrgency(
  view: PlayingPlayerView,
  context: TableContext,
  winnerInfo: SeatPublicInfo | undefined,
  activeTeammatesCount: number,
  target: EvaluatedPlay,
): number {
  const winnerCount = winnerInfo?.visibleCardCount ?? null;
  let urgency = 0.24;
  if (winnerCount === 1) {
    urgency = 0.96;
  } else if (winnerCount === 2) {
    urgency = 0.88;
  } else if (winnerCount === 3) {
    urgency = 0.74;
  } else if (winnerCount !== null && winnerCount <= 5) {
    urgency = 0.6;
  } else if (winnerCount !== null && winnerCount <= 8) {
    urgency = 0.4;
  }

  if (context.oppUnfinishedCount === 1) {
    urgency += 0.25;
  }
  if (
    context.firstFinisherTeam !== null &&
    context.firstFinisherTeam !== view.viewerTeam &&
    winnerCount !== null &&
    winnerCount <= 5
  ) {
    urgency += 0.15;
  }
  if (context.ourUnfinishedCount === 1 && view.hand.length <= 6) {
    urgency += 0.25;
  }
  if (target.road === 5) {
    urgency += 0.08;
  }
  if (activeTeammatesCount > 0 && urgency < 0.7) {
    urgency -= 0.1;
  }

  return Math.max(0.1, Math.min(1.0, urgency));
}

function preScoreRespond(
  play: EvaluatedPlay,
  target: EvaluatedPlay,
  view: PlayingPlayerView,
  profile: HandProfile,
  urgency: number,
  activeOpponents: readonly SeatPublicInfo[],
  anyActiveOpponentHasSingle: boolean,
  difficulty: 'normal' | 'hard',
): number {
  const remainingAfter = view.hand.length - play.cards.length;
  const cost = playResourceCost(play, view.trumpRank);
  const mult = conservationMultiplier(urgency, remainingAfter);
  const isHard = difficulty === 'hard';

  let score = (isHard ? 0 : play.cards.length * 4.5) - cost * mult;
  score -= structuralBreakagePenalty(play, profile, view.trumpRank) * (isHard ? 0.25 : 1.0);

  if (play.road === 1 && target.road === 1 && anyActiveOpponentHasSingle) {
    const scale = isHard ? 1.0 : 0.75;
    if (play.power <= 9) {
      score -= 44 * scale;
    } else if (play.power === 10) {
      score += 12 * scale;
    } else {
      score += 32 * scale;
    }
  } else {
    const overkillWeight = activeOpponents.length === 0 ? 0.24 : 0.14;
    score -= Math.max(0, playStrength(play) - playStrength(target)) * overkillWeight;

    const hasLowActiveOpponent = activeOpponents.some(
      (info) => info.visibleCardCount !== null && info.visibleCardCount <= 4,
    );
    if (hasLowActiveOpponent && playStrength(play) >= 72) {
      score += isHard ? 10 : 6;
    }
  }

  return score;
}

function buildRespondShortlist(
  scored: readonly ScoredCandidate[],
  maxCount: number,
  includeStrongestBlock: boolean,
): readonly ScoredCandidate[] {
  const chosen: ScoredCandidate[] = [];
  const chosenPlays = new Set<EvaluatedPlay>();

  const cheapest = scored[0];
  if (cheapest !== undefined) {
    chosen.push(cheapest);
    chosenPlays.add(cheapest.play);
  }

  if (includeStrongestBlock) {
    let strongest: ScoredCandidate | null = null;
    for (const item of scored) {
      if (strongest === null || playStrength(item.play) > playStrength(strongest.play)) {
        strongest = item;
      }
    }
    if (strongest !== null && !chosenPlays.has(strongest.play)) {
      chosen.push(strongest);
      chosenPlays.add(strongest.play);
    }
  }

  const byScore = [...scored].sort((a, b) => b.preScore - a.preScore);
  for (const item of byScore) {
    if (chosen.length >= maxCount) break;
    if (!chosenPlays.has(item.play)) {
      chosen.push(item);
      chosenPlays.add(item.play);
    }
  }

  return chosen;
}

function evaluateBestRespondCandidate(
  scored: readonly ScoredCandidate[],
  view: PlayingPlayerView,
  difficulty: 'normal' | 'hard',
  rng: Rng,
  includeStrongestBlock: boolean,
  baseAnalysis: HandAnalysis | null,
  tracker: BossTracker | null,
  urgency: number,
): { readonly play: EvaluatedPlay; readonly score: number } | null {
  if (scored.length === 0) {
    return null;
  }

  if (difficulty === 'normal' || baseAnalysis === null) {
    let best = scored[0];
    if (best === undefined) return null;
    for (const item of scored) {
      if (item.preScore > best.preScore) {
        best = item;
      }
    }
    return { play: best.play, score: best.preScore };
  }

  const hasNaturalBeat = scored.some((item) => countPlayJokers(item.play).total === 0);
  const shortlist = buildRespondShortlist(scored, 8, includeStrongestBlock);
  let bestScore = -Infinity;
  let bestPlays: EvaluatedPlay[] = [];

  for (const item of shortlist) {
    const remaining = removeCardsFromHand(
      view.hand,
      item.play.cards.map((card) => card.id),
    );
    const residual = analyzeHand(remaining, view.trumpRank, view.options);
    const rawDelta = residual.handScore - baseAnalysis.handScore;
    const expectedOneTurnDelta = 18.0 + item.play.cards.length * 0.8;
    const lowUrgencyWild =
      item.play.substitutions.length > 0 && urgency < 0.6 && remaining.length > 5;
    const cappedDelta = lowUrgencyWild ? Math.min(rawDelta, expectedOneTurnDelta) : rawDelta;
    let finalScore = item.preScore + cappedDelta * 0.9;
    if (lowUrgencyWild) {
      const jokers = countPlayJokers(item.play);
      if (jokers.big > 0) {
        finalScore -= jokers.big * (hasNaturalBeat ? 36 : 28);
      }
      if (jokers.small > 0) {
        finalScore -= jokers.small * (hasNaturalBeat ? 16 : 8);
      }
    }

    if (residual.turnsToEmpty === 1) {
      finalScore += 55;
    } else if (residual.turnsToEmpty === 2) {
      finalScore += 20;
    }
    if (tracker !== null && isBossPlay(item.play, tracker) && includeStrongestBlock) {
      finalScore += 10;
    }

    if (finalScore > bestScore + 1e-6) {
      bestScore = finalScore;
      bestPlays = [item.play];
    } else if (Math.abs(finalScore - bestScore) <= 1e-6) {
      bestPlays.push(item.play);
    }
  }

  const picked =
    bestPlays.length > 1
      ? (bestPlays[rng.nextInt(bestPlays.length)] ?? bestPlays[0])
      : bestPlays[0];
  if (picked === undefined) {
    return null;
  }
  return { play: picked, score: bestScore };
}

function selectRespondAction(
  view: PlayingPlayerView,
  viewerSeat: SeatIndex,
  difficulty: AiDifficulty,
  rng: Rng,
  context: TableContext,
): GameAction {
  const trick = view.trick;
  if (trick === null) {
    return selectLeadAction(view, viewerSeat, difficulty, rng, context);
  }

  const target = trick.currentWinningPlay;
  const beatingPlays = findBeatingPlays(view.hand, target, view.trumpRank, view.options);
  if (beatingPlays.length === 0) {
    return { type: 'pass', seat: viewerSeat };
  }

  for (const play of beatingPlays) {
    if (play.cards.length === view.hand.length) {
      return {
        type: 'play',
        seat: viewerSeat,
        cardIds: play.cards.map((card) => card.id),
      };
    }
  }

  const winnerSeat = trick.currentWinningSeat;
  const winnerInfo = getSeatInfo(view, winnerSeat);
  const { activeOpponents, activeTeammates } = getActiveSeatsAfterMe(view, viewerSeat, winnerSeat);

  if (isTeammateSeat(view, viewerSeat, winnerSeat)) {
    if (difficulty === 'easy') {
      return { type: 'pass', seat: viewerSeat };
    }

    if (winnerInfo !== undefined && winnerInfo.isFinished) {
      const jiefengSeat = predictJiefengSeat(view, winnerSeat);
      if (jiefengSeat === null || !isOpponentSeat(view, jiefengSeat)) {
        return { type: 'pass', seat: viewerSeat };
      }

      const jiefengInfo = getSeatInfo(view, jiefengSeat);
      const jiefengCount = jiefengInfo?.visibleCardCount ?? null;
      const urgentJiefeng =
        (jiefengCount !== null && jiefengCount <= 4) || context.oppUnfinishedCount === 1;
      const urgency = urgentJiefeng ? 0.8 : 0.42;
      const filtered = beatingPlays.filter((play) => {
        const jokers = countPlayJokers(play);
        return jokers.total <= 1 || (jiefengCount !== null && jiefengCount <= 2);
      });
      if (filtered.length === 0) {
        return { type: 'pass', seat: viewerSeat };
      }

      const profile = buildHandProfile(view.hand);
      const scored: ScoredCandidate[] = filtered.map((play) => ({
        play,
        preScore: preScoreRespond(
          play,
          target,
          view,
          profile,
          urgency,
          activeOpponents,
          context.anyUnfinishedOpponentHasSingle,
          difficulty,
        ),
      }));
      const baseAnalysis =
        difficulty === 'hard' ? analyzeHand(view.hand, view.trumpRank, view.options) : null;
      const tracker = difficulty === 'hard' ? buildBossTracker(view) : null;
      const best = evaluateBestRespondCandidate(
        scored,
        view,
        difficulty,
        rng,
        urgentJiefeng,
        baseAnalysis,
        tracker,
        urgency,
      );
      const passBaseline = -(urgency * (difficulty === 'hard' ? 38 : 26));
      if (best !== null && best.score >= passBaseline) {
        return {
          type: 'play',
          seat: viewerSeat,
          cardIds: best.play.cards.map((card) => card.id),
        };
      }
      return { type: 'pass', seat: viewerSeat };
    }

    const teammateLow =
      winnerInfo !== undefined &&
      winnerInfo.visibleCardCount !== null &&
      winnerInfo.visibleCardCount <= 3;
    const dangerThreshold =
      difficulty === 'hard' ? (context.oppUnfinishedCount === 1 ? 5 : 3) : 2;
    const dangerousOppBehind = activeOpponents.some(
      (info) => info.visibleCardCount !== null && info.visibleCardCount <= dangerThreshold,
    );
    const weakTargetThreshold = difficulty === 'hard' ? 52 : 42;

    if (!teammateLow && dangerousOppBehind && playStrength(target) < weakTargetThreshold) {
      const extremeDanger = activeOpponents.some(
        (info) => info.visibleCardCount !== null && info.visibleCardCount <= 2,
      );
      const blockers = beatingPlays.filter((play) => {
        const jokers = countPlayJokers(play);
        return playStrength(play) >= 72 && (jokers.total <= 1 || extremeDanger);
      });

      if (blockers.length > 0) {
        const urgency = extremeDanger ? 0.9 : 0.72;
        const profile = buildHandProfile(view.hand);
        const scored: ScoredCandidate[] = blockers.map((play) => ({
          play,
          preScore: preScoreRespond(
            play,
            target,
            view,
            profile,
            urgency,
            activeOpponents,
            context.anyUnfinishedOpponentHasSingle,
            difficulty,
          ),
        }));
        const baseAnalysis =
          difficulty === 'hard' ? analyzeHand(view.hand, view.trumpRank, view.options) : null;
        const tracker = difficulty === 'hard' ? buildBossTracker(view) : null;
        const best = evaluateBestRespondCandidate(
          scored,
          view,
          difficulty,
          rng,
          true,
          baseAnalysis,
          tracker,
          urgency,
        );
        const overtakeThreshold = -(urgency * 30) + 6;
        if (best !== null && best.score >= overtakeThreshold) {
          return {
            type: 'play',
            seat: viewerSeat,
            cardIds: best.play.cards.map((card) => card.id),
          };
        }
      }
    }

    return { type: 'pass', seat: viewerSeat };
  }

  if (difficulty === 'easy') {
    const winnerCount = winnerInfo?.visibleCardCount ?? null;
    const cheapest = beatingPlays[0];
    if (cheapest === undefined) {
      return { type: 'pass', seat: viewerSeat };
    }
    if (winnerCount !== null && winnerCount <= 2) {
      return {
        type: 'play',
        seat: viewerSeat,
        cardIds: cheapest.cards.map((card) => card.id),
      };
    }
    if (rng.next() < 0.28) {
      return { type: 'pass', seat: viewerSeat };
    }
    const limit = Math.min(5, beatingPlays.length);
    const chosen = beatingPlays[rng.nextInt(limit)] ?? cheapest;
    return {
      type: 'play',
      seat: viewerSeat,
      cardIds: chosen.cards.map((card) => card.id),
    };
  }

  let extraUrgency = 0;
  if (winnerInfo !== undefined && winnerInfo.isFinished) {
    const jiefengSeat = predictJiefengSeat(view, winnerSeat);
    if (jiefengSeat !== null && !isOpponentSeat(view, jiefengSeat) && activeOpponents.length === 0) {
      return { type: 'pass', seat: viewerSeat };
    }
    if (jiefengSeat !== null && isOpponentSeat(view, jiefengSeat)) {
      extraUrgency = 0.25;
    }
  }

  const urgency = Math.min(
    1.0,
    computeRespondUrgency(view, context, winnerInfo, activeTeammates.length, target) + extraUrgency,
  );
  const passScore = -urgency * 52;
  const profile = buildHandProfile(view.hand);
  const anySingleDanger = context.anyUnfinishedOpponentHasSingle && target.road === 1;

  const scored: ScoredCandidate[] = beatingPlays.map((play) => ({
    play,
    preScore: preScoreRespond(
      play,
      target,
      view,
      profile,
      urgency,
      activeOpponents,
      context.anyUnfinishedOpponentHasSingle,
      difficulty,
    ),
  }));

  const baseAnalysis =
    difficulty === 'hard' ? analyzeHand(view.hand, view.trumpRank, view.options) : null;
  if (baseAnalysis !== null) {
    const existingKeys = new Set(scored.map((item) => playCardIdsKey(item.play)));
    for (const group of baseAnalysis.groups) {
      if (group.play.road === target.road && canBeat(group.play, target, view.options)) {
        const key = playCardIdsKey(group.play);
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          scored.push({
            play: group.play,
            preScore: preScoreRespond(
              group.play,
              target,
              view,
              profile,
              urgency,
              activeOpponents,
              context.anyUnfinishedOpponentHasSingle,
              difficulty,
            ),
          });
        }
      }
    }
  }
  const tracker = difficulty === 'hard' ? buildBossTracker(view) : null;
  const best = evaluateBestRespondCandidate(
    scored,
    view,
    difficulty,
    rng,
    anySingleDanger || urgency >= 0.72,
    baseAnalysis,
    tracker,
    urgency,
  );

  if (best !== null && best.score >= passScore) {
    return {
      type: 'play',
      seat: viewerSeat,
      cardIds: best.play.cards.map((card) => card.id),
    };
  }

  return { type: 'pass', seat: viewerSeat };
}

function decidePlayingAction(
  view: PlayingPlayerView,
  viewerSeat: SeatIndex,
  difficulty: AiDifficulty,
  rng: Rng,
): GameAction {
  if (view.currentTurnSeat !== viewerSeat) {
    throw new Error(`当前未轮到座位 ${viewerSeat} 行动`);
  }
  if (view.hand.length === 0) {
    throw new Error(`座位 ${viewerSeat} 手牌为空，无可执行操作`);
  }

  const handLen = view.hand.length;
  if (handLen === 1 || handLen === 2 || handLen === 3 || handLen === 5) {
    const oneShot = evaluatePlay(view.hand, view.trumpRank, view.options);
    if (oneShot.ok) {
      if (
        view.trick === null ||
        canBeat(oneShot.value, view.trick.currentWinningPlay, view.options)
      ) {
        return {
          type: 'play',
          seat: viewerSeat,
          cardIds: view.hand.map((card) => card.id),
        };
      }
    }
  }

  const context = buildTableContext(view, viewerSeat);
  if (view.trick === null) {
    return selectLeadAction(view, viewerSeat, difficulty, rng, context);
  }
  return selectRespondAction(view, viewerSeat, difficulty, rng, context);
}

function decideTributeAction(
  view: TributePlayerView,
  viewerSeat: SeatIndex,
  difficulty: AiDifficulty,
  rng: Rng,
): GameAction {
  const requirement = view.tribute.myRequirement;
  if (requirement === null || requirement.giverSeat !== viewerSeat) {
    throw new Error(`座位 ${viewerSeat} 当前没有待完成的进贡义务`);
  }

  const eligibleSet = new Set(requirement.eligibleCardIds);
  const eligibleCards = view.hand.filter((card) => eligibleSet.has(card.id));
  const firstEligible = eligibleCards[0];
  if (firstEligible === undefined) {
    throw new Error(`座位 ${viewerSeat} 手牌中不存在合法的进贡牌`);
  }

  if (eligibleCards.length === 1) {
    return {
      type: 'submit_tribute',
      seat: viewerSeat,
      cardId: firstEligible.id,
    };
  }

  if (difficulty === 'easy') {
    const picked = eligibleCards[rng.nextInt(eligibleCards.length)] ?? firstEligible;
    return {
      type: 'submit_tribute',
      seat: viewerSeat,
      cardId: picked.id,
    };
  }

  if (difficulty === 'normal') {
    const profile = buildHandProfile(view.hand);
    const sorted = [...eligibleCards].sort((a, b) => {
      const suitCountA = a.kind === 'regular' ? profile.suitCounts[a.suit] : 99;
      const suitCountB = b.kind === 'regular' ? profile.suitCounts[b.suit] : 99;
      if (suitCountA !== suitCountB) return suitCountA - suitCountB;
      return compareStrings(a.id, b.id);
    });
    const chosen = sorted[0] ?? firstEligible;
    return {
      type: 'submit_tribute',
      seat: viewerSeat,
      cardId: chosen.id,
    };
  }

  const bestCard = chooseBestTributeCard(
    view.hand,
    requirement.eligibleCardIds,
    view.trumpRank,
    view.options,
  );
  return {
    type: 'submit_tribute',
    seat: viewerSeat,
    cardId: bestCard.id,
  };
}

interface NormalReturnContext {
  readonly profile: HandProfile;
  readonly straightPenalties: ReadonlyMap<RegularRank, number>;
  readonly flushPenalties: Readonly<Record<Suit, number>>;
}

function computeStraightProtectionPenalties(
  rankCounts: ReadonlyMap<RegularRank, number>,
): ReadonlyMap<RegularRank, number> {
  const remaining = new Map<RegularRank, number>(rankCounts);
  const penalties = new Map<RegularRank, number>();
  let totalRegularCards = 0;
  for (const count of rankCounts.values()) {
    totalRegularCards += count;
  }
  const maxIterations = Math.floor(totalRegularCards / 5);

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let bestWindow:
      | readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank]
      | null = null;
    let bestScore = 0;
    let bestPenalty = 0;

    for (const straightWindow of STRAIGHT_WINDOWS) {
      let singletonCount = 0;
      let pairCount = 0;
      let tripleCount = 0;
      let heavyCount = 0;
      let complete = true;

      for (const member of straightWindow) {
        const count = remaining.get(member) ?? 0;
        if (count === 0) {
          complete = false;
          break;
        }
        if (count === 1) {
          singletonCount += 1;
        } else if (count === 2) {
          pairCount += 1;
        } else if (count === 3) {
          tripleCount += 1;
        } else {
          heavyCount += 1;
        }
      }

      if (!complete || heavyCount > 0) continue;

      let candidateScore = 0;
      let candidatePenalty = 0;
      if (singletonCount === 5) {
        candidateScore = 50;
        candidatePenalty = 26;
      } else if (singletonCount === 4 && pairCount === 1) {
        candidateScore = 36;
        candidatePenalty = 22;
      } else if (singletonCount === 4 && tripleCount === 1) {
        candidateScore = 30;
        candidatePenalty = 18;
      } else if (singletonCount === 3 && pairCount === 2) {
        candidateScore = 20;
        candidatePenalty = 8;
      }

      if (candidateScore > bestScore) {
        bestScore = candidateScore;
        bestWindow = straightWindow;
        bestPenalty = candidatePenalty;
      }
    }

    if (bestWindow === null) {
      break;
    }

    for (const member of bestWindow) {
      const prev = remaining.get(member) ?? 0;
      remaining.set(member, Math.max(0, prev - 1));
      if ((rankCounts.get(member) ?? 0) === 1) {
        penalties.set(member, bestPenalty);
      }
    }
  }

  return penalties;
}

function buildNormalReturnContext(hand: readonly Card[]): NormalReturnContext {
  const profile = buildHandProfile(hand);
  const straightPenalties = computeStraightProtectionPenalties(profile.rankCounts);

  const freeSuitSingletons: Record<Suit, number> = {
    spades: 0,
    hearts: 0,
    clubs: 0,
    diamonds: 0,
  };
  const freeSuitPairs: Record<Suit, number> = {
    spades: 0,
    hearts: 0,
    clubs: 0,
    diamonds: 0,
  };

  for (const card of hand) {
    if (card.kind !== 'regular') continue;
    if (straightPenalties.has(card.rank)) continue;
    const rankCount = profile.rankCounts.get(card.rank) ?? 1;
    if (rankCount === 1) {
      freeSuitSingletons[card.suit] += 1;
    } else if (rankCount === 2) {
      freeSuitPairs[card.suit] += 1;
    }
  }

  const flushPenalties: Record<Suit, number> = {
    spades: 0,
    hearts: 0,
    clubs: 0,
    diamonds: 0,
  };
  for (const suit of SUITS) {
    const singles = freeSuitSingletons[suit];
    const pairs = freeSuitPairs[suit];
    if (singles === 5) {
      flushPenalties[suit] = 18;
    } else if (singles === 4 && pairs === 1) {
      flushPenalties[suit] = 12;
    }
  }

  return { profile, straightPenalties, flushPenalties };
}

function scoreNormalReturnCard(
  card: Card,
  context: NormalReturnContext,
  trumpRank: RegularRank,
): number {
  const power = effectiveRankPower(cardEffectiveRank(card), trumpRank);
  let penalty = power * 2.2;
  if (power === 14) {
    penalty = 200;
  } else if (power === 13) {
    penalty = 160;
  } else if (power === 12) {
    penalty = 95;
  } else if (power === 11) {
    penalty = 55;
  } else if (power === 10) {
    penalty = 35;
  }

  let structureBonus = 0;
  if (card.kind === 'regular') {
    const rankCount = context.profile.rankCounts.get(card.rank) ?? 1;
    if (rankCount === 1) {
      structureBonus += 25;
      structureBonus -= context.straightPenalties.get(card.rank) ?? 0;
      structureBonus -= context.flushPenalties[card.suit];
    } else if (rankCount === 2) {
      structureBonus -= 14;
    } else if (rankCount >= 3) {
      structureBonus -= 24;
    }
  }

  return structureBonus - penalty;
}

function decideReturnTributeAction(
  view: ReturnTributePlayerView,
  viewerSeat: SeatIndex,
  difficulty: AiDifficulty,
  rng: Rng,
): GameAction {
  const pending = view.tribute.myPendingReturn;
  if (pending === null || pending.recipientSeat !== viewerSeat) {
    throw new Error(`座位 ${viewerSeat} 当前没有待完成的还贡义务`);
  }

  const firstCard = view.hand[0];
  if (firstCard === undefined) {
    throw new Error(`座位 ${viewerSeat} 手牌为空，无法还贡`);
  }

  if (view.hand.length === 1) {
    return {
      type: 'submit_return_tribute',
      seat: viewerSeat,
      cardId: firstCard.id,
    };
  }

  if (difficulty === 'easy') {
    const nonJokers = view.hand.filter((card) => card.kind === 'regular');
    const pool = nonJokers.length > 0 ? nonJokers : view.hand;
    const sorted = [...pool].sort((a, b) => {
      const powerDiff =
        effectiveRankPower(cardEffectiveRank(a), view.trumpRank) -
        effectiveRankPower(cardEffectiveRank(b), view.trumpRank);
      if (powerDiff !== 0) return powerDiff;
      return compareStrings(a.id, b.id);
    });
    const limit = Math.min(10, sorted.length);
    const chosen = sorted[rng.nextInt(limit)] ?? firstCard;
    return {
      type: 'submit_return_tribute',
      seat: viewerSeat,
      cardId: chosen.id,
    };
  }

  if (difficulty === 'normal') {
    const returnContext = buildNormalReturnContext(view.hand);
    let bestCard = firstCard;
    let bestScore = -Infinity;
    let bestPower = Infinity;
    for (const card of view.hand) {
      const score = scoreNormalReturnCard(card, returnContext, view.trumpRank);
      const power = effectiveRankPower(cardEffectiveRank(card), view.trumpRank);
      if (
        score > bestScore + 1e-9 ||
        (Math.abs(score - bestScore) <= 1e-9 &&
          (power < bestPower || (power === bestPower && compareStrings(card.id, bestCard.id) < 0)))
      ) {
        bestScore = score;
        bestPower = power;
        bestCard = card;
      }
    }
    return {
      type: 'submit_return_tribute',
      seat: viewerSeat,
      cardId: bestCard.id,
    };
  }

  const bestCard = chooseBestReturnCard(view.hand, view.trumpRank, view.options);
  return {
    type: 'submit_return_tribute',
    seat: viewerSeat,
    cardId: bestCard.id,
  };
}

export function decideBotAction(
  view: PlayerView,
  difficulty: AiDifficulty,
  seed: number,
): GameAction {
  const rawView: unknown = view;
  if (typeof rawView !== 'object' || rawView === null || Array.isArray(rawView)) {
    throw new TypeError('无效的玩家视图对象');
  }
  const rawDifficulty: unknown = difficulty;
  if (!isValidDifficulty(rawDifficulty)) {
    throw new RangeError(`无效的 AI 难度: ${String(rawDifficulty)}`);
  }
  const rawSeed: unknown = seed;
  if (typeof rawSeed !== 'number') {
    throw new TypeError('随机种子必须是数字');
  }
  const rawConfig: unknown = view.config;
  if (typeof rawConfig !== 'object' || rawConfig === null || Array.isArray(rawConfig)) {
    throw new TypeError('无效的对局配置对象');
  }
  const rawPlayerCount: unknown = view.config.playerCount;
  if (rawPlayerCount !== 4 && rawPlayerCount !== 6) {
    throw new RangeError(`无效的玩家人数配置: ${String(rawPlayerCount)}`);
  }
  const rawSeatTeams: unknown = view.config.seatTeams;
  if (!Array.isArray(rawSeatTeams)) {
    throw new TypeError('无效的队伍座位配置');
  }
  if (rawSeatTeams.length !== rawPlayerCount) {
    throw new RangeError(`无效的队伍座位配置长度: ${rawSeatTeams.length}`);
  }
  for (let i = 0; i < rawSeatTeams.length; i += 1) {
    const team: unknown = rawSeatTeams[i];
    if (team !== 0 && team !== 1) {
      throw new RangeError(`无效的队伍编号: ${String(team)}`);
    }
  }
  const rawSeat: unknown = view.viewerSeat;
  if (
    typeof rawSeat !== 'number' ||
    !Number.isInteger(rawSeat) ||
    rawSeat < 0 ||
    !(rawSeat < rawPlayerCount)
  ) {
    throw new RangeError(`无效的玩家座位: ${String(rawSeat)}`);
  }
  const rawHand: unknown = view.hand;
  if (!Array.isArray(rawHand)) {
    throw new TypeError('无效的手牌列表');
  }
  const rawSeats: unknown = view.seats;
  if (!Array.isArray(rawSeats)) {
    throw new TypeError('无效的座位信息列表');
  }
  const rawOptions: unknown = view.options;
  if (typeof rawOptions !== 'object' || rawOptions === null || Array.isArray(rawOptions)) {
    throw new TypeError('无效的规则配置对象');
  }

  const viewerSeat: SeatIndex = view.viewerSeat === 0 ? 0 : view.viewerSeat;
  const rng = createDecisionRng(view, seed);

  switch (view.phase) {
    case 'playing':
      return decidePlayingAction(view, viewerSeat, difficulty, rng);
    case 'tribute':
      return decideTributeAction(view, viewerSeat, difficulty, rng);
    case 'return_tribute':
      return decideReturnTributeAction(view, viewerSeat, difficulty, rng);
    case 'round_over':
      return { type: 'start_next_round' };
    case 'match_over':
      throw new Error('对局已结束，无可执行操作');
    default: {
      const unreachablePhase: never = view;
      throw new Error(`不支持的游戏阶段: ${String(unreachablePhase)}`);
    }
  }
}
