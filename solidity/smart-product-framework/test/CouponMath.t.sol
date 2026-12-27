// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CouponMath} from "../modules/fixed-income/CouponMath.sol";

contract CouponMathTest {
    uint64 private constant JANUARY_2024 = 1_704_067_200;
    uint64 private constant JANUARY_2025 = 1_735_689_600;

    function regularPeriod() private pure returns (CouponMath.AccrualPeriod memory) {
        uint64 end = JANUARY_2024 + 182 days;
        return CouponMath.AccrualPeriod(JANUARY_2024, end, JANUARY_2024, end, 2);
    }

    function testIcmaRegularPeriodAndShortFirstPeriod() public pure {
        CouponMath.AccrualPeriod memory period = regularPeriod();
        CouponMath.DayCount convention = CouponMath.DayCount.ActualActualICMA;
        uint256 regular = CouponMath.amountPerUnit(10_001, 41_296, 4, convention, period);
        assert(regular == 207);
        assert(regular * 3 == 621);
        assert(CouponMath.amountPerUnit(30_003, 41_296, 4, convention, period) == 620);
        period.startDate += 91 days;
        assert(CouponMath.amountPerUnit(10_001, 41_296, 4, convention, period) == 103);
    }

    function testHalfUpAcrossDayCounts() public pure {
        CouponMath.AccrualPeriod memory period = regularPeriod();
        period.startDate = period.endDate - 1 days;
        // One day at 1% yields exactly 2.5 minor units on a principal of 250 times the year denominator.
        assertHalfUp(period, CouponMath.DayCount.Actual360, 250 * 360);
        assertHalfUp(period, CouponMath.DayCount.Actual365Fixed, 250 * 365);
        assertHalfUp(period, CouponMath.DayCount.ActualActualICMA, 250 * 182 * 2);
    }

    function assertHalfUp(CouponMath.AccrualPeriod memory period, CouponMath.DayCount convention, uint256 atTie)
        private pure
    {
        assert(CouponMath.amountPerUnit(atTie - 1, 1, 0, convention, period) == 2);
        assert(CouponMath.amountPerUnit(atTie, 1, 0, convention, period) == 3);
        assert(CouponMath.amountPerUnit(atTie + 1, 1, 0, convention, period) == 3);
    }

    function testIcmaShortFirstPeriodInLeapYear() public pure {
        CouponMath.AccrualPeriod memory period = CouponMath.AccrualPeriod(
            JANUARY_2025 - 49 days, JANUARY_2025, JANUARY_2024, JANUARY_2025, 1
        );
        // 310,000 × 49 / 366 = 41,502.73... minor units.
        assert(CouponMath.amountPerUnit(10_000_000, 31_000, 4, CouponMath.DayCount.ActualActualICMA, period) == 41_503);
    }

    function testIcmaShortAccrualEndingBeforeReferenceEnd() public pure {
        CouponMath.AccrualPeriod memory period = regularPeriod();
        period.endDate -= 91 days;
        assert(CouponMath.amountPerUnit(10_001, 41_296, 4, CouponMath.DayCount.ActualActualICMA, period) == 103);
    }

    function testFixedDenominatorsInLeapYear() public pure {
        // 6% of 100,000 minor units, accrued for all 366 actual days.
        CouponMath.AccrualPeriod memory period = CouponMath.AccrualPeriod(JANUARY_2024, JANUARY_2025, 0, 0, 0);
        assert(CouponMath.amountPerUnit(100_000, 60_000, 4, CouponMath.DayCount.Actual360, period) == 6_100);
        assert(CouponMath.amountPerUnit(100_000, 60_000, 4, CouponMath.DayCount.Actual365Fixed, period) == 6_016);
        period.endDate = period.startDate;
        assert(CouponMath.amountPerUnit(100_000, 60_000, 4, CouponMath.DayCount.Actual365Fixed, period) == 0);
    }

    function testFullWidthInputsWhenCouponFits() public pure {
        uint256 maximum = type(uint256).max;
        CouponMath.AccrualPeriod memory period = CouponMath.AccrualPeriod(JANUARY_2024, JANUARY_2024 + 360 days, 0, 0, 0);
        assert(CouponMath.amountPerUnit(maximum, 100, 0, CouponMath.DayCount.Actual360, period) == maximum);
        assert(CouponMath.amountPerUnit(100, maximum, 0, CouponMath.DayCount.Actual360, period) == maximum);
        assert(CouponMath.amountPerUnit(50, maximum, 0, CouponMath.DayCount.Actual360, period) == maximum / 2 + 1);

        // 1% of 90 rounds to 1. Doubling the scaled remainder of 9e76 would overflow uint256.
        period = CouponMath.AccrualPeriod(0, 1 days, 0, 1 days, 1);
        assert(CouponMath.amountPerUnit(90, 1e75, 75, CouponMath.DayCount.ActualActualICMA, period) == 1);
    }

    function testRejectsInvalidAccrualDates() public view {
        CouponMath.AccrualPeriod memory period = regularPeriod();
        period.startDate += 1;
        assertReverts(period, CouponMath.InvalidAccrualPeriod.selector);
        period.startDate = period.endDate + 1 days;
        assertReverts(period, CouponMath.InvalidAccrualPeriod.selector);
    }

    function testRejectsInvalidIcmaReference() public view {
        CouponMath.AccrualPeriod memory period = regularPeriod();
        period.couponsPerYear = 0;
        assertReverts(period, CouponMath.InvalidReferencePeriod.selector);
        period.couponsPerYear = 2;
        period.referenceEndDate += 1;
        assertReverts(period, CouponMath.InvalidReferencePeriod.selector);
        period.referenceEndDate = period.endDate;
        period.referenceStartDate += 1 days;
        assertReverts(period, CouponMath.InvalidReferencePeriod.selector);
        period.referenceStartDate = period.startDate;
        period.referenceEndDate -= 1 days;
        assertReverts(period, CouponMath.InvalidReferencePeriod.selector);
    }

    function assertReverts(CouponMath.AccrualPeriod memory period, bytes4 expected) private view {
        try this.icma(period) {
            revert("expected invalid coupon period");
        } catch (bytes memory errorData) {
            assert(bytes4(errorData) == expected);
        }
    }

    function icma(CouponMath.AccrualPeriod calldata period) external pure returns (uint256) {
        return CouponMath.amountPerUnit(10_001, 41_296, 4, CouponMath.DayCount.ActualActualICMA, period);
    }
}
