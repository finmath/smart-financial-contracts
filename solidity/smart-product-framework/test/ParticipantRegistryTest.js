import hre from "hardhat";
import { expect } from "chai";

describe("ParticipantRegistry identity approval", function () {
    let ethers, registry, owner, participant, other, nextOwner;
    const LEI = "529900T8BM49AURSDO55";
    const BIC = "MARKDEFFXXX";
    const NEXT_BIC = "DEUTDEFFXXX";
    const UNKNOWN = 0n, PENDING = 1n, ACTIVE = 2n, SUSPENDED = 3n, REVOKED = 4n;

    beforeEach(async function () {
        ({ ethers } = await hre.network.create());
        [owner, participant, other, nextOwner] = await ethers.getSigners();
        registry = await (await ethers.getContractFactory("ParticipantRegistry")).deploy(owner.address);
        await registry.waitForDeployment();
    });

    async function propose(signer = participant, bic = BIC) {
        await registry.registerParticipant({ participant: signer.address, lei: LEI, bic });
        return registry.getPendingParticipantData(signer.address);
    }

    async function hash(proposal, signer = participant, bic = BIC, domain = {}) {
        const { chainId } = await ethers.provider.getNetwork();
        return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
            ["uint256", "address", "address", "uint256", "uint256", "string", "string"],
            [domain.chainId ?? chainId, domain.registry ?? registry.target,
                domain.participant ?? signer.address, proposal.revision, proposal.ownershipEpoch, LEI, bic]
        ));
    }

    async function confirm(proposal, signer = participant, bic = BIC) {
        return registry.connect(signer).confirmParticipantData(proposal.revision, await hash(proposal, signer, bic));
    }

    async function activate() {
        await confirm(await propose());
    }

    it("keeps the public status ordinals ordered Unknown, Pending, Active, Suspended, Revoked", async function () {
        const statuses = [await registry.participantStatus(participant.address)];
        expect(await registry.isActiveParticipant(participant.address)).to.equal(false);
        const proposal = await propose();
        statuses.push(await registry.participantStatus(participant.address));
        expect(await registry.isActiveParticipant(participant.address)).to.equal(false);
        await confirm(proposal);
        statuses.push(await registry.participantStatus(participant.address));
        expect(await registry.isActiveParticipant(participant.address)).to.equal(true);
        await registry.setParticipantStatus(participant.address, SUSPENDED);
        statuses.push(await registry.participantStatus(participant.address));
        expect(await registry.isActiveParticipant(participant.address)).to.equal(false);
        await registry.setParticipantStatus(participant.address, REVOKED);
        statuses.push(await registry.participantStatus(participant.address));
        expect(await registry.isActiveParticipant(participant.address)).to.equal(false);
        expect(statuses).to.deep.equal([0n, 1n, 2n, 3n, 4n]);
    });

    it("registers pending without publishing unapproved identity or granting eligibility", async function () {
        await expect(registry.registerParticipant({ participant: participant.address, lei: LEI, bic: BIC }))
            .to.emit(registry, "ParticipantStatusChanged").withArgs(participant.address, UNKNOWN, PENDING);
        const stored = await registry.getParticipant(participant.address);
        expect(stored.status).to.equal(PENDING);
        expect(stored.lei).to.equal("");
        expect(stored.bic).to.equal("");
        expect(stored.registeredAt).to.be.greaterThan(0n);
        expect(await registry.isRegisteredParticipant(participant.address)).to.equal(true);
        expect(await registry.isActiveParticipant(participant.address)).to.equal(false);
        const proposal = await registry.getPendingParticipantData(participant.address);
        expect(proposal.lei).to.equal(LEI);
        expect(proposal.bic).to.equal(BIC);
        expect(proposal.dataHash).to.equal(await hash(proposal));
        await expect(registry.setParticipantStatus(participant.address, ACTIVE))
            .to.be.revertedWithCustomError(registry, "ParticipantDataNotConfirmed");
    });

    it("only the owner can register or propose changes; participants cannot submit a chosen BIC", async function () {
        const params = { participant: participant.address, lei: LEI, bic: NEXT_BIC };
        await expect(registry.connect(participant).registerParticipant(params))
            .to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount").withArgs(participant.address);
        await activate();
        await expect(registry.connect(participant).updateParticipant(params))
            .to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount").withArgs(participant.address);
        await expect(registry.connect(other).updateParticipant(params))
            .to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount").withArgs(other.address);
        expect((await registry.getParticipant(participant.address)).bic).to.equal(BIC);
    });

    it("requires the exact participant and reviewed data, then activates once", async function () {
        const proposal = await propose();
        await expect(registry.confirmParticipantData(proposal.revision, proposal.dataHash))
            .to.be.revertedWithCustomError(registry, "UnknownParticipant").withArgs(owner.address);
        await propose(other);
        await expect(registry.connect(other).confirmParticipantData(proposal.revision, proposal.dataHash))
            .to.be.revertedWithCustomError(registry, "InvalidParticipantDataConfirmation");
        await expect(registry.connect(participant).confirmParticipantData(proposal.revision, await hash(proposal, participant, NEXT_BIC)))
            .to.be.revertedWithCustomError(registry, "InvalidParticipantDataConfirmation");
        await expect(confirm(proposal)).to.emit(registry, "ParticipantDataConfirmed")
            .withArgs(participant.address, proposal.revision, proposal.dataHash);
        const stored = await registry.getParticipant(participant.address);
        expect(stored.status).to.equal(ACTIVE);
        expect(stored.lei).to.equal(LEI);
        expect(stored.bic).to.equal(BIC);
        expect(await registry.isActiveParticipant(participant.address)).to.equal(true);
        await expect(confirm(proposal)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
        await expect(registry.getPendingParticipantData(participant.address)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
    });

    it("binds the digest to chain, registry and participant", async function () {
        const proposal = await propose();
        const { chainId } = await ethers.provider.getNetwork();
        for (const domain of [{ chainId: chainId + 1n }, { registry: other.address }, { participant: other.address }]) {
            await expect(registry.connect(participant).confirmParticipantData(proposal.revision, await hash(proposal, participant, BIC, domain)))
                .to.be.revertedWithCustomError(registry, "InvalidParticipantDataConfirmation");
        }
    });

    it("retains the complete confirmed record until an update is approved", async function () {
        await activate();
        const original = await registry.getParticipant(participant.address);
        await expect(registry.updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC }))
            .not.to.emit(registry, "ParticipantUpdated");
        expect(await registry.getParticipant(participant.address)).to.deep.equal(original);
        const proposal = await registry.getPendingParticipantData(participant.address);
        expect(proposal.revision).to.equal(2n);
        await expect(confirm(proposal, participant, NEXT_BIC)).to.emit(registry, "ParticipantUpdated").withArgs(participant.address);
        const updated = await registry.getParticipant(participant.address);
        expect(updated.bic).to.equal(NEXT_BIC);
        expect(updated.registeredAt).to.equal(original.registeredAt);
        expect(updated.updatedAt).to.be.greaterThan(original.updatedAt);
        expect(updated.status).to.equal(ACTIVE);
    });

    it("rejects an approval raced by proposal replacement, even if the values are the same", async function () {
        const original = await propose();
        await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: BIC });
        const replacement = await registry.getPendingParticipantData(participant.address);
        expect(replacement.revision).to.equal(original.revision + 1n);
        expect(replacement.dataHash).not.to.equal(original.dataHash);
        await expect(confirm(original)).to.be.revertedWithCustomError(registry, "InvalidParticipantDataConfirmation");
        await expect(registry.connect(participant).confirmParticipantData(replacement.revision, original.dataHash))
            .to.be.revertedWithCustomError(registry, "InvalidParticipantDataConfirmation");
        await confirm(replacement);
    });

    for (const who of ["owner", "participant"]) {
        it(`allows ${who} to cancel, preserves the record and never reuses a cancelled revision`, async function () {
            await activate();
            const original = await registry.getParticipant(participant.address);
            await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC });
            const proposal = await registry.getPendingParticipantData(participant.address);
            await expect(registry.connect(who === "owner" ? owner : participant).cancelParticipantDataProposal(participant.address, proposal.revision))
                .to.emit(registry, "ParticipantDataProposalCancelled").withArgs(participant.address, proposal.revision);
            expect(await registry.getParticipant(participant.address)).to.deep.equal(original);
            await expect(confirm(proposal, participant, NEXT_BIC)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
            await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC });
            const replacement = await registry.getPendingParticipantData(participant.address);
            expect(replacement.revision).to.equal(proposal.revision + 1n);
            await expect(confirm(proposal, participant, NEXT_BIC)).to.be.revertedWithCustomError(registry, "InvalidParticipantDataConfirmation");
        });
    }

    it("rejects cancellation by a third party or using an obsolete revision", async function () {
        const proposal = await propose();
        await expect(registry.connect(other).cancelParticipantDataProposal(participant.address, proposal.revision))
            .to.be.revertedWithCustomError(registry, "UnauthorizedParticipantDataAction");
        await expect(registry.cancelParticipantDataProposal(participant.address, proposal.revision + 1n))
            .to.be.revertedWithCustomError(registry, "InvalidParticipantDataConfirmation");
        await confirm(proposal);
    });

    it("can repropose a cancelled initial registration without releasing the participant address", async function () {
        const proposal = await propose();
        await registry.connect(participant).cancelParticipantDataProposal(participant.address, proposal.revision);
        expect(await registry.participantStatus(participant.address)).to.equal(PENDING);
        await expect(propose()).to.be.revertedWithCustomError(registry, "ParticipantAlreadyRegistered");
        await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC });
        await confirm(await registry.getPendingParticipantData(participant.address), participant, NEXT_BIC);
        expect(await registry.participantStatus(participant.address)).to.equal(ACTIVE);
    });

    for (const alreadyConfirmed of [false, true]) {
        it(`keeps an owner suspension effective when confirming ${alreadyConfirmed ? "updated" : "initial"} identity`, async function () {
            if (alreadyConfirmed) {
                await activate();
                await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC });
            } else {
                await propose(participant, NEXT_BIC);
            }
            const proposal = await registry.getPendingParticipantData(participant.address);
            await registry.setParticipantStatus(participant.address, SUSPENDED);
            if (!alreadyConfirmed) {
                await expect(registry.setParticipantStatus(participant.address, ACTIVE))
                    .to.be.revertedWithCustomError(registry, "ParticipantDataNotConfirmed");
            }
            await confirm(proposal, participant, NEXT_BIC);
            expect(await registry.participantStatus(participant.address)).to.equal(SUSPENDED);
            expect((await registry.getParticipant(participant.address)).bic).to.equal(NEXT_BIC);
            expect(await registry.isActiveParticipant(participant.address)).to.equal(false);
            await expect(registry.connect(participant).setParticipantStatus(participant.address, ACTIVE))
                .to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount").withArgs(participant.address);
            await registry.setParticipantStatus(participant.address, ACTIVE);
            expect(await registry.participantStatus(participant.address)).to.equal(ACTIVE);
        });
    }

    for (const alreadyConfirmed of [false, true]) {
        it(`makes revocation terminal for ${alreadyConfirmed ? "confirmed" : "pending"} participants`, async function () {
            if (alreadyConfirmed) {
                await activate();
                await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: BIC });
            } else {
                await propose();
            }
            const proposal = await registry.getPendingParticipantData(participant.address);
            await registry.setParticipantStatus(participant.address, REVOKED);
            await expect(confirm(proposal)).to.be.revertedWithCustomError(registry, "RevokedParticipant");
            await expect(registry.updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC }))
                .to.be.revertedWithCustomError(registry, "RevokedParticipant");
            await expect(registry.getPendingParticipantData(participant.address)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
            for (const status of [ACTIVE, SUSPENDED, PENDING, UNKNOWN]) {
                await expect(registry.setParticipantStatus(participant.address, status))
                    .to.be.revertedWithCustomError(registry, "InvalidStatusTransition");
            }
            expect(await registry.isRegisteredParticipant(participant.address)).to.equal(true);
            expect(await registry.isActiveParticipant(participant.address)).to.equal(false);
        });
    }

    it("prevents owner resets to Unknown or Pending", async function () {
        await activate();
        for (const status of [UNKNOWN, PENDING]) {
            await expect(registry.setParticipantStatus(participant.address, status))
                .to.be.revertedWithCustomError(registry, "InvalidStatusTransition");
        }
    });

    it("keeps proposals valid while ownership transfer is only pending", async function () {
        const proposal = await propose();
        await registry.transferOwnership(nextOwner.address);
        expect(await registry.ownershipEpoch()).to.equal(proposal.ownershipEpoch);
        await confirm(proposal);
        expect(await registry.participantStatus(participant.address)).to.equal(ACTIVE);
    });

    it("invalidates proposals across completed ownership transfers, even A -> B -> A", async function () {
        const proposal = await propose();
        await registry.transferOwnership(nextOwner.address);
        await registry.connect(nextOwner).acceptOwnership();
        expect(await registry.ownershipEpoch()).to.equal(proposal.ownershipEpoch + 1n);
        await expect(confirm(proposal)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
        await registry.connect(nextOwner).transferOwnership(owner.address);
        await registry.acceptOwnership();
        expect(await registry.ownershipEpoch()).to.equal(proposal.ownershipEpoch + 2n);
        await expect(registry.getPendingParticipantData(participant.address)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
        await expect(confirm(proposal)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
        await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: BIC });
        const replacement = await registry.getPendingParticipantData(participant.address);
        expect(replacement.revision).to.equal(proposal.revision + 1n);
        await confirm(replacement);
    });

    it("preserves confirmed identity across ownership handover while requiring the new owner's proposal", async function () {
        await activate();
        const original = await registry.getParticipant(participant.address);
        await registry.updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC });
        await registry.transferOwnership(nextOwner.address);
        await registry.connect(nextOwner).acceptOwnership();
        expect(await registry.getParticipant(participant.address)).to.deep.equal(original);
        await registry.connect(nextOwner).updateParticipant({ participant: participant.address, lei: LEI, bic: NEXT_BIC });
        await confirm(await registry.getPendingParticipantData(participant.address), participant, NEXT_BIC);
        expect((await registry.getParticipant(participant.address)).bic).to.equal(NEXT_BIC);
    });

    it("invalidates pending proposals on ownership renunciation", async function () {
        const proposal = await propose();
        await registry.renounceOwnership();
        expect(await registry.ownershipEpoch()).to.equal(proposal.ownershipEpoch + 1n);
        await expect(confirm(proposal)).to.be.revertedWithCustomError(registry, "NoPendingParticipantData");
    });

    it("retains basic registration validation and unknown-participant behavior", async function () {
        await expect(registry.registerParticipant({ participant: ethers.ZeroAddress, lei: LEI, bic: BIC }))
            .to.be.revertedWithCustomError(registry, "ZeroAddress");
        for (const field of ["lei", "bic"]) {
            await expect(registry.registerParticipant({ participant: participant.address, lei: LEI, bic: BIC, [field]: "" }))
                .to.be.revertedWithCustomError(registry, "EmptyString").withArgs(field);
        }
        await expect(registry.updateParticipant({ participant: participant.address, lei: LEI, bic: BIC }))
            .to.be.revertedWithCustomError(registry, "UnknownParticipant");
        await expect(registry.getParticipant(participant.address)).to.be.revertedWithCustomError(registry, "UnknownParticipant");
        expect(await registry.participantStatus(participant.address)).to.equal(UNKNOWN);
        expect(await registry.isRegisteredParticipant(participant.address)).to.equal(false);
    });
});
