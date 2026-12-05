// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function transferFrom(address, address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

/// @title WardenPool — minimal constant-product AMM (x*y=k, 0.30% fee) for the testnet demo.
/// @notice Liquidity is owner-provisioned (no LP tokens) to keep the demo small and auditable.
contract WardenPool {
    IERC20 public immutable usd;   // quote token (6 decimals)
    IERC20 public immutable asset; // base token  (8 decimals, tHBAR)
    address public immutable owner;
    uint256 public reserveUsd;
    uint256 public reserveAsset;
    uint256 private locked = 1;

    uint256 public constant FEE_BPS = 30;

    event Liquidity(uint256 usdIn, uint256 assetIn);
    event Swap(address indexed trader, bool usdToAsset, uint256 amountIn, uint256 amountOut);

    constructor(IERC20 _usd, IERC20 _asset) {
        usd = _usd;
        asset = _asset;
        owner = msg.sender;
    }

    modifier nonReentrant() {
        require(locked == 1, "LOCKED");
        locked = 2;
        _;
        locked = 1;
    }

    function addLiquidity(uint256 usdIn, uint256 assetIn) external nonReentrant {
        require(msg.sender == owner, "ONLY_OWNER");
        require(usd.transferFrom(msg.sender, address(this), usdIn), "TF_USD");
        require(asset.transferFrom(msg.sender, address(this), assetIn), "TF_ASSET");
        reserveUsd += usdIn;
        reserveAsset += assetIn;
        emit Liquidity(usdIn, assetIn);
    }

    function quote(bool usdToAsset, uint256 amountIn) public view returns (uint256) {
        (uint256 rIn, uint256 rOut) = usdToAsset ? (reserveUsd, reserveAsset) : (reserveAsset, reserveUsd);
        if (amountIn == 0 || rIn == 0 || rOut == 0) return 0;
        uint256 inWithFee = amountIn * (10_000 - FEE_BPS);
        return (inWithFee * rOut) / (rIn * 10_000 + inWithFee);
    }

    function swap(bool usdToAsset, uint256 amountIn, uint256 minOut, address to)
        external
        nonReentrant
        returns (uint256 out)
    {
        out = quote(usdToAsset, amountIn);
        require(out > 0 && out >= minOut, "SLIPPAGE");
        if (usdToAsset) {
            require(usd.transferFrom(msg.sender, address(this), amountIn), "TF_IN");
            reserveUsd += amountIn;
            reserveAsset -= out;
            require(asset.transfer(to, out), "TF_OUT");
        } else {
            require(asset.transferFrom(msg.sender, address(this), amountIn), "TF_IN");
            reserveAsset += amountIn;
            reserveUsd -= out;
            require(usd.transfer(to, out), "TF_OUT");
        }
        emit Swap(msg.sender, usdToAsset, amountIn, out);
    }
}
