import {
  Counts,
  DENOMINATIONS,
  countsTotal,
  emptyCounts,
  normalizeCounts,
} from './types';

/**
 * 金種提案の優先順位（2026-12-13 Ogawa指示）:
 * (1) ちょうど作れること（部分提案では到達額最大）
 * (2) 2000円札の使用枚数最小（優先度最下位。他の金種で作れるなら使わない。
 *     枚数が増えても回避を優先し、使わないと作れない場合のみ最小枚数使う）
 * (3) 総枚数最小
 * (4) 小額金種を温存（小さい金種ほど使用ペナルティ大）
 */
const LOWEST_PRIORITY_DENOM = 2000;
/** 提案で優先する金種順（2000円札だけ最下位へ回す） */
const PROPOSAL_ORDER = [
  ...DENOMINATIONS.filter((d) => d !== LOWEST_PRIORITY_DENOM),
  LOWEST_PRIORITY_DENOM,
];

interface Chunk { denom: number; count: number; value: number; penalty: number }

function buildChunks(amount: number, avail: Counts): Chunk[] {
  const chunks: Chunk[] = [];
  DENOMINATIONS.forEach((d, idx) => {
    let rest = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(amount / d));
    let k = 1;
    const penaltyPer = DENOMINATIONS.length - 1 - idx; // 小額ほど大きい
    while (rest > 0) {
      const take = Math.min(k, rest);
      chunks.push({ denom: d, count: take, value: take * d, penalty: take * penaltyPer });
      rest -= take;
      k *= 2;
    }
  });
  return chunks;
}

/**
 * 有界ナップサックDP。目的関数は (2000円札枚数, 総枚数, 小額温存ペナルティ)
 * の辞書式最小化。partial=true なら到達可能な最大額の組み合わせを返す。
 */
function solveChange(amount: number, avail: Counts, partial: boolean): Counts | null {
  const chunks = buildChunks(amount, avail);
  const INF = Number.POSITIVE_INFINITY;
  let dpLow = new Float64Array(amount + 1).fill(INF); // 2000円札枚数
  let dpPieces = new Float64Array(amount + 1).fill(INF);
  let dpPenalty = new Float64Array(amount + 1).fill(INF);
  dpLow[0] = 0;
  dpPieces[0] = 0;
  dpPenalty[0] = 0;
  const decisions: Uint8Array[] = [];
  for (const chunk of chunks) {
    const nextLow = dpLow.slice();
    const nextPieces = dpPieces.slice();
    const nextPenalty = dpPenalty.slice();
    const decision = new Uint8Array(amount + 1);
    const lowAdd = chunk.denom === LOWEST_PRIORITY_DENOM ? chunk.count : 0;
    for (let a = chunk.value; a <= amount; a++) {
      const prev = a - chunk.value;
      if (dpPieces[prev] === INF) continue;
      const low = dpLow[prev] + lowAdd;
      const pieces = dpPieces[prev] + chunk.count;
      const penalty = dpPenalty[prev] + chunk.penalty;
      if (
        low < nextLow[a] ||
        (low === nextLow[a] &&
          (pieces < nextPieces[a] ||
            (pieces === nextPieces[a] && penalty < nextPenalty[a])))
      ) {
        nextLow[a] = low;
        nextPieces[a] = pieces;
        nextPenalty[a] = penalty;
        decision[a] = 1;
      }
    }
    decisions.push(decision);
    dpLow = nextLow;
    dpPieces = nextPieces;
    dpPenalty = nextPenalty;
  }
  let best = amount;
  if (dpPieces[best] === INF) {
    if (!partial) return null;
    while (best > 0 && dpPieces[best] === INF) best -= 1;
  }
  const result = emptyCounts();
  let rest = best;
  for (let i = chunks.length - 1; i >= 0; i--) {
    if (decisions[i][rest] === 1) {
      result[String(chunks[i].denom)] += chunks[i].count;
      rest -= chunks[i].value;
    }
  }
  if (rest !== 0) return partial ? result : null;
  return result;
}

/**
 * お釣り／出金の金種組み合わせを厳密に求める。作れない場合は null。
 * 目的関数は冒頭の優先順位（2000円札回避が枚数最小より上）。
 */
export function makeChange(amount: number, available: Counts): Counts | null {
  if (amount < 0 || !Number.isInteger(amount)) return null;
  if (amount === 0) return emptyCounts();
  const avail = normalizeCounts(available);
  if (countsTotal(avail) < amount) return null;
  // 極端に大きい金額は貪欲法（2000円札回避を保つ形で）
  if (amount > 500_000) return greedyChange(amount, avail);
  return solveChange(amount, avail, false);
}

/**
 * お釣りをちょうど作れない場合に、作れる範囲で最大額の組み合わせを返す。
 * 目的関数は makeChange と同じ（到達額最大 → 2000円札回避 → 枚数最小 → 小額温存）。
 * 会計確定時はこの提案を記録し、不足分は調整として記録する。
 * 実際に渡した金種の入力・修正はお釣り画面側で行う。
 */
export function makePartialChange(amount: number, available: Counts): Counts {
  if (amount <= 0 || !Number.isInteger(amount)) return emptyCounts();
  const exact = makeChange(amount, available);
  if (exact) return exact;
  const avail = normalizeCounts(available);
  if (amount > 500_000) {
    // 到達額最大が最優先。2000円札を最後に回した貪欲で到達額が
    // 通常順より下がる場合だけ通常順を使う
    const avoid = greedyPartial(amount, avail, PROPOSAL_ORDER);
    const normal = greedyPartial(amount, avail, [...DENOMINATIONS]);
    return countsTotal(avoid) >= countsTotal(normal) ? avoid : normal;
  }
  return solveChange(amount, avail, true) ?? emptyCounts();
}

function greedyPartial(amount: number, avail: Counts, order: number[]): Counts {
  const result = emptyCounts();
  let rest = amount;
  for (const d of order) {
    const take = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(rest / d));
    result[String(d)] = take;
    rest -= take * d;
  }
  return result;
}

/**
 * 大金額用の貪欲法。2000円札を使わない組み合わせを先に探し、
 * 作れない場合のみ2000円札の使用枚数を1枚ずつ増やして探す
 * （2000円札以外の金種は割り切れる体系のため、解があれば貪欲で見つかる）。
 */
function greedyChange(amount: number, avail: Counts): Counts | null {
  const maxLow = Math.min(
    Math.max(avail[String(LOWEST_PRIORITY_DENOM)] || 0, 0),
    Math.floor(amount / LOWEST_PRIORITY_DENOM),
  );
  const withoutLow: Counts = { ...avail, [String(LOWEST_PRIORITY_DENOM)]: 0 };
  for (let low = 0; low <= maxLow; low++) {
    const rest = amount - low * LOWEST_PRIORITY_DENOM;
    const result = greedyPartial(rest, withoutLow, PROPOSAL_ORDER);
    if (countsTotal(result) === rest) {
      result[String(LOWEST_PRIORITY_DENOM)] = low;
      return result;
    }
  }
  return null;
}

export interface SettlementResult {
  /** ユーザー -> 渡す金種 */
  allocation: Record<string, Counts>;
  /** ユーザー -> 実際に渡す額 */
  allocatedAmount: Record<string, number>;
  /** ユーザー -> 配分額（目標）との差（渡す額 - 目標）。正=多く受け取った */
  deviation: Record<string, number>;
  /** 後で渡すべき精算: from が to に amount 渡す */
  transfers: { from: string; to: string; amount: number }[];
  exact: boolean;
  /** レジに残る（誰にも割り当てなかった）金種。通常は空 */
  leftover: Counts;
}

/** 残り金種から作れる金額集合を BigInt ビットセットで返す（bit a = 金額 a が作れる） */
function achievableBitset(avail: Counts, cap: number): bigint {
  let bits = 1n;
  const mask = cap >= 0 ? (1n << BigInt(cap + 1)) - 1n : 0n;
  for (const d of DENOMINATIONS) {
    let rest = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(cap / d));
    let k = 1;
    while (rest > 0) {
      const take = Math.min(k, rest);
      bits = (bits | (bits << BigInt(take * d))) & mask;
      rest -= take;
      k *= 2;
    }
  }
  return bits;
}

/** avail からちょうど sum 円になる部分集合を、大額金種優先で取り出す */
function extractSubset(avail: Counts, sum: number): Counts | null {
  if (sum < 0) return null;
  if (sum === 0) return emptyCounts();
  // 後方（優先順で後ろの金種だけ）で作れる金額を事前計算。
  // 2000円札は優先度最下位のため最後に回し、他で作れる限り使わない
  const suffix: bigint[] = new Array(PROPOSAL_ORDER.length + 1);
  suffix[PROPOSAL_ORDER.length] = 1n;
  for (let i = PROPOSAL_ORDER.length - 1; i >= 0; i--) {
    const sub: Counts = emptyCounts();
    for (let j = i; j < PROPOSAL_ORDER.length; j++) {
      sub[String(PROPOSAL_ORDER[j])] = avail[String(PROPOSAL_ORDER[j])] || 0;
    }
    suffix[i] = achievableBitset(sub, sum);
  }
  if (((suffix[0] >> BigInt(sum)) & 1n) === 0n) return null;

  const result = emptyCounts();
  let rest = sum;
  for (let i = 0; i < PROPOSAL_ORDER.length; i++) {
    const d = PROPOSAL_ORDER[i];
    const maxTake = Math.min(Math.max(avail[String(d)] || 0, 0), Math.floor(rest / d));
    let chosen = -1;
    for (let take = maxTake; take >= 0; take--) {
      const rem = rest - take * d;
      if (((suffix[i + 1] >> BigInt(rem)) & 1n) === 1n) {
        chosen = take;
        break;
      }
    }
    if (chosen < 0) return null;
    result[String(d)] = chosen;
    rest -= chosen * d;
  }
  return rest === 0 ? result : null;
}

/** avail から作れる金額のうち target に近い候補を列挙する */
function candidateSums(avail: Counts, target: number, limit: number): number[] {
  const total = countsTotal(avail);
  const cap = Math.min(total, Math.max(target, 0) + 10000);
  const bits = achievableBitset(avail, cap);
  const cands: number[] = [];
  // target から上下に探す
  for (let diff = 0; diff <= cap && cands.length < limit; diff++) {
    const below = target - diff;
    const above = target + diff;
    if (below >= 0 && below <= cap && ((bits >> BigInt(below)) & 1n) === 1n) cands.push(below);
    if (diff > 0 && above <= cap && above <= total && ((bits >> BigInt(above)) & 1n) === 1n) {
      cands.push(above);
    }
    if (below < 0 && above > cap) break;
  }
  if (cands.length === 0) cands.push(0);
  return cands.slice(0, limit);
}

/**
 * レジ内通貨を各ユーザーの配分額に合わせて割り当てる。
 * ユーザー順に「作れる金額の候補」を分枝探索し、偏差合計最小の割り当てを選ぶ。
 * 最後のユーザーは残り全部を受け取る。目標が負のユーザーは 0 として扱い、
 * 不足分は後渡し（transfers）に現れる。
 */
export function settleAllocation(
  targets: Record<string, number>,
  drawer: Counts,
): SettlementResult {
  const users = Object.keys(targets);
  const avail0 = normalizeCounts(drawer);
  for (const d of DENOMINATIONS) {
    if (avail0[String(d)] < 0) avail0[String(d)] = 0;
  }

  let best: { allocation: Record<string, Counts>; deviationSum: number } | null = null;
  let nodes = 0;
  const NODE_LIMIT = 4000;

  const search = (
    idx: number,
    remaining: Counts,
    current: Record<string, Counts>,
    deviationSum: number,
  ) => {
    if (best && deviationSum >= best.deviationSum) return;
    if (++nodes > NODE_LIMIT) return;
    if (idx === users.length - 1) {
      const user = users[idx];
      const amount = countsTotal(remaining);
      const dev = Math.abs(amount - targets[user]);
      const totalDev = deviationSum + dev;
      if (!best || totalDev < best.deviationSum) {
        best = {
          allocation: { ...current, [user]: { ...remaining } },
          deviationSum: totalDev,
        };
      }
      return;
    }
    const user = users[idx];
    const target = Math.max(targets[user], 0);
    const cands = candidateSums(remaining, target, idx === 0 ? 10 : 6);
    for (const sum of cands) {
      const subset = extractSubset(remaining, sum);
      if (!subset) continue;
      const next: Counts = emptyCounts();
      for (const d of DENOMINATIONS) {
        next[String(d)] = (remaining[String(d)] || 0) - (subset[String(d)] || 0);
      }
      current[user] = subset;
      search(idx + 1, next, current, deviationSum + Math.abs(sum - targets[user]));
      delete current[user];
      if (best && best.deviationSum === 0) return;
    }
  };

  if (users.length === 0) {
    return {
      allocation: {},
      allocatedAmount: {},
      deviation: {},
      transfers: [],
      exact: countsTotal(avail0) === 0,
      leftover: avail0,
    };
  }
  search(0, avail0, {}, 0);

  const allocation: Record<string, Counts> = {};
  const allocatedAmount: Record<string, number> = {};
  const deviation: Record<string, number> = {};
  for (const user of users) {
    allocation[user] = (best as { allocation: Record<string, Counts> } | null)?.allocation[user] ?? emptyCounts();
    allocatedAmount[user] = countsTotal(allocation[user]);
    deviation[user] = allocatedAmount[user] - targets[user];
  }

  // 後渡し: 多く受け取った人 -> 少なく受け取った人
  const transfers: { from: string; to: string; amount: number }[] = [];
  const debtors = users
    .filter((u) => deviation[u] > 0)
    .map((u) => ({ user: u, amount: deviation[u] }));
  const creditors = users
    .filter((u) => deviation[u] < 0)
    .map((u) => ({ user: u, amount: -deviation[u] }));
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const amount = Math.min(debtors[di].amount, creditors[ci].amount);
    if (amount > 0) {
      transfers.push({ from: debtors[di].user, to: creditors[ci].user, amount });
    }
    debtors[di].amount -= amount;
    creditors[ci].amount -= amount;
    if (debtors[di].amount === 0) di++;
    if (creditors[ci].amount === 0) ci++;
  }

  const exact = users.every((u) => deviation[u] === 0);
  return { allocation, allocatedAmount, deviation, transfers, exact, leftover: emptyCounts() };
}
