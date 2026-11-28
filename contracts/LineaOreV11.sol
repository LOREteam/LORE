// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

/**
 * @title LineaOreV11
 * @notice 5x5 mining grid with V11.1 gas-optimized architecture:
 *   - 94.00% Winners (+100% rollover)
 *   -  1.50% Surge Jackpot (~2h uniform window + pity guarantee)
 *   -  1.50% Grand Jackpot (~3d uniform window + pity guarantee)
 *   -  1.00% Treasury
 *   -  0.05% Resolver (0.05% on 1-tx resolve, or 0.02% commit + 0.03% reveal fallback)
 *   -  0.95% Near-Miss (orthogonal adjacent tiles, falls back to XP Merkle pool when empty)
 *   -  1.00% Season XP Merkle Pool (weekly claims)
 *   -  0.00% Burn
 *   - Strictly 1 bitmap bet per wallet per epoch (1 storage slot UserEpochBet + packed uint128 tilePools).
 *   - 1-tx anti-snipe resolution via lastBetBlock + 1 (player next-bet auto-resolve or keeper resolveEpoch),
 *     with >255-block commit/reveal emergency fallback so funded rounds can never deadlock.
 */
contract LineaOreV11 is Ownable2Step, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    IERC20 public immutable lineaToken;

    uint256 public constant GRID_SIZE = 25;
    uint256 public constant GRID_SIDE = 5;
    uint32 public constant FULL_GRID_MASK = uint32((1 << 25) - 1);
    uint256 private constant MAX_PACKED_AMOUNT = type(uint128).max;
    uint256 private constant UINT128_MASK = type(uint128).max;

    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant SURGE_JACKPOT_BPS = 150;   // 1.50%
    uint256 public constant GRAND_JACKPOT_BPS = 150;   // 1.50%
    uint256 public constant TREASURY_BPS = 100;        // 1.00%
    uint256 public constant RESOLVER_COMMIT_BPS = 2;   // 0.02%
    uint256 public constant RESOLVER_REVEAL_BPS = 3;   // 0.03%
    uint256 public constant NEAR_MISS_BPS = 95;        // 0.95%
    uint256 public constant XP_MERKLE_BPS = 100;       // 1.00%

    uint256 public constant SURGE_INTERVAL = 2 hours;
    uint256 public constant GRAND_INTERVAL = 3 days;
    uint256 public constant REVEAL_DELAY_BLOCKS = 1;
    uint256 public constant BLOCKHASH_WINDOW = 255;

    uint256 public constant MIN_EPOCH_DURATION = 30 seconds;
    uint256 public constant MAX_EPOCH_DURATION = 1 hours;
    uint256 public constant EPOCH_DURATION_TIMELOCK = 1 hours;
    uint256 public constant TREASURY_TIMELOCK = 24 hours;
    uint256 public constant SEASON_RECYCLE_DELAY = 30 days;

    struct EpochPacked {
        // Slot 0 (written once per bet + once at resolve)
        uint128 totalPool;
        uint64 lastBetBlock;
        uint8 winningTile;
        bool resolveCommitted;
        bool resolved;
        bool isSurgeJackpot;
        bool isGrandJackpot;
        // Slot 1 (written at resolve)
        uint128 rewardPool;
        uint128 nearMissPool;
        // Slot 2 (written only if nearMissStake > 0 or fallback commit)
        uint128 nearMissTotalStake;
        uint64 revealBlock;
    }

    struct UserEpochBet {
        uint32 tileMask;
        uint128 amount;
    }

    uint256 public currentEpoch;
    uint256 public epochDuration;
    uint64 public epochStartTime;
    uint64 public epochEndTime;

    // Packed jackpot / pool slots to minimize cold SSTORE cost on resolution.
    uint128 private _rolloverPool;
    uint64 public surgeWindowStart;
    uint64 public grandWindowStart;

    uint128 private _surgeJackpotPool;
    uint128 private _grandJackpotPool;

    uint128 private _xpMerklePool;
    uint128 private _pendingTreasuryFee;

    address public treasuryRecipient;
    address public pendingTreasuryRecipient;
    uint64 public treasuryRecipientEta;

    uint256 public pendingEpochDuration;
    uint64 public pendingEpochDurationEta;

    mapping(uint256 => EpochPacked) private _epochs;
    mapping(uint256 => address) public resolveCommitter;
    // Two uint128 tile pools per slot (wordIdx = (tileId - 1) >> 1; upper 128 bits = odd tile index).
    mapping(uint256 => mapping(uint256 => uint256)) private _tilePoolsPacked;
    mapping(uint256 => mapping(address => UserEpochBet)) public userEpochBets;
    mapping(uint256 => mapping(address => bool)) public rewardClaimed;
    mapping(uint256 => mapping(address => bool)) public nearMissClaimed;
    mapping(address => uint256) public pendingResolverRewards;

    mapping(uint256 => bytes32) public seasonMerkleRoots;
    mapping(uint256 => uint256) public seasonRemainingBudget;
    mapping(uint256 => uint64) public seasonPublishedAt;
    mapping(uint256 => mapping(address => bool)) public seasonWeekClaimed;

    event BatchBetPlaced(
        address indexed user,
        uint256 indexed epoch,
        uint32 tileMask,
        uint256 amountPerTile,
        uint256 totalAmount
    );
    event EpochResolveCommitted(uint256 indexed epoch, uint64 revealBlock, address indexed committer);
    event EpochResolved(
        uint256 indexed epoch,
        uint8 winningTile,
        uint256 totalPool,
        uint256 rewardPool,
        uint256 nearMissPool,
        uint256 treasuryFee,
        bool isSurgeJackpot,
        bool isGrandJackpot
    );
    event RewardClaimed(address indexed user, uint256 indexed epoch, uint256 winAmount, uint256 nearMissAmount);
    event ClaimedAll(address indexed user, uint256 totalAmount);
    event BetsReinvested(address indexed user, uint256 indexed epoch, uint256 claimedUsed, uint256 totalBetCost);
    event JackpotWon(uint256 indexed epoch, bool indexed isGrand, uint256 amount, uint8 winningTile);
    event ResolverRewardClaimed(address indexed resolver, uint256 amount);
    event TreasuryClaimed(address indexed recipient, uint256 amount);
    event SeasonMerkleRootPublished(uint256 indexed week, bytes32 root, uint256 budgetAllocated);
    event SeasonRewardClaimed(uint256 indexed week, address indexed user, uint256 amount);
    event SeasonBudgetRecycled(uint256 indexed week, uint256 amountReturned);
    event TreasuryRecipientQueued(address indexed newRecipient, uint64 eta);
    event TreasuryRecipientUpdated(address indexed newRecipient);
    event EpochDurationQueued(uint256 newDuration, uint64 eta);
    event EpochDurationUpdated(uint256 newDuration);

    error InvalidTokenAddress();
    error InvalidInitialOwner();
    error InvalidTreasuryRecipient();
    error InvalidEpochDuration();
    error OwnershipRenounceDisabled();
    error UnexpectedEpoch();
    error EpochEnded();
    error BettingClosed();
    error AlreadyBetInEpoch();
    error AmountOverflow();
    error TimerNotEnded();
    error ResolveAlreadyCommitted();
    error ResolveNotCommitted();
    error RevealBlockNotReached();
    error RevealWindowExpired();
    error RevealWindowStillActive();
    error InvalidTile();
    error InvalidTileMask();
    error ZeroAmount();
    error NothingToClaim();
    error NothingToFlush();
    error NoPendingChange();
    error TimelockNotReached();
    error InvalidMerkleRoot();
    error SeasonAlreadyPublished();
    error InsufficientXpPool();
    error SeasonNotPublished();
    error SeasonAlreadyClaimed();
    error InvalidMerkleProof();
    error SeasonBudgetExceeded();
    error SeasonRecycleTooEarly();

    constructor(
        address _lineaToken,
        address _initialOwner,
        address _treasuryRecipient,
        uint256 _epochDuration
    ) Ownable(_validatedOwner(_initialOwner)) {
        if (_lineaToken == address(0)) revert InvalidTokenAddress();
        if (_treasuryRecipient == address(0)) revert InvalidTreasuryRecipient();
        if (_epochDuration < MIN_EPOCH_DURATION || _epochDuration > MAX_EPOCH_DURATION) {
            revert InvalidEpochDuration();
        }

        lineaToken = IERC20(_lineaToken);
        treasuryRecipient = _treasuryRecipient;
        epochDuration = _epochDuration;
        currentEpoch = 1;
        epochStartTime = uint64(block.timestamp);
        epochEndTime = uint64(block.timestamp + _epochDuration);
        surgeWindowStart = uint64(block.timestamp);
        grandWindowStart = uint64(block.timestamp);
    }

    function _validatedOwner(address ownerAddr) private pure returns (address) {
        if (ownerAddr == address(0)) revert InvalidInitialOwner();
        return ownerAddr;
    }

    function renounceOwnership() public pure override {
        revert OwnershipRenounceDisabled();
    }

    // -------------------------------------------------------------------------
    // Public Packed Pool & Epoch Readers
    // -------------------------------------------------------------------------

    function rolloverPool() external view returns (uint256) {
        return _rolloverPool;
    }

    function surgeJackpotPool() external view returns (uint256) {
        return _surgeJackpotPool;
    }

    function grandJackpotPool() external view returns (uint256) {
        return _grandJackpotPool;
    }

    function xpMerklePool() external view returns (uint256) {
        return _xpMerklePool;
    }

    function pendingTreasuryFee() external view returns (uint256) {
        return _pendingTreasuryFee;
    }

    function epochs(
        uint256 epoch
    )
        external
        view
        returns (
            uint256 totalPool,
            uint256 rewardPool,
            uint256 nearMissPool,
            uint256 nearMissTotalStake,
            uint64 revealBlock,
            uint8 winningTile,
            bool resolveCommitted,
            bool resolved,
            bool isSurgeJackpot,
            bool isGrandJackpot,
            address committer,
            uint64 lastBetBlock
        )
    {
        EpochPacked storage ep = _epochs[epoch];
        totalPool = ep.totalPool;
        rewardPool = ep.rewardPool;
        nearMissPool = ep.nearMissPool;
        nearMissTotalStake = ep.nearMissTotalStake;
        revealBlock = ep.revealBlock;
        winningTile = ep.winningTile;
        resolveCommitted = ep.resolveCommitted;
        resolved = ep.resolved;
        isSurgeJackpot = ep.isSurgeJackpot;
        isGrandJackpot = ep.isGrandJackpot;
        committer = resolveCommitter[epoch];
        lastBetBlock = ep.lastBetBlock;
    }

    function tilePools(uint256 epoch, uint256 tileId) public view returns (uint256) {
        if (tileId < 1 || tileId > GRID_SIZE) return 0;
        uint256 idx = tileId - 1;
        uint256 word = _tilePoolsPacked[epoch][idx >> 1];
        return (idx & 1) == 0 ? (word & UINT128_MASK) : (word >> 128);
    }

    // -------------------------------------------------------------------------
    // Betting (Strictly Epoch-Bound, 1 Bitmap Bet Per Wallet Per Epoch)
    // -------------------------------------------------------------------------

    function placeBatchBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount
    ) external nonReentrant {
        if (tileMask == 0 || (tileMask & ~FULL_GRID_MASK) != 0) revert InvalidTileMask();
        if (amount == 0) revert ZeroAmount();
        uint256 epoch = _prepareOpenEpochForBet(expectedEpoch);
        uint256 totalCost = _applyBitmapBets(msg.sender, epoch, tileMask, amount);
        _pullTokens(msg.sender, totalCost);
    }

    function reinvestBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount,
        uint256[] calldata claimEpochs
    ) external nonReentrant {
        if (tileMask == 0 || (tileMask & ~FULL_GRID_MASK) != 0) revert InvalidTileMask();
        if (amount == 0) revert ZeroAmount();

        // Prepare (and atomically resolve the expired round if targeted) before settling claims,
        // so players can reinvest a freshly ended round in a single transaction.
        uint256 epoch = _prepareOpenEpochForBet(expectedEpoch);
        uint256 claimed = _settleUserClaims(msg.sender, claimEpochs);
        if (claimed == 0) revert NothingToClaim();

        uint256 totalCost = _applyBitmapBets(msg.sender, epoch, tileMask, amount);

        if (totalCost > claimed) {
            _pullTokens(msg.sender, totalCost - claimed);
        } else if (claimed > totalCost) {
            lineaToken.safeTransfer(msg.sender, claimed - totalCost);
        }

        emit BetsReinvested(msg.sender, epoch, claimed, totalCost);
    }

    function _prepareOpenEpochForBet(uint256 expectedEpoch) private returns (uint256 epoch) {
        epoch = currentEpoch;
        EpochPacked storage ep = _epochs[epoch];
        if (block.timestamp < epochEndTime) {
            if (expectedEpoch != epoch) revert UnexpectedEpoch();
            if (ep.resolveCommitted || ep.resolved) revert BettingClosed();
            return epoch;
        }

        if (ep.resolved) revert BettingClosed();

        if (ep.totalPool == 0) {
            // AFK mode: idle empty epochs pause at expiry with zero keeper gas until the first returning bet wakes next epoch in 1 tx.
            if (expectedEpoch != epoch && expectedEpoch != epoch + 1) revert UnexpectedEpoch();
            ep.resolved = true;
            emit EpochResolved(epoch, 0, 0, 0, 0, 0, false, false);
            _advanceEpoch();
            return currentEpoch;
        }

        // Funded expired epoch: reject late callers targeting the ended epoch, while callers explicitly targeting
        // `epoch + 1` settle `epoch` and place into `epoch + 1` atomically in 1 transaction.
        if (expectedEpoch == epoch) revert EpochEnded();
        if (expectedEpoch != epoch + 1) revert UnexpectedEpoch();

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
        _advanceEpoch();
        return currentEpoch;
    }

    function _applyBitmapBets(
        address player,
        uint256 epoch,
        uint32 tileMask,
        uint256 amount
    ) private returns (uint256 totalCost) {
        if (tileMask == 0 || (tileMask & ~FULL_GRID_MASK) != 0) revert InvalidTileMask();
        if (amount > MAX_PACKED_AMOUNT) revert AmountOverflow();
        UserEpochBet storage userBet = userEpochBets[epoch][player];
        if (userBet.tileMask != 0) revert AlreadyBetInEpoch();

        uint256 count = _popcount25(tileMask);
        totalCost = count * amount;
        if (totalCost > MAX_PACKED_AMOUNT) revert AmountOverflow();

        EpochPacked storage ep = _epochs[epoch];
        uint256 nextTotalPool = uint256(ep.totalPool) + totalCost;
        if (nextTotalPool > MAX_PACKED_AMOUNT) revert AmountOverflow();

        userBet.tileMask = tileMask;
        userBet.amount = uint128(amount);
        ep.totalPool = uint128(nextTotalPool);
        ep.lastBetBlock = uint64(block.number);

        uint256 hiShift = amount << 128;
        for (uint256 w = 0; w < 13; ) {
            uint256 pairMask = (uint256(tileMask) >> (w << 1)) & 3;
            if (pairMask != 0) {
                uint256 word = _tilePoolsPacked[epoch][w];
                if ((pairMask & 1) != 0) {
                    word += amount;
                }
                if ((pairMask & 2) != 0) {
                    word += hiShift;
                }
                _tilePoolsPacked[epoch][w] = word;
            }
            unchecked {
                ++w;
            }
        }

        emit BatchBetPlaced(player, epoch, tileMask, amount, totalCost);
    }

    function _pullTokens(address from, uint256 amount) private {
        lineaToken.safeTransferFrom(from, address(this), amount);
    }

    // -------------------------------------------------------------------------
    // 1-Tx Fast Resolution + >255-Block Commit-Reveal Emergency Fallback
    // -------------------------------------------------------------------------

    function resolveEpoch(uint256 epoch) external nonReentrant {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        EpochPacked storage ep = _epochs[epoch];
        if (ep.resolved) revert ResolveAlreadyCommitted();
        if (block.timestamp < epochEndTime) revert TimerNotEnded();

        if (ep.totalPool == 0) {
            ep.resolved = true;
            emit EpochResolved(epoch, 0, 0, 0, 0, 0, false, false);
            _advanceEpoch();
            return;
        }

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
        _advanceEpoch();
    }

    function commitResolve(uint256 epoch) external nonReentrant {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        EpochPacked storage ep = _epochs[epoch];
        if (ep.resolved) revert ResolveAlreadyCommitted();
        if (ep.resolveCommitted) revert ResolveAlreadyCommitted();
        if (block.timestamp < epochEndTime) revert TimerNotEnded();

        if (ep.totalPool == 0) {
            ep.resolved = true;
            emit EpochResolved(epoch, 0, 0, 0, 0, 0, false, false);
            _advanceEpoch();
            return;
        }

        uint256 fastTarget = uint256(ep.lastBetBlock) + REVEAL_DELAY_BLOCKS;
        if (block.number <= fastTarget + BLOCKHASH_WINDOW && blockhash(fastTarget) != bytes32(0)) {
            revert RevealWindowStillActive();
        }
        if (block.number <= fastTarget) {
            revert RevealWindowStillActive();
        }

        ep.resolveCommitted = true;
        ep.revealBlock = uint64(block.number + REVEAL_DELAY_BLOCKS);
        resolveCommitter[epoch] = msg.sender;
        emit EpochResolveCommitted(epoch, ep.revealBlock, msg.sender);
    }

    function recommitResolve(uint256 epoch) external nonReentrant {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        EpochPacked storage ep = _epochs[epoch];
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();
        if (block.number <= uint256(ep.revealBlock) + BLOCKHASH_WINDOW) {
            revert RevealWindowStillActive();
        }

        ep.revealBlock = uint64(block.number + REVEAL_DELAY_BLOCKS);
        resolveCommitter[epoch] = msg.sender;
        emit EpochResolveCommitted(epoch, ep.revealBlock, msg.sender);
    }

    function revealResolve(uint256 epoch) external nonReentrant {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        EpochPacked storage ep = _epochs[epoch];
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
        _advanceEpoch();
    }

    function _resolveFundedExpiredEpoch(
        uint256 epoch,
        EpochPacked storage ep,
        address revealer
    ) private {
        uint256 targetBlock = ep.resolveCommitted
            ? uint256(ep.revealBlock)
            : uint256(ep.lastBetBlock) + REVEAL_DELAY_BLOCKS;
        if (block.number <= targetBlock) revert RevealBlockNotReached();
        if (block.number > targetBlock + BLOCKHASH_WINDOW) revert RevealWindowExpired();

        bytes32 rHash = blockhash(targetBlock);
        if (rHash == bytes32(0)) revert RevealWindowExpired();

        uint256 freshPool = ep.totalPool;
        uint256 randSeed = uint256(keccak256(abi.encode(rHash, epoch, freshPool, address(this))));
        uint8 winTile = uint8((randSeed % GRID_SIZE) + 1);
        ep.winningTile = winTile;
        ep.resolved = true;

        _settleEpochPools(epoch, ep, freshPool, randSeed, revealer);
    }

    function _accrueResolverRewards(
        uint256 epoch,
        bool wasCommitted,
        uint256 freshPool,
        address revealer
    ) private returns (uint256 resolverTotal) {
        if (wasCommitted) {
            uint256 commitReward = Math.mulDiv(freshPool, RESOLVER_COMMIT_BPS, BPS_DENOMINATOR);
            uint256 revealReward = Math.mulDiv(freshPool, RESOLVER_REVEAL_BPS, BPS_DENOMINATOR);
            address committerAddr = resolveCommitter[epoch];
            if (committerAddr == revealer) {
                pendingResolverRewards[revealer] += commitReward + revealReward;
            } else {
                pendingResolverRewards[committerAddr] += commitReward;
                pendingResolverRewards[revealer] += revealReward;
            }
            return commitReward + revealReward;
        }
        resolverTotal = Math.mulDiv(
            freshPool,
            RESOLVER_COMMIT_BPS + RESOLVER_REVEAL_BPS,
            BPS_DENOMINATOR
        );
        pendingResolverRewards[revealer] += resolverTotal;
    }

    function _settleEpochPools(
        uint256 epoch,
        EpochPacked storage ep,
        uint256 freshPool,
        uint256 randSeed,
        address revealer
    ) private {
        uint256 baseRewardPool = freshPool;
        {
            uint256 surgeAccrual = Math.mulDiv(freshPool, SURGE_JACKPOT_BPS, BPS_DENOMINATOR);
            uint256 grandAccrual = Math.mulDiv(freshPool, GRAND_JACKPOT_BPS, BPS_DENOMINATOR);
            uint256 resolverTotal = _accrueResolverRewards(epoch, ep.resolveCommitted, freshPool, revealer);
            uint256 nextSurgePool = uint256(_surgeJackpotPool) + surgeAccrual;
            uint256 nextGrandPool = uint256(_grandJackpotPool) + grandAccrual;
            if (nextSurgePool > MAX_PACKED_AMOUNT || nextGrandPool > MAX_PACKED_AMOUNT) revert AmountOverflow();
            _surgeJackpotPool = uint128(nextSurgePool);
            _grandJackpotPool = uint128(nextGrandPool);
            baseRewardPool -= surgeAccrual + grandAccrual + resolverTotal;
        }

        uint256 xpAccrual = Math.mulDiv(freshPool, XP_MERKLE_BPS, BPS_DENOMINATOR);
        uint256 treasuryAccrual = Math.mulDiv(freshPool, TREASURY_BPS, BPS_DENOMINATOR);
        uint256 nearMissPoolOut = 0;
        {
            uint256 nearMissAccrual = Math.mulDiv(freshPool, NEAR_MISS_BPS, BPS_DENOMINATOR);
            baseRewardPool -= xpAccrual + treasuryAccrual + nearMissAccrual;
            uint256 nearMissStake = _sumAdjacentTileStake(epoch, ep.winningTile);
            if (nearMissStake > 0) {
                if (nearMissAccrual > MAX_PACKED_AMOUNT || nearMissStake > MAX_PACKED_AMOUNT) revert AmountOverflow();
                ep.nearMissPool = uint128(nearMissAccrual);
                ep.nearMissTotalStake = uint128(nearMissStake);
                nearMissPoolOut = nearMissAccrual;
            } else {
                xpAccrual += nearMissAccrual;
            }
        }

        {
            uint256 nextXpPool = uint256(_xpMerklePool) + xpAccrual;
            uint256 nextTreasury = uint256(_pendingTreasuryFee) + treasuryAccrual;
            if (nextXpPool > MAX_PACKED_AMOUNT || nextTreasury > MAX_PACKED_AMOUNT) revert AmountOverflow();
            _xpMerklePool = uint128(nextXpPool);
            _pendingTreasuryFee = uint128(nextTreasury);
        }

        if (tilePools(epoch, ep.winningTile) == 0) {
            uint256 nextRollover = uint256(_rolloverPool) + baseRewardPool;
            if (nextRollover > MAX_PACKED_AMOUNT) revert AmountOverflow();
            _rolloverPool = uint128(nextRollover);
            _emitEpochResolved(epoch, freshPool, 0, nearMissPoolOut, treasuryAccrual);
            return;
        }

        uint256 totalReward = baseRewardPool + uint256(_rolloverPool) + _claimJackpotsForEpoch(epoch, ep.winningTile, randSeed, ep);
        if (totalReward > MAX_PACKED_AMOUNT) revert AmountOverflow();
        _rolloverPool = 0;
        ep.rewardPool = uint128(totalReward);

        _emitEpochResolved(epoch, freshPool, totalReward, nearMissPoolOut, treasuryAccrual);
    }

    function _emitEpochResolved(
        uint256 epoch,
        uint256 freshPool,
        uint256 totalReward,
        uint256 nearMissPoolOut,
        uint256 treasuryAccrual
    ) private {
        EpochPacked storage ep = _epochs[epoch];
        emit EpochResolved(
            epoch,
            ep.winningTile,
            freshPool,
            totalReward,
            nearMissPoolOut,
            treasuryAccrual,
            ep.isSurgeJackpot,
            ep.isGrandJackpot
        );
    }

    function _claimJackpotsForEpoch(
        uint256 epoch,
        uint8 winTile,
        uint256 randSeed,
        EpochPacked storage ep
    ) private returns (uint256 jackpotBonus) {
        uint256 anchorTime = uint256(epochEndTime);
        if (_rollUniformJackpot(randSeed, "SURGE", surgeWindowStart, SURGE_INTERVAL, anchorTime)) {
            surgeWindowStart = uint64(block.timestamp);
            uint256 surgeAmt = _surgeJackpotPool;
            if (surgeAmt > 0) {
                _surgeJackpotPool = 0;
                jackpotBonus += surgeAmt;
                ep.isSurgeJackpot = true;
                emit JackpotWon(epoch, false, surgeAmt, winTile);
            }
        }
        if (_rollUniformJackpot(randSeed, "GRAND", grandWindowStart, GRAND_INTERVAL, anchorTime)) {
            grandWindowStart = uint64(block.timestamp);
            uint256 grandAmt = _grandJackpotPool;
            if (grandAmt > 0) {
                _grandJackpotPool = 0;
                jackpotBonus += grandAmt;
                ep.isGrandJackpot = true;
                emit JackpotWon(epoch, true, grandAmt, winTile);
            }
        }
    }

    function _rollUniformJackpot(
        uint256 randSeed,
        bytes memory domain,
        uint64 windowStart,
        uint256 interval,
        uint256 anchorTime
    ) private view returns (bool) {
        uint256 windowEnd = uint256(windowStart) + interval;
        if (anchorTime >= windowEnd) return true;
        uint256 remainingSeconds = windowEnd - anchorTime;
        if (remainingSeconds > interval) {
            remainingSeconds = interval;
        }
        uint256 remainingRounds = Math.ceilDiv(remainingSeconds, epochDuration);
        if (remainingRounds <= 1) return true;
        uint256 roll = uint256(keccak256(abi.encode(randSeed, domain))) % remainingRounds;
        return roll == 0;
    }

    function _sumAdjacentTileStake(uint256 epoch, uint8 winTile) private view returns (uint256 sumStake) {
        uint256 idx = uint256(winTile) - 1;
        uint256 row = idx / GRID_SIDE;
        uint256 col = idx % GRID_SIDE;
        if (row > 0) sumStake += tilePools(epoch, winTile - GRID_SIDE);
        if (row + 1 < GRID_SIDE) sumStake += tilePools(epoch, winTile + GRID_SIDE);
        if (col > 0) sumStake += tilePools(epoch, winTile - 1);
        if (col + 1 < GRID_SIDE) sumStake += tilePools(epoch, winTile + 1);
    }

    function _adjacentMask(uint8 winTile) private pure returns (uint32 mask) {
        uint256 idx = uint256(winTile) - 1;
        uint256 row = idx / GRID_SIDE;
        uint256 col = idx % GRID_SIDE;
        if (row > 0) mask |= uint32(1) << (idx - GRID_SIDE);
        if (row + 1 < GRID_SIDE) mask |= uint32(1) << (idx + GRID_SIDE);
        if (col > 0) mask |= uint32(1) << (idx - 1);
        if (col + 1 < GRID_SIDE) mask |= uint32(1) << (idx + 1);
    }

    function _popcount25(uint256 x) private pure returns (uint256) {
        unchecked {
            x = x - ((x >> 1) & 0x55555555);
            x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
            x = (x + (x >> 4)) & 0x0F0F0F0F;
            x = (x + (x >> 8)) & 0x00FF00FF;
            return (x + (x >> 16)) & 0x3F;
        }
    }

    function _advanceEpoch() private {
        currentEpoch += 1;
        epochStartTime = uint64(block.timestamp);
        epochEndTime = uint64(block.timestamp + epochDuration);
    }

    // -------------------------------------------------------------------------
    // Unified Claims (Win + Near-Miss)
    // -------------------------------------------------------------------------

    function claimAll(uint256[] calldata claimEpochs) external nonReentrant returns (uint256 totalClaimed) {
        totalClaimed = _settleUserClaims(msg.sender, claimEpochs);
        if (totalClaimed == 0) revert NothingToClaim();
        lineaToken.safeTransfer(msg.sender, totalClaimed);
        emit ClaimedAll(msg.sender, totalClaimed);
    }

    function _epochClaimable(
        address user,
        uint256 epoch
    ) private view returns (uint256 winAmt, uint256 nearMissAmt) {
        EpochPacked storage ep = _epochs[epoch];
        if (!ep.resolved || ep.winningTile == 0) return (0, 0);

        UserEpochBet memory uBet = userEpochBets[epoch][user];
        if (uBet.tileMask == 0 || uBet.amount == 0) return (0, 0);

        uint8 winTile = ep.winningTile;
        if (!rewardClaimed[epoch][user] && ep.rewardPool > 0) {
            if ((uBet.tileMask & (uint32(1) << (uint256(winTile) - 1))) != 0) {
                uint256 tileTotal = tilePools(epoch, winTile);
                if (tileTotal > 0) {
                    winAmt = Math.mulDiv(uint256(ep.rewardPool), uint256(uBet.amount), tileTotal);
                }
            }
        }

        if (!nearMissClaimed[epoch][user] && ep.nearMissPool > 0 && ep.nearMissTotalStake > 0) {
            uint256 adjHits = _popcount25(uBet.tileMask & _adjacentMask(winTile));
            if (adjHits > 0) {
                nearMissAmt = Math.mulDiv(
                    uint256(ep.nearMissPool),
                    adjHits * uint256(uBet.amount),
                    uint256(ep.nearMissTotalStake)
                );
            }
        }
    }

    function _settleUserClaims(address user, uint256[] calldata claimEpochs) private returns (uint256 totalClaimed) {
        uint256 len = claimEpochs.length;
        for (uint256 i = 0; i < len; ) {
            uint256 epoch = claimEpochs[i];
            (uint256 winAmt, uint256 nearMissAmt) = _epochClaimable(user, epoch);
            if (winAmt > 0) {
                rewardClaimed[epoch][user] = true;
            }
            if (nearMissAmt > 0) {
                nearMissClaimed[epoch][user] = true;
            }
            if (winAmt > 0 || nearMissAmt > 0) {
                totalClaimed += winAmt + nearMissAmt;
                emit RewardClaimed(user, epoch, winAmt, nearMissAmt);
            }
            unchecked {
                ++i;
            }
        }
    }

    function claimResolverRewards() external nonReentrant {
        uint256 amt = pendingResolverRewards[msg.sender];
        if (amt == 0) revert NothingToClaim();
        pendingResolverRewards[msg.sender] = 0;
        lineaToken.safeTransfer(msg.sender, amt);
        emit ResolverRewardClaimed(msg.sender, amt);
    }

    function claimTreasury() external nonReentrant {
        uint256 amt = _pendingTreasuryFee;
        if (amt == 0) revert NothingToFlush();
        _pendingTreasuryFee = 0;
        lineaToken.safeTransfer(treasuryRecipient, amt);
        emit TreasuryClaimed(treasuryRecipient, amt);
    }

    // -------------------------------------------------------------------------
    // Weekly Season XP Merkle Rewards
    // -------------------------------------------------------------------------

    function publishSeasonMerkleRoot(
        uint256 week,
        bytes32 merkleRoot,
        uint256 budgetAllocated
    ) external onlyOwner {
        if (merkleRoot == bytes32(0)) revert InvalidMerkleRoot();
        if (seasonMerkleRoots[week] != bytes32(0)) revert SeasonAlreadyPublished();
        if (budgetAllocated == 0 || budgetAllocated > uint256(_xpMerklePool)) revert InsufficientXpPool();

        _xpMerklePool -= uint128(budgetAllocated);
        seasonMerkleRoots[week] = merkleRoot;
        seasonRemainingBudget[week] = budgetAllocated;
        seasonPublishedAt[week] = uint64(block.timestamp);
        emit SeasonMerkleRootPublished(week, merkleRoot, budgetAllocated);
    }

    function claimSeasonReward(
        uint256 week,
        uint256 amount,
        bytes32[] calldata proof
    ) external nonReentrant {
        bytes32 root = seasonMerkleRoots[week];
        if (root == bytes32(0)) revert SeasonNotPublished();
        if (seasonWeekClaimed[week][msg.sender]) revert SeasonAlreadyClaimed();
        if (amount == 0) revert ZeroAmount();
        if (amount > seasonRemainingBudget[week]) revert SeasonBudgetExceeded();

        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(week, msg.sender, amount))));
        if (!MerkleProof.verify(proof, root, leaf)) revert InvalidMerkleProof();

        seasonWeekClaimed[week][msg.sender] = true;
        seasonRemainingBudget[week] -= amount;
        lineaToken.safeTransfer(msg.sender, amount);
        emit SeasonRewardClaimed(week, msg.sender, amount);
    }

    function recycleExpiredSeasonBudget(uint256 week) external onlyOwner {
        if (seasonMerkleRoots[week] == bytes32(0)) revert SeasonNotPublished();
        if (block.timestamp < uint256(seasonPublishedAt[week]) + SEASON_RECYCLE_DELAY) {
            revert SeasonRecycleTooEarly();
        }
        uint256 remaining = seasonRemainingBudget[week];
        if (remaining == 0) revert NothingToClaim();
        uint256 nextXpPool = uint256(_xpMerklePool) + remaining;
        if (nextXpPool > MAX_PACKED_AMOUNT) revert AmountOverflow();
        seasonRemainingBudget[week] = 0;
        _xpMerklePool = uint128(nextXpPool);
        emit SeasonBudgetRecycled(week, remaining);
    }

    // -------------------------------------------------------------------------
    // Timelocked Admin Settings
    // -------------------------------------------------------------------------

    function queueEpochDuration(uint256 newDuration) external onlyOwner {
        if (newDuration < MIN_EPOCH_DURATION || newDuration > MAX_EPOCH_DURATION) {
            revert InvalidEpochDuration();
        }
        pendingEpochDuration = newDuration;
        pendingEpochDurationEta = uint64(block.timestamp + EPOCH_DURATION_TIMELOCK);
        emit EpochDurationQueued(newDuration, pendingEpochDurationEta);
    }

    function applyEpochDuration() external onlyOwner {
        if (pendingEpochDurationEta == 0) revert NoPendingChange();
        if (block.timestamp < pendingEpochDurationEta) revert TimelockNotReached();
        epochDuration = pendingEpochDuration;
        pendingEpochDuration = 0;
        pendingEpochDurationEta = 0;
        emit EpochDurationUpdated(epochDuration);
    }

    function queueTreasuryRecipient(address newRecipient) external onlyOwner {
        if (newRecipient == address(0)) revert InvalidTreasuryRecipient();
        pendingTreasuryRecipient = newRecipient;
        treasuryRecipientEta = uint64(block.timestamp + TREASURY_TIMELOCK);
        emit TreasuryRecipientQueued(newRecipient, treasuryRecipientEta);
    }

    function applyTreasuryRecipient() external onlyOwner {
        if (treasuryRecipientEta == 0) revert NoPendingChange();
        if (block.timestamp < treasuryRecipientEta) revert TimelockNotReached();
        treasuryRecipient = pendingTreasuryRecipient;
        pendingTreasuryRecipient = address(0);
        treasuryRecipientEta = 0;
        emit TreasuryRecipientUpdated(treasuryRecipient);
    }

    // -------------------------------------------------------------------------
    // Views
    // -------------------------------------------------------------------------

    function getTileData(uint256 epoch) external view returns (uint256[] memory pools, uint256[] memory userCounts) {
        pools = new uint256[](GRID_SIZE);
        userCounts = new uint256[](GRID_SIZE);
        for (uint256 w = 0; w < 12; ) {
            uint256 word = _tilePoolsPacked[epoch][w];
            uint256 base = w << 1;
            pools[base] = word & UINT128_MASK;
            pools[base + 1] = word >> 128;
            unchecked {
                ++w;
            }
        }
        pools[24] = _tilePoolsPacked[epoch][12] & UINT128_MASK;
    }

    function getUserBets(uint256 epoch, address user) external view returns (uint256[] memory bets) {
        bets = new uint256[](GRID_SIZE);
        UserEpochBet memory uBet = userEpochBets[epoch][user];
        if (uBet.tileMask == 0 || uBet.amount == 0) return bets;
        uint256 mask = uBet.tileMask;
        uint256 amt = uBet.amount;
        for (uint256 i = 0; i < GRID_SIZE; ) {
            if ((mask & (uint256(1) << i)) != 0) {
                bets[i] = amt;
            }
            unchecked {
                ++i;
            }
        }
    }

    function userTileBets(uint256 epoch, uint256 tileId, address user) external view returns (uint256) {
        if (tileId == 0 || tileId > GRID_SIZE) return 0;
        UserEpochBet memory uBet = userEpochBets[epoch][user];
        return (uint256(uBet.tileMask) & (uint256(1) << (tileId - 1))) != 0 ? uint256(uBet.amount) : 0;
    }

    function getClaimableSummary(
        address user,
        uint256[] calldata checkEpochs
    ) external view returns (uint256 totalWin, uint256 totalNearMiss) {
        uint256 len = checkEpochs.length;
        for (uint256 i = 0; i < len; ) {
            (uint256 winAmt, uint256 nearMissAmt) = _epochClaimable(user, checkEpochs[i]);
            totalWin += winAmt;
            totalNearMiss += nearMissAmt;
            unchecked {
                ++i;
            }
        }
    }
}
