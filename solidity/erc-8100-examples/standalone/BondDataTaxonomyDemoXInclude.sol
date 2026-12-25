// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.19;

import {
    IXMLRepresentableStateVersionedHashed,
    IXMLRepresentableState, IRepresentableStateVersioned, IRepresentableStateHashed
} from "@finmath.net/representable-contract-state/contracts/IRepresentableState.sol";

/**
 * @title BondDataTaxonomyDemoXInclude
 * @notice Same demo contract as BondDataTaxonomyDemo, but its XML template uses
 *         ERC-8100 "External template includes" via XInclude (xi:include).
 *
 *         For testing, this template references files with a commit hash in the GitLab repo.
 *         A robust alternative would be to reference files in IPFS
 *
 *         IMPORTANT: The evmstate:integrity values are keccak256 hashes of the *raw bytes*
 *         served at each href. If you change any XML file (even whitespace/newlines),
 *         you MUST recompute the hash and update the integrity attribute accordingly.
 */
contract BondDataTaxonomyDemoXInclude is IXMLRepresentableStateVersionedHashed {

    // --- Core parties and identifiers ---

    address public immutable owner;

    string public issuerName;
    string public issuerLei;

    string public isin;
    string public instrumentName;

    // --- Key dates (UNIX timestamps, seconds since epoch, UTC) ---

    uint256 public issueDate;
    uint256 public maturityDate;

    // --- Economic terms ---

    uint256 public notionalAmount;               // e.g. 500_000_000_00 for 500,000,000.00 (scale 2)
    string  public currency;                     // e.g. "EUR"

    int256  public couponRateBP;                 // fixed rate in bp * 1e2, 2.5000% => 25000 (scale 4)
    string  public dayCountFraction;             // e.g. "30E/360"
    uint256 public couponFrequencyMonths;        // e.g. 12 for annual, 6 for semi-annual

    // --- Legal / status ---

    string  public governingLaw;                 // e.g. "DE"
    string  public status;                       // e.g. "Issued", "Matured", ...

    // --- Versioning for XML state ---

    uint256 private _stateVersion;

    // --- Events ---

    event CouponUpdated(int256 newCouponRateBP);
    event StatusUpdated(string newStatus);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor(address _owner) {
        owner = _owner;

        // Example issuer and instrument identifiers
        issuerName  = "Example Issuer SA";
        issuerLei   = "5493001KJTIIGC8Y1R12";
        isin        = "XS1234567890";
        instrumentName = "Example 2.50% 2030";

        // Example dates (approximate UTC midnights)
        issueDate      = 1736899200;   // ~ 2025-01-15T00:00:00Z
        maturityDate   = 1894838400;   // ~ 2030-01-15T00:00:00Z

        // Economic terms
        notionalAmount        = 500_000_000_00; // 500,000,000.00
        currency              = "EUR";
        couponRateBP          = 25000;         // 2.5000%
        dayCountFraction      = "30E/360";
        couponFrequencyMonths = 12;            // annual

        // Legal / status
        governingLaw          = "DE";
        status                = "Issued";

        _stateVersion = 1;
    }

    // --- Mutations for demo purposes ---

    function updateCouponRate(int256 newCouponRateBP) external onlyOwner {
        couponRateBP = newCouponRateBP;
        _stateVersion += 1;
        emit CouponUpdated(newCouponRateBP);
    }

    function updateStatus(string calldata newStatus) external onlyOwner {
        status = newStatus;
        _stateVersion += 1;
        emit StatusUpdated(newStatus);
    }

    // --- IRepresentableState.sol ---

    /// @inheritdoc IXMLRepresentableState
    function stateXmlTemplate() external pure override returns (string memory) {
        // The root template is very small and just includes an externally hosted BDT fragment.
        return
            "<Contract xmlns='urn:example:contract'"
                " xmlns:evmstate='urn:evm:state:1.0'"
                " xmlns:xi='http://www.w3.org/2001/XInclude'"
                " evmstate:chain-id=''"
                " evmstate:contract-address=''"
                " evmstate:block-number=''>"
                "<xi:include"
                    " href='https://gitlab.com/finmath/representable-contract-state/-/raw/fe92decd4401014cb19a4a8495dfa6bcf6aa53a5/representable-contract-state-web/src/test/resources/xincludes/bdt/bonddata.xml'"
                    " evmstate:integrity='keccak256-0xc1faa078e131d994ed9ecab2757eb78ca4d25256917903fffc39a4b9e5661b7a'/>"
            "</Contract>";
    }

    /// @inheritdoc IRepresentableStateVersioned
    function stateVersion() external view override returns (uint256) {
        return _stateVersion;
    }

    /// @inheritdoc IRepresentableStateHashed
    function stateHash() external view override returns (bytes32) {
        // Three hashes to reduce stack depth in compilation
        bytes32 p1 = keccak256(abi.encode(owner, issuerName, issuerLei, isin, instrumentName));
        bytes32 p2 = keccak256(abi.encode(issueDate, maturityDate, notionalAmount, currency));
        bytes32 p3 = keccak256(abi.encode(couponRateBP, dayCountFraction, couponFrequencyMonths, governingLaw, status));

        return keccak256(abi.encode(p1, p2, p3));
    }
}
