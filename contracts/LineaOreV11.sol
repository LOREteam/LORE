// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/**
 * @title LineaOreV11
 * @notice 5x5 mining grid with V11.5 mainnet-hardened, gas-optimized architecture:
 *   - 94.00% Winners (+100% rollover)
 *   -  1.50% Surge Jackpot (constant 1/120 roll per active round, >=2 unique bettors, no pity sniping)
 *   -  1.50% Grand Jackpot (constant 1/4,320 roll per active round, >=2 unique bettors, no pity sniping)
 *   -  1.00% Treasury
 *   -  0.05% Resolver (full 0.05% on 1-tx resolve; 0.02% commit + 0.03% reveal on >255-block fallback -> vaultBalance)
 *   -  0.95% Near-Miss (orthogonal adjacent tiles, falls back to XP Merkle pool when empty)
 *   -  1.00% Season XP Merkle Pool (weekly claims)
 *   -  0.00% Burn
 *   - Level 1: Fixed 13-slot generation-tagged _activeTilePools (uint112 | uint112 | uint32 epochTag).
 *   - Level 2: Internal vaultBalance + single reusable _activeBets slot with auto-settlement on next bet.
 *   - Level 3: Prepaid Standing Orders (Batch Auto-Miner) via O(0)-idle difference arrays,
 *     Solo/AFK Guard (solo standing-only round cannot be resolved/drained), and 100%-refund cancellation.
 */
contract LineaOreV11 is Ownable2Step, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    IERC20 public immutable lineaToken;

    uint256 public constant GRID_SIZE = 25;
    uint256 private constant GRID_SIDE = 5;
    uint32 private constant FULL_GRID_MASK = uint32((1 << 25) - 1);
    uint256 public constant MIN_BET_PER_TILE = 1 ether;
    uint32 public constant MIN_JACKPOT_UNIQUE_BETTORS = 2;
    uint32 public constant SURGE_ODDS_DENOMINATOR = 120;
    uint32 public constant GRAND_ODDS_DENOMINATOR = 4_320;
    uint32 private constant MIN_STANDING_EPOCHS = 2;
    uint32 public constant MAX_STANDING_EPOCHS = 1000;
    uint32 private constant MAX_AUTO_SETTLE_EPOCHS = 250;
    uint256 private constant MAX_PACKED_AMOUNT = type(uint128).max;
    uint256 private constant MAX_TILE_POOL = type(uint96).max; // ~7.9e28 wei (79B LINEA), packs deltas in 1 slot
    uint256 private constant UINT112_MASK = type(uint112).max;

    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 private constant SURGE_JACKPOT_BPS = 150;   // 1.50%
    uint256 private constant GRAND_JACKPOT_BPS = 150;   // 1.50%
    uint256 private constant TREASURY_BPS = 100;        // 1.00%
    uint256 private constant RESOLVER_COMMIT_BPS = 2;   // 0.02%
    uint256 private constant RESOLVER_REVEAL_BPS = 3;   // 0.03%
    uint256 private constant NEAR_MISS_BPS = 95;        // 0.95%
    uint256 private constant XP_MERKLE_BPS = 100;       // 1.00%

    uint256 private constant REVEAL_DELAY_BLOCKS = 1;
    uint256 private constant BLOCKHASH_WINDOW = 255;
    uint256 public constant MIN_EPOCH_BLOCKS = 5;
    uint256 public constant MAX_EPOCH_BLOCKS = 600;

    uint256 private constant MIN_EPOCH_DURATION = 30 seconds;
    uint256 private constant MAX_EPOCH_DURATION = 1 hours;
    uint256 private constant EPOCH_DURATION_TIMELOCK = 1 hours;
    uint256 public constant TREASURY_TIMELOCK = 24 hours;
    uint256 public constant SEASON_RECYCLE_DELAY = 30 days;

    struct EpochPacked {
        // Slot 0 (32 bytes exact)
        uint112 totalPool;
        uint64 lastBetBlock;
        uint32 uniqueBettors;
        uint8 winningTile;
        bool resolveCommitted;
        bool resolved;
        bool isSurgeJackpot;
        bool isGrandJackpot;
        bool hasManualBet;
        // Slot 1 (30 bytes: winning-epoch settlement writes only Slot 1 when nearMissStake == 0)
        uint128 rewardPool;
        uint112 winningTilePool;
        // Slot 2 (30 bytes: written only when nearMissStake > 0)
        uint128 nearMissPool;
        uint112 nearMissTotalStake;
        // Slot 3 (8 bytes: only written on >255-block fallback commit/recommit)
        uint64 revealBlock;
    }

    struct ActiveBet {
        uint64 epoch;
        uint32 tileMask;
        uint128 amount;
        bool winClaimed;
        bool nearMissClaimed;
    }

    struct StandingOrder {
        // 1 storage slot (40 + 40 + 40 + 32 + 104 = 256 bits)
        uint40 startEpoch;
        uint40 endEpoch;
        uint40 settledThroughEpoch;
        uint32 tileMask;
        uint104 amountPerTile;
    }

    struct EpochScheduleDelta {
        // 1 storage slot (96 + 96 + 16 + 16 + 16 + 16 = 256 bits)
        uint96 totalAdd;
        uint96 totalSub;
        uint16 addWordMask;
        uint16 subWordMask;
        uint16 bettorsAdd;
        uint16 bettorsSub;
    }

    uint256 public currentEpoch;
    uint256 public epochDuration;
    uint64 public epochStartTime;
    uint64 public epochEndTime;
    uint64 public epochEndBlock;
    uint32 public surgeActiveRounds;
    uint32 public grandActiveRounds;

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

    uint64 public epochBlocks;
    uint64 public pendingEpochBlocks;
    uint64 public pendingEpochBlocksEta;

    // Level 1: fixed 13-slot generation-tagged manual tile pools (uint112 lo | uint112 hi | uint32 epochTag)
    uint256[13] private _activeTilePools;

    // Level 3: fixed 13-slot running scheduled tile pools + O(0)-idle difference arrays
    uint256[13] private _runningScheduledTilePools;
    uint112 private _runningScheduledTotalPool;
    uint32 private _runningScheduledBettors;
    uint128 public totalStandingEscrow;

    mapping(uint256 => EpochPacked) private _epochs;
    mapping(uint256 => address) public resolveCommitter;
    mapping(address => uint256) public vaultBalance;
    mapping(address => ActiveBet) private _activeBets;
    mapping(address => StandingOrder) private _standingOrders;
    mapping(uint256 => EpochScheduleDelta) private _epochScheduleDeltas;
    mapping(uint256 => mapping(uint256 => uint256)) private _scheduledDeltaAdd;
    mapping(uint256 => mapping(uint256 => uint256)) private _scheduledDeltaSub;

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
    event ResolverRewardAccrued(address indexed resolver, uint256 indexed epoch, uint256 amount);
    event VaultDeposited(address indexed user, uint256 amount);
    event VaultWithdrawn(address indexed user, uint256 amount);
    event StandingOrderPlaced(
        address indexed user,
        uint64 startEpoch,
        uint64 endEpoch,
        uint32 tileMask,
        uint256 amountPerTile,
        uint256 totalCost
    );
    event StandingOrderCancelled(
        address indexed user,
        uint64 cancelledFromEpoch,
        uint256 refundedAmount,
        bool withdrawnToWallet
    );
    event StandingOrderSettled(
        address indexed user,
        uint64 fromEpoch,
        uint64 toEpoch,
        uint256 totalSettled
    );
    event TreasuryClaimed(address indexed recipient, uint256 amount);
    event SeasonMerkleRootPublished(uint256 indexed week, bytes32 root, uint256 budgetAllocated);
    event SeasonRewardClaimed(uint256 indexed week, address indexed user, uint256 amount);
    event SeasonBudgetRecycled(uint256 indexed week, uint256 amountReturned);
    event TreasuryRecipientQueued(address indexed newRecipient, uint64 eta);
    event TreasuryRecipientUpdated(address indexed newRecipient);
    event EpochDurationQueued(uint256 newDuration, uint64 eta);
    event EpochDurationUpdated(uint256 newDuration);
    event EpochBlocksQueued(uint256 newBlocks, uint64 eta);
    event EpochBlocksUpdated(uint256 newBlocks);

    error InvalidTokenAddress();
    error InvalidInitialOwner();
    error InvalidTreasuryRecipient();
    error InvalidEpochDuration();
    error InvalidEpochBlocks();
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
    error InvalidTileMask();
    error ZeroAmount();
    error BetBelowMinimum();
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
    error InsufficientVaultBalance();
    error InvalidStandingEpochs();
    error StandingOrderAlreadyActive();
    error UnsettledStandingOrder();
    error SoloStandingEpochCannotResolve();
    error NothingToCancel();

    constructor(
        address _lineaToken,
        address _initialOwner,
        address _treasuryRecipient,
        uint256 _epochDuration,
        uint256 _epochBlocks
    ) Ownable(_validatedOwner(_initialOwner)) {
        if (_lineaToken == address(0)) revert InvalidTokenAddress();
        if (_treasuryRecipient == address(0)) revert InvalidTreasuryRecipient();
        if (_epochDuration < MIN_EPOCH_DURATION || _epochDuration > MAX_EPOCH_DURATION) {
            revert InvalidEpochDuration();
        }
        if (_epochBlocks < MIN_EPOCH_BLOCKS || _epochBlocks > MAX_EPOCH_BLOCKS) {
            revert InvalidEpochBlocks();
        }

        lineaToken = IERC20(_lineaToken);
        treasuryRecipient = _treasuryRecipient;
        epochDuration = _epochDuration;
        epochBlocks = uint64(_epochBlocks);
        currentEpoch = 1;
        _resetEpochWindow();
        surgeWindowStart = uint64(block.timestamp);
        grandWindowStart = uint64(block.timestamp);
    }

    function _resetEpochWindow() private {
        epochStartTime = uint64(block.timestamp);
        epochEndTime = uint64(block.timestamp + epochDuration);
        epochEndBlock = uint64(block.number + epochBlocks);
    }

    function _checkedUint128(uint256 x) private pure returns (uint128) {
        if (x > MAX_PACKED_AMOUNT) revert AmountOverflow();
        return uint128(x);
    }

    function _checkedTilePool(uint256 x) private pure returns (uint112) {
        if (x > MAX_TILE_POOL) revert AmountOverflow();
        return uint112(x);
    }

    function _checkedAddEpochStake(EpochPacked storage ep, uint256 addAmount) private {
        uint256 nextTotalPool = uint256(ep.totalPool) + addAmount;
        if (nextTotalPool > MAX_TILE_POOL || ep.uniqueBettors == type(uint32).max) revert AmountOverflow();
        ep.totalPool = uint112(nextTotalPool);
        ep.lastBetBlock = uint64(block.number);
        ep.uniqueBettors += 1;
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

    function rolloverPool() external view returns (uint256) { return _rolloverPool; }
    function surgeJackpotPool() external view returns (uint256) { return _surgeJackpotPool; }
    function grandJackpotPool() external view returns (uint256) { return _grandJackpotPool; }
    function xpMerklePool() external view returns (uint256) { return _xpMerklePool; }
    function pendingTreasuryFee() external view returns (uint256) { return _pendingTreasuryFee; }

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

    function epochUniqueBettors(uint256 epoch) external view returns (uint32) {
        return _epochs[epoch].uniqueBettors;
    }

    function epochHasManualBet(uint256 epoch) external view returns (bool) {
        return _epochs[epoch].hasManualBet;
    }

    function isSoloStandingPaused() external view returns (bool) {
        return _isSoloStandingEpoch(_epochs[currentEpoch]);
    }

    function getActiveBet(
        address user
    ) external view returns (uint64 epoch, uint32 tileMask, uint128 amount, bool winClaimed, bool nearMissClaimed) {
        ActiveBet storage ab = _activeBets[user];
        return (ab.epoch, ab.tileMask, ab.amount, ab.winClaimed, ab.nearMissClaimed);
    }

    function getStandingOrder(
        address user
    )
        external
        view
        returns (uint64 startEpoch, uint64 endEpoch, uint64 settledThroughEpoch, uint32 tileMask, uint128 amountPerTile)
    {
        StandingOrder storage so = _standingOrders[user];
        if (so.tileMask == 0) return (0, 0, 0, 0, 0);
        return (so.startEpoch, so.endEpoch, so.settledThroughEpoch, so.tileMask, so.amountPerTile);
    }

    function _userBetForEpoch(
        uint256 epoch,
        address user
    ) private view returns (uint32 mask, uint128 amt, bool winDone, bool nmDone) {
        ActiveBet storage ab = _activeBets[user];
        if (ab.epoch == epoch && ab.tileMask != 0) {
            return (ab.tileMask, ab.amount, ab.winClaimed, ab.nearMissClaimed);
        }
        StandingOrder storage so = _standingOrders[user];
        if (so.tileMask != 0 && epoch >= so.startEpoch && epoch <= so.endEpoch) {
            bool settled = epoch <= so.settledThroughEpoch;
            return (so.tileMask, so.amountPerTile, settled, settled);
        }
    }

    function userEpochBets(uint256 epoch, address user) external view returns (uint32 tileMask, uint128 amount) {
        (tileMask, amount, , ) = _userBetForEpoch(epoch, user);
    }

    function rewardClaimed(uint256 epoch, address user) external view returns (bool) {
        (, , bool winDone, ) = _userBetForEpoch(epoch, user);
        return winDone;
    }

    function nearMissClaimed(uint256 epoch, address user) external view returns (bool) {
        (, , , bool nmDone) = _userBetForEpoch(epoch, user);
        return nmDone;
    }

    function _unpackHalf(uint256 word, uint256 idx) private pure returns (uint256) {
        return (idx & 1) == 0 ? (word & UINT112_MASK) : ((word >> 112) & UINT112_MASK);
    }

    function _activeTilePoolAt(uint256 epoch, uint256 tileId, bool hasSched) private view returns (uint256) {
        uint256 idx = tileId - 1;
        uint256 w = idx >> 1;
        uint256 mWord = _activeTilePools[w];
        uint256 mVal = (mWord >> 224) == epoch ? _unpackHalf(mWord, idx) : 0;
        uint256 sVal = hasSched ? _unpackHalf(_runningScheduledTilePools[w], idx) : 0;
        return mVal + sVal;
    }

    function tilePools(uint256 epoch, uint256 tileId) public view returns (uint256) {
        if (tileId < 1 || tileId > GRID_SIZE) return 0;
        if (epoch == currentEpoch) {
            return _activeTilePoolAt(epoch, tileId, _runningScheduledTotalPool != 0);
        }
        EpochPacked storage ep = _epochs[epoch];
        return (ep.resolved && ep.winningTile == tileId) ? ep.winningTilePool : 0;
    }

    // -------------------------------------------------------------------------
    // Vault (Deposit / Withdraw / ClaimAndWithdraw)
    // -------------------------------------------------------------------------

    function deposit(uint256 amount) external nonReentrant {
        _deposit(amount);
    }

    function depositWithPermit(
        uint256 amount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        // Front-run safe EIP-2612 permit: if permit was already executed on-chain,
        // _safePull below still succeeds via the resulting allowance (or reverts if invalid).
        try IERC20Permit(address(lineaToken)).permit(msg.sender, address(this), amount, deadline, v, r, s) {} catch {}
        _deposit(amount);
    }

    function _deposit(uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        vaultBalance[msg.sender] += amount;
        _safePull(msg.sender, amount);
        emit VaultDeposited(msg.sender, amount);
    }

    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 bal = vaultBalance[msg.sender];
        if (amount > bal) revert InsufficientVaultBalance();
        unchecked {
            vaultBalance[msg.sender] = bal - amount;
        }
        _safeSend(msg.sender, amount);
        emit VaultWithdrawn(msg.sender, amount);
    }

    function claimAndWithdraw() external nonReentrant returns (uint256 totalWithdrawn) {
        uint256 activeSettled = _autoSettleActiveBet(msg.sender, true, true);
        (, uint32 standingEpochsSettled) = _settleStandingOrderRange(msg.sender, MAX_AUTO_SETTLE_EPOCHS, true);

        totalWithdrawn = vaultBalance[msg.sender];
        if (totalWithdrawn == 0) {
            if (activeSettled == 0 && standingEpochsSettled == 0) revert NothingToClaim();
            return 0;
        }
        vaultBalance[msg.sender] = 0;
        _safeSend(msg.sender, totalWithdrawn);
        emit VaultWithdrawn(msg.sender, totalWithdrawn);
        emit ClaimedAll(msg.sender, totalWithdrawn);
    }

    // -------------------------------------------------------------------------
    // Betting (Strictly Epoch-Bound, Vault-First Funding, Auto-Settle)
    // -------------------------------------------------------------------------

    function placeBatchBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount
    ) external nonReentrant {
        _placeBatchBetsBitmapForEpoch(expectedEpoch, tileMask, amount);
    }

    /// @notice Compact 1-word calldata betting entrypoint (-64% L1 calldata vs placeBatchBetsBitmapForEpoch).
    /// Layout: bits [0..63] expectedEpoch (uint64) | [64..95] tileMask (uint32) | [96..223] amountPerTile (uint128).
    function betPacked(uint256 packed) external nonReentrant {
        if ((packed >> 224) != 0) revert AmountOverflow();
        _placeBatchBetsBitmapForEpoch(
            uint64(packed),
            uint32(packed >> 64),
            uint128(packed >> 96)
        );
    }

    function _placeBatchBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount
    ) private {
        _validateBetInputs(tileMask, amount);
        uint256 epoch = _prepareOpenEpochForBet(expectedEpoch);
        _applyBitmapBets(msg.sender, epoch, tileMask, amount, true);
    }

    function reinvestBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount,
        uint256[] calldata claimEpochs
    ) external nonReentrant {
        _validateBetInputs(tileMask, amount);
        uint256 epoch = _prepareOpenEpochForBet(expectedEpoch);
        uint256 claimed = _settleUserClaims(msg.sender, claimEpochs);
        if (claimed == 0) revert NothingToClaim();

        uint256 totalCost = _applyBitmapBets(msg.sender, epoch, tileMask, amount, false);

        if (totalCost > claimed) {
            _fundCost(msg.sender, totalCost - claimed);
        } else if (claimed > totalCost) {
            vaultBalance[msg.sender] += claimed - totalCost;
        }

        emit BetsReinvested(msg.sender, epoch, claimed, totalCost);
    }

    function _validateBetInputs(uint32 tileMask, uint256 amount) private pure {
        if (tileMask == 0 || (tileMask & ~FULL_GRID_MASK) != 0) revert InvalidTileMask();
        if (amount == 0) revert ZeroAmount();
        if (amount < MIN_BET_PER_TILE) revert BetBelowMinimum();
        if (amount > MAX_TILE_POOL) revert AmountOverflow();
    }

    function _prepareOpenEpochForBet(uint256 expectedEpoch) private returns (uint256 epoch) {
        epoch = currentEpoch;
        EpochPacked storage ep = _epochs[epoch];
        if (block.number < epochEndBlock) {
            if (expectedEpoch != epoch) revert UnexpectedEpoch();
            if (ep.resolveCommitted || ep.resolved) revert BettingClosed();
            return epoch;
        }

        if (ep.resolved) revert BettingClosed();

        if (ep.totalPool == 0) {
            if (expectedEpoch != epoch && expectedEpoch != epoch + 1) revert UnexpectedEpoch();
            ep.resolved = true;
            emit EpochResolved(epoch, 0, 0, 0, 0, 0, false, false);
            return _advanceEpoch();
        }

        if (_isSoloStandingEpoch(ep)) {
            if (expectedEpoch == epoch) {
                _resetEpochWindow();
                return epoch;
            }
            revert SoloStandingEpochCannotResolve();
        }

        if (expectedEpoch == epoch) revert EpochEnded();
        if (expectedEpoch != epoch + 1) revert UnexpectedEpoch();

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
        return _advanceEpoch();
    }

    function _applyBitmapBets(
        address player,
        uint256 epoch,
        uint32 tileMask,
        uint256 amount,
        bool fundFromVault
    ) private returns (uint256 totalCost) {
        ActiveBet storage ab = _activeBets[player];
        if (ab.epoch == epoch && ab.tileMask != 0) revert AlreadyBetInEpoch();
        if (_hasStandingOrderAtEpoch(player, epoch)) revert AlreadyBetInEpoch();

        if (ab.tileMask != 0 && ab.epoch < epoch) {
            _autoSettleActiveBet(player, true, false);
        }

        totalCost = _popcount25(tileMask) * amount;
        if (totalCost > MAX_TILE_POOL) revert AmountOverflow();

        EpochPacked storage ep = _epochs[epoch];
        _checkedAddEpochStake(ep, totalCost);
        ep.hasManualBet = true;

        _activeBets[player] = ActiveBet({
            epoch: uint64(epoch),
            tileMask: tileMask,
            amount: uint128(amount),
            winClaimed: false,
            nearMissClaimed: false
        });

        _writeActiveManualTilePools(epoch, tileMask, amount);

        if (fundFromVault) {
            _fundCost(player, totalCost);
        }

        emit BatchBetPlaced(player, epoch, tileMask, amount, totalCost);
    }

    function _applyPairDelta(
        uint256 word,
        uint256 pairMask,
        uint256 amount,
        uint256 hiShift,
        bool isAdd
    ) private pure returns (uint256) {
        unchecked {
            if (isAdd) {
                if ((pairMask & 1) != 0) word += amount;
                if ((pairMask & 2) != 0) word += hiShift;
            } else {
                if ((pairMask & 1) != 0) word -= amount;
                if ((pairMask & 2) != 0) word -= hiShift;
            }
        }
        return word;
    }

    function _writeActiveManualTilePools(uint256 epoch, uint32 tileMask, uint256 amount) private {
        uint256 hiShift = amount << 112;
        uint256 tag = epoch << 224;
        uint256 remaining = uint256(tileMask);
        uint256 w = 0;
        while (remaining != 0) {
            uint256 pairMask = remaining & 3;
            if (pairMask != 0) {
                uint256 word = _activeTilePools[w];
                if ((word >> 224) != epoch) {
                    word = tag;
                }
                _activeTilePools[w] = _applyPairDelta(word, pairMask, amount, hiShift, true);
            }
            unchecked {
                remaining >>= 2;
                ++w;
            }
        }
    }

    function _fundCost(address player, uint256 totalCost) private {
        if (totalCost == 0) return;
        uint256 bal = vaultBalance[player];
        if (bal >= totalCost) {
            unchecked {
                vaultBalance[player] = bal - totalCost;
            }
            return;
        }
        if (bal > 0) {
            vaultBalance[player] = 0;
        }
        _safePull(player, totalCost - bal);
    }

    function _safeSend(address to, uint256 amount) private {
        lineaToken.safeTransfer(to, amount);
    }

    function _safePull(address from, uint256 amount) private {
        lineaToken.safeTransferFrom(from, address(this), amount);
    }

    function _mulDiv(uint256 a, uint256 b, uint256 c) private pure returns (uint256) {
        return (a * b) / c;
    }

    function _autoSettleActiveBet(
        address player,
        bool creditToVault,
        bool markClaimed
    ) private returns (uint256 settled) {
        ActiveBet storage ab = _activeBets[player];
        if (ab.tileMask == 0) return 0;
        uint256 epNum = ab.epoch;
        if (epNum >= currentEpoch) return 0;
        EpochPacked storage ep = _epochs[epNum];
        if (!ep.resolved) return 0;

        (uint256 winAmt, uint256 nearMissAmt) = _computePayoutForMask(
            ep,
            ab.tileMask,
            ab.amount,
            !ab.winClaimed,
            !ab.nearMissClaimed
        );
        if (markClaimed) {
            ab.winClaimed = true;
            ab.nearMissClaimed = true;
        }
        settled = winAmt + nearMissAmt;
        if (settled > 0) {
            if (creditToVault) {
                vaultBalance[player] += settled;
            }
            emit RewardClaimed(player, epNum, winAmt, nearMissAmt);
        }
    }

    // -------------------------------------------------------------------------
    // Standing Orders (Batch Auto-Miner) with Solo/AFK Guard & 100% Refund Cancel
    // -------------------------------------------------------------------------

    function placeStandingOrder(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amountPerTile,
        uint32 numEpochs
    ) external nonReentrant {
        _placeStandingOrder(expectedEpoch, tileMask, amountPerTile, numEpochs);
    }

    /// @notice Compact 1-word calldata standing-order entrypoint (-73% L1 calldata vs placeStandingOrder).
    /// Layout: [0..63] expectedEpoch (uint64) | [64..95] tileMask (uint32) | [96..111] numEpochs (uint16) | [112..239] amountPerTile (uint128).
    function standingOrderPacked(uint256 packed) external nonReentrant {
        if ((packed >> 240) != 0) revert AmountOverflow();
        _placeStandingOrder(
            uint64(packed),
            uint32(packed >> 64),
            uint128(packed >> 112),
            uint16(packed >> 96)
        );
    }

    function _placeStandingOrder(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amountPerTile,
        uint32 numEpochs
    ) private {
        _validateBetInputs(tileMask, amountPerTile);
        if (numEpochs < MIN_STANDING_EPOCHS || numEpochs > MAX_STANDING_EPOCHS) {
            revert InvalidStandingEpochs();
        }

        uint256 costPerEpoch = _popcount25(tileMask) * amountPerTile;
        uint256 totalCost = costPerEpoch * uint256(numEpochs);
        if (
            costPerEpoch > MAX_TILE_POOL ||
            totalCost > MAX_TILE_POOL ||
            uint256(_runningScheduledTotalPool) + uint256(totalStandingEscrow) + totalCost > MAX_TILE_POOL
        ) {
            revert AmountOverflow();
        }

        uint256 cur = currentEpoch;
        EpochPacked storage curEp = _epochs[cur];
        bool isFutureStart =
            block.number < epochEndBlock &&
            !curEp.resolved &&
            !curEp.resolveCommitted &&
            expectedEpoch == cur + 1;
        uint256 startEpoch = isFutureStart ? cur + 1 : _prepareOpenEpochForBet(expectedEpoch);
        if (!isFutureStart) {
            cur = startEpoch;
        }

        uint256 endEpoch = startEpoch + uint256(numEpochs) - 1;
        if (endEpoch >= type(uint32).max) revert AmountOverflow();

        if (startEpoch == cur) {
            ActiveBet storage ab = _activeBets[msg.sender];
            if (ab.epoch == startEpoch && ab.tileMask != 0) revert AlreadyBetInEpoch();
        }

        StandingOrder storage prev = _standingOrders[msg.sender];
        if (prev.tileMask != 0) {
            if (prev.endEpoch >= cur) revert StandingOrderAlreadyActive();
            _settleStandingOrderRange(msg.sender, MAX_AUTO_SETTLE_EPOCHS, true);
            if (prev.tileMask != 0) revert UnsettledStandingOrder();
        }

        _autoSettleActiveBet(msg.sender, true, true);
        _fundCost(msg.sender, totalCost);

        _standingOrders[msg.sender] = StandingOrder({
            startEpoch: uint40(startEpoch),
            endEpoch: uint40(endEpoch),
            settledThroughEpoch: uint40(startEpoch - 1),
            tileMask: tileMask,
            amountPerTile: uint104(amountPerTile)
        });

        uint256 escrowDelta = totalCost;
        if (startEpoch == cur) {
            EpochPacked storage ep = _epochs[startEpoch];
            _checkedAddEpochStake(ep, costPerEpoch);
            _mutateRunningTilePools(tileMask, amountPerTile, true);
            _runningScheduledTotalPool += uint112(costPerEpoch);
            _runningScheduledBettors += 1;

            escrowDelta = totalCost - costPerEpoch;
        } else {
            _updateScheduleDelta(startEpoch, tileMask, amountPerTile, costPerEpoch, true, true);
        }
        if (escrowDelta > 0) {
            totalStandingEscrow += uint128(escrowDelta);
        }
        _updateScheduleDelta(endEpoch + 1, tileMask, amountPerTile, costPerEpoch, false, true);

        emit StandingOrderPlaced(
            msg.sender,
            uint64(startEpoch),
            uint64(endEpoch),
            tileMask,
            amountPerTile,
            totalCost
        );
    }

    function cancelStandingOrder(bool withdrawToWallet) external nonReentrant returns (uint256 refundedAmount) {
        StandingOrder storage so = _standingOrders[msg.sender];
        uint256 cur = currentEpoch;
        uint40 startEp = so.startEpoch;
        uint40 endEp = so.endEpoch;
        uint40 settledThrough = so.settledThroughEpoch;
        uint32 tileMask = so.tileMask;
        uint104 amountPerTile = so.amountPerTile;
        if (tileMask == 0 || endEp < cur) revert NothingToCancel();

        uint256 costPerEpoch = _popcount25(tileMask) * uint256(amountPerTile);
        uint64 cancelledFrom;

        _updateScheduleDelta(uint256(endEp) + 1, tileMask, amountPerTile, costPerEpoch, false, false);

        unchecked {
            if (startEp > cur) {
                refundedAmount = (uint256(endEp) - uint256(startEp) + 1) * costPerEpoch;
                _updateScheduleDelta(startEp, tileMask, amountPerTile, costPerEpoch, true, false);
                totalStandingEscrow -= uint128(refundedAmount);
                cancelledFrom = startEp;
                _clearStandingOrder(msg.sender);
            } else if (_isSoloStandingEpoch(_epochs[cur])) {
                uint256 futureRefund = (uint256(endEp) - cur) * costPerEpoch;
                refundedAmount = costPerEpoch + futureRefund;

                _mutateRunningTilePools(tileMask, amountPerTile, false);
                _runningScheduledTotalPool -= uint112(costPerEpoch);
                _runningScheduledBettors -= 1;

                EpochPacked storage ep = _epochs[cur];
                ep.totalPool = 0;
                ep.uniqueBettors = 0;
                ep.lastBetBlock = 0;

                if (futureRefund > 0) {
                    totalStandingEscrow -= uint128(futureRefund);
                }
                cancelledFrom = uint64(cur);

                if (startEp == cur || settledThrough >= cur - 1) {
                    _clearStandingOrder(msg.sender);
                } else {
                    so.endEpoch = uint40(cur - 1);
                }
            } else {
                if (endEp == cur) revert NothingToCancel();
                refundedAmount = (uint256(endEp) - cur) * costPerEpoch;
                _updateScheduleDelta(cur + 1, tileMask, amountPerTile, costPerEpoch, false, true);
                totalStandingEscrow -= uint128(refundedAmount);
                so.endEpoch = uint40(cur);
                cancelledFrom = uint64(cur + 1);
            }
        }

        if (withdrawToWallet) {
            _safeSend(msg.sender, refundedAmount);
        } else {
            vaultBalance[msg.sender] += refundedAmount;
        }

        emit StandingOrderCancelled(msg.sender, cancelledFrom, refundedAmount, withdrawToWallet);
    }

    function settleStandingOrder(uint32 maxEpochsToSettle) external returns (uint256 totalSettled) {
        if (maxEpochsToSettle == 0) revert ZeroAmount();
        uint32 epochsSettled;
        (totalSettled, epochsSettled) = _settleStandingOrderRange(msg.sender, maxEpochsToSettle, true);
        if (epochsSettled == 0) revert NothingToClaim();
    }

    function _settleStandingOrderRange(
        address user,
        uint32 maxEpochsToSettle,
        bool creditToVault
    ) private returns (uint256 totalSettled, uint32 epochsSettled) {
        StandingOrder storage so = _standingOrders[user];
        uint32 mask = so.tileMask;
        if (mask == 0) return (0, 0);

        uint256 cur = currentEpoch;
        if (cur <= 1) return (0, 0);

        uint256 endEp = so.endEpoch;
        uint256 fromEpoch = uint256(so.settledThroughEpoch) + 1;
        uint256 limitEpoch = endEp < cur - 1 ? endEp : cur - 1;
        if (fromEpoch > limitEpoch) {
            if (endEp < cur) {
                _clearStandingOrder(user);
            }
            return (0, 0);
        }

        uint256 spanEnd = fromEpoch + uint256(maxEpochsToSettle) - 1;
        uint256 toEpoch = spanEnd < limitEpoch ? spanEnd : limitEpoch;

        {
            uint256 amt = so.amountPerTile;
            for (uint256 e = fromEpoch; e <= toEpoch; ) {
                totalSettled += _settleStandingOrderEpoch(user, e, mask, amt);
                unchecked {
                    ++e;
                }
            }
        }

        if (toEpoch >= endEp && endEp < cur) {
            _clearStandingOrder(user);
        } else {
            so.settledThroughEpoch = uint40(toEpoch);
        }
        if (creditToVault && totalSettled > 0) {
            vaultBalance[user] += totalSettled;
        }
        emit StandingOrderSettled(user, uint64(fromEpoch), uint64(toEpoch), totalSettled);
        epochsSettled = uint32(toEpoch - fromEpoch + 1);
    }

    function _clearStandingOrder(address user) private {
        _standingOrders[user].tileMask = 0;
    }

    function _settleStandingOrderEpoch(
        address user,
        uint256 epoch,
        uint32 mask,
        uint256 amt
    ) private returns (uint256 settled) {
        EpochPacked storage ep = _epochs[epoch];
        if (!ep.resolved || ep.winningTile == 0) return 0;
        (uint256 winAmt, uint256 nearMissAmt) = _computePayoutForMask(ep, mask, amt, true, true);
        settled = winAmt + nearMissAmt;
        if (settled > 0) {
            emit RewardClaimed(user, epoch, winAmt, nearMissAmt);
        }
    }

    function _hasStandingOrderAtEpoch(address user, uint256 epoch) private view returns (bool) {
        StandingOrder storage so = _standingOrders[user];
        return so.tileMask != 0 && epoch >= so.startEpoch && epoch <= so.endEpoch;
    }

    function _isSoloStandingEpoch(EpochPacked storage ep) private view returns (bool) {
        return ep.totalPool > 0 && ep.uniqueBettors == 1 && !ep.hasManualBet && !ep.resolved;
    }

    function _mutateRunningTilePools(uint32 tileMask, uint256 amount, bool isAdd) private {
        uint256 hiShift = amount << 112;
        uint256 remaining = uint256(tileMask);
        uint256 w = 0;
        while (remaining != 0) {
            uint256 pairMask = remaining & 3;
            if (pairMask != 0) {
                _runningScheduledTilePools[w] = _applyPairDelta(
                    _runningScheduledTilePools[w],
                    pairMask,
                    amount,
                    hiShift,
                    isAdd
                );
            }
            unchecked {
                remaining >>= 2;
                ++w;
            }
        }
    }

    function _applyScheduleBucket(
        bool isAddingEntry,
        uint96 total,
        uint16 wordMask,
        uint16 bettors,
        uint96 cost,
        uint16 maskOut
    ) private pure returns (uint96, uint16, uint16) {
        if (isAddingEntry) {
            if (bettors == type(uint16).max) revert AmountOverflow();
            unchecked {
                return (total + cost, wordMask | maskOut, bettors + 1);
            }
        }
        unchecked {
            return (total - cost, wordMask & ~maskOut, bettors - 1);
        }
    }

    function _updateScheduleDelta(
        uint256 epoch,
        uint32 tileMask,
        uint256 amount,
        uint256 costPerEpoch,
        bool isAddBucket,
        bool isAddingEntry
    ) private {
        EpochScheduleDelta storage d = _epochScheduleDeltas[epoch];
        mapping(uint256 => uint256) storage deltaMap = isAddBucket
            ? _scheduledDeltaAdd[epoch]
            : _scheduledDeltaSub[epoch];

        uint16 maskOut = 0;
        uint256 hiShift = amount << 112;
        uint256 remaining = uint256(tileMask);
        uint256 w = 0;
        while (remaining != 0) {
            uint256 pairMask = remaining & 3;
            if (pairMask != 0) {
                uint256 word = _applyPairDelta(deltaMap[w], pairMask, amount, hiShift, isAddingEntry);
                deltaMap[w] = word;
                if (isAddingEntry || word == 0) {
                    maskOut |= uint16(1 << w);
                }
            }
            unchecked {
                remaining >>= 2;
                ++w;
            }
        }

        if (isAddBucket) {
            (d.totalAdd, d.addWordMask, d.bettorsAdd) = _applyScheduleBucket(
                isAddingEntry,
                d.totalAdd,
                d.addWordMask,
                d.bettorsAdd,
                uint96(costPerEpoch),
                maskOut
            );
        } else {
            (d.totalSub, d.subWordMask, d.bettorsSub) = _applyScheduleBucket(
                isAddingEntry,
                d.totalSub,
                d.subWordMask,
                d.bettorsSub,
                uint96(costPerEpoch),
                maskOut
            );
        }
    }

    // -------------------------------------------------------------------------
    // Block-Anchored 1-Tx Resolution + >255-Block Commit-Reveal Emergency Fallback
    // -------------------------------------------------------------------------

    function _handleZeroOrSoloPrecheck(uint256 epoch, EpochPacked storage ep) private returns (bool) {
        if (block.number < epochEndBlock) revert TimerNotEnded();
        if (ep.totalPool == 0) {
            ep.resolved = true;
            emit EpochResolved(epoch, 0, 0, 0, 0, 0, false, false);
            _advanceEpoch();
            return true;
        }
        if (_isSoloStandingEpoch(ep)) revert SoloStandingEpochCannotResolve();
        return false;
    }

    function _assertCurrentEpoch(uint256 epoch) private view returns (EpochPacked storage ep) {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        ep = _epochs[epoch];
    }

    function _commitRevealBlock(uint256 epoch, EpochPacked storage ep) private {
        uint64 revealBlk = uint64(block.number + REVEAL_DELAY_BLOCKS);
        ep.revealBlock = revealBlk;
        resolveCommitter[epoch] = msg.sender;
        emit EpochResolveCommitted(epoch, revealBlk, msg.sender);
    }

    function resolveEpoch(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
        if (ep.resolved) revert ResolveAlreadyCommitted();
        if (_handleZeroOrSoloPrecheck(epoch, ep)) return;

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
        _advanceEpoch();
    }

    function commitResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
        if (ep.resolved || ep.resolveCommitted) revert ResolveAlreadyCommitted();
        if (_handleZeroOrSoloPrecheck(epoch, ep)) return;

        if (block.number <= uint256(epochEndBlock) + REVEAL_DELAY_BLOCKS + BLOCKHASH_WINDOW) {
            revert RevealWindowStillActive();
        }

        ep.resolveCommitted = true;
        _commitRevealBlock(epoch, ep);
    }

    function recommitResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();
        if (block.number <= uint256(ep.revealBlock) + BLOCKHASH_WINDOW) {
            revert RevealWindowStillActive();
        }

        _commitRevealBlock(epoch, ep);
    }

    function revealResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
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
            : uint256(epochEndBlock) + REVEAL_DELAY_BLOCKS;
        if (block.number <= targetBlock) revert RevealBlockNotReached();
        if (block.number > targetBlock + BLOCKHASH_WINDOW) revert RevealWindowExpired();

        bytes32 rHash = blockhash(targetBlock);
        if (rHash == bytes32(0)) revert RevealWindowExpired();

        uint256 freshPool = ep.totalPool;
        uint256 randSeed = uint256(keccak256(abi.encode(rHash, epoch, freshPool, address(this))));
        ep.winningTile = uint8((randSeed % GRID_SIZE) + 1);
        ep.resolved = true;

        _settleEpochPools(epoch, ep, freshPool, randSeed, revealer);
    }

    function _creditResolverVault(address who, uint256 epoch, uint256 amt) private {
        vaultBalance[who] += amt;
        emit ResolverRewardAccrued(who, epoch, amt);
    }

    function _accrueResolverRewards(
        uint256 epoch,
        bool wasCommitted,
        uint256 freshPool,
        address revealer
    ) private returns (uint256 resolverTotal) {
        uint256 commitReward = _mulDiv(freshPool, RESOLVER_COMMIT_BPS, BPS_DENOMINATOR);
        uint256 revealReward = _mulDiv(freshPool, RESOLVER_REVEAL_BPS, BPS_DENOMINATOR);
        resolverTotal = commitReward + revealReward;
        address committerAddr = wasCommitted ? resolveCommitter[epoch] : revealer;
        if (!wasCommitted || committerAddr == revealer) {
            _creditResolverVault(revealer, epoch, resolverTotal);
        } else {
            _creditResolverVault(committerAddr, epoch, commitReward);
            _creditResolverVault(revealer, epoch, revealReward);
        }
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
            uint256 surgeAccrual = _mulDiv(freshPool, SURGE_JACKPOT_BPS, BPS_DENOMINATOR);
            uint256 grandAccrual = _mulDiv(freshPool, GRAND_JACKPOT_BPS, BPS_DENOMINATOR);
            uint256 resolverTotal = _accrueResolverRewards(epoch, ep.resolveCommitted, freshPool, revealer);
            _surgeJackpotPool = _checkedUint128(uint256(_surgeJackpotPool) + surgeAccrual);
            _grandJackpotPool = _checkedUint128(uint256(_grandJackpotPool) + grandAccrual);
            baseRewardPool -= surgeAccrual + grandAccrual + resolverTotal;
        }

        bool hasSched = _runningScheduledTotalPool != 0;
        uint256 treasuryAccrual = _mulDiv(freshPool, TREASURY_BPS, BPS_DENOMINATOR);
        uint256 nearMissPoolOut = 0;
        {
            uint256 xpAccrual = _mulDiv(freshPool, XP_MERKLE_BPS, BPS_DENOMINATOR);
            uint256 nearMissAccrual = _mulDiv(freshPool, NEAR_MISS_BPS, BPS_DENOMINATOR);
            baseRewardPool -= xpAccrual + treasuryAccrual + nearMissAccrual;
            uint256 nearMissStake = _sumAdjacentTileStake(epoch, ep.winningTile, hasSched);
            if (nearMissStake > 0) {
                ep.nearMissPool = _checkedUint128(nearMissAccrual);
                ep.nearMissTotalStake = _checkedTilePool(nearMissStake);
                nearMissPoolOut = nearMissAccrual;
            } else {
                xpAccrual += nearMissAccrual;
            }
            _xpMerklePool = _checkedUint128(uint256(_xpMerklePool) + xpAccrual);
        }
        _pendingTreasuryFee = _checkedUint128(uint256(_pendingTreasuryFee) + treasuryAccrual);

        bool jackpotEligible = ep.uniqueBettors >= MIN_JACKPOT_UNIQUE_BETTORS;
        if (jackpotEligible) {
            if (surgeActiveRounds < type(uint32).max) surgeActiveRounds += 1;
            if (grandActiveRounds < type(uint32).max) grandActiveRounds += 1;
        }

        {
            uint256 winTilePool = _activeTilePoolAt(epoch, ep.winningTile, hasSched);
            if (winTilePool == 0) {
                _rolloverPool = _checkedUint128(uint256(_rolloverPool) + baseRewardPool);
                _emitEpochResolved(epoch, freshPool, 0, nearMissPoolOut, treasuryAccrual);
                return;
            }
            ep.winningTilePool = uint112(winTilePool);
        }

        uint256 jackpotBonus = jackpotEligible
            ? _claimJackpotsForEpoch(epoch, ep.winningTile, randSeed, ep)
            : 0;

        uint128 totalReward = _checkedUint128(baseRewardPool + uint256(_rolloverPool) + jackpotBonus);
        _rolloverPool = 0;
        ep.rewardPool = totalReward;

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

    function _tryClaimJackpot(
        uint256 epoch,
        uint8 winTile,
        uint256 randSeed,
        bool isGrand
    ) private returns (uint256 amt) {
        uint32 oddsDenominator = isGrand ? GRAND_ODDS_DENOMINATOR : SURGE_ODDS_DENOMINATOR;
        bytes memory domain = isGrand ? bytes("GRAND") : bytes("SURGE");
        if (!_rollActiveRoundJackpot(randSeed, domain, oddsDenominator)) return 0;

        amt = isGrand ? _grandJackpotPool : _surgeJackpotPool;
        if (amt == 0) return 0;
        if (isGrand) {
            grandActiveRounds = 0;
            grandWindowStart = uint64(block.timestamp);
            _grandJackpotPool = 0;
        } else {
            surgeActiveRounds = 0;
            surgeWindowStart = uint64(block.timestamp);
            _surgeJackpotPool = 0;
        }
        emit JackpotWon(epoch, isGrand, amt, winTile);
    }

    function _claimJackpotsForEpoch(
        uint256 epoch,
        uint8 winTile,
        uint256 randSeed,
        EpochPacked storage ep
    ) private returns (uint256 jackpotBonus) {
        uint256 surgeAmt = _tryClaimJackpot(epoch, winTile, randSeed, false);
        if (surgeAmt > 0) {
            jackpotBonus += surgeAmt;
            ep.isSurgeJackpot = true;
        }
        uint256 grandAmt = _tryClaimJackpot(epoch, winTile, randSeed, true);
        if (grandAmt > 0) {
            jackpotBonus += grandAmt;
            ep.isGrandJackpot = true;
        }
    }

    function _rollActiveRoundJackpot(
        uint256 randSeed,
        bytes memory domain,
        uint32 oddsDenominator
    ) private pure returns (bool) {
        return uint256(keccak256(abi.encode(randSeed, domain))) % uint256(oddsDenominator) == 0;
    }

    function _sumAdjacentTileStake(uint256 epoch, uint8 winTile, bool hasSched) private view returns (uint256 sumStake) {
        uint256 idx = uint256(winTile) - 1;
        uint256 row = idx / GRID_SIDE;
        uint256 col = idx % GRID_SIDE;
        if (row > 0) sumStake += _activeTilePoolAt(epoch, winTile - GRID_SIDE, hasSched);
        if (row + 1 < GRID_SIDE) sumStake += _activeTilePoolAt(epoch, winTile + GRID_SIDE, hasSched);
        if (col > 0) sumStake += _activeTilePoolAt(epoch, winTile - 1, hasSched);
        if (col + 1 < GRID_SIDE) sumStake += _activeTilePoolAt(epoch, winTile + 1, hasSched);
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

    function _advanceEpoch() private returns (uint256 nextEpNum) {
        nextEpNum = currentEpoch + 1;
        if (nextEpNum >= type(uint32).max) revert AmountOverflow();
        currentEpoch = nextEpNum;
        _resetEpochWindow();

        EpochScheduleDelta storage d = _epochScheduleDeltas[nextEpNum];
        uint256 addMask = d.addWordMask;
        uint256 subMask = d.subWordMask;
        uint256 combined = addMask | subMask;
        if (combined != 0) {
            mapping(uint256 => uint256) storage addMap = _scheduledDeltaAdd[nextEpNum];
            mapping(uint256 => uint256) storage subMap = _scheduledDeltaSub[nextEpNum];
            uint256 w = 0;
            while (combined != 0) {
                if ((combined & 1) != 0) {
                    uint256 run = _runningScheduledTilePools[w];
                    uint256 addW = (addMask & 1) != 0 ? addMap[w] : 0;
                    uint256 subW = (subMask & 1) != 0 ? subMap[w] : 0;
                    unchecked {
                        uint256 lo = (run & UINT112_MASK) + (addW & UINT112_MASK) - (subW & UINT112_MASK);
                        uint256 hi = ((run >> 112) & UINT112_MASK) +
                            ((addW >> 112) & UINT112_MASK) -
                            ((subW >> 112) & UINT112_MASK);
                        _runningScheduledTilePools[w] = lo | (hi << 112);
                    }
                }
                unchecked {
                    combined >>= 1;
                    addMask >>= 1;
                    subMask >>= 1;
                    ++w;
                }
            }
            unchecked {
                _runningScheduledTotalPool = uint112(
                    uint256(_runningScheduledTotalPool) + uint256(d.totalAdd) - uint256(d.totalSub)
                );
                _runningScheduledBettors = uint32(
                    uint256(_runningScheduledBettors) + uint256(d.bettorsAdd) - uint256(d.bettorsSub)
                );
            }
        }

        uint112 schedPool = _runningScheduledTotalPool;
        if (schedPool > 0) {
            totalStandingEscrow -= schedPool;
            EpochPacked storage nextEp = _epochs[nextEpNum];
            nextEp.totalPool = schedPool;
            nextEp.uniqueBettors = _runningScheduledBettors;
            nextEp.lastBetBlock = uint64(block.number);
        }
    }

    // -------------------------------------------------------------------------
    // Unified Claims (Win + Near-Miss + Standing Order Settle)
    // -------------------------------------------------------------------------

    function claimAll(uint256[] calldata claimEpochs) external nonReentrant returns (uint256 totalClaimed) {
        totalClaimed = _settleUserClaims(msg.sender, claimEpochs);
        if (totalClaimed == 0) revert NothingToClaim();
        _safeSend(msg.sender, totalClaimed);
        emit ClaimedAll(msg.sender, totalClaimed);
    }

    function _computePayoutForMask(
        EpochPacked storage ep,
        uint32 tileMask,
        uint256 amount,
        bool checkWin,
        bool checkNearMiss
    ) private view returns (uint256 winAmt, uint256 nearMissAmt) {
        if (!ep.resolved || ep.winningTile == 0 || tileMask == 0 || amount == 0) return (0, 0);
        uint8 winTile = ep.winningTile;
        if (checkWin && ep.rewardPool > 0 && ep.winningTilePool > 0) {
            if ((tileMask & (uint32(1) << (uint256(winTile) - 1))) != 0) {
                winAmt = _mulDiv(uint256(ep.rewardPool), amount, uint256(ep.winningTilePool));
            }
        }
        if (checkNearMiss && ep.nearMissPool > 0 && ep.nearMissTotalStake > 0) {
            uint256 adjHits = _popcount25(tileMask & _adjacentMask(winTile));
            if (adjHits > 0) {
                nearMissAmt = _mulDiv(
                    uint256(ep.nearMissPool),
                    adjHits * amount,
                    uint256(ep.nearMissTotalStake)
                );
            }
        }
    }

    function _epochClaimable(
        address user,
        uint256 epoch
    ) private view returns (uint256 winAmt, uint256 nearMissAmt) {
        (uint32 mask, uint128 amt, bool winDone, bool nmDone) = _userBetForEpoch(epoch, user);
        if (mask == 0 || (winDone && nmDone)) return (0, 0);
        return _computePayoutForMask(_epochs[epoch], mask, amt, !winDone, !nmDone);
    }

    function _settleUserClaims(address user, uint256[] calldata claimEpochs) private returns (uint256 totalClaimed) {
        uint256 len = claimEpochs.length;
        uint256 abEpoch = _activeBets[user].epoch;
        bool activeSettled = false;
        bool standingSettled = false;

        for (uint256 i = 0; i < len; ) {
            uint256 epoch = claimEpochs[i];
            if (!activeSettled && abEpoch == epoch) {
                activeSettled = true;
                totalClaimed += _autoSettleActiveBet(user, false, true);
            } else if (!standingSettled) {
                StandingOrder storage so = _standingOrders[user];
                if (
                    so.tileMask != 0 &&
                    epoch >= so.startEpoch &&
                    epoch <= so.endEpoch &&
                    epoch > so.settledThroughEpoch
                ) {
                    standingSettled = true;
                    (uint256 stAmt, ) = _settleStandingOrderRange(user, MAX_AUTO_SETTLE_EPOCHS, false);
                    totalClaimed += stAmt;
                }
            }
            unchecked {
                ++i;
            }
        }
    }

    function claimTreasury() external nonReentrant {
        uint256 amt = _pendingTreasuryFee;
        if (amt == 0) revert NothingToFlush();
        _pendingTreasuryFee = 0;
        _safeSend(treasuryRecipient, amt);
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
        _safeSend(msg.sender, amount);
        emit SeasonRewardClaimed(week, msg.sender, amount);
    }

    function recycleExpiredSeasonBudget(uint256 week) external onlyOwner {
        if (seasonMerkleRoots[week] == bytes32(0)) revert SeasonNotPublished();
        if (block.timestamp < uint256(seasonPublishedAt[week]) + SEASON_RECYCLE_DELAY) {
            revert SeasonRecycleTooEarly();
        }
        uint256 remaining = seasonRemainingBudget[week];
        if (remaining == 0) revert NothingToClaim();
        uint128 nextXpPool = _checkedUint128(uint256(_xpMerklePool) + remaining);
        seasonRemainingBudget[week] = 0;
        _xpMerklePool = nextXpPool;
        emit SeasonBudgetRecycled(week, remaining);
    }

    // -------------------------------------------------------------------------
    // Timelocked Admin Settings
    // -------------------------------------------------------------------------

    function _assertTimelock(uint64 eta) private view {
        if (eta == 0) revert NoPendingChange();
        if (block.timestamp < eta) revert TimelockNotReached();
    }

    function queueEpochDuration(uint256 newDuration) external onlyOwner {
        if (newDuration < MIN_EPOCH_DURATION || newDuration > MAX_EPOCH_DURATION) {
            revert InvalidEpochDuration();
        }
        pendingEpochDuration = newDuration;
        pendingEpochDurationEta = uint64(block.timestamp + EPOCH_DURATION_TIMELOCK);
        emit EpochDurationQueued(newDuration, pendingEpochDurationEta);
    }

    function applyEpochDuration() external onlyOwner {
        _assertTimelock(pendingEpochDurationEta);
        epochDuration = pendingEpochDuration;
        pendingEpochDuration = 0;
        pendingEpochDurationEta = 0;
        emit EpochDurationUpdated(epochDuration);
    }

    function queueEpochBlocks(uint256 newBlocks) external onlyOwner {
        if (newBlocks < MIN_EPOCH_BLOCKS || newBlocks > MAX_EPOCH_BLOCKS) {
            revert InvalidEpochBlocks();
        }
        pendingEpochBlocks = uint64(newBlocks);
        pendingEpochBlocksEta = uint64(block.timestamp + EPOCH_DURATION_TIMELOCK);
        emit EpochBlocksQueued(newBlocks, pendingEpochBlocksEta);
    }

    function applyEpochBlocks() external onlyOwner {
        _assertTimelock(pendingEpochBlocksEta);
        epochBlocks = pendingEpochBlocks;
        pendingEpochBlocks = 0;
        pendingEpochBlocksEta = 0;
        emit EpochBlocksUpdated(epochBlocks);
    }

    function queueTreasuryRecipient(address newRecipient) external onlyOwner {
        if (newRecipient == address(0)) revert InvalidTreasuryRecipient();
        pendingTreasuryRecipient = newRecipient;
        treasuryRecipientEta = uint64(block.timestamp + TREASURY_TIMELOCK);
        emit TreasuryRecipientQueued(newRecipient, treasuryRecipientEta);
    }

    function applyTreasuryRecipient() external onlyOwner {
        _assertTimelock(treasuryRecipientEta);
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
        if (epoch == currentEpoch) {
            bool hasSched = _runningScheduledTotalPool != 0;
            for (uint256 w = 0; w < 13; ) {
                uint256 mWord = _activeTilePools[w];
                bool tagMatch = (mWord >> 224) == epoch;
                uint256 sWord = hasSched ? _runningScheduledTilePools[w] : 0;
                uint256 tileIdx = w << 1;
                uint256 mLo = tagMatch ? (mWord & UINT112_MASK) : 0;
                uint256 sLo = hasSched ? (sWord & UINT112_MASK) : 0;
                pools[tileIdx] = mLo + sLo;
                if (tileIdx + 1 < GRID_SIZE) {
                    uint256 mHi = tagMatch ? ((mWord >> 112) & UINT112_MASK) : 0;
                    uint256 sHi = hasSched ? ((sWord >> 112) & UINT112_MASK) : 0;
                    pools[tileIdx + 1] = mHi + sHi;
                }
                unchecked {
                    ++w;
                }
            }
        } else {
            EpochPacked storage ep = _epochs[epoch];
            uint8 winTile = ep.winningTile;
            if (ep.resolved && winTile >= 1 && winTile <= GRID_SIZE) {
                pools[uint256(winTile) - 1] = ep.winningTilePool;
            }
        }
    }

    function getUserBets(uint256 epoch, address user) external view returns (uint256[] memory bets) {
        bets = new uint256[](GRID_SIZE);
        (uint32 mask, uint128 amt, , ) = _userBetForEpoch(epoch, user);
        if (mask == 0 || amt == 0) return bets;
        for (uint256 i = 0; i < GRID_SIZE; ) {
            if ((uint256(mask) & (uint256(1) << i)) != 0) {
                bets[i] = amt;
            }
            unchecked {
                ++i;
            }
        }
    }

    function userTileBets(uint256 epoch, uint256 tileId, address user) external view returns (uint256) {
        if (tileId == 0 || tileId > GRID_SIZE) return 0;
        (uint32 mask, uint128 amt, , ) = _userBetForEpoch(epoch, user);
        return (uint256(mask) & (uint256(1) << (tileId - 1))) != 0 ? uint256(amt) : 0;
    }

    function getClaimableSummary(
        address user,
        uint256[] calldata checkEpochs
    ) external view returns (uint256 totalWin, uint256 totalNearMiss) {
        uint256 len = checkEpochs.length;
        for (uint256 i = 0; i < len; ) {
            uint256 ep = checkEpochs[i];
            bool seen = false;
            for (uint256 j = 0; j < i; ) {
                if (checkEpochs[j] == ep) {
                    seen = true;
                    break;
                }
                unchecked {
                    ++j;
                }
            }
            if (!seen) {
                (uint256 winAmt, uint256 nearMissAmt) = _epochClaimable(user, ep);
                totalWin += winAmt;
                totalNearMiss += nearMissAmt;
            }
            unchecked {
                ++i;
            }
        }
    }

    function getTotalClaimable(
        address user
    )
        external
        view
        returns (
            uint256 vaultBal,
            uint256 activeBetWin,
            uint256 activeBetNearMiss,
            uint256 standingWin,
            uint256 standingNearMiss,
            uint32 unsettledStandingEpochs
        )
    {
        vaultBal = vaultBalance[user];
        uint256 cur = currentEpoch;
        ActiveBet storage ab = _activeBets[user];
        if (ab.tileMask != 0 && ab.epoch < cur) {
            (activeBetWin, activeBetNearMiss) = _computePayoutForMask(
                _epochs[ab.epoch],
                ab.tileMask,
                ab.amount,
                !ab.winClaimed,
                !ab.nearMissClaimed
            );
        }
        StandingOrder storage so = _standingOrders[user];
        uint32 sMask = so.tileMask;
        if (sMask != 0 && cur > 1) {
            uint256 fromEpoch = uint256(so.settledThroughEpoch) + 1;
            uint256 limitEpoch = uint256(so.endEpoch) < cur - 1 ? uint256(so.endEpoch) : cur - 1;
            if (fromEpoch <= limitEpoch) {
                unsettledStandingEpochs = uint32(limitEpoch - fromEpoch + 1);
                uint256 sAmt = so.amountPerTile;
                for (uint256 e = fromEpoch; e <= limitEpoch; ) {
                    (uint256 w, uint256 nm) = _computePayoutForMask(_epochs[e], sMask, sAmt, true, true);
                    standingWin += w;
                    standingNearMiss += nm;
                    unchecked {
                        ++e;
                    }
                }
            }
        }
    }
}
