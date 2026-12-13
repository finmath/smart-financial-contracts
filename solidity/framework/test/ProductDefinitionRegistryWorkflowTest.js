import hre from "hardhat";
import { expect } from "chai";
import { keccak256, toUtf8Bytes, MaxUint256, ZeroAddress, ZeroHash } from "ethers";
import { confirmReviewedParticipantData, createProgram } from "./helpers/participantRegistry.js";

describe("Product definitions and per-party trading", function () {
    let ethers, owner, alice, bob, carol, participants, registry, factory, terms, documentation;
    let aliceDesk, bobDesk;
    const LEI = "00000000000000000098";
    const BIC = "DEMOXXXX";
    const ACTIVE = 1n, SUSPENDED = 2n, RETIRED = 3n;
    const REQUEST = { active: 1n, fulfilled: 2n, withdrawn: 3n, rejected: 4n, expired: 5n };
    const PARTICIPANT = { active: 2n, suspended: 3n, revoked: 4n };

    async function onboard(participant) {
        await participants.registerParticipant({ participant: participant.address, lei: LEI, bic: BIC });
        await confirmReviewedParticipantData(participants, participant, LEI, BIC);
        return createProgram(ethers, participants, participant, registry);
    }

    async function resource(type, mediaType, text) {
        const content = toUtf8Bytes(text);
        const result = await (await ethers.getContractFactory("TextResource")).deploy(
            owner.address, type, mediaType, content, keccak256(content)
        );
        await result.waitForDeployment();
        return result;
    }

    beforeEach(async function () {
        ({ ethers } = await hre.network.create());
        [owner, alice, bob, carol] = await ethers.getSigners();
        participants = await (await ethers.getContractFactory("ParticipantRegistry")).deploy(owner.address);
        await participants.waitForDeployment();
        registry = await (await ethers.getContractFactory("ProductDefinitionRegistry"))
            .deploy(participants.target);
        await registry.waitForDeployment();
        const library = await (await ethers.getContractFactory("ProductLib")).deploy();
        await library.waitForDeployment();
        factory = await (await ethers.getContractFactory("RegistryWorkflowFactoryMock", {
            libraries: { ProductLib: library.target }
        })).deploy(registry.target);
        await factory.waitForDeployment();
        terms = await resource(await factory.productTermsTemplateResourceType(), "application/xml", "<Terms/>");
        documentation = await resource(keccak256(toUtf8Bytes("legal")), "text/plain", "Legal terms");
        aliceDesk = await onboard(alice);
        bobDesk = await onboard(bob);
    });

    function components() {
        return {
            productFactory: factory.target,
            productTermsTemplate: terms.target
        };
    }

    async function publish(name) {
        const definition = await registry.computeProductDefinitionId(name);
        await registry.publishProductDefinition({ name, productDefinition: components() });
        return definition;
    }

    async function offer(program, definition, counterparty, version = 1n) {
        await program.setOffering(definition, version, documentation.target);
        await program.setOfferingParticipant(definition, version, counterparty.address, true);
    }

    async function publishBilateral(name) {
        const definition = await publish(name);
        await offer(bobDesk, definition, alice);
        await offer(aliceDesk, definition, bob);
        return definition;
    }

    async function eventArgs(transaction, contract, eventName) {
        const receipt = await transaction.wait();
        for (const log of receipt.logs) {
            if (log.address.toLowerCase() !== contract.target.toLowerCase()) continue;
            const event = contract.interface.parseLog(log);
            if (event?.name === eventName) return event.args;
        }
        throw new Error(`Missing ${eventName} on ${contract.target}`);
    }

    async function request(recipient, sender, definition, version = 1n, payload = "0x") {
        const tx = await recipient.connect(sender).createTradeRequest(definition, version, payload);
        return (await eventArgs(tx, recipient, "TradeRequested")).tradeRequestId;
    }

    async function activeDefinitionIds() {
        return (await registry.getProductDefinitionStates(0, 100))
            .filter(item => item.status === ACTIVE).map(item => item.productDefinitionId);
    }

    it("publishes and revises definitions using the core factory interface alone", async function () {
        const source = await ethers.getContractAt("IProductSchemaSource", factory.target);
        expect(await factory.supportsInterface(source.interface.getFunction("schemaProvider").selector)).to.equal(false);
        const definition = await publish("Core factory");
        await registry.updateProductDefinition(definition, components());
        expect((await registry.getProductDefinition(definition)).version).to.equal(2n);
    });

    it("tracks active definitions through publication, suspension, reactivation and retirement", async function () {
        expect(await registry.productDefinitionCount()).to.equal(0n);
        expect(await registry.getProductDefinitionStates(0, 100)).to.deep.equal([]);
        const first = await publish("First demo");
        const second = await publish("Second demo");
        const firstPage = await registry.getProductDefinitionStates(0, 1);
        const secondPage = await registry.getProductDefinitionStates(1, 1);
        expect([...firstPage, ...secondPage].map(item => item.productDefinitionId))
            .to.deep.equal([first, second]);
        expect(await registry.getProductDefinitionStates(0, 0)).to.deep.equal([]);
        expect(await registry.getProductDefinitionStates(2, 100)).to.deep.equal([]);
        expect(await registry.getProductDefinitionStates(MaxUint256, MaxUint256)).to.deep.equal([]);
        expect((await registry.getProductDefinitionStates(1, MaxUint256))
            .map(item => item.productDefinitionId)).to.deep.equal([second]);
        expect(await registry.productDefinitionCount()).to.equal(2n);
        expect(await activeDefinitionIds()).to.have.members([first, second]);
        expect((await registry.getProductDefinition(first)).name).to.equal("First demo");
        expect((await registry.getProductDefinition(second)).name).to.equal("Second demo");

        await registry.setProductDefinitionStatus(first, SUSPENDED);
        expect(await activeDefinitionIds()).to.deep.equal([second]);
        await registry.setProductDefinitionStatus(first, ACTIVE);
        expect(await activeDefinitionIds()).to.have.members([first, second]);
        await registry.setProductDefinitionStatus(second, RETIRED);
        expect(await activeDefinitionIds()).to.deep.equal([first]);
        expect(await registry.getProductDefinitionStatus(second)).to.equal(RETIRED);
        expect((await registry.getProductDefinitionStates(0, 100)).map(item => item.status))
            .to.deep.equal([ACTIVE, RETIRED]);
    });

    it("lets a participant manage several programs and keeps each program bound to its catalog", async function () {
        const second = await createProgram(ethers, participants, alice, registry);
        expect(await participants.activeProgramsOf(alice.address)).to.have.members([aliceDesk.target, second.target]);
        expect(await participants.activeProgramsOf(owner.address)).to.deep.equal([]);
        expect(await participants.participantOfProgram(second.target)).to.equal(alice.address);
        expect(await second.participant()).to.equal(alice.address);
        const other = await (await ethers.getContractFactory("ProductDefinitionRegistry")).deploy(participants.target);
        const otherProgram = await createProgram(ethers, participants, alice, other);
        expect(await participants.isActiveProgram(otherProgram.target, registry.target)).to.equal(false);
        expect(await participants.isActiveProgram(otherProgram.target, other.target)).to.equal(true);
        await expect(participants.connect(bob).setProgramActive(second.target, false))
            .to.be.revertedWithCustomError(participants, "NotProgramController").withArgs(second.target);
        const definition = await publish("Program authorization");
        await second.setOffering(definition, 1, documentation.target);
        await participants.connect(alice).setProgramActive(second.target, false);
        expect(await participants.activeProgramsOf(alice.address)).to.have.members([aliceDesk.target, otherProgram.target]);
        expect(await participants.isActiveProgram(second.target, registry.target)).to.equal(false);
        expect(await participants.participantOfProgram(second.target)).to.equal(alice.address);
        await expect(second.createProduct(definition, 1, "0x")).to.be.revertedWithCustomError(registry, "UnrecognizedProgram");
        await expect(otherProgram.sendTradeRequest(bobDesk.target, definition, 1, "0x"))
            .to.be.revertedWithCustomError(otherProgram, "UnknownProgram").withArgs(bobDesk.target);
        await participants.connect(alice).setProgramActive(second.target, true);
        expect(await participants.isActiveProgram(second.target, registry.target)).to.equal(true);
    });

    it("requires an active participant to create a program and follows shared ownership", async function () {
        await participants.registerParticipant({ participant: carol.address, lei: LEI, bic: BIC });
        await expect(participants.connect(carol).createProgram(registry.target))
            .to.be.revertedWithCustomError(participants, "ParticipantNotActive");

        const definition = await publish("Shared administration");
        await participants.transferOwnership(carol.address);
        expect(await registry.owner()).to.equal(owner.address);
        await participants.connect(carol).acceptOwnership();
        expect(await registry.owner()).to.equal(carol.address);
        await expect(registry.setProductDefinitionStatus(definition, SUSPENDED))
            .to.be.revertedWithCustomError(registry, "UnauthorizedRegistryOwner").withArgs(owner.address);
        await registry.connect(carol).setProductDefinitionStatus(definition, SUSPENDED);
        expect(await registry.getProductDefinitionStatus(definition)).to.equal(SUSPENDED);
    });

    it("addresses either party directly and lets the requester withdraw and the recipient reject", async function () {
        const definition = await publishBilateral("Bilateral requests");
        const toBob = await request(bobDesk, alice, definition, 1n, "0x1234");
        const forwarded = await bobDesk.sendTradeRequest(aliceDesk.target, definition, 1n, "0xab");
        const toAlice = (await eventArgs(forwarded, aliceDesk, "TradeRequested")).tradeRequestId;

        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([toBob]);
        expect(await aliceDesk.getActiveTradeRequests(definition)).to.deep.equal([toAlice]);
        const received = await bobDesk.tradeRequestState(toBob);
        expect(received.requester).to.equal(alice.address);
        expect(received.productPayload).to.equal("0x1234");
        expect(received.productDefinitionVersion).to.equal(1n);
        expect(received.product).to.equal(ZeroAddress);
        expect((await aliceDesk.tradeRequestState(toAlice)).requester).to.equal(bob.address);
        await expect(aliceDesk.tradeRequestState(toBob))
            .to.be.revertedWithCustomError(aliceDesk, "UnknownTradeRequest");
        await expect(bobDesk.withdrawTradeRequest(toBob))
            .to.be.revertedWithCustomError(bobDesk, "NotRequester");
        await expect(bobDesk.connect(alice).rejectTradeRequest(toBob))
            .to.be.revertedWithCustomError(bobDesk, "NotParticipant");

        await bobDesk.connect(alice).withdrawTradeRequest(toBob);
        await aliceDesk.rejectTradeRequest(toAlice);
        expect((await bobDesk.tradeRequestState(toBob)).status).to.equal(REQUEST.withdrawn);
        expect((await aliceDesk.tradeRequestState(toAlice)).status).to.equal(REQUEST.rejected);
        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([]);
        expect(await aliceDesk.getActiveTradeRequests(definition)).to.deep.equal([]);
    });

    it("attributes delegated actions to the participant and immediately revokes an operator's authority", async function () {
        const definition = await publishBilateral("Application access");
        await expect(aliceDesk.connect(carol).sendTradeRequest(bobDesk.target, definition, 1n, "0x"))
            .to.be.revertedWithCustomError(aliceDesk, "NotParticipant");
        await aliceDesk.setOperator(carol.address, true);
        const tx = await aliceDesk.connect(carol).sendTradeRequest(bobDesk.target, definition, 1n, "0x");
        const id = (await eventArgs(tx, bobDesk, "TradeRequested")).tradeRequestId;
        expect((await bobDesk.tradeRequestState(id)).requester).to.equal(alice.address);
        await expect(aliceDesk.connect(carol).setOperator(owner.address, true))
            .to.be.revertedWithCustomError(aliceDesk, "NotParticipant").withArgs(carol.address);

        await aliceDesk.setOperator(carol.address, false);
        await expect(aliceDesk.connect(carol).withdrawSentTradeRequest(bobDesk.target, id))
            .to.be.revertedWithCustomError(aliceDesk, "NotParticipant");
        await aliceDesk.withdrawSentTradeRequest(bobDesk.target, id);
        expect((await bobDesk.tradeRequestState(id)).status).to.equal(REQUEST.withdrawn);

        await bobDesk.setOperator(carol.address, true);
        const creation = await bobDesk.connect(carol).createProduct(definition, 1n, "0x");
        const created = await eventArgs(creation, registry, "ProductCreated");
        const product = await ethers.getContractAt("ProductXmlNoteMock", created.product);
        expect(await product.productProvider()).to.equal(bob.address);
    });

    it("expires requests when their definition is revised or retired and pins direct creation to its version", async function () {
        const definition = await publishBilateral("Changing definition");
        const first = await request(bobDesk, alice, definition);
        await registry.updateProductDefinition(definition, components());
        expect((await bobDesk.tradeRequestState(first)).status).to.equal(REQUEST.expired);
        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([]);
        await expect(bobDesk.createProductForRequests([first], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "InvalidTradeRequestStatus").withArgs(first, REQUEST.expired);
        await expect(bobDesk.createProduct(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "WrongDefinitionVersion").withArgs(1n, 2n);
        await expect(bobDesk.connect(alice).createTradeRequest(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "WrongDefinitionVersion").withArgs(1n, 2n);

        await offer(bobDesk, definition, alice, 2n);
        const second = await request(bobDesk, alice, definition, 2n);
        expect((await bobDesk.tradeRequestState(second)).productDefinitionVersion).to.equal(2n);
        await registry.setProductDefinitionStatus(definition, RETIRED);
        expect((await bobDesk.tradeRequestState(second)).status).to.equal(REQUEST.expired);
        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([]);
        await expect(bobDesk.createProductForRequests([second], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "InvalidTradeRequestStatus").withArgs(second, REQUEST.expired);
        await expect(bobDesk.tradeRequestState(ZeroHash))
            .to.be.revertedWithCustomError(bobDesk, "UnknownTradeRequest");
    });

    it("reserves the advertised legal document and whitelist for the program owner", async function () {
        const definition = await publish("Program terms");
        await bobDesk.setOperator(alice.address, true);
        await expect(bobDesk.connect(alice).setOffering(definition, 1, documentation.target))
            .to.be.revertedWithCustomError(bobDesk, "NotParticipant").withArgs(alice.address);
        const staged = await (await ethers.getContractFactory("TextResource")).deploy(
            alice.address, keccak256(toUtf8Bytes("legal")), "text/plain", "0x", ZeroHash);
        await expect(bobDesk.setOffering(definition, 1, staged.target))
            .to.be.revertedWithCustomError(bobDesk, "LegalDocumentationNotFinalized").withArgs(staged.target);
        await bobDesk.setOffering(definition, 1, documentation.target);
        await expect(bobDesk.connect(alice).setOfferingParticipant(definition, 1, alice.address, true))
            .to.be.revertedWithCustomError(bobDesk, "NotParticipant").withArgs(alice.address);
    });

    it("keeps offerings and whitelists separate by program and revision", async function () {
        const definition = await publish("Two dealer offerings");
        await expect(bobDesk.connect(alice).createTradeRequest(definition, 1, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "UnknownOffering").withArgs(definition, 1);
        await offer(bobDesk, definition, alice);
        const first = await request(bobDesk, alice, definition);
        const changed = await resource(keccak256(toUtf8Bytes("legal")), "text/plain", "Revised legal terms");
        await aliceDesk.setOffering(definition, 1, changed.target);
        expect((await aliceDesk.offerings(definition, 1)).currentLegalDocument).to.equal(changed.target);
        expect((await bobDesk.offerings(definition, 1)).currentLegalDocument).to.equal(documentation.target);
        await expect(aliceDesk.connect(bob).createTradeRequest(definition, 1, "0x"))
            .to.be.revertedWithCustomError(aliceDesk, "ParticipantNotEligible").withArgs(bob.address, definition);

        await bobDesk.setOffering(definition, 1, changed.target);
        expect(await bobDesk.offeringCount()).to.equal(1n);
        expect(await bobDesk.offeringRevisions(0)).to.deep.equal([definition, 1n]);
        expect(await bobDesk.offeringParticipants(definition, 1)).to.deep.equal([alice.address]);
        await bobDesk.setOfferingParticipant(definition, 1, alice.address, false);
        await expect(bobDesk.createProductForRequests([first], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "ParticipantNotEligible").withArgs(alice.address, definition);
        expect((await bobDesk.tradeRequestState(first)).status).to.equal(REQUEST.active);

        await registry.updateProductDefinition(definition, components());
        await offer(bobDesk, definition, alice, 2n);
        expect(await bobDesk.offeringCount()).to.equal(2n);
        expect(await bobDesk.offeringParticipants(definition, 1)).to.deep.equal([]);
        expect(await bobDesk.offeringParticipants(definition, 2)).to.deep.equal([alice.address]);
    });

    it("reserves offering status changes for the program owner and rejects Unknown as a target", async function () {
        const definition = await publish("Local availability");
        expect((await bobDesk.offerings(definition, 1)).status).to.equal(0n);
        await expect(bobDesk.setOfferingStatus(definition, 1, ACTIVE))
            .to.be.revertedWithCustomError(bobDesk, "UnknownOffering").withArgs(definition, 1);
        await expect(bobDesk.setOffering(definition, 1, documentation.target))
            .to.emit(bobDesk, "OfferingStatusChanged").withArgs(definition, 1, ACTIVE);
        expect((await bobDesk.offerings(definition, 1)).status).to.equal(ACTIVE);
        await bobDesk.setOperator(carol.address, true);
        await expect(bobDesk.connect(carol).setOfferingStatus(definition, 1, SUSPENDED))
            .to.be.revertedWithCustomError(bobDesk, "NotParticipant").withArgs(carol.address);
        await expect(bobDesk.setOfferingStatus(definition, 1, 0))
            .to.be.revertedWithCustomError(bobDesk, "InvalidOfferingStatusTransition").withArgs(ACTIVE, 0);
        await expect(bobDesk.setOfferingStatus(definition, 1, ACTIVE)).not.to.emit(bobDesk, "OfferingStatusChanged");
    });

    it("suspends one offering while preserving permissions, other offerings and pending requests", async function () {
        const definition = await publishBilateral("Retail");
        const other = await publishBilateral("Wholesale");
        const pending = await request(bobDesk, alice, definition);
        await expect(bobDesk.setOfferingStatus(definition, 1, SUSPENDED))
            .to.emit(bobDesk, "OfferingStatusChanged").withArgs(definition, 1, SUSPENDED);
        const changed = await resource(keccak256(toUtf8Bytes("legal")), "text/plain", "Updated during suspension");
        await bobDesk.setOffering(definition, 1, changed.target);
        expect((await bobDesk.offerings(definition, 1)).status).to.equal(SUSPENDED);
        expect(await bobDesk.isEligibleCounterparty(definition, 1, alice.address)).to.equal(true);
        await expect(bobDesk.connect(alice).createTradeRequest(definition, 1, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "OfferingNotActive").withArgs(definition, 1, SUSPENDED);
        await expect(bobDesk.createProduct(definition, 1, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "OfferingNotActive").withArgs(definition, 1, SUSPENDED);
        await request(aliceDesk, bob, definition);
        await request(bobDesk, alice, other);

        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([pending]);
        await bobDesk.setOfferingParticipant(definition, 1, alice.address, false);
        await expect(bobDesk.createProductForRequests([pending], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "ParticipantNotEligible").withArgs(alice.address, definition);
        await bobDesk.setOfferingParticipant(definition, 1, alice.address, true);
        await bobDesk.createProductForRequests([pending], "0x");
        expect((await bobDesk.tradeRequestState(pending)).status).to.equal(REQUEST.fulfilled);

        await expect(bobDesk.setOfferingStatus(definition, 1, ACTIVE))
            .to.emit(bobDesk, "OfferingStatusChanged").withArgs(definition, 1, ACTIVE);
        await request(bobDesk, alice, definition);
        await expect(bobDesk.createProduct(definition, 1, "0x")).to.emit(registry, "ProductCreated");
    });

    it("keeps local and catalog pauses independent when handling outstanding requests", async function () {
        const definition = await publishBilateral("Overlapping pauses");
        const pending = await request(bobDesk, alice, definition);
        await bobDesk.setOfferingStatus(definition, 1, SUSPENDED);
        await registry.setProductDefinitionStatus(definition, SUSPENDED);
        await expect(bobDesk.setOfferingStatus(definition, 1, ACTIVE))
            .to.be.revertedWithCustomError(registry, "ProductDefinitionNotActive").withArgs(definition, SUSPENDED);
        await expect(bobDesk.createProductForRequests([pending], "0x")).to.emit(registry, "ProductCreated");
        await registry.setProductDefinitionStatus(definition, ACTIVE);
        await expect(bobDesk.createProduct(definition, 1, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "OfferingNotActive").withArgs(definition, 1, SUSPENDED);
    });

    it("retires an offering permanently, expires open requests and leaves the next revision independent", async function () {
        const definition = await publishBilateral("Retiring offering");
        const filled = await request(bobDesk, alice, definition);
        await bobDesk.createProductForRequests([filled], "0x");
        const pending = await request(bobDesk, alice, definition, 1n, "0x1234");
        await bobDesk.setOfferingStatus(definition, 1, SUSPENDED);
        await expect(bobDesk.setOfferingStatus(definition, 1, RETIRED))
            .to.emit(bobDesk, "OfferingStatusChanged").withArgs(definition, 1, RETIRED);
        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([]);
        expect((await bobDesk.tradeRequestState(filled)).status).to.equal(REQUEST.fulfilled);
        const expired = await bobDesk.tradeRequestState(pending);
        expect(expired.status).to.equal(REQUEST.expired);
        expect(expired.productPayload).to.equal("0x1234");
        await expect(bobDesk.createProductForRequests([pending], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "InvalidTradeRequestStatus").withArgs(pending, REQUEST.expired);
        await expect(bobDesk.connect(alice).createTradeRequest(definition, 1, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "OfferingNotActive").withArgs(definition, 1, RETIRED);
        await expect(bobDesk.createProduct(definition, 1, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "OfferingNotActive").withArgs(definition, 1, RETIRED);
        await expect(bobDesk.setOffering(definition, 1, documentation.target))
            .to.be.revertedWithCustomError(bobDesk, "OfferingNotActive").withArgs(definition, 1, RETIRED);
        for (const status of [ACTIVE, SUSPENDED]) {
            await expect(bobDesk.setOfferingStatus(definition, 1, status))
                .to.be.revertedWithCustomError(bobDesk, "InvalidOfferingStatusTransition").withArgs(RETIRED, status);
        }

        await registry.updateProductDefinition(definition, components());
        await offer(bobDesk, definition, alice, 2n);
        await request(bobDesk, alice, definition, 2n);
        expect((await bobDesk.offerings(definition, 1)).status).to.equal(RETIRED);
        expect((await bobDesk.offerings(definition, 2)).status).to.equal(ACTIVE);
    });

    it("rechecks both participants at request and creation time while preserving withdrawal", async function () {
        const definition = await publishBilateral("Current eligibility");
        const first = await request(bobDesk, alice, definition);
        await participants.setParticipantStatus(alice.address, PARTICIPANT.suspended);
        await expect(bobDesk.connect(alice).createTradeRequest(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "ParticipantNotEligible").withArgs(alice.address, definition);
        await expect(bobDesk.createProductForRequests([first], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "ParticipantNotEligible").withArgs(alice.address, definition);
        expect((await bobDesk.tradeRequestState(first)).status).to.equal(REQUEST.active);
        await bobDesk.connect(alice).withdrawTradeRequest(first);
        await participants.setParticipantStatus(alice.address, PARTICIPANT.active);

        const second = await request(bobDesk, alice, definition);
        await participants.setParticipantStatus(bob.address, PARTICIPANT.revoked);
        await expect(bobDesk.connect(alice).createTradeRequest(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(bobDesk, "ParticipantNotEligible").withArgs(bob.address, definition);
        await expect(bobDesk.createProductForRequests([second], "0x"))
            .to.be.revertedWithCustomError(registry, "ParticipantNotEligible").withArgs(bob.address, definition);
        await expect(bobDesk.createProduct(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(registry, "ParticipantNotEligible").withArgs(bob.address, definition);
        expect((await bobDesk.tradeRequestState(second)).product).to.equal(ZeroAddress);
    });

    it("keeps outstanding requests fulfillable during definition suspension and rejects new business", async function () {
        const definition = await publishBilateral("Suspended offering");
        const first = await request(bobDesk, alice, definition);
        await registry.setProductDefinitionStatus(definition, SUSPENDED);
        await expect(bobDesk.connect(alice).createTradeRequest(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(registry, "ProductDefinitionNotActive").withArgs(definition, SUSPENDED);
        await expect(bobDesk.createProduct(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(registry, "ProductDefinitionNotActive").withArgs(definition, SUSPENDED);
        await participants.setParticipantStatus(bob.address, PARTICIPANT.suspended);
        await expect(bobDesk.createProductForRequests([first], "0x"))
            .to.be.revertedWithCustomError(registry, "ParticipantNotEligible").withArgs(bob.address, definition);
        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([first]);
        await participants.setParticipantStatus(bob.address, PARTICIPANT.active);
        await bobDesk.createProductForRequests([first], "0x");
        expect((await bobDesk.tradeRequestState(first)).status).to.equal(REQUEST.fulfilled);
    });

    it("creates a product through the anchored factory for the responding party and consumes each request once", async function () {
        const definition = await publishBilateral("Active offering");
        await onboard(carol);
        await bobDesk.setOfferingParticipant(definition, 1, carol.address, true);
        const first = await request(bobDesk, alice, definition, 1n, "0x1234");
        const second = await request(bobDesk, carol, definition, 1n, "0xab");
        expect(await registry.isRegisteredProduct(factory.target)).to.equal(false);
        await expect(registry.createProduct(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(registry, "UnrecognizedProgram").withArgs(owner.address);
        await expect(registry.connect(bob).createProduct(definition, 1n, "0x"))
            .to.be.revertedWithCustomError(registry, "UnrecognizedProgram").withArgs(bob.address);
        await expect(bobDesk.connect(alice).createProductForRequests([first], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "NotParticipant").withArgs(alice.address);
        await expect(bobDesk.createProductForRequests([first, first], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "InvalidTradeRequestStatus").withArgs(first, REQUEST.fulfilled);
        const otherDefinition = await publishBilateral("Independent offering");
        const otherRequest = await request(bobDesk, alice, otherDefinition);
        await expect(bobDesk.createProductForRequests([first, otherRequest], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "MismatchedRequest").withArgs(otherRequest);
        expect((await bobDesk.tradeRequestState(first)).status).to.equal(REQUEST.active);
        expect((await bobDesk.tradeRequestState(otherRequest)).status).to.equal(REQUEST.active);

        const creation = await bobDesk.createProductForRequests([first, second], "0x5678");
        const created = await eventArgs(creation, registry, "ProductCreated");
        const product = await ethers.getContractAt("ProductXmlNoteMock", created.product);
        expect(await registry.isRegisteredProduct(product.target)).to.equal(true);
        expect(await factory.isFactoryDeployedProduct(product.target)).to.equal(true);
        expect(await product.productRegistry()).to.equal(registry.target);
        expect(await product.productFactory()).to.equal(factory.target);
        expect(await product.productProvider()).to.equal(bob.address);
        expect(await product.originatingProgram()).to.equal(bobDesk.target);
        expect(await product.productDefinitionId()).to.equal(definition);
        expect(await product.productDefinitionVersion()).to.equal(1n);
        expect(await product.productTermsTemplate()).to.equal(terms.target);
        const createdXml = await product.stateXmlTemplate();
        expect(createdXml).to.contain(await terms.web3Url());
        expect(createdXml).not.to.contain("<LegalDocumentation");
        expect(await bobDesk.getActiveTradeRequests(definition)).to.deep.equal([]);
        for (const id of [first, second]) {
            const record = await bobDesk.tradeRequestState(id);
            expect(record.status).to.equal(REQUEST.fulfilled);
            expect(record.product).to.equal(product.target);
        }
        await expect(bobDesk.createProductForRequests([first], "0x"))
            .to.be.revertedWithCustomError(bobDesk, "InvalidTradeRequestStatus").withArgs(first, REQUEST.fulfilled);
        const direct = await eventArgs(await aliceDesk.createProduct(definition, 1n, "0x"), registry, "ProductCreated");
        expect(direct.product).not.to.equal(product.target);
        expect(await registry.isRegisteredProduct(direct.product)).to.equal(true);
        const directProduct = await ethers.getContractAt("ProductXmlNoteMock", direct.product);
        expect(await directProduct.productProvider()).to.equal(alice.address);
        expect(await directProduct.productDefinitionVersion()).to.equal(1n);
        expect((await registry.productDefinitionState(definition)).version).to.equal(1n);
    });

    it("caps definition discovery without truncating the final page", async function () {
        const pageSize = Number(await registry.MAX_DISCOVERY_PAGE_SIZE());
        const ids = [];
        for (let i = 0; i <= pageSize; i++) ids.push(await publish(`Paged definition ${i}`));
        expect((await registry.getProductDefinitionStates(0, MaxUint256))
            .map(item => item.productDefinitionId)).to.deep.equal(ids.slice(0, pageSize));
        expect((await registry.getProductDefinitionStates(pageSize, MaxUint256))
            .map(item => item.productDefinitionId)).to.deep.equal(ids.slice(pageSize));
    });
});
