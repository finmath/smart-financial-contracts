// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IParticipantRegistry} from "../participantRegistry/IParticipantRegistry.sol";
import {TradeableProductProgram, ITradingContractDirectory} from "./TradeableProductProgram.sol";

/// @notice Creates and identifies the canonical trading contract of each registered participant.
contract TradingContractFactory is ITradingContractDirectory {
    address public immutable productRegistry;
    IParticipantRegistry public immutable participantRegistry;
    mapping(address participant => address tradingContract) public override tradingContractOf;
    mapping(address tradingContract => address participant) public override participantOf;

    event TradingContractCreated(address indexed participant, address indexed tradingContract);
    error ParticipantNotActive(address participant);
    error TradingContractAlreadyExists(address participant);

    constructor(address productRegistry_, address participantRegistry_) {
        productRegistry = productRegistry_;
        participantRegistry = IParticipantRegistry(participantRegistry_);
    }

    /// @notice An active participant opts in by creating its own directly addressable trading contract.
    function createTradingContract() external returns (address tradingContract) {
        if (tradingContractOf[msg.sender] != address(0)) revert TradingContractAlreadyExists(msg.sender);
        if (participantOf[msg.sender] != address(0) || participantRegistry.participantStatus(msg.sender) != IParticipantRegistry.ParticipantStatus.Active) {
            revert ParticipantNotActive(msg.sender);
        }
        tradingContract = address(new TradeableProductProgram(msg.sender, productRegistry, participantRegistry));
        tradingContractOf[msg.sender] = tradingContract;
        participantOf[tradingContract] = msg.sender;
        emit TradingContractCreated(msg.sender, tradingContract);
    }
}
