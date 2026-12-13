import { expect } from "chai";
import { AbiCoder } from "ethers";
import { loadProductForm, resolveProductFields } from "../client/productForm.js";
import { deployFixedRateBondDemo, eventArgs } from "./helpers/fixedRateBondDemo.js";

describe("Product forms from factory schemas", function () {
    it("renders a quote, submits edited request values and issues a bond with the issuer's final terms", async function () {
        const { registry, definitionId, definitionVersion, issuerDesk, buyerDesk, issuer, buyer, indications, terms,
            couponPeriods, ethers, factory } = await deployFixedRateBondDemo();
        const formParams = { registry, definitionId, kind: "tradeRequest", recipientDesk: issuerDesk.target,
            settlementCurrency: "EUR", actingParticipant: buyer.address };
        const direct = await loadProductForm(formParams);
        expect(direct.fields.initialAggregateAmount.value).to.equal(null);
        expect(direct.fields.issuePrice).to.include({ value: "1000000", source: "field.default" });
        expect(direct.fields.couponsPerYear).to.include({ value: "2", source: "typeDefaults.couponsPerYear" });
        expect(direct.fields.couponsPerYear.options.map(option => option.value)).to.deep.equal(["1", "2", "4", "12"]);

        const quote = {
            symbol: "FIXED", durationInDays: 365, settlementDate: terms.settlementDate, maturityDate: terms.maturityDate,
            dayCountConvention: await factory.dayCountConvention(), couponRateBps: 350, currency: "EUR", yieldBps: 355,
            issuePriceE8: 9_825_000_000n, redemptionValueE8: 10_100_000_000n, minNotionalE8: 100_000_000n, maxNotionalE8: 999_000_000_000n
        };
        const publication = await eventArgs(await indications.connect(issuer).publishCurveIndications("Bond quotes", [quote]),
            indications, "IndicationPublished");
        await issuerDesk.setProductIndication(definitionId, definitionVersion, indications.target, publication.indicationId);
        const manual = await loadProductForm({ registry, definitionId, kind: "tradeRequest" });
        expect(manual.fields.issuePrice).to.include({ value: "1000000", source: "field.default" });
        expect(manual.fields.interestRate.value).to.equal(null);
        const request = await loadProductForm(formParams);
        expect(Object.keys(request.fields)).to.have.lengthOf(6);
        expect(request.fields.issuePrice).to.include({ value: "982500", source: "quote.issuePriceE8" });
        expect(request.fields.interestRate).to.include({ value: "35000", source: "quote.couponRateBps" });
        expect(request.fields.maturityDate.value).to.equal(String(terms.maturityDate));
        expect(request.fields.initialAggregateAmount.value).to.equal(null);
        expect(() => JSON.stringify(request)).not.to.throw();

        const wishes = Object.fromEntries(Object.entries(request.fields).map(([name, field]) => [name, field.value]));
        wishes.initialAggregateAmount = String(terms.initialAggregateAmount);
        wishes.issuePrice = "975000";
        const abi = AbiCoder.defaultAbiCoder();
        const requestBytes = abi.encode(request.schema.abiInputs, [wishes]);
        const sent = await eventArgs(await buyerDesk.sendTradeRequest(issuerDesk.target, definitionId, request.version, requestBytes),
            issuerDesk, "TradeRequested");
        await indications.connect(issuer).updateCurveQuote(publication.indicationId, { ...quote, couponRateBps: 0 });
        const current = await loadProductForm({ ...formParams, kind: "deployment", actingParticipant: issuer.address });
        expect(current.fields["terms.interestRate"]).to.include({ value: "0", source: "quote.couponRateBps" });
        const historic = await loadProductForm({ ...formParams, blockTag: request.blockTag });
        expect(historic.fields.interestRate.value).to.equal("35000");

        const fulfillment = { ...formParams, kind: "deployment", requestId: sent.tradeRequestId, actingParticipant: issuer.address };
        const unselected = await loadProductForm(fulfillment);
        expect(unselected.action.status).to.equal("available");
        expect(unselected.quoteSelection.status).to.equal("selectionRequired");
        expect(unselected.fields["terms.finalRedemptionPercentage"]).to.include({ value: "1000000", source: "field.default" });
        expect(unselected.fields["terms.finalRedemptionPercentage"]).not.to.have.property("quoteReference");
        const selectedQuote = unselected.quoteSelection.options[0].reference;
        const deployment = await loadProductForm({ ...fulfillment, selectedQuote });
        expect(deployment.fields["terms.buyer"]).to.include({ value: buyer.address, source: "request.requester" });
        expect(deployment.fields["terms.interestRate"]).to.include({ value: "35000", source: "request.payload.interestRate" });
        expect(deployment.fields["terms.issuePrice"]).to.include({ value: "975000", source: "request.payload.issuePrice" });
        expect(deployment.fields["terms.issuePrice"].requestReference).to.include({ requestId: sent.tradeRequestId });
        expect(deployment.fields["terms.issuePrice"]).not.to.have.property("quoteReference");
        expect(deployment.fields["terms.finalRedemptionPercentage"]).to.include({ value: "1010000", source: "quote.redemptionValueE8" });
        expect(deployment.fields["terms.finalRedemptionPercentage"].quoteReference).to.deep.equal(selectedQuote);
        expect(deployment.fields["terms.specifiedDenomination"].value).to.equal(null);
        const finalTerms = { ...terms };
        for (const [path, { value }] of Object.entries(deployment.fields)) {
            if (path.startsWith("terms.") && value !== null) finalTerms[path.slice(6)] = value;
        }
        finalTerms.issuePrice = "980000";
        const payload = abi.encode(deployment.schema.abiInputs, [{ terms: finalTerms, couponPeriods }]);
        const issued = await eventArgs(await issuerDesk.createProductForRequests([sent.tradeRequestId], payload), registry, "ProductCreated");
        const bond = await ethers.getContractAt("FixedRateBond", issued.product);
        expect(await bond.issuePrice()).to.equal(980000n);
        expect(await bond.interestRate()).to.equal(35000n);
        expect(await bond.finalRedemptionPercentage()).to.equal(1010000n);
        expect(await bond.tradeStatus()).to.equal(0n);
        expect((await issuerDesk.tradeRequestState(sent.tradeRequestId)).productPayload).to.equal(requestBytes);
    });

    it("converts percentage-of-par prices exactly and retains the source when the price requires rounding", async function () {
        const { schemas, glossary, ethers } = await deployFixedRateBondDemo();
        const schema = JSON.parse(await schemas.tradeRequestSchema());
        const xml = ethers.toUtf8String(await glossary.content());
        function price(issuePriceE8) {
            return resolveProductFields(schema, xml, { quote: { issuePriceE8, couponRateBps: 9007199254740993n } });
        }
        expect(price(10_000_000_000n).issuePrice).to.include({ value: "1000000", source: "quote.issuePriceE8" });
        expect(price(9_950_000_000n).issuePrice).to.include({ value: "995000", source: "quote.issuePriceE8" });
        const fields = price(9_825_000_001n);
        expect(fields.issuePrice).to.include({ value: null, source: "quote.issuePriceE8" });
        expect(fields.issuePrice.issue).to.match(/precision/);
        expect(fields.interestRate.value).to.equal("900719925474099300");
    });
});
