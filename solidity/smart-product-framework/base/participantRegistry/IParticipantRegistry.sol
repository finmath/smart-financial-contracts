// SPDX-License-Identifier: Apache-2.0
// Smart Product Framework by Christian P. Fries and Raphael Prandtl.
// Original MIT notice for earlier framework contributions in licenses/MIT.txt.
pragma solidity ^0.8.24;

/**
 * @title IParticipantRegistry
 * @notice Manages participant identity, lifecycle and product-definition eligibility.
 * @dev Defines participant onboarding and eligibility independently of products.
 *
 *      Implementations are expected to use Ownable2Step. Ownership functions
 *      belong to that module and are not redeclared here.
 *
 *      A participant is registered whenever its status is not Unknown. Revoked is a
 *      terminal lifecycle status, but does not delete the participant record.
 *      Eligibility is derived, not stored as an explicit per-definition grant.
 *
 * @author Raphael Prandtl
 */
interface IParticipantRegistry {
    // ------------------------------ Enums ------------------------------ */

    /**
     * @notice Lifecycle status of a participant.
     * @dev `Unknown` is the default value and acts as the "not registered"
     *      sentinel. `Revoked` is terminal (see implementation rules).
     */
    enum ParticipantStatus {
        Unknown,
        Pending,
        Active,
        Suspended,
        Revoked
    }

    // ------------------------------ Structs ------------------------------ */

    /**
     * @notice Input for registration or a full update of participant identity data.
     * @param participant Immutable lookup key; not duplicated inside the stored record.
     * @param lei Required, non-empty Legal Entity Identifier.
     * @param bic Required, non-empty Business Identifier Code.
     * @dev Status and timestamps are managed by the registry, not by this input.
     *      updateParticipant proposes replacement of both lei and bic;
     *      This interface does not prescribe identifier-format validation.
     */
    struct ParticipantRegistrationParams {
        address participant;
        string lei;
        string bic;
    }

    /**
     * @notice Canonical participant record, used both in storage and as a read result.
     * @param status Current lifecycle status.
     * @param registeredAt Unix timestamp of initial registration.
     * @param updatedAt Unix timestamp of the last participant-record mutation.
     * @param lei Legal Entity Identifier.
     * @param bic Business Identifier Code.
     */
    struct Participant {
        ParticipantStatus status;
        uint64 registeredAt;
        uint64 updatedAt;
        string lei;
        string bic;
    }

    /// @notice Owner-proposed data awaiting approval by the exact participant address.
    struct ParticipantDataProposal {
        uint256 revision;
        uint256 ownershipEpoch;
        bytes32 dataHash;
        string lei;
        string bic;
    }

    // ------------------------------ Custom Errors ------------------------------ */

    /// @notice Thrown when a required address argument is the zero address.
    error ZeroAddress(string fieldName);
    /// @notice Thrown when a required string argument is empty.
    error EmptyString(string fieldName);
    /// @notice Thrown when referencing a participant not known to the system.
    error UnknownParticipant(address participant);
    /// @notice Thrown when registering a participant that already exists.
    error ParticipantAlreadyRegistered(address participant);
    /// @notice Thrown when a status transition is not allowed (e.g. to Unknown, or away from terminal Revoked).
    error InvalidStatusTransition(ParticipantStatus from, ParticipantStatus to);
    error ParticipantDataNotConfirmed(address participant);
    error NoPendingParticipantData(address participant);
    error InvalidParticipantDataConfirmation(address participant);
    error UnauthorizedParticipantDataAction(address participant);
    error RevokedParticipant(address participant);

    // ------------------------------ Events ------------------------------ */

    /// @notice Emitted when a new participant is registered (initial status Pending).
    event ParticipantRegistered(address indexed participant);
    /// @notice Emitted when participant confirmation makes identity data effective.
    event ParticipantUpdated(address indexed participant);
    event ParticipantDataProposed(address indexed participant, uint256 revision, bytes32 dataHash);
    event ParticipantDataConfirmed(address indexed participant, uint256 revision, bytes32 dataHash);
    event ParticipantDataProposalCancelled(address indexed participant, uint256 revision);
    /**
     * @notice Emitted on every status change, including the initial
     *         Unknown -> Pending transition at registration.
     */
    event ParticipantStatusChanged(address indexed participant, ParticipantStatus oldStatus, ParticipantStatus newStatus);

    event ProgramCreated(address indexed participant, address indexed program, address indexed productRegistry);
    event ProgramStatusChanged(address indexed program, bool active);

    error ParticipantNotActive(address participant);
    error InvalidProductRegistry(address productRegistry);
    error NotProgramController(address program);

    /// @notice An active participant creates and registers a program for the given product catalog.
    function createProgram(address productRegistry) external returns (address program);

    /// @notice The controlling participant can deactivate its program or reactivate it while active.
    function setProgramActive(address program, bool active) external;

    /// @notice Lists the participant's enabled programs across all its catalogs.
    function activeProgramsOf(address participant) external view returns (address[] memory);

    /// @notice Returns the controlling participant, including for a deactivated program.
    function participantOfProgram(address program) external view returns (address);

    /// @notice Checks program registration, enabled status and catalog. Participant eligibility is checked separately.
    function isActiveProgram(address program, address productRegistry) external view returns (bool);

    // ------------------------------ Participant Lifecycle Management ------------------------------ */

    /// @notice Owner registers a Pending participant and proposes its initial identity data.
    function registerParticipant(ParticipantRegistrationParams calldata params) external;

    /// @notice Owner proposes new identity data; confirmed data remain effective until approval.
    function updateParticipant(ParticipantRegistrationParams calldata params) external;

    /**
     * @notice Approves the caller's exact current proposal. No identity data are supplied by the participant.
     * @dev expectedDataHash = keccak256(abi.encode(chainId, registry, participant, revision, ownershipEpoch, lei, bic)).
     *      Compute this from reviewed values. Only Pending transitions to Active; Suspended stays Suspended.
     */
    function confirmParticipantData(uint256 expectedRevision, bytes32 expectedDataHash) external;

    /// @notice Owner or affected participant cancels the exact pending revision, leaving effective data and status unchanged.
    function cancelParticipantDataProposal(address participant, uint256 expectedRevision) external;

    /// @notice Changes a registered participant's status; Revoked is terminal.
    function setParticipantStatus(address participant, ParticipantStatus newStatus) external;

    // ------------------------------ Participant Read API ------------------------------ */

    /// @notice Returns confirmed identity data (empty before first confirmation); reverts for an unknown participant.
    function getParticipant(address participant) external view returns (Participant memory);

    /// @notice Returns the current proposal; reverts if absent or invalidated by an ownership change.
    function getPendingParticipantData(address participant) external view returns (ParticipantDataProposal memory);

    /// @notice Completed ownership transfers and renunciation invalidate proposals from older epochs.
    function ownershipEpoch() external view returns (uint256);

    /// @notice Returns Unknown for an address that has never been registered.
    function participantStatus(address participant) external view returns (ParticipantStatus);

    // ------------------------------ Participant Validation API ------------------------------ */

    /// @notice Returns whether the participant is known, regardless of current status.
    function isRegisteredParticipant(address participant) external view returns (bool);

    /// @notice Returns whether the participant is currently active in this registry.
    function isActiveParticipant(address participant) external view returns (bool);
}
