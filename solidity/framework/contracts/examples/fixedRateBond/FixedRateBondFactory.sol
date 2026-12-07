// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";
import {AbstractProductFactory} from "../../smartProductFramework/productFactories/AbstractProductFactory.sol";
import {IProductSchemas, IProductSchemaSource} from "../../smartProductFramework/productFactories/IProductSchemas.sol";
import {ProductDeploymentParams} from "../../smartProductFramework/productFactories/ProductDeploymentTypes.sol";
import {CouponMath} from "../../smartProductFramework/products/CouponMath.sol";
import {FixedRateBondCreator} from "./FixedRateBondCreator.sol";
import {FixedRateBondSpec} from "./FixedRateBondSpec.sol";
import {BondSettlementModules} from "./BondSettlementModules.sol";

/**
 * @title FixedRateBondFactory
 * @notice Deploys fixed-rate bonds with the designated settlement modules.
 * @author Raphael Prandtl
 */
contract FixedRateBondFactory is AbstractProductFactory, IProductSchemaSource {
    using ERC165Checker for address;

    /// @notice Decimal places of amounts, percentage values and the annual coupon rate.
    uint8 public constant amountScale = FixedRateBondSpec.AMOUNT_SCALE;
    uint8 public constant percentageScale = FixedRateBondSpec.PERCENTAGE_SCALE;
    uint8 public constant rateScale = FixedRateBondSpec.RATE_SCALE;

    /// @notice Required resource type of the product terms template.
    bytes32 internal constant PRODUCT_TERMS_TEMPLATE_RESOURCE_TYPE = keccak256("SPF:FIXED_RATE_BOND:PRODUCT_TERMS_TEMPLATE:V1");

    /// @notice Any provider can offer curve indications for this product type.
    bytes32 public constant acceptedIndicationCategory = keccak256("CURVE");

    /// @notice Payment module used by every bond deployed by this factory.
    address public immutable paymentContract;

    /// @notice Existing ERC-20 asset used by every bond deployed by this factory.
    address public immutable assetToken;

    /// @inheritdoc IProductSchemaSource
    address public immutable override schemaProvider;

    error InvalidModuleContract(address module);
    error InvalidSchemaProvider(address provider);

    /**
     * @param productRegistry_ Product registry authorized to use this factory.
     * @param paymentContract_ Payment module used by the bond.
     * @param assetToken_ ERC-20 asset used for bond settlement.
     * @param schemaProvider_ Immutable form schema provider, or zero to deploy without one.
     */
    constructor(
        address productRegistry_,
        address paymentContract_,
        address assetToken_,
        address schemaProvider_
    ) AbstractProductFactory(productRegistry_) {
        if (paymentContract_.code.length == 0) revert InvalidModuleContract(paymentContract_);
        if (assetToken_.code.length == 0) revert InvalidModuleContract(assetToken_);
        if (schemaProvider_ != address(0) && !schemaProvider_.supportsInterface(type(IProductSchemas).interfaceId)) {
            revert InvalidSchemaProvider(schemaProvider_);
        }

        paymentContract = paymentContract_;
        assetToken = assetToken_;
        schemaProvider = schemaProvider_;
    }

    /// @inheritdoc IERC165
    function supportsInterface(bytes4 interfaceId) public view override(AbstractProductFactory, IERC165) returns (bool) {
        return interfaceId == type(IProductSchemaSource).interfaceId || super.supportsInterface(interfaceId);
    }

    /// @notice Glossary identifier for the day-count convention used to calculate coupons.
    function dayCountConvention() public pure returns (string memory) {
        return CouponMath.code(FixedRateBondSpec.DAY_COUNT);
    }

    /// @inheritdoc AbstractProductFactory
    function productTermsTemplateResourceType() external pure override returns (bytes32) {
        return PRODUCT_TERMS_TEMPLATE_RESOURCE_TYPE;
    }

    // ------------------------------ Product Indication ------------------------------ */

    /// @inheritdoc AbstractProductFactory
    function isAcceptedIndicationCategory(bytes32 indicationCategory) external pure override returns (bool) {
        return indicationCategory == acceptedIndicationCategory;
    }

    // ------------------------------ Product Deployment ------------------------------ */

    /// @inheritdoc AbstractProductFactory
    function _deployProduct(ProductDeploymentParams calldata params) internal override returns (address product) {
        BondSettlementModules memory modules = BondSettlementModules({paymentContract: paymentContract, assetToken: assetToken});
        product = FixedRateBondCreator.create(params, modules);
    }
}
