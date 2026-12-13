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
 * @notice 5x5 mining grid with V11.7 Sybil-hardened, gas-optimized, Prague/EIP-2935-ready architecture:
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
    uint256 public constant MIN_BET_PER_TILE = 1 ether;
    uint32 private constant MIN_JACKPOT_UNIQUE_BETTORS = 2;
    uint256 private constant TARGET_SURGE_VOLUME = 30_000 ether;       // 120 * 250 LINEA (1/120 at 250 LINEA round)
    uint256 private constant TARGET_GRAND_VOLUME = 1_080_000 ether;    // 4,320 * 250 LINEA (1/4,320 at 250 LINEA round)
    uint256 private constant JACKPOT_EV_FLOOR_MULTIPLIER = 60;         // Max E[jackpot] = freshPool / 60 (1.6667%)
    uint256 private constant MISSED_TILE_SURGE_BPS = 7_000;            // 70% missed-tile baseRewardPool -> Surge, 30% -> Grand
    uint32 private constant MIN_STANDING_EPOCHS = 2;
    uint32 public constant MAX_STANDING_EPOCHS = 1000;
    uint32 private constant MAX_AUTO_SETTLE_EPOCHS = 250;
    uint256 private constant MAX_PACKED_AMOUNT = type(uint128).max;
    uint256 private constant MAX_TILE_POOL = type(uint96).max; // ~7.9e28 wei (79B LINEA), packs deltas in 1 slot
    uint256 private constant UINT112_MASK = type(uint112).max;

    // Bit-packing flags for _activeBets[user] (uint64 epoch | uint32 tileMask | uint128 amount | flags)
    uint256 private constant AB_WIN_CLAIMED = uint256(1) << 224;
    uint256 private constant AB_NM_CLAIMED = uint256(1) << 225;
    uint256 private constant AB_CLAIMED_BOTH = AB_WIN_CLAIMED | AB_NM_CLAIMED;
    uint256 private constant AB_HAS_STANDING = uint256(1) << 226;

    // Bit-packing clear masks for _standingOrders[user] (uint40 start | uint40 end | uint40 settled | uint32 mask | uint104 amt)
    uint256 private constant SO_END_CLEAR = ~(uint256(type(uint40).max) << 40);
    uint256 private constant SO_SETTLED_CLEAR = ~(uint256(type(uint40).max) << 80);

    // Bit-packing clear masks for _clockWord (uint48 ep | uint48 startT | uint48 endT | uint48 endB | uint32 blks | uint32 dur)
    uint256 private constant CLOCK_CFG_MASK = ~uint256(0) << 192;
    uint256 private constant CLOCK_BLOCKS_CLEAR = ~(uint256(type(uint32).max) << 192);
    uint256 private constant CLOCK_DURATION_CLEAR = ~(uint256(type(uint32).max) << 224);

    // Bit-packing clear masks for _epochScheduleDeltas[epoch]
    uint256 private constant DELTA_ADD_CLEAR =
        ~(uint256(type(uint96).max) | (uint256(type(uint16).max) << 192) | (uint256(type(uint16).max) << 224));
    uint256 private constant DELTA_SUB_CLEAR =
        ~((uint256(type(uint96).max) << 96) | (uint256(type(uint16).max) << 208) | (uint256(type(uint16).max) << 240));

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

    // Slot 1 (192 bits): jackpot round counters & windows
    uint64 public surgeWindowStart;
    uint64 public grandWindowStart;
    uint32 public surgeActiveRounds;
    uint32 public grandActiveRounds;

    // Slot 2 (256 bits): jackpot pools
    uint128 private _surgeJackpotPool;
    uint128 private _grandJackpotPool;

    // Slot 3 (256 bits): protocol pools
    uint128 private _xpMerklePool;
    uint128 private _pendingTreasuryFee;

    // Slot 4 & 5: treasury governance
    address public treasuryRecipient;
    address private _pendingTreasuryRecipient;
    uint64 private _treasuryRecipientEta;

    // Slot 6 (192 bits): pending timing governance
    uint32 private _pendingEpochDuration;
    uint64 public pendingEpochDurationEta;
    uint32 private _pendingEpochBlocks;
    uint64 public pendingEpochBlocksEta;

    // Level 1: fixed 13-slot generation-tagged manual tile pools (uint112 lo | uint112 hi | uint32 epochTag)
    uint256[13] private _activeTilePools;

    // Level 3: fixed 13-slot running scheduled tile pools + 1-slot packed scheduled totals (96 + 96 + 32 = 224 bits)
    uint256[13] private _runningScheduledTilePools;
    uint96 private _runningScheduledTotalPool;
    uint96 private _totalStandingEscrow;
    uint32 private _runningScheduledBettors;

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
        unchecked {
            _clockWord =
                uint256(1) |
                (uint256(uint48(block.timestamp)) << 48) |
                (uint256(uint48(block.timestamp + _epochDuration)) << 96) |
                (uint256(uint48(block.number + _epochBlocks)) << 144) |
                (uint256(uint32(_epochBlocks)) << 192) |
                (uint256(uint32(_epochDuration)) << 224);
        }
        surgeWindowStart = uint64(block.timestamp);
        grandWindowStart = uint64(block.timestamp);
    }

    function _writeClockWindow(uint256 clk, uint256 epNum) private {
        unchecked {
            uint256 blks = uint32(clk >> 192);
            uint256 dur = uint32(clk >> 224);
            _clockWord =
                (clk & CLOCK_CFG_MASK) |
                uint256(uint48(epNum)) |
                (uint256(uint48(block.timestamp)) << 48) |
                (uint256(uint48(block.timestamp + dur)) << 96) |
                (uint256(uint48(block.number + blks)) << 144);
        }
    }

    function _addUint128(uint128 current, uint256 delta) private pure returns (uint128) {
        uint256 next = uint256(current) + delta;
        if (next > MAX_PACKED_AMOUNT) revert AmountOverflow();
        return uint128(next);
    }

    function _checkedUint128(uint256 x) private pure returns (uint128) {
        if (x > MAX_PACKED_AMOUNT) revert AmountOverflow();
        return uint128(x);
    }

    function _checkedAddEpochStake(EpochPacked storage ep, uint256 addAmount) private {
        unchecked {
            uint256 nextTotalPool = uint256(ep.totalPool) + addAmount;
            if (nextTotalPool > MAX_TILE_POOL || ep.uniqueBettors == type(uint32).max) revert AmountOverflow();
            ep.totalPool = uint112(nextTotalPool);
            ep.lastBetBlock = uint64(block.number);
            ++ep.uniqueBettors;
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
    function pendingEpochDuration() external view returns (uint256) { return _pendingEpochDuration; }
    function pendingEpochBlocks() external view returns (uint64) { return _pendingEpochBlocks; }
    function totalStandingEscrow() external view returns (uint128) { return _totalStandingEscrow; }

    /// @notice Retained as pure 0 for V11.6 ABI compatibility (V11.7 routes missed tiles 70/30 to Surge/Grand).
    function rolloverPool() external pure returns (uint256) { return 0; }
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
            uint104(so >> 152)
        );
    }

    function _userBetForEpoch(
        uint256 epoch,
        address user
    ) private view returns (uint32 mask, uint128 amt, bool winDone, bool nmDone) {
        uint256 ab = _activeBets[user];
        uint32 abMask = uint32(ab >> 64);
        if (abMask != 0 && uint64(ab) == epoch) {
            return (abMask, uint128(ab >> 96), (ab & AB_WIN_CLAIMED) != 0, (ab & AB_NM_CLAIMED) != 0);
        }
        if ((ab & AB_HAS_STANDING) == 0) return (0, 0, false, false);
        uint256 so = _standingOrders[user];
        uint32 soMask = uint32(so >> 120);
        if (soMask != 0 && epoch >= uint40(so) && epoch <= uint40(so >> 40)) {
            bool settled = epoch <= uint40(so >> 80);
            return (soMask, uint104(so >> 152), settled, settled);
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
        if (tileId < 1 || tileId > GRID_SIZE) return 0;
        if (epoch == uint48(_clockWord)) {
            return _activeTilePoolAt(epoch, tileId, _runningScheduledTotalPool != 0);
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
        uint256 activeSettled = _autoSettleActiveBet(msg.sender, true, true);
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

        uint256 claimed = _autoSettleActiveBet(msg.sender, false, true);
        if (maxStandingEpoch != 0 && (_activeBets[msg.sender] & AB_HAS_STANDING) != 0) {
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

    function _validateBetInputs(uint32 tileMask, uint256 amount) private pure {
        if (tileMask == 0 || (tileMask & ~FULL_GRID_MASK) != 0) revert InvalidTileMask();
        if (amount == 0) revert ZeroAmount();
        if (amount < MIN_BET_PER_TILE) revert BetBelowMinimum();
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
        uint32 prevMask = uint32(ab >> 64);
        uint256 prevEpoch = uint64(ab);
        if (prevMask != 0 && prevEpoch == epoch) revert AlreadyBetInEpoch();
        uint256 standingBit = ab & AB_HAS_STANDING;
        if (standingBit != 0 && _hasStandingOrderAtEpoch(player, epoch)) revert AlreadyBetInEpoch();

        if (prevMask != 0 && prevEpoch < epoch && (ab & AB_CLAIMED_BOTH) != AB_CLAIMED_BOTH) {
            _autoSettleActiveBet(player, true, false);
        }

        unchecked {
            totalCost = _popcount25(tileMask) * amount;
        }
        if (totalCost > MAX_TILE_POOL) revert AmountOverflow();

        EpochPacked storage ep = _epochs[epoch];
        _checkedAddEpochStake(ep, totalCost);
        ep.hasManualBet = true;

        _activeBets[player] =
            uint256(uint64(epoch)) |
            (uint256(tileMask) << 64) |
            (uint256(uint128(amount)) << 96) |
            standingBit;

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

    function _autoSettleActiveBet(
        address player,
        bool creditToVault,
        bool markClaimed
    ) private returns (uint256 settled) {
        uint256 ab = _activeBets[player];
        uint32 mask = uint32(ab >> 64);
        if (mask == 0 || (ab & AB_CLAIMED_BOTH) == AB_CLAIMED_BOTH) return 0;
        uint256 epNum = uint64(ab);
        if (epNum >= uint48(_clockWord)) return 0;
        EpochPacked storage ep = _epochs[epNum];
        if (!ep.resolved) return 0;

        (uint256 winAmt, uint256 nearMissAmt) = _computePayoutForMask(
            ep,
            mask,
            uint128(ab >> 96),
            (ab & AB_WIN_CLAIMED) == 0,
            (ab & AB_NM_CLAIMED) == 0
        );
        if (markClaimed) {
            _activeBets[player] = ab | AB_CLAIMED_BOTH;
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
            if (rolloverSettleCap == 0) revert StandingOrderAlreadyActive();
            if (uint40(prev) > cur || _isSoloStandingEpoch(_epochs[cur])) {
                _cancelStandingOrder(false);
                prev = _standingOrders[msg.sender];
            } else {
                revert StandingOrderAlreadyActive();
            }
        }
        if (uint32(prev >> 120) != 0) {
            uint32 cap = rolloverSettleCap == 0 ? MAX_AUTO_SETTLE_EPOCHS : rolloverSettleCap;
            _settleStandingOrderRange(msg.sender, cap, false, true);
            if (uint32(_standingOrders[msg.sender] >> 120) != 0) revert UnsettledStandingOrder();
        }
    }

    function _placeStandingOrderInternal(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amountPerTile,
        uint32 numEpochs,
        uint32 rolloverSettleCap
    ) private nonReentrant {
        _validateBetInputs(tileMask, amountPerTile);
        if (numEpochs < MIN_STANDING_EPOCHS || numEpochs > MAX_STANDING_EPOCHS) {
            revert InvalidStandingEpochs();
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
            if (uint32(ab >> 64) != 0 && uint64(ab) == startEpoch) revert AlreadyBetInEpoch();
        }

        _prepareStandingOrderSlot(cur, rolloverSettleCap);

        if (uint256(_runningScheduledTotalPool) + uint256(_totalStandingEscrow) + totalCost > MAX_TILE_POOL) {
            revert AmountOverflow();
        }

        _autoSettleActiveBet(msg.sender, true, true);
        _fundCost(msg.sender, totalCost);

        unchecked {
            _standingOrders[msg.sender] =
                uint256(uint40(startEpoch)) |
                (uint256(uint40(endEpoch)) << 40) |
                (uint256(uint40(startEpoch - 1)) << 80) |
                (uint256(tileMask) << 120) |
                (uint256(uint104(amountPerTile)) << 152);
        }
        _activeBets[msg.sender] |= AB_HAS_STANDING;

        uint256 escrowDelta = totalCost;
        if (startEpoch == cur) {
            _checkedAddEpochStake(_epochs[startEpoch], costPerEpoch);
            _mutateTileWordArray(_runningScheduledTilePools, tileMask, amountPerTile, true, 0);
            unchecked {
                _runningScheduledTotalPool += uint96(costPerEpoch);
                ++_runningScheduledBettors;
                escrowDelta = totalCost - costPerEpoch;
            }
        } else {
            _updateScheduleDelta(startEpoch, tileMask, amountPerTile, costPerEpoch, true, true);
        }
        if (escrowDelta > 0) {
            unchecked {
                _totalStandingEscrow += uint96(escrowDelta);
            }
        }
        unchecked {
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
        uint256 startEp = uint40(so);
        uint256 endEp = uint40(so >> 40);
        uint32 tileMask = uint32(so >> 120);
        uint256 amountPerTile = uint104(so >> 152);
        if (tileMask == 0 || endEp < cur) revert NothingToCancel();

        uint256 costPerEpoch = _popcount25(tileMask) * amountPerTile;
        uint64 cancelledFrom;

        _updateScheduleDelta(endEp + 1, tileMask, amountPerTile, costPerEpoch, false, false);

        unchecked {
            if (startEp > cur) {
                refundedAmount = (endEp - startEp + 1) * costPerEpoch;
                _updateScheduleDelta(startEp, tileMask, amountPerTile, costPerEpoch, true, false);
                _totalStandingEscrow -= uint96(refundedAmount);
                cancelledFrom = uint64(startEp);
                _clearStandingOrder(msg.sender);
            } else if (_isSoloStandingEpoch(_epochs[cur])) {
                uint256 futureRefund = (endEp - cur) * costPerEpoch;
                refundedAmount = costPerEpoch + futureRefund;

                _mutateTileWordArray(_runningScheduledTilePools, tileMask, amountPerTile, false, 0);
                _runningScheduledTotalPool -= uint96(costPerEpoch);
                _runningScheduledBettors -= 1;

                EpochPacked storage ep = _epochs[cur];
                ep.totalPool = 0;
                ep.uniqueBettors = 0;
                ep.lastBetBlock = 0;

                if (futureRefund > 0) {
                    _totalStandingEscrow -= uint96(futureRefund);
                }
                cancelledFrom = uint64(cur);

                if (startEp == cur || uint40(so >> 80) >= cur - 1) {
                    _clearStandingOrder(msg.sender);
                } else {
                    _standingOrders[msg.sender] = (so & SO_END_CLEAR) | (uint256(uint40(cur - 1)) << 40);
                }
            } else {
                if (endEp == cur) revert NothingToCancel();
                refundedAmount = (endEp - cur) * costPerEpoch;
                _updateScheduleDelta(cur + 1, tileMask, amountPerTile, costPerEpoch, false, true);
                _totalStandingEscrow -= uint96(refundedAmount);
                _standingOrders[msg.sender] = (so & SO_END_CLEAR) | (uint256(uint40(cur)) << 40);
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
        (totalSettled, epochsSettled) = _settleStandingOrderRange(msg.sender, maxEpochsToSettle, false, true);
        if (epochsSettled == 0) revert NothingToClaim();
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
        if (cur <= 1) return (0, 0);

        uint256 endEp = uint40(so >> 40);
        uint256 fromEpoch;
        uint256 limitEpoch;
        unchecked {
            fromEpoch = uint256(uint40(so >> 80)) + 1;
            limitEpoch = endEp < cur - 1 ? endEp : cur - 1;
        }
        if (fromEpoch > limitEpoch) {
            if (endEp < cur) {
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
                totalSettled += _settleStandingOrderEpoch(user, e, mask, uint104(so >> 152));
            }
        }

        if (toEpoch >= endEp && endEp < cur) {
            _clearStandingOrder(user);
        } else {
            _standingOrders[user] = (so & SO_SETTLED_CLEAR) | (uint256(uint40(toEpoch)) << 80);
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
        _activeBets[user] &= ~AB_HAS_STANDING;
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
        if (isAddBucket) {
            (uint96 t, uint16 m, uint16 b) = _applyScheduleBucket(
                isAddingEntry,
                uint96(d),
                uint16(d >> 192),
                uint16(d >> 224),
                uint96(costPerEpoch),
                maskOut
            );
            _epochScheduleDeltas[epoch] = (d & DELTA_ADD_CLEAR) | uint256(t) | (uint256(m) << 192) | (uint256(b) << 224);
        } else {
            (uint96 t, uint16 m, uint16 b) = _applyScheduleBucket(
                isAddingEntry,
                uint96(d >> 96),
                uint16(d >> 208),
                uint16(d >> 240),
                uint96(costPerEpoch),
                maskOut
            );
            _epochScheduleDeltas[epoch] =
                (d & DELTA_SUB_CLEAR) |
                (uint256(t) << 96) |
                (uint256(m) << 208) |
                (uint256(b) << 240);
        }
    }

    // -------------------------------------------------------------------------
    // Block-Anchored 1-Tx Resolution + EIP-2935 + Emergency Commit-Reveal Fallback
    // -------------------------------------------------------------------------

    function _closeEmptyEpoch(uint256 epoch, EpochPacked storage ep) private returns (uint256) {
        ep.resolved = true;
        emit EpochResolved(epoch, 0, 0, 0, 0, 0, false, false, 0, 0);
        return _advanceEpoch();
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

    function recommitResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();
        _assertRevealWindowExpired(ep.revealBlock);

        _commitRevealBlock(epoch, ep);
    }

    function revealResolve(uint256 epoch) external {
        EpochPacked storage ep = _assertCurrentEpoch(epoch);
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();

        _resolveFundedExpiredEpoch(epoch, ep, msg.sender);
    }

    function _resolveFundedExpiredEpoch(
        uint256 epoch,
        EpochPacked storage ep,
        address revealer
    ) private returns (uint256) {
        uint256 targetBlock;
        unchecked {
            targetBlock = ep.resolveCommitted
                ? uint256(ep.revealBlock)
                : uint256(uint48(_clockWord >> 144)) + REVEAL_DELAY_BLOCKS;
        }
        if (block.number <= targetBlock) revert RevealBlockNotReached();

        bytes32 rHash = _readHistoricalBlockHash(targetBlock);
        if (rHash == bytes32(0)) revert RevealWindowExpired();

        uint256 freshPool = ep.totalPool;
        uint256 randSeed = uint256(keccak256(abi.encode(rHash, epoch, freshPool, address(this))));
        unchecked {
            ep.winningTile = uint8((randSeed % GRID_SIZE) + 1);
        }
        ep.resolved = true;

        _settleEpochPools(epoch, ep, freshPool, randSeed, revealer);
        return _advanceEpoch();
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
        uint256 freshPool,
        uint256 randSeed,
        address revealer
    ) private {
        uint256 baseRewardPool = freshPool;
        {
            uint256 surgeAccrual = _bps(freshPool, SURGE_JACKPOT_BPS);
            uint256 grandAccrual = _bps(freshPool, GRAND_JACKPOT_BPS);
            uint256 resolverTotal = _accrueResolverRewards(epoch, ep.resolveCommitted, freshPool, revealer);
            _surgeJackpotPool = _addUint128(_surgeJackpotPool, surgeAccrual);
            _grandJackpotPool = _addUint128(_grandJackpotPool, grandAccrual);
            unchecked {
                baseRewardPool -= surgeAccrual + grandAccrual + resolverTotal;
            }
        }

        bool hasSched = _runningScheduledTotalPool != 0;
        uint256 treasuryAccrual = _bps(freshPool, TREASURY_BPS);
        bool hasNearMiss = false;
        {
            uint256 xpAccrual = _bps(freshPool, XP_MERKLE_BPS);
            uint256 nearMissAccrual = _bps(freshPool, NEAR_MISS_BPS);
            unchecked {
                baseRewardPool -= xpAccrual + treasuryAccrual + nearMissAccrual;
            }
            uint256 nearMissStake = _sumAdjacentTileStake(epoch, ep.winningTile, hasSched);
            if (nearMissStake > 0) {
                ep.nearMissPool = uint128(nearMissAccrual);
                ep.nearMissTotalStake = uint112(nearMissStake);
                hasNearMiss = true;
            } else {
                unchecked {
                    xpAccrual += nearMissAccrual;
                }
            }
            _xpMerklePool = _addUint128(_xpMerklePool, xpAccrual);
        }
        _pendingTreasuryFee = _addUint128(_pendingTreasuryFee, treasuryAccrual);

        bool jackpotEligible = ep.uniqueBettors >= MIN_JACKPOT_UNIQUE_BETTORS;
        if (jackpotEligible) {
            unchecked {
                if (surgeActiveRounds < type(uint32).max) ++surgeActiveRounds;
                if (grandActiveRounds < type(uint32).max) ++grandActiveRounds;
            }
        }

        {
            uint256 winTilePool = _activeTilePoolAt(epoch, ep.winningTile, hasSched);
            if (winTilePool == 0) {
                uint256 toSurge = _bps(baseRewardPool, MISSED_TILE_SURGE_BPS);
                uint256 toGrand;
                unchecked {
                    toGrand = baseRewardPool - toSurge;
                }
                _surgeJackpotPool = _addUint128(_surgeJackpotPool, toSurge);
                _grandJackpotPool = _addUint128(_grandJackpotPool, toGrand);
                _emitEpochResolved(epoch, freshPool, treasuryAccrual, hasNearMiss, false);
                return;
            }
            ep.winningTilePool = uint112(winTilePool);
        }

        uint256 jackpotBonus = 0;
        if (jackpotEligible) {
            jackpotBonus =
                _tryClaimJackpot(epoch, ep, freshPool, randSeed, false) +
                _tryClaimJackpot(epoch, ep, freshPool, randSeed, true);
        }

        ep.rewardPool = _checkedUint128(baseRewardPool + jackpotBonus);
        _emitEpochResolved(epoch, freshPool, treasuryAccrual, hasNearMiss, true);
    }

    function _emitEpochResolved(
        uint256 epoch,
        uint256 freshPool,
        uint256 treasuryAccrual,
        bool hasNearMiss,
        bool hasWinner
    ) private {
        EpochPacked storage ep = _epochs[epoch];
        uint256 rewardOut;
        uint256 winTilePoolOut;
        if (hasWinner) {
            rewardOut = ep.rewardPool;
            winTilePoolOut = ep.winningTilePool;
        }
        uint256 nearMissPoolOut;
        uint256 nearMissStakeOut;
        if (hasNearMiss) {
            nearMissPoolOut = ep.nearMissPool;
            nearMissStakeOut = ep.nearMissTotalStake;
        }
        emit EpochResolved(
            epoch,
            ep.winningTile,
            freshPool,
            rewardOut,
            nearMissPoolOut,
            treasuryAccrual,
            ep.isSurgeJackpot,
            ep.isGrandJackpot,
            nearMissStakeOut,
            winTilePoolOut
        );
    }

    function _tryClaimJackpot(
        uint256 epoch,
        EpochPacked storage ep,
        uint256 freshPool,
        uint256 randSeed,
        bool isGrand
    ) private returns (uint256 amt) {
        amt = isGrand ? _grandJackpotPool : _surgeJackpotPool;
        if (amt == 0) return 0;

        uint256 targetVolume = isGrand ? TARGET_GRAND_VOLUME : TARGET_SURGE_VOLUME;
        uint256 evFloorDenom;
        unchecked {
            // amt <= uint128.max, so amt * 60 cannot overflow uint256.
            // Ensures E[jackpot payout] <= freshPool / 60 (1.6667%) at any pool size -> strictly <100% Sybil RTP.
            evFloorDenom = amt * JACKPOT_EV_FLOOR_MULTIPLIER;
        }
        uint256 effectiveDenom = evFloorDenom > targetVolume ? evFloorDenom : targetVolume;
        bytes32 domain = isGrand ? bytes32("GRAND") : bytes32("SURGE");
        if ((uint256(keccak256(abi.encode(randSeed, domain))) % effectiveDenom) >= freshPool) return 0;

        if (isGrand) {
            grandActiveRounds = 0;
            grandWindowStart = uint64(block.timestamp);
            _grandJackpotPool = 0;
            ep.isGrandJackpot = true;
        } else {
            surgeActiveRounds = 0;
            surgeWindowStart = uint64(block.timestamp);
            _surgeJackpotPool = 0;
            ep.isSurgeJackpot = true;
        }
        emit JackpotWon(epoch, isGrand, amt, ep.winningTile);
    }

    function _sumAdjacentTileStake(uint256 epoch, uint8 winTile, bool hasSched) private view returns (uint256 sumStake) {
        unchecked {
            uint256 idx = uint256(winTile) - 1;
            uint256 row = idx / GRID_SIDE;
            uint256 col = idx % GRID_SIDE;
            if (row > 0) sumStake += _activeTilePoolAt(epoch, winTile - GRID_SIDE, hasSched);
            if (row + 1 < GRID_SIDE) sumStake += _activeTilePoolAt(epoch, winTile + GRID_SIDE, hasSched);
            if (col > 0) sumStake += _activeTilePoolAt(epoch, winTile - 1, hasSched);
            if (col + 1 < GRID_SIDE) sumStake += _activeTilePoolAt(epoch, winTile + 1, hasSched);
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

    function _advanceEpoch() private returns (uint256 nextEpNum) {
        uint256 clk = _clockWord;
        unchecked {
            nextEpNum = uint256(uint48(clk)) + 1;
        }
        if (nextEpNum >= type(uint32).max) revert AmountOverflow();
        _writeClockWindow(clk, nextEpNum);

        uint256 d = _epochScheduleDeltas[nextEpNum];
        uint256 addMask = uint16(d >> 192);
        uint256 subMask = uint16(d >> 208);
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
                _runningScheduledTotalPool = uint96(
                    uint256(_runningScheduledTotalPool) + uint256(uint96(d)) - uint256(uint96(d >> 96))
                );
                _runningScheduledBettors = uint32(
                    uint256(_runningScheduledBettors) + uint256(uint16(d >> 224)) - uint256(uint16(d >> 240))
                );
            }
            // Zero single consumed delta-header slot for EIP-3529 refund without using `delete`.
            _epochScheduleDeltas[nextEpNum] = 0;
        }

        uint96 schedPool = _runningScheduledTotalPool;
        if (schedPool > 0) {
            unchecked {
                _totalStandingEscrow -= schedPool;
            }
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
        uint256 abEpoch = uint64(ab);
        uint256 so = (ab & AB_HAS_STANDING) != 0 ? _standingOrders[user] : 0;
        uint256 cur = uint48(_clockWord);
        bool activeSettled = false;
        uint256 maxStandingEpoch = 0;

        for (uint256 i = 0; i < claimEpochs.length; ) {
            uint256 epoch = claimEpochs[i];
            if (!activeSettled && abEpoch == epoch) {
                activeSettled = true;
                totalClaimed += _autoSettleActiveBet(user, false, true);
            } else if (
                uint32(so >> 120) != 0 &&
                epoch < cur &&
                epoch >= uint40(so) &&
                epoch <= uint40(so >> 40) &&
                epoch > uint40(so >> 80) &&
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
        if (_seasonMerkleRoots[week] != bytes32(0)) revert SeasonAlreadyPublished();
        if (budgetAllocated == 0 || budgetAllocated > uint256(_xpMerklePool)) revert InsufficientXpPool();

        unchecked {
            _xpMerklePool -= uint128(budgetAllocated);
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
        if (seasonWeekClaimed[week][msg.sender]) revert SeasonAlreadyClaimed();
        if (amount == 0) revert ZeroAmount();
        if (amount > seasonRemainingBudget[week]) revert SeasonBudgetExceeded();

        bytes32 leaf = keccak256(
            abi.encodePacked(keccak256(abi.encode(block.chainid, address(this), week, msg.sender, amount)))
        );
        if (!MerkleProof.verifyCalldata(proof, root, leaf)) revert InvalidMerkleProof();

        seasonWeekClaimed[week][msg.sender] = true;
        unchecked {
            seasonRemainingBudget[week] -= amount;
        }
        if (toVault) {
            vaultBalance[msg.sender] += amount;
        } else {
            _safeSend(msg.sender, amount);
        }
        emit SeasonRewardClaimed(week, msg.sender, amount);
    }

    function recycleExpiredSeasonBudget(uint256 week) external onlyOwner {
        if (_seasonMerkleRoots[week] == bytes32(0)) revert SeasonNotPublished();
        unchecked {
            if (block.timestamp < uint256(_seasonPublishedAt[week]) + SEASON_RECYCLE_DELAY) {
                revert SeasonRecycleTooEarly();
            }
        }
        uint256 remaining = seasonRemainingBudget[week];
        if (remaining == 0) revert NothingToClaim();
        uint128 nextXpPool = _addUint128(_xpMerklePool, remaining);
        seasonRemainingBudget[week] = 0;
        _xpMerklePool = nextXpPool;
        emit SeasonBudgetRecycled(week, remaining);
    }

    // -------------------------------------------------------------------------
    // Timelocked Admin Settings
    // -------------------------------------------------------------------------

    function _assertHasPending(uint64 eta) private pure {
        if (eta == 0) revert NoPendingChange();
    }

    function _assertTimelock(uint64 eta) private view {
        _assertHasPending(eta);
        if (block.timestamp < eta) revert TimelockNotReached();
    }

    function queueEpochDuration(uint256 newDuration) external onlyOwner {
        if (newDuration < MIN_EPOCH_DURATION || newDuration > MAX_EPOCH_DURATION) {
            revert InvalidEpochDuration();
        }
        uint64 eta;
        unchecked {
            eta = uint64(block.timestamp + EPOCH_DURATION_TIMELOCK);
        }
        _pendingEpochDuration = uint32(newDuration);
        pendingEpochDurationEta = eta;
        emit EpochDurationQueued(newDuration, eta);
    }

    function applyEpochDuration() external onlyOwner {
        _assertTimelock(pendingEpochDurationEta);
        uint32 nextDuration = _pendingEpochDuration;
        _clockWord = (_clockWord & CLOCK_DURATION_CLEAR) | (uint256(nextDuration) << 224);
        _pendingEpochDuration = 0;
        pendingEpochDurationEta = 0;
        emit EpochDurationUpdated(nextDuration);
    }

    function cancelEpochDuration() external onlyOwner {
        _assertHasPending(pendingEpochDurationEta);
        _pendingEpochDuration = 0;
        pendingEpochDurationEta = 0;
        emit EpochDurationCancelled();
    }

    function queueEpochBlocks(uint256 newBlocks) external onlyOwner {
        if (newBlocks < MIN_EPOCH_BLOCKS || newBlocks > MAX_EPOCH_BLOCKS) {
            revert InvalidEpochBlocks();
        }
        uint64 eta;
        unchecked {
            eta = uint64(block.timestamp + EPOCH_DURATION_TIMELOCK);
        }
        _pendingEpochBlocks = uint32(newBlocks);
        pendingEpochBlocksEta = eta;
        emit EpochBlocksQueued(newBlocks, eta);
    }

    function applyEpochBlocks() external onlyOwner {
        _assertTimelock(pendingEpochBlocksEta);
        uint32 nextBlocks = _pendingEpochBlocks;
        _clockWord = (_clockWord & CLOCK_BLOCKS_CLEAR) | (uint256(nextBlocks) << 192);
        _pendingEpochBlocks = 0;
        pendingEpochBlocksEta = 0;
        emit EpochBlocksUpdated(nextBlocks);
    }

    function cancelEpochBlocks() external onlyOwner {
        _assertHasPending(pendingEpochBlocksEta);
        _pendingEpochBlocks = 0;
        pendingEpochBlocksEta = 0;
        emit EpochBlocksCancelled();
    }

    function queueTreasuryRecipient(address newRecipient) external onlyOwner {
        if (newRecipient == address(0)) revert InvalidTreasuryRecipient();
        uint64 eta;
        unchecked {
            eta = uint64(block.timestamp + TREASURY_TIMELOCK);
        }
        _pendingTreasuryRecipient = newRecipient;
        _treasuryRecipientEta = eta;
        emit TreasuryRecipientQueued(newRecipient, eta);
    }

    function applyTreasuryRecipient() external onlyOwner {
        _assertTimelock(_treasuryRecipientEta);
        address nextRecipient = _pendingTreasuryRecipient;
        treasuryRecipient = nextRecipient;
        _pendingTreasuryRecipient = address(0);
        _treasuryRecipientEta = 0;
        emit TreasuryRecipientUpdated(nextRecipient);
    }

    function cancelTreasuryRecipient() external onlyOwner {
        _assertHasPending(_treasuryRecipientEta);
        _pendingTreasuryRecipient = address(0);
        _treasuryRecipientEta = 0;
        emit TreasuryRecipientCancelled();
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
        uint256 clk = _clockWord;
        uint256 cur = uint48(clk);
        snap[0] = cur;
        snap[1] = uint48(clk >> 48);
        snap[2] = uint48(clk >> 96);
        snap[3] = uint48(clk >> 144);
        snap[4] = uint32(clk >> 224);
        snap[5] = _pendingEpochDuration;
        snap[6] = pendingEpochDurationEta;
        snap[7] = uint32(clk >> 192);
        snap[8] = _pendingEpochBlocks;
        snap[9] = pendingEpochBlocksEta;
        snap[10] = _surgeJackpotPool;
        snap[11] = _grandJackpotPool;
        snap[12] = surgeWindowStart;
        snap[13] = grandWindowStart;
        snap[14] = surgeActiveRounds;
        snap[15] = grandActiveRounds;

        EpochPacked storage ep = _epochs[cur];
        snap[16] = ep.totalPool;
        snap[17] = ep.uniqueBettors;
        snap[18] = ep.lastBetBlock;
        snap[19] = ep.revealBlock;
        uint256 flags;
        if (ep.resolveCommitted) flags |= 1;
        if (ep.resolved) flags |= 2;
        if (_isSoloStandingEpoch(ep)) flags |= 4;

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
        snap[25] = _totalStandingEscrow;

        bool hasSched = _runningScheduledTotalPool != 0;
        unchecked {
            for (uint256 i = 0; i < GRID_SIZE; ++i) {
                snap[26 + i] = _activeTilePoolAt(cur, i + 1, hasSched);
            }
        }
    }

    function getTileData(uint256 epoch) external view returns (uint256[] memory pools, uint256[] memory userCounts) {
        pools = new uint256[](GRID_SIZE);
        userCounts = new uint256[](GRID_SIZE);
        if (epoch == uint48(_clockWord)) {
            bool hasSched = _runningScheduledTotalPool != 0;
            unchecked {
                for (uint256 i = 0; i < GRID_SIZE; ++i) {
                    pools[i] = _activeTilePoolAt(epoch, i + 1, hasSched);
                }
            }
        } else {
            EpochPacked storage ep = _epochs[epoch];
            uint8 winTile = ep.winningTile;
            if (ep.resolved && winTile != 0) {
                unchecked {
                    pools[uint256(winTile) - 1] = ep.winningTilePool;
                }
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
        if (tileId == 0 || tileId > GRID_SIZE) return 0;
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
        uint32 abMask = uint32(ab >> 64);
        uint256 so = (ab & AB_HAS_STANDING) != 0 ? _standingOrders[user] : 0;
        uint32 soMask = uint32(so >> 120);

        for (uint256 i = 0; i < checkEpochs.length; ) {
            uint256 ep = checkEpochs[i];
            if (abMask != 0 && ep == uint64(ab)) {
                if (!seenActive) {
                    seenActive = true;
                    (uint256 w, uint256 nm) = _computePayoutForMask(
                        _epochs[ep],
                        abMask,
                        uint128(ab >> 96),
                        (ab & AB_WIN_CLAIMED) == 0,
                        (ab & AB_NM_CLAIMED) == 0
                    );
                    unchecked {
                        totalWin += w;
                        totalNearMiss += nm;
                    }
                }
            } else if (soMask != 0 && ep >= uint40(so) && ep <= uint40(so >> 40) && ep > uint40(so >> 80)) {
                unchecked {
                    uint256 offset = ep - uint256(uint40(so));
                    uint256 bit = uint256(1) << (offset & 255);
                    if ((seenStanding[offset >> 8] & bit) == 0) {
                        seenStanding[offset >> 8] |= bit;
                        (uint256 w, uint256 nm) = _computePayoutForMask(
                            _epochs[ep],
                            soMask,
                            uint104(so >> 152),
                            true,
                            true
                        );
                        totalWin += w;
                        totalNearMiss += nm;
                    }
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
            uint32 abMask = uint32(ab >> 64);
            if (abMask != 0 && uint64(ab) < cur) {
                (activeBetWin, activeBetNearMiss) = _computePayoutForMask(
                    _epochs[uint64(ab)],
                    abMask,
                    uint128(ab >> 96),
                    (ab & AB_WIN_CLAIMED) == 0,
                    (ab & AB_NM_CLAIMED) == 0
                );
            }
        }
        if ((ab & AB_HAS_STANDING) != 0 && cur > 1) {
            uint256 so = _standingOrders[user];
            if (uint32(so >> 120) != 0) {
                unchecked {
                    uint256 fromEpoch = uint256(uint40(so >> 80)) + 1;
                    uint256 limitEpoch = uint40(so >> 40);
                    if (limitEpoch > cur - 1) limitEpoch = cur - 1;
                    if (fromEpoch <= limitEpoch) {
                        unsettledStandingEpochs = uint32(limitEpoch - fromEpoch + 1);
                        uint256 scanEnd = fromEpoch + MAX_STANDING_EPOCHS - 1;
                        if (scanEnd > limitEpoch) scanEnd = limitEpoch;
                        for (uint256 e = fromEpoch; e <= scanEnd; ++e) {
                            (uint256 w, uint256 nm) = _computePayoutForMask(
                                _epochs[e],
                                uint32(so >> 120),
                                uint104(so >> 152),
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
}
