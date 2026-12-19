import { getAddress } from "ethers";

const definitionStatuses = ["Unknown", "Active", "Suspended", "Retired", "Archived"];
const offeringStatuses = ["Unknown", "Active", "Suspended", "Retired"];
const requestStatuses = ["Unknown", "Active", "Fulfilled", "Withdrawn", "Rejected", "Expired"];

function check(allowed, reason) {
    return { status: allowed ? "available" : "blocked", reason };
}

function lifecycleCheck(subject, status, existingRequest) {
    return check(status === "Active" || (existingRequest && status === "Suspended"),
        `The ${subject} is ${status.toLowerCase()}.`);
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
    participants, definition, definitionId, kind, actingParticipant, deskParticipant, requestState, requestId, programSelection, desk, offering, at
}) {
    const newRequest = kind === "tradeRequest";
    const existing = requestId != null;
    const actionKind = newRequest ? "tradeRequest" : existing ? "createForRequest" : "directCreation";
    const definitionStatus = definitionStatuses[Number(definition.status)] ?? "Unknown";
    const offeringStatus = offering ? offeringStatuses[Number(offering.status)] ?? "Unknown" : null;
    const checks = { definition: lifecycleCheck("definition", definitionStatus, existing) };
    if (existing) checks.request = requestCheck(requestState, definitionId, definition.version);

    const actor = actingParticipant == null ? null : getAddress(actingParticipant);
    const provider = deskParticipant ?? (newRequest ? null : actor);
    const requester = newRequest ? actor :
        requestState?.productDefinitionId === definitionId.toLowerCase() ? requestState.requester : null;
    if (programSelection) checks.program = programSelection;
    if (offering) {
        checks.offering = offeringStatus === "Unknown"
            ? check(false, "The program does not offer this definition revision.")
            : lifecycleCheck("offering", offeringStatus, existing);
    }

    async function participant(role, address) {
        if (!address) return { status: "unchecked", address: null, reason: `The ${role} participant is unspecified.` };
        const active = await participants.isActiveParticipant(address, at);
        if (!active) return { address, ...check(false, `The ${role} is not active in the participant registry.`) };
        if (role === "requester" && offering && offeringStatus !== "Unknown" &&
            !await desk.isEligibleCounterparty(definitionId, definition.version, address, at)) {
            return { address, ...check(false, "The requester is not eligible for this offering.") };
        }
        return { address, ...check(true, `The ${role} is active in the participant registry.`) };
    }

    if (newRequest && provider && requester) {
        checks.parties = provider !== requester
            ? check(true, "The request is addressed to another participant.")
            : check(false, "A participant cannot send a trade request to itself.");
    }
    const [providerCheck, requesterCheck] = await Promise.all([
        participant("provider", provider),
        newRequest || existing ? participant("requester", requester) : null
    ]);
    checks.provider = providerCheck;
    if (requesterCheck) checks.requester = requesterCheck;
    if (!newRequest && actor && deskParticipant) {
        checks.actingParticipant = actor === deskParticipant
            ? check(true, "The acting participant owns the originating program.")
            : check(false, "The acting participant does not own the originating program.");
    }

    const results = Object.values(checks);
    const decision = results.find(item => item.status === "blocked") ??
        results.find(item => item.status === "unchecked") ??
        check(true, "The desk and registry permit this action at the selected block.");
    return { definitionStatus, offeringStatus, action: { kind: actionKind, status: decision.status, reason: decision.reason, checks } };
}
