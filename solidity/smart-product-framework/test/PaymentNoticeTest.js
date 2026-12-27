import hre from "hardhat";
import { expect } from "chai";
import { AbiCoder, id, keccak256, toUtf8Bytes } from "ethers";
import { confirmReviewedParticipantData, createProgram } from "./helpers/participantRegistry.js";

describe("A custom product with no settlement module", function () {
    let ethers, admin, provider, customer, registry, program, terms, factory, definition, dueDate, lib;

    const payload = amount => AbiCoder.defaultAbiCoder().encode(["uint256", "uint64"], [amount, dueDate]);

    async function deploy(name, args, options) {
        const contract = await (await ethers.getContractFactory(name, options)).deploy(...args);
        return contract.waitForDeployment();
    }

    async function publish(resourceType, text) {
        const bytes = toUtf8Bytes(text);
        return deploy("TextResource", [admin.address, resourceType, "application/xml", bytes, keccak256(bytes)]);
    }

    beforeEach(async function () {
        ({ ethers } = await hre.network.create());
        [admin, provider, customer] = await ethers.getSigners();
        const participants = await deploy("ParticipantRegistry", [admin.address]);
        registry = await deploy("ProductDefinitionRegistry", [participants.target]);
        lib = await deploy("ProductLib", []);
        factory = await deploy("PaymentNoticeFactory", [registry.target], { libraries: { ProductLib: lib.target } });
        terms = await publish(await factory.productTermsTemplateResourceType(),
            '<PaymentTerms xmlns="urn:example:payment" xmlns:evmstate="urn:evm:state:1.0">' +
            '<Amount evmstate:call="amount()(uint256)"/><DueDate evmstate:call="dueDate()(uint64)"/></PaymentTerms>');
        const name = "Payment notice";
        definition = await registry.computeProductDefinitionId(name);
        await registry.publishProductDefinition({ name, productDefinition: {
            productFactory: factory.target, productTermsTemplate: terms.target
        } });
        for (const party of [provider, customer]) {
            const lei = "00000000000000000098", bic = "DEMOXXXX";
            await participants.registerParticipant({ participant: party.address, lei, bic });
            await confirmReviewedParticipantData(participants, party, lei, bic);
        }
        program = await createProgram(ethers, participants, provider, registry);
        const document = await publish(id("EXAMPLE:DOCUMENT"), "<Document/>");
        await program.setOffering(definition, 1, document.target);
        await program.setOfferingParticipant(definition, 1, customer.address, true);
        dueDate = (await ethers.provider.getBlock("latest")).timestamp + 86400;
    });

    async function verifyCreated(transaction, expectedAmount) {
        const receipt = await (await transaction).wait();
        const created = receipt.logs.filter(log => log.address === registry.target)
            .map(log => registry.interface.parseLog(log)).find(event => event?.name === "ProductCreated");
        const notice = await ethers.getContractAt("PaymentNotice", created.args.product);
        expect(await registry.isRegisteredProduct(notice.target)).to.equal(true);
        expect(await factory.isFactoryDeployedProduct(notice.target)).to.equal(true);
        expect(await notice.productFactory()).to.equal(factory.target);
        expect(await notice.originatingProgram()).to.equal(program.target);
        expect(await notice.productProvider()).to.equal(provider.address);
        expect(await notice.productDefinitionId()).to.equal(definition);
        expect(await notice.amount()).to.equal(expectedAmount);
        expect(await notice.dueDate()).to.equal(dueDate);
        const xml = await notice.stateXmlTemplate();
        expect(xml).to.include('type="PaymentNotice"').and.to.include('type="PaymentTerms"').and.to.include(await terms.web3Url());
        return notice;
    }

    it("creates a notice directly and records the factory, program and terms profile", async function () {
        await verifyCreated(program.createProduct(definition, 1, payload(125)), 125);
    });

    it("fulfills a request and records the new product on the original request", async function () {
        await program.connect(customer).createTradeRequest(definition, 1, payload(250));
        const [request] = await program.getActiveTradeRequests(definition);
        const notice = await verifyCreated(program.createProductForRequests([request], payload(250)), 250);
        expect((await program.tradeRequestState(request)).product).to.equal(notice.target);
        expect(await program.getActiveTradeRequests(definition)).to.be.empty;
    });

    it("keeps a request open when the product rejects the proposed amount", async function () {
        await program.connect(customer).createTradeRequest(definition, 1, payload(250));
        const [request] = await program.getActiveTradeRequests(definition);
        const product = await ethers.getContractFactory("PaymentNotice", {
            libraries: { ProductLib: lib.target }
        });
        await expect(program.createProductForRequests([request], payload(0))).to.be.revertedWithCustomError(product, "InvalidPaymentTerms");
        expect(await program.getActiveTradeRequests(definition)).to.deep.equal([request]);
    });
});
