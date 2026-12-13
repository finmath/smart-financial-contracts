import { Contract, ZeroAddress, getAddress } from "ethers";

const definitionStatuses = ["Unknown", "Active", "Suspended", "Retired", "Archived"];
const requestStatuses = ["Unknown", "Active", "Fulfilled", "Withdrawn", "Rejected", "Expired"];
const clientAbi = ["function isEligibleClient(address, bytes32) view returns (bool)"];
const directoryAbi = ["function tradingContractOf(address) view returns (address)"];

function check(allowed, reason) {
    return { status: allowed ? "available" : "blocked", reason };
}

function requestCheck(state, definitionId, version) {
    if (!state) return check(false, "The request is unknown to this desk.");
    if (state.productDefinitionId !== definitionId.toLowerCase()) {
        return check(false, "The request does not belong to this definition.");
    }
    if (state.productDefinitionVersion !== version) {
        return check(false, "The request belongs to a different definition revision.");
    }
    const status = requestStatuses[Number(state.status)] ?? "Unknown";
    return check(status === "Active", `The request is ${status.toLowerCase()}.`);
}

/** Availability of the desk/registry action for client principals at the form's block. */
export async function resolveProductAction({
    registry, definition, definitionId, kind, actingClient, deskClient, requestState, requestId, provider, at
}) {
    const newRequest = kind === "tradeRequest";
    const existing = requestId != null;
    const actionKind = newRequest ? "tradeRequest" : existing ? "issueForRequest" : "directIssue";
    const definitionStatus = definitionStatuses[Number(definition.status)] ?? "Unknown";
    const checks = {
        definition: check(definitionStatus === "Active" || (existing && definitionStatus === "Suspended"),
            `The definition is ${definitionStatus.toLowerCase()}.`)
    };
    if (existing) checks.request = requestCheck(requestState, definitionId, definition.version);

    const actor = actingClient == null ? null : getAddress(actingClient);
    const issuer = deskClient ?? (newRequest ? null : actor);
    const requester = newRequest ? actor :
        requestState?.productDefinitionId === definitionId.toLowerCase() ? requestState.requester : null;
    const requireDesk = newRequest ? requester : (deskClient == null ? issuer : null);
    const [clientRegistryAddress, directoryAddress] = await Promise.all([
        issuer || requester ? registry.clientRegistryAddress(at) : null,
        requireDesk ? registry.tradingContractFactory(at) : null
    ]);
    const clients = clientRegistryAddress && new Contract(clientRegistryAddress, clientAbi, provider);
    const directory = directoryAddress && new Contract(directoryAddress, directoryAbi, provider);

    async function participant(role, address, needsDesk) {
        if (!address) return { status: "unchecked", address: null, reason: `The ${role} client is unspecified.` };
        const [eligible, desk] = await Promise.all([
            clients.isEligibleClient(address, definitionId, at),
            needsDesk ? directory.tradingContractOf(address, at) : null
        ]);
        if (!eligible) return { address, ...check(false, `The ${role} is not eligible for this definition.`) };
        if (desk === ZeroAddress) return { address, ...check(false, `The ${role} has no registered trading desk.`) };
        return { address, ...check(true, `The ${role} is eligible for this definition.`) };
    }

    const [providerCheck, requesterCheck] = await Promise.all([
        participant("provider", issuer, !newRequest && deskClient == null),
        newRequest || existing ? participant("requester", requester, newRequest) : null
    ]);
    checks.provider = providerCheck;
    if (requesterCheck) checks.requester = requesterCheck;
    if (newRequest && issuer && requester) {
        checks.parties = issuer !== requester
            ? check(true, "The request is addressed to another client.")
            : check(false, "A client cannot send a trade request to itself.");
    }
    if (!newRequest && actor && deskClient) {
        checks.actingClient = actor === deskClient
            ? check(true, "The acting client owns the issuing desk.")
            : check(false, "The acting client does not own the issuing desk.");
    }

    const results = Object.values(checks);
    const decision = results.find(item => item.status === "blocked") ??
        results.find(item => item.status === "unchecked") ??
        check(true, "The desk and registry permit this action at the selected block.");
    return { definitionStatus, action: { kind: actionKind, status: decision.status, reason: decision.reason, checks } };
}
