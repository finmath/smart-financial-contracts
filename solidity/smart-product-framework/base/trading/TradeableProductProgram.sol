// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

import {IProductOffering} from "./IProductOffering.sol";
import {ProductLib} from "../products/ProductLib.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";
import {IParticipantRegistry} from "../participantRegistry/IParticipantRegistry.sol";
import {IProductDefinitionRegistry} from "../productDefinitionRegistry/IProductDefinitionRegistry.sol";
import {IProductFactory} from "../productFactories/IProductFactory.sol";
import {IBilateralProductFactory} from "../productFactories/IBilateralProductFactory.sol";
import {IProductIndication} from "../productIndications/IProductIndication.sol";

/// @notice One participant's program for publishing offerings and exchanging non-binding product requests.
/// @dev The program stores requests and initiates product creation. The parties agree on terms in the product.
contract TradeableProductProgram is ReentrancyGuard, IProductOffering {
    using EnumerableSet for EnumerableSet.AddressSet;
    using EnumerableSet for EnumerableSet.Bytes32Set;
    using ERC165Checker for address;

    enum TradeRequestStatus { Unknown, Active, Fulfilled, Withdrawn, Rejected, Expired }

    struct OfferingRevision {
        bytes32 productDefinitionId;
        uint256 productDefinitionVersion;
    }

    struct ProductOffering {
        address currentLegalDocument;
        address productIndication;
        bytes32 indicationId;
        OfferingStatus status;
    }

    struct TradeRequest {
        TradeRequestStatus status;
        uint64 createdAt;
        address requester;
        bytes32 productDefinitionId;
        uint256 productDefinitionVersion;
        /// @dev Product-specific request bytes. A factory may publish their encoding through its schema extension.
        bytes productPayload;
        address product;
    }

    address public immutable participant;
    IProductDefinitionRegistry public immutable productRegistry;
    IParticipantRegistry public immutable participantRegistry;
    mapping(address operator => bool) public isOperator;

    uint256 private _nonce;
    mapping(bytes32 tradeRequestId => TradeRequest) private _requests;
    mapping(bytes32 definitionId => mapping(uint256 version => EnumerableSet.Bytes32Set)) private _activeRequests;
    OfferingRevision[] public offeringRevisions;
    mapping(bytes32 definitionId => mapping(uint256 version => ProductOffering)) public override offerings;
    mapping(bytes32 definitionId => mapping(uint256 version => EnumerableSet.AddressSet)) private _whitelists;
    mapping(bytes32 definitionId => uint256 version) private _lastIndicationVersion;

    event OperatorSet(address indexed operator, bool allowed);
    event OfferingPublished(bytes32 indexed definitionId, uint256 indexed version, address indexed legalDocument);
    event OfferingStatusChanged(bytes32 indexed definitionId, uint256 indexed version, OfferingStatus status);
    event OfferingParticipantSet(bytes32 indexed definitionId, uint256 indexed version, address indexed party, bool allowed);
    event ProductIndicationAssigned(bytes32 indexed productDefinitionId, uint256 indexed version, address indexed productIndication, bytes32 indicationId);
    event ProductIndicationCleared(bytes32 indexed productDefinitionId, uint256 indexed version);
    event TradeRequested(bytes32 indexed productDefinitionId, address indexed requester, bytes32 indexed tradeRequestId);
    event TradeRequestWithdrawn(bytes32 indexed tradeRequestId);
    event TradeRequestRejected(bytes32 indexed tradeRequestId);
    event TradeRequestFulfilled(bytes32 indexed tradeRequestId, address indexed product);

    error NotParticipant(address caller);
    error UnknownProgram(address caller);
    error ParticipantNotEligible(address participant, bytes32 productDefinitionId);
    error NotRequester(address caller);
    error SelfRequest();
    error WrongDefinitionVersion(uint256 expected, uint256 actual);
    error UnknownTradeRequest(bytes32 tradeRequestId);
    error InvalidTradeRequestStatus(bytes32 tradeRequestId, TradeRequestStatus status);
    error NoTradeRequests();
    error MismatchedRequest(bytes32 tradeRequestId);
    error RequestCounterpartyMismatch(bytes32 tradeRequestId, address requester, address deploymentCounterparty);
    error UnknownOffering(bytes32 definitionId, uint256 version);
    error InvalidOfferingStatusTransition(OfferingStatus from, OfferingStatus to);
    error InvalidProductIndication(address productIndication, bytes32 indicationId);
    error InvalidIndicationStatus(address productIndication, IProductIndication.IndicationStatus status);
    error UnsupportedIndicationCategory(address productIndication, bytes32 indicationCategory);

    constructor(address participant_, address productRegistry_, IParticipantRegistry participantRegistry_) {
        participant = participant_;
        productRegistry = IProductDefinitionRegistry(productRegistry_);
        participantRegistry = participantRegistry_;
    }

    modifier onlyParticipant() {
        if (msg.sender != participant) revert NotParticipant(msg.sender);
        _;
    }

    modifier onlyTrader() {
        if (msg.sender != participant && !isOperator[msg.sender]) revert NotParticipant(msg.sender);
        _;
    }

    /// @notice Authorize an application to manage this participant's indications, requests and product creation.
    function setOperator(address operator, bool allowed) external onlyParticipant {
        isOperator[operator] = allowed;
        emit OperatorSet(operator, allowed);
    }

    /// @notice Publish one definition revision or update the legal resource used for its next offers.
    function setOffering(bytes32 definitionId, uint256 version, address legalDocument) external onlyParticipant {
        _requireActiveDefinition(definitionId, version);
        _requireActiveParticipant(participant, definitionId);
        ProductLib.finalizedLegalDocumentationHash(legalDocument);
        ProductOffering storage offering = offerings[definitionId][version];
        if (offering.status == OfferingStatus.Unknown) {
            offeringRevisions.push(OfferingRevision(definitionId, version));
            offering.status = OfferingStatus.Active;
            emit OfferingStatusChanged(definitionId, version, OfferingStatus.Active);
        } else if (offering.status == OfferingStatus.Retired) {
            revert OfferingNotActive(definitionId, version, offering.status);
        }
        if (offering.currentLegalDocument == legalDocument) return;
        offering.currentLegalDocument = legalDocument;
        emit OfferingPublished(definitionId, version, legalDocument);
    }

    /// @notice Suspend or resume new business, or permanently retire this offering.
    /// @dev Retirement expires outstanding requests without iterating over them.
    function setOfferingStatus(bytes32 definitionId, uint256 version, OfferingStatus newStatus) external onlyParticipant {
        ProductOffering storage offering = offerings[definitionId][version];
        OfferingStatus oldStatus = offering.status;
        if (oldStatus == OfferingStatus.Unknown) revert UnknownOffering(definitionId, version);
        if (oldStatus == newStatus) return;
        if (oldStatus == OfferingStatus.Retired || newStatus == OfferingStatus.Unknown) {
            revert InvalidOfferingStatusTransition(oldStatus, newStatus);
        }
        if (newStatus == OfferingStatus.Active) {
            _requireActiveDefinition(definitionId, version);
            _requireActiveParticipant(participant, definitionId);
        }
        offering.status = newStatus;
        emit OfferingStatusChanged(definitionId, version, newStatus);
    }

    /// @notice Enumerate published revisions using offeringRevisions(index), including historical revisions.
    function offeringCount() external view returns (uint256) {
        return offeringRevisions.length;
    }

    /// @notice Authorize or remove a counterparty for this revision, independently of other offerings.
    function setOfferingParticipant(bytes32 definitionId, uint256 version, address party, bool allowed) external onlyParticipant {
        _requireOpenOffering(definitionId, version);
        EnumerableSet.AddressSet storage whitelist = _whitelists[definitionId][version];
        if (allowed) {
            _requireActiveParticipant(party, definitionId);
            if (!whitelist.add(party)) return;
        } else if (!whitelist.remove(party)) return;
        emit OfferingParticipantSet(definitionId, version, party, allowed);
    }

    /// @notice Return all addresses on the whitelist, including participants whose registry status later changed.
    function offeringParticipants(bytes32 definitionId, uint256 version) external view returns (address[] memory) {
        return _whitelists[definitionId][version].values();
    }

    /// @inheritdoc IProductOffering
    function isEligibleCounterparty(bytes32 definitionId, uint256 version, address party) external view override returns (bool) {
        return _isOfferingParticipant(definitionId, version, party)
            && participantRegistry.isActiveProgram(address(this), address(productRegistry))
            && participantRegistry.isActiveParticipant(participant);
    }

    /// @notice Publish this participant's choice of indication for one current product revision.
    function setProductIndication(bytes32 definitionId, uint256 expectedVersion, address productIndication, bytes32 indicationId)
        external onlyTrader
    {
        _requireActiveDefinition(definitionId, expectedVersion);
        _requireActiveParticipant(participant, definitionId);
        _requireOpenOffering(definitionId, expectedVersion);
        if (indicationId == bytes32(0) || !productIndication.supportsInterface(type(IProductIndication).interfaceId)) {
            revert InvalidProductIndication(productIndication, indicationId);
        }
        IProductIndication indication = IProductIndication(productIndication);
        IProductIndication.IndicationStatus status = indication.indicationStatus(indicationId);
        if (status != IProductIndication.IndicationStatus.Active && status != IProductIndication.IndicationStatus.Suspended) {
            revert InvalidIndicationStatus(productIndication, status);
        }
        bytes32 category = indication.indicationCategory();
        IProductFactory factory = IProductFactory(productRegistry.getProductFactoryByDefinitionId(definitionId));
        if (!factory.isAcceptedIndicationCategory(category)) revert UnsupportedIndicationCategory(productIndication, category);
        // Check that the selected indication can resolve its XML part at assignment time.
        indication.partIdForIndication(indicationId);
        ProductOffering storage offering = offerings[definitionId][expectedVersion];
        if (offering.productIndication == productIndication && offering.indicationId == indicationId) return;
        _lastIndicationVersion[definitionId] = expectedVersion;
        offering.productIndication = productIndication;
        offering.indicationId = indicationId;
        emit ProductIndicationAssigned(definitionId, expectedVersion, productIndication, indicationId);
    }

    /// @notice Remove the desk's assignment even after a definition or eligibility change.
    function clearProductIndication(bytes32 definitionId) external onlyTrader {
        uint256 version = _lastIndicationVersion[definitionId];
        if (version == 0) return;
        ProductOffering storage offering = offerings[definitionId][version];
        delete offering.productIndication;
        delete offering.indicationId;
        delete _lastIndicationVersion[definitionId];
        emit ProductIndicationCleared(definitionId, version);
    }

    /// @notice Returns this desk's indication and its current XML part, or zeroes for an unassigned revision.
    function productIndicationOfDefinition(bytes32 definitionId)
        external view returns (address productIndication, bytes32 indicationId, uint256 partId)
    {
        uint256 version = _lastIndicationVersion[definitionId];
        if (version == 0 || version != productRegistry.productDefinitionState(definitionId).version) return (address(0), bytes32(0), 0);
        ProductOffering storage offering = offerings[definitionId][version];
        productIndication = offering.productIndication;
        indicationId = offering.indicationId;
        partId = IProductIndication(productIndication).partIdForIndication(indicationId);
    }

    /// @notice Send a request from this participant's address to another participant's program.
    function sendTradeRequest(
        address recipientDesk, bytes32 productDefinitionId, uint256 expectedVersion, bytes calldata productPayload
    ) external onlyTrader returns (bytes32 tradeRequestId) {
        return _recipient(recipientDesk).createTradeRequest(productDefinitionId, expectedVersion, productPayload);
    }

    /// @notice Receive a request directly from a registered participant or from one of its active programs.
    function createTradeRequest(bytes32 productDefinitionId, uint256 expectedVersion, bytes calldata productPayload)
        external returns (bytes32 tradeRequestId)
    {
        _requireActiveProgram(address(this));
        address requester = _requester();
        if (requester == participant) revert SelfRequest();
        _requireActiveDefinition(productDefinitionId, expectedVersion);
        _requireActiveParticipant(participant, productDefinitionId);
        _requireActiveOffering(productDefinitionId, expectedVersion);
        _requireOfferingCounterparty(productDefinitionId, expectedVersion, requester);

        tradeRequestId = keccak256(abi.encode(block.chainid, address(this), ++_nonce));
        _requests[tradeRequestId] = TradeRequest({
            status: TradeRequestStatus.Active,
            createdAt: uint64(block.timestamp),
            requester: requester,
            productDefinitionId: productDefinitionId,
            productDefinitionVersion: expectedVersion,
            productPayload: productPayload,
            product: address(0)
        });
        _activeRequests[productDefinitionId][expectedVersion].add(tradeRequestId);
        emit TradeRequested(productDefinitionId, requester, tradeRequestId);
    }

    /// @notice Withdraw the participant's outbound request through its own program.
    function withdrawSentTradeRequest(address recipientDesk, bytes32 tradeRequestId) external onlyTrader {
        _recipient(recipientDesk).withdrawTradeRequest(tradeRequestId);
    }

    function withdrawTradeRequest(bytes32 tradeRequestId) external {
        TradeRequest storage request = _activeRequest(tradeRequestId);
        if (_requester() != request.requester) revert NotRequester(msg.sender);
        _close(tradeRequestId, request, TradeRequestStatus.Withdrawn);
        emit TradeRequestWithdrawn(tradeRequestId);
    }

    function rejectTradeRequest(bytes32 tradeRequestId) external onlyTrader {
        _close(tradeRequestId, _activeRequest(tradeRequestId), TradeRequestStatus.Rejected);
        emit TradeRequestRejected(tradeRequestId);
    }

    /// @notice Create a product for one or more requests of the same definition revision.
    /// @dev A bilateral factory identifies the deployment counterparty. Every request must come from that participant.
    function createProductForRequests(
        bytes32[] calldata tradeRequestIds, bytes calldata productPayload
    ) external onlyTrader nonReentrant returns (address product) {
        if (tradeRequestIds.length == 0) revert NoTradeRequests();
        TradeRequest storage first = _activeRequest(tradeRequestIds[0]);
        bytes32 definitionId = first.productDefinitionId;
        uint256 version = first.productDefinitionVersion;
        address factory = productRegistry.getProductFactoryByDefinitionId(definitionId);
        bool bilateral = IProductFactory(factory).supportsInterface(type(IBilateralProductFactory).interfaceId);
        address counterparty = bilateral
            ? IBilateralProductFactory(factory).deploymentCounterparty(productPayload)
            : address(0);
        for (uint256 i; i < tradeRequestIds.length; ++i) {
            bytes32 id = tradeRequestIds[i];
            TradeRequest storage request = _requests[id];
            if (request.status != TradeRequestStatus.Active) revert InvalidTradeRequestStatus(id, request.status);
            if (request.productDefinitionId != definitionId || request.productDefinitionVersion != version) {
                revert MismatchedRequest(id);
            }
            if (bilateral && request.requester != counterparty) {
                revert RequestCounterpartyMismatch(id, request.requester, counterparty);
            }
            _requireOfferingCounterparty(definitionId, version, request.requester);
            _close(id, request, TradeRequestStatus.Fulfilled);
        }
        product = productRegistry.createProduct(definitionId, version, productPayload);
        for (uint256 i; i < tradeRequestIds.length; ++i) {
            bytes32 id = tradeRequestIds[i];
            _requests[id].product = product;
            emit TradeRequestFulfilled(id, product);
        }
    }

    /// @notice Create a new product directly, without preceding requests.
    function createProduct(
        bytes32 productDefinitionId, uint256 expectedVersion, bytes calldata productPayload
    ) external onlyTrader nonReentrant returns (address product) {
        _requireActiveDefinition(productDefinitionId, expectedVersion);
        _requireActiveOffering(productDefinitionId, expectedVersion);
        return productRegistry.createProduct(productDefinitionId, expectedVersion, productPayload);
    }

    /// @notice Returns the original request, its effective status, and any product created in response.
    /// @dev Open requests expire when the offering or definition retires, or the definition version changes. Their original payload remains readable.
    function tradeRequestState(bytes32 tradeRequestId) external view returns (TradeRequest memory state) {
        TradeRequest storage request = _requests[tradeRequestId];
        if (request.status == TradeRequestStatus.Unknown) revert UnknownTradeRequest(tradeRequestId);
        state = request;
        state.status = _status(request);
    }

    /// @notice Active request ids for this recipient and the current definition revision.
    function getActiveTradeRequests(bytes32 productDefinitionId) external view returns (bytes32[] memory) {
        IProductDefinitionRegistry.ProductDefinitionState memory definition = productRegistry.productDefinitionState(productDefinitionId);
        if (!_isFulfillable(definition)) return new bytes32[](0);
        return _activeRequests[productDefinitionId][definition.version].values();
    }

    function _requester() private view returns (address) {
        address principal = participantRegistry.participantOfProgram(msg.sender);
        if (principal != address(0)) {
            _requireActiveProgram(msg.sender);
            return principal;
        }
        return msg.sender;
    }

    function _recipient(address program) private view returns (TradeableProductProgram) {
        _requireActiveProgram(program);
        return TradeableProductProgram(program);
    }

    function _requireActiveProgram(address program) private view {
        if (!participantRegistry.isActiveProgram(program, address(productRegistry))) revert UnknownProgram(program);
    }

    /// @dev A pause still allows maintenance of the whitelist, document and indication.
    function _requireOpenOffering(bytes32 definitionId, uint256 version) private view returns (OfferingStatus status) {
        status = offerings[definitionId][version].status;
        if (status == OfferingStatus.Unknown) revert UnknownOffering(definitionId, version);
        if (status == OfferingStatus.Retired) revert OfferingNotActive(definitionId, version, status);
    }

    function _requireActiveOffering(bytes32 definitionId, uint256 version) private view {
        OfferingStatus status = _requireOpenOffering(definitionId, version);
        if (status != OfferingStatus.Active) revert OfferingNotActive(definitionId, version, status);
    }

    function _requireOfferingCounterparty(bytes32 definitionId, uint256 version, address party) private view {
        if (!_isOfferingParticipant(definitionId, version, party)) revert ParticipantNotEligible(party, definitionId);
    }

    function _isOfferingParticipant(bytes32 definitionId, uint256 version, address party) private view returns (bool) {
        return _whitelists[definitionId][version].contains(party) && participantRegistry.isActiveParticipant(party);
    }

    function _requireActiveParticipant(address party, bytes32 definitionId) private view {
        if (!participantRegistry.isActiveParticipant(party)) revert ParticipantNotEligible(party, definitionId);
    }

    function _requireActiveDefinition(bytes32 definitionId, uint256 expectedVersion) private view {
        IProductDefinitionRegistry.ProductDefinitionState memory definition = productRegistry.productDefinitionState(definitionId);
        if (definition.status != IProductDefinitionRegistry.ProductDefinitionStatus.Active) {
            revert IProductDefinitionRegistry.ProductDefinitionNotActive(definitionId, definition.status);
        }
        if (definition.version != expectedVersion) revert WrongDefinitionVersion(expectedVersion, definition.version);
    }

    function _isFulfillable(IProductDefinitionRegistry.ProductDefinitionState memory definition) private view returns (bool) {
        OfferingStatus status = offerings[definition.productDefinitionId][definition.version].status;
        return (status == OfferingStatus.Active || status == OfferingStatus.Suspended)
            && (definition.status == IProductDefinitionRegistry.ProductDefinitionStatus.Active
                || definition.status == IProductDefinitionRegistry.ProductDefinitionStatus.Suspended);
    }

    function _status(TradeRequest storage request) private view returns (TradeRequestStatus) {
        if (request.status != TradeRequestStatus.Active) return request.status;
        IProductDefinitionRegistry.ProductDefinitionState memory definition = productRegistry.productDefinitionState(request.productDefinitionId);
        if (definition.version != request.productDefinitionVersion || !_isFulfillable(definition)) {
            return TradeRequestStatus.Expired;
        }
        return TradeRequestStatus.Active;
    }

    function _activeRequest(bytes32 id) private view returns (TradeRequest storage request) {
        request = _requests[id];
        if (request.status == TradeRequestStatus.Unknown) revert UnknownTradeRequest(id);
        TradeRequestStatus status = _status(request);
        if (status != TradeRequestStatus.Active) revert InvalidTradeRequestStatus(id, status);
    }

    function _close(bytes32 id, TradeRequest storage request, TradeRequestStatus status) private {
        request.status = status;
        _activeRequests[request.productDefinitionId][request.productDefinitionVersion].remove(id);
    }
}
