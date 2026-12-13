import { rejects } from "node:assert/strict";
import { expect } from "chai";
import { DOMParser } from "@xmldom/xmldom";
import { AbiCoder, id, keccak256, parseUnits, toUtf8Bytes, toUtf8String, ZeroAddress } from "ethers";
import { loadProductForm } from "../client/productForm.js";
import { deployFixedRateBondDemo, encodeBondPayload, encodeBondTradeData, eventArgs } from "./helpers/fixedRateBondDemo.js";

const PRODUCT_FACTORY_INTERFACE_ID = "0xb1494e03";
const PRODUCT_SCHEMAS_INTERFACE_ID = "0xd28593f7";
const GLOSSARY_TYPE = id("SPF:PARAMETER_GLOSSARY:V1");

describe("Fixed-rate bond deployment schema", function () {
    it("discovers, encodes and issues a bond from its definition", async function () {
        const { ethers, registry, factory: bondFactory, issuerDesk, definitionId, issuer, buyer, terms, couponPeriods,
            termsResource, documentation, token, payment } =
            await deployFixedRateBondDemo();
        const { productDefinition, version } = await registry.getProductDefinition(definitionId);
        const factory = await ethers.getContractAt("IProductFactory", productDefinition.productFactory);
        expect(await factory.supportsInterface(PRODUCT_FACTORY_INTERFACE_ID)).to.equal(true);
        expect(await factory.supportsInterface(id("statePartJsonTemplate(uint256)").slice(0, 10))).to.equal(false);
        const source = await ethers.getContractAt("IProductSchemaSource", factory.target);
        expect(await factory.supportsInterface(source.interface.getFunction("schemaProvider").selector)).to.equal(true);
        const schemas = await ethers.getContractAt("IProductSchemas", await source.schemaProvider());
        expect(await schemas.supportsInterface(PRODUCT_SCHEMAS_INTERFACE_ID)).to.equal(true);
        const schema = JSON.parse(await schemas.deploymentSchema());
        expect(schema.schemaVersion).to.equal(1);

        const glossaryResource = await ethers.getContractAt("ITextResource", schema.glossary.address);
        expect(await glossaryResource.isFinalized()).to.equal(true);
        expect(await glossaryResource.resourceType()).to.equal(GLOSSARY_TYPE);
        expect(await glossaryResource.mediaType()).to.equal("application/xml");
        const glossaryBytes = await glossaryResource.content();
        expect(keccak256(glossaryBytes)).to.equal(schema.glossary.contentHash);
        expect(await glossaryResource.contentHash()).to.equal(schema.glossary.contentHash);
        const glossary = new DOMParser().parseFromString(toUtf8String(glossaryBytes), "application/xml");
        const glossaryTypes = new Map(Array.from(glossary.documentElement.childNodes)
            .filter(node => node.nodeType === 1)
            .map(element => [element.getAttribute("id"), element]));
        const fieldType = path => glossaryTypes.get(schema.fields[path].typeRef);

        // Every ABI leaf has a presentation definition, including each member of the coupon array.
        const [payloadTuple] = schema.abiInputs;
        const fields = payloadTuple.components.flatMap(({ name, type, components }) =>
            components.map(field => [`${name}${type.endsWith("[]") ? "[]" : ""}.${field.name}`, field.type]));
        expect(Object.keys(schema.fields)).to.have.members(fields.map(([path]) => path));
        for (const [path, abiType] of fields) {
            expect(fieldType(path)?.getAttribute("abiType"), path).to.equal(abiType);
        }

        const amountType = fieldType("terms.initialAggregateAmount");
        expect(fieldType("terms.specifiedDenomination")).to.equal(amountType);
        expect(amountType.getAttribute("kind")).to.equal("decimal");
        const { typeRef, value: dayCount } = schema.fixedConventions.dayCountConvention;
        const optionValues = element => Array.from(element.getElementsByTagName("option"), option => option.getAttribute("value"));
        expect(optionValues(glossaryTypes.get(typeRef))).to.include(dayCount);
        const frequencies = optionValues(fieldType("terms.couponsPerYear")).map(Number);
        const allowedFrequencies = schema.fields["terms.couponsPerYear"].allowedValues;
        expect(allowedFrequencies).to.have.members([1, 2, 4, 12]);
        expect(frequencies).to.include.members(allowedFrequencies);
        expect(allowedFrequencies).to.include(terms.couponsPerYear);

        const issueTerms = {
            ...terms,
            initialAggregateAmount: parseUnits("600.06", Number(amountType.getAttribute("scale"))),
            specifiedDenomination: parseUnits("200.02", Number(amountType.getAttribute("scale"))),
            interestRate: parseUnits("3.9876", Number(fieldType("terms.interestRate").getAttribute("scale")))
        };
        const abi = AbiCoder.defaultAbiCoder();
        const payload = abi.encode(schema.abiInputs, [{ terms: issueTerms, couponPeriods }]);
        const expectedTerms = { ...terms, initialAggregateAmount: 60_006n, specifiedDenomination: 20_002n, interestRate: 39_876n };
        expect(payload).to.equal(encodeBondPayload(expectedTerms, couponPeriods));

        const issued = await eventArgs(await issuerDesk.createProduct(definitionId, version, payload), registry, "ProductCreated");
        const bond = await ethers.getContractAt("FixedRateBond", issued.product);
        expect(await registry.isRegisteredProduct(bond.target)).to.equal(true);
        expect(await factory.isFactoryDeployedProduct(bond.target)).to.equal(true);
        expect(await bond.productFactory()).to.equal(factory.target);
        expect(await bond.productDefinitionId()).to.equal(definitionId);
        expect(await bond.productDefinitionVersion()).to.equal(version);
        expect(await bond.productProvider()).to.equal(issuer.address);
        for (const source of [bondFactory, bond]) {
            expect(await source.dayCountConvention()).to.equal(dayCount);
            expect(await source.amountScale()).to.equal(BigInt(amountType.getAttribute("scale")));
            expect(await source.rateScale()).to.equal(BigInt(fieldType("terms.interestRate").getAttribute("scale")));
            expect(await source.percentageScale()).to.equal(BigInt(fieldType("terms.issuePrice").getAttribute("scale")));
        }
        expect(fieldType("terms.finalRedemptionPercentage")).to.equal(fieldType("terms.issuePrice"));
        for (const [name, value] of Object.entries(expectedTerms)) {
            expect(await bond[name](), name).to.equal(value);
        }
        expect(await bond.couponPeriodCount()).to.equal(couponPeriods.length);
        for (const [index, period] of couponPeriods.entries()) {
            expect((await bond.couponPeriods(index)).toObject()).to.deep.equal(period);
        }

        const payloadHash = keccak256(abi.encode(["address", "address", ...payloadTuple.components],
            [bond.target, issuer.address, issueTerms, couponPeriods]));
        const economicTermsHash = keccak256(abi.encode(["bytes32", "bytes32"], [payloadHash, await termsResource.contentHash()]));
        expect(await bond.economicTermsHash()).to.equal(economicTermsHash);
        const agreementHash = keccak256(abi.encode(["bytes32", "bytes32", "address", "address"],
            [economicTermsHash, await documentation.contentHash(), token.target, payment.target]));
        const offer = [issuer.address, buyer.address, encodeBondTradeData(documentation.target, agreementHash),
            -issueTerms.initialAggregateAmount, await bond.settlementAmount(), ""];
        const inception = await eventArgs(await bond.connect(issuer).inceptTrade(...offer), bond, "TradeIncepted");
        await expect(bond.connect(buyer).confirmTrade(inception.tradeId, ...offer))
            .to.emit(bond, "TradeConfirmed").withArgs(buyer.address, inception.tradeId);
        expect(await bond.agreedTermsHash()).to.equal(agreementHash);
    });

    it("accepts every advertised coupon frequency through the issuance path", async function () {
        const { schemas, registry, issuerDesk, definitionId, definitionVersion, terms } = await deployFixedRateBondDemo();
        const schema = JSON.parse(await schemas.deploymentSchema());
        for (const frequency of schema.fields["terms.couponsPerYear"].allowedValues) {
            // Maturity is January 1. Use one regular period ending at maturity for each frequency.
            const end = terms.maturityDate;
            const startDate = new Date(Number(end) * 1000);
            startDate.setUTCMonth(startDate.getUTCMonth() - 12 / frequency);
            const start = BigInt(startDate.getTime() / 1000);
            const issueTerms = { ...terms, couponsPerYear: frequency, pricingDate: start, issueDate: start, settlementDate: start };
            const period = { startDate: start, endDate: end, paymentDate: end, referenceStartDate: start };
            const payload = AbiCoder.defaultAbiCoder().encode(schema.abiInputs, [{ terms: issueTerms, couponPeriods: [period] }]);
            await expect(issuerDesk.createProduct(definitionId, definitionVersion, payload))
                .to.emit(registry, "ProductCreated");
        }
    });

    it("shares one schema provider across factories and checks the provider and glossary at deployment", async function () {
        const { ethers, issuer, registry, payment, token, libraries, glossary, schemas, factory } =
            await deployFixedRateBondDemo();
        const factoryType = await ethers.getContractFactory("FixedRateBondFactory", { libraries });
        const deployFactory = provider => factoryType.deploy(registry.target, payment.target, token.target, provider);
        const anotherFactory = await deployFactory(schemas.target);
        expect(await factory.schemaProvider()).to.equal(schemas.target);
        expect(await anotherFactory.schemaProvider()).to.equal(schemas.target);
        await expect(deployFactory(glossary.target)).to.be.revertedWithCustomError(factory, "InvalidSchemaProvider")
            .withArgs(glossary.target);

        const schemasType = await ethers.getContractFactory("FixedRateBondSchemas");
        const resource = await ethers.getContractFactory("TextResource");
        const xml = await glossary.content();
        const hash = keccak256(xml);
        const staged = await resource.deploy(issuer.address, GLOSSARY_TYPE, "application/xml", "0x", hash);
        const wrongMedia = await resource.deploy(issuer.address, GLOSSARY_TYPE, "text/plain", xml, hash);
        const wrongType = await resource.deploy(issuer.address, id("other"), "application/xml", xml, hash);
        const otherXml = toUtf8Bytes("<parameterGlossary/>");
        const wrongContent = await resource.deploy(issuer.address, GLOSSARY_TYPE, "application/xml", otherXml, keccak256(otherXml));
        for (const anchor of [staged.target, wrongMedia.target, wrongType.target, wrongContent.target, issuer.address]) {
            await expect(schemasType.deploy(anchor)).to.be.revertedWithCustomError(schemas, "InvalidParameterGlossary").withArgs(anchor);
        }
    });

    it("issues bonds directly and for a non-binding request with a schema-free factory", async function () {
        const { ethers, registry, issuerDesk, buyerDesk, payment, token, libraries, definitionId, termsResource, documentation,
            terms, couponPeriods, requestedTerms } = await deployFixedRateBondDemo();
        const factoryType = await ethers.getContractFactory("FixedRateBondFactory", { libraries });
        const factory = await factoryType.deploy(registry.target, payment.target, token.target, ZeroAddress);
        expect(await factory.schemaProvider()).to.equal(ZeroAddress);
        await registry.updateProductDefinition(definitionId, { productFactory: factory.target, productTermsTemplate: termsResource.target });
        const { version } = await registry.getProductDefinition(definitionId);
        await issuerDesk.setOffering(definitionId, version, documentation.target);
        await issuerDesk.setOfferingParticipant(definitionId, version, terms.buyer, true);
        for (const kind of ["tradeRequest", "deployment"]) {
            await rejects(loadProductForm({ registry, definitionId, recipientDesk: issuerDesk.target, kind }), /no form schema provider/i);
        }

        const payload = encodeBondPayload(terms, couponPeriods);
        const direct = await eventArgs(await issuerDesk.createProduct(definitionId, version, payload), registry, "ProductCreated");
        const requestType = "tuple(uint256 initialAggregateAmount,uint64 maturityDate,uint64 settlementDate,uint256 interestRate,uint8 couponsPerYear,uint256 issuePrice)";
        const requestBytes = AbiCoder.defaultAbiCoder().encode([requestType], [requestedTerms]);
        const request = await eventArgs(await buyerDesk.sendTradeRequest(issuerDesk.target, definitionId, version, requestBytes),
            issuerDesk, "TradeRequested");
        const fulfilled = await eventArgs(await issuerDesk.createProductForRequests([request.tradeRequestId], payload), registry, "ProductCreated");
        const state = await issuerDesk.tradeRequestState(request.tradeRequestId);
        expect(state.product).to.equal(fulfilled.product);
        expect(state.productPayload).to.equal(requestBytes);
        expect(direct.product).not.to.equal(fulfilled.product);
        for (const address of [direct.product, fulfilled.product]) {
            const bond = await ethers.getContractAt("FixedRateBond", address);
            expect(await bond.productFactory()).to.equal(factory.target);
            expect(await bond.issuePrice()).to.equal(terms.issuePrice);
            expect(await bond.tradeStatus()).to.equal(0n);
        }
    });
});
