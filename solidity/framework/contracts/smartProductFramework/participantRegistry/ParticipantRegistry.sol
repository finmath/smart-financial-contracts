// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IParticipantRegistry} from "./IParticipantRegistry.sol";
import {IProductDefinitionRegistry} from "../productDefinitionRegistry/IProductDefinitionRegistry.sol";
import {TradeableProductProgram} from "../trading/TradeableProductProgram.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title ParticipantRegistry
 * @notice Participant identity, lifecycle and directory of participant-controlled programs.
 * @dev Can be deployed before any product catalog.
 *      Ownership uses OpenZeppelin Ownable2Step.
 *
 * @author Raphael Prandtl
 */
contract ParticipantRegistry is IParticipantRegistry, Ownable2Step {
    using EnumerableSet for EnumerableSet.AddressSet;

    // ------------------------------ Storage ------------------------------ */

    mapping(address program => address participant) public override participantOfProgram;
    mapping(address participant => EnumerableSet.AddressSet) private _activePrograms;

    /// @dev The same Participant type is used for storage and getParticipant's return value.
    mapping(address => Participant) private _participants;
    mapping(address => ParticipantDataProposal) private _pendingParticipantData;
    mapping(address => uint256) private _proposalRevisions;
    mapping(address => bool) private _hasConfirmedData;
    uint256 public override ownershipEpoch;

    // ------------------------------ Constructor ------------------------------ */

    /// @param owner_ Initial owner authorized to manage participants.
    constructor(address owner_) {
        _transferOwnership(owner_);
    }

    // ------------------------------ Program Directory ------------------------------ */

    function createProgram(address productRegistry) external override returns (address program) {
        if (_participants[msg.sender].status != ParticipantStatus.Active) revert ParticipantNotActive(msg.sender);
        if (productRegistry.code.length == 0 || IProductDefinitionRegistry(productRegistry).participantRegistryAddress() != address(this)) {
            revert InvalidProductRegistry(productRegistry);
        }
        program = address(new TradeableProductProgram(msg.sender, productRegistry, this));
        participantOfProgram[program] = msg.sender;
        _activePrograms[msg.sender].add(program);
        emit ProgramCreated(msg.sender, program, productRegistry);
    }

    function setProgramActive(address program, bool active) external override {
        if (participantOfProgram[program] != msg.sender) revert NotProgramController(program);
        if (active && _participants[msg.sender].status != ParticipantStatus.Active) revert ParticipantNotActive(msg.sender);
        bool changed = active ? _activePrograms[msg.sender].add(program) : _activePrograms[msg.sender].remove(program);
        if (changed) emit ProgramStatusChanged(program, active);
    }

    function activeProgramsOf(address participant) external view override returns (address[] memory) {
        return _activePrograms[participant].values();
    }

    function isActiveProgram(address program, address productRegistry) external view override returns (bool) {
        return _activePrograms[participantOfProgram[program]].contains(program)
            && address(TradeableProductProgram(program).productRegistry()) == productRegistry;
    }

    // ------------------------------ Participant Lifecycle Management ------------------------------ */

    function registerParticipant(ParticipantRegistrationParams calldata params) external override onlyOwner {
        _validateRegistrationParams(params);

        address participant = params.participant;
        Participant storage stored = _participants[participant];
        if (stored.status != ParticipantStatus.Unknown) {
            revert ParticipantAlreadyRegistered(participant);
        }

        uint64 nowTs = uint64(block.timestamp);
        stored.status = ParticipantStatus.Pending;
        stored.registeredAt = nowTs;
        stored.updatedAt = nowTs;

        emit ParticipantRegistered(participant);
        emit ParticipantStatusChanged(participant, ParticipantStatus.Unknown, ParticipantStatus.Pending);
        _proposeParticipantData(params);
    }

    function updateParticipant(ParticipantRegistrationParams calldata params) external override onlyOwner {
        _validateRegistrationParams(params);

        _requireNotRevoked(params.participant, _existingParticipant(params.participant));
        _proposeParticipantData(params);
    }

    function confirmParticipantData(uint256 expectedRevision, bytes32 expectedDataHash) external override {
        address participant = _msgSender();
        Participant storage stored = _existingParticipant(participant);
        _requireNotRevoked(participant, stored);
        ParticipantDataProposal storage proposal = _currentProposal(participant);
        if (proposal.revision != expectedRevision || proposal.dataHash != expectedDataHash) {
            revert InvalidParticipantDataConfirmation(participant);
        }

        stored.lei = proposal.lei;
        stored.bic = proposal.bic;
        stored.updatedAt = uint64(block.timestamp);
        _hasConfirmedData[participant] = true;
        delete _pendingParticipantData[participant];

        // A participant may approve its data while suspended, but cannot lift an owner-imposed suspension.
        if (stored.status == ParticipantStatus.Pending) {
            stored.status = ParticipantStatus.Active;
            emit ParticipantStatusChanged(participant, ParticipantStatus.Pending, ParticipantStatus.Active);
        }
        emit ParticipantUpdated(participant);
        emit ParticipantDataConfirmed(participant, expectedRevision, expectedDataHash);
    }

    function cancelParticipantDataProposal(address participant, uint256 expectedRevision) external override {
        if (_msgSender() != owner() && _msgSender() != participant) {
            revert UnauthorizedParticipantDataAction(participant);
        }
        _existingParticipant(participant);
        if (_currentProposal(participant).revision != expectedRevision) {
            revert InvalidParticipantDataConfirmation(participant);
        }
        delete _pendingParticipantData[participant];
        emit ParticipantDataProposalCancelled(participant, expectedRevision);
    }

    function setParticipantStatus(address participant, ParticipantStatus newStatus) external override onlyOwner {
        Participant storage stored = _existingParticipant(participant);
        ParticipantStatus oldStatus = stored.status;
        if (oldStatus == newStatus) {
            return;
        }

        _validateStatusTransition(oldStatus, newStatus);
        if (newStatus == ParticipantStatus.Active && !_hasConfirmedData[participant]) {
            revert ParticipantDataNotConfirmed(participant);
        }

        if (newStatus == ParticipantStatus.Revoked && _pendingParticipantData[participant].revision != 0) {
            emit ParticipantDataProposalCancelled(participant, _pendingParticipantData[participant].revision);
            delete _pendingParticipantData[participant];
        }

        stored.status = newStatus;
        stored.updatedAt = uint64(block.timestamp);

        emit ParticipantStatusChanged(participant, oldStatus, newStatus);
    }

    // ------------------------------ Participant Read API ------------------------------ */

    function getParticipant(address participant) external view override returns (Participant memory) {
        return _existingParticipant(participant);
    }

    function getPendingParticipantData(address participant) external view override returns (ParticipantDataProposal memory) {
        _existingParticipant(participant);
        return _currentProposal(participant);
    }

    function participantStatus(address participant) external view override returns (ParticipantStatus) {
        return _participants[participant].status;
    }

    // ------------------------------ Participant Validation API ------------------------------ */

    function isRegisteredParticipant(address participant) external view override returns (bool) {
        return _participants[participant].status != ParticipantStatus.Unknown;
    }

    function isEligibleParticipant(address participant, bytes32 productDefinitionId) external view override returns (bool) {
        Participant storage stored = _participants[participant];
        if (stored.status != ParticipantStatus.Active) {
            return false;
        }
        return _isEligibleForProductDefinition(participant, productDefinitionId, stored);
    }

    // ------------------------------ Business Rules ------------------------------ */

    /**
     * @dev First version: every Active participant is eligible for every definition.
     *      Derived implementations can use the participant address, definition or data.
     */
    function _isEligibleForProductDefinition(address, bytes32, Participant storage) internal view virtual returns (bool) {
        return true;
    }

    /**
     * @dev Disallows owner transitions to Unknown/Pending and away from terminal Revoked.
     *      An unchanged status is handled as a no-op by setParticipantStatus.
     */
    function _validateStatusTransition(ParticipantStatus oldStatus, ParticipantStatus newStatus) internal pure virtual {
        if (newStatus == ParticipantStatus.Unknown || newStatus == ParticipantStatus.Pending || oldStatus == ParticipantStatus.Revoked) {
            revert InvalidStatusTransition(oldStatus, newStatus);
        }
    }

    // ------------------------------ Internal Validation Helpers ------------------------------ */

    function _proposeParticipantData(ParticipantRegistrationParams calldata params) private {
        uint256 revision = ++_proposalRevisions[params.participant];
        bytes32 dataHash = keccak256(abi.encode(
            block.chainid, address(this), params.participant, revision, ownershipEpoch, params.lei, params.bic
        ));
        _pendingParticipantData[params.participant] = ParticipantDataProposal(
            revision, ownershipEpoch, dataHash, params.lei, params.bic
        );
        emit ParticipantDataProposed(params.participant, revision, dataHash);
    }

    function _currentProposal(address participant) private view returns (ParticipantDataProposal storage proposal) {
        proposal = _pendingParticipantData[participant];
        if (proposal.revision == 0 || proposal.ownershipEpoch != ownershipEpoch) {
            revert NoPendingParticipantData(participant);
        }
    }

    function _requireNotRevoked(address participant, Participant storage stored) private view {
        if (stored.status == ParticipantStatus.Revoked) {
            revert RevokedParticipant(participant);
        }
    }

    /// @dev Invalidate outstanding proposals without iteration, including owner A -> B -> A and renunciation.
    function _transferOwnership(address newOwner) internal override {
        super._transferOwnership(newOwner);
        ++ownershipEpoch;
    }

    /**
     * @dev Preserves the original address, LEI and BIC requirements.
     *      Neither LEI nor BIC format is validated by this baseline implementation.
     *      Override to impose additional identity-data requirements.
     */
    function _validateRegistrationParams(ParticipantRegistrationParams calldata params) internal pure virtual {
        if (params.participant == address(0)) {
            revert ZeroAddress("participant");
        }
        if (bytes(params.lei).length == 0) {
            revert EmptyString("lei");
        }
        if (bytes(params.bic).length == 0) {
            revert EmptyString("bic");
        }
    }

    function _existingParticipant(address participant) internal view returns (Participant storage storedParticipant) {
        storedParticipant = _participants[participant];
        if (storedParticipant.status == ParticipantStatus.Unknown) {
            revert UnknownParticipant(participant);
        }
    }
}
