// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.24;

import {FxSpotTrade} from "@finmath.net/fx-spot-trade/contracts/FxSpotTrade.sol";
import {IERC20RouterToken, IPvPSettlement} from "@finmath.net/fx-spot-trade/contracts/ERC20PvPSettlementRouter.sol";
import {IProductDefinitionRegistry} from "../../smartProductFramework/productDefinitionRegistry/IProductDefinitionRegistry.sol";
import {CommonDeploymentParams} from "../../smartProductFramework/productFactories/ProductDeploymentTypes.sol";
import {AbstractProduct} from "../../smartProductFramework/products/AbstractProduct.sol";
import {ProductLib} from "../../smartProductFramework/products/ProductLib.sol";
import {IProductOffering} from "../../smartProductFramework/trading/IProductOffering.sol";

/// @notice Reusable bilateral FX product created through one program offering.
contract FxSpotTradeProduct is FxSpotTrade, AbstractProduct {
    error CounterpartyNotEligible(address counterparty);
    error DefinitionUnavailable(bytes32 productDefinitionId, uint256 version);
    error UnexpectedLegalDocumentation(address expected, address supplied);
    error LegalDocumentationHashMismatch(bytes32 expected, bytes32 supplied);

    constructor(
        CommonDeploymentParams memory common,
        IERC20RouterToken baseToken_,
        IERC20RouterToken quoteToken_,
        address otherParticipant,
        IPvPSettlement router
    )
        FxSpotTrade(baseToken_, quoteToken_, common.productProvider, otherParticipant, router)
        AbstractProduct(common)
    {
        _requireEligibleCounterparty();
    }

    /// @dev Framework tradeData is the lowercase 0x-prefixed ABI encoding of the
    /// reviewed legal resource address and its content hash. The confirming party repeats it.
    function _beforeInception(string calldata data) internal override {
        IProductDefinitionRegistry.ProductDefinitionState memory definition =
            IProductDefinitionRegistry(productRegistry).productDefinitionState(productDefinitionId);
        if (definition.status != IProductDefinitionRegistry.ProductDefinitionStatus.Active
            || definition.version != productDefinitionVersion) {
            revert DefinitionUnavailable(productDefinitionId, productDefinitionVersion);
        }
        _requireEligibleCounterparty();
        (address document, bytes32 reviewedHash) = ProductLib.decodeOfferData(data);
        // Each exchange is new business, even on an instance with an existing document.
        (address current,,, IProductOffering.OfferingStatus status) =
            IProductOffering(originatingProgram).offerings(productDefinitionId, productDefinitionVersion);
        if (status != IProductOffering.OfferingStatus.Active) {
            revert IProductOffering.OfferingNotActive(productDefinitionId, productDefinitionVersion, status);
        }
        if (legalDocumentation == address(0) && document != current) revert UnexpectedLegalDocumentation(current, document);
        _bindLegalDocumentation(document);
        if (reviewedHash != legalDocumentationHash) revert LegalDocumentationHashMismatch(legalDocumentationHash, reviewedHash);
    }

    function _requireEligibleCounterparty() private view {
        // partyB is always the offering's counterparty, including when partyB incepts.
        if (!IProductOffering(originatingProgram).isEligibleCounterparty(productDefinitionId, productDefinitionVersion, partyB)) {
            revert CounterpartyNotEligible(partyB);
        }
    }

    function stateXmlTemplate() public view override(FxSpotTrade, AbstractProduct) returns (string memory) {
        return AbstractProduct.stateXmlTemplate();
    }

    function _productType() internal pure override returns (string memory, string memory) {
        return ("FxSpotTrade", "1.0.0");
    }

    function _termsProfile() internal pure override returns (ProductLib.TermsProfile memory) {
        return ProductLib.TermsProfile({name: "FxSpotTradeState", version: "1.1.0", namespaceURI: "urn:example:fx-spot-trade"});
    }
}
