export * from "./storage/core";
export * from "./storage/globalStats";
export * from "./storage/leaderboard";
export * from "./storage/keeperBudget";
export * from "./storage/gameData";
export * from "./storage/standingOrders";
export * from "./storage/indexerControl";
export * from "./storage/appState";

import { ensureGlobalStatsAggregate } from "./storage/globalStats";
import { ensureLeaderboardReadModel } from "./storage/leaderboard";
import { reconcileContractStorageScope } from "./storage/indexerControl";

reconcileContractStorageScope();
ensureGlobalStatsAggregate();
ensureLeaderboardReadModel();
