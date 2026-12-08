"use client";

import { createPendingMiningAgreementClients, type PendingMiningTxClients } from "./miningTxPath";

let cachedAgreementClients: PendingMiningTxClients | null | undefined;

/**
 * Lazily creates and shares one two-RPC agreement client pair across all browser hooks
 * instead of allocating duplicate viem PublicClient instances per hook mount.
 */
export function getSharedPendingMiningAgreementClients(): PendingMiningTxClients | null {
  if (cachedAgreementClients === undefined) {
    cachedAgreementClients = createPendingMiningAgreementClients();
  }
  return cachedAgreementClients;
}
