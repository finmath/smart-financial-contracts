// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.19;

import {
    IXMLRepresentableStateVersionedHashed,
    IXMLRepresentableState, IRepresentableStateVersioned, IRepresentableStateHashed     // needed for @inheritdoc
} from "@finmath.net/representable-contract-state/contracts/IRepresentableState.sol";

/**
 * @title ArrayStructBindingsTest
 * @notice Minimal test contract for the array-of-struct / tuple[] binding profile.
 *
 * It exposes an array of Settlement structs via
 *
 *     function settlementHistory() external view returns (Settlement[] memory);
 *
 * which has the ABI return type
 *
 *     tuple(uint256,int256)[]
 *
 * and an XML template using
 *
 *     evmstate:call="settlementHistory()(tuple(uint256,int256)[])"
 *     evmstate:item-element="Settlement"
 *     evmstate:item-field="0/1"
 *
 * so that an off-chain renderer can test the tuple-array array binding behaviour.
 */
contract ArrayStructBindingsTest is IXMLRepresentableStateVersionedHashed {

    struct Settlement {
        uint256 time;   // unix timestamp, seconds since epoch
        int256  value;  // scaled by 1e2 (scale=2) for rendering
    }

    address public immutable owner;

    Settlement[] private _settlements;
    uint256 public settlementCount;

    uint256 private _stateVersion;

    event SettlementAdded(uint256 index, uint256 time, int256 value);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor(address _owner) {
        owner = _owner;
        _stateVersion = 1;

        // Optional demo data so that a renderer can immediately show something without
        // having to call performSettlement first.
        _addSettlement(1735776000,  1_000_000);  // 2025-01-02, +10_000.00
        _addSettlement(1738454400,   -250_000);  // 2025-02-02, -2_500.00
        _addSettlement(1740873600,    125_000);  // 2025-03-02, +1_250.00
    }

    function _addSettlement(uint256 time, int256 value) internal {
        _settlements.push(Settlement({ time: time, value: value }));
        settlementCount = _settlements.length;
        _stateVersion += 1;
        emit SettlementAdded(settlementCount - 1, time, value);
    }

    /**
     * Owner-only function to append a new settlement to the history.
     * Intended for manual / script-driven test calls.
     */
    function performSettlement(uint256 time, int256 value) external onlyOwner {
        _addSettlement(time, value);
    }

    /**
     * Returns the full settlement history as an array of structs.
     *
     * ABI return type: tuple(uint256,int256)[]
     */
    function settlementHistory() external view returns (Settlement[] memory) {
        return _settlements;
    }

    // --- IXMLRepresentableState.sol -------------------------------------------------------------

    /// @inheritdoc IXMLRepresentableState
    function stateXmlTemplate() external pure override returns (string memory) {
        // Simple standalone template focusing on the array-of-struct story.
        return
                    "<?xml version='1.0' encoding='UTF-8'?>"
                    "<Settlements"
                    " xmlns='urn:example:settlement-demo'"
                    " xmlns:evmstate='urn:evm:state:1.0'"
                    " evmstate:chain-id=''"
                    " evmstate:contract-address=''"
                    " evmstate:block-number=''>"
                    ""
                    "  <Summary>"
                    "    <Count"
                    "        evmstate:call='settlementCount()(uint256)'"
                    "        evmstate:format='integer'/>"
                    "  </Summary>"
                    ""
                    "  <History"
                    "      evmstate:call='settlementHistory()(tuple(uint256,int256)[])'"
                    "      evmstate:item-element='Settlement'>"
                    ""
                    "    <!-- Template row, cloned once per settlement -->"
                    "    <Settlement>"
                    "      <Time"
                    "          evmstate:item-field='0'"
                    "          evmstate:format='iso8601-datetime'/>"
                    "      <Value"
                    "          evmstate:item-field='1'"
                    "          evmstate:format='decimal'"
                    "          evmstate:scale='2'/>"
                    "    </Settlement>"
                    ""
                    "  </History>"
                    ""
                    "</Settlements>";
    }

    /// @inheritdoc IRepresentableStateVersioned
    function stateVersion() external view override returns (uint256) {
        return _stateVersion;
    }

    /// @inheritdoc IRepresentableStateHashed
    function stateHash() external view override returns (bytes32) {
        // Simple, non-cryptographic demo hash: depends on owner, count and last settlement (if any).
        uint256 lastTime = 0;
        int256 lastValue = 0;
        if (_settlements.length > 0) {
            Settlement storage s = _settlements[_settlements.length - 1];
            lastTime = s.time;
            lastValue = s.value;
        }

        return keccak256(abi.encode(
            owner,
            settlementCount,
            lastTime,
            lastValue
        ));
    }
}
