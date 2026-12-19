// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * ERC-4804 resource contract. In auto mode, the URL
 *
 *   web3://<address>:<chain-id>/xml/0
 *
 * is translated to xml(uint256(0)). The function intentionally returns a
 * string: ERC-6860's clarification of ERC-4804 treats an omitted `returns`
 * query as ABI-encoded bytes, and string has the same dynamic ABI layout.
 */
contract XmlFragmentStore {
    error UnknownPart(uint256 partId);

    function resolveMode() external pure returns (bytes32) {
        return bytes32("auto");
    }

    function xml(uint256 partId) external pure returns (string memory) {
        return _xml(partId);
    }

    function xmlHash(uint256 partId) external pure returns (bytes32) {
        return keccak256(bytes(_xml(partId)));
    }

    function _xml(uint256 partId) private pure returns (string memory) {
        if (partId == 0) {
            return
                "<party>"
                "<name>Alice</name>"
                "<role>payer</role>"
                "</party>";
        }
        if (partId == 1) {
            return
                "<terms>"
                "<currency>EUR</currency>"
                "<notional>1000000</notional>"
                "</terms>";
        }
        revert UnknownPart(partId);
    }
}

/**
 * Minimal ERC-8100-style template provider whose XIncludes point to the
 * XmlFragmentStore through ERC-4804 web3:// URLs.
 */
contract Erc8100Web3IncludeDemo {
    XmlFragmentStore public immutable fragmentStore;

    bytes16 private constant HEX_SYMBOLS = "0123456789abcdef";

    constructor(XmlFragmentStore fragmentStore_) {
        fragmentStore = fragmentStore_;
    }

    function stateXmlTemplate() external view returns (string memory) {
        return string.concat(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
            "<demo xmlns:xi=\"http://www.w3.org/2001/XInclude\" ",
            "xmlns:evmstate=\"urn:evm:state:1.0\">",
            _include(0),
            _include(1),
            "</demo>"
        );
    }

    function _include(uint256 partId) private view returns (string memory) {
        string memory href = string.concat(
            "web3://",
            _toHex(address(fragmentStore)),
            ":",
            _toDecimalString(block.chainid),
            "/xml/",
            _toDecimalString(partId)
        );

        string memory integrity = string.concat(
            "keccak256-",
            _toHex(fragmentStore.xmlHash(partId))
        );

        return string.concat(
            "<xi:include href=\"",
            href,
            "\" parse=\"xml\" evmstate:integrity=\"",
            integrity,
            "\"/>"
        );
    }

    function _toHex(address value) private pure returns (string memory) {
        bytes20 data = bytes20(value);
        bytes memory result = new bytes(42);
        result[0] = "0";
        result[1] = "x";

        for (uint256 i = 0; i < data.length; ++i) {
            uint8 b = uint8(data[i]);
            result[2 + 2 * i] = HEX_SYMBOLS[b >> 4];
            result[3 + 2 * i] = HEX_SYMBOLS[b & 0x0f];
        }
        return string(result);
    }

    function _toHex(bytes32 value) private pure returns (string memory) {
        bytes memory result = new bytes(66);
        result[0] = "0";
        result[1] = "x";

        for (uint256 i = 0; i < 32; ++i) {
            uint8 b = uint8(value[i]);
            result[2 + 2 * i] = HEX_SYMBOLS[b >> 4];
            result[3 + 2 * i] = HEX_SYMBOLS[b & 0x0f];
        }
        return string(result);
    }

    function _toDecimalString(uint256 value) private pure returns (string memory) {
        if (value == 0) {
            return "0";
        }

        uint256 digits;
        uint256 cursor = value;
        while (cursor != 0) {
            ++digits;
            cursor /= 10;
        }

        bytes memory result = new bytes(digits);
        cursor = value;
        while (cursor != 0) {
            --digits;
            result[digits] = bytes1(uint8(48 + cursor % 10));
            cursor /= 10;
        }
        return string(result);
    }
}
