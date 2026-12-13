// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ProductDeploymentParams} from "../../smartProductFramework/productFactories/ProductDeploymentTypes.sol";
import {BondSettlementModules} from "./BondSettlementModules.sol";
import {FixedRateBond} from "./FixedRateBond.sol";

/// @notice Holds the bond's creation bytecode for factories linked to this product version.
library FixedRateBondCreator {
    /// @dev The library call executes CREATE in the calling factory's context.
    function create(ProductDeploymentParams calldata params, BondSettlementModules memory modules) external returns (address) {
        return address(new FixedRateBond(params.common, params.productPayload, modules));
    }
}
