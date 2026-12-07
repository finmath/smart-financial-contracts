// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {AbstractProductIndication} from "../smartProductFramework/productIndications/AbstractProductIndication.sol";
import {IActiveQuotes} from "../smartProductFramework/productIndications/IActiveQuotes.sol";
import {IProductIndication} from "../smartProductFramework/productIndications/IProductIndication.sol";
import {IXMLRepresentableStatePart} from "../erc8100/IRepresentableState.sol";

/// @dev Third-party CURVE indication with only the base read capabilities.
contract OpaqueCurveIndicationMock is AbstractProductIndication {
    constructor(bytes32 indicationId) AbstractProductIndication(msg.sender) {
        _touchIndication(indicationId, _openForPublish(indicationId));
    }

    function indicationCategory() external pure override returns (bytes32) {
        return keccak256("CURVE");
    }

    function _indicationStateXml(bytes32) internal pure override returns (string memory) {
        return "<Curve/>";
    }
}

/// @dev A read failure after a successful ERC-165 probe.
contract UnreadableCurveIndicationMock is OpaqueCurveIndicationMock, IActiveQuotes {
    error QuoteReadFailed();

    constructor(bytes32 indicationId) OpaqueCurveIndicationMock(indicationId) {}

    function supportsInterface(bytes4 interfaceId) public view override(AbstractProductIndication, IERC165) returns (bool) {
        return interfaceId == type(IActiveQuotes).interfaceId || super.supportsInterface(interfaceId);
    }

    function activeQuotes(bytes32) external pure override returns (QuoteView[] memory) {
        revert QuoteReadFailed();
    }
}

/// @dev Publishes the underlying board through IActiveQuotes alone, without a version getter.
contract UnversionedQuoteIndicationMock is OpaqueCurveIndicationMock, IActiveQuotes {
    IActiveQuotes private immutable _board;

    constructor(bytes32 indicationId, IActiveQuotes board) OpaqueCurveIndicationMock(indicationId) {
        _board = board;
    }

    function supportsInterface(bytes4 interfaceId) public view override(AbstractProductIndication, IERC165) returns (bool) {
        return interfaceId == type(IActiveQuotes).interfaceId || super.supportsInterface(interfaceId);
    }

    function activeQuotes(bytes32 indicationId) external view override returns (QuoteView[] memory) {
        return _board.activeQuotes(indicationId);
    }
}

/// @dev A third-party indication assigns its own XML part independently of the indication ID.
contract MovablePartIndicationMock is IProductIndication {
    bytes32 private immutable _id;
    uint256 private _part = 1;
    IndicationStatus private _status = IndicationStatus.Active;

    constructor(bytes32 indicationId) { _id = indicationId; }

    function setPart(uint256 part) external { _part = part; }

    function supportsInterface(bytes4 selector) external pure returns (bool) {
        return selector == type(IProductIndication).interfaceId || selector == type(IXMLRepresentableStatePart).interfaceId
            || selector == type(IERC165).interfaceId;
    }

    function indicationCategory() external pure returns (bytes32) { return keccak256("CURVE"); }

    function isIndication(bytes32 indicationId) external view returns (bool) { return indicationId == _id; }

    function indicationStatus(bytes32 indicationId) external view returns (IndicationStatus) {
        return indicationId == _id ? _status : IndicationStatus.Unknown;
    }

    function setIndicationStatus(bytes32 indicationId, IndicationStatus status) external {
        if (indicationId != _id) revert UnknownIndication(indicationId);
        _status = status;
    }

    function partIdForIndication(bytes32 indicationId) external view returns (uint256) {
        if (indicationId != _id) revert UnknownIndication(indicationId);
        return _part;
    }

    function indicationForPartId(uint256 part) public view returns (bytes32) {
        require(part == _part, "Unknown XML part");
        return _id;
    }

    function statePartXmlTemplate(uint256 part) external view returns (string memory) {
        indicationForPartId(part);
        return "<Curve/>";
    }
}
