// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

/// @notice Optional ERC-165 capability for detecting republication of a single quote.
interface IQuoteVersion is IERC165 {
    /// @dev The version increases for every publication, including identical terms and
    ///      reactivation. Withdrawal alone preserves the last published version.
    /// @param symbolId keccak256(bytes(symbol)) for the symbol in IActiveQuotes.QuoteView.
    function quoteVersion(bytes32 indicationId, bytes32 symbolId) external view returns (uint256);
}
