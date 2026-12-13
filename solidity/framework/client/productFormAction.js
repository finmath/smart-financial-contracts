import { getAddress } from "ethers";

const definitionStatuses = ["Unknown", "Active", "Suspended", "Retired", "Archived"];
const requestStatuses = ["Unknown", "Active", "Fulfilled", "Withdrawn", "Rejected", "Expired"];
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

/** Availability of the desk/registry action for participant principals at the form's block. */
export async function resolveProductAction({
    participants, definition, definitionId, kind, actingParticipant, deskParticipant, requestState, requestId, programSelection, desk, currentLegalDocument, at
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

    const actor = actingParticipant == null ? null : getAddress(actingParticipant);
    const issuer = deskParticipant ?? (newRequest ? null : actor);
    const requester = newRequest ? actor :
        requestState?.productDefinitionId === definitionId.toLowerCase() ? requestState.requester : null;
    if (programSelection) checks.program = programSelection;
    if (desk) {
        checks.offering = check(currentLegalDocument != null, currentLegalDocument
            ? "The program offers this definition revision." : "The program does not offer this definition revision.");
    }

    async function participant(role, address) {
        if (!address) return { status: "unchecked", address: null, reason: `The ${role} participant is unspecified.` };
        const eligible = await participants.isEligibleParticipant(address, definitionId, at);
        if (!eligible) return { address, ...check(false, `The ${role} is not eligible for this definition.`) };
        if (role === "requester" && currentLegalDocument && !await desk.isEligibleCounterparty(definitionId, definition.version, address, at)) {
            return { address, ...check(false, "The requester is not eligible for this offering.") };
        }
        return { address, ...check(true, `The ${role} is eligible for this definition.`) };
    }

    if (newRequest && issuer && requester) {
        checks.parties = issuer !== requester
            ? check(true, "The request is addressed to another participant.")
            : check(false, "A participant cannot send a trade request to itself.");
    }
    const [providerCheck, requesterCheck] = await Promise.all([
        participant("provider", issuer),
        newRequest || existing ? participant("requester", requester) : null
    ]);
    checks.provider = providerCheck;
    if (requesterCheck) checks.requester = requesterCheck;
    if (!newRequest && actor && deskParticipant) {
        checks.actingParticipant = actor === deskParticipant
            ? check(true, "The acting participant owns the issuing desk.")
            : check(false, "The acting participant does not own the issuing desk.");
    }

    const results = Object.values(checks);
    const decision = results.find(item => item.status === "blocked") ??
        results.find(item => item.status === "unchecked") ??
        check(true, "The desk and registry permit this action at the selected block.");
    return { definitionStatus, action: { kind: actionKind, status: decision.status, reason: decision.reason, checks } };
}
