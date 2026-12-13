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

type CachedPermitDomain =
  | { supported: false }
  | { supported: true; domainName: string; domainVersion: string };

const tokenPermitSupportCache = new Map<string, CachedPermitDomain>();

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

  // T-40: Always verify account & chain alignment for ANY EIP-1193 provider (explicit or injected).
  const aligned = await isInjectedProviderAligned(activeProvider, owner, chainId);
  if (!aligned) return { supported: false };

  const cacheKey = `${chainId}:${tokenAddress.toLowerCase()}`;
  const cachedDomain = tokenPermitSupportCache.get(cacheKey);
  if (cachedDomain && !cachedDomain.supported) {
    return { supported: false };
  }

  let nonce: bigint;
  let domainName = "";
  let domainVersion = "1";

  if (cachedDomain && cachedDomain.supported) {
    domainName = cachedDomain.domainName;
    domainVersion = cachedDomain.domainVersion;
    try {
      const rawNonce = await publicClient.readContract({
        address: tokenAddress,
        abi: EIP2612_PROBE_ABI,
        functionName: "nonces",
        args: [owner],
      });
      if (typeof rawNonce !== "bigint" || rawNonce < 0n) {
        tokenPermitSupportCache.set(cacheKey, { supported: false });
        return { supported: false };
      }
      nonce = rawNonce;
    } catch {
      return { supported: false };
    }
  } else {
    // T-40: Parallelize initial EIP-2612 discovery (`nonces`, `eip712Domain`, `DOMAIN_SEPARATOR`).
    const [nonceRes, domainTupleRes, separatorRes] = await Promise.allSettled([
      publicClient.readContract({
        address: tokenAddress,
        abi: EIP2612_PROBE_ABI,
        functionName: "nonces",
        args: [owner],
      }),
      publicClient.readContract({
        address: tokenAddress,
        abi: EIP2612_PROBE_ABI,
        functionName: "eip712Domain",
      }),
      publicClient.readContract({
        address: tokenAddress,
        abi: EIP2612_PROBE_ABI,
        functionName: "DOMAIN_SEPARATOR",
      }),
    ]);

    if (
      nonceRes.status !== "fulfilled" ||
      typeof nonceRes.value !== "bigint" ||
      nonceRes.value < 0n
    ) {
      tokenPermitSupportCache.set(cacheKey, { supported: false });
      return { supported: false };
    }
    nonce = nonceRes.value;

    let domainChainId = BigInt(chainId);
    let domainVerifyingContract: Address = tokenAddress;
    let usedEip5267 = false;

    if (
      domainTupleRes.status === "fulfilled" &&
      Array.isArray(domainTupleRes.value) &&
      domainTupleRes.value.length >= 5
    ) {
      domainName = String(domainTupleRes.value[1] ?? "");
      domainVersion = String(domainTupleRes.value[2] ?? "1") || "1";
      domainChainId = BigInt(domainTupleRes.value[3] as bigint | number);
      domainVerifyingContract = String(domainTupleRes.value[4] ?? tokenAddress) as Address;
      usedEip5267 = true;
    } else {
      try {
        const rawName = await publicClient.readContract({
          address: tokenAddress,
          abi: EIP2612_PROBE_ABI,
          functionName: "name",
        });
        domainName = typeof rawName === "string" ? rawName : "";
      } catch {
        tokenPermitSupportCache.set(cacheKey, { supported: false });
        return { supported: false };
      }
    }

    if (
      !domainName ||
      domainChainId !== BigInt(chainId) ||
      domainVerifyingContract.toLowerCase() !== tokenAddress.toLowerCase()
    ) {
      tokenPermitSupportCache.set(cacheKey, { supported: false });
      return { supported: false };
    }

    let onChainDomainSeparator: Hex | null = null;
    if (
      separatorRes.status === "fulfilled" &&
      typeof separatorRes.value === "string" &&
      /^0x[0-9a-fA-F]{64}$/.test(separatorRes.value)
    ) {
      onChainDomainSeparator = separatorRes.value.toLowerCase() as Hex;
    }

    if (!usedEip5267) {
      if (!onChainDomainSeparator) {
        tokenPermitSupportCache.set(cacheKey, { supported: false });
        return { supported: false };
      }
      const candidateVersions = ["1", "2"] as const;
      const matchedVersion = candidateVersions.find(
        (candidate) =>
          computeStandardEip712DomainSeparator(domainName, candidate, chainId, tokenAddress) ===
          onChainDomainSeparator,
      );
      if (!matchedVersion) {
        tokenPermitSupportCache.set(cacheKey, { supported: false });
        return { supported: false };
      }
      domainVersion = matchedVersion;
    } else if (
      onChainDomainSeparator &&
      computeStandardEip712DomainSeparator(domainName, domainVersion, chainId, tokenAddress) !==
        onChainDomainSeparator
    ) {
      // Non-standard domain (e.g. custom salt/extensions): fail safely back to approve+deposit.
      tokenPermitSupportCache.set(cacheKey, { supported: false });
      return { supported: false };
    }

    tokenPermitSupportCache.set(cacheKey, {
      supported: true,
      domainName,
      domainVersion,
    });
  }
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
