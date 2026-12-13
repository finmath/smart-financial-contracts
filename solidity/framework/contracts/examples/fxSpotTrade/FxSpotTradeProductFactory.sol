// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.24;

import {ERC20PvPSettlementRouter, IERC20RouterToken} from "@finmath.net/fx-spot-trade/contracts/ERC20PvPSettlementRouter.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {AbstractProductFactory} from "../../smartProductFramework/productFactories/AbstractProductFactory.sol";
import {IBilateralProductFactory} from "../../smartProductFramework/productFactories/IBilateralProductFactory.sol";
import {ProductDeploymentParams} from "../../smartProductFramework/productFactories/ProductDeploymentTypes.sol";
import {FxSpotTradeProduct} from "./FxSpotTradeProduct.sol";

/// @notice Deploys and registers FX products with one shared ERC-20 settlement router.
contract FxSpotTradeProductFactory is AbstractProductFactory, IBilateralProductFactory {
    /// @dev The static tuple encoded in the deployment payload for an FX instance.
    struct FxDeployment {
        IERC20RouterToken baseToken;
        IERC20RouterToken quoteToken;
        address otherParticipant;
    }

    ERC20PvPSettlementRouter public immutable settlementRouter;

    constructor(address productRegistry_) AbstractProductFactory(productRegistry_) {
        settlementRouter = new ERC20PvPSettlementRouter(address(this));
    }

    function supportsInterface(bytes4 interfaceId) public view override(AbstractProductFactory, IERC165) returns (bool) {
        return interfaceId == type(IBilateralProductFactory).interfaceId || super.supportsInterface(interfaceId);
    }

    /// @inheritdoc IBilateralProductFactory
    function deploymentCounterparty(bytes calldata productPayload) external pure override returns (address) {
        return abi.decode(productPayload, (FxDeployment)).otherParticipant;
    }

    function productTermsTemplateResourceType() external pure override returns (bytes32) {
        return keccak256("SPF:FX_SPOT_TRADE:PRODUCT_TERMS_TEMPLATE:V1");
    }

    function isAcceptedIndicationCategory(bytes32) external pure override returns (bool) {
        return false;
    }

    /// @dev productPayload = abi.encode(baseToken, quoteToken, otherParticipant).
    function _deployProduct(ProductDeploymentParams calldata params) internal override returns (address product) {
        FxDeployment memory fx = abi.decode(params.productPayload, (FxDeployment));
        product = address(new FxSpotTradeProduct(params.common, fx.baseToken, fx.quoteToken, fx.otherParticipant, settlementRouter));
        settlementRouter.registerTrade(product);
    }
}
