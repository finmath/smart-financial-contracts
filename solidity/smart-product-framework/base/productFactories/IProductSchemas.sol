// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

/// @notice Optional factory capability for discovering form metadata.
interface IProductSchemaSource is IERC165 {
    /// @notice Returns the selected IProductSchemas, or the zero address when none is configured.
    function schemaProvider() external view returns (address);
}

/// @notice Descriptors used by clients to render forms and encode their product-specific inputs.
interface IProductSchemas is IERC165 {
    /// @notice Returns the versioned JSON descriptor with ordered ABI inputs for a product deployment.
    function deploymentSchema() external view returns (string memory);

    /// @notice Returns the versioned JSON descriptor with ordered ABI inputs for the request payload.
    function tradeRequestSchema() external view returns (string memory);
}
