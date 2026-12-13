// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.24;

import {ERC20PvPSettlementRouter, IERC20RouterToken} from "@finmath.net/fx-spot-trade/contracts/ERC20PvPSettlementRouter.sol";
import {AbstractProductFactory} from "../../smartProductFramework/productFactories/AbstractProductFactory.sol";
import {ProductDeploymentParams} from "../../smartProductFramework/productFactories/ProductDeploymentTypes.sol";
import {FxSpotTradeProduct} from "./FxSpotTradeProduct.sol";

/// @notice Deploys and registers FX products with one shared ERC-20 settlement router.
contract FxSpotTradeProductFactory is AbstractProductFactory {
    ERC20PvPSettlementRouter public immutable settlementRouter;

    constructor(address productRegistry_) AbstractProductFactory(productRegistry_) {
        settlementRouter = new ERC20PvPSettlementRouter(address(this));
    }

    function productTermsTemplateResourceType() external pure override returns (bytes32) {
        return keccak256("SPF:FX_SPOT_TRADE:PRODUCT_TERMS_TEMPLATE:V1");
    }

    function isAcceptedIndicationCategory(bytes32) external pure override returns (bool) {
        return false;
    }

    /// @dev productPayload = abi.encode(baseToken, quoteToken, otherParticipant).
    function _deployProduct(ProductDeploymentParams calldata params) internal override returns (address product) {
        (IERC20RouterToken base, IERC20RouterToken quote, address otherParticipant) =
            abi.decode(params.productPayload, (IERC20RouterToken, IERC20RouterToken, address));
        product = address(new FxSpotTradeProduct(params.common, base, quote, otherParticipant, settlementRouter));
        settlementRouter.registerTrade(product);
    }
}
