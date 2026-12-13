// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Offering information a product can read from its originating program.
interface IProductOffering {
    /// @dev Suspended preserves open requests. Retired is final for this program and revision.
    enum OfferingStatus { Unknown, Active, Suspended, Retired }

    error OfferingNotActive(bytes32 definitionId, uint256 version, OfferingStatus status);

    function offerings(bytes32 definitionId, uint256 version)
        external view returns (address currentLegalDocument, address productIndication, bytes32 indicationId, OfferingStatus status);

    /// @notice Participant and program eligibility, independent of whether the offering accepts new business.
    function isEligibleCounterparty(bytes32 definitionId, uint256 version, address party) external view returns (bool);
}
