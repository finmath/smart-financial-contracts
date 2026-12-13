import { rejects } from "node:assert/strict";
import { expect } from "chai";
import { AbiCoder, id } from "ethers";
import { loadProductForm } from "../client/productForm.js";
import { DEMO_DATES, deployFixedRateBondDemo, eventArgs } from "./helpers/fixedRateBondDemo.js";

describe("Product form source selection", function () {
    let f;
    beforeEach(async function () { f = await deployFixedRateBondDemo(); });

    function form(options = {}) {
        return loadProductForm({ registry: f.registry, definitionId: f.definitionId, kind: "tradeRequest",
            recipientDesk: f.issuerDesk.target, settlementCurrency: "EUR", ...options });
    }

    function quote(symbol, couponRateBps, dayCountConvention = "ICMA_ACT/ACT") {
        return {
            symbol, couponRateBps, dayCountConvention, durationInDays: 365, currency: "EUR", yieldBps: couponRateBps,
            settlementDate: DEMO_DATES.settlement, maturityDate: DEMO_DATES.maturity,
            issuePriceE8: 10_000_000_000n, redemptionValueE8: 10_000_000_000n,
            minNotionalE8: 100_000_000n, maxNotionalE8: 1_000_000_000_000n
        };
    }

    async function assignQuotes(quotes, indication = f.indications) {
        const curves = indication.connect(f.issuer);
        const curveId = await curves.publishCurveIndications.staticCall("EUR", quotes);
        await curves.publishCurveIndications("EUR", quotes);
        await f.issuerDesk.setProductIndication(f.definitionId, f.definitionVersion, curves.target, curveId);
        return { curves, curveId };
    }

    async function request(payload) {
        const tx = await f.buyerDesk.sendTradeRequest(f.issuerDesk.target, f.definitionId, f.definitionVersion, payload);
        return (await eventArgs(tx, f.issuerDesk, "TradeRequested")).tradeRequestId;
    }

    it("requires a choice among active quotes and excludes withdrawn quotes and suspended curves", async function () {
        const { curves, curveId } = await assignQuotes([quote("A", 350), quote("B", 400)]);
        const ambiguous = await form();
        expect(ambiguous.quoteSelection.quoteSelectionRequired).to.equal(true);
        expect(ambiguous.quoteSelection.options.map(({ symbol, symbolId, compatible }) => ({ symbol, symbolId, compatible })))
            .to.deep.equal(["A", "B"].map(symbol =>
            ({ symbol, symbolId: id(symbol), compatible: true })));
        expect(ambiguous.fields.interestRate.value).to.equal(null);
        const selectedQuote = ambiguous.quoteSelection.options[0].reference;
        const lookup = await form({ symbolId: id("A") });
        expect(lookup.quoteSelection.status).to.equal("selectionRequired");
        expect(lookup.fields.interestRate.value).to.equal(null);
        const selected = await form({ selectedQuote });
        expect(selected.fields.interestRate.value).to.equal("35000");

        await curves.withdrawCurveQuote(curveId, "A");
        expect((await form({ symbolId: id("A") })).quoteSelection).to.include({ status: "unavailable", explicitlyRequested: true });
        expect((await form()).fields.interestRate.value).to.equal("40000");
        expect((await form({ selectedQuote, blockTag: selected.blockTag })).fields.interestRate.value).to.equal("35000");

        await curves.setIndicationStatus(curveId, 2);
        expect((await form()).fields.interestRate.value).to.equal(null);
        expect((await form({ symbolId: id("B") })).quoteSelection).to.include({ status: "unavailable", explicitlyRequested: true });
    });

    it("keeps an assigned quote readable when the offering suspends new requests", async function () {
        await assignQuotes([quote("FIXED", 350)]);
        const options = { actingParticipant: f.buyer.address };
        const active = await form(options);
        await f.issuerDesk.setOfferingStatus(f.definitionId, f.definitionVersion, 2);
        const suspended = await form(options);
        expect(suspended.action.status).to.equal("blocked");
        expect(suspended.quoteSelection.status).to.equal("selected");
        expect(suspended.fields.interestRate).to.include({ value: "35000", source: "quote.couponRateBps" });
        expect((await form({ ...options, blockTag: active.blockTag })).action.status).to.equal("available");
    });

    it("requires the displayed reference for an explicit choice on new requests and direct creation", async function () {
        const { curves, curveId } = await assignQuotes([quote("FIXED", 350)]);
        const displayed = await form();
        const reference = displayed.quoteSelection.options[0].reference;
        await curves.updateCurveQuote(curveId, quote("FIXED", 500));
        for (const kind of ["tradeRequest", "deployment"]) {
            const field = kind === "deployment" ? "terms.interestRate" : "interestRate";
            const lookup = await form({ kind, symbolId: reference.symbolId });
            expect(lookup.quoteSelection).to.include({ status: "selectionRequired", explicitlyRequested: true });
            expect(lookup.fields[field]).to.include({ value: null, source: null });
            const stale = await form({ kind, selectedQuote: reference });
            expect(stale.quoteSelection.status).to.equal("stale");
            expect(stale.fields[field].value).to.equal(null);
            const current = await form({ kind, selectedQuote: lookup.quoteSelection.options[0].reference });
            expect(current.fields[field]).to.include({ value: "50000", source: "quote.couponRateBps" });
            expect((await form({ kind })).fields[field].value).to.equal("50000");
        }
    });

    it("checks the desk assignment, definition revision and publication at the referenced height", async function () {
        const noAssignment = await form();
        const terms = quote("UNCHANGED", 350);
        const { curves, curveId } = await assignQuotes([terms]);
        const first = await form();
        const firstReference = first.quoteSelection.options[0].reference;
        const replayAt = (reference, origin) => form({ selectedQuote: {
            ...reference, blockNumber: origin.blockTag, blockHash: origin.blockHash
        } });
        expect((await replayAt(firstReference, noAssignment)).quoteSelection.status).to.equal("stale");

        await curves.updateCurveQuote(curveId, terms);
        const republished = await form();
        const secondReference = republished.quoteSelection.options[0].reference;
        expect(secondReference.quoteHash).to.equal(firstReference.quoteHash);
        expect(secondReference.quoteVersion).not.to.equal(firstReference.quoteVersion);
        expect((await replayAt(secondReference, first)).quoteSelection.status).to.equal("stale");

        await f.registry.updateProductDefinition(f.definitionId, {
            productFactory: f.factory.target, productTermsTemplate: f.termsResource.target
        });
        const currentVersion = (await f.registry.productDefinitionState(f.definitionId)).version;
        await f.issuerDesk.setOffering(f.definitionId, currentVersion, f.documentation.target);
        await f.issuerDesk.setProductIndication(f.definitionId, currentVersion, curves.target, curveId);
        const revised = await form();
        const newestReference = revised.quoteSelection.options[0].reference;
        expect(newestReference.quoteVersion).to.equal(secondReference.quoteVersion);
        expect((await replayAt(newestReference, republished)).quoteSelection.status).to.equal("stale");
    });

    it("does not apply an unrelated day-count convention to the requested coupon", async function () {
        await assignQuotes([quote("A", 800, "ACT/360")]);
        expect((await form()).fields.interestRate.value).to.equal(null);
        const selected = await form({ symbolId: id("A") });
        expect(selected.quoteSelection.status).to.equal("dayCountMismatch");
        expect(selected.quoteSelection.options[0]).to.include({ dayCountConvention: "ACT/360", compatible: false });
    });

    it("checks the canonical recipient, product definition, revision and request status", async function () {
        const { ethers, registry, issuerDesk, definitionId, factory, termsResource } = f;
        const stored = await issuerDesk.tradeRequestState(f.requestId);
        const requestId = await request(stored.productPayload);
        const input = { kind: "deployment", recipientDesk: issuerDesk.target, requestId };
        const unofficialDesk = await (await ethers.getContractFactory("TradeableProductProgram")).deploy(
            f.issuer.address, registry.target, f.participants.target
        );
        await unofficialDesk.waitForDeployment();
        await rejects(form({ ...input, recipientDesk: unofficialDesk.target }), /desk is not registered/i);
        const fulfilled = await form({ ...input, requestId: f.requestId });
        expect(fulfilled.action.status).to.equal("blocked");
        expect(fulfilled.action.checks.request.reason).to.match(/fulfilled/i);
        expect(fulfilled.fields["terms.buyer"].value).to.equal(f.buyer.address);

        const productDefinition = { productFactory: factory.target, productTermsTemplate: termsResource.target };
        await registry.publishProductDefinition({ name: "Second bond", productDefinition });
        const other = await registry.computeProductDefinitionId("Second bond");
        const mismatched = await form({ ...input, definitionId: other });
        expect(mismatched.action.status).to.equal("blocked");
        expect(mismatched.fields["terms.buyer"].value).to.equal(null);

        const original = await form(input);
        expect(original.fields["terms.buyer"].value).to.equal(f.buyer.address);
        await registry.updateProductDefinition(definitionId, productDefinition);
        const revised = await form(input);
        expect(revised.action.status).to.equal("blocked");
        expect(revised.action.checks.request.reason).to.match(/revision/i);
        expect(revised.fields["terms.buyer"].value).to.equal(null);
        expect((await form({ ...input, blockTag: original.blockTag })).version).to.equal("1");
    });

    it("preserves EUR buyer wishes when the issuer replaces its offer with a USD quote paying back 95 percent", async function () {
        await assignQuotes([quote("A", 350)]);
        const buyerForm = await form({ actingParticipant: f.buyer.address });
        expect(buyerForm.fields.interestRate).to.include({ value: "35000", source: "quote.couponRateBps" });
        const wishes = Object.fromEntries(Object.entries(buyerForm.fields).map(([field, hint]) => [field, hint.value]));
        wishes.initialAggregateAmount = "30003";
        const requestId = await request(AbiCoder.defaultAbiCoder().encode(buyerForm.schema.abiInputs, [wishes]));
        const replacement = await (await f.ethers.getContractFactory("ProductTermsIndications")).deploy(f.issuer.address);
        await assignQuotes([{ ...quote("B", 600), currency: "USD", redemptionValueE8: 9_500_000_000n }], replacement);

        const params = { kind: "deployment", requestId };
        const issuerForm = await form(params);
        expect(issuerForm.quoteSelection.options[0]).to.include({ currency: "USD", currencyStatus: "mismatch", compatible: false });
        for (const result of [issuerForm, await form({ ...params, selectedQuote: issuerForm.quoteSelection.options[0].reference })]) {
            expect(result.quoteSelection.status).to.equal("currencyMismatch");
            expect(result.fields["terms.interestRate"]).to.include({ value: "35000", source: "request.payload.interestRate" });
            expect(result.fields["terms.finalRedemptionPercentage"]).to.include({ value: "1000000", source: "field.default" });
            expect(result.fields["terms.specifiedDenomination"].value).to.equal(null);
            expect(result.action.status).to.equal("available");
        }
    });

    it("binds the issuer's selection to the source, symbol, publication and original block", async function () {
        const { curves, curveId } = await assignQuotes([{ ...quote("FIXED", 350), redemptionValueE8: 9_500_000_000n }]);
        const requestId = await request((await f.issuerDesk.tradeRequestState(f.requestId)).productPayload);
        const params = { kind: "deployment", requestId };
        const before = await form(params);
        const selectedQuote = before.quoteSelection.options[0].reference;
        const redemption = result => result.fields["terms.finalRedemptionPercentage"];
        expect(redemption(await form({ ...params, symbolId: id("FIXED") })).source).to.equal("field.default");
        const chosen = await form({ ...params, selectedQuote });
        expect(chosen.quoteSelection.status).to.equal("selected");
        expect(redemption(chosen)).to.include({ value: "950000", source: "quote.redemptionValueE8" });
        expect(redemption(chosen).quoteReference).to.deep.equal(selectedQuote);
        expect(selectedQuote).to.include({ indicationAddress: curves.target, indicationId: curveId, symbolId: id("FIXED"),
            blockNumber: before.blockTag, blockHash: before.blockHash });

        await curves.updateCurveQuote(curveId, { ...quote("FIXED", 351), redemptionValueE8: 9_400_000_000n });
        const updated = await form({ ...params, selectedQuote });
        expect(updated.quoteSelection.status).to.equal("stale");
        expect(redemption(updated)).to.include({ value: "1000000", source: "field.default" });
        const current = updated.quoteSelection.options[0].reference;
        expect(current.quoteVersion).not.to.equal(selectedQuote.quoteVersion);
        const other = await (await f.ethers.getContractFactory("ProductTermsIndications")).deploy(f.issuer.address);
        await assignQuotes([{ ...quote("FIXED", 351), redemptionValueE8: 9_400_000_000n }], other);
        const switched = await form({ ...params, selectedQuote: current });
        expect(switched.quoteSelection.options[0].reference.quoteHash).to.equal(current.quoteHash);
        expect(switched.quoteSelection.status).to.equal("stale");
        expect(redemption(switched).source).to.equal("field.default");
        expect(redemption(await form({ ...params, selectedQuote, blockTag: before.blockTag })).value).to.equal("950000");
    });

    it("checks a versionless publisher's original block and complete quote contents across later reads", async function () {
        const terms = { ...quote("EXTERNAL", 350), issuePriceE8: 9_950_000_001n };
        const { curves, curveId } = await assignQuotes([terms]);
        const publisher = await (await f.ethers.getContractFactory("UnversionedQuoteIndicationMock")).deploy(curveId, curves.target);
        await f.issuerDesk.setProductIndication(f.definitionId, f.definitionVersion, publisher.target, curveId);
        const initial = await form();
        const selectedQuote = initial.quoteSelection.options[0].reference;
        expect(selectedQuote).not.to.have.property("quoteVersion");
        await f.issuerDesk.setOperator(f.outsider.address, true);
        const reviewed = await form({ selectedQuote });
        expect(reviewed.blockTag).to.be.greaterThan(initial.blockTag);
        expect(reviewed.quoteSelection.status).to.equal("selected");
        expect(reviewed.fields.issuePrice).to.include({ value: null, source: "quote.issuePriceE8" });
        expect(reviewed.fields.issuePrice.issue).to.match(/precision/);
        expect(reviewed.fields.issuePrice.quoteReference).to.deep.equal(selectedQuote);

        const wrongBlock = await form({ selectedQuote: { ...selectedQuote, blockHash: reviewed.blockHash } });
        expect(wrongBlock.quoteSelection.status).to.equal("stale");
        await curves.updateCurveQuote(curveId, { ...terms, yieldBps: 351 });
        expect((await form({ selectedQuote })).quoteSelection.status).to.equal("stale");
        const latest = (await form()).quoteSelection.options[0].reference;
        const differentContents = await form({ selectedQuote: {
            ...latest, blockNumber: initial.blockTag, blockHash: initial.blockHash
        } });
        expect(differentContents.quoteSelection.status).to.equal("stale");
    });

    it("compares the quote band in currency units, leaves deviations editable and requires consent for an unchecked currency", async function () {
        const { curves, curveId } = await assignQuotes([{ ...quote("BAND", 350), minNotionalE8: 100n * 10n ** 8n,
            maxNotionalE8: 300n * 10n ** 8n }]);
        const params = { actingParticipant: f.buyer.address };
        for (const [value, status] of [["9999", "outside"], ["10000", "within"], ["25000", "within"], ["30000", "within"], ["30001", "outside"]]) {
            const result = await form({ ...params, nominal: { value, scale: 2 } });
            expect(result.action.status).to.equal("available");
            expect(result.quoteSelection.options[0]).to.include({ currencyStatus: "match", nominalStatus: status });
            if (status === "outside") expect(result.quoteSelection.warning).to.match(/outside/i);
        }
        const requestId = await request((await f.issuerDesk.tradeRequestState(f.requestId)).productPayload);
        const fromRequest = await form({ kind: "deployment", requestId });
        expect(fromRequest.quoteSelection.options[0].nominalStatus).to.equal("outside"); // 300.03 EUR
        const noCurrency = { ...params, settlementCurrency: undefined, nominal: { value: "25000", scale: 2 } };
        const unchecked = await form(noCurrency);
        const [option] = unchecked.quoteSelection.options;
        expect(option).to.include({ currencyStatus: "unchecked", nominalStatus: "unchecked" });
        expect(unchecked.quoteSelection.status).to.equal("selectionRequired");
        expect(unchecked.fields.interestRate.value).to.equal(null);
        expect((await form({ ...noCurrency, symbolId: option.symbolId })).fields.interestRate.value).to.equal(null);
        const explicitlyChosen = await form({ ...noCurrency, selectedQuote: option.reference });
        expect(explicitlyChosen.fields.interestRate.value).to.equal("35000");
        expect(explicitlyChosen.quoteSelection.options[0].currencyStatus).to.equal("unchecked");

        await curves.updateCurveQuote(curveId, { ...quote("BAND", 350), minNotionalE8: 0, maxNotionalE8: 0 });
        const openBand = await form({ ...params, nominal: { value: "100000000000000000000", scale: 0 } });
        expect(openBand.quoteSelection.options[0].nominalStatus).to.equal("within");
    });

    it("rejects malformed, extended and legacy deployment bytes as request defaults", async function () {
        const canonical = (await f.issuerDesk.tradeRequestState(f.requestId)).productPayload;
        for (const payload of ["0x01", canonical + "00", f.payload]) {
            const requestId = await request(payload);
            await rejects(form({ kind: "deployment", recipientDesk: f.issuerDesk.target, requestId }),
                /does not match this revision's trade request schema/i);
        }
    });
});
