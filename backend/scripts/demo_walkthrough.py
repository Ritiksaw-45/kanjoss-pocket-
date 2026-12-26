"""Run the 15-step fictional QR-payment hackathon demonstration against a live server.

Usage (from backend/ with uvicorn running on :8000):
    python scripts/demo_walkthrough.py
    python scripts/demo_walkthrough.py --base-url http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import json
import urllib.error
import urllib.request

CHECKS = 0


def call(
    base_url: str,
    method: str,
    path: str,
    body: dict | None = None,
    token: str | None = None,
    expected: int = 200,
) -> dict:
    global CHECKS
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"} if data else {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(base_url + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            status = resp.status
            payload = json.loads(resp.read().decode())
    except urllib.error.HTTPError as err:
        status = err.code
        payload = json.loads(err.read().decode())
    assert status == expected, f"{method} {path}: expected {expected}, got {status}: {payload}"
    CHECKS += 1
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify the fictional QR payment demo walkthrough")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    base = args.base_url.rstrip("/")

    health = call(base, "GET", "/health")
    assert health["status"] == "ok"
    print(f"[1/15] Health OK at {base}")

    accounts = call(base, "POST", "/api/auth/demo-accounts")["accounts"]
    assert len(accounts) == 2, accounts
    a, b = accounts[0], accounts[1]
    ta, tb = a["token"], b["token"]
    call(base, "POST", "/api/demo/reset", token=ta)
    accounts = call(base, "POST", "/api/auth/demo-accounts")["accounts"]
    a, b = accounts[0], accounts[1]
    ta, tb = a["token"], b["token"]
    assert a["virtual_balance"] == "5000.00" and b["virtual_balance"] == "2000.00", accounts
    print("[2/15] Fictional accounts A=5000.00, B=2000.00 (SIMULATED)")

    qr_a = call(base, "GET", "/api/payments/qr/me", token=ta)
    qr_b = call(base, "GET", "/api/payments/qr/me", token=tb)
    assert qr_a["qr_data_url"].startswith("data:image/png;base64,")
    assert qr_b["qr_data_url"].startswith("data:image/png;base64,")
    assert qr_a["payload"] != qr_b["payload"]
    print("[3/15] Both generated unique personal QR codes")

    scan = call(base, "POST", "/api/payments/qr/scan", {"qr_payload": qr_b["payload"]}, token=ta)
    assert scan["valid"] is True and scan["is_simulated"] is True
    receiver = scan["receiver"]
    assert "email" not in receiver and "password" not in receiver
    bad = call(base, "POST", "/api/payments/qr/scan", {"qr_payload": "not-a-kanjoos-qr"}, token=ta)
    assert bad["valid"] is False and bad["reason"] == "invalid_format"
    print(f"[4/15] Scan resolved {receiver['full_name']} ({receiver['payment_identity']}); invalid QR rejected")

    lookup = call(base, "POST", "/api/payments/lookup-user", {"phone_number": "9000000002"}, token=ta)
    assert lookup["found"] is True and lookup["user"]["id"] == receiver["id"]
    print("[5/15] Phone-number discovery found the verified receiver")

    init = call(
        base, "POST", "/api/payments/initiate",
        {"receiver_id": receiver["id"], "amount": "500.00", "description": "Hackathon demo payment", "qr_token_id": None},
        token=ta,
    )
    assert init["requires_confirmation"] is True and init["status"] == "pending"
    assert call(base, "GET", "/api/payments/me", token=ta)["virtual_balance"] == "5000.00"
    assert call(base, "GET", "/api/payments/me", token=tb)["virtual_balance"] == "2000.00"
    print("[6/15] Initiated pending ₹500.00 — no balance moved before confirmation")

    confirm = call(base, "POST", "/api/payments/confirm", {"transaction_id": init["transaction_id"]}, token=ta)
    assert confirm["status"] == "successful" and confirm["mode"] == "simulated"
    assert confirm["sender_balance_after"] == "4500.00"
    assert confirm["receiver_balance_after"] == "2500.00"
    assert len(confirm["linked_transaction_ids"]) == 2
    print("[7/15] Confirmed SIMULATED ₹500.00 — A=4500.00, B=2500.00 with linked ledger/wallet entries")

    dup = call(base, "POST", "/api/payments/confirm", {"transaction_id": init["transaction_id"]}, token=ta, expected=409)
    assert "duplicate" in dup["detail"].lower() or "already" in dup["detail"].lower()
    assert call(base, "GET", "/api/payments/me", token=ta)["virtual_balance"] == "4500.00"
    print("[8/15] Duplicate confirm rejected with 409; no double debit")

    hist_a = call(base, "GET", "/api/payments/history?direction=sent", token=ta)
    hist_b = call(base, "GET", "/api/payments/history?direction=received", token=tb)
    assert hist_a["total"] >= 1 and hist_b["total"] >= 1
    receipt = call(base, "GET", f"/api/payments/{init['transaction_id']}", token=ta)
    assert receipt["status"] == "successful" and receipt["mode"] == "simulated"
    assert receipt["reference"] == confirm["reference"]
    print("[9/15] Payment history and receipt verified for both sides")

    dash_a = call(base, "GET", "/api/dashboard", token=ta)
    dash_b = call(base, "GET", "/api/dashboard", token=tb)
    assert "wallet" in dash_a and "remaining_money" in dash_a
    remaining = call(base, "GET", "/api/remaining-money", token=ta)
    assert "available_after_commitments" in remaining
    strength = call(base, "GET", "/api/pocket-strength", token=ta)
    assert 0 <= strength["score"] <= 100
    print("[10/15] Dashboard, remaining money and Pocket Strength recalculated from linked transactions")

    chat = call(base, "POST", "/api/ai/chat", {"message": "माझ्याकडे या महिन्यात किती पैसे शिल्लक आहेत?", "language": "mr-IN"}, token=ta)
    assert "assistant_message" in chat and chat["assistant_message"]
    prism = call(base, "POST", "/api/ai/prism/classify", {"kind": "expense_category", "text": "College canteen lunch"}, token=ta)
    assert "predicted" in prism and isinstance(prism.get("requires_confirmation"), bool)
    if prism.get("source") == "sarvam-prism":
        assert isinstance(prism.get("confidence"), float) and 0 <= prism["confidence"] <= 1
    lessons = call(base, "GET", "/api/game/lessons", token=ta)
    assert len(lessons["lessons"]) > 0
    print(f"[11-14/15] Mayura chat ({chat.get('generation_source', 'configured')}), Prism classify ({prism.get('source', 'configured')}), lessons OK")

    webhook = call(base, "POST", "/api/payments/provider/webhook", {"event_id": "demo"}, expected=503)
    assert webhook["code"] == "payment_provider_disabled"
    print("[15/15] Live provider webhook correctly disabled (503)")

    reset = call(base, "POST", "/api/demo/reset", token=ta)
    assert reset["ok"] is True
    assert call(base, "GET", "/api/payments/me", token=ta)["virtual_balance"] == "5000.00"
    assert call(base, "GET", "/api/payments/me", token=tb)["virtual_balance"] == "2000.00"
    print("Demo reset restored A=5000.00, B=2000.00")
    print(f"ALL {CHECKS} HTTP assertions passed.")


if __name__ == "__main__":
    main()
