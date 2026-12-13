import {
  GAME_ABI as GENERATED_GAME_ABI,
  RESOLVE_ABI as GENERATED_RESOLVE_ABI,
} from "./generated/lineaOreV11Abi";

const GET_LIVE_SNAPSHOT_ABI = {
  inputs: [],
  name: "getLiveSnapshot",
  outputs: [
    {
      internalType: "uint256[51]",
      name: "snap",
      type: "uint256[51]",
    },
  ],
  stateMutability: "view",
  type: "function",
} as const;

/**
 * Shared resolve & game ABI fragments used by the keeper bot and API routes.
 */
export const RESOLVE_ABI = [...GENERATED_RESOLVE_ABI, GET_LIVE_SNAPSHOT_ABI] as const;
export const GAME_ABI = GENERATED_GAME_ABI;
