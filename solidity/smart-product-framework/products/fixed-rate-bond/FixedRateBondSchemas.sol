// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IProductSchemas} from "../../base/productFactories/IProductSchemas.sol";
import {ITextResource} from "@finmath.net/representable-contract-state/contracts/ITextResource.sol";
import {CouponMath} from "../../modules/fixed-income/CouponMath.sol";
import {FixedRateBondSpec} from "./FixedRateBondSpec.sol";

/// @notice Reusable form schemas for factories using this fixed-rate bond specification.
/// @author Raphael Prandtl
contract FixedRateBondSchemas is IProductSchemas {
    using ERC165Checker for address;

    bytes32 private constant GLOSSARY_RESOURCE_TYPE = keccak256("SPF:PARAMETER_GLOSSARY:V1");
    /// @dev Keccak-256 of the UTF-8 parameter-glossary.xml with LF line endings.
    bytes32 private constant GLOSSARY_HASH = 0x112e652ef3fd7e20a7573c98d9ba137a0c8faa27babfc4296a464ee51bf851cf;

    address private immutable _parameterGlossary;

    /// @notice The supplied resource must match the finalized V1 parameter glossary.
    error InvalidParameterGlossary(address resource);

    constructor(address parameterGlossary_) {
        ITextResource glossary = ITextResource(parameterGlossary_);
        if (
            !parameterGlossary_.supportsInterface(type(ITextResource).interfaceId) ||
            !glossary.isFinalized() ||
            glossary.resourceType() != GLOSSARY_RESOURCE_TYPE ||
            keccak256(bytes(glossary.mediaType())) != keccak256("application/xml") ||
            glossary.contentHash() != GLOSSARY_HASH
        ) {
            revert InvalidParameterGlossary(parameterGlossary_);
        }
        _parameterGlossary = parameterGlossary_;
    }

    /// @inheritdoc IERC165
    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return interfaceId == type(IProductSchemas).interfaceId || interfaceId == type(IERC165).interfaceId;
    }

    /// @notice Describes the buyer's non-binding request. Its requester is recorded by the receiving desk.
    function tradeRequestSchema() external view override returns (string memory) {
        return _schema(
            '[{"name":"request","type":"tuple","components":['
            '{"name":"initialAggregateAmount","type":"uint256"},'
            '{"name":"maturityDate","type":"uint64"},'
            '{"name":"settlementDate","type":"uint64"},'
            '{"name":"interestRate","type":"uint256"},'
            '{"name":"couponsPerYear","type":"uint8"},'
            '{"name":"issuePrice","type":"uint256"}]}]',
            _requestedFields(false)
        );
    }

    /// @notice Describes the full deployment payload and sources of editable initial values.
    function deploymentSchema() external view override returns (string memory) {
        return _schema(
            '[{"name":"payload","type":"tuple","components":['
            '{"name":"terms","type":"tuple","components":['
            '{"name":"buyer","type":"address"},'
            '{"name":"initialAggregateAmount","type":"uint256"},'
            '{"name":"specifiedDenomination","type":"uint256"},'
            '{"name":"maturityDate","type":"uint64"},'
            '{"name":"issuePrice","type":"uint256"},'
            '{"name":"finalRedemptionPercentage","type":"uint256"},'
            '{"name":"interestRate","type":"uint256"},'
            '{"name":"couponsPerYear","type":"uint8"},'
            '{"name":"pricingDate","type":"uint64"},'
            '{"name":"issueDate","type":"uint64"},'
            '{"name":"settlementDate","type":"uint64"}]},'
            '{"name":"couponPeriods","type":"tuple[]","components":['
            '{"name":"startDate","type":"uint64"},'
            '{"name":"endDate","type":"uint64"},'
            '{"name":"paymentDate","type":"uint64"},'
            '{"name":"referenceStartDate","type":"uint64"}]}]}]',
            string.concat(
                '"terms.buyer":{"label":"Buyer address","typeRef":"address","sources":[{"path":"request.requester"}]},',
                _requestedFields(true),
                ',"terms.specifiedDenomination":{"label":"Nominal amount per bond unit",', _decimalType(FixedRateBondSpec.AMOUNT_SCALE), '},'
                '"terms.finalRedemptionPercentage":{"label":"Final redemption as a percentage of nominal",',
                _parPercentage(), ',"sources":[{"path":"quote.redemptionValueE8","scale":8}]},'
                '"terms.pricingDate":{"label":"Pricing date","typeRef":"utcDate"},'
                '"terms.issueDate":{"label":"Issue date","typeRef":"utcDate"},'
                '"couponPeriods[].startDate":{"label":"Unadjusted accrual start date","typeRef":"utcDate"},'
                '"couponPeriods[].endDate":{"label":"Unadjusted accrual end date","typeRef":"utcDate"},'
                '"couponPeriods[].paymentDate":{"label":"Adjusted coupon payment date","typeRef":"utcDate"},'
                '"couponPeriods[].referenceStartDate":{"label":"Unadjusted start of the regular reference period","typeRef":"utcDate"}'
            )
        );
    }

    function _schema(string memory abiInputs, string memory fields) private view returns (string memory) {
        return string.concat(
            '{"schemaVersion":1,"abiInputs":', abiInputs, ',"fields":{', fields,
            '},"typeDefaults":{"couponsPerYear":"2"},'
            '"quoteContext":{"requestNominal":{"field":"initialAggregateAmount","scale":',
            Strings.toString(FixedRateBondSpec.AMOUNT_SCALE), '}},'
            '"fixedConventions":{"dayCountConvention":'
            '{"label":"Day count convention","typeRef":"dayCountConvention","value":"',
            CouponMath.code(FixedRateBondSpec.DAY_COUNT),
            '"}},"glossary":{"address":"',
            Strings.toHexString(_parameterGlossary),
            '","contentHash":"',
            Strings.toHexString(uint256(GLOSSARY_HASH), 32),
            '"}}'
        );
    }

    /// @dev The same six financial inputs appear in both forms. Only issuance can use a prior request.
    function _requestedFields(bool forDeployment) private pure returns (string memory) {
        return string.concat(
            _requestedField(forDeployment, "initialAggregateAmount", "Total nominal amount at issuance",
                _decimalType(FixedRateBondSpec.AMOUNT_SCALE), ""), ',',
            _requestedField(forDeployment, "maturityDate", "Maturity date",
                '"typeRef":"utcDate"', '{"path":"quote.maturityDate"}'), ',',
            _requestedField(forDeployment, "settlementDate", "Settlement date",
                '"typeRef":"utcDate"', '{"path":"quote.settlementDate"}'), ',',
            _requestedField(forDeployment, "interestRate", "Annual coupon rate",
                string.concat(_decimalType(FixedRateBondSpec.RATE_SCALE), ',"unit":"%"'), '{"path":"quote.couponRateBps","scale":2}'), ',',
            _requestedField(forDeployment, "couponsPerYear", "Coupon reference periods per year",
                string.concat('"typeRef":"couponsPerYear","allowedValues":', _frequencyList()), ""), ',',
            _requestedField(forDeployment, "issuePrice", "Issue price as a percentage of nominal",
                _parPercentage(), '{"path":"quote.issuePriceE8","scale":8}')
        );
    }

    function _requestedField(bool forDeployment, string memory name, string memory label, string memory attributes,
        string memory quoteSource) private pure returns (string memory)
    {
        string memory sources = quoteSource;
        if (forDeployment) {
            sources = string.concat('{"path":"request.payload.', name, '"}', bytes(quoteSource).length == 0 ? "" : ",", quoteSource);
        }
        return string.concat('"', forDeployment ? "terms." : "", name, '":{"label":"', label, '",', attributes,
            bytes(sources).length == 0 ? "" : string.concat(',"sources":[', sources, ']'), '}');
    }

    function _decimalType(uint8 scale) private pure returns (string memory) {
        return string.concat('"typeRef":"decimal', Strings.toString(scale), '"');
    }

    function _parPercentage() private pure returns (string memory) {
        return string.concat(_decimalType(FixedRateBondSpec.PERCENTAGE_SCALE), ',"unit":"%","default":"',
            Strings.toString(100 * 10 ** uint256(FixedRateBondSpec.PERCENTAGE_SCALE)), '"');
    }

    function _frequencyList() private pure returns (string memory) {
        uint8[4] memory frequencies = FixedRateBondSpec.couponFrequencies();
        return string.concat("[", Strings.toString(frequencies[0]), ",", Strings.toString(frequencies[1]), ",",
            Strings.toString(frequencies[2]), ",", Strings.toString(frequencies[3]), "]");
    }
}
