// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CouponMath} from "../../smartProductFramework/products/CouponMath.sol";
import {DateTimeLib} from "solady/src/utils/DateTimeLib.sol";

error InvalidAmount();
error InvalidIssuanceDates();
error InvalidCouponPeriod(uint256 index);
error InvalidCouponFrequency(uint8 couponsPerYear);
error CouponPaymentWindowClosed(uint256 index);

/// @notice Issuance rules and fixed conventions of the bilateral fixed-rate bond.
library FixedRateBondSpec {
    uint8 internal constant AMOUNT_SCALE = 2;
    uint8 internal constant RATE_SCALE = 4;
    uint8 internal constant PERCENTAGE_SCALE = 4;
    CouponMath.DayCount internal constant DAY_COUNT = CouponMath.DayCount.ActualActualICMA;

    function couponFrequencies() internal pure returns (uint8[4] memory) {
        return [uint8(1), 2, 4, 12];
    }

    function acceptsFrequency(uint8 frequency) internal pure returns (bool) {
        uint8[4] memory allowed = couponFrequencies();
        for (uint256 i; i < allowed.length; ++i) {
            if (frequency == allowed[i]) return true;
        }
        return false;
    }

    /// @notice Check the proposed economics and coupon schedule at the time of issuance.
    function validate(FixedRateBondDeploymentPayload calldata payload, uint256 timestamp) external pure {
        FixedRateBondTerms calldata terms = payload.terms;
        if (terms.initialAggregateAmount == 0 || terms.specifiedDenomination == 0
            || terms.initialAggregateAmount % terms.specifiedDenomination != 0
            || terms.issuePrice == 0 || terms.finalRedemptionPercentage == 0
            || terms.maturityDate <= timestamp || !DateTimeLib.isSupportedTimestamp(terms.maturityDate)) {
            revert InvalidAmount();
        }
        if (!acceptsFrequency(terms.couponsPerYear)) revert InvalidCouponFrequency(terms.couponsPerYear);
        if (terms.pricingDate == 0 || terms.issueDate == 0 || terms.settlementDate == 0
            || terms.pricingDate % 1 days != 0 || terms.issueDate % 1 days != 0 || terms.settlementDate % 1 days != 0
            || terms.pricingDate > terms.issueDate || terms.issueDate > terms.settlementDate || terms.settlementDate > terms.maturityDate) {
            revert InvalidIssuanceDates();
        }
        _validateCouponPlan(payload.couponPeriods, terms.maturityDate, terms.couponsPerYear, timestamp);
        // Only the first period may be short, so the final coupon is the largest (or the only one).
        CouponPeriod calldata last = payload.couponPeriods[payload.couponPeriods.length - 1];
        uint256 units = terms.initialAggregateAmount / terms.specifiedDenomination;
        if (couponAmountPerUnit(last, terms.specifiedDenomination, terms.interestRate, terms.couponsPerYear)
            > uint256(type(int256).max) / units) revert InvalidAmount();
    }

    function couponAmountPerUnit(CouponPeriod memory period, uint256 denomination, uint256 rate, uint8 frequency)
        internal pure returns (uint256)
    {
        CouponMath.AccrualPeriod memory accrual = CouponMath.AccrualPeriod({
            startDate: period.startDate,
            endDate: period.endDate,
            referenceStartDate: period.referenceStartDate,
            referenceEndDate: period.endDate,
            couponsPerYear: frequency
        });
        return CouponMath.amountPerUnit(denomination, rate, RATE_SCALE, DAY_COUNT, accrual);
    }

    /// @dev Match the reference schedule backwards from maturity. Only the first period may be short.
    function _validateCouponPlan(CouponPeriod[] calldata periods, uint64 maturityDate, uint8 frequency, uint256 timestamp) private pure {
        uint256 count = periods.length;
        if (count == 0) revert InvalidCouponPeriod(0);
        uint256 monthsPerCoupon = 12 / frequency;
        (uint256 year, uint256 month,) = DateTimeLib.timestampToDate(maturityDate);
        // DateTimeLib and Unix timestamps cannot represent a reference period before 1970.
        if (count > ((year - 1970) * 12 + month - 1) / monthsPerCoupon) revert InvalidCouponPeriod(0);

        uint256 referenceStart = DateTimeLib.subMonths(maturityDate, monthsPerCoupon * count);
        for (uint256 i; i < count; ++i) {
            CouponPeriod calldata period = periods[i];
            if (period.startDate % 1 days != 0 || period.endDate % 1 days != 0
                || period.paymentDate % 1 days != 0 || period.referenceStartDate % 1 days != 0) {
                revert InvalidCouponPeriod(i);
            }
            // Issuance must precede the end of the coupon's request window.
            if (timestamp >= uint256(period.paymentDate) + 1 days) revert CouponPaymentWindowClosed(i);
            if (period.endDate <= period.startDate || period.paymentDate < period.endDate) revert InvalidCouponPeriod(i);
            // Anchor each date to maturity so month-end dates do not drift after February.
            uint256 remaining = count - i - 1;
            uint256 end = remaining == 0 ? maturityDate : DateTimeLib.subMonths(maturityDate, monthsPerCoupon * remaining);
            if (period.referenceStartDate != referenceStart || period.endDate != end ||
                period.startDate < referenceStart || (i > 0 && period.startDate != referenceStart)) {
                revert InvalidCouponPeriod(i);
            }
            referenceStart = end;
        }
    }
}

/**
 * @notice A single coupon period.
 * @dev Unadjusted accrual/reference dates and Following payment date, all at UTC midnight.
 *      All four values pack into one storage slot. Only the first period may be short.
 */
struct CouponPeriod {
    uint64 startDate;
    uint64 endDate;
    uint64 paymentDate;
    uint64 referenceStartDate;
}

/// @notice The fixed-size terms of the deployment payload, encoded inline in the ABI.
struct FixedRateBondTerms {
    address buyer;
    uint256 initialAggregateAmount;
    uint256 specifiedDenomination;
    uint64 maturityDate;
    uint256 issuePrice;
    uint256 finalRedemptionPercentage;
    uint256 interestRate;
    uint8 couponsPerYear;
    uint64 pricingDate;
    uint64 issueDate;
    uint64 settlementDate;
}

/// @notice Same flat v6 wire encoding: eleven static terms followed by the coupon-array offset.
struct FixedRateBondDeploymentPayload {
    FixedRateBondTerms terms;
    CouponPeriod[] couponPeriods;
}
