"""Reproducible, sequential benchmark on an isolated local chain."""

from statistics import median
from time import perf_counter

from app import create_app


def benchmark():
    app = create_app(":memory:")
    client = app.test_client()
    headers = {"X-Aurum": "local"}
    state = client.get("/api/state").json
    samples = []

    def send(action, actor, **fields):
        nonlocal state
        request = {
            "action": action,
            "actor": actor,
            "revision": state["revision"],
            **fields,
        }
        start = perf_counter()
        response = client.post("/api/action", json=request, headers=headers)
        elapsed = perf_counter() - start
        if response.status_code != 200:
            raise RuntimeError(response.json)
        state = response.json
        return elapsed

    for i in range(30):
        samples.append(send("bid", 1 + i % 2, price=state["auction"]["price"] + 50_000))
    send("finish", 0)
    send("list", 1, units=5, price=27_000)
    send("buy", 3, units=2, target=1, price=27_000)
    send("cancel", 1)

    byte_count = len(client.get("/api/state").data)
    print(f"30 bids, Flask client, SQLite :memory:, {byte_count} bytes/state")
    print(
        f"median {median(samples) * 1000:.1f} ms, p95 {sorted(samples)[28] * 1000:.1f} ms"
    )
    print(f"{len(samples) / sum(samples):.2f} bids/sec")
    for action in sorted({e["action"] for e in state["events"]}):
        gas = [e["gas"] for e in state["events"] if e["action"] == action]
        print(
            f"{action:12} n={len(gas):2} gas min={min(gas)} max={max(gas)} total={sum(gas)}"
        )
    print("Gas price (wei)", sorted({e["gasPrice"] for e in state["events"]}))
    print("Total gas", sum(e["gas"] for e in state["events"]))
    app.extensions["chain"].db.close()


if __name__ == "__main__":
    benchmark()
