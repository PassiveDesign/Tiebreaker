"""SIGTERM finishes open requests, takes no new ones and exits."""

import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

SERVER = Path(__file__).parents[1] / "server"


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def wait_until_healthy(process: subprocess.Popen[bytes], port: int) -> None:
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        assert process.poll() is None, "the server stopped while starting"
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1)  # noqa: S310
            return
        except OSError:
            time.sleep(0.1)
    pytest.fail("the server did not start")


def test_sigterm_finishes_the_open_request(tmp_path: Path) -> None:
    port = free_port()
    env = {name: value for name, value in os.environ.items() if not name.startswith("TIEBREAKER_")}
    env |= {"PYTHONPATH": str(SERVER), "TIEBREAKER_PORT": str(port)}
    body = json.dumps({"username": "nobody", "password": "not a real one"}).encode()
    head = (
        "POST /api/v1/session HTTP/1.1\r\n"
        f"Host: 127.0.0.1:{port}\r\n"
        "Content-Type: application/json\r\n"
        "X-Tiebreaker-CSRF: 1\r\n"
        f"Content-Length: {len(body)}\r\n\r\n"
    ).encode()
    half = len(body) // 2

    process = subprocess.Popen(  # noqa: S603
        [sys.executable, "-m", "tiebreaker", "--config-dir", str(tmp_path)],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        wait_until_healthy(process, port)
        with socket.create_connection(("127.0.0.1", port), timeout=10) as connection:
            connection.sendall(head + body[:half])
            time.sleep(0.5)
            process.send_signal(signal.SIGTERM)
            time.sleep(0.5)
            assert process.poll() is None, "the server did not wait for the open request"
            with pytest.raises(ConnectionRefusedError):
                socket.create_connection(("127.0.0.1", port), timeout=2)
            connection.sendall(body[half:])
            reply = b""
            while chunk := connection.recv(4096):
                reply += chunk
        status, _, rest = reply.partition(b"\r\n")
        assert status == b"HTTP/1.1 401 Unauthorized"
        assert json.loads(rest.partition(b"\r\n\r\n")[2])["detail"]["code"] == "bad_credentials"
        assert process.wait(timeout=10) in (0, 143, -signal.SIGTERM)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
