import type { UserActivityEntry, UserActivityType } from "../../hooks/useUserActivityHistory";
import type { WalletTransfer } from "../../hooks/useWalletTransfers";
import { shortenAddress } from "../../lib/utils";

export type UnifiedActivitySource = "indexer" | "transfer";
export type UnifiedActivityFilter = "all" | "indexer" | "transfer";

export interface UnifiedActivityRow {
  id: string;
  source: UnifiedActivitySource;
  label: string;
  detail: string;
  amountText: string;
  amountTone: "positive" | "negative" | "neutral";
  txHash: string;
  blockNumber: bigint;
}

const INDEXED_ACTIVITY_LABELS: Record<UserActivityType, string> = {
  bet: "Bet",
  reward_claim: "Reward claim",
  reward_batch_claim: "Reward batch",
  rebate_claim: "Rebate claim",
  rebate_batch_claim: "Rebate batch",
};

function parseBlockNumber(value: string | bigint | undefined): bigint {
  if (typeof value === "bigint") return value >= 0n ? value : 0n;
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return 0n;
}

/**
 * Merges durable indexed game events with wallet LINEA transfers into one
 * descending-block timeline while preserving each row's source provenance.
 */
export function buildUnifiedActivityRows({
  activityItems,
  transfers,
  filter = "all",
}: {
  activityItems: UserActivityEntry[] | null;
  transfers: WalletTransfer[] | null | undefined;
  filter?: UnifiedActivityFilter;
}): UnifiedActivityRow[] {
  const rows: UnifiedActivityRow[] = [];

  if (filter !== "transfer" && Array.isArray(activityItems)) {
    for (const item of activityItems) {
      rows.push({
        id: `idx:${item.eventId}`,
        source: "indexer",
        label: INDEXED_ACTIVITY_LABELS[item.activityType],
        detail: item.epoch ? `#${item.epoch}` : "Multiple",
        amountText: `${item.amount} LINEA`,
        amountTone: item.activityType === "bet" ? "neutral" : "positive",
        txHash: item.txHash,
        blockNumber: parseBlockNumber(item.blockNumber),
      });
    }
  }

  if (filter !== "indexer" && Array.isArray(transfers)) {
    for (let i = 0; i < transfers.length; i += 1) {
      const transfer = transfers[i];
      const isIncoming = transfer.direction === "in";
      rows.push({
        id: `tx:${transfer.txHash}:${transfer.logIndex ?? i}`,
        source: "transfer",
        label: isIncoming ? "Deposit IN" : "Withdraw OUT",
        detail: shortenAddress(transfer.counterparty),
        amountText: `${isIncoming ? "+" : "-"}${transfer.amount} LINEA`,
        amountTone: isIncoming ? "positive" : "negative",
        txHash: transfer.txHash,
        blockNumber: parseBlockNumber(transfer.blockNumber),
      });
    }
  }

  rows.sort((left, right) => {
    if (right.blockNumber !== left.blockNumber) {
      return right.blockNumber > left.blockNumber ? 1 : -1;
    }
    return left.id.localeCompare(right.id);
  });

  return rows;
}
