// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

/// @notice Optional factory capability for products created for a single counterparty.
interface IBilateralProductFactory is IERC165 {
    /// @notice The non-provider participant in this deployment. Each fulfilled request must come from this address.
    function deploymentCounterparty(bytes calldata productPayload) external view returns (address);
}
