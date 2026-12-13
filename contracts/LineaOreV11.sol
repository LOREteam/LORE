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
 * @notice 5x5 mining grid with V11.8 Sybil-hardened, gas-optimized, Prague/EIP-2935-ready architecture:
 *   - 94.00% Winners (missed winning tile overflows 70% Surge / 30% Grand instead of snipeable rollover)
 *   -  1.50% Surge Jackpot (volume-weighted, EV-capped <= 1.667% per round, >=2 unique bettors)
 *   -  1.50% Grand Jackpot (volume-weighted, EV-capped <= 1.667% per round, >=2 unique bettors)
 *   -  1.00% Treasury
 *   -  0.05% Resolver (full 0.05% on 1-tx resolve; 0.02% commit + 0.03% reveal on fallback -> vaultBalance)
 *   -  0.95% Near-Miss (orthogonal adjacent tiles, falls back to XP Merkle pool when empty)
 *   -  1.00% Season XP Merkle Pool (weekly domain-separated claims, wallet or vault)
 *   -  0.00% Burn
 *   - Level 1: Fixed 13-slot generation-tagged _activeTilePools (uint112 | uint112 | uint32 epochTag).
 *   - Level 2: Internal vaultBalance + single bit-packed _activeBets word with hasStandingOrder hint & auto-settlement.
 *   - Level 3: Prepaid Standing Orders (Batch Auto-Miner) via O(0)-idle difference arrays,
 *     Solo/AFK Guard (solo standing-only round cannot be resolved/drained), and 100%-refund cancellation.
 */
contract LineaOreV11 is Ownable2Step, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    IERC20 public immutable lineaToken;

    uint256 private constant GRID_SIZE = 25;
    uint256 private constant GRID_SIDE = 5;
    uint32 private constant FULL_GRID_MASK = uint32((1 << 25) - 1);
    uint256 private constant INITIAL_MIN_BET = 1 ether;
    uint256 private constant MIN_BET_FLOOR = 0.1 ether;
    uint256 private constant MIN_BET_CEILING = 100 ether;
    uint32 private constant MIN_JACKPOT_UNIQUE_BETTORS = 2;
    uint256 private constant INITIAL_SURGE_TARGET_VOLUME = 30_000 ether;   // 120 * 250 LINEA (1/120 at 250 LINEA round)
    uint256 private constant MIN_SURGE_TARGET_VOLUME = 3_000 ether;
    uint256 private constant MAX_SURGE_TARGET_VOLUME = 300_000 ether;
    uint256 private constant INITIAL_GRAND_TARGET_VOLUME = 1_080_000 ether; // 4,320 * 250 LINEA (1/4,320 at 250 LINEA round)
    uint256 private constant MIN_GRAND_TARGET_VOLUME = 108_000 ether;
    uint256 private constant MAX_GRAND_TARGET_VOLUME = 10_800_000 ether;
    uint256 private constant JACKPOT_EV_FLOOR_MULTIPLIER = 60;             // Max E[jackpot] = freshPool / 60 (1.6667%)
    uint256 private constant MISSED_TILE_SURGE_BPS = 7_000;            // 70% missed-tile baseRewardPool -> Surge, 30% -> Grand
    uint32 private constant MIN_STANDING_EPOCHS = 2;
    uint32 public constant MAX_STANDING_EPOCHS = 1000;
    uint32 private constant MAX_AUTO_SETTLE_EPOCHS = 250;
    uint256 private constant MAX_PACKED_AMOUNT = type(uint128).max;
    uint256 private constant MAX_TILE_POOL = type(uint96).max; // ~7.9e28 wei (79B LINEA), packs deltas in 1 slot
    uint256 private constant UINT112_MASK = type(uint112).max;

    // Bit-packing flags for _activeBets[user] ([0..7] flags | [8..39] tileMask | [40..87] epoch | [128..255] amount)
    uint256 private constant AB_WIN_CLAIMED = 1;
    uint256 private constant AB_NM_CLAIMED = 2;
    uint256 private constant AB_CLAIMED_BOTH = 3;
    uint256 private constant AB_HAS_STANDING = 4;

    uint256 private constant SCHED_BETTORS_SHIFT = 0;

    uint256 private constant BPS_DENOMINATOR = 10_000;
    uint256 private constant SURGE_JACKPOT_BPS = 150;   // 1.50%
    uint256 private constant GRAND_JACKPOT_BPS = 150;   // 1.50%
    uint256 private constant TREASURY_BPS = 100;        // 1.00%
    uint256 private constant RESOLVER_COMMIT_BPS = 2;   // 0.02%
    uint256 private constant RESOLVER_REVEAL_BPS = 3;   // 0.03%
    uint256 private constant NEAR_MISS_BPS = 95;        // 0.95%
    uint256 private constant XP_MERKLE_BPS = 100;       // 1.00%

    uint256 private constant REVEAL_DELAY_BLOCKS = 1;
    uint256 private constant BLOCKHASH_WINDOW = 255;
    address private constant EIP2935_HISTORY_STORAGE = 0x0000F90827F1C53a10cb7A02335B175320002935;
    uint256 private constant EIP2935_WINDOW = 8_191;
    uint256 private constant MIN_EPOCH_BLOCKS = 5;
    uint256 private constant MAX_EPOCH_BLOCKS = 14_400; // 1 hour even at 0.25s Linea blocks

    uint256 private constant MIN_EPOCH_DURATION = 30 seconds;
    uint256 private constant MAX_EPOCH_DURATION = 1 hours;
    uint256 private constant EPOCH_DURATION_TIMELOCK = 1 hours;
    uint256 private constant TREASURY_TIMELOCK = 24 hours;
    uint256 private constant ECONOMICS_TIMELOCK = 24 hours;
    uint256 private constant SEASON_RECYCLE_DELAY = 30 days;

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
        // Slot 3 (8 bytes: only written on >255/8191-block fallback commit/recommit)
        uint64 revealBlock;
    }

    // Slot 0: uint48 currentEpoch | uint48 startT | uint48 endT | uint48 endBlk | uint32 epochBlocks | uint32 epochDuration
    uint256 private _clockWord;

    // Slot 1: [0..63] surgeWindowStart | [64..127] grandWindowStart | [128..159] surgeActiveRounds | [160..191] grandActiveRounds | [192..255] pendingEconomicsEta
    uint256 private _jackpotStateWord;

    // Bounded 24h-timelocked economics (uint80 minBetPerTile | uint88 targetSurgeVolume | uint88 targetGrandVolume)
    uint256 private _economicsWord;
    uint256 private _pendingEconomicsWord;

    // Slot 2: [0..127] surgeJackpotPool | [128..255] grandJackpotPool
    uint256 private _jackpotPoolsWord;

    // Slot 3: [0..127] xpMerklePool | [128..255] pendingTreasuryFee
    uint256 private _protocolPoolsWord;

    // Slot 4 & 5: treasury governance ([0..159] pendingRecipient | [160..223] eta)
    address public treasuryRecipient;
    uint256 private _pendingTreasuryWord;

    // Slot 6: [0..31] pendingEpochDuration | [32..79] pendingEpochDurationEta | [80..111] pendingEpochBlocks | [112..159] pendingEpochBlocksEta
    uint256 private _pendingClockWord;

    // Level 1: fixed 13-slot generation-tagged manual tile pools (uint112 lo | uint112 hi | uint32 epochTag)
    uint256[13] private _activeTilePools;

    // Level 3: fixed 13-slot running scheduled tile pools + 1-slot packed scheduled totals:
    // [0..31] runningScheduledBettors | [32..127] runningScheduledTotalPool | [160..255] totalStandingEscrow
    uint256[13] private _runningScheduledTilePools;
    uint256 private _schedWord;

    mapping(uint256 => EpochPacked) private _epochs;
    mapping(uint256 => address) private _resolveCommitter;
    mapping(address => uint256) public vaultBalance;
    mapping(address => uint256) private _activeBets;
    mapping(address => uint256) private _standingOrders;
    mapping(uint256 => uint256) private _epochScheduleDeltas;
    mapping(uint256 => mapping(uint256 => uint256)) private _scheduledDeltaAdd;
    mapping(uint256 => mapping(uint256 => uint256)) private _scheduledDeltaSub;

    mapping(uint256 => bytes32) private _seasonMerkleRoots;
    mapping(uint256 => uint256) public seasonRemainingBudget;
    mapping(uint256 => uint64) private _seasonPublishedAt;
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
        bool isGrandJackpot,
        uint256 nearMissTotalStake,
        uint256 winningTilePool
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
    event TreasuryRecipientCancelled();
    event EpochDurationQueued(uint256 newDuration, uint64 eta);
    event EpochDurationUpdated(uint256 newDuration);
    event EpochDurationCancelled();
    event EpochBlocksQueued(uint256 newBlocks, uint64 eta);
    event EpochBlocksUpdated(uint256 newBlocks);
    event EpochBlocksCancelled();
    event EconomicsQueued(uint256 minBetPerTile, uint256 targetSurgeVolume, uint256 targetGrandVolume, uint64 eta);
    event EconomicsUpdated(uint256 minBetPerTile, uint256 targetSurgeVolume, uint256 targetGrandVolume);
    event EconomicsCancelled();

    error InvalidTokenAddress();
    error InvalidInitialOwner();
    error InvalidTreasuryRecipient();
    error InvalidEpochDuration();
    error InvalidEpochBlocks();
    error InvalidEconomicsParams();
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
        unchecked {
            _clockWord =
                uint256(1) |
                (uint256(uint48(block.timestamp)) << 48) |
                (uint256(uint48(block.timestamp + _epochDuration)) << 96) |
                (uint256(uint48(block.number + _epochBlocks)) << 144) |
                (uint256(uint32(_epochBlocks)) << 192) |
                (uint256(uint32(_epochDuration)) << 224);
        }
        unchecked {
            _jackpotStateWord = uint256(uint64(block.timestamp)) | (uint256(uint64(block.timestamp)) << 64);
            _economicsWord =
                INITIAL_MIN_BET |
                (INITIAL_SURGE_TARGET_VOLUME << 80) |
                (INITIAL_GRAND_TARGET_VOLUME << 168);
        }
    }

    function _writeClockWindow(uint256 clk, uint256 epNum) private {
        unchecked {
            uint256 blks = uint32(clk >> 192);
            uint256 dur = uint32(clk >> 224);
            _clockWord =
                ((clk >> 192) << 192) |
                uint256(uint48(epNum)) |
                (uint256(uint48(block.timestamp)) << 48) |
                (uint256(uint48(block.timestamp + dur)) << 96) |
                (uint256(uint48(block.number + blks)) << 144);
        }
    }

    function _addUint128Pair(uint256 word, uint256 addLo, uint256 addHi) private pure returns (uint256) {
        uint256 lo = uint128(word) + addLo;
        uint256 hi = (word >> 128) + addHi;
        if (lo > MAX_PACKED_AMOUNT || hi > MAX_PACKED_AMOUNT) revert AmountOverflow();
        unchecked {
            return lo | (hi << 128);
        }
    }

    function _checkedAddEpochStake(EpochPacked storage ep, uint256 addAmount, bool markManual) private {
        unchecked {
            uint256 nextTotalPool = uint256(ep.totalPool) + addAmount;
            if (nextTotalPool > MAX_TILE_POOL || ep.uniqueBettors == type(uint32).max) revert AmountOverflow();
            ep.totalPool = uint112(nextTotalPool);
            ep.lastBetBlock = uint64(block.number);
            ++ep.uniqueBettors;
            if (markManual) ep.hasManualBet = true;
        }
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

    function currentEpoch() external view returns (uint256) { return uint48(_clockWord); }
    function epochStartTime() external view returns (uint64) { return uint48(_clockWord >> 48); }
    function epochEndTime() external view returns (uint64) { return uint48(_clockWord >> 96); }
    function epochEndBlock() external view returns (uint64) { return uint48(_clockWord >> 144); }
    function epochBlocks() external view returns (uint64) { return uint32(_clockWord >> 192); }
    function epochDuration() external view returns (uint256) { return uint32(_clockWord >> 224); }
    function pendingEpochDuration() external view returns (uint256) { return uint32(_pendingClockWord); }
    function pendingEpochDurationEta() external view returns (uint64) { return uint48(_pendingClockWord >> 32); }
    function pendingEpochBlocks() external view returns (uint64) { return uint32(_pendingClockWord >> 80); }
    function pendingEpochBlocksEta() external view returns (uint64) { return uint48(_pendingClockWord >> 112); }
    function surgeWindowStart() external view returns (uint64) { return uint64(_jackpotStateWord); }
    function grandWindowStart() external view returns (uint64) { return uint64(_jackpotStateWord >> 64); }
    function surgeActiveRounds() external view returns (uint32) { return uint32(_jackpotStateWord >> 128); }
    function grandActiveRounds() external view returns (uint32) { return uint32(_jackpotStateWord >> 160); }
    function MIN_BET_PER_TILE() external view returns (uint256) { return uint80(_economicsWord); }
    function targetSurgeVolume() external view returns (uint256) { return uint88(_economicsWord >> 80); }
    function targetGrandVolume() external view returns (uint256) { return uint88(_economicsWord >> 168); }
    function pendingEconomics()
        external
        view
        returns (uint256 minBet, uint256 surgeTarget, uint256 grandTarget, uint64 eta)
    {
        eta = uint64(_jackpotStateWord >> 192);
        if (eta == 0) return (0, 0, 0, 0);
        uint256 w = _pendingEconomicsWord;
        return (uint80(w), uint88(w >> 80), uint88(w >> 168), eta);
    }
    function totalStandingEscrow() external view returns (uint128) { return uint128(_schedWord >> 160); }

    /// @notice Retained as pure 0 for V11.6 ABI compatibility (V11.7 routes missed tiles 70/30 to Surge/Grand).
    function rolloverPool() external pure returns (uint256) { return 0; }
    function surgeJackpotPool() external view returns (uint256) { return uint128(_jackpotPoolsWord); }
    function grandJackpotPool() external view returns (uint256) { return _jackpotPoolsWord >> 128; }
    function xpMerklePool() external view returns (uint256) { return uint128(_protocolPoolsWord); }
    function pendingTreasuryFee() external view returns (uint256) { return _protocolPoolsWord >> 128; }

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
        committer = _resolveCommitter[epoch];
        lastBetBlock = ep.lastBetBlock;
    }

    function isSoloStandingPaused() external view returns (bool) {
        return _isSoloStandingEpoch(_epochs[uint48(_clockWord)]);
    }

    function getStandingOrder(
        address user
    )
        external
        view
        returns (uint64 startEpoch, uint64 endEpoch, uint64 settledThroughEpoch, uint32 tileMask, uint128 amountPerTile)
    {
        uint256 so = _standingOrders[user];
        tileMask = uint32(so >> 120);
        if (tileMask == 0) return (0, 0, 0, 0, 0);
        return (
            uint40(so),
            uint40(so >> 40),
            uint40(so >> 80),
            tileMask,
            uint128(so >> 152)
        );
    }

    function _userBetForEpoch(
        uint256 epoch,
        address user
    ) private view returns (uint32 mask, uint128 amt, bool winDone, bool nmDone) {
        uint256 ab = _activeBets[user];
        uint32 abMask = uint32(ab >> 8);
        if (abMask != 0 && uint48(ab >> 40) == epoch) {
            return (abMask, uint128(ab >> 128), (ab & AB_WIN_CLAIMED) != 0, (ab & AB_NM_CLAIMED) != 0);
        }
        if ((ab & AB_HAS_STANDING) == 0) return (0, 0, false, false);
        uint256 so = _standingOrders[user];
        uint32 soMask = uint32(so >> 120);
        if (soMask != 0 && epoch >= uint40(so) && epoch <= uint40(so >> 40)) {
            bool settled = epoch <= uint40(so >> 80);
            return (soMask, uint128(so >> 152), settled, settled);
        }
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
        unchecked {
            uint256 idx = tileId - 1;
            uint256 w = idx >> 1;
            uint256 mWord = _activeTilePools[w];
            uint256 mVal = (mWord >> 224) == epoch ? _unpackHalf(mWord, idx) : 0;
            uint256 sVal = hasSched ? _unpackHalf(_runningScheduledTilePools[w], idx) : 0;
            return mVal + sVal;
        }
    }

    function tilePools(uint256 epoch, uint256 tileId) public view returns (uint256) {
        unchecked {
            if (tileId - 1 >= GRID_SIZE) return 0;
        }
        if (epoch == uint48(_clockWord)) {
            return _activeTilePoolAt(epoch, tileId, uint96(_schedWord >> 32) != 0);
        }
        EpochPacked storage ep = _epochs[epoch];
        return (ep.resolved && ep.winningTile == tileId) ? ep.winningTilePool : 0;
    }

    // -------------------------------------------------------------------------
    // Vault (Deposit / Withdraw / ClaimAndWithdraw)
    // -------------------------------------------------------------------------

    function _tryPermit(
        uint256 permitAmount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) private {
        // Front-run safe EIP-2612 permit: if permit was already executed on-chain,
        // subsequent _safePull still succeeds via the resulting allowance (or reverts if invalid).
        (bool ok, ) = address(lineaToken).call(
            abi.encodeCall(IERC20Permit.permit, (msg.sender, address(this), permitAmount, deadline, v, r, s))
        );
        ok;
    }

    function deposit(uint256 amount) external {
        _deposit(amount);
    }

    function depositWithPermit(
        uint256 amount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        _tryPermit(amount, deadline, v, r, s);
        _deposit(amount);
    }

    function _deposit(uint256 amount) private nonReentrant {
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
        uint256 ab = _activeBets[msg.sender];
        uint256 activeSettled = _autoSettleLoadedActiveBet(msg.sender, ab, uint48(_clockWord), AB_CLAIMED_BOTH, true);
        uint32 standingEpochsSettled = 0;
        if ((ab & AB_HAS_STANDING) != 0) {
            (, standingEpochsSettled) = _settleStandingOrderRange(msg.sender, MAX_AUTO_SETTLE_EPOCHS, false, true);
        }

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

    function _unpackBet(uint256 packed) private pure returns (uint256 expectedEpoch, uint32 tileMask, uint256 amount) {
        if ((packed >> 224) != 0) revert AmountOverflow();
        return (uint64(packed), uint32(packed >> 64), uint128(packed >> 96));
    }

    function _unpackStandingOrder(
        uint256 packed
    ) private pure returns (uint256 expectedEpoch, uint32 tileMask, uint256 amountPerTile, uint32 numEpochs) {
        if ((packed >> 240) != 0) revert AmountOverflow();
        return (uint64(packed), uint32(packed >> 64), uint128(packed >> 112), uint16(packed >> 96));
    }

    function placeBatchBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount
    ) external {
        _placeBatchBetsBitmapForEpoch(expectedEpoch, tileMask, amount);
    }

    /// @notice Compact 1-word calldata betting entrypoint (-64% L1 calldata vs placeBatchBetsBitmapForEpoch).
    /// Layout: bits [0..63] expectedEpoch (uint64) | [64..95] tileMask (uint32) | [96..223] amountPerTile (uint128).
    function betPacked(uint256 packed) external {
        (uint256 expectedEpoch, uint32 tileMask, uint256 amount) = _unpackBet(packed);
        _placeBatchBetsBitmapForEpoch(expectedEpoch, tileMask, amount);
    }

    /// @notice 1-tx onboarding: front-run safe EIP-2612 permit + compact packed bet.
    function betPackedWithPermit(
        uint256 packed,
        uint256 permitAmount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        (uint256 expectedEpoch, uint32 tileMask, uint256 amount) = _unpackBet(packed);
        _tryPermit(permitAmount, deadline, v, r, s);
        _placeBatchBetsBitmapForEpoch(expectedEpoch, tileMask, amount);
    }

    function _startBet(uint256 expectedEpoch, uint32 tileMask, uint256 amount) private returns (uint256) {
        _validateBetInputs(tileMask, amount);
        return _prepareOpenEpochForBet(expectedEpoch);
    }

    function _placeBatchBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount
    ) private nonReentrant {
        uint256 epoch = _startBet(expectedEpoch, tileMask, amount);
        _applyBitmapBets(msg.sender, epoch, tileMask, amount, true);
    }

    function reinvestBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount,
        uint256[] calldata claimEpochs
    ) external nonReentrant {
        uint256 epoch = _startBet(expectedEpoch, tileMask, amount);
        (uint256 claimed, ) = _settleUserClaims(msg.sender, claimEpochs);
        _finishReinvest(epoch, tileMask, amount, claimed);
    }

    /// @notice Compact 2-word calldata reinvest entrypoint (~68 B vs 196+ B for reinvestBetsBitmapForEpoch).
    /// Settles prior ActiveBet and (if maxStandingEpoch != 0) StandingOrder through min(maxStandingEpoch, endEpoch, cur - 1).
    function reinvestPacked(uint256 packedBet, uint64 maxStandingEpoch) external nonReentrant {
        (uint256 expectedEpoch, uint32 tileMask, uint256 amount) = _unpackBet(packedBet);
        uint256 epoch = _startBet(expectedEpoch, tileMask, amount);

        uint256 ab = _activeBets[msg.sender];
        uint256 claimed = _autoSettleLoadedActiveBet(msg.sender, ab, epoch, AB_CLAIMED_BOTH, false);
        if (maxStandingEpoch != 0 && (ab & AB_HAS_STANDING) != 0) {
            (uint256 stAmt, ) = _settleStandingOrderRange(msg.sender, maxStandingEpoch, true, false);
            claimed += stAmt;
        }
        _finishReinvest(epoch, tileMask, amount, claimed);
    }

    function _finishReinvest(uint256 epoch, uint32 tileMask, uint256 amount, uint256 claimed) private {
        if (claimed == 0) revert NothingToClaim();

        uint256 totalCost = _applyBitmapBets(msg.sender, epoch, tileMask, amount, false);

        if (totalCost > claimed) {
            unchecked {
                _fundCost(msg.sender, totalCost - claimed);
            }
        } else if (claimed > totalCost) {
            unchecked {
                vaultBalance[msg.sender] += claimed - totalCost;
            }
        }

        emit BetsReinvested(msg.sender, epoch, claimed, totalCost);
    }

    function _validateBetInputs(uint32 tileMask, uint256 amount) private view {
        if (tileMask == 0 || (tileMask & ~FULL_GRID_MASK) != 0) revert InvalidTileMask();
        if (amount == 0) revert ZeroAmount();
        if (amount < uint80(_economicsWord)) revert BetBelowMinimum();
        if (amount > MAX_TILE_POOL) revert AmountOverflow();
    }

    function _prepareOpenEpochForBet(uint256 expectedEpoch) private returns (uint256 epoch) {
        uint256 clk = _clockWord;
        epoch = uint48(clk);
        EpochPacked storage ep = _epochs[epoch];
        if (block.number < uint48(clk >> 144)) {
            if (expectedEpoch != epoch) revert UnexpectedEpoch();
            if (ep.resolveCommitted || ep.resolved) revert BettingClosed();
            return epoch;
        }

        if (ep.resolved) revert BettingClosed();

        if (ep.totalPool == 0) {
            if (expectedEpoch != epoch && expectedEpoch != epoch + 1) revert UnexpectedEpoch();
            return _closeEmptyEpoch(epoch, ep);
        }

        if (_isSoloStandingEpoch(ep)) {
            if (expectedEpoch == epoch) {
                _writeClockWindow(clk, epoch);
                return epoch;
            }
            revert SoloStandingEpochCannotResolve();
        }

        if (expectedEpoch == epoch) revert EpochEnded();
        if (expectedEpoch != epoch + 1) revert UnexpectedEpoch();

        return _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
    }

    function _applyBitmapBets(
        address player,
        uint256 epoch,
        uint32 tileMask,
        uint256 amount,
        bool fundFromVault
    ) private returns (uint256 totalCost) {
        uint256 ab = _activeBets[player];
        uint32 prevMask = uint32(ab >> 8);
        uint256 prevEpoch = uint48(ab >> 40);
        if (prevMask != 0 && prevEpoch == epoch) revert AlreadyBetInEpoch();
        uint256 standingBit = ab & AB_HAS_STANDING;
        if (standingBit != 0 && _hasStandingOrderAtEpoch(player, epoch)) revert AlreadyBetInEpoch();

        if (prevMask != 0 && prevEpoch < epoch && (ab & AB_CLAIMED_BOTH) != AB_CLAIMED_BOTH) {
            _autoSettleLoadedActiveBet(player, ab, epoch, 0, true);
        }

        unchecked {
            totalCost = _popcount25(tileMask) * amount;
        }
        if (totalCost > MAX_TILE_POOL) revert AmountOverflow();

        EpochPacked storage ep = _epochs[epoch];
        _checkedAddEpochStake(ep, totalCost, true);

        unchecked {
            _activeBets[player] =
                standingBit |
                (uint256(tileMask) << 8) |
                (uint256(uint48(epoch)) << 40) |
                (amount << 128);
        }

        _mutateTileWordArray(_activeTilePools, tileMask, amount, true, epoch);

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

    function _mutateTileWordArray(
        uint256[13] storage pools,
        uint32 tileMask,
        uint256 amount,
        bool isAdd,
        uint256 epochTag
    ) private {
        uint256 hiShift = amount << 112;
        uint256 tag = epochTag << 224;
        uint256 remaining = uint256(tileMask);
        uint256 w = 0;
        while (remaining != 0) {
            uint256 pairMask = remaining & 3;
            if (pairMask != 0) {
                uint256 word = pools[w];
                if (epochTag != 0 && (word >> 224) != epochTag) {
                    word = tag;
                }
                pools[w] = _applyPairDelta(word, pairMask, amount, hiShift, isAdd);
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
        unchecked {
            _safePull(player, totalCost - bal);
        }
    }

    function _safeSend(address to, uint256 amount) private {
        lineaToken.safeTransfer(to, amount);
    }

    function _safePull(address from, uint256 amount) private {
        lineaToken.safeTransferFrom(from, address(this), amount);
    }

    function _bps(uint256 amount, uint256 bps) private pure returns (uint256) {
        unchecked {
            return (amount * bps) / BPS_DENOMINATOR;
        }
    }

    function _autoSettleLoadedActiveBet(
        address player,
        uint256 ab,
        uint256 cur,
        uint256 writeFlags,
        bool creditToVault
    ) private returns (uint256 settled) {
        uint32 mask = uint32(ab >> 8);
        uint256 epNum = uint48(ab >> 40);
        if (mask != 0 && (ab & AB_CLAIMED_BOTH) != AB_CLAIMED_BOTH && epNum < cur) {
            EpochPacked storage ep = _epochs[epNum];
            if (ep.resolved) {
                (uint256 winAmt, uint256 nearMissAmt) = _computePayoutForMask(
                    ep,
                    mask,
                    ab >> 128,
                    (ab & AB_WIN_CLAIMED) == 0,
                    (ab & AB_NM_CLAIMED) == 0
                );
                if (writeFlags != 0) {
                    _activeBets[player] = ab | writeFlags;
                }
                settled = winAmt + nearMissAmt;
                if (settled > 0) {
                    if (creditToVault) {
                        vaultBalance[player] += settled;
                    }
                    emit RewardClaimed(player, epNum, winAmt, nearMissAmt);
                }
                return settled;
            }
        }
        if ((writeFlags & AB_HAS_STANDING) != 0) {
            _activeBets[player] = ab | AB_HAS_STANDING;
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
    ) external {
        _placeStandingOrderInternal(expectedEpoch, tileMask, amountPerTile, numEpochs, 0);
    }

    /// @notice Compact 1-word calldata standing-order entrypoint (-73% L1 calldata vs placeStandingOrder).
    /// Layout: [0..63] expectedEpoch (uint64) | [64..95] tileMask (uint32) | [96..111] numEpochs (uint16) | [112..239] amountPerTile (uint128).
    function standingOrderPacked(uint256 packed) external {
        (uint256 expectedEpoch, uint32 tileMask, uint256 amountPerTile, uint32 numEpochs) = _unpackStandingOrder(packed);
        _placeStandingOrderInternal(expectedEpoch, tileMask, amountPerTile, numEpochs, 0);
    }

    /// @notice 1-tx onboarding: front-run safe EIP-2612 permit + compact packed standing order.
    function standingOrderPackedWithPermit(
        uint256 packed,
        uint256 permitAmount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        (uint256 expectedEpoch, uint32 tileMask, uint256 amountPerTile, uint32 numEpochs) = _unpackStandingOrder(packed);
        _tryPermit(permitAmount, deadline, v, r, s);
        _placeStandingOrderInternal(expectedEpoch, tileMask, amountPerTile, numEpochs, 0);
    }

    /// @notice 1-tx batch rollover: cancels an unstarted or solo-paused standing order (if any), settles finished
    /// standing & active rewards into vaultBalance (up to maxSettleEpochs; 0 defaults to MAX_STANDING_EPOCHS),
    /// and immediately funds & places a new standing order from vaultBalance first.
    function rolloverStandingOrderPacked(uint256 packedOrder, uint32 maxSettleEpochs) external {
        (uint256 expectedEpoch, uint32 tileMask, uint256 amountPerTile, uint32 numEpochs) = _unpackStandingOrder(packedOrder);
        uint32 settleCap = (maxSettleEpochs == 0 || maxSettleEpochs > MAX_STANDING_EPOCHS)
            ? MAX_STANDING_EPOCHS
            : maxSettleEpochs;
        _placeStandingOrderInternal(expectedEpoch, tileMask, amountPerTile, numEpochs, settleCap);
    }

    function _resolveStandingStartEpoch(uint256 expectedEpoch) private returns (uint256 cur, uint256 startEpoch) {
        uint256 clk = _clockWord;
        cur = uint48(clk);
        EpochPacked storage curEp = _epochs[cur];
        if (
            block.number < uint48(clk >> 144) &&
            !curEp.resolved &&
            !curEp.resolveCommitted &&
            expectedEpoch == cur + 1
        ) {
            return (cur, cur + 1);
        }
        startEpoch = _prepareOpenEpochForBet(expectedEpoch);
        return (startEpoch, startEpoch);
    }

    function _prepareStandingOrderSlot(uint256 cur, uint32 rolloverSettleCap) private {
        uint256 prev = _standingOrders[msg.sender];
        if (uint32(prev >> 120) == 0) return;
        if (uint40(prev >> 40) >= cur) {
            if (rolloverSettleCap == 0 || (uint40(prev) <= cur && !_isSoloStandingEpoch(_epochs[cur]))) {
                revert StandingOrderAlreadyActive();
            }
            _cancelStandingOrder(false);
        }
        uint32 cap = rolloverSettleCap == 0 ? MAX_AUTO_SETTLE_EPOCHS : rolloverSettleCap;
        _settleStandingOrderRange(msg.sender, cap, false, true);
        if (uint32(_standingOrders[msg.sender] >> 120) != 0) revert UnsettledStandingOrder();
    }

    function _placeStandingOrderInternal(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amountPerTile,
        uint32 numEpochs,
        uint32 rolloverSettleCap
    ) private nonReentrant {
        _validateBetInputs(tileMask, amountPerTile);
        unchecked {
            if (uint256(numEpochs) - MIN_STANDING_EPOCHS > MAX_STANDING_EPOCHS - MIN_STANDING_EPOCHS) {
                revert InvalidStandingEpochs();
            }
        }

        uint256 costPerEpoch;
        uint256 totalCost;
        unchecked {
            costPerEpoch = _popcount25(tileMask) * amountPerTile;
            totalCost = costPerEpoch * uint256(numEpochs);
        }

        (uint256 cur, uint256 startEpoch) = _resolveStandingStartEpoch(expectedEpoch);
        uint256 endEpoch;
        unchecked {
            endEpoch = startEpoch + uint256(numEpochs) - 1;
        }
        if (endEpoch >= type(uint32).max) revert AmountOverflow();

        if (startEpoch == cur) {
            uint256 ab = _activeBets[msg.sender];
            if (uint32(ab >> 8) != 0 && uint48(ab >> 40) == startEpoch) revert AlreadyBetInEpoch();
        }

        _prepareStandingOrderSlot(cur, rolloverSettleCap);

        uint256 sw = _schedWord;
        unchecked {
            if (uint256(uint96(sw >> 32)) + (sw >> 160) + totalCost > MAX_TILE_POOL) {
                revert AmountOverflow();
            }
        }

        uint256 ab = _activeBets[msg.sender];
        _fundCost(msg.sender, totalCost);

        unchecked {
            _standingOrders[msg.sender] =
                uint256(uint40(startEpoch)) |
                (uint256(uint40(endEpoch)) << 40) |
                (uint256(uint40(startEpoch - 1)) << 80) |
                (uint256(tileMask) << 120) |
                (amountPerTile << 152);
        }
        _autoSettleLoadedActiveBet(msg.sender, ab, cur, AB_CLAIMED_BOTH | AB_HAS_STANDING, true);

        uint256 escrowDelta = totalCost;
        if (startEpoch == cur) {
            _checkedAddEpochStake(_epochs[startEpoch], costPerEpoch, false);
            _mutateTileWordArray(_runningScheduledTilePools, tileMask, amountPerTile, true, 0);
            unchecked {
                sw += (costPerEpoch << 32) + 1;
                escrowDelta = totalCost - costPerEpoch;
            }
        } else {
            _updateScheduleDelta(startEpoch, tileMask, amountPerTile, costPerEpoch, true, true);
        }
        unchecked {
            if (escrowDelta > 0) {
                sw += escrowDelta << 160;
            }
            _schedWord = sw;
            _updateScheduleDelta(endEpoch + 1, tileMask, amountPerTile, costPerEpoch, false, true);
        }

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
        return _cancelStandingOrder(withdrawToWallet);
    }

    function _cancelStandingOrder(bool withdrawToWallet) private returns (uint256 refundedAmount) {
        uint256 so = _standingOrders[msg.sender];
        uint256 cur = uint48(_clockWord);
        uint256 endEp = uint40(so >> 40);
        uint32 tileMask = uint32(so >> 120);
        if (tileMask == 0 || endEp < cur) revert NothingToCancel();

        uint64 cancelledFrom;
        {
            uint256 amountPerTile = so >> 152;
            uint256 costPerEpoch = _popcount25(tileMask) * amountPerTile;
            _updateScheduleDelta(endEp + 1, tileMask, amountPerTile, costPerEpoch, false, false);

            uint256 sw = _schedWord;
            uint256 escrowSub;
            uint256 newEnd = 0;

            unchecked {
                if (uint40(so) > cur) {
                    escrowSub = (endEp - uint40(so) + 1) * costPerEpoch;
                    refundedAmount = escrowSub;
                    _updateScheduleDelta(uint40(so), tileMask, amountPerTile, costPerEpoch, true, false);
                    cancelledFrom = uint64(uint40(so));
                } else if (_isSoloStandingEpoch(_epochs[cur])) {
                    escrowSub = (endEp - cur) * costPerEpoch;
                    refundedAmount = costPerEpoch + escrowSub;

                    _mutateTileWordArray(_runningScheduledTilePools, tileMask, amountPerTile, false, 0);
                    sw -= (costPerEpoch << 32) + 1;

                    EpochPacked storage ep = _epochs[cur];
                    ep.totalPool = 0;
                    ep.uniqueBettors = 0;
                    ep.lastBetBlock = 0;

                    cancelledFrom = uint64(cur);
                    if (uint40(so) < cur && uint40(so >> 80) < cur - 1) {
                        newEnd = cur - 1;
                    }
                } else {
                    if (endEp == cur) revert NothingToCancel();
                    escrowSub = (endEp - cur) * costPerEpoch;
                    refundedAmount = escrowSub;
                    _updateScheduleDelta(cur + 1, tileMask, amountPerTile, costPerEpoch, false, true);
                    newEnd = cur;
                    cancelledFrom = uint64(cur + 1);
                }
                if (escrowSub > 0) sw -= escrowSub << 160;
                _schedWord = sw;
            }

            if (newEnd == 0) {
                _clearStandingOrder(msg.sender);
            } else {
                unchecked {
                    _standingOrders[msg.sender] = so ^ ((uint256(uint40(so >> 40)) ^ uint40(newEnd)) << 40);
                }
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
        (totalSettled, epochsSettled) = _settleStandingOrderRange(msg.sender, maxEpochsToSettle, false, true);
        if (epochsSettled == 0) revert NothingToClaim();
    }

    function _standingRange(
        uint256 so,
        uint256 cur
    ) private pure returns (uint256 fromEpoch, uint256 endEp, uint256 limitEpoch) {
        if (cur <= 1 || uint32(so >> 120) == 0) return (1, 0, 0);
        unchecked {
            fromEpoch = uint256(uint40(so >> 80)) + 1;
            endEp = uint40(so >> 40);
            limitEpoch = endEp < cur - 1 ? endEp : cur - 1;
        }
    }

    function _settleStandingOrderRange(
        address user,
        uint256 maxEpochsOrTarget,
        bool isTargetEpoch,
        bool creditToVault
    ) private returns (uint256 totalSettled, uint32 epochsSettled) {
        uint256 so = _standingOrders[user];
        uint32 mask = uint32(so >> 120);
        if (mask == 0) return (0, 0);

        uint256 cur = uint48(_clockWord);
        (uint256 fromEpoch, uint256 endEp, uint256 limitEpoch) = _standingRange(so, cur);
        if (fromEpoch > limitEpoch) {
            if (cur > 1 && endEp < cur) {
                _clearStandingOrder(user);
            }
            return (0, 0);
        }

        uint256 toEpoch;
        unchecked {
            toEpoch = isTargetEpoch ? maxEpochsOrTarget : (fromEpoch + maxEpochsOrTarget - 1);
            if (toEpoch < fromEpoch) return (0, 0);
            if (toEpoch > limitEpoch) toEpoch = limitEpoch;
            for (uint256 e = fromEpoch; e <= toEpoch; ++e) {
                totalSettled += _settleStandingOrderEpoch(user, e, mask, so >> 152);
            }
        }

        if (toEpoch >= endEp && endEp < cur) {
            _clearStandingOrder(user);
        } else {
            unchecked {
                _standingOrders[user] = so ^ ((uint256(uint40(so >> 80)) ^ uint40(toEpoch)) << 80);
            }
        }
        if (creditToVault && totalSettled > 0) {
            vaultBalance[user] += totalSettled;
        }
        emit StandingOrderSettled(user, uint64(fromEpoch), uint64(toEpoch), totalSettled);
        unchecked {
            epochsSettled = uint32(toEpoch - fromEpoch + 1);
        }
    }

    function _clearStandingOrder(address user) private {
        // Zero single standing-order slot for EIP-3529 refund without using `delete`.
        _standingOrders[user] = 0;
        uint256 ab = _activeBets[user];
        if ((ab & AB_HAS_STANDING) != 0) _activeBets[user] = ab ^ AB_HAS_STANDING;
    }

    function _settleStandingOrderEpoch(
        address user,
        uint256 epoch,
        uint32 mask,
        uint256 amt
    ) private returns (uint256 settled) {
        (uint256 winAmt, uint256 nearMissAmt) = _computePayoutForMask(_epochs[epoch], mask, amt, true, true);
        settled = winAmt + nearMissAmt;
        if (settled > 0) {
            emit RewardClaimed(user, epoch, winAmt, nearMissAmt);
        }
    }

    function _hasStandingOrderAtEpoch(address user, uint256 epoch) private view returns (bool) {
        uint256 so = _standingOrders[user];
        return uint32(so >> 120) != 0 && epoch >= uint40(so) && epoch <= uint40(so >> 40);
    }

    function _isSoloStandingEpoch(EpochPacked storage ep) private view returns (bool) {
        return ep.totalPool > 0 && ep.uniqueBettors == 1 && !ep.hasManualBet && !ep.resolved;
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
        uint16 maskOut = 0;
        {
            mapping(uint256 => uint256) storage deltaMap = isAddBucket
                ? _scheduledDeltaAdd[epoch]
                : _scheduledDeltaSub[epoch];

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
        }

        uint256 d = _epochScheduleDeltas[epoch];
        uint256 bucket = isAddBucket ? uint128(d) : (d >> 128);
        (uint96 t, uint16 m, uint16 b) = _applyScheduleBucket(
            isAddingEntry,
            uint96(bucket),
            uint16(bucket >> 96),
            uint16(bucket >> 112),
            uint96(costPerEpoch),
            maskOut
        );
        unchecked {
            uint256 nextBucket = uint256(t) | (uint256(m) << 96) | (uint256(b) << 112);
            _epochScheduleDeltas[epoch] = isAddBucket
                ? (((d >> 128) << 128) | nextBucket)
                : (uint128(d) | (nextBucket << 128));
        }
    }

    // -------------------------------------------------------------------------
    // Block-Anchored 1-Tx Resolution + EIP-2935 + Emergency Commit-Reveal Fallback
    // -------------------------------------------------------------------------

    function _emitEpochResolved(
        uint256 epoch,
        uint8 winTile,
        uint256 totalPool,
        uint256 rewardPool,
        uint256 nearMissPool,
        uint256 treasuryFee,
        bool isSurge,
        bool isGrand,
        uint256 nearMissTotalStake,
        uint256 winningTilePool
    ) private {
        emit EpochResolved(
            epoch,
            winTile,
            totalPool,
            rewardPool,
            nearMissPool,
            treasuryFee,
            isSurge,
            isGrand,
            nearMissTotalStake,
            winningTilePool
        );
    }

    function _closeEmptyEpoch(uint256 epoch, EpochPacked storage ep) private returns (uint256) {
        ep.resolved = true;
        _emitEpochResolved(epoch, 0, 0, 0, 0, 0, false, false, 0, 0);
        return _advanceEpoch(_clockWord);
    }

    function _handleZeroOrSoloPrecheck(uint256 epoch, EpochPacked storage ep) private returns (bool) {
        if (block.number < uint48(_clockWord >> 144)) revert TimerNotEnded();
        if (ep.totalPool == 0) {
            _closeEmptyEpoch(epoch, ep);
            return true;
        }
        if (_isSoloStandingEpoch(ep)) revert SoloStandingEpochCannotResolve();
        return false;
    }

    function _assertCurrentEpoch(uint256 epoch) private view returns (EpochPacked storage ep) {
        if (epoch != uint48(_clockWord)) revert UnexpectedEpoch();
        ep = _epochs[epoch];
    }

    function _commitRevealBlock(uint256 epoch, EpochPacked storage ep) private {
        uint64 revealBlk;
        unchecked {
            revealBlk = uint64(block.number + REVEAL_DELAY_BLOCKS);
        }
        ep.revealBlock = revealBlk;
        _resolveCommitter[epoch] = msg.sender;
        emit EpochResolveCommitted(epoch, revealBlk, msg.sender);
    }

    /// @dev Reads historical blockhash via native BLOCKHASH (<=255 blocks) with EIP-2935 fallback (<=8,191 blocks).
    /// Avoids abi.decode / bytes32(bytes) to stay clean of solc 0.8.36 utility-Yul advisories.
    function _readHistoricalBlockHash(uint256 targetBlock) private view returns (bytes32) {
        if (block.number <= targetBlock) return bytes32(0);
        uint256 age;
        unchecked {
            age = block.number - targetBlock;
        }
        if (age <= BLOCKHASH_WINDOW) {
            return blockhash(targetBlock);
        }
        if (age <= EIP2935_WINDOW) {
            (bool ok, bytes memory ret) = EIP2935_HISTORY_STORAGE.staticcall(abi.encode(targetBlock));
            if (ok && ret.length == 32) {
                uint256 acc = 0;
                unchecked {
                    for (uint256 i = 0; i < 32; ++i) {
                        acc = (acc << 8) | uint8(ret[i]);
                    }
                }
                return bytes32(acc);
            }
        }
        return bytes32(0);
    }

    function _assertRevealWindowExpired(uint256 targetBlock) private view {
        if (block.number <= targetBlock || _readHistoricalBlockHash(targetBlock) != bytes32(0)) {
            revert RevealWindowStillActive();
        }
    }

    function resolveEpoch(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
        if (ep.resolved) revert ResolveAlreadyCommitted();
        if (_handleZeroOrSoloPrecheck(epoch, ep)) return;

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
    }

    function commitResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
        if (ep.resolved || ep.resolveCommitted) revert ResolveAlreadyCommitted();
        if (_handleZeroOrSoloPrecheck(epoch, ep)) return;

        unchecked {
            _assertRevealWindowExpired(uint256(uint48(_clockWord >> 144)) + REVEAL_DELAY_BLOCKS);
        }

        ep.resolveCommitted = true;
        _commitRevealBlock(epoch, ep);
    }

    function _assertCommittedUnresolved(uint256 epoch) private view returns (EpochPacked storage ep) {
        ep = _assertCurrentEpoch(epoch);
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();
    }

    function recommitResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCommittedUnresolved(epoch);
        _assertRevealWindowExpired(ep.revealBlock);

        _commitRevealBlock(epoch, ep);
    }

    function revealResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCommittedUnresolved(epoch);

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
    }

    function _resolveFundedExpiredEpoch(
        uint256 epoch,
        EpochPacked storage ep,
        address revealer
    ) private returns (uint256) {
        uint256 clk = _clockWord;
        uint256 targetBlock;
        unchecked {
            targetBlock = ep.resolveCommitted
                ? uint256(ep.revealBlock)
                : uint256(uint48(clk >> 144)) + REVEAL_DELAY_BLOCKS;
        }
        if (block.number <= targetBlock) revert RevealBlockNotReached();

        bytes32 rHash = _readHistoricalBlockHash(targetBlock);
        if (rHash == bytes32(0)) revert RevealWindowExpired();

        uint256 freshPool = ep.totalPool;
        uint256 randSeed = uint256(keccak256(abi.encode(rHash, epoch, freshPool, address(this))));
        uint8 winTile;
        unchecked {
            winTile = uint8((randSeed % GRID_SIZE) + 1);
        }
        ep.winningTile = winTile;
        ep.resolved = true;

        _settleEpochPools(epoch, ep, winTile, freshPool, randSeed, revealer);
        return _advanceEpoch(clk);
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
        uint256 commitReward = _bps(freshPool, RESOLVER_COMMIT_BPS);
        uint256 revealReward = _bps(freshPool, RESOLVER_REVEAL_BPS);
        unchecked {
            resolverTotal = commitReward + revealReward;
        }
        address committerAddr;
        if (wasCommitted) {
            committerAddr = _resolveCommitter[epoch];
            // Zero single committer slot on resolve for EIP-3529 refund without using `delete`.
            _resolveCommitter[epoch] = address(0);
        } else {
            committerAddr = revealer;
        }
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
        uint8 winTile,
        uint256 freshPool,
        uint256 randSeed,
        address revealer
    ) private {
        bool hasSched = uint96(_schedWord >> 32) != 0;
        uint256 treasuryAccrual = _bps(freshPool, TREASURY_BPS);
        uint256 nearMissAccrual = _bps(freshPool, NEAR_MISS_BPS);
        uint256 nearMissStake = _sumAdjacentTileStake(epoch, winTile, hasSched);
        uint256 baseRewardPool;
        {
            uint256 resolverTotal = _accrueResolverRewards(epoch, ep.resolveCommitted, freshPool, revealer);
            uint256 xpAccrual = _bps(freshPool, XP_MERKLE_BPS);
            if (nearMissStake > 0) {
                ep.nearMissPool = uint128(nearMissAccrual);
                ep.nearMissTotalStake = uint112(nearMissStake);
            } else {
                unchecked {
                    xpAccrual += nearMissAccrual;
                }
                nearMissAccrual = 0;
            }
            _protocolPoolsWord = _addUint128Pair(_protocolPoolsWord, xpAccrual, treasuryAccrual);
            unchecked {
                baseRewardPool =
                    freshPool -
                    _bps(freshPool, SURGE_JACKPOT_BPS) -
                    _bps(freshPool, GRAND_JACKPOT_BPS) -
                    resolverTotal -
                    xpAccrual -
                    treasuryAccrual -
                    nearMissAccrual;
            }
        }

        uint256 winTilePool = _activeTilePoolAt(epoch, winTile, hasSched);
        if (winTilePool == 0) {
            uint256 toSurge = _bps(baseRewardPool, MISSED_TILE_SURGE_BPS);
            unchecked {
                _jackpotPoolsWord = _addUint128Pair(
                    _jackpotPoolsWord,
                    _bps(freshPool, SURGE_JACKPOT_BPS) + toSurge,
                    _bps(freshPool, GRAND_JACKPOT_BPS) + (baseRewardPool - toSurge)
                );
            }
            if (ep.uniqueBettors >= MIN_JACKPOT_UNIQUE_BETTORS) {
                _jackpotStateWord = _incJackpotRounds(_jackpotStateWord);
            }
            _emitEpochResolved(epoch, winTile, freshPool, 0, nearMissAccrual, treasuryAccrual, false, false, nearMissStake, 0);
            return;
        }
        ep.winningTilePool = uint112(winTilePool);

        (uint256 jackpotBonus, uint256 jpFlags) = _resolveJackpots(epoch, ep, winTile, freshPool, randSeed);
        unchecked {
            baseRewardPool += jackpotBonus;
        }
        if (baseRewardPool > MAX_PACKED_AMOUNT) revert AmountOverflow();
        ep.rewardPool = uint128(baseRewardPool);
        _emitEpochResolved(
            epoch,
            winTile,
            freshPool,
            baseRewardPool,
            nearMissAccrual,
            treasuryAccrual,
            (jpFlags & 1) != 0,
            (jpFlags & 2) != 0,
            nearMissStake,
            winTilePool
        );
    }

    function _incJackpotRounds(uint256 jpState) private pure returns (uint256) {
        unchecked {
            if (uint32(jpState >> 128) < type(uint32).max) jpState += uint256(1) << 128;
            if (uint32(jpState >> 160) < type(uint32).max) jpState += uint256(1) << 160;
            return jpState;
        }
    }

    function _resolveJackpots(
        uint256 epoch,
        EpochPacked storage ep,
        uint8 winTile,
        uint256 freshPool,
        uint256 randSeed
    ) private returns (uint256 jackpotBonus, uint256 jpFlags) {
        uint256 jpPools = _addUint128Pair(
            _jackpotPoolsWord,
            _bps(freshPool, SURGE_JACKPOT_BPS),
            _bps(freshPool, GRAND_JACKPOT_BPS)
        );
        uint256 surgePool = uint128(jpPools);
        uint256 grandPool = jpPools >> 128;
        if (ep.uniqueBettors >= MIN_JACKPOT_UNIQUE_BETTORS) {
            uint256 jpState = _incJackpotRounds(_jackpotStateWord);
            uint256 econWord = _economicsWord;
            if (_wonJackpot(surgePool, uint88(econWord >> 80), freshPool, randSeed, bytes32("SURGE"))) {
                jpFlags |= 1;
                ep.isSurgeJackpot = true;
                jackpotBonus = surgePool;
                emit JackpotWon(epoch, false, surgePool, winTile);
                surgePool = 0;
                unchecked {
                    jpState ^= uint64(jpState) | (uint256(uint32(jpState >> 128)) << 128);
                    jpState |= uint64(block.timestamp);
                }
            }
            if (_wonJackpot(grandPool, econWord >> 168, freshPool, randSeed, bytes32("GRAND"))) {
                jpFlags |= 2;
                ep.isGrandJackpot = true;
                unchecked {
                    jackpotBonus += grandPool;
                    jpState ^= (uint256(uint64(jpState >> 64)) << 64) | (uint256(uint32(jpState >> 160)) << 160);
                    jpState |= uint256(uint64(block.timestamp)) << 64;
                }
                emit JackpotWon(epoch, true, grandPool, winTile);
                grandPool = 0;
            }
            _jackpotStateWord = jpState;
        }
        _jackpotPoolsWord = surgePool | (grandPool << 128);
    }

    function _wonJackpot(
        uint256 pool,
        uint256 targetVolume,
        uint256 freshPool,
        uint256 randSeed,
        bytes32 domain
    ) private pure returns (bool) {
        if (pool == 0) return false;
        unchecked {
            // pool <= uint128.max, so pool * 60 cannot overflow uint256.
            // Ensures E[jackpot payout] <= freshPool / 60 (1.6667%) at any pool size -> strictly <100% Sybil RTP.
            uint256 evFloorDenom = pool * JACKPOT_EV_FLOOR_MULTIPLIER;
            uint256 effectiveDenom = evFloorDenom > targetVolume ? evFloorDenom : targetVolume;
            return (uint256(keccak256(abi.encode(randSeed, domain))) % effectiveDenom) < freshPool;
        }
    }

    function _sumAdjacentTileStake(uint256 epoch, uint8 winTile, bool hasSched) private view returns (uint256 sumStake) {
        uint256 adj = _adjacentMask(winTile);
        uint256 t = 1;
        unchecked {
            while (adj != 0) {
                if ((adj & 1) != 0) sumStake += _activeTilePoolAt(epoch, t, hasSched);
                adj >>= 1;
                ++t;
            }
        }
    }

    function _adjacentMask(uint8 winTile) private pure returns (uint32 mask) {
        unchecked {
            uint256 idx = uint256(winTile) - 1;
            uint256 row = idx / GRID_SIDE;
            uint256 col = idx % GRID_SIDE;
            if (row > 0) mask |= uint32(1) << (idx - GRID_SIDE);
            if (row + 1 < GRID_SIDE) mask |= uint32(1) << (idx + GRID_SIDE);
            if (col > 0) mask |= uint32(1) << (idx - 1);
            if (col + 1 < GRID_SIDE) mask |= uint32(1) << (idx + 1);
        }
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

    function _advanceEpoch(uint256 clk) private returns (uint256 nextEpNum) {
        unchecked {
            nextEpNum = uint256(uint48(clk)) + 1;
        }
        if (nextEpNum >= type(uint32).max) revert AmountOverflow();
        _writeClockWindow(clk, nextEpNum);

        uint256 sw = _schedWord;
        uint256 d = _epochScheduleDeltas[nextEpNum];
        uint256 addMask = uint16(d >> 96);
        uint256 subMask = uint16(d >> 224);
        uint256 combined = addMask | subMask;
        if (combined != 0) {
            mapping(uint256 => uint256) storage addMap = _scheduledDeltaAdd[nextEpNum];
            mapping(uint256 => uint256) storage subMap = _scheduledDeltaSub[nextEpNum];
            uint256 w = 0;
            while (combined != 0) {
                if ((combined & 1) != 0) {
                    uint256 addW = (addMask & 1) != 0 ? addMap[w] : 0;
                    uint256 subW = (subMask & 1) != 0 ? subMap[w] : 0;
                    unchecked {
                        _runningScheduledTilePools[w] = _runningScheduledTilePools[w] + addW - subW;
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
                uint256 nextTot = uint96(sw >> 32) + uint96(d) - uint96(d >> 128);
                uint256 nextBet = uint32(sw) + uint16(d >> 112) - (d >> 240);
                sw = ((sw >> 160) << 160) | nextBet | (nextTot << 32);
            }
            // Zero single consumed delta-header slot for EIP-3529 refund without using `delete`.
            _epochScheduleDeltas[nextEpNum] = 0;
        }

        uint256 schedPool = uint96(sw >> 32);
        if (schedPool > 0) {
            unchecked {
                sw -= schedPool << 160;
            }
            EpochPacked storage nextEp = _epochs[nextEpNum];
            nextEp.totalPool = uint112(schedPool);
            nextEp.uniqueBettors = uint32(sw);
            nextEp.lastBetBlock = uint64(block.number);
        }
        _schedWord = sw;
    }

    // -------------------------------------------------------------------------
    // Unified Claims (Win + Near-Miss + Standing Order Settle)
    // -------------------------------------------------------------------------

    function claimAll(uint256[] calldata claimEpochs) external nonReentrant returns (uint256 totalClaimed) {
        uint32 standingEpochsSettled;
        (totalClaimed, standingEpochsSettled) = _settleUserClaims(msg.sender, claimEpochs);
        if (totalClaimed == 0) {
            if (standingEpochsSettled == 0) revert NothingToClaim();
            return 0;
        }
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
        unchecked {
            if (checkWin && ep.rewardPool > 0 && ep.winningTilePool > 0) {
                if ((tileMask & (uint32(1) << (uint256(winTile) - 1))) != 0) {
                    winAmt = (uint256(ep.rewardPool) * amount) / uint256(ep.winningTilePool);
                }
            }
            if (checkNearMiss && ep.nearMissPool > 0 && ep.nearMissTotalStake > 0) {
                uint256 adjHits = _popcount25(tileMask & _adjacentMask(winTile));
                if (adjHits > 0) {
                    nearMissAmt = (uint256(ep.nearMissPool) * adjHits * amount) / uint256(ep.nearMissTotalStake);
                }
            }
        }
    }

    function _settleUserClaims(
        address user,
        uint256[] calldata claimEpochs
    ) private returns (uint256 totalClaimed, uint32 standingEpochsSettled) {
        uint256 ab = _activeBets[user];
        uint256 abEpoch = uint48(ab >> 40);
        uint256 so = (ab & AB_HAS_STANDING) != 0 ? _standingOrders[user] : 0;
        uint256 cur = uint48(_clockWord);
        bool activeSettled = false;
        uint256 maxStandingEpoch = 0;

        for (uint256 i = 0; i < claimEpochs.length; ) {
            uint256 epoch = claimEpochs[i];
            if (!activeSettled && abEpoch == epoch) {
                activeSettled = true;
                totalClaimed += _autoSettleLoadedActiveBet(user, ab, cur, AB_CLAIMED_BOTH, false);
            } else if (
                uint32(so >> 120) != 0 &&
                epoch < cur &&
                epoch > uint40(so >> 80) &&
                epoch <= uint40(so >> 40) &&
                epoch > maxStandingEpoch
            ) {
                maxStandingEpoch = epoch;
            }
            unchecked {
                ++i;
            }
        }

        if (maxStandingEpoch != 0) {
            uint256 stAmt;
            (stAmt, standingEpochsSettled) = _settleStandingOrderRange(user, maxStandingEpoch, true, false);
            totalClaimed += stAmt;
        }
    }

    function claimTreasury() external nonReentrant {
        uint256 pw = _protocolPoolsWord;
        uint256 amt = pw >> 128;
        if (amt == 0) revert NothingToFlush();
        _protocolPoolsWord = uint128(pw);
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
        if (_seasonMerkleRoots[week] != bytes32(0)) revert SeasonAlreadyPublished();
        uint256 pw = _protocolPoolsWord;
        if (budgetAllocated == 0 || budgetAllocated > uint128(pw)) revert InsufficientXpPool();

        unchecked {
            _protocolPoolsWord = pw - budgetAllocated;
        }
        _seasonMerkleRoots[week] = merkleRoot;
        seasonRemainingBudget[week] = budgetAllocated;
        _seasonPublishedAt[week] = uint64(block.timestamp);
        emit SeasonMerkleRootPublished(week, merkleRoot, budgetAllocated);
    }

    function claimSeasonReward(
        uint256 week,
        uint256 amount,
        bytes32[] calldata proof,
        bool toVault
    ) external nonReentrant {
        bytes32 root = _seasonMerkleRoots[week];
        if (root == bytes32(0)) revert SeasonNotPublished();
        mapping(address => bool) storage claimedMap = seasonWeekClaimed[week];
        if (claimedMap[msg.sender]) revert SeasonAlreadyClaimed();
        if (amount == 0) revert ZeroAmount();
        uint256 rem = seasonRemainingBudget[week];
        if (amount > rem) revert SeasonBudgetExceeded();

        bytes32 leaf = keccak256(
            abi.encodePacked(keccak256(abi.encode(block.chainid, address(this), week, msg.sender, amount)))
        );
        if (!MerkleProof.verifyCalldata(proof, root, leaf)) revert InvalidMerkleProof();

        claimedMap[msg.sender] = true;
        unchecked {
            seasonRemainingBudget[week] = rem - amount;
        }
        if (toVault) {
            vaultBalance[msg.sender] += amount;
        } else {
            _safeSend(msg.sender, amount);
        }
        emit SeasonRewardClaimed(week, msg.sender, amount);
    }

    function recycleExpiredSeasonBudget(uint256 week) external onlyOwner {
        uint256 publishedAt = _seasonPublishedAt[week];
        if (publishedAt == 0) revert SeasonNotPublished();
        unchecked {
            if (block.timestamp < publishedAt + SEASON_RECYCLE_DELAY) {
                revert SeasonRecycleTooEarly();
            }
        }
        uint256 remaining = seasonRemainingBudget[week];
        if (remaining == 0) revert NothingToClaim();
        _protocolPoolsWord = _addUint128Pair(_protocolPoolsWord, remaining, 0);
        seasonRemainingBudget[week] = 0;
        emit SeasonBudgetRecycled(week, remaining);
    }

    // -------------------------------------------------------------------------
    // Timelocked Admin Settings
    // -------------------------------------------------------------------------

    function _assertTimelock(uint64 eta) private view {
        if (eta == 0) revert NoPendingChange();
        if (block.timestamp < eta) revert TimelockNotReached();
    }

    function _queueClockParam(uint256 newVal, bool isBlocks) private returns (uint64 eta) {
        unchecked {
            eta = uint64(block.timestamp + EPOCH_DURATION_TIMELOCK);
        }
        uint256 pShift = isBlocks ? 80 : 0;
        uint256 packed = uint256(uint32(newVal)) | (uint256(uint48(eta)) << 32);
        _pendingClockWord = (_pendingClockWord & ~(uint256(type(uint80).max) << pShift)) | (packed << pShift);
    }

    function _applyClockParam(bool isBlocks) private returns (uint256 nextVal) {
        uint256 pw = _pendingClockWord;
        uint256 pShift = isBlocks ? 80 : 0;
        uint256 valAndEta = pw >> pShift;
        _assertTimelock(uint48(valAndEta >> 32));
        nextVal = uint32(valAndEta);
        _pendingClockWord = pw & ~(uint256(type(uint80).max) << pShift);
        uint256 cShift = isBlocks ? 192 : 224;
        _clockWord = (_clockWord & ~(uint256(type(uint32).max) << cShift)) | (nextVal << cShift);
    }

    function _cancelClockParam(bool isBlocks) private {
        uint256 pw = _pendingClockWord;
        uint256 pShift = isBlocks ? 80 : 0;
        if (uint48(pw >> (pShift + 32)) == 0) revert NoPendingChange();
        _pendingClockWord = pw & ~(uint256(type(uint80).max) << pShift);
    }

    function queueEpochDuration(uint256 newDuration) external onlyOwner {
        unchecked {
            if (newDuration - MIN_EPOCH_DURATION > MAX_EPOCH_DURATION - MIN_EPOCH_DURATION) {
                revert InvalidEpochDuration();
            }
        }
        emit EpochDurationQueued(newDuration, _queueClockParam(newDuration, false));
    }

    function applyEpochDuration() external onlyOwner {
        emit EpochDurationUpdated(_applyClockParam(false));
    }

    function cancelEpochDuration() external onlyOwner {
        _cancelClockParam(false);
        emit EpochDurationCancelled();
    }

    function queueEpochBlocks(uint256 newBlocks) external onlyOwner {
        unchecked {
            if (newBlocks - MIN_EPOCH_BLOCKS > MAX_EPOCH_BLOCKS - MIN_EPOCH_BLOCKS) {
                revert InvalidEpochBlocks();
            }
        }
        emit EpochBlocksQueued(newBlocks, _queueClockParam(newBlocks, true));
    }

    function applyEpochBlocks() external onlyOwner {
        emit EpochBlocksUpdated(_applyClockParam(true));
    }

    function cancelEpochBlocks() external onlyOwner {
        _cancelClockParam(true);
        emit EpochBlocksCancelled();
    }

    function queueTreasuryRecipient(address newRecipient) external onlyOwner {
        if (newRecipient == address(0)) revert InvalidTreasuryRecipient();
        uint64 eta;
        unchecked {
            eta = uint64(block.timestamp + TREASURY_TIMELOCK);
        }
        _pendingTreasuryWord = uint256(uint160(newRecipient)) | (uint256(eta) << 160);
        emit TreasuryRecipientQueued(newRecipient, eta);
    }

    function applyTreasuryRecipient() external onlyOwner {
        uint256 tw = _pendingTreasuryWord;
        _assertTimelock(uint64(tw >> 160));
        address nextRecipient = address(uint160(tw));
        treasuryRecipient = nextRecipient;
        _pendingTreasuryWord = 0;
        emit TreasuryRecipientUpdated(nextRecipient);
    }

    function cancelTreasuryRecipient() external onlyOwner {
        if ((_pendingTreasuryWord >> 160) == 0) revert NoPendingChange();
        _pendingTreasuryWord = 0;
        emit TreasuryRecipientCancelled();
    }

    function _clearPendingEconomics(uint256 jpState) private {
        _pendingEconomicsWord = 0;
        unchecked {
            _jackpotStateWord = (jpState << 64) >> 64;
        }
    }

    function queueEconomics(
        uint256 newMinBet,
        uint256 newSurgeTarget,
        uint256 newGrandTarget
    ) external onlyOwner {
        unchecked {
            if (
                newMinBet - MIN_BET_FLOOR > MIN_BET_CEILING - MIN_BET_FLOOR ||
                newSurgeTarget - MIN_SURGE_TARGET_VOLUME > MAX_SURGE_TARGET_VOLUME - MIN_SURGE_TARGET_VOLUME ||
                newGrandTarget - MIN_GRAND_TARGET_VOLUME > MAX_GRAND_TARGET_VOLUME - MIN_GRAND_TARGET_VOLUME
            ) {
                revert InvalidEconomicsParams();
            }
        }
        uint64 eta;
        unchecked {
            eta = uint64(block.timestamp + ECONOMICS_TIMELOCK);
            _pendingEconomicsWord = newMinBet | (newSurgeTarget << 80) | (newGrandTarget << 168);
            _jackpotStateWord = ((_jackpotStateWord << 64) >> 64) | (uint256(eta) << 192);
        }
        emit EconomicsQueued(newMinBet, newSurgeTarget, newGrandTarget, eta);
    }

    function applyEconomics() external onlyOwner {
        uint256 jpState = _jackpotStateWord;
        _assertTimelock(uint64(jpState >> 192));
        uint256 nextWord = _pendingEconomicsWord;
        _economicsWord = nextWord;
        _clearPendingEconomics(jpState);
        emit EconomicsUpdated(
            uint256(uint80(nextWord)),
            uint256(uint88(nextWord >> 80)),
            nextWord >> 168
        );
    }

    function cancelEconomics() external onlyOwner {
        uint256 jpState = _jackpotStateWord;
        if ((jpState >> 192) == 0) revert NoPendingChange();
        _clearPendingEconomics(jpState);
        emit EconomicsCancelled();
    }

    // -------------------------------------------------------------------------
    // Views
    // -------------------------------------------------------------------------

    /// @notice Atomic 1-call live snapshot replacing 18-call multicalls for backend/UI polling.
    /// snap layout (51 entries):
    ///   [0] currentEpoch, [1] epochStartTime, [2] epochEndTime, [3] epochEndBlock, [4] epochDuration,
    ///   [5] pendingEpochDuration, [6] pendingEpochDurationEta, [7] epochBlocks, [8] pendingEpochBlocks,
    ///   [9] pendingEpochBlocksEta, [10] surgeJackpotPool, [11] grandJackpotPool, [12] surgeWindowStart,
    ///   [13] grandWindowStart, [14] surgeActiveRounds, [15] grandActiveRounds, [16] ep.totalPool,
    ///   [17] ep.uniqueBettors, [18] ep.lastBetBlock, [19] ep.revealBlock,
    ///   [20] flags (bit0:resolveCommitted, bit1:resolved, bit2:soloStandingPaused,
    ///               bit3:prevResolved, bit4:prevIsSurgeJackpot, bit5:prevIsGrandJackpot),
    ///   [21] prevWinningTile, [22] prevTotalPool, [23] prevRewardPool, [24] prevNearMissPool,
    ///   [25] totalStandingEscrow, [26..50] current-epoch tile pools (tiles 1..25).
    function getLiveSnapshot() external view returns (uint256[51] memory snap) {
        uint256 cur;
        {
            uint256 clk = _clockWord;
            cur = uint48(clk);
            snap[0] = cur;
            snap[1] = uint48(clk >> 48);
            snap[2] = uint48(clk >> 96);
            snap[3] = uint48(clk >> 144);
            snap[4] = uint32(clk >> 224);
            snap[7] = uint32(clk >> 192);
        }
        {
            uint256 pw = _pendingClockWord;
            snap[5] = uint32(pw);
            snap[6] = uint48(pw >> 32);
            snap[8] = uint32(pw >> 80);
            snap[9] = uint48(pw >> 112);
        }
        {
            uint256 jp = _jackpotPoolsWord;
            snap[10] = uint128(jp);
            snap[11] = jp >> 128;
            uint256 js = _jackpotStateWord;
            snap[12] = uint64(js);
            snap[13] = uint64(js >> 64);
            snap[14] = uint32(js >> 128);
            snap[15] = uint32(js >> 160);
        }

        uint256 flags;
        {
            EpochPacked storage ep = _epochs[cur];
            snap[16] = ep.totalPool;
            snap[17] = ep.uniqueBettors;
            snap[18] = ep.lastBetBlock;
            snap[19] = ep.revealBlock;
            if (ep.resolveCommitted) flags |= 1;
            if (ep.resolved) flags |= 2;
            if (_isSoloStandingEpoch(ep)) flags |= 4;
        }

        if (cur > 1) {
            EpochPacked storage prevEp = _epochs[cur - 1];
            if (prevEp.resolved) flags |= 8;
            if (prevEp.isSurgeJackpot) flags |= 16;
            if (prevEp.isGrandJackpot) flags |= 32;
            snap[21] = prevEp.winningTile;
            snap[22] = prevEp.totalPool;
            snap[23] = prevEp.rewardPool;
            snap[24] = prevEp.nearMissPool;
        }
        snap[20] = flags;

        uint256 sw = _schedWord;
        snap[25] = sw >> 160;
        bool hasSched = uint96(sw >> 32) != 0;
        unchecked {
            for (uint256 i = 0; i < GRID_SIZE; ++i) {
                snap[26 + i] = _activeTilePoolAt(cur, i + 1, hasSched);
            }
        }
    }

    function getTileData(uint256 epoch) external view returns (uint256[] memory pools, uint256[] memory userCounts) {
        pools = new uint256[](GRID_SIZE);
        userCounts = new uint256[](GRID_SIZE);
        unchecked {
            for (uint256 i = 0; i < GRID_SIZE; ++i) {
                pools[i] = tilePools(epoch, i + 1);
            }
        }
    }

    function getUserBets(uint256 epoch, address user) external view returns (uint256[] memory bets) {
        bets = new uint256[](GRID_SIZE);
        (uint32 mask, uint128 amt, , ) = _userBetForEpoch(epoch, user);
        if (mask == 0 || amt == 0) return bets;
        unchecked {
            for (uint256 i = 0; i < GRID_SIZE; ++i) {
                if ((uint256(mask) & (uint256(1) << i)) != 0) {
                    bets[i] = amt;
                }
            }
        }
    }

    function userTileBets(uint256 epoch, uint256 tileId, address user) external view returns (uint256) {
        unchecked {
            if (tileId - 1 >= GRID_SIZE) return 0;
        }
        (uint32 mask, uint128 amt, , ) = _userBetForEpoch(epoch, user);
        unchecked {
            return (uint256(mask) & (uint256(1) << (tileId - 1))) != 0 ? uint256(amt) : 0;
        }
    }

    function getClaimableSummary(
        address user,
        uint256[] calldata checkEpochs
    ) external view returns (uint256 totalWin, uint256 totalNearMiss) {
        bool seenActive = false;
        uint256[4] memory seenStanding;
        uint256 ab = _activeBets[user];
        uint256 so = (ab & AB_HAS_STANDING) != 0 ? _standingOrders[user] : 0;

        for (uint256 i = 0; i < checkEpochs.length; ) {
            uint256 ep = checkEpochs[i];
            uint32 mask = 0;
            uint256 amt = 0;
            bool chkWin = true;
            bool chkNm = true;
            if (uint32(ab >> 8) != 0 && ep == uint48(ab >> 40)) {
                if (!seenActive) {
                    seenActive = true;
                    mask = uint32(ab >> 8);
                    amt = ab >> 128;
                    chkWin = (ab & AB_WIN_CLAIMED) == 0;
                    chkNm = (ab & AB_NM_CLAIMED) == 0;
                }
            } else if (uint32(so >> 120) != 0 && ep > uint40(so >> 80) && ep <= uint40(so >> 40)) {
                unchecked {
                    uint256 offset = ep - uint256(uint40(so));
                    uint256 bit = uint256(1) << (offset & 255);
                    if ((seenStanding[offset >> 8] & bit) == 0) {
                        seenStanding[offset >> 8] |= bit;
                        mask = uint32(so >> 120);
                        amt = so >> 152;
                    }
                }
            }
            if (mask != 0) {
                (uint256 w, uint256 nm) = _computePayoutForMask(_epochs[ep], mask, amt, chkWin, chkNm);
                unchecked {
                    totalWin += w;
                    totalNearMiss += nm;
                }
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
        uint256 cur = uint48(_clockWord);
        uint256 ab = _activeBets[user];
        {
            uint32 abMask = uint32(ab >> 8);
            if (abMask != 0 && uint48(ab >> 40) < cur) {
                (activeBetWin, activeBetNearMiss) = _computePayoutForMask(
                    _epochs[uint48(ab >> 40)],
                    abMask,
                    ab >> 128,
                    (ab & AB_WIN_CLAIMED) == 0,
                    (ab & AB_NM_CLAIMED) == 0
                );
            }
        }
        if ((ab & AB_HAS_STANDING) != 0) {
            uint256 so = _standingOrders[user];
            (uint256 fromEpoch, , uint256 limitEpoch) = _standingRange(so, cur);
            if (fromEpoch <= limitEpoch) {
                unchecked {
                    unsettledStandingEpochs = uint32(limitEpoch - fromEpoch + 1);
                    uint256 scanEnd = fromEpoch + MAX_STANDING_EPOCHS - 1;
                    if (scanEnd > limitEpoch) scanEnd = limitEpoch;
                    uint32 soMask = uint32(so >> 120);
                    uint256 soAmt = so >> 152;
                    for (uint256 e = fromEpoch; e <= scanEnd; ++e) {
                        (uint256 w, uint256 nm) = _computePayoutForMask(
                            _epochs[e],
                            soMask,
                            soAmt,
                            true,
                            true
                        );
                        standingWin += w;
                        standingNearMiss += nm;
                    }
                }
            }
        }
    }
}
