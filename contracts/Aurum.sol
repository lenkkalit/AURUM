// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

// The only holder is the share contract. It never approves or transfers the deed.
contract Apartment is ERC721 {
    bytes32 public immutable metadataHash;

    constructor(bytes32 digest) ERC721("Aurum Apartment", "FLAT") {
        metadataHash = digest;
        _mint(msg.sender, 1);
    }

    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        return "aurum://property/1";
    }
}

contract Aurum is ERC20 {
    address public immutable bank;
    Apartment public apartment;
    uint256 public constant SUPPLY = 1000;
    mapping(address => uint256) public rubles;
    mapping(address => bool) public member;

    struct Auction {
        uint256 id;
        uint256 units;
        uint256 start;
        uint256 step;
        uint256 end;
        uint256 price;
        address leader;
        bool active;
    }

    struct Offer {
        uint256 units;
        uint256 price;
    }

    Auction public auction;
    mapping(address => Offer) public offers;
    event Tokenized(address indexed nft, bytes32 digest, uint256 units);
    event Started(uint256 indexed id, uint256 units, uint256 start, uint256 step, uint256 end);
    event Bid(uint256 indexed id, address indexed bidder, uint256 price);
    event Settled(uint256 indexed id, address indexed winner, uint256 price);
    event Listed(address indexed seller, uint256 units, uint256 price);
    event Purchased(address indexed seller, address indexed buyer, uint256 units, uint256 price);
    event Withdrawn(address indexed seller, uint256 units);

    constructor(address[] memory buyers) ERC20("Aurum Tomsk 1", "AUR") {
        member[bank = msg.sender] = true;
        for (uint256 i; i < buyers.length; ++i) {
            require(!member[buyers[i]] && buyers[i] != address(0), "invalid account");
            member[buyers[i]] = true;
            rubles[buyers[i]] = 12_500_000;
        }
    }

    function decimals() public pure override returns (uint8) { return 0; }

    modifier onlyBank() {
        require(msg.sender == bank, "only bank");
        _;
    }

    function tokenize(bytes32 digest) external onlyBank {
        require(address(apartment) == address(0), "already issued");
        apartment = new Apartment(digest);
        _mint(bank, SUPPLY);
        emit Tokenized(address(apartment), digest, SUPPLY);
    }

    function start(uint256 units, uint256 price, uint256 step, uint256 seconds_) external onlyBank {
        require(!auction.active, "in progress");
        require(units > 0 && units <= balanceOf(bank), "not enough shares");
        require(price > 0 && step > 0 && seconds_ >= 60 && seconds_ <= 30 days, "terms");
        _transfer(bank, address(this), units);
        auction = Auction(auction.id + 1, units, price, step, block.timestamp + seconds_, 0, address(0), true);
        emit Started(auction.id, units, price, step, auction.end);
    }

    function bid(uint256 id, uint256 amount) external {
        Auction storage a = auction;
        require(a.id == id && a.active && block.timestamp < a.end, "closed");
        require(member[msg.sender] && msg.sender != bank, "only buyer");
        require(msg.sender != a.leader, "already leading");
        require(amount >= (a.price == 0 ? a.start : a.price + a.step)
            && (amount - a.start) % a.step == 0, "bid step");
        require(rubles[msg.sender] >= amount, "not enough funds");

        rubles[msg.sender] -= amount;
        if (a.leader != address(0)) rubles[a.leader] += a.price;
        a.leader = msg.sender;
        a.price = amount;
        emit Bid(id, msg.sender, amount);
    }

    function settle() external {
        Auction storage a = auction;
        require(a.active && block.timestamp >= a.end, "not due");
        a.active = false;
        rubles[bank] += a.price;
        _transfer(address(this), a.leader == address(0) ? bank : a.leader, a.units);
        emit Settled(a.id, a.leader, a.price);
    }

    function list(uint256 units, uint256 price) external {
        require(offers[msg.sender].units == 0, "existing offer");
        require(member[msg.sender] && price > 0, "terms");
        require(units > 0 && units <= balanceOf(msg.sender), "not enough shares");
        _transfer(msg.sender, address(this), units);
        offers[msg.sender] = Offer(units, price);
        emit Listed(msg.sender, units, price);
    }

    function cancel() external {
        uint256 units = offers[msg.sender].units;
        require(units > 0, "no offer");
        delete offers[msg.sender];
        _transfer(address(this), msg.sender, units);
        emit Withdrawn(msg.sender, units);
    }

    function buy(address seller, uint256 units, uint256 unitPrice) external {
        Offer storage o = offers[seller];
        require(member[msg.sender] && msg.sender != seller, "invalid account");
        require(units > 0 && units <= o.units && o.price == unitPrice, "offer changed");
        uint256 total = units * unitPrice;
        require(rubles[msg.sender] >= total, "not enough funds");
        rubles[msg.sender] -= total;
        rubles[seller] += total;
        o.units -= units;
        if (o.units == 0) delete offers[seller];
        _transfer(address(this), msg.sender, units);
        emit Purchased(seller, msg.sender, units, unitPrice);
    }

    function _update(address from, address to, uint256 value) internal override {
        require(to == address(this) || member[to], "invalid account");
        require(from != to && value > 0, "invalid transfer");
        super._update(from, to, value);
    }

    function accounts(address[] calldata owners) external view
        returns (uint256[4][] memory result)
    {
        result = new uint256[4][](owners.length);
        for (uint256 i; i < owners.length; ++i) {
            address who = owners[i];
            result[i] = [rubles[who], balanceOf(who), offers[who].units, offers[who].price];
        }
    }
}
