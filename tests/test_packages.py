import csv
from collections import Counter

import pytest

from packages import RESULTS, SIZES, TOTAL, trade_series


def test_receipts_support_summary():
    with (RESULTS / "packages.csv").open(newline="", encoding="utf-8") as file:
        summary = list(csv.DictReader(file))
    with (RESULTS / "receipts.csv").open(newline="", encoding="utf-8") as file:
        receipts = list(csv.DictReader(file))

    expected = {(q, n) for q in SIZES for n in (1, 3)}
    assert len(summary) == len(expected)
    assert sum(int(row["transactions"]) for row in summary) == len(receipts)
    for row in summary:
        size, bids = int(row["size"]), int(row["bids"])
        expected.remove((size, bids))
        events = [
            e for e in receipts if e["size"] == row["size"] and e["bids"] == row["bids"]
        ]
        rounds = TOTAL // size
        assert int(row["entry_rub"]) == 24_000 * size
        assert int(row["closing_rub"]) == 25_000 * size
        assert int(row["revenue_rub"]) == 25_000 * TOTAL
        assert int(row["rounds"]) == rounds
        assert len(events) == int(row["transactions"]) == rounds * (bids + 2)
        assert Counter(e["action"] for e in events) == {
            "start": rounds,
            "settle": rounds,
            "bid": rounds * bids,
        }
        gas = sum(int(e["gas"]) for e in events)
        assert gas == int(row["auction_gas"])
        assert gas / TOTAL == float(row["gas_per_aur"])
        assert int(row["total_gas"]) == int(row["fixed_gas"]) + gas


@pytest.mark.parametrize("bids", [1, 3])
def test_one_round_in_evm(bids):
    result, receipts = trade_series(500, bids)
    assert [r["action"] for r in receipts] == ["start"] + ["bid"] * bids + ["settle"]
    assert result["revenue_rub"] == 12_500_000


def test_unsupported_scenario():
    with pytest.raises(ValueError):
        trade_series(99, 3)
    with pytest.raises(ValueError):
        trade_series(100, 2)
