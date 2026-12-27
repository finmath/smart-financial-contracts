// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @notice Fixed-rate coupons for bonds and swap legs, rounded half-up once per calculation amount.
/// @dev Rates are percentages with `rateScale` decimal places. For example, 41296 at scale 4 is 4.1296%.
///      Day counts are whole calendar days from the unadjusted accrual schedule.
library CouponMath {
    enum DayCount { Actual360, Actual365Fixed, ActualActualICMA }

    /// @dev Unadjusted dates in Unix seconds at UTC midnight. ICMA uses the reference
    ///      period containing the accrual, and its regular number of coupons per year.
    struct AccrualPeriod {
        uint64 startDate;
        uint64 endDate;
        uint64 referenceStartDate;
        uint64 referenceEndDate;
        uint8 couponsPerYear;
    }

    error InvalidAccrualPeriod();
    error InvalidReferencePeriod();

    /// @notice Stable convention identifier used in product schemas and public representations.
    function code(DayCount convention) internal pure returns (string memory) {
        if (convention == DayCount.Actual360) return "ACT/360";
        if (convention == DayCount.Actual365Fixed) return "ACT/365.FIXED";
        return "ICMA_ACT/ACT";
    }

    /// @notice Coupon per unit, rounded half-up to the nearest minor unit after applying the day-count fraction.
    /// @dev ICMA supports regular and short accruals within one regular reference period.
    ///      The scaled denominator and the final amount must fit in uint256.
    function amountPerUnit(uint256 principal, uint256 rate, uint8 rateScale, DayCount convention, AccrualPeriod memory period)
        internal pure returns (uint256)
    {
        if (period.endDate < period.startDate || period.startDate % 1 days != 0 || period.endDate % 1 days != 0) {
            revert InvalidAccrualPeriod();
        }
        uint256 yearDays = _yearDenominator(convention, period);
        uint256 accrualDays = (period.endDate - period.startDate) / 1 days;
        if (accrualDays == 0) return 0;
        uint256 denominator = yearDays * 100 * (uint256(10) ** rateScale);
        // Carry the remainder so full-width principal and rate are valid whenever the result fits.
        uint256 quotient = Math.mulDiv(principal, rate, denominator);
        uint256 remainder = mulmod(principal, rate, denominator);
        uint256 amount = quotient * accrualDays + Math.mulDiv(remainder, accrualDays, denominator);
        // The factor of 100 makes the denominator even. Halving it avoids doubling a full-width remainder.
        if (mulmod(remainder, accrualDays, denominator) >= denominator / 2) ++amount;
        return amount;
    }

    function _yearDenominator(DayCount convention, AccrualPeriod memory period) private pure returns (uint256) {
        if (convention == DayCount.Actual360) return 360;
        if (convention == DayCount.Actual365Fixed) return 365;
        if (period.couponsPerYear == 0 || period.referenceStartDate >= period.referenceEndDate ||
            period.referenceStartDate % 1 days != 0 || period.referenceEndDate % 1 days != 0 ||
            period.startDate < period.referenceStartDate || period.endDate > period.referenceEndDate) {
            revert InvalidReferencePeriod();
        }
        uint256 referenceDays = (period.referenceEndDate - period.referenceStartDate) / 1 days;
        return referenceDays * period.couponsPerYear;
    }
}
