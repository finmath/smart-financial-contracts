// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Existing contracts selected by a fixed-rate-bond example factory.
struct BondSettlementModules {
    address paymentContract;
    address assetToken;
}

/// @dev Participant oracles configured on the selected payment module.
interface IPaymentOracleConfiguration {
    function oracleOf(address participant) external view returns (address);
}

/// @dev Optional revision for consumers caching the bond's represented state.
interface IVersionedPaymentOracleConfiguration {
    function oracleConfigurationVersion() external view returns (uint256);
}
