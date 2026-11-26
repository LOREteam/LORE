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
 * @notice 5x5 mining grid with V11 Variant B economics:
 *   - 94.00% Winners (+100% rollover)
 *   -  1.50% Surge Jackpot (~2h uniform window + pity guarantee)
 *   -  1.50% Grand Jackpot (~3d uniform window + pity guarantee)
 *   -  1.00% Treasury
 *   -  0.05% Resolver (0.02% commit + 0.03% reveal)
 *   -  0.95% Near-Miss (orthogonal adjacent tiles, falls back to XP Merkle pool when empty)
 *   -  1.00% Season XP Merkle Pool (weekly claims)
 *   -  0.00% Burn
 *   - 2-step Commit-Reveal blockhash(+2) RNG + unified claimAll + 1-tx Reinvest.
 */
contract LineaOreV11 is Ownable2Step, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    IERC20 public immutable lineaToken;

    uint256 public constant GRID_SIZE = 25;
    uint256 public constant GRID_SIDE = 5;
    uint32 public constant FULL_GRID_MASK = uint32((1 << 25) - 1);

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

    struct Epoch {
        uint256 totalPool;
        uint256 rewardPool;
        uint256 nearMissPool;
        uint256 nearMissTotalStake;
        uint64 revealBlock;
        uint8 winningTile;
        bool resolveCommitted;
        bool resolved;
        bool isSurgeJackpot;
        bool isGrandJackpot;
        address committer;
    }

    uint256 public currentEpoch;
    uint256 public epochDuration;
    uint64 public epochStartTime;
    uint64 public epochEndTime;

    uint64 public surgeWindowStart;
    uint64 public grandWindowStart;

    uint256 public rolloverPool;
    uint256 public surgeJackpotPool;
    uint256 public grandJackpotPool;
    uint256 public pendingTreasuryFee;
    uint256 public xpMerklePool;

    address public treasuryRecipient;
    address public pendingTreasuryRecipient;
    uint64 public treasuryRecipientEta;

    uint256 public pendingEpochDuration;
    uint64 public pendingEpochDurationEta;

    mapping(uint256 => Epoch) public epochs;
    mapping(uint256 => mapping(uint256 => uint256)) public tilePools;
    mapping(uint256 => mapping(uint256 => mapping(address => uint256))) public userTileBets;
    mapping(uint256 => mapping(address => bool)) public rewardClaimed;
    mapping(uint256 => mapping(address => bool)) public nearMissClaimed;
    mapping(address => uint256) public pendingResolverRewards;

    mapping(uint256 => bytes32) public seasonMerkleRoots;
    mapping(uint256 => uint256) public seasonRemainingBudget;
    mapping(uint256 => uint64) public seasonPublishedAt;
    mapping(uint256 => mapping(address => bool)) public seasonWeekClaimed;

    event BetPlaced(address indexed user, uint256 indexed epoch, uint256 indexed tileId, uint256 amount);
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
    error TimerNotEnded();
    error ResolveAlreadyCommitted();
    error ResolveNotCommitted();
    error RevealBlockNotReached();
    error RevealWindowExpired();
    error RevealWindowStillActive();
    error InvalidTile();
    error InvalidTileMask();
    error ZeroAmount();
    error ArraysMismatch();
    error EmptyArray();
    error DuplicateTile();
    error TokenTransferMismatch();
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
    // Betting (Strictly Epoch-Bound)
    // -------------------------------------------------------------------------

    function placeBatchBetsForEpoch(
        uint256 expectedEpoch,
        uint256[] calldata tileIds,
        uint256[] calldata amounts
    ) external nonReentrant {
        uint256 count = tileIds.length;
        if (count == 0) revert EmptyArray();
        if (count != amounts.length) revert ArraysMismatch();

        uint256 epoch = _validateOpenEpochForBet(expectedEpoch);
        uint32 seenMask = 0;
        uint256 totalCost = 0;

        for (uint256 i = 0; i < count; i++) {
            uint256 tileId = tileIds[i];
            uint256 amt = amounts[i];
            if (tileId < 1 || tileId > GRID_SIZE) revert InvalidTile();
            if (amt == 0) revert ZeroAmount();
            uint32 bit = uint32(1) << (tileId - 1);
            if ((seenMask & bit) != 0) revert DuplicateTile();
            seenMask |= bit;
            totalCost += amt;

            tilePools[epoch][tileId] += amt;
            userTileBets[epoch][tileId][msg.sender] += amt;
            emit BetPlaced(msg.sender, epoch, tileId, amt);
        }

        epochs[epoch].totalPool += totalCost;
        _pullTokens(msg.sender, totalCost);
    }

    function placeBatchBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount
    ) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 epoch = _validateOpenEpochForBet(expectedEpoch);
        uint256 totalCost = _applyBitmapBets(msg.sender, epoch, tileMask, amount);
        _pullTokens(msg.sender, totalCost);
    }

    function reinvestBetsBitmapForEpoch(
        uint256 expectedEpoch,
        uint32 tileMask,
        uint256 amount,
        uint256[] calldata claimEpochs
    ) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 claimed = _settleUserClaims(msg.sender, claimEpochs);
        if (claimed == 0) revert NothingToClaim();

        uint256 epoch = _validateOpenEpochForBet(expectedEpoch);
        uint256 totalCost = _applyBitmapBets(msg.sender, epoch, tileMask, amount);

        if (totalCost > claimed) {
            _pullTokens(msg.sender, totalCost - claimed);
        } else if (claimed > totalCost) {
            lineaToken.safeTransfer(msg.sender, claimed - totalCost);
        }

        emit BetsReinvested(msg.sender, epoch, claimed, totalCost);
    }

    function _validateOpenEpochForBet(uint256 expectedEpoch) private view returns (uint256 epoch) {
        epoch = currentEpoch;
        if (expectedEpoch != epoch) revert UnexpectedEpoch();
        if (epochs[epoch].resolveCommitted) revert BettingClosed();
        if (block.timestamp >= epochEndTime) revert EpochEnded();
    }

    function _applyBitmapBets(
        address player,
        uint256 epoch,
        uint32 tileMask,
        uint256 amount
    ) private returns (uint256 totalCost) {
        if (tileMask == 0 || (tileMask & ~FULL_GRID_MASK) != 0) revert InvalidTileMask();
        uint256 count = 0;
        for (uint256 i = 0; i < GRID_SIZE; i++) {
            if ((tileMask & (uint32(1) << i)) != 0) {
                uint256 tileId = i + 1;
                tilePools[epoch][tileId] += amount;
                userTileBets[epoch][tileId][player] += amount;
                emit BetPlaced(player, epoch, tileId, amount);
                count++;
            }
        }
        totalCost = count * amount;
        epochs[epoch].totalPool += totalCost;
    }

    function _pullTokens(address from, uint256 amount) private {
        uint256 beforeBal = lineaToken.balanceOf(address(this));
        lineaToken.safeTransferFrom(from, address(this), amount);
        uint256 afterBal = lineaToken.balanceOf(address(this));
        if (afterBal < beforeBal || afterBal - beforeBal != amount) {
            revert TokenTransferMismatch();
        }
    }

    // -------------------------------------------------------------------------
    // 2-Step Anti-Snipe Commit-Reveal Resolution
    // -------------------------------------------------------------------------

    function commitResolve(uint256 epoch) external nonReentrant {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        Epoch storage ep = epochs[epoch];
        if (ep.resolved) revert ResolveAlreadyCommitted();
        if (ep.resolveCommitted) revert ResolveAlreadyCommitted();
        if (block.timestamp < epochEndTime) revert TimerNotEnded();

        if (ep.totalPool == 0) {
            ep.resolved = true;
            emit EpochResolved(epoch, 0, 0, 0, 0, 0, false, false);
            _advanceEpoch();
            return;
        }

        ep.resolveCommitted = true;
        ep.revealBlock = uint64(block.number + REVEAL_DELAY_BLOCKS);
        ep.committer = msg.sender;
        emit EpochResolveCommitted(epoch, ep.revealBlock, msg.sender);
    }

    function recommitResolve(uint256 epoch) external nonReentrant {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        Epoch storage ep = epochs[epoch];
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();
        if (block.number <= uint256(ep.revealBlock) + BLOCKHASH_WINDOW) {
            revert RevealWindowStillActive();
        }

        ep.revealBlock = uint64(block.number + REVEAL_DELAY_BLOCKS);
        ep.committer = msg.sender;
        emit EpochResolveCommitted(epoch, ep.revealBlock, msg.sender);
    }

    function revealResolve(uint256 epoch) external nonReentrant {
        if (epoch != currentEpoch) revert UnexpectedEpoch();
        Epoch storage ep = epochs[epoch];
        if (!ep.resolveCommitted || ep.resolved) revert ResolveNotCommitted();
        uint256 targetBlock = uint256(ep.revealBlock);
        if (block.number <= targetBlock) revert RevealBlockNotReached();
        if (block.number > targetBlock + BLOCKHASH_WINDOW) revert RevealWindowExpired();

        bytes32 rHash = blockhash(targetBlock);
        if (rHash == bytes32(0)) revert RevealWindowExpired();

        uint256 freshPool = ep.totalPool;
        uint256 randSeed = uint256(
            keccak256(abi.encode(rHash, block.prevrandao, epoch, freshPool, address(this)))
        );
        uint8 winTile = uint8((randSeed % GRID_SIZE) + 1);
        ep.winningTile = winTile;
        ep.resolved = true;

        _settleEpochPools(epoch, randSeed, msg.sender);
        _advanceEpoch();
    }

    function _settleEpochPools(
        uint256 epoch,
        uint256 randSeed,
        address revealer
    ) private {
        Epoch storage ep = epochs[epoch];
        uint256 freshPool = ep.totalPool;
        uint8 winTile = ep.winningTile;
        uint256 baseRewardPool = freshPool;
        {
            uint256 surgeAccrual = Math.mulDiv(freshPool, SURGE_JACKPOT_BPS, BPS_DENOMINATOR);
            uint256 grandAccrual = Math.mulDiv(freshPool, GRAND_JACKPOT_BPS, BPS_DENOMINATOR);
            uint256 commitReward = Math.mulDiv(freshPool, RESOLVER_COMMIT_BPS, BPS_DENOMINATOR);
            uint256 revealReward = Math.mulDiv(freshPool, RESOLVER_REVEAL_BPS, BPS_DENOMINATOR);
            uint256 xpAccrual = Math.mulDiv(freshPool, XP_MERKLE_BPS, BPS_DENOMINATOR);
            surgeJackpotPool += surgeAccrual;
            grandJackpotPool += grandAccrual;
            pendingResolverRewards[ep.committer] += commitReward;
            pendingResolverRewards[revealer] += revealReward;
            xpMerklePool += xpAccrual;
            baseRewardPool -= surgeAccrual + grandAccrual + commitReward + revealReward + xpAccrual;
        }

        uint256 treasuryAccrual = Math.mulDiv(freshPool, TREASURY_BPS, BPS_DENOMINATOR);
        uint256 nearMissAccrual = Math.mulDiv(freshPool, NEAR_MISS_BPS, BPS_DENOMINATOR);
        baseRewardPool -= treasuryAccrual + nearMissAccrual;
        pendingTreasuryFee += treasuryAccrual;

        {
            uint256 nearMissStake = _sumAdjacentTileStake(epoch, winTile);
            if (nearMissStake > 0) {
                ep.nearMissPool = nearMissAccrual;
                ep.nearMissTotalStake = nearMissStake;
            } else {
                xpMerklePool += nearMissAccrual;
            }
        }

        if (tilePools[epoch][winTile] == 0) {
            rolloverPool += baseRewardPool;
            emit EpochResolved(epoch, winTile, freshPool, 0, ep.nearMissPool, treasuryAccrual, false, false);
            return;
        }

        uint256 totalReward = baseRewardPool + rolloverPool + _claimJackpotsForEpoch(epoch, winTile, randSeed, ep);
        rolloverPool = 0;
        ep.rewardPool = totalReward;

        emit EpochResolved(
            epoch,
            winTile,
            freshPool,
            totalReward,
            ep.nearMissPool,
            treasuryAccrual,
            ep.isSurgeJackpot,
            ep.isGrandJackpot
        );
    }

    function _claimJackpotsForEpoch(
        uint256 epoch,
        uint8 winTile,
        uint256 randSeed,
        Epoch storage ep
    ) private returns (uint256 jackpotBonus) {
        if (_rollUniformJackpot(randSeed, "SURGE", surgeWindowStart, SURGE_INTERVAL)) {
            surgeWindowStart = uint64(block.timestamp);
            uint256 surgeAmt = surgeJackpotPool;
            if (surgeAmt > 0) {
                surgeJackpotPool = 0;
                jackpotBonus += surgeAmt;
                ep.isSurgeJackpot = true;
                emit JackpotWon(epoch, false, surgeAmt, winTile);
            }
        }
        if (_rollUniformJackpot(randSeed, "GRAND", grandWindowStart, GRAND_INTERVAL)) {
            grandWindowStart = uint64(block.timestamp);
            uint256 grandAmt = grandJackpotPool;
            if (grandAmt > 0) {
                grandJackpotPool = 0;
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
        uint256 interval
    ) private view returns (bool) {
        uint256 windowEnd = uint256(windowStart) + interval;
        if (block.timestamp >= windowEnd) return true;
        uint256 remainingSeconds = windowEnd - block.timestamp;
        uint256 remainingRounds = Math.ceilDiv(remainingSeconds, epochDuration);
        if (remainingRounds <= 1) return true;
        uint256 roll = uint256(keccak256(abi.encode(randSeed, domain))) % remainingRounds;
        return roll == 0;
    }

    function _sumAdjacentTileStake(uint256 epoch, uint8 winTile) private view returns (uint256 sumStake) {
        uint256 idx = uint256(winTile) - 1;
        uint256 row = idx / GRID_SIDE;
        uint256 col = idx % GRID_SIDE;
        if (row > 0) sumStake += tilePools[epoch][winTile - GRID_SIDE];
        if (row + 1 < GRID_SIDE) sumStake += tilePools[epoch][winTile + GRID_SIDE];
        if (col > 0) sumStake += tilePools[epoch][winTile - 1];
        if (col + 1 < GRID_SIDE) sumStake += tilePools[epoch][winTile + 1];
    }

    function _sumUserAdjacentStake(
        uint256 epoch,
        uint8 winTile,
        address user
    ) private view returns (uint256 sumStake) {
        uint256 idx = uint256(winTile) - 1;
        uint256 row = idx / GRID_SIDE;
        uint256 col = idx % GRID_SIDE;
        if (row > 0) sumStake += userTileBets[epoch][winTile - GRID_SIDE][user];
        if (row + 1 < GRID_SIDE) sumStake += userTileBets[epoch][winTile + GRID_SIDE][user];
        if (col > 0) sumStake += userTileBets[epoch][winTile - 1][user];
        if (col + 1 < GRID_SIDE) sumStake += userTileBets[epoch][winTile + 1][user];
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

    function _settleUserClaims(address user, uint256[] calldata claimEpochs) private returns (uint256 totalClaimed) {
        uint256 len = claimEpochs.length;
        for (uint256 i = 0; i < len; i++) {
            uint256 epoch = claimEpochs[i];
            Epoch storage ep = epochs[epoch];
            if (!ep.resolved || ep.winningTile == 0) continue;

            uint8 winTile = ep.winningTile;
            uint256 winAmt = 0;
            if (!rewardClaimed[epoch][user] && ep.rewardPool > 0) {
                uint256 userWinStake = userTileBets[epoch][winTile][user];
                uint256 tileTotal = tilePools[epoch][winTile];
                if (userWinStake > 0 && tileTotal > 0) {
                    rewardClaimed[epoch][user] = true;
                    winAmt = Math.mulDiv(ep.rewardPool, userWinStake, tileTotal);
                }
            }

            uint256 nearMissAmt = 0;
            if (!nearMissClaimed[epoch][user] && ep.nearMissPool > 0 && ep.nearMissTotalStake > 0) {
                uint256 userAdjStake = _sumUserAdjacentStake(epoch, winTile, user);
                if (userAdjStake > 0) {
                    nearMissClaimed[epoch][user] = true;
                    nearMissAmt = Math.mulDiv(ep.nearMissPool, userAdjStake, ep.nearMissTotalStake);
                }
            }

            if (winAmt > 0 || nearMissAmt > 0) {
                totalClaimed += winAmt + nearMissAmt;
                emit RewardClaimed(user, epoch, winAmt, nearMissAmt);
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
        uint256 amt = pendingTreasuryFee;
        if (amt == 0) revert NothingToFlush();
        pendingTreasuryFee = 0;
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
        if (budgetAllocated == 0 || budgetAllocated > xpMerklePool) revert InsufficientXpPool();

        xpMerklePool -= budgetAllocated;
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
        seasonRemainingBudget[week] = 0;
        xpMerklePool += remaining;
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
        for (uint256 i = 0; i < GRID_SIZE; i++) {
            pools[i] = tilePools[epoch][i + 1];
        }
    }

    function getUserBets(uint256 epoch, address user) external view returns (uint256[] memory bets) {
        bets = new uint256[](GRID_SIZE);
        for (uint256 i = 0; i < GRID_SIZE; i++) {
            bets[i] = userTileBets[epoch][i + 1][user];
        }
    }

    function getClaimableSummary(
        address user,
        uint256[] calldata checkEpochs
    ) external view returns (uint256 totalWin, uint256 totalNearMiss) {
        uint256 len = checkEpochs.length;
        for (uint256 i = 0; i < len; i++) {
            uint256 epoch = checkEpochs[i];
            Epoch storage ep = epochs[epoch];
            if (!ep.resolved || ep.winningTile == 0) continue;
            uint8 winTile = ep.winningTile;

            if (!rewardClaimed[epoch][user] && ep.rewardPool > 0) {
                uint256 uWin = userTileBets[epoch][winTile][user];
                uint256 tileTotal = tilePools[epoch][winTile];
                if (uWin > 0 && tileTotal > 0) {
                    totalWin += Math.mulDiv(ep.rewardPool, uWin, tileTotal);
                }
            }

            if (!nearMissClaimed[epoch][user] && ep.nearMissPool > 0 && ep.nearMissTotalStake > 0) {
                uint256 uAdj = _sumUserAdjacentStake(epoch, winTile, user);
                if (uAdj > 0) {
                    totalNearMiss += Math.mulDiv(ep.nearMissPool, uAdj, ep.nearMissTotalStake);
                }
            }
        }
    }
}
