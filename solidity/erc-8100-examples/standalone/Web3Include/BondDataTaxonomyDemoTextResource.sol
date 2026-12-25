// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.24;

import {IXMLRepresentableStateVersionedHashed, IXMLRepresentableState, IRepresentableStateVersioned, IRepresentableStateHashed} from "@finmath.net/representable-contract-state/contracts/IRepresentableState.sol";
import {ITextResource} from "@finmath.net/representable-contract-state/contracts/ITextResource.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/**
 * @title BondDataTaxonomyDemoTextResource
 *
 * @notice Demonstrates the use of the ICMA Bond Data Taxonomy as an on-chain
 *         resource for a tradable fixed-rate bond.
 *
 *         The ICMA product-terms XML, a fictional legal-documentation XSLT,
 *         and an indicative term-sheet XSLT are stored in separate finalized
 *         TextResource contracts. The product terms are included as XML and
 *         the legal-documentation stylesheet as text through ERC-8100-compatible
 *         XIncludes. The term-sheet stylesheet remains a separate
 *         post-processing resource referenced by its canonical web3:// URL.
 *
 *         The product-terms XML contains the evmstate bindings. Off-chain
 *         clients may select the legal-documentation stylesheet text through
 *         an xpath expression. They may pass the term-sheet URL directly, or
 *         discover the ProductDocumentationTermSheetTemplate href attribute
 *         through an xpath-uri expression.
 *
 * @dev This contract intentionally models only the dynamic terms required to
 *      distinguish an ordinary EUR fixed-rate bullet bond. Stable demo
 *      conventions such as currency, annual coupon frequency, settlement
 *      calendar and governing law are constants.
 */
contract BondDataTaxonomyDemoTextResource is IXMLRepresentableStateVersionedHashed {
    using Strings for uint256;

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    error ZeroOwner();
    error ZeroTextResource(string field);
    error ZeroSecurityTokenAddress();
    error TextResourceNotFinalized(string field, address resource);
    error NotOwner(address caller);

    error EmptyIdentifier(string field);
    error InvalidDateOrder();
    error InvalidNotionalAmount();
    error InvalidSpecifiedDenomination();
    error InvalidCouponRate();
    error InterestRateNotSet();
    error InterestRateAlreadySet();
    error IsinAndWknNotSet();
    error IsinAndWknAlreadySet();
    error SecurityTokenAddressAlreadySet();
    error IssueDateNotReached(uint256 currentTimestamp, uint256 issueDate);
    error MaturityDateNotReached(uint256 currentTimestamp, uint256 maturityDate);

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    event InterestRateSet(int256 interestRateScaled4);
    event SecurityIdentifiersSet(string isin, string wkn);
    event SecurityTokenAddressSet(address securityTokenAddress);

    // ---------------------------------------------------------------------
    // Ownership and resources
    // ---------------------------------------------------------------------

    address public immutable owner;

    /**
     * @notice Finalized TextResource containing the bound ICMA BDT XML.
     */
    address public immutable productTerms;

    /**
     * @notice Finalized TextResource containing the fictional legal-document
     *         XSLT template included as text in the canonical XML.
     */
    address public immutable productDocumentation;

    /**
     * @notice Finalized TextResource containing the referenced XSLT term-sheet
     *         template.
     */
    address public immutable productDocumentationTermSheet;

    // ---------------------------------------------------------------------
    // Static demo information
    // ---------------------------------------------------------------------

    string public constant documentId = "ICMA-BDT-ONCHAIN-BOND-DEMO-001";

    string public constant instrumentName = "Aurora Example Bank On-Chain EUR Fixed Rate Bond";

    /**
     * @dev Fictional issuer used solely for this technical demonstration.
     */
    string public constant issuerName = "Aurora Example Bank AG";

    /**
     * @dev Fictional LEI-like identifier used solely for the demo.
     */
    string public constant issuerLei = "529900DEMO0000000001";

    string public constant currency = "EUR";

    uint256 public constant issuePrice = 100_0000;
    uint256 public constant finalRedemptionPercentage = 100_0000;

    string public constant interestPaymentFrequency = "ANNUALLY";
    string public constant dayCountFraction = "ACT/360";
    string public constant businessDayAdjustment = "MODIFIED_FOLLOWING";
    string public constant interestCalculationAdjustment = "UNADJUSTED";
    string public constant settlementSystemCalendar = "T2";

    string public constant governingLaw = "DE";

    string public constant termsDocumentName = "Aurora Example Bank AG - Final Terms";

    string public constant seniority = "SENIOR";
    string public constant secured = "UNSECURED";

    string private constant STATUS_NOT_ISSUED = "NOT_ISSUED";
    string private constant STATUS_ISSUED = "ISSUED";

    // ---------------------------------------------------------------------
    // Document metadata
    // ---------------------------------------------------------------------

    uint256 public immutable documentDate;
    uint256 public immutable termsDocumentDate;

    // ---------------------------------------------------------------------
    // Security identifiers
    // ---------------------------------------------------------------------

    string public isin;
    string public wkn;

    /**
     * @notice Current issuance status.
     *
     * @dev The bond remains NOT_ISSUED until its security-token address is
     *      assigned.
     */
    string public status;

    // ---------------------------------------------------------------------
    // Dates
    // ---------------------------------------------------------------------

    uint256 public immutable pricingDate;
    uint256 public immutable issueDate;
    uint256 public immutable settlementDate;
    uint256 public immutable maturityDate;
    uint256 public immutable firstInterestPaymentDate;
    uint256 public immutable interestCommencementDate;

    // ---------------------------------------------------------------------
    // Economic terms
    // ---------------------------------------------------------------------

    /**
     * @notice Minimum tradable denomination, represented with two decimals.
     *
     * Example:
     * 100_000_00 = EUR 100,000.00
     */
    uint256 public immutable specifiedDenomination;

    /**
     * @notice Initial aggregate nominal amount, represented with two decimals.
     *
     * Example:
     * 500_000_000_00 = EUR 500,000,000.00
     */
    uint256 public immutable notionalAmount;

    /**
     * @notice Current outstanding nominal amount, represented with two
     *         decimals.
     *
     * @dev For this simple bullet-bond demo, the amount remains equal to the
     *      original notional until the bond is redeemed.
     */
    uint256 public outstandingAmount;

    /**
     * @notice Fixed coupon expressed as a percentage with four decimals.
     *
     * Example:
     * 25_000 = 2.5000%
     * 35_000 = 3.5000%
     */
    int256 public couponRateBP;

    /**
     * @notice ICMA InterestRate value formatted with four decimal places.
     *
     * @dev An empty string represents an interest rate that has not yet been
     *      assigned. Keeping this presentation value separate from the scaled
     *      integer prevents an unset rate from rendering as the valid coupon
     *      value 0.0000.
     */
    string public interestRate;

    /**
     * @notice Full annual coupon amount, represented with two decimals.
     *
     * @dev This simplified demo assumes a regular full annual first coupon
     *      period and does not calculate accrued or broken-period interest.
     */
    uint256 public firstInterestPaymentAmount;

    // ---------------------------------------------------------------------
    // DLT references
    // ---------------------------------------------------------------------

    /**
     * @notice Address of the ERC-20 security token representing the bond.
     *
     * @dev Remains address(0) until the token has been deployed and assigned.
     */
    address public securityTokenAddress;

    /**
     * @notice Address of the asset leg used in the DvP process.
     *
     * @dev For this self-contained demo, the bond contract acts as the asset
     *      contract.
     */
    address public immutable assetContractAddress;

    /**
     * @notice Address of the DvP oracle responsible for the required DvP keys.
     */
    address public constant decryptionOracleAddress = 0xaC13B37EDB266bC722379B7dF5f76E82875BECB7;

    // ---------------------------------------------------------------------
    // Mutable lifecycle state
    // ---------------------------------------------------------------------

    uint256 private _stateVersion;

    // ---------------------------------------------------------------------
    // Modifiers
    // ---------------------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) {
            revert NotOwner(msg.sender);
        }
        _;
    }

    // ---------------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------------

    /**
     * @param owner_ Address controlling lifecycle transitions.
     * @param productTerms_ Finalized TextResource containing the ICMA BDT XML.
     * @param productDocumentation_ Finalized TextResource containing the legal-document XSLT.
     * @param productDocumentationTermSheet_ Finalized TextResource containing the term-sheet XSLT.
     * @param issueDate_ Contractual issue date as UNIX timestamp.
     * @param firstInterestPaymentDate_ First coupon payment date.
     * @param maturityDate_ Contractual maturity date as UNIX timestamp.
     * @param notionalAmount_ Aggregate nominal amount with scale 2.
     * @param specifiedDenomination_ Minimum denomination with scale 2.
     */
    constructor(address owner_, address productTerms_, address productDocumentation_, address productDocumentationTermSheet_, uint256 issueDate_,
        uint256 firstInterestPaymentDate_, uint256 maturityDate_, uint256 notionalAmount_, uint256 specifiedDenomination_) {
        if (owner_ == address(0)) revert ZeroOwner();
        _validateTextResource("productTerms", productTerms_);
        _validateTextResource("productDocumentation", productDocumentation_);
        _validateTextResource("productDocumentationTermSheet", productDocumentationTermSheet_);

        if (issueDate_ >= firstInterestPaymentDate_ || firstInterestPaymentDate_ > maturityDate_) revert InvalidDateOrder();
        if (notionalAmount_ == 0) revert InvalidNotionalAmount();
        if (specifiedDenomination_ == 0 || specifiedDenomination_ > notionalAmount_ || notionalAmount_ % specifiedDenomination_ != 0) revert InvalidSpecifiedDenomination();

        owner = owner_;
        productTerms = productTerms_;
        productDocumentation = productDocumentation_;
        productDocumentationTermSheet = productDocumentationTermSheet_;

        documentDate = block.timestamp;
        termsDocumentDate = block.timestamp;
        pricingDate = block.timestamp;

        issueDate = issueDate_;

        /*
         * The simplified demo assumes that settlement and interest accrual
         * commence on the issue date.
         */
        settlementDate = issueDate_;
        interestCommencementDate = issueDate_;

        firstInterestPaymentDate = firstInterestPaymentDate_;
        maturityDate = maturityDate_;

        notionalAmount = notionalAmount_;
        outstandingAmount = notionalAmount_;
        specifiedDenomination = specifiedDenomination_;

        assetContractAddress = address(this);
        status = STATUS_NOT_ISSUED;

        _stateVersion = 1;
    }

    /**
     * @notice Assigns the fixed annual interest rate.
     *
     * @param interestRateScaled4_ Percentage with four decimal places, for
     *        example 25_000 for 2.5000%.
     */
    function setInterestRate(int256 interestRateScaled4_) external onlyOwner {
        if (bytes(interestRate).length != 0) revert InterestRateAlreadySet();
        if (interestRateScaled4_ < 0) revert InvalidCouponRate();

        // The negative-value guard makes this conversion safe.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 unsignedInterestRateScaled4 = uint256(interestRateScaled4_);

        if (unsignedInterestRateScaled4 > type(uint256).max / notionalAmount) {
            revert InvalidCouponRate();
        }

        couponRateBP = interestRateScaled4_;
        interestRate = _formatScale4(unsignedInterestRateScaled4);
        firstInterestPaymentAmount =
            notionalAmount * unsignedInterestRateScaled4 / 1_000_000;
        _stateVersion += 1;

        emit InterestRateSet(interestRateScaled4_);
    }

    /**
     * @notice First annual coupon amount formatted with two decimal places.
     *
     * @dev Returns an empty string until the interest rate is assigned, so an
     *      unset derived amount is not rendered as EUR 0.00.
     */
    function firstInterestPaymentAmountText() external view returns (string memory) {
        if (bytes(interestRate).length == 0) {
            return "";
        }

        return _formatScale2(firstInterestPaymentAmount);
    }

    /**
     * @notice Sets the ISIN and WKN
     */
    function setIsinAndWkn(string memory isin_, string memory wkn_) external onlyOwner {
        if (bytes(interestRate).length == 0) revert InterestRateNotSet();
        if (bytes(isin).length != 0 || bytes(wkn).length != 0)  revert IsinAndWknAlreadySet();
        if (bytes(isin_).length == 0) revert EmptyIdentifier("isin");
        if (bytes(wkn_).length == 0) revert EmptyIdentifier("wkn");
        isin = isin_;
        wkn = wkn_;
        _stateVersion += 1;
        emit SecurityIdentifiersSet(isin_, wkn_);
    }

    /**
     * @notice Sets the asset token address of the ERC-20
     */
    function setSecurityTokenAddress(address securityTokenAddress_) external onlyOwner {
        if (bytes(isin).length == 0 || bytes(wkn).length == 0) revert IsinAndWknNotSet();
        if (securityTokenAddress != address(0)) revert SecurityTokenAddressAlreadySet();
        if (securityTokenAddress_ == address(0)) revert ZeroSecurityTokenAddress();
        securityTokenAddress = securityTokenAddress_;
        status = STATUS_ISSUED;
        _stateVersion += 1;

        emit SecurityTokenAddressSet(securityTokenAddress_);
    }

    // ---------------------------------------------------------------------
    // Representable state
    // ---------------------------------------------------------------------

    /**
     * @inheritdoc IXMLRepresentableState
     */
    function stateXmlTemplate() external view override returns (string memory) {
        return string.concat(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
            "<ICMABond",
            " xmlns=\"urn:smart-product-framework:simple-bond:1.0\"",
            " xmlns:xi=\"http://www.w3.org/2001/XInclude\"",
            " xmlns:evmstate=\"urn:evm:state:1.0\">",
            "<ProductResources>",
                "<ProductTermsTemplate>",
                    _include(productTerms, "xml"),
                "</ProductTermsTemplate>",
                "<ProductDocumentationTemplate>",
                    _include(productDocumentation, "text"),
                "</ProductDocumentationTemplate>",
                _resourceReference(
                    "ProductDocumentationTermSheetTemplate",
                    productDocumentationTermSheet
                ),
            "</ProductResources>",
            "</ICMABond>"
        );
    }

    /**
     * @inheritdoc IRepresentableStateVersioned
     */
    function stateVersion() external view override returns (uint256) {
        return _stateVersion;
    }

    /**
     * @inheritdoc IRepresentableStateHashed
     */
    function stateHash() external view override returns (bytes32) {
        bytes32 resourceState = keccak256(abi.encode(
            productTerms,
            ITextResource(productTerms).contentHash(),
            productDocumentation,
            ITextResource(productDocumentation).contentHash(),
            productDocumentationTermSheet,
            ITextResource(productDocumentationTermSheet).contentHash()
        ));
        bytes32 identityState = keccak256(abi.encode(owner, documentId, instrumentName, issuerName, issuerLei, isin, wkn));
        bytes32 dateState = keccak256(abi.encode(documentDate, pricingDate, issueDate, settlementDate, firstInterestPaymentDate, interestCommencementDate, maturityDate));
        bytes32 economicState = keccak256(abi.encode(specifiedDenomination, notionalAmount, outstandingAmount, currency, issuePrice, couponRateBP, interestRate, firstInterestPaymentAmount, finalRedemptionPercentage));
        bytes32 dltState = keccak256(abi.encode(securityTokenAddress, assetContractAddress, decryptionOracleAddress, status));
        return keccak256(abi.encode(resourceState, identityState, dateState, economicState, dltState, _stateVersion));
    }


    // ---------------------------------------------------------------------
    // Internal functions
    // ---------------------------------------------------------------------

    function _validateTextResource(string memory field, address resource) internal view {
        if (resource == address(0)) {
            revert ZeroTextResource(field);
        }
        if (!ITextResource(resource).isFinalized()) {
            revert TextResourceNotFinalized(field, resource);
        }
    }

    /**
     * @dev Formats an unsigned percentage stored with scale 4.
     */
    function _formatScale4(uint256 value) internal pure returns (string memory) {
        uint256 integerPart = value / 10_000;
        uint256 fractionalPart = value % 10_000;
        string memory fractionalDigits = fractionalPart.toString();

        if (fractionalPart < 10) {
            fractionalDigits = string.concat("000", fractionalDigits);
        }
        else if (fractionalPart < 100) {
            fractionalDigits = string.concat("00", fractionalDigits);
        }
        else if (fractionalPart < 1_000) {
            fractionalDigits = string.concat("0", fractionalDigits);
        }

        return string.concat(
            integerPart.toString(),
            ".",
            fractionalDigits
        );
    }

    /**
     * @dev Formats an unsigned monetary amount stored with scale 2.
     */
    function _formatScale2(uint256 value) internal pure returns (string memory) {
        uint256 integerPart = value / 100;
        uint256 fractionalPart = value % 100;
        string memory fractionalDigits = fractionalPart.toString();

        if (fractionalPart < 10) {
            fractionalDigits = string.concat("0", fractionalDigits);
        }

        return string.concat(
            integerPart.toString(),
            ".",
            fractionalDigits
        );
    }

    /**
     * @dev Builds an xi:include for a finalized TextResource.
     *
     *      Product terms are parsed as XML so their evmstate bindings can be
     *      resolved. The legal-documentation stylesheet is parsed as text so
     *      it remains inert until explicitly selected by the post-processor.
     */
    function _include(address resource, string memory parseMode) internal view returns (string memory) {
        ITextResource textResource = ITextResource(resource);
        string memory integrity = string.concat("keccak256-", uint256(textResource.contentHash()).toHexString(32));
        return string.concat("<xi:include href=\"", textResource.web3Url(), "\" parse=\"", parseMode, "\" evmstate:integrity=\"", integrity, "\"/>");
    }

    /**
     * @dev References a finalized TextResource without including its content in
     *      the canonical XML. The term-sheet stylesheet is therefore loaded
     *      only by the optional post-processing step.
     */
    function _resourceReference(string memory elementName, address resource) internal view returns (string memory) {
        ITextResource textResource = ITextResource(resource);
        string memory integrity = string.concat("keccak256-", uint256(textResource.contentHash()).toHexString(32));
        return string.concat(
            "<",
            elementName,
            " href=\"",
            textResource.web3Url(),
            "\" integrity=\"",
            integrity,
            "\"/>"
        );
    }
}
