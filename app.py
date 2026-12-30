import sys
import webbrowser
from pathlib import Path
from threading import Timer
from urllib.error import URLError
from urllib.request import urlopen

from flask import Flask, jsonify, render_template, request
from waitress import serve

from chain import ROOT, Chain, Invalid


def create_app(path: Path | str = ROOT / "data" / "aurum.sqlite3"):
    app = Flask(__name__)
    app.config.update(MAX_CONTENT_LENGTH=4096, TRUSTED_HOSTS=["127.0.0.1", "localhost"])
    if path != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    chain = Chain(path)
    app.extensions["chain"] = chain

    @app.after_request
    def headers(response):
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; "
            "base-uri 'none'; object-src 'none'; form-action 'self'"
        )
        return response

    @app.errorhandler(Invalid)
    def invalid(exc):
        return jsonify(error=str(exc)), 409

    @app.get("/")
    def home():
        return render_template("index.html")

    @app.get("/api/state")
    def state():
        return jsonify(chain.state())

    @app.get("/api/blocks/<int:number>")
    def verify(number):
        return jsonify(chain.verify(number))

    @app.post("/api/action")
    def action():
        if request.headers.get("X-Aurum") != "local" or not request.is_json:
            return jsonify(error="Требуется локальный клиент AURUM."), 403
        return jsonify(chain.act(request.get_json()))

    return app


def main():
    url = "http://127.0.0.1:8787"
    if "--open" in sys.argv:
        try:
            with urlopen(url + "/api/state", timeout=1) as response:
                running = b'"revision"' in response.read()
        except URLError:
            running = False
        if running:
            webbrowser.open(url)
            return
    application = create_app()
    print(f"AURUM  {url}  (Ctrl+C to stop)", flush=True)
    if "--open" in sys.argv:
        Timer(0.7, webbrowser.open, args=[url]).start()
    serve(application, host="127.0.0.1", port=8787, threads=4)


if __name__ == "__main__":
    main()
