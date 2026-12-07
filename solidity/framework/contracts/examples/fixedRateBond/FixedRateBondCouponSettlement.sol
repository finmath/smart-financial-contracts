// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {InvalidAmount, CouponPaymentWindowClosed} from "./FixedRateBondSpec.sol";
import {IPaymentOracleConfiguration} from "./BondSettlementModules.sol";
import {IDecryptionContractWithKeyGeneration} from "@finmath.net/dvp/contracts/IDecryptionContractWithKeyGeneration.sol";
import {IDecryptionContractInceptionCallback} from "@finmath.net/dvp/contracts/IDecryptionContractInceptionCallback.sol";

/// @notice Settlement state of one contractual coupon claim.
enum CouponPaymentStatus {
    None,
    Pending,
    Paid,
    Failed
}

/// @dev Bond-side evidence for one coupon-payment attempt.
struct CouponSettlement {
    CouponPaymentStatus status;
    uint256 amount;
    bytes32 contextHash;
    bytes32 executionHash;
    bytes32 cancellationHash;
}

/// @notice Requests, records and settles the bond's individual coupon payments.
library FixedRateBondCouponSettlement {
    /// @dev Flips the top bit of the bond-derived ERC-7573 id, separating coupon claims from
    ///      issuance and redemption while retaining the coupon index in the low 96 bits.
    uint256 private constant COUPON_ID_DOMAIN = uint256(1) << 255;

    error CouponNotDue(uint256 index, uint256 paymentDate);
    error CouponAlreadyRequested(uint256 index);
    error UnexpectedPaymentOracle(address expected, address actual);
    error InvalidTransferContext();
    error InvalidKeyMaterial();
    error InvalidKey();
    error InvalidCouponPaymentState(uint256 index, CouponPaymentStatus status);

    event TokenLocked(uint256 indexed id);
    event TokenClaimed(uint256 id, bytes key);
    event TokenReclaimed(uint256 id, bytes key);
    event CouponPaymentRequested(uint256 indexed index, bytes32 indexed requestId, uint256 amount, address indexed payee);
    event CouponPaid(uint256 indexed index, bytes32 indexed requestId);
    event CouponPaymentFailed(uint256 indexed index, bytes32 indexed requestId);

    function requestId(uint256 index) internal view returns (bytes32) {
        return bytes32(((uint256(uint160(address(this))) << 96) ^ COUPON_ID_DOMAIN) | uint96(index + 1));
    }

    /// @dev Verify the payment window and routing before calculating a payable claim.
    function requirePayable(
        CouponSettlement storage settlement,
        uint256 index,
        uint256 paymentDate,
        address paymentContract,
        address payee,
        address expectedGenerationOracle
    ) internal view {
        if (block.timestamp < paymentDate) revert CouponNotDue(index, paymentDate);
        if (block.timestamp >= paymentDate + 1 days) revert CouponPaymentWindowClosed(index);
        if (settlement.status != CouponPaymentStatus.None) revert CouponAlreadyRequested(index);
        address generationOracle = IPaymentOracleConfiguration(paymentContract).oracleOf(payee);
        if (generationOracle != expectedGenerationOracle || generationOracle == address(0)) {
            revert UnexpectedPaymentOracle(expectedGenerationOracle, generationOracle);
        }
    }

    /// @dev Freeze the claim before asking the payment module to generate keys.
    function inceptCouponPayment(
        CouponSettlement storage settlement,
        mapping(uint256 => uint256) storage couponIndexByPaymentId,
        uint256 index,
        uint256 amount,
        address paymentContract,
        address payer,
        address payee,
        bytes calldata transaction
    ) external {
        if (amount == 0 || amount > uint256(type(int256).max)) revert InvalidAmount();
        bytes32 id = requestId(index);
        settlement.status = CouponPaymentStatus.Pending;
        settlement.amount = amount;
        settlement.contextHash = keccak256(abi.encode(uint256(id), transaction));
        couponIndexByPaymentId[uint256(id)] = index + 1;

        emit CouponPaymentRequested(index, id, amount, payee);
        IDecryptionContractWithKeyGeneration(paymentContract).inceptTransfer(
            uint256(id), int256(amount), payer, payee, transaction, IDecryptionContractInceptionCallback(address(this))
        );
    }

    /**
     * @dev The bond authenticates its payment adapter before dispatching this callback. This
     *      function freezes both outcome commitments. The delegatecall executes as the bond,
     *      so Payment scopes both getters to the exact callback address and cannot substitute
     *      a callback-free leg.
     */
    function completeCouponLock(
        CouponSettlement storage settlement,
        uint256 index,
        uint256 id,
        address paymentContract,
        address payer,
        address payee
    ) external {
        if (settlement.status != CouponPaymentStatus.Pending) {
            revert InvalidCouponPaymentState(index, settlement.status);
        }
        if (settlement.executionHash != bytes32(0)) return;

        IDecryptionContractWithKeyGeneration payment =
            IDecryptionContractWithKeyGeneration(paymentContract);
        {
            (
                bool exists,
                int256 amount,
                address from,
                address to,
                bytes memory transaction,
                IDecryptionContractInceptionCallback callback
            ) = payment.getInceptionContext(id);
            if (
                !exists || amount <= 0 || uint256(amount) != settlement.amount || from != payer
                    || to != payee || address(callback) != address(this)
                    || keccak256(abi.encode(id, transaction)) != settlement.contextHash
            ) revert InvalidTransferContext();
        }

        (bool available, , bytes memory hashedSuccess, , bytes memory hashedFailure) =
            payment.getInceptionKeyMaterial(id);
        if (!available || hashedSuccess.length != 32 || hashedFailure.length != 32) {
            revert InvalidKeyMaterial();
        }
        bytes32 executionHash = abi.decode(hashedSuccess, (bytes32));
        bytes32 cancellationHash = abi.decode(hashedFailure, (bytes32));
        if (
            executionHash == bytes32(0) || executionHash == cancellationHash
                || cancellationHash == bytes32(0)
        ) revert InvalidKeyMaterial();

        settlement.executionHash = executionHash;
        settlement.cancellationHash = cancellationHash;
        emit TokenLocked(id);
    }

    /** @dev Consumes the released key against evidence frozen in the bond, not Payment state. */
    function transferCouponWithKey(
        CouponSettlement storage settlement,
        uint256 index,
        uint256 id,
        bytes calldata key
    ) external {
        if (
            settlement.status != CouponPaymentStatus.Pending
                || settlement.executionHash == bytes32(0)
        ) revert InvalidCouponPaymentState(index, settlement.status);

        bytes32 keyHash = sha256(key);
        if (keyHash == settlement.executionHash) {
            settlement.status = CouponPaymentStatus.Paid;
            emit TokenClaimed(id, key);
            emit CouponPaid(index, bytes32(id));
            return;
        }
        if (keyHash == settlement.cancellationHash) {
            settlement.status = CouponPaymentStatus.Failed;
            emit TokenReclaimed(id, key);
            emit CouponPaymentFailed(index, bytes32(id));
            return;
        }
        revert InvalidKey();
    }

}
