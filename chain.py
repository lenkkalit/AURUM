"""One local EVM. SQLite stores its byte database and a small receipt index."""

from __future__ import annotations

import json
import sqlite3
import time
from pathlib import Path
from threading import RLock

from eth.db.atomic import AtomicDB
from eth.db.backends.memory import MemoryDB
from eth_tester import EthereumTester, PyEVMBackend
from web3 import EthereumTesterProvider, Web3

ROOT = Path(__file__).resolve().parent
BUILD = json.loads((ROOT / "contracts/artifacts.json").read_text("utf-8"))
METADATA = Web3.keccak((ROOT / "static/property.json").read_bytes())
NAMES = ["Банк Аурум", "Ивлева Елена", "Волков Андрей", "Соколова Анна", "Орлов Максим"]
ZERO = "0x" + "0" * 40


class Invalid(ValueError):
    """A rejected user action."""


def number(data, key, upper=1_000_000_000, low=1):
    value = data.get(key)
    if type(value) is not int or not low <= value <= upper:
        raise Invalid(f"Введите целое число от {low} до {upper}.")
    return value


class Chain:
    def __init__(self, path, seed=True):
        self.lock = RLock()
        self.db = sqlite3.connect(path, check_same_thread=False, timeout=1)
        self.db.execute("PRAGMA locking_mode=EXCLUSIVE")
        self.db.execute("CREATE TABLE IF NOT EXISTS evm (k BLOB PRIMARY KEY, v BLOB)")
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, data TEXT)"
        )
        if self.db.execute("SELECT 1 FROM state").fetchone():
            self._restore()
        else:
            self._create(seed)
            self._save()

    def _connect(self, backend):
        self.backend = backend
        self.web3 = Web3(EthereumTesterProvider(EthereumTester(backend)))
        self.eth = self.web3.eth
        self.wallets = self.eth.accounts[: len(NAMES)]
        self.cache = None

    def _restore(self):
        meta = json.loads(
            self.db.execute("SELECT data FROM state WHERE id=1").fetchone()[0]
        )
        backend = PyEVMBackend()
        data = dict(self.db.execute("SELECT k,v FROM evm"))
        backend.chain = type(backend.chain)(AtomicDB(MemoryDB(data)))
        self._connect(backend)
        self.market = self.eth.contract(
            address=meta["contract"], abi=BUILD["Aurum"]["abi"]
        )
        self.events = meta["events"]
        self.offset = meta["offset"]
        if self.events[-1]["hash"] != self.eth.get_block("latest")["hash"].to_0x_hex():
            raise RuntimeError("Индекс операций расходится с вершиной цепочки.")

    def _save(self):
        data = self.backend.chain.chaindb.db.wrapped_db.kv_store
        meta = {
            "contract": self.market.address,
            "events": self.events,
            "offset": self.offset,
        }
        with self.db:
            self.db.execute("DELETE FROM evm")
            self.db.executemany("INSERT INTO evm VALUES (?,?)", data.items())
            self.db.execute("REPLACE INTO state VALUES (1,?)", (json.dumps(meta),))

    def _create(self, seed):
        now = int(time.time())
        start = now - (7200 if seed else 2)
        genesis = PyEVMBackend.generate_genesis_params({"timestamp": start - 1})
        self._connect(PyEVMBackend(genesis_parameters=genesis))
        self.events = []
        self.offset = 0
        factory = self.eth.contract(**BUILD["Aurum"])
        receipt = self._send(factory.constructor(self.wallets[1:]), 0, "deploy", start)
        self.market = self.eth.contract(
            address=receipt["contractAddress"], abi=BUILD["Aurum"]["abi"]
        )
        if not seed:
            return

        self._execute("tokenize", 0, {}, start + 60)
        for i, qty in [(1, 20), (2, 60), (3, 40)]:
            self._execute("gift", 0, {"target": i, "units": qty}, start + i * 120)
        self._execute("list", 2, {"units": 25, "price": 27_500}, start + 600)
        self._execute("list", 3, {"units": 10, "price": 28_000}, start + 900)
        self._execute(
            "start",
            0,
            {"units": 100, "price": 2_400_000, "step": 50_000, "minutes": 3840},
            start + 1200,
        )
        for i, (buyer, age) in enumerate(
            [(2, 4920), (3, 3600), (4, 2880), (3, 2100), (2, 953), (4, 185)]
        ):
            self._execute("bid", buyer, {"price": 2_400_000 + i * 50_000}, now - age)

    def now(self):
        return max(int(time.time()) + self.offset, self.events[-1]["time"])

    def _send(self, function, actor, action, timestamp, **fields):
        # A local EVM has no background miner. Put the demo clock on the next block.
        chain = self.backend.chain
        stamp = max(timestamp, chain.get_canonical_head().timestamp + 1)
        chain.header = chain.header.copy(timestamp=stamp)
        tx = function.transact({"from": self.wallets[actor], "gas": 6_000_000})
        receipt = self.eth.get_transaction_receipt(tx)
        if receipt["status"] != 1:
            raise Invalid(
                "Смарт-контракт отклонил операцию. Проверьте сумму, срок и доступный остаток."
            )
        block = self.eth.get_block(receipt["blockNumber"])
        self.events.append(
            dict(
                action=action,
                actor=actor,
                time=block["timestamp"],
                block=block["number"],
                tx=tx.to_0x_hex(),
                hash=block["hash"].to_0x_hex(),
                parent=block["parentHash"].to_0x_hex(),
                gas=receipt["gasUsed"],
                gasPrice=receipt["effectiveGasPrice"],
                **fields,
            )
        )
        self.cache = None
        return receipt

    def _execute(self, action, actor, data, stamp):
        fn = self.market.functions
        args = {}
        if action in ("tokenize", "start", "finish", "reset", "demo") and actor != 0:
            raise Invalid("Операция доступна только банку.")
        if action in ("reset", "demo"):
            self._create(action == "demo")
            return
        if action in ("start", "gift", "list", "buy"):
            args["units"] = number(data, "units", 1000)
        if action in ("start", "bid", "list", "buy"):
            args["price"] = number(data, "price")
        if action in ("gift", "buy"):
            args["target"] = number(data, "target", len(NAMES) - 1, 0)
            if args["target"] == actor:
                raise Invalid("Выберите другого участника.")
            target = self.wallets[args["target"]]
        if action == "tokenize":
            call = fn.tokenize(METADATA)
        elif action == "start":
            args["step"] = number(data, "step")
            args["minutes"] = number(data, "minutes", 43200)
            args["round"] = fn.auction().call()[0] + 1
            call = fn.start(
                args["units"], args["price"], args["step"], args["minutes"] * 60
            )
        elif action in ("bid", "finish", "settle"):
            auction = fn.auction().call()
            args["round"] = auction[0]
            if action == "bid":
                if actor == 0:
                    raise Invalid("Банк не может участвовать в собственных торгах.")
                call = fn.bid(auction[0], args["price"])
            else:
                if action == "finish":
                    stamp = max(stamp, auction[4])
                    self.offset = stamp - int(time.time())
                args.update(
                    units=auction[1],
                    price=auction[5],
                    target=self.wallets.index(auction[6]) if auction[6] != ZERO else 0,
                )
                call = fn.settle()
                action = "settle"
        elif action == "gift":
            call = fn.transfer(target, args["units"])
        elif action == "list":
            call = fn.list(args["units"], args["price"])
        elif action == "cancel":
            args["units"] = fn.offers(self.wallets[actor]).call()[0]
            call = fn.cancel()
        elif action == "buy":
            call = fn.buy(target, args["units"], args["price"])
        else:
            raise Invalid("Неизвестная операция.")
        self._send(call, actor, action, stamp, **args)

    def _commit(self, action, actor, data):
        try:
            self._execute(action, actor, data, self.now())
            self._save()
        except Exception:
            # Even a reverted EVM transaction mines a block. Restore both stores.
            self._restore()
            raise

    def _snapshot(self):
        if self.cache is None:
            fn = self.market.functions
            rows = fn.accounts(self.wallets).call()
            people = [
                {
                    "id": i,
                    "name": NAMES[i],
                    "address": self.wallets[i],
                    "money": r[0],
                    "shares": r[1],
                    "listed": r[2],
                    "price": r[3],
                }
                for i, r in enumerate(rows)
            ]
            a = fn.auction().call()
            auction = {
                "id": a[0],
                "units": a[1],
                "start": a[2],
                "step": a[3],
                "end": a[4],
                "price": a[5],
                "leader": self.wallets.index(a[6]) if a[6] != ZERO else None,
                "active": a[7],
            }
            nft = fn.apartment().call()
            digest = None
            if nft != ZERO:
                deed = self.eth.contract(address=nft, abi=BUILD["Apartment"]["abi"])
                digest = Web3.to_hex(deed.functions.metadataHash().call())
                if deed.functions.ownerOf(1).call() != self.market.address:
                    raise RuntimeError("Не совпадает держатель NFT.")
            self.cache = {
                "people": people,
                "auction": auction,
                "events": self.events[::-1],
                "network": self.eth.chain_id,
                "contract": self.market.address,
                "nft": nft if nft != ZERO else None,
                "digest": digest,
                "matches": digest == Web3.to_hex(METADATA),
                "supply": fn.totalSupply().call(),
                "revision": self.events[-1]["hash"],
            }
        return {**self.cache, "now": self.now()}

    def state(self):
        with self.lock:
            view = self._snapshot()
            if view["auction"]["active"] and view["now"] >= view["auction"]["end"]:
                self._commit("settle", 0, {})
                view = self._snapshot()
            return view

    def act(self, data):
        with self.lock:
            if not isinstance(data, dict):
                raise Invalid("Ожидается объект JSON.")
            current = self.state()
            if data.get("revision") != current["revision"]:
                raise Invalid(
                    "Данные изменились. Проверьте новые условия и повторите действие."
                )
            actor = number(data, "actor", len(NAMES) - 1, 0)
            action = data.get("action")
            if action == "settle":
                raise Invalid("Расчёт запускается по сроку.")
            self._commit(action, actor, data)
            return self._snapshot()

    def verify(self, number):
        with self.lock:
            if not 1 <= number <= len(self.events):
                raise Invalid("Блок не найден.")
            event = self.events[number - 1]
            block = self.eth.get_block(number)
            parent = self.eth.get_block(number - 1)
            receipt = self.eth.get_transaction_receipt(event["tx"])
            ok = (
                block["parentHash"] == parent["hash"]
                and receipt["status"] == 1
                and receipt["blockHash"] == block["hash"]
                and event["hash"] == block["hash"].to_0x_hex()
                and event["parent"] == parent["hash"].to_0x_hex()
                and receipt["transactionHash"] in block["transactions"]
                and event["gas"] == receipt["gasUsed"]
            )
            return {
                "ok": ok,
                "block": number,
                "hash": block["hash"].to_0x_hex(),
                "root": block["stateRoot"].to_0x_hex(),
                "logs": len(receipt["logs"]),
            }
