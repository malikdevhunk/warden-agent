// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "./WardenPool.sol";

interface IWardenPool {
    function quote(bool usdToAsset, uint256 amountIn) external view returns (uint256);
    function swap(bool usdToAsset, uint256 amountIn, uint256 minOut, address to) external returns (uint256);
}

interface IApprove {
    function approve(address, uint256) external returns (bool);
}

/// @title WardenVault — on-chain guardrails for an AI treasury agent.
/// @notice The agent can only *propose*. The vault enforces the owner's policy on-chain:
///         per-trade cap, daily cap, slippage bound, cooldown, kill switch, and
///         "large trades wait for the human". Every proposal — executed, queued or
///         refused — is stored and emitted with the agent's rationale, so the full
///         decision trail is auditable on HashScan.
contract WardenVault {
    enum Status { None, Executed, Queued, Rejected, Cancelled, Approved }

    struct Policy {
        uint128 maxTradeUsd;          // hard cap per trade (6-dec USD); above => refused
        uint128 approvalThresholdUsd; // above this (and <= max) => queued for the owner
        uint128 dailyCapUsd;          // rolling UTC-day cap on executed volume
        uint32 maxSlippageBps;        // minOut must be within this of the live pool quote
        uint32 cooldownSecs;          // min seconds between executed agent trades
    }

    struct Decision {
        uint64 ts;
        Status status;
        bool buy;            // true = USD -> asset
        uint128 amountIn;
        uint128 minOut;
        uint128 amountOut;
        uint128 usdValue;
        bytes32 reason;      // machine-readable code (e.g. "OVER_MAX_TRADE")
    }

    address public owner;
    address public agent;
    IWardenPool public immutable pool;
    IERC20 public immutable usd;
    IERC20 public immutable asset;
    bool public paused;
    Policy public policy;

    string public agentName;  // human-readable agent identity
    string public agentModel; // model the agent declares it runs

    uint256 public lastTradeAt;
    uint256 public spentDay;
    uint256 public spentToday;
    Decision[] public decisions;
    uint256 private locked = 1;

    event Proposed(uint256 indexed id, Status status, bool buy, uint256 amountIn, uint256 minOut, uint256 usdValue, bytes32 reason, string rationale);
    event Settled(uint256 indexed id, Status status, uint256 amountOut);
    event PolicyChanged(Policy policy);
    event Paused(bool paused);
    event AgentChanged(address agent, string name, string model);
    event OwnerChanged(address owner);

    error NotOwner();
    error NotAgent();
    error BadId();

    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }
    modifier onlyAgent() { if (msg.sender != agent) revert NotAgent(); _; }
    modifier nonReentrant() { require(locked == 1, "LOCKED"); locked = 2; _; locked = 1; }

    constructor(address _agent, IWardenPool _pool, IERC20 _usd, IERC20 _asset, Policy memory p, string memory _name, string memory _model) {
        owner = msg.sender;
        agent = _agent;
        pool = _pool;
        usd = _usd;
        asset = _asset;
        _setPolicy(p);
        agentName = _name;
        agentModel = _model;
        emit AgentChanged(_agent, _name, _model);
    }

    // ------------------------------------------------------------------ agent
    /// @notice Agent proposes a swap. Never reverts on a policy violation: the refusal is recorded.
    function propose(bool buy, uint256 amountIn, uint256 minOut, string calldata rationale)
        external
        onlyAgent
        nonReentrant
        returns (uint256 id, Status status)
    {
        require(bytes(rationale).length <= 280, "RATIONALE_LEN");
        uint256 quoteOut = pool.quote(buy, amountIn);
        uint256 usdValue = buy ? amountIn : quoteOut;
        bytes32 reason = _check(buy, amountIn, minOut, quoteOut, usdValue, true);

        id = decisions.length;
        if (reason != bytes32(0)) {
            status = Status.Rejected;
        } else if (usdValue > policy.approvalThresholdUsd) {
            status = Status.Queued;
            reason = "NEEDS_OWNER_APPROVAL";
        } else {
            status = Status.Executed;
        }
        decisions.push(Decision(uint64(block.timestamp), status, buy, uint128(amountIn), uint128(minOut), 0, uint128(usdValue), reason));
        emit Proposed(id, status, buy, amountIn, minOut, usdValue, reason, rationale);
        if (status == Status.Executed) _execute(id);
    }

    // ------------------------------------------------------------------ owner
    function approve(uint256 id) external onlyOwner nonReentrant {
        if (id >= decisions.length || decisions[id].status != Status.Queued) revert BadId();
        Decision storage d = decisions[id];
        // Re-check everything except the approval threshold and cooldown (the human is the check).
        bytes32 reason = _check(d.buy, d.amountIn, d.minOut, pool.quote(d.buy, d.amountIn), d.usdValue, false);
        require(reason == bytes32(0), string(abi.encodePacked(reason)));
        d.status = Status.Approved;
        _execute(id);
    }

    function cancel(uint256 id) external onlyOwner {
        if (id >= decisions.length || decisions[id].status != Status.Queued) revert BadId();
        decisions[id].status = Status.Cancelled;
        emit Settled(id, Status.Cancelled, 0);
    }

    function setPolicy(Policy calldata p) external onlyOwner { _setPolicy(p); }
    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }
    function setAgent(address a, string calldata n, string calldata m) external onlyOwner {
        agent = a; agentName = n; agentModel = m; emit AgentChanged(a, n, m);
    }
    function setOwner(address o) external onlyOwner { require(o != address(0), "ZERO"); owner = o; emit OwnerChanged(o); }
    function withdraw(IERC20 token, address to, uint256 amount) external onlyOwner nonReentrant {
        require(token.transfer(to, amount), "TF");
    }

    // ------------------------------------------------------------------ views
    function decisionCount() external view returns (uint256) { return decisions.length; }
    function remainingToday() public view returns (uint256) {
        uint256 spent = (block.timestamp / 1 days == spentDay) ? spentToday : 0;
        return spent >= policy.dailyCapUsd ? 0 : policy.dailyCapUsd - spent;
    }

    // ------------------------------------------------------------------ internal
    function _check(bool buy, uint256 amountIn, uint256 minOut, uint256 quoteOut, uint256 usdValue, bool fromAgent)
        internal view returns (bytes32)
    {
        if (paused) return "PAUSED";
        if (amountIn == 0 || quoteOut == 0) return "ZERO_AMOUNT";
        if ((buy ? usd : asset).balanceOf(address(this)) < amountIn) return "INSUFFICIENT_FUNDS";
        if (usdValue > policy.maxTradeUsd) return "OVER_MAX_TRADE";
        if (minOut < (quoteOut * (10_000 - policy.maxSlippageBps)) / 10_000) return "SLIPPAGE_TOO_LOOSE";
        if (minOut > quoteOut) return "PRICE_MOVED";
        if (usdValue > remainingToday()) return "DAILY_CAP";
        if (fromAgent && lastTradeAt != 0 && block.timestamp < lastTradeAt + policy.cooldownSecs) return "COOLDOWN";
        return bytes32(0);
    }

    function _execute(uint256 id) internal {
        Decision storage d = decisions[id];
        uint256 day = block.timestamp / 1 days;
        if (day != spentDay) { spentDay = day; spentToday = 0; }
        spentToday += d.usdValue;
        lastTradeAt = block.timestamp;
        IApprove(address(d.buy ? usd : asset)).approve(address(pool), d.amountIn);
        uint256 out = pool.swap(d.buy, d.amountIn, d.minOut, address(this));
        d.amountOut = uint128(out);
        emit Settled(id, d.status, out);
    }

    function _setPolicy(Policy memory p) internal {
        require(p.maxSlippageBps <= 1_000, "SLIPPAGE_MAX_10PCT");
        require(p.approvalThresholdUsd <= p.maxTradeUsd, "THRESHOLD_GT_MAX");
        require(p.maxTradeUsd <= p.dailyCapUsd, "MAX_GT_DAILY");
        policy = p;
        emit PolicyChanged(p);
    }
}
