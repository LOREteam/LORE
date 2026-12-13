const BPS_DENOMINATOR = 10_000n;
const SURGE_JACKPOT_BPS = 150n;
const GRAND_JACKPOT_BPS = 150n;
const TREASURY_BPS = 100n;
const RESOLVER_COMMIT_BPS = 2n;
const RESOLVER_REVEAL_BPS = 3n;
const NEAR_MISS_BPS = 95n;
const XP_MERKLE_BPS = 100n;
const MISSED_TILE_SURGE_BPS = 7_000n;

const asBigInt = (value) => (typeof value === "bigint" ? value : BigInt(value ?? 0));

function addAmount(map, key, amount) {
  map.set(key, (map.get(key) ?? 0n) + asBigInt(amount));
}

export function replayV11Accounting({ initial, events }) {
  const state = {
    rolloverPool: asBigInt(initial.rolloverPool),
    surgeJackpotPool: asBigInt(initial.surgeJackpotPool),
    grandJackpotPool: asBigInt(initial.grandJackpotPool),
    xpMerklePool: asBigInt(initial.xpMerklePool),
    pendingTreasuryFee: asBigInt(initial.pendingTreasuryFee),
  };
  const surgeAwards = new Map();
  const grandAwards = new Map();
  const resolverRewards = new Map();
  const mismatches = [];
  const mismatch = (kind, epoch, expected, actual) => {
    mismatches.push({ kind, epoch, expected: expected.toString(), actual: actual.toString() });
  };

  for (const event of events) {
    const epoch = Number(event.epoch ?? 0);
    if (event.kind === "surge-jackpot") {
      addAmount(surgeAwards, epoch, event.amount);
      continue;
    }
    if (event.kind === "grand-jackpot") {
      addAmount(grandAwards, epoch, event.amount);
      continue;
    }
    if (event.kind === "resolver-reward") {
      addAmount(resolverRewards, epoch, event.amount);
      continue;
    }
    if (event.kind === "treasury-claimed") {
      const amount = asBigInt(event.amount);
      if (amount !== state.pendingTreasuryFee) {
        mismatch("treasury-claimed", epoch, state.pendingTreasuryFee, amount);
      }
      state.pendingTreasuryFee = 0n;
      continue;
    }
    if (event.kind === "season-root-published") {
      const allocated = asBigInt(event.amount);
      if (allocated > state.xpMerklePool) {
        mismatch("season-root-published", epoch, state.xpMerklePool, allocated);
        state.xpMerklePool = 0n;
      } else {
        state.xpMerklePool -= allocated;
      }
      continue;
    }
    if (event.kind === "season-budget-recycled") {
      state.xpMerklePool += asBigInt(event.amount);
      continue;
    }
    if (event.kind !== "resolve") continue;

    const freshPool = asBigInt(event.totalPool);
    const rewardPool = asBigInt(event.rewardPool);
    const nearMissPool = asBigInt(event.nearMissPool);
    const treasuryFee = asBigInt(event.treasuryFee);
    const surgeAward = surgeAwards.get(epoch) ?? 0n;
    const grandAward = grandAwards.get(epoch) ?? 0n;
    const actualResolverReward = resolverRewards.get(epoch) ?? 0n;

    if (freshPool === 0n) {
      if (rewardPool !== 0n) mismatch("empty-reward-pool", epoch, 0n, rewardPool);
      if (nearMissPool !== 0n) mismatch("empty-near-miss", epoch, 0n, nearMissPool);
      if (treasuryFee !== 0n) mismatch("empty-treasury-fee", epoch, 0n, treasuryFee);
      if (surgeAward !== 0n || grandAward !== 0n) mismatch("empty-jackpot", epoch, 0n, surgeAward + grandAward);
      if (actualResolverReward !== 0n) mismatch("empty-resolver-reward", epoch, 0n, actualResolverReward);
      surgeAwards.delete(epoch);
      grandAwards.delete(epoch);
      resolverRewards.delete(epoch);
      continue;
    }

    const surgeAccrual = (freshPool * SURGE_JACKPOT_BPS) / BPS_DENOMINATOR;
    const grandAccrual = (freshPool * GRAND_JACKPOT_BPS) / BPS_DENOMINATOR;
    const resolverCommit = (freshPool * RESOLVER_COMMIT_BPS) / BPS_DENOMINATOR;
    const resolverReveal = (freshPool * RESOLVER_REVEAL_BPS) / BPS_DENOMINATOR;
    const resolverTotal = resolverCommit + resolverReveal;
    const treasuryAccrual = (freshPool * TREASURY_BPS) / BPS_DENOMINATOR;
    let xpAccrual = (freshPool * XP_MERKLE_BPS) / BPS_DENOMINATOR;
    const nearMissAccrual = (freshPool * NEAR_MISS_BPS) / BPS_DENOMINATOR;

    if (treasuryFee !== treasuryAccrual) {
      mismatch("treasury-fee", epoch, treasuryAccrual, treasuryFee);
    }
    if (actualResolverReward !== resolverTotal) {
      mismatch("resolver-reward", epoch, resolverTotal, actualResolverReward);
    }
    if (nearMissPool === 0n) {
      xpAccrual += nearMissAccrual;
    } else if (nearMissPool !== nearMissAccrual) {
      mismatch("near-miss-pool", epoch, nearMissAccrual, nearMissPool);
    }

    state.surgeJackpotPool += surgeAccrual;
    state.grandJackpotPool += grandAccrual;
    state.xpMerklePool += xpAccrual;
    state.pendingTreasuryFee += treasuryAccrual;

    if (surgeAward > 0n) {
      if (surgeAward !== state.surgeJackpotPool) {
        mismatch("surge-jackpot", epoch, state.surgeJackpotPool, surgeAward);
      }
      state.surgeJackpotPool = 0n;
    }
    if (grandAward > 0n) {
      if (grandAward !== state.grandJackpotPool) {
        mismatch("grand-jackpot", epoch, state.grandJackpotPool, grandAward);
      }
      state.grandJackpotPool = 0n;
    }

    const jackpotBonus = surgeAward + grandAward;
    const baseRewardPool =
      freshPool - surgeAccrual - grandAccrual - resolverTotal - treasuryAccrual -
      ((freshPool * XP_MERKLE_BPS) / BPS_DENOMINATOR) - nearMissAccrual;

    if (rewardPool === 0n) {
      if (jackpotBonus !== 0n) mismatch("rollover-jackpot", epoch, 0n, jackpotBonus);
      const toSurge = (baseRewardPool * MISSED_TILE_SURGE_BPS) / BPS_DENOMINATOR;
      state.surgeJackpotPool += toSurge;
      state.grandJackpotPool += baseRewardPool - toSurge;
    } else {
      const expectedRewardPool = baseRewardPool + state.rolloverPool + jackpotBonus;
      if (rewardPool !== expectedRewardPool) {
        mismatch("reward-pool", epoch, expectedRewardPool, rewardPool);
      }
      state.rolloverPool = 0n;
    }

    surgeAwards.delete(epoch);
    grandAwards.delete(epoch);
    resolverRewards.delete(epoch);
  }

  return { state, mismatches };
}

export function compareAccountingSnapshot(actual, expected) {
  const mismatches = [];
  for (const key of [
    "rolloverPool",
    "surgeJackpotPool",
    "grandJackpotPool",
    "xpMerklePool",
    "pendingTreasuryFee",
  ]) {
    const actualValue = asBigInt(actual[key]);
    const expectedValue = asBigInt(expected[key]);
    if (actualValue !== expectedValue) {
      mismatches.push({ kind: key, expected: expectedValue.toString(), actual: actualValue.toString() });
    }
  }
  return mismatches;
}
