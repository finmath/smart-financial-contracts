// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
pragma solidity ^0.8.24;

import {AbstractProduct} from "../base/products/AbstractProduct.sol";
import {ProductLib} from "../base/products/ProductLib.sol";
import {AbstractProductFactory} from "../base/productFactories/AbstractProductFactory.sol";
import {CommonDeploymentParams, ProductDeploymentParams} from "../base/productFactories/ProductDeploymentTypes.sol";

/// @notice Example of a payment notice. This only records the terms and does not transfer funds.
contract PaymentNotice is AbstractProduct {
    uint256 public immutable amount;
    uint64 public immutable dueDate;

    error InvalidPaymentTerms();

    constructor(CommonDeploymentParams memory common, uint256 amount_, uint64 dueDate_) AbstractProduct(common) {
        if (amount_ == 0 || dueDate_ <= block.timestamp) revert InvalidPaymentTerms();
        amount = amount_;
        dueDate = dueDate_;
    }

    function _productType() internal pure override returns (string memory, string memory) {
        return ("PaymentNotice", "1.0");
    }

    function _termsProfile() internal pure override returns (ProductLib.TermsProfile memory) {
        return ProductLib.TermsProfile("PaymentTerms", "1.0", "urn:example:payment");
    }
}

/// @notice The registry supplies the common context. Only this factory interprets the payload.
contract PaymentNoticeFactory is AbstractProductFactory {
    constructor(address registry) AbstractProductFactory(registry) {}

    function productTermsTemplateResourceType() external pure override returns (bytes32) {
        return keccak256("EXAMPLE:PAYMENT:V1");
    }

    function isAcceptedIndicationCategory(bytes32) external pure override returns (bool) {
        return false;
    }

    function _deployProduct(ProductDeploymentParams calldata params) internal override returns (address) {
        (uint256 amount, uint64 dueDate) = abi.decode(params.productPayload, (uint256, uint64));
        return address(new PaymentNotice(params.common, amount, dueDate));
    }
}
