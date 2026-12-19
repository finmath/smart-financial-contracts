import { expect } from "chai";
import { id, ZeroAddress, ZeroHash } from "ethers";
import { loadProductForm } from "../client/productForm.js";
import { deployFixedRateBondDemo, eventArgs } from "./helpers/fixedRateBondDemo.js";

async function publishQuote(curve, owner, terms, couponRateBps) {
    const tx = await curve.connect(owner).publishCurveIndications("Bond offers", [{
        symbol: "FIXED", durationInDays: 365, settlementDate: terms.settlementDate, maturityDate: terms.maturityDate,
        dayCountConvention: "ICMA_ACT/ACT", couponRateBps, currency: "EUR", yieldBps: couponRateBps,
        issuePriceE8: 10_000_000_000n, redemptionValueE8: 10_000_000_000n, minNotionalE8: 0, maxNotionalE8: 0
    }]);
    return (await eventArgs(tx, curve, "IndicationPublished")).indicationId;
}

async function assignThirdPartyIndication(f, contractName) {
    const indicationId = id("Third-party EUR indication");
    const factory = await f.ethers.getContractFactory(contractName, f.outsider);
    const indication = await factory.deploy(indicationId);
    await indication.waitForDeployment();
    await f.issuerDesk.setProductIndication(f.definitionId, f.definitionVersion, indication.target, indicationId);
    return { indication, indicationId };
}

describe("Indications owned by each trading desk", function () {
    it("lets a reader compare two providers on the same definition before sending a request", async function () {
        const { registry, definitionId, definitionVersion, issuerDesk, buyerDesk, issuer, buyer, outsider,
            operator, indications, terms, ethers } = await deployFixedRateBondDemo();
        const secondCurve = await (await ethers.getContractFactory("ProductTermsIndications")).deploy(buyer.address);
        const firstId = await publishQuote(indications, issuer, terms, 350);
        const secondId = await publishQuote(secondCurve, buyer, terms, 425);
        const revisionBefore = await registry.stateVersion();
        const first = [definitionId, definitionVersion, indications.target, firstId];
        const second = [definitionId, definitionVersion, secondCurve.target, secondId];
        await expect(issuerDesk.connect(operator).setProductIndication(...first)).to.be.revertedWithCustomError(issuerDesk, "NotParticipant");
        await expect(issuerDesk.connect(buyer).setProductIndication(...second)).to.be.revertedWithCustomError(issuerDesk, "NotParticipant");
        await issuerDesk.setOperator(outsider.address, true);
        await expect(issuerDesk.connect(outsider).setProductIndication(...first)).to.emit(issuerDesk, "ProductIndicationAssigned");
        await buyerDesk.setProductIndication(...second);

        async function formFor(program) {
            return loadProductForm({ registry: registry.connect(outsider), definitionId, kind: "tradeRequest", settlementCurrency: "EUR",
                recipientDesk: program.target });
        }
        const firstForm = await formFor(issuerDesk);
        const secondForm = await formFor(buyerDesk);
        expect(firstForm.schemaProviderAddress).to.equal(secondForm.schemaProviderAddress);
        expect(firstForm.schema).to.deep.equal(secondForm.schema);
        expect(firstForm.quoteSelection.recipientDesk).to.equal(issuerDesk.target);
        expect(secondForm.quoteSelection.recipientDesk).to.equal(buyerDesk.target);
        expect(firstForm.fields.interestRate.value).to.equal("35000");
        expect(secondForm.fields.interestRate.value).to.equal("42500");
        await expect(buyerDesk.connect(outsider).clearProductIndication(definitionId)).to.be.revertedWithCustomError(buyerDesk, "NotParticipant");
        await issuerDesk.connect(outsider).clearProductIndication(definitionId);
        expect((await formFor(issuerDesk)).fields.interestRate.value).to.equal(null);
        expect((await formFor(buyerDesk)).fields.interestRate.value).to.equal("42500");
        expect(await registry.stateVersion()).to.equal(revisionBefore);
    });

    it("renders requests and issues with manual values, defaults and buyer wishes for a third-party indication without a quote reader", async function () {
        const f = await deployFixedRateBondDemo();
        const { indication, indicationId } = await assignThirdPartyIndication(f, "OpaqueCurveIndicationMock");
        const form = options => loadProductForm({ registry: f.registry, definitionId: f.definitionId,
            recipientDesk: f.issuerDesk.target, settlementCurrency: "EUR", ...options });
        const rfq = await form({ kind: "tradeRequest", actingParticipant: f.buyer.address, symbolId: id("FIXED") });
        expect(rfq.fields.interestRate).to.include({ source: null, value: null });
        expect(rfq.fields.issuePrice).to.include({ source: "field.default", value: "1000000" });
        expect(rfq.quoteSelection.explicitlyRequested).to.equal(true);

        const direct = await form({ kind: "deployment" });
        expect(direct.fields["terms.specifiedDenomination"]).to.include({ source: null, value: null });
        expect(direct.fields["terms.couponsPerYear"]).to.include({ source: "typeDefaults.couponsPerYear", value: "2" });
        const { productPayload } = await f.issuerDesk.tradeRequestState(f.requestId);
        const tx = await f.buyerDesk.sendTradeRequest(f.issuerDesk.target, f.definitionId, f.definitionVersion, productPayload);
        const { tradeRequestId } = await eventArgs(tx, f.issuerDesk, "TradeRequested");
        const issue = await form({ kind: "deployment", requestId: tradeRequestId });
        expect(issue.fields["terms.buyer"]).to.include({ source: "request.requester", value: f.buyer.address });
        expect(issue.fields["terms.interestRate"]).to.include({
            source: "request.payload.interestRate", value: String(f.requestedTerms.interestRate)
        });
        expect(issue.fields["terms.finalRedemptionPercentage"]).to.include({ source: "field.default", value: "1000000" });
        expect(issue.fields["terms.pricingDate"]).to.include({ source: null, value: null });

        for (const result of [rfq, direct, issue]) {
            expect(result.action.status).to.equal("available");
            expect(result.quoteSelection).to.include({ status: "unsupported", indicationAddress: indication.target, indicationId });
            expect(result.quoteSelection.reason).to.match(/cannot be read automatically/i);
        }
        await expect(f.issuerDesk.createProductForRequests([tradeRequestId], f.payload)).to.emit(f.registry, "ProductCreated");
    });

    it("propagates a failed read from a third-party indication that advertised quote support", async function () {
        const f = await deployFixedRateBondDemo();
        const { indication } = await assignThirdPartyIndication(f, "UnreadableCurveIndicationMock");
        await expect(loadProductForm({ registry: f.registry, definitionId: f.definitionId,
            recipientDesk: f.issuerDesk.target, kind: "tradeRequest", settlementCurrency: "EUR" }))
            .to.be.revertedWithCustomError(indication, "QuoteReadFailed");
    });

    it("resolves the current XML part when a provider moves its indication without a new desk assignment", async function () {
        const f = await deployFixedRateBondDemo();
        const { indication, indicationId } = await assignThirdPartyIndication(f, "MovablePartIndicationMock");
        expect(await f.issuerDesk.productIndicationOfDefinition(f.definitionId)).to.deep.equal([indication.target, indicationId, 1n]);

        await indication.setPart(2);
        const current = await f.issuerDesk.productIndicationOfDefinition(f.definitionId);
        expect(current).to.deep.equal([indication.target, indicationId, 2n]);
        expect(await indication.statePartXmlTemplate(current.partId)).to.equal("<Curve/>");
    });

    it("preserves indication assignments across a pause and prevents reassignment after retirement", async function () {
        const { issuerDesk, definitionId, definitionVersion, indications, issuer, terms } = await deployFixedRateBondDemo();
        const curveId = await publishQuote(indications, issuer, terms, 350);
        const assignment = [definitionId, definitionVersion, indications.target, curveId];
        const active = 1n, suspended = 2n, retired = 3n;
        await issuerDesk.setProductIndication(...assignment);
        await issuerDesk.setOfferingStatus(definitionId, definitionVersion, suspended);
        await issuerDesk.setOfferingStatus(definitionId, definitionVersion, active);
        const current = await issuerDesk.productIndicationOfDefinition(definitionId);
        expect(current.productIndication).to.equal(indications.target);
        expect(current.indicationId).to.equal(curveId);
        await issuerDesk.setOfferingStatus(definitionId, definitionVersion, retired);
        await expect(issuerDesk.setProductIndication(...assignment))
            .to.be.revertedWithCustomError(issuerDesk, "OfferingNotActive").withArgs(definitionId, definitionVersion, retired);
    });

    it("requires a fresh assignment after a revision and allows a suspended participant to withdraw its indication", async function () {
        const { registry, definitionId, definitionVersion, issuerDesk, issuer, participants, indications,
            factory, termsResource, documentation, terms } = await deployFixedRateBondDemo();
        const curveId = await publishQuote(indications, issuer, terms, 350);
        const assign = version => issuerDesk.setProductIndication(definitionId, version, indications.target, curveId);
        await assign(definitionVersion);
        await registry.updateProductDefinition(definitionId, { productFactory: factory.target, productTermsTemplate: termsResource.target });
        const empty = [ZeroAddress, ZeroHash, 0n];
        expect(await issuerDesk.productIndicationOfDefinition(definitionId)).to.deep.equal(empty);
        const current = (await registry.productDefinitionState(definitionId)).version;
        await expect(assign(definitionVersion)).to.be.revertedWithCustomError(issuerDesk, "WrongDefinitionVersion").withArgs(definitionVersion, current);
        await issuerDesk.setOffering(definitionId, current, documentation.target);
        await expect(issuerDesk.setProductIndication(definitionId, current, factory.target, curveId))
            .to.be.revertedWithCustomError(issuerDesk, "InvalidProductIndication");
        await assign(current);
        expect((await issuerDesk.productIndicationOfDefinition(definitionId)).indicationId).to.equal(curveId);
        await participants.setParticipantStatus(issuer.address, 3); // Suspended
        await expect(assign(current)).to.be.revertedWithCustomError(issuerDesk, "ParticipantNotEligible");
        await expect(issuerDesk.clearProductIndication(definitionId)).to.emit(issuerDesk, "ProductIndicationCleared")
            .withArgs(definitionId, current);
        expect(await issuerDesk.productIndicationOfDefinition(definitionId)).to.deep.equal(empty);
    });
});
