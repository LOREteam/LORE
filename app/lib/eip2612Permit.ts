"use client";

import { encodeAbiParameters, keccak256, parseSignature, toBytes, type Address, type Hex, type PublicClient } from "viem";
import { isUserRejection } from "./utils";

const EIP712_DOMAIN_TYPEHASH = keccak256(
  toBytes("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
);

function computeStandardEip712DomainSeparator(
  name: string,
  version: string,
  chainId: number,
  verifyingContract: Address,
): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [
        EIP712_DOMAIN_TYPEHASH,
        keccak256(toBytes(name)),
        keccak256(toBytes(version)),
        BigInt(chainId),
        verifyingContract,
      ],
    ),
  ).toLowerCase() as Hex;
}

interface Eip1193LikeProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

const EIP2612_PROBE_ABI = [
  {
    type: "function",
    name: "nonces",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "name",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "DOMAIN_SEPARATOR",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "bytes32" }],
  },
  {
    type: "function",
    name: "eip712Domain",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "fields", type: "bytes1" },
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
      { name: "salt", type: "bytes32" },
      { name: "extensions", type: "uint256[]" },
    ],
  },
] as const;

export type Eip2612PermitResult =
  | { supported: false }
  | {
      supported: true;
      deadline: bigint;
      v: number;
      r: Hex;
      s: Hex;
    };

const tokenPermitSupportCache = new Map<string, boolean>();

export function resetEip2612PermitCache(): void {
  tokenPermitSupportCache.clear();
}

function getInjectedProvider(): Eip1193LikeProvider | null {
  if (typeof window === "undefined") return null;
  const eth = (window as unknown as { ethereum?: Eip1193LikeProvider }).ethereum;
  return eth && typeof eth.request === "function" ? eth : null;
}

async function isInjectedProviderAligned(
  provider: Eip1193LikeProvider,
  expectedOwner: Address,
  expectedChainId: number,
): Promise<boolean> {
  try {
    const [accountsRaw, chainIdRaw] = await Promise.all([
      provider.request({ method: "eth_accounts" }),
      provider.request({ method: "eth_chainId" }),
    ]);
    if (!Array.isArray(accountsRaw)) return false;
    const ownerLower = expectedOwner.toLowerCase();
    const hasOwner = accountsRaw.some(
      (account) => typeof account === "string" && account.toLowerCase() === ownerLower,
    );
    if (!hasOwner) return false;
    const activeChainId =
      typeof chainIdRaw === "number"
        ? chainIdRaw
        : typeof chainIdRaw === "string"
          ? Number(chainIdRaw)
          : Number.NaN;
    return activeChainId === expectedChainId;
  } catch {
    return false;
  }
}

/**
 * Opportunistic EIP-2612 off-chain Permit signature for 1-transaction `depositWithPermit`.
 * - Probes `nonces(owner)` + EIP-5267 `eip712Domain()` (with fallback to `name()` / version `"1"`).
 * - Caches unsupported tokens (e.g. Sepolia mocks without EIP-2612) to avoid wasted RPC calls.
 * - Re-throws explicit user rejections so the caller cancels cleanly instead of prompting again.
 * - Falls back safely to `{ supported: false }` on unsupported tokens or wallet RPC methods.
 */
export async function trySignEip2612Permit({
  publicClient,
  tokenAddress,
  owner,
  spender,
  value,
  chainId,
  deadlineSeconds = 900,
  provider,
}: {
  publicClient: PublicClient;
  tokenAddress: Address;
  owner: Address;
  spender: Address;
  value: bigint;
  chainId: number;
  deadlineSeconds?: number;
  provider?: Eip1193LikeProvider | null;
}): Promise<Eip2612PermitResult> {
  const usingInjectedProvider = provider === undefined;
  const activeProvider = usingInjectedProvider ? getInjectedProvider() : provider;
  if (!activeProvider || value <= 0n) return { supported: false };

  if (usingInjectedProvider) {
    const aligned = await isInjectedProviderAligned(activeProvider, owner, chainId);
    if (!aligned) return { supported: false };
  }

  const cacheKey = `${chainId}:${tokenAddress.toLowerCase()}`;
  if (tokenPermitSupportCache.get(cacheKey) === false) {
    return { supported: false };
  }

  let nonce: bigint;
  try {
    const rawNonce = await publicClient.readContract({
      address: tokenAddress,
      abi: EIP2612_PROBE_ABI,
      functionName: "nonces",
      args: [owner],
    });
    if (typeof rawNonce !== "bigint" || rawNonce < 0n) {
      tokenPermitSupportCache.set(cacheKey, false);
      return { supported: false };
    }
    nonce = rawNonce;
  } catch {
    tokenPermitSupportCache.set(cacheKey, false);
    return { supported: false };
  }

  let domainName = "";
  let domainVersion = "1";
  let domainChainId = BigInt(chainId);
  let domainVerifyingContract: Address = tokenAddress;
  let usedEip5267 = false;

  try {
    const domainTuple = await publicClient.readContract({
      address: tokenAddress,
      abi: EIP2612_PROBE_ABI,
      functionName: "eip712Domain",
    });
    if (Array.isArray(domainTuple) && domainTuple.length >= 5) {
      domainName = String(domainTuple[1] ?? "");
      domainVersion = String(domainTuple[2] ?? "1") || "1";
      domainChainId = BigInt(domainTuple[3] as bigint | number);
      domainVerifyingContract = String(domainTuple[4] ?? tokenAddress) as Address;
      usedEip5267 = true;
    }
  } catch {
    try {
      const rawName = await publicClient.readContract({
        address: tokenAddress,
        abi: EIP2612_PROBE_ABI,
        functionName: "name",
      });
      domainName = typeof rawName === "string" ? rawName : "";
    } catch {
      return { supported: false };
    }
  }

  if (
    !domainName ||
    domainChainId !== BigInt(chainId) ||
    domainVerifyingContract.toLowerCase() !== tokenAddress.toLowerCase()
  ) {
    return { supported: false };
  }

  // Verify on-chain DOMAIN_SEPARATOR() before signing—especially critical when
  // EIP-5267 `eip712Domain()` is absent and we fall back to version `"1"`.
  let onChainDomainSeparator: Hex | null = null;
  try {
    const rawSeparator = await publicClient.readContract({
      address: tokenAddress,
      abi: EIP2612_PROBE_ABI,
      functionName: "DOMAIN_SEPARATOR",
    });
    if (typeof rawSeparator === "string" && /^0x[0-9a-fA-F]{64}$/.test(rawSeparator)) {
      onChainDomainSeparator = rawSeparator.toLowerCase() as Hex;
    }
  } catch {
    onChainDomainSeparator = null;
  }

  if (!usedEip5267) {
    if (!onChainDomainSeparator) {
      return { supported: false };
    }
    const candidateVersions = ["1", "2"] as const;
    const matchedVersion = candidateVersions.find(
      (candidate) =>
        computeStandardEip712DomainSeparator(domainName, candidate, chainId, tokenAddress) ===
        onChainDomainSeparator,
    );
    if (!matchedVersion) {
      return { supported: false };
    }
    domainVersion = matchedVersion;
  } else if (
    onChainDomainSeparator &&
    computeStandardEip712DomainSeparator(domainName, domainVersion, chainId, tokenAddress) !==
      onChainDomainSeparator
  ) {
    // Non-standard domain (e.g. custom salt/extensions): fail safely back to approve+deposit.
    return { supported: false };
  }

  tokenPermitSupportCache.set(cacheKey, true);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + Math.max(60, Math.floor(deadlineSeconds)));

  const typedData = {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Permit",
    domain: {
      name: domainName,
      version: domainVersion,
      chainId,
      verifyingContract: tokenAddress,
    },
    message: {
      owner,
      spender,
      value: value.toString(),
      nonce: nonce.toString(),
      deadline: deadline.toString(),
    },
  };

  let rawSig: unknown;
  try {
    rawSig = await activeProvider.request({
      method: "eth_signTypedData_v4",
      params: [owner, JSON.stringify(typedData)],
    });
  } catch (error) {
    if (isUserRejection(error)) throw error;
    return { supported: false };
  }

  if (typeof rawSig !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(rawSig)) {
    return { supported: false };
  }

  try {
    const parsed = parseSignature(rawSig as Hex);
    const vRaw =
      parsed.v !== undefined
        ? Number(parsed.v)
        : parsed.yParity === 0 || parsed.yParity === 1
          ? parsed.yParity + 27
          : NaN;
    const v = vRaw === 0 || vRaw === 1 ? vRaw + 27 : vRaw;
    if (v !== 27 && v !== 28) return { supported: false };
    return {
      supported: true,
      deadline,
      v,
      r: parsed.r,
      s: parsed.s,
    };
  } catch {
    return { supported: false };
  }
}
