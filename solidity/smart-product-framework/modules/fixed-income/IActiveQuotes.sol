// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

/// @notice Optional ERC-165 capability for reading the active quotes of an indication.
interface IActiveQuotes is IERC165 {
    /// @dev The tuple order is also used by the curve XML renderer.
    struct QuoteView {
        /// @dev Unique within this indication. The symbol ID is keccak256(bytes(symbol)).
        string symbol;
        int256 durationInDays;
        uint256 settlementDate;
        uint256 maturityDate;
        string dayCountConvention;
        /// @dev Annual coupon in basis points (100 bps = 1%).
        uint256 couponRateBps;
        /// @dev Currency in which the nominal bounds are denominated.
        string currency;
        /// @dev Yield in basis points (100 bps = 1%).
        int256 yieldBps;
        /// @dev Percent of nominal with eight decimal places. Par is 10_000_000_000
        ///      (1_000_000 in the fixed-rate bond's four-decimal percentage field).
        uint256 issuePriceE8;
        /// @dev Same percentage-of-nominal units as issuePriceE8.
        uint256 redemptionValueE8;
        /// @dev Inclusive lower bound in 10^-8 currency units. Zero means no lower bound.
        uint256 minNotionalE8;
        /// @dev Inclusive upper bound in 10^-8 currency units. Zero means no upper bound.
        uint256 maxNotionalE8;
    }

    /// @notice Returns active quote symbols and their current indicative terms.
    /// @dev Sources pricing in fractions of nominal must explicitly convert to
    ///      percentages (multiply the E8 fraction by 100) before returning a quote.
    function activeQuotes(bytes32 curveId) external view returns (QuoteView[] memory);
}
