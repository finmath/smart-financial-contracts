import hre from "hardhat";
import { expect } from "chai";
import { AbiCoder, ZeroAddress, ZeroHash, id, keccak256, toUtf8Bytes } from "ethers";
import { publishFxSpotTerms, publishFxSpotExampleDocumentation } from "../resources/deployment/publish.js";
import { confirmReviewedParticipantData, createProgram } from "./helpers/participantRegistry.js";
import { eventArgs } from "./helpers/fixedRateBondDemo.js";

describe("FX spot through a participant's program", function () {
    let ethers, admin, dealer, other, third, participants, catalog, program, factory, router;
    let base, quote, terms, document, reviewedDocument, definitionId;

    async function deploy(name, args, options) {
        const instance = await (await ethers.getContractFactory(name, options)).deploy(...args);
        return instance.waitForDeployment();
    }

    function publisher(signer) {
        return (type, mediaType, text) => {
            const bytes = toUtf8Bytes(text);
            return deploy("TextResource", [signer.address, type, mediaType, bytes, keccak256(bytes)], { signer });
        };
    }

    function payload(party = other) {
        return AbiCoder.defaultAbiCoder().encode(["address", "address", "address"], [base.target, quote.target, party.address]);
    }

    async function createdProduct(tx) {
        const { product } = await eventArgs(await tx, catalog, "ProductCreated");
        return ethers.getContractAt("FxSpotTradeProduct", product);
    }

    function encodeDocument(address, digest) {
        return AbiCoder.defaultAbiCoder().encode(["address", "bytes32"], [address, digest]);
    }

    function order(inceptor, receiver, position, payment, tradeData = reviewedDocument) {
        return [inceptor.address, receiver.address, tradeData, position, payment, "spot"];
    }

    beforeEach(async function () {
        ({ ethers } = await hre.network.create());
        [admin, dealer, other, third] = await ethers.getSigners();
        participants = await deploy("ParticipantRegistry", [admin.address]);
        catalog = await deploy("ProductDefinitionRegistry", [participants.target]);
        const lib = await deploy("ProductLib", []);
        factory = await deploy("FxSpotTradeProductFactory", [catalog.target], { libraries: { ProductLib: lib.target } });
        router = await ethers.getContractAt([
            "function factory() view returns (address)",
            "function registeredTrade(address) view returns (bool)",
            "function consumedTrade(address,bytes32) view returns (bool)",
            "error TransferFromFailed(address token)"
        ], await factory.settlementRouter());
        base = await deploy("DemoToken", ["Base", "BASE", dealer.address, 30]);
        quote = await deploy("DemoToken", ["Quote", "QUOTE", other.address, 60]);

        terms = await publishFxSpotTerms(publisher(admin), factory);
        const name = "Bilateral FX spot";
        definitionId = await catalog.computeProductDefinitionId(name);
        await catalog.publishProductDefinition({ name, productDefinition: {
            productFactory: factory.target, productTermsTemplate: terms.target
        } });
        for (const participant of [dealer, other, third]) {
            const lei = "00000000000000000098", bic = "DEMOXXXX";
            await participants.registerParticipant({ participant: participant.address, lei, bic });
            await confirmReviewedParticipantData(participants, participant, lei, bic);
        }
        program = await createProgram(ethers, participants, dealer, catalog);
        document = await publishFxSpotExampleDocumentation(publisher(dealer));
        reviewedDocument = encodeDocument(document.target, await document.contentHash());
        await program.setOffering(definitionId, 1, document.target);
        await program.setOfferingParticipant(definitionId, 1, other.address, true);
    });

    it("creates a product for the selected pair, registers the router and settles in both directions", async function () {
        expect(await participants.activeProgramsOf(other.address)).to.deep.equal([]);
        const fx = await createdProduct(program.createProduct(definitionId, 1, payload()));
        expect(await fx.productFactory()).to.equal(factory.target);
        expect(await fx.productRegistry()).to.equal(catalog.target);
        expect(await fx.originatingProgram()).to.equal(program.target);
        expect(await fx.productProvider()).to.equal(dealer.address);
        expect(await fx.productDefinitionId()).to.equal(definitionId);
        expect(await fx.productDefinitionVersion()).to.equal(1n);
        expect(await fx.productTermsTemplate()).to.equal(terms.target);
        expect(await fx.partyA()).to.equal(dealer.address);
        expect(await fx.partyB()).to.equal(other.address);
        expect(await catalog.isRegisteredProduct(fx.target)).to.equal(true);
        expect(await router.registeredTrade(fx.target)).to.equal(true);
        expect(await router.factory()).to.equal(factory.target);
        expect(await fx.legalDocumentation()).to.equal(ZeroAddress);
        const xml = await fx.stateXmlTemplate();
        expect(xml).to.include('type="FxSpotTradeState" version="1.3.0" namespace="urn:example:fx-spot-trade"');
        expect(xml).to.include(await terms.web3Url());
        expect(xml).not.to.include("<LegalDocumentation");
        const termsXml = await terms.text();
        const bindings = [...termsXml.matchAll(/evmstate:call="([^"]+)"/g)].map(match => match[1]);
        const getters = fx.interface.fragments.filter(f => f.type === "function" && f.constant)
            .map(f => `${f.format()}(${f.outputs.map(output => output.type).join(",")})`);
        expect(bindings).to.include("settlementRouter()(address)");
        expect(bindings).to.include("openTradeIds()(string[])");
        expect(getters).to.include.members(bindings);
        const range = 'first="1" last="" evmstate:call="lastTradeId()(string)" evmstate:target="last"';
        expect(termsXml).to.include(`<evmstate:include-parts ${range}/>`);
        const index = await fx.statePartIndexXmlTemplate();
        expect(await fx.statePartXmlTemplate(0)).to.equal(index);
        expect(index).to.include("<FxSpotTradeIndex");
        expect(index).to.include(`<evmstate:part-range ${range}/>`);
        expect(index).to.include('evmstate:call="openTradeIds()(string[])"');
        expect(await fx.lastTradeId()).to.equal("0");

        const first = order(other, dealer, 3, -7);
        await fx.connect(other).inceptTrade(...first);
        const firstId = await fx.tradeId();
        await base.connect(dealer).approve(router.target, 3);
        await expect(fx.connect(dealer).confirmTrade(firstId, ...first))
            .to.be.revertedWithCustomError(router, "TransferFromFailed").withArgs(quote.target);
        expect(await base.balanceOf(dealer.address)).to.equal(30n);
        expect(await router.consumedTrade(fx.target, id(firstId))).to.equal(false);
        await quote.connect(other).approve(router.target, 7);
        await fx.connect(dealer).confirmTrade(firstId, ...first);
        expect(await base.balanceOf(other.address)).to.equal(3n);
        expect(await quote.balanceOf(dealer.address)).to.equal(7n);

        const second = order(dealer, other, 2, -4);
        await fx.connect(dealer).inceptTrade(...second);
        const secondId = await fx.tradeId();
        expect(secondId).not.to.equal(firstId);
        expect(await fx.openTradeIds()).to.deep.equal([secondId]);
        expect(await fx.lastTradeId()).to.equal(secondId);
        expect(await fx.statePartXmlTemplate(firstId)).to.include('evmstate:args="$partId"');
        expect(await fx.phaseByPartId(firstId)).to.equal(2n);
        expect(await fx.phaseByPartId(secondId)).to.equal(1n);
        await base.connect(other).approve(router.target, 2);
        await quote.connect(dealer).approve(router.target, 4);
        await fx.connect(other).confirmTrade(secondId, ...second);
        expect(await fx.openTradeIds()).to.deep.equal([]);
        expect(await fx.lastTradeId()).to.equal(secondId);
        expect(await base.balanceOf(other.address)).to.equal(1n);
        expect(await quote.balanceOf(dealer.address)).to.equal(3n);
        expect((await fx.getTrade(firstId)).inceptor).to.equal(other.address);
        expect((await fx.getTrade(secondId)).inceptor).to.equal(dealer.address);
    });

    it("applies current policy to each new offer while preserving an open quote", async function () {
        const fx = await createdProduct(program.createProduct(definitionId, 1, payload()));
        await expect(program.createProduct(definitionId, 1, payload(third)))
            .to.be.revertedWithCustomError(fx, "CounterpartyNotEligible").withArgs(third.address);
        const first = order(other, dealer, 3, -7);
        await program.setOfferingParticipant(definitionId, 1, other.address, false);
        await expect(fx.connect(other).inceptTrade(...first))
            .to.be.revertedWithCustomError(fx, "CounterpartyNotEligible").withArgs(other.address);
        expect(await fx.legalDocumentationHash()).to.equal(ZeroHash);
        await program.setOfferingParticipant(definitionId, 1, other.address, true);
        await fx.connect(other).inceptTrade(...first);
        const firstId = await fx.tradeId();
        await participants.connect(dealer).setProgramActive(program.target, false);
        await fx.connect(other).cancelTrade(firstId, ...first);
        const second = order(dealer, other, -3, 7);
        await expect(fx.connect(dealer).inceptTrade(...second))
            .to.be.revertedWithCustomError(fx, "CounterpartyNotEligible").withArgs(other.address);
        await participants.connect(dealer).setProgramActive(program.target, true);
        await fx.connect(dealer).inceptTrade(...second);
        await participants.setParticipantStatus(other.address, 3); // Suspended after inception.
        await base.connect(dealer).approve(router.target, 3);
        await quote.connect(other).approve(router.target, 7);
        await fx.connect(other).confirmTrade(await fx.tradeId(), ...second);
        await expect(fx.connect(dealer).inceptTrade(...second))
            .to.be.revertedWithCustomError(fx, "CounterpartyNotEligible").withArgs(other.address);
    });

    it("blocks new FX trades when the offering is suspended or retired but lets open trades close", async function () {
        const fx = await createdProduct(program.createProduct(definitionId, 1, payload()));
        const offer = order(dealer, other, -3, 7);
        await fx.connect(dealer).inceptTrade(...offer);
        await program.setOfferingStatus(definitionId, 1, 2); // Suspended
        await base.connect(dealer).approve(router.target, 3);
        await quote.connect(other).approve(router.target, 7);
        await fx.connect(other).confirmTrade(await fx.tradeId(), ...offer);
        expect(await base.balanceOf(other.address)).to.equal(3n);
        expect(await quote.balanceOf(dealer.address)).to.equal(7n);

        const next = order(other, dealer, 2, -5);
        await expect(fx.connect(other).inceptTrade(...next))
            .to.be.revertedWithCustomError(fx, "OfferingNotActive").withArgs(definitionId, 1, 2);
        await program.setOfferingStatus(definitionId, 1, 1); // Active
        await fx.connect(other).inceptTrade(...next);
        await program.setOfferingStatus(definitionId, 1, 3); // Retired
        await fx.connect(other).cancelTrade(await fx.tradeId(), ...next);
        await expect(fx.connect(dealer).inceptTrade(...offer))
            .to.be.revertedWithCustomError(fx, "OfferingNotActive").withArgs(definitionId, 1, 3);
    });

    it("pins the reviewed legal resource on first inception, including after cancellation and document updates", async function () {
        const fx = await createdProduct(program.createProduct(definitionId, 1, payload()));
        const updated = await publisher(dealer)(await document.resourceType(), "application/xslt+xml",
            (await document.text()) + "\n<!-- Updated FX terms -->");
        const digest = await updated.contentHash();
        const original = order(dealer, other, -2, 5);
        const revised = order(dealer, other, -2, 5, encodeDocument(updated.target, digest));
        const wrongHash = order(dealer, other, -2, 5, encodeDocument(updated.target, await document.contentHash()));
        await program.setOffering(definitionId, 1, updated.target);
        await expect(fx.connect(dealer).inceptTrade(...original))
            .to.be.revertedWithCustomError(fx, "UnexpectedLegalDocumentation").withArgs(updated.target, document.target);
        await expect(fx.connect(dealer).inceptTrade(...wrongHash))
            .to.be.revertedWithCustomError(fx, "LegalDocumentationHashMismatch");
        expect(await fx.phase()).to.equal(0n);
        expect(await fx.legalDocumentation()).to.equal(ZeroAddress);
        await fx.connect(dealer).inceptTrade(...revised);
        expect(await fx.legalDocumentation()).to.equal(updated.target);
        expect(await fx.legalDocumentationHash()).to.equal(digest);
        expect(await fx.stateXmlTemplate()).to.include(
            `<LegalDocumentation href="${await updated.web3Url()}" integrity="keccak256-${digest}"/>`);
        await program.setOffering(definitionId, 1, document.target);
        await fx.connect(dealer).cancelTrade(await fx.tradeId(), ...revised);
        await expect(fx.connect(dealer).inceptTrade(...original))
            .to.be.revertedWithCustomError(fx, "LegalDocumentationAlreadySet").withArgs(updated.target, document.target);
        await fx.connect(other).inceptTrade(...order(other, dealer, 2, -5, encodeDocument(updated.target, digest)));
        expect(await fx.legalDocumentationHash()).to.equal(digest);
    });

    it("allows an open quote to close after catalog changes, and requires the current revision for a new quote", async function () {
        const fx = await createdProduct(program.createProduct(definitionId, 1, payload()));
        const offer = order(dealer, other, -3, 7);
        await fx.connect(dealer).inceptTrade(...offer);
        await catalog.setProductDefinitionStatus(definitionId, 2); // Suspended
        await fx.connect(dealer).cancelTrade(await fx.tradeId(), ...offer);
        await expect(fx.connect(dealer).inceptTrade(...offer))
            .to.be.revertedWithCustomError(fx, "DefinitionUnavailable").withArgs(definitionId, 1);

        await catalog.setProductDefinitionStatus(definitionId, 1); // Active
        await fx.connect(dealer).inceptTrade(...offer);
        await catalog.updateProductDefinition(definitionId, { productFactory: factory.target, productTermsTemplate: terms.target });
        await base.connect(dealer).approve(router.target, 3);
        await quote.connect(other).approve(router.target, 7);
        await fx.connect(other).confirmTrade(await fx.tradeId(), ...offer);
        await expect(fx.connect(dealer).inceptTrade(...offer))
            .to.be.revertedWithCustomError(fx, "DefinitionUnavailable").withArgs(definitionId, 1);

        await program.setOffering(definitionId, 2, document.target);
        await program.setOfferingParticipant(definitionId, 2, other.address, true);
        const revised = await createdProduct(program.createProduct(definitionId, 2, payload()));
        expect(await revised.productDefinitionVersion()).to.equal(2n);
        await revised.connect(dealer).inceptTrade(...offer);
    });

    it("only fills requests from the FX counterparty encoded in the deployment", async function () {
        async function request(party) {
            const tx = await program.connect(party).createTradeRequest(definitionId, 1, "0x");
            return (await eventArgs(tx, program, "TradeRequested")).tradeRequestId;
        }
        await program.setOfferingParticipant(definitionId, 1, third.address, true);
        const first = await request(other);
        const second = await request(other);
        const unrelated = await request(third);

        await expect(program.createProductForRequests([first], payload(third)))
            .to.be.revertedWithCustomError(program, "RequestCounterpartyMismatch").withArgs(first, other.address, third.address);
        await expect(program.createProductForRequests([first, unrelated], payload()))
            .to.be.revertedWithCustomError(program, "RequestCounterpartyMismatch").withArgs(unrelated, third.address, other.address);
        expect(await program.getActiveTradeRequests(definitionId)).to.have.members([first, second, unrelated]);

        const fx = await createdProduct(program.createProductForRequests([first, second], payload()));
        expect(await fx.partyB()).to.equal(other.address);
        for (const requestId of [first, second]) {
            const state = await program.tradeRequestState(requestId);
            expect(state.status).to.equal(2n); // Fulfilled
            expect(state.product).to.equal(fx.target);
        }
        expect(await program.getActiveTradeRequests(definitionId)).to.deep.equal([unrelated]);
    });
});
