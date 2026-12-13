// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Offering information an issued product can read from its originating program.
interface IProductOffering {
    function offerings(bytes32 definitionId, uint256 version)
        external view returns (address currentLegalDocument, address productIndication, bytes32 indicationId);

    function isEligibleCounterparty(bytes32 definitionId, uint256 version, address party) external view returns (bool);
}
