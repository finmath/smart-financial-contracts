import { expect } from "chai";
import { AbiCoder, keccak256 } from "ethers";

/** Confirms the fixture's reviewed literals, never bank details copied blindly from a proposal. */
export async function confirmReviewedParticipantData(registry, participant, expectedLei, expectedBic) {
    const pending = await registry.getPendingParticipantData(participant.address);
    expect(pending.lei).to.equal(expectedLei);
    expect(pending.bic).to.equal(expectedBic);
    const { chainId } = await registry.runner.provider.getNetwork();
    const expectedHash = keccak256(AbiCoder.defaultAbiCoder().encode(
        ["uint256", "address", "address", "uint256", "uint256", "string", "string"],
        [chainId, registry.target, participant.address, pending.revision, pending.ownershipEpoch, expectedLei, expectedBic]
    ));
    expect(pending.dataHash).to.equal(expectedHash);
    await (await registry.connect(participant).confirmParticipantData(pending.revision, expectedHash)).wait();
}

export async function createProgram(ethers, registry, participant, catalog) {
    const tx = await registry.connect(participant).createProgram(catalog.target);
    const receipt = await tx.wait();
    const event = receipt.logs.find(log => log.address === registry.target && log.fragment?.name === "ProgramCreated");
    return ethers.getContractAt("TradeableProductProgram", event.args.program, participant);
}
