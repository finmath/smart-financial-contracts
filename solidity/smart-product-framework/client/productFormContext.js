import { AbiCoder, Contract, ZeroAddress, getAddress, id, keccak256, toUtf8String } from "ethers";
import { resolveProductAction } from "./productFormAction.js";
import { loadFormQuote } from "./productFormQuote.js";

const factoryAbi = [
    "function supportsInterface(bytes4) view returns (bool)",
    "function schemaProvider() view returns (address)"
];
const schemaSourceId = id("schemaProvider()").slice(0, 10);
const schemasAbi = [
    "function deploymentSchema() view returns (string)",
    "function tradeRequestSchema() view returns (string)"
];
const glossaryAbi = [
    "function isFinalized() view returns (bool)",
    "function mediaType() view returns (string)",
    "function contentHash() view returns (bytes32)",
    "function content() view returns (bytes)"
];
const deskAbi = [
    "error UnknownTradeRequest(bytes32 tradeRequestId)",
    "function offerings(bytes32,uint256) view returns (address currentLegalDocument, address productIndication, bytes32 indicationId, uint8 status)",
    "function isEligibleCounterparty(bytes32,uint256,address) view returns (bool)",
    "function productIndicationOfDefinition(bytes32) view returns (address productIndication, bytes32 indicationId, uint256 partId)",
    "function tradeRequestState(bytes32) view returns ((uint8 status, uint64 createdAt, address requester, bytes32 productDefinitionId, uint256 productDefinitionVersion, bytes productPayload, address product))"
];

async function loadGlossary(schema, provider, at) {
    if (schema.abiInputs.length === 0 && !schema.glossary) return null;
    const resource = new Contract(schema.glossary.address, glossaryAbi, provider);
    if (!await resource.isFinalized(at)) throw new Error("The parameter glossary is not finalized");
    const [mediaType, hash, content] = await Promise.all([resource.mediaType(at), resource.contentHash(at), resource.content(at)]);
    if (mediaType !== "application/xml" || hash !== schema.glossary.contentHash.toLowerCase() || keccak256(content) !== hash) {
        throw new Error("The XML glossary does not match the product schema");
    }
    return toUtf8String(content);
}

const participantRegistryAbi = [
    "function participantOfProgram(address) view returns (address)",
    "function isActiveProgram(address,address) view returns (bool)",
    "function activeProgramsOf(address) view returns (address[])",
    "function isActiveParticipant(address) view returns (bool)"
];

async function programsForCatalog(participants, owner, catalog, at) {
    const programs = await participants.activeProgramsOf(owner, at);
    const matches = await Promise.all(programs.map(program => participants.isActiveProgram(program, catalog, at)));
    return programs.filter((_, i) => matches[i]);
}

async function resolveDesk(participants, catalog, recipientDesk, participant, provider, at) {
    let deskAddress = recipientDesk;
    if (deskAddress == null && participant != null) {
        const programs = await programsForCatalog(participants, participant, catalog, at);
        if (programs.length === 0) return { selection: { status: "blocked", reason: "The provider has no active program for this catalog." } };
        if (programs.length > 1) return { selection: { status: "unchecked", reason: "Select one of the provider's active programs." } };
        [deskAddress] = programs;
    }
    if (deskAddress == null) return {};
    deskAddress = getAddress(deskAddress);
    if (!await participants.isActiveProgram(deskAddress, catalog, at)) {
        throw new Error("The recipient desk is not registered and active for this product registry");
    }
    const deskParticipant = await participants.participantOfProgram(deskAddress, at);
    return { desk: new Contract(deskAddress, deskAbi, provider), deskParticipant };
}

async function readRequest(desk, requestId, at) {
    try {
        return await desk.tradeRequestState(requestId, at);
    } catch (error) {
        // Ethers and EIP-1193 providers use different error codes for the same ABI revert.
        if (error?.data === desk.interface.encodeErrorResult("UnknownTradeRequest", [requestId])) return null;
        throw error;
    }
}

async function decodeRequest(state, schemas, at) {
    const { abiInputs } = JSON.parse(await schemas.tradeRequestSchema(at));
    const abi = AbiCoder.defaultAbiCoder();
    try {
        const decoded = abi.decode(abiInputs, state.productPayload);
        // Strict round trip rejects trailing bytes and legacy deployment payloads with a decodable prefix.
        if (abi.encode(abiInputs, decoded) !== state.productPayload) throw new Error("Noncanonical encoding");
        const payload = (abiInputs.length === 1 && abiInputs[0].type === "tuple" ? decoded[0] : decoded).toObject(true);
        return { requester: state.requester, payload };
    } catch (cause) {
        throw new Error("The stored payload does not match this revision's trade request schema", { cause });
    }
}

/**
 * Read the schema and desk sources at a common mined height. blockHash is the initially observed header.
 * NO_PRODUCT_FORM_SCHEMA means the application needs a product-specific encoder.
 */
export async function loadProductFormContext({ registry, definitionId, kind, recipientDesk, actingParticipant, requestId,
    symbolId, selectedQuote, settlementCurrency, nominal, blockTag = "latest" }) {
    if (kind !== "tradeRequest" && kind !== "deployment") throw new Error("Unknown product form kind");
    if (requestId != null && (kind !== "deployment" || recipientDesk == null)) {
        throw new Error("Request defaults require a deployment form and a recipient desk");
    }
    if (blockTag === "pending") throw new Error("Product forms require a mined block");
    const provider = registry.runner.provider;
    const block = await provider.getBlock(blockTag);
    if (!block?.hash) throw new Error("The requested block is unavailable");
    const at = { blockTag: block.number };
    const definition = await registry.getProductDefinition(definitionId, at);
    const factoryAddress = definition.productDefinition.productFactory;
    const factory = new Contract(factoryAddress, factoryAbi, provider);
    const schemaProviderAddress = await factory.supportsInterface(schemaSourceId, at) ? await factory.schemaProvider(at) : ZeroAddress;
    if (schemaProviderAddress === ZeroAddress) {
        const error = new Error("This factory has no form schema provider");
        error.code = "NO_PRODUCT_FORM_SCHEMA";
        throw error;
    }
    const schemas = new Contract(schemaProviderAddress, schemasAbi, provider);
    const participants = new Contract(await registry.participantRegistryAddress(at), participantRegistryAbi, provider);
    const catalog = await registry.getAddress();
    const [json, { desk, deskParticipant, selection: programSelection }] = await Promise.all([
        kind === "deployment" ? schemas.deploymentSchema(at) : schemas.tradeRequestSchema(at),
        resolveDesk(participants, catalog, recipientDesk, kind === "deployment" ? actingParticipant : null, provider, at)
    ]);
    const schema = JSON.parse(json);
    if (schema.schemaVersion !== 1) throw new Error("Unsupported product form schema version");
    const [glossaryXml, requestState, offering] = await Promise.all([
        loadGlossary(schema, provider, at),
        requestId == null ? null : readRequest(desk, requestId, at),
        desk == null ? null : desk.offerings(definitionId, definition.version, at)
    ]);
    const currentLegalDocument = offering && offering.currentLegalDocument !== ZeroAddress ? offering.currentLegalDocument : null;
    const matchesDefinition = requestState?.productDefinitionId === definitionId.toLowerCase() &&
        requestState.productDefinitionVersion === definition.version;
    const [request, { definitionStatus, offeringStatus, action }] = await Promise.all([
        matchesDefinition ? decodeRequest(requestState, schemas, at) : undefined,
        resolveProductAction({ participants, definition, definitionId, kind, actingParticipant, deskParticipant, requestState, requestId, programSelection, desk, offering, at })
    ]);
    const nominalField = schema.quoteContext?.requestNominal;
    const storedNominal = request?.payload[nominalField?.field];
    const requestNominal = storedNominal == null ? null : { value: storedNominal, scale: nominalField.scale };
    const { selection, quote } = await loadFormQuote({ schema, desk, registry, definitionId, definitionVersion: definition.version,
        symbolId, selectedQuote, settlementCurrency,
        nominal: nominal ?? requestNominal, hasRequest: requestId != null, provider, at, blockHash: block.hash });
    const requestReference = request && { recipientDesk: desk.target, requestId, definitionId, version: String(definition.version) };
    const context = { request, requestReference, quote, quoteReference: selection.reference };
    return { schema, glossaryXml, context, blockTag: block.number, blockHash: block.hash, definitionId,
        definitionVersion: definition.version, definitionStatus, offeringStatus, action, factoryAddress, schemaProviderAddress, currentLegalDocument,
        recipientDesk: desk?.target ?? null, requestId: requestId ?? null, quoteSelection: selection };
}
