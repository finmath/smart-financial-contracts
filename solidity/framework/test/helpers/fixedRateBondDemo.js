import hre from "hardhat";
import { AbiCoder, keccak256, sha256, toUtf8Bytes } from "ethers";
import { publishParameterGlossary } from "../../resources/deployment/publish.js";
import { confirmReviewedParticipantData, createProgram } from "./participantRegistry.js";

export const utc = date => BigInt(Date.parse(`${date}T00:00:00Z`) / 1000);
export const DEMO_DATES = {
    clock: utc("2040-01-01"), pricing: utc("2040-03-28"), issue: utc("2040-04-01"),
    settlement: utc("2040-04-02"), firstCoupon: utc("2040-07-01"), maturity: utc("2041-01-01")
};
const TERMS_TYPE = "tuple(address buyer,uint256 initialAggregateAmount,uint256 specifiedDenomination,uint64 maturityDate,uint256 issuePrice,uint256 finalRedemptionPercentage,uint256 interestRate,uint8 couponsPerYear,uint64 pricingDate,uint64 issueDate,uint64 settlementDate)";
const PERIOD_TYPE = "tuple(uint64 startDate,uint64 endDate,uint64 paymentDate,uint64 referenceStartDate)";

export function encodeBondPayload(terms, couponPeriods) {
    return AbiCoder.defaultAbiCoder().encode(
        [`tuple(${TERMS_TYPE} terms,${PERIOD_TYPE}[] couponPeriods)`], [{ terms, couponPeriods }]
    );
}

export function encodeBondTradeData(documentationAddress, reviewedHash) {
    return AbiCoder.defaultAbiCoder().encode(["address", "bytes32"], [documentationAddress, reviewedHash]);
}

export async function advanceTo(ethers, timestamp) {
    await ethers.provider.send("evm_setNextBlockTimestamp", [Number(timestamp)]);
    await ethers.provider.send("evm_mine", []);
}

export function outcomeKeys(label) {
    const success = toUtf8Bytes(`${label}:success`);
    const failure = toUtf8Bytes(`${label}:failure`);
    return { success, failure, successHash: sha256(success), failureHash: sha256(failure) };
}

export async function eventArgs(transaction, contract, name) {
    const receipt = await transaction.wait();
    for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contract.target.toLowerCase()) continue;
        const event = contract.interface.parseLog(log);
        if (event?.name === name) return event.args;
    }
    throw new Error(`Missing ${name} event`);
}

/** A local demonstration using existing fixed-supply tokens and operator-driven payment outcomes. */
export async function deployFixedRateBondDemo({ withBuyerProgram = true } = {}) {
    const { ethers } = await hre.network.create();
    const [operator, issuer, buyer, outsider] = await ethers.getSigners();
    await advanceTo(ethers, DEMO_DATES.clock);
    async function deploy(name, args = [], options = {}) {
        const instance = await (await ethers.getContractFactory(name, options)).deploy(...args);
        await instance.waitForDeployment();
        return instance;
    }

    const participants = await deploy("ParticipantRegistry", [operator.address]);
    const registry = await deploy("ProductDefinitionRegistry", [participants.target]);
    const cash = await deploy("DemoToken", ["Demo cash (minor units)", "DCASH", operator.address, 200_000n]);
    const token = await deploy("DemoToken", ["Demo fixed-rate bond units", "DBOND", issuer.address, 3n]);
    const payment = await deploy("DemoPayment", [operator.address, cash.target]);
    const indications = await deploy("ProductTermsIndications", [issuer.address]);
    const productLib = await deploy("ProductLib");
    const bondSpec = await deploy("FixedRateBondSpec");
    const couponSettlement = await deploy("FixedRateBondCouponSettlement");
    const creator = await deploy("FixedRateBondCreator", [], {
        libraries: {
            ProductLib: productLib.target,
            FixedRateBondSpec: bondSpec.target,
            FixedRateBondCouponSettlement: couponSettlement.target
        }
    });
    const libraries = { FixedRateBondCreator: creator.target };
    async function resource(type, mediaType, text, publisher = operator) {
        const content = toUtf8Bytes(text);
        return deploy("TextResource", [publisher.address, type, mediaType, content, keccak256(content)], { signer: publisher });
    }
    const glossary = await publishParameterGlossary(resource);
    const schemas = await deploy("FixedRateBondSchemas", [glossary.target]);
    const factory = await deploy("FixedRateBondFactory",
        [registry.target, payment.target, token.target, schemas.target], { libraries });

    const termsText = '<FixedRateBond demo="true"/>';
    const termsResource = await resource(await factory.productTermsTemplateResourceType(), "application/xml", termsText);
    for (const participant of [issuer, buyer]) {
        await participants.registerParticipant({ participant: participant.address, lei: "00000000000000000098", bic: "DEMOXXXX" });
        await confirmReviewedParticipantData(participants, participant, "00000000000000000098", "DEMOXXXX");
    }
    const issuerDesk = await createProgram(ethers, participants, issuer, registry);

    const name = "Fixed-rate bond local demonstration";
    const definitionId = await registry.computeProductDefinitionId(name);
    await registry.connect(operator).publishProductDefinition({ name, productDefinition: {
        productFactory: factory.target, productTermsTemplate: termsResource.target
    } });
    const terms = {
        buyer: buyer.address, initialAggregateAmount: 30_003n, specifiedDenomination: 10_001n,
        maturityDate: DEMO_DATES.maturity, issuePrice: 985_000n,
        finalRedemptionPercentage: 1_000_000n, interestRate: 41_296n, couponsPerYear: 2,
        pricingDate: DEMO_DATES.pricing, issueDate: DEMO_DATES.issue, settlementDate: DEMO_DATES.settlement
    };
    const couponPeriods = [
        { startDate: DEMO_DATES.issue, endDate: DEMO_DATES.firstCoupon,
            paymentDate: DEMO_DATES.firstCoupon, referenceStartDate: DEMO_DATES.clock },
        { startDate: DEMO_DATES.firstCoupon, endDate: DEMO_DATES.maturity,
            paymentDate: DEMO_DATES.maturity, referenceStartDate: DEMO_DATES.firstCoupon }
    ];
    const requestedTerms = {
        initialAggregateAmount: terms.initialAggregateAmount,
        maturityDate: terms.maturityDate,
        settlementDate: terms.settlementDate,
        interestRate: terms.interestRate,
        couponsPerYear: BigInt(terms.couponsPerYear),
        issuePrice: 980_000n
    };
    const requestSchema = JSON.parse(await schemas.tradeRequestSchema());
    const deploymentSchema = JSON.parse(await schemas.deploymentSchema());
    const abi = AbiCoder.defaultAbiCoder();
    const requestedPayload = abi.encode(requestSchema.abiInputs, [requestedTerms]);
    const payload = abi.encode(deploymentSchema.abiInputs, [{ terms, couponPeriods }]);
    const definitionVersion = (await registry.getProductDefinition(definitionId)).version;
    const documentationText = `<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>
  <xsl:template match="/">Coupons and principal are payable in the cash asset specified by this bond.</xsl:template>
</xsl:stylesheet>`;
    const documentation = await resource(keccak256(toUtf8Bytes("demo:legal-documentation")), "application/xslt+xml", documentationText, issuer);
    await issuerDesk.setOffering(definitionId, definitionVersion, documentation.target);
    await issuerDesk.setOfferingParticipant(definitionId, definitionVersion, buyer.address, true);
    const requested = await eventArgs(await issuerDesk.connect(buyer).createTradeRequest(
        definitionId, definitionVersion, requestedPayload), issuerDesk, "TradeRequested");
    const issued = await eventArgs(await issuerDesk.createProductForRequests(
        [requested.tradeRequestId], payload), registry, "ProductCreated");
    const bond = await ethers.getContractAt("FixedRateBond", issued.product);
    // Two-sided desk scenarios also publish a separate offering for the buyer.
    const buyerDesk = withBuyerProgram ? await createProgram(ethers, participants, buyer, registry) : null;
    if (buyerDesk) await buyerDesk.setOffering(definitionId, definitionVersion, documentation.target);

    function agreementHash(documentationHash, productAddress = bond.target) {
        const payloadHash = keccak256(abi.encode(["address", "address", TERMS_TYPE, PERIOD_TYPE + "[]"],
            [productAddress, issuer.address, terms, couponPeriods]));
        const economicTermsHash = keccak256(abi.encode(["bytes32", "bytes32"],
            [payloadHash, keccak256(toUtf8Bytes(termsText))]));
        return keccak256(abi.encode(["bytes32", "bytes32", "address", "address"],
            [economicTermsHash, documentationHash, token.target, payment.target]));
    }
    const offeredTermsHash = agreementHash(keccak256(toUtf8Bytes(documentationText)));
    await payment.setProductAuthorized(bond.target, true);
    await cash.transfer(issuer.address, 100_000n);
    await cash.transfer(buyer.address, 100_000n);
    await cash.connect(issuer).approve(payment.target, 100_000n);
    await cash.connect(buyer).approve(payment.target, 100_000n);

    // Confirmation and cancellation repeat the original offer, prefixed with its generated ID.
    async function tradeArguments(initialSettlementData = "") {
        const tradeData = encodeBondTradeData(documentation.target, offeredTermsHash);
        return [await bond.tradeId(), issuer.address, buyer.address, tradeData,
            -terms.initialAggregateAmount, await bond.settlementAmount(), initialSettlementData];
    }
    async function agree() {
        const offer = (await tradeArguments()).slice(1);
        const inception = await eventArgs(await bond.connect(issuer).inceptTrade(...offer), bond, "TradeIncepted");
        await bond.connect(buyer).confirmTrade(inception.tradeId, ...offer);
    }
    return { ethers, operator, issuer, buyer, outsider, participants, registry, cash, token, payment,
        factory, schemas, libraries, glossary, indications, bond, issuerDesk, buyerDesk, terms, couponPeriods, definitionId, definitionVersion, requestId: requested.tradeRequestId,
        termsResource, documentation, documentationText, agreementHash, offeredTermsHash, agree, tradeArguments, payload, requestedTerms };
}
