"""Влияние размера пакета на затраты при продаже 500 AUR в тестовой EVM."""

import csv
from contextlib import closing
from pathlib import Path

from chain import Chain

TOTAL = 500
SIZES = (500, 250, 125, 100, 50, 25)
RESULTS = Path(__file__).resolve().parent / "results"


def trade_series(size: int, bids: int):
    if size not in SIZES or bids not in (1, 3):
        raise ValueError("Нужны размер из SIZES и одна либо три ставки.")
    chain = Chain(":memory:", seed=False)
    state = chain.state()

    def send(action, actor=0, **fields):
        nonlocal state
        state = chain.act(
            dict(revision=state["revision"], action=action, actor=actor, **fields)
        )
        auction = state["auction"]
        people = state["people"]
        # Сверяем резервы после каждой транзакции, включая смену лидера.
        locked = auction["units"] if auction["active"] else 0
        escrow = auction["price"] if auction["active"] else 0
        if sum(p["shares"] + p["listed"] for p in people) + locked != 1000:
            raise RuntimeError("Нарушен баланс AUR")
        if sum(p["money"] for p in people) + escrow != 50_000_000:
            raise RuntimeError("Нарушен баланс учебных рублей")

    # В обоих сценариях победитель и конечная цена одинаковы.
    sequence = [(1, 24_000), (2, 24_500), (1, 25_000)][-bids:]
    receipts = []
    with closing(chain.db):
        send("tokenize")
        fixed = sum(e["gas"] for e in state["events"])
        for r in range(1, TOTAL // size + 1):
            send("start", units=size, price=24_000 * size, step=500 * size, minutes=60)
            for actor, price in sequence:
                send("bid", actor, price=size * price)
            send("finish")
            bank, winner = state["people"][:2]
            if bank["money"] != r * size * 25_000 or winner["shares"] != r * size:
                raise RuntimeError("Итог раунда расходится с условиями")
            for event in reversed(state["events"][: bids + 2]):
                receipts.append(
                    {
                        "size": size,
                        "bids": bids,
                        "round": r,
                        "block": event["block"],
                        "action": event["action"],
                        "gas": event["gas"],
                        "wei_per_gas": event["gasPrice"],
                    }
                )
        gas = sum(row["gas"] for row in receipts)
        summary = {
            "size": size,
            "bids": bids,
            "rounds": TOTAL // size,
            "entry_rub": 24_000 * size,
            "closing_rub": 25_000 * size,
            "revenue_rub": state["people"][0]["money"],
            "transactions": len(receipts),
            "fixed_gas": fixed,
            "auction_gas": gas,
            "gas_per_aur": gas / TOTAL,
            "total_gas": fixed + gas,
        }
        return summary, receipts


def main():
    summary, receipts = [], []
    for size in SIZES:
        for bids in (1, 3):
            result, events = trade_series(size, bids)
            summary.append(result)
            receipts.extend(events)
            print(size, bids, result["transactions"], result["auction_gas"], flush=True)
    RESULTS.mkdir(exist_ok=True)
    for name, rows in (("packages.csv", summary), ("receipts.csv", receipts)):
        with (RESULTS / name).open("w", newline="", encoding="utf-8") as export:
            writer = csv.DictWriter(export, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)


if __name__ == "__main__":
    main()
