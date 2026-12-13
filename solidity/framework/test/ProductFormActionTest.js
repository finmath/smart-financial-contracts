import { rejects } from "node:assert/strict";
import { expect } from "chai";
import { ZeroHash } from "ethers";
import { loadProductForm } from "../client/productForm.js";
import { confirmReviewedParticipantData, createProgram } from "./helpers/participantRegistry.js";
import { deployFixedRateBondDemo, eventArgs } from "./helpers/fixedRateBondDemo.js";

describe("Product form action availability", function () {
    let f;
    beforeEach(async function () { f = await deployFixedRateBondDemo(); });

    function form(options = {}) {
        return loadProductForm({ registry: f.registry, definitionId: f.definitionId, kind: "tradeRequest",
            recipientDesk: f.issuerDesk.target, ...options });
    }

    async function openRequest() {
        const { productPayload } = await f.issuerDesk.tradeRequestState(f.requestId);
        const tx = await f.buyerDesk.sendTradeRequest(f.issuerDesk.target, f.definitionId, f.definitionVersion, productPayload);
        return (await eventArgs(tx, f.issuerDesk, "TradeRequested")).tradeRequestId;
    }

    async function actions(requestId, options = {}) {
        return Promise.all([
            form({ actingParticipant: f.buyer.address, ...options }),
            form({ kind: "deployment", ...options }),
            form({ kind: "deployment", requestId, ...options })
        ]);
    }

    it("keeps all three forms readable across suspension, retirement and archival at their selected blocks", async function () {
        const requestId = await openRequest();
        const expected = [
            ["Active", ["available", "available", "available"]],
            ["Suspended", ["blocked", "blocked", "available"]],
            ["Retired", ["blocked", "blocked", "blocked"]],
            ["Archived", ["blocked", "blocked", "blocked"]]
        ];
        let suspendedBlock;
        for (const [index, [label, statuses]] of expected.entries()) {
            if (index > 0) await f.registry.setProductDefinitionStatus(f.definitionId, index + 1);
            const forms = await actions(requestId);
            expect(forms.map(entry => entry.definitionStatus)).to.deep.equal([label, label, label]);
            expect(forms.map(entry => entry.action.kind)).to.deep.equal(["tradeRequest", "directCreation", "createForRequest"]);
            expect(forms.map(entry => entry.action.status)).to.deep.equal(statuses);
            for (const entry of forms) expect(entry.action.reason).to.be.a("string").and.not.empty;
            if (label === "Suspended") {
                suspendedBlock = forms[2].blockTag;
                expect(forms[2].fields["terms.buyer"].value).to.equal(f.buyer.address);
                await f.issuerDesk.createProductForRequests.staticCall([requestId], f.payload);
            }
        }
        const historical = await form({ kind: "deployment", requestId, blockTag: suspendedBlock });
        expect(historical.definitionStatus).to.equal("Suspended");
        expect(historical.action.status).to.equal("available");
    });

    it("separates offering status from catalog status and counterparty eligibility at the selected block", async function () {
        const requestId = await openRequest();
        await f.issuerDesk.setOfferingStatus(f.definitionId, f.definitionVersion, 2);
        const suspended = await actions(requestId);
        for (const entry of suspended) {
            expect(entry).to.include({ definitionStatus: "Active", offeringStatus: "Suspended",
                currentLegalDocument: f.documentation.target });
        }
        expect(suspended.map(entry => entry.action.status)).to.deep.equal(["blocked", "blocked", "available"]);
        expect(suspended[0].action.reason).to.match(/offering is suspended/i);
        expect(suspended[0].action.checks.requester.status).to.equal("available");
        await f.issuerDesk.createProductForRequests.staticCall([requestId], f.payload);

        await f.issuerDesk.setOfferingStatus(f.definitionId, f.definitionVersion, 3);
        const retired = await actions(requestId);
        for (const entry of retired) {
            expect(entry.offeringStatus).to.equal("Retired");
            expect(entry.action.status).to.equal("blocked");
            expect(entry.action.checks.offering.reason).to.match(/retired/i);
        }
        expect(retired[2].action.checks.request.reason).to.match(/expired/i);
        const historic = await form({ kind: "deployment", requestId, blockTag: suspended[2].blockTag });
        expect(historic.offeringStatus).to.equal("Suspended");
        expect(historic.action.status).to.equal("available");
    });

    it("checks the requester and provider only for the actions that require their eligibility", async function () {
        const requestId = await openRequest();
        const active = await actions(requestId);
        await f.participants.setParticipantStatus(f.buyer.address, 3);
        const buyerSuspended = await actions(requestId);
        expect(buyerSuspended.map(entry => entry.action.status)).to.deep.equal(["blocked", "available", "blocked"]);
        expect(buyerSuspended[2].action.checks.requester).to.include({ status: "blocked", address: f.buyer.address });
        // The form has no buyer until a payload is supplied. The bond checks the buyer in that payload.
        await expect(f.issuerDesk.createProduct(f.definitionId, f.definitionVersion, f.payload))
            .to.be.revertedWithCustomError(f.bond, "BuyerNotEligible").withArgs(f.buyer.address);

        await f.participants.setParticipantStatus(f.buyer.address, 2);
        await f.participants.setParticipantStatus(f.issuer.address, 3);
        for (const entry of await actions(requestId)) {
            expect(entry.action.status).to.equal("blocked");
            expect(entry.action.checks.provider).to.include({ status: "blocked", address: f.issuer.address });
        }
        expect((await form()).action.status).to.equal("blocked"); // An unknown buyer cannot mask a blocked provider.
        const historical = await actions(requestId, { blockTag: active[0].blockTag });
        expect(historical.map(entry => entry.action.status)).to.deep.equal(["available", "available", "available"]);
    });

    it("distinguishes missing principals, self-requests, and a participant without a program", async function () {
        const anonymous = await form();
        expect(anonymous.action.status).to.equal("unchecked");
        expect(anonymous.action.checks.requester).to.include({ status: "unchecked", address: null });
        expect(anonymous.action.checks.provider.status).to.equal("available");
        expect((await form({ kind: "deployment", recipientDesk: null })).action.status).to.equal("unchecked");
        expect((await form({ kind: "deployment", recipientDesk: null, actingParticipant: f.issuer.address })).action.status)
            .to.equal("available");
        expect((await form({ actingParticipant: f.issuer.address })).action.reason).to.match(/itself/);
        expect((await form({ kind: "deployment", actingParticipant: f.buyer.address })).action.reason).to.match(/does not own/);

        const lei = "00000000000000000098", bic = "DEMOXXXX";
        await f.participants.registerParticipant({ participant: f.outsider.address, lei, bic });
        await confirmReviewedParticipantData(f.participants, f.outsider, lei, bic);
        expect((await form({ actingParticipant: f.outsider.address })).action.status).to.equal("blocked");
        await f.issuerDesk.setOfferingParticipant(f.definitionId, f.definitionVersion, f.outsider.address, true);
        const noDesk = await form({ actingParticipant: f.outsider.address });
        expect(noDesk.action.status).to.equal("available");
        const tx = await f.issuerDesk.connect(f.outsider).createTradeRequest(f.definitionId, f.definitionVersion, "0x");
        const { tradeRequestId } = await eventArgs(tx, f.issuerDesk, "TradeRequested");
        expect((await f.issuerDesk.tradeRequestState(tradeRequestId)).requester).to.equal(f.outsider.address);
        await expect(f.issuerDesk.connect(f.outsider).withdrawTradeRequest(tradeRequestId)).to.emit(f.issuerDesk, "TradeRequestWithdrawn");
        expect(await f.participants.activeProgramsOf(f.outsider.address)).to.deep.equal([]);
    });

    it("uses the selected active program when a provider runs several", async function () {
        const options = { kind: "deployment", actingParticipant: f.issuer.address, recipientDesk: null };
        expect(await form(options)).to.include({ recipientDesk: f.issuerDesk.target, offeringStatus: "Active" });
        const second = await createProgram(f.ethers, f.participants, f.issuer, f.registry);
        const unselected = await form(options);
        expect(unselected.action.status).to.equal("unchecked");
        expect(unselected.offeringStatus).to.equal(null);
        const unpublished = await form({ ...options, recipientDesk: second.target });
        expect(unpublished.recipientDesk).to.equal(second.target);
        expect(unpublished.offeringStatus).to.equal("Unknown");
        expect(unpublished.action.checks.offering.status).to.equal("blocked");
        expect(unpublished.currentLegalDocument).to.equal(null);
        await f.participants.connect(f.issuer).setProgramActive(second.target, false);
        await rejects(form({ ...options, recipientDesk: second.target }), /not registered and active/);
        expect((await form(options)).recipientDesk).to.equal(f.issuerDesk.target);
    });

    it("shows the selected offering's legal resource and current eligibility at the requested block", async function () {
        const requestId = await openRequest();
        const original = await form({ actingParticipant: f.buyer.address });
        expect(original.currentLegalDocument).to.equal(f.documentation.target);
        await f.issuerDesk.setOfferingParticipant(f.definitionId, f.definitionVersion, f.buyer.address, false);
        expect((await form({ actingParticipant: f.buyer.address })).action.status).to.equal("blocked");
        const creation = await form({ kind: "deployment", requestId });
        expect(creation.action.checks.requester).to.include({ status: "blocked", address: f.buyer.address });
        expect((await form({ actingParticipant: f.buyer.address, blockTag: original.blockTag })).action.status).to.equal("available");
    });

    it("blocks product creation for an unknown request at this desk", async function () {
        const unknown = await form({ kind: "deployment", requestId: ZeroHash });
        expect(unknown.action).to.include({ kind: "createForRequest", status: "blocked" });
        expect(unknown.action.checks.request.reason).to.match(/unknown/i);
        expect(unknown.fields["terms.buyer"].value).to.equal(null);
    });
});
