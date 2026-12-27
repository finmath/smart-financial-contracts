// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

/**
 * @title ProductDeploymentTypes
 * @notice Shared parameters used to deploy product contracts.
 *
 * @author Raphael Prandtl
 */

/**
 * @notice Product-independent deployment context assembled by the product registry.
 * @param productRegistry              Product registry initiating the deployment.
 * @param originatingProgram           Program through which the provider created this product.
 * @param productProvider              Provider of the product.
 * @param productDefinitionId          Product definition used for the deployment.
 * @param productDefinitionVersion     Version of the product definition at deployment.
 * @param productTermsTemplate         Product terms text resource.
 */
    struct CommonDeploymentParams {
        address productRegistry;
        address originatingProgram;
        address productProvider;
        bytes32 productDefinitionId;
        uint256 productDefinitionVersion;
        address productTermsTemplate;
    }

/**
 * @notice Complete parameters passed to a product factory.
 * @param common         Product-independent deployment context.
 * @param productPayload ABI-encoded product-specific payload.
 */
    struct ProductDeploymentParams {
        CommonDeploymentParams common;
        bytes productPayload;
    }
