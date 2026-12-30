from concurrent.futures import ThreadPoolExecutor

import pytest
from eth_tester.exceptions import TransactionFailed

from app import create_app
from chain import Chain, Invalid


@pytest.fixture
def chain():
    instance = Chain(":memory:")
    yield instance
    instance.db.close()


def act(c, action, actor=0, **kwargs):
    return c.act(
        dict(action=action, actor=actor, revision=c.state()["revision"], **kwargs)
    )


def conserved(state):
    people = state["people"]
    a = state["auction"]
    held = sum(p["shares"] + p["listed"] for p in people)
    assert held + (a["units"] if a["active"] else 0) == state["supply"]
    assert (
        sum(p["money"] for p in people) + (a["price"] if a["active"] else 0)
        == 50_000_000
    )


def test_initial_state_and_blocks(chain):
    s = chain.state()
    assert s["matches"] and s["supply"] == 1000 and s["nft"] != s["contract"]
    assert s["people"][1]["name"] == "Ивлева Елена"
    assert s["auction"]["price"] == 2_650_000
    assert len(s["events"]) == 14
    assert all(chain.verify(e["block"])["ok"] for e in s["events"])
    conserved(s)


def test_refund_and_settlement(chain):
    s = act(chain, "bid", 1, price=2_700_000)
    assert s["people"][4]["money"] == 12_500_000
    assert s["people"][1]["money"] == 9_800_000
    conserved(s)
    s = act(chain, "finish")
    assert s["people"][1]["shares"] == 120
    assert s["people"][0]["money"] == 2_700_000
    assert not s["auction"]["active"]
    conserved(s)
    with pytest.raises(Invalid):
        act(chain, "finish")
    with pytest.raises(Invalid):
        act(chain, "bid", 2, price=2_750_000)


def test_contract_permissions_and_deadline(chain):
    fn = chain.market.functions
    bank, elena = chain.wallets[:2]
    with pytest.raises(TransactionFailed, match="only bank"):
        fn.start(10, 100, 1, 60).call({"from": elena})
    with pytest.raises(TransactionFailed, match="only buyer"):
        fn.bid(1, 2_700_000).call({"from": bank})
    with pytest.raises(TransactionFailed, match="not due"):
        fn.settle().call({"from": elena})
    with pytest.raises(TransactionFailed, match="closed"):
        fn.bid(888, 2_700_000).call({"from": elena})
    with pytest.raises(TransactionFailed, match="only bank"):
        fn.tokenize(bytes(32)).call({"from": elena})
    with pytest.raises(TransactionFailed, match="already issued"):
        fn.tokenize(bytes(32)).call({"from": bank})


def test_invalid_bids_do_not_change_state(chain):
    before = chain.state()
    for actor, price in [
        (1, 0),
        (1, -3),
        (1, True),
        (1, 2_700_000.0),
        (1, 2_650_000),
        (1, 2_700_001),
        (1, 12_550_000),
        (0, 3_000_000),
        (4, 3_000_000),
    ]:
        with pytest.raises(Invalid):
            act(chain, "bid", actor, price=price)
        assert before["revision"] == chain.state()["revision"]
        assert before["people"] == chain.state()["people"]
    conserved(act(chain, "bid", 1, price=2_850_000))


def test_market_and_gift(chain):
    s = act(chain, "list", 1, units=15, price=30_000)
    assert s["people"][1]["shares"] == 5
    with pytest.raises(Invalid):
        act(chain, "gift", 1, units=6, target=3)
    with pytest.raises(Invalid):
        act(chain, "list", 1, units=1, price=1)
    with pytest.raises(Invalid):
        act(chain, "buy", 1, target=1, units=1, price=30_000)
    with pytest.raises(Invalid):
        act(chain, "buy", 4, target=1, units=1, price=29_999)
    with pytest.raises(Invalid):
        act(chain, "buy", 4, target=1, units=16, price=30_000)
    s = act(chain, "buy", 4, target=1, units=3, price=30_000)
    assert s["people"][4]["shares"] == 3
    assert s["people"][1]["money"] == 12_590_000
    assert s["people"][1]["listed"] == 12
    conserved(s)
    s = act(chain, "cancel", 1)
    assert s["people"][1]["shares"] == 17
    assert s["people"][1]["listed"] == 0
    s = act(chain, "gift", 1, units=17, target=3)
    assert s["people"][1]["shares"] == 0 and s["people"][3]["shares"] == 47
    conserved(s)
    with pytest.raises(Invalid):
        act(chain, "gift", 3, units=1, target=3)
    with pytest.raises(Invalid):
        act(chain, "gift", 3, units=1, target=5)


def test_new_issue_empty_round_and_auto_settle(chain, monkeypatch):
    s = act(chain, "reset")
    assert not s["nft"] and s["supply"] == 0
    with pytest.raises(Invalid):
        act(chain, "start", units=100, price=1, step=1, minutes=1)
    s = act(chain, "tokenize")
    assert s["supply"] == s["people"][0]["shares"] == 1000
    with pytest.raises(Invalid):
        act(chain, "tokenize")
    act(chain, "start", units=1000, price=1, step=10, minutes=1)
    with pytest.raises(Invalid):
        act(chain, "start", units=1, price=1, step=1, minutes=1)
    s = act(chain, "finish")
    assert s["people"][0]["shares"] == 1000 and s["auction"]["price"] == 0
    s = act(chain, "start", units=200, price=51, step=10, minutes=2)
    assert s["auction"]["id"] == 2
    s = act(chain, "bid", 1, price=51)
    monkeypatch.setattr(chain, "now", lambda: s["auction"]["end"])
    final = chain.state()
    assert final["people"][1]["shares"] == 200 and not final["auction"]["active"]
    assert chain.state()["revision"] == final["revision"]
    conserved(final)


def test_disk_restore(tmp_path):
    path = tmp_path / "chain.sqlite3"
    first = Chain(path)
    s = act(first, "bid", 1, price=2_700_000)
    first.db.close()
    second = Chain(path)
    assert second.state()["events"] == s["events"]
    assert second.state()["people"] == s["people"]
    assert second.verify(15)["ok"]
    settled = act(second, "finish")
    second.db.close()
    third = Chain(path)
    assert third.state()["revision"] == settled["revision"]
    assert third.state()["now"] >= s["auction"]["end"]
    conserved(third.state())
    third.db.close()


def test_simultaneous_bids(chain):
    version = chain.state()["revision"]

    def bid(actor):
        try:
            chain.act(
                {
                    "revision": version,
                    "actor": actor,
                    "action": "bid",
                    "price": 2_700_000,
                }
            )
            return True
        except Invalid:
            return False

    with ThreadPoolExecutor(2) as pool:
        assert sum(pool.map(bid, [1, 2])) == 1
    assert chain.eth.block_number == 15
    conserved(chain.state())


def test_api():
    app = create_app(":memory:")
    http = app.test_client()
    assert http.get("/").status_code == 200
    assert http.get("/api/blocks/1").json["ok"]
    assert http.get("/api/blocks/9999").status_code == 409
    s = http.get("/api/state").json
    headers = {"X-Aurum": "local"}
    assert http.post("/api/action", json={}).status_code == 403
    for action in ["reset", "tokenize", "finish", "start", "demo", "settle", "fake"]:
        data = {"actor": 1, "revision": s["revision"], "action": action}
        assert http.post("/api/action", headers=headers, json=data).status_code == 409
    data = {"actor": 1, "revision": s["revision"], "action": "bid", "price": 2_700_000}
    assert (
        http.post("/api/action", headers=headers, json=data).json["auction"]["leader"]
        == 1
    )
    assert http.post("/api/action", headers=headers, json=data).status_code == 409
    app.extensions["chain"].db.close()
