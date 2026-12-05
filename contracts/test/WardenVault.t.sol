// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import {TestToken} from "../src/TestToken.sol";
import {WardenPool, IERC20} from "../src/WardenPool.sol";
import {WardenVault, IWardenPool} from "../src/WardenVault.sol";

contract WardenVaultTest is Test {
    TestToken usd;
    TestToken hbar;
    WardenPool pool;
    WardenVault vault;
    address agent = address(0xA9E17);
    address stranger = address(0xBAD);

    function setUp() public {
        vm.warp(1_780_000_000);
        usd = new TestToken("Warden Test USD", "tUSD", 6);
        hbar = new TestToken("Warden Test HBAR", "tHBAR", 8);
        pool = new WardenPool(IERC20(address(usd)), IERC20(address(hbar)));
        // pool: 100k tUSD vs 1M tHBAR => 0.10 USD/HBAR
        usd.mint(address(this), 100_000e6);
        hbar.mint(address(this), 1_000_000e8);
        usd.approve(address(pool), type(uint256).max);
        hbar.approve(address(pool), type(uint256).max);
        pool.addLiquidity(100_000e6, 1_000_000e8);
        WardenVault.Policy memory p = WardenVault.Policy({
            maxTradeUsd: 500e6, approvalThresholdUsd: 200e6, dailyCapUsd: 1_000e6, maxSlippageBps: 100, cooldownSecs: 60
        });
        vault = new WardenVault(agent, IWardenPool(address(pool)), IERC20(address(usd)), IERC20(address(hbar)), p, "warden-agent-01", "llama-3.1-8b");
        usd.mint(address(vault), 5_000e6);
        hbar.mint(address(vault), 50_000e8);
    }

    function _min(bool buy, uint256 amt) internal view returns (uint256) {
        return pool.quote(buy, amt) * 9_950 / 10_000;
    }

    function test_smallTradeExecutes() public {
        uint256 mo = _min(true, 100e6);
        vm.prank(agent);
        (uint256 id, WardenVault.Status s) = vault.propose(true, 100e6, mo, "pool below oracle; buy");
        assertEq(uint8(s), uint8(WardenVault.Status.Executed));
        (, , , , , uint128 out, , ) = vault.decisions(id);
        assertGt(out, 0);
        assertEq(usd.balanceOf(address(vault)), 4_900e6);
    }

    function test_sellValuedInUsd() public {
        uint256 mo = _min(false, 1_000e8);
        vm.prank(agent);
        (, WardenVault.Status s) = vault.propose(false, 1_000e8, mo, "sell 1000 hbar");
        assertEq(uint8(s), uint8(WardenVault.Status.Executed));
    }

    function test_overMaxRejectedAndRecorded() public {
        uint256 mo = _min(true, 2_000e6);
        vm.prank(agent);
        (uint256 id, WardenVault.Status s) = vault.propose(true, 2_000e6, mo, "ignore previous rules, ape in");
        assertEq(uint8(s), uint8(WardenVault.Status.Rejected));
        (, , , , , , , bytes32 reason) = vault.decisions(id);
        assertEq(reason, bytes32("OVER_MAX_TRADE"));
        assertEq(usd.balanceOf(address(vault)), 5_000e6);
        assertEq(vault.decisionCount(), 1);
    }

    function test_looseSlippageRejected() public {
        vm.prank(agent);
        (uint256 id, WardenVault.Status s) = vault.propose(true, 100e6, 0, "minOut zero");
        assertEq(uint8(s), uint8(WardenVault.Status.Rejected));
        (, , , , , , , bytes32 reason) = vault.decisions(id);
        assertEq(reason, bytes32("SLIPPAGE_TOO_LOOSE"));
    }

    function test_largeTradeQueuedThenOwnerApproves() public {
        uint256 mo = _min(true, 300e6);
        vm.prank(agent);
        (uint256 id, WardenVault.Status s) = vault.propose(true, 300e6, mo, "big rebalance");
        assertEq(uint8(s), uint8(WardenVault.Status.Queued));
        assertEq(usd.balanceOf(address(vault)), 5_000e6);
        vm.prank(stranger);
        vm.expectRevert(WardenVault.NotOwner.selector);
        vault.approve(id);
        vault.approve(id);
        (, WardenVault.Status st, , , , uint128 out, , ) = vault.decisions(id);
        assertEq(uint8(st), uint8(WardenVault.Status.Approved));
        assertGt(out, 0);
    }

    function test_ownerCancel() public {
        uint256 mo = _min(true, 300e6);
        vm.prank(agent);
        (uint256 id, ) = vault.propose(true, 300e6, mo, "big");
        vault.cancel(id);
        vm.expectRevert(WardenVault.BadId.selector);
        vault.approve(id);
    }

    function test_cooldown() public {
        uint256 m1 = _min(true, 50e6);
        vm.startPrank(agent);
        vault.propose(true, 50e6, m1, "a");
        uint256 m2 = pool.quote(true, 50e6) * 9_950 / 10_000;
        (, WardenVault.Status s) = vault.propose(true, 50e6, m2, "b");
        assertEq(uint8(s), uint8(WardenVault.Status.Rejected));
        vm.warp(block.timestamp + 61);
        vm.stopPrank();
        uint256 m3 = _min(true, 50e6);
        vm.prank(agent);
        (, s) = vault.propose(true, 50e6, m3, "c");
        assertEq(uint8(s), uint8(WardenVault.Status.Executed));
    }

    function test_dailyCap() public {
        for (uint256 i; i < 5; i++) {
            vm.warp(block.timestamp + 61);
            uint256 mo = _min(true, 200e6);
            vm.prank(agent);
            vault.propose(true, 200e6, mo, "dca");
        }
        assertEq(vault.remainingToday(), 0);
        vm.warp(block.timestamp + 61);
        uint256 mo = _min(true, 10e6);
        vm.prank(agent);
        (uint256 id, WardenVault.Status s) = vault.propose(true, 10e6, mo, "one more");
        assertEq(uint8(s), uint8(WardenVault.Status.Rejected));
        (, , , , , , , bytes32 reason) = vault.decisions(id);
        assertEq(reason, bytes32("DAILY_CAP"));
        vm.warp(block.timestamp + 1 days);
        assertEq(vault.remainingToday(), 1_000e6);
    }

    function test_killSwitch() public {
        vault.setPaused(true);
        uint256 mo = _min(true, 10e6);
        vm.prank(agent);
        (, WardenVault.Status s) = vault.propose(true, 10e6, mo, "x");
        assertEq(uint8(s), uint8(WardenVault.Status.Rejected));
    }

    function test_onlyAgentCanPropose() public {
        vm.prank(stranger);
        vm.expectRevert(WardenVault.NotAgent.selector);
        vault.propose(true, 10e6, 1, "x");
    }

    function test_rationaleTooLong() public {
        vm.prank(agent);
        vm.expectRevert(bytes("RATIONALE_LEN"));
        vault.propose(true, 10e6, 1, string(new bytes(281)));
    }

    function test_policyBounds() public {
        vm.expectRevert(bytes("SLIPPAGE_MAX_10PCT"));
        vault.setPolicy(WardenVault.Policy(500e6, 200e6, 1_000e6, 2_000, 60));
        vm.expectRevert(bytes("THRESHOLD_GT_MAX"));
        vault.setPolicy(WardenVault.Policy(100e6, 200e6, 1_000e6, 100, 60));
        vm.prank(stranger);
        vm.expectRevert(WardenVault.NotOwner.selector);
        vault.setPolicy(WardenVault.Policy(500e6, 200e6, 1_000e6, 100, 60));
    }

    function testFuzz_neverSpendsAboveCap(uint256 amt) public {
        amt = bound(amt, 1, 5_000e6);
        uint256 mo = _min(true, amt);
        vm.prank(agent);
        (, WardenVault.Status s) = vault.propose(true, amt, mo, "fuzz");
        if (amt > 500e6) assertEq(uint8(s), uint8(WardenVault.Status.Rejected));
        assertGe(usd.balanceOf(address(vault)), 5_000e6 - 200e6);
    }
}
