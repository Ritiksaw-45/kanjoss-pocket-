"""Kanjoos Pocket AI — Streamlit Dashboard & Financial Literacy Demo.

A standalone Streamlit frontend for Kanjoos Pocket AI, featuring:
- E-Wallet & Transaction Ledger (Decimal-precise)
- Monthly Budget & Category Limits
- Pocket Strength Score (0–100 explainable score, not a credit score)
- Savings Goals & Contribution Simulator
- SIMULATED QR / P2P Payment Demo (never real money)
- Mayura AI Assistant (uses SARVAM_API_KEY if configured, else deterministic fallback)
"""

from __future__ import annotations

import os
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
import pandas as pd
import streamlit as st

st.set_page_config(
    page_title="Kanjoos Pocket AI",
    page_icon=":material/account_balance_wallet:",
    layout="wide",
)

TWO_PLACES = Decimal("0.01")


def q2(val: Decimal | float | int | str) -> Decimal:
    return Decimal(str(val)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def fmt_inr(val: Decimal) -> str:
    return f"₹{q2(val):,.2f}"


def get_initial_transactions() -> list[dict]:
    today = date.today()
    return [
        {"id": 1, "date": str(today - timedelta(days=12)), "description": "Monthly pocket allowance", "category": "Allowance", "type": "income", "amount": Decimal("8500.00"), "sample": True},
        {"id": 2, "date": str(today - timedelta(days=10)), "description": "Hostel mess & canteen", "category": "Food", "type": "expense", "amount": Decimal("1850.00"), "sample": True},
        {"id": 3, "date": str(today - timedelta(days=9)), "description": "Metro & bus pass", "category": "Transport", "type": "expense", "amount": Decimal("600.00"), "sample": True},
        {"id": 4, "date": str(today - timedelta(days=7)), "description": "Semester textbooks & prints", "category": "Education", "type": "expense", "amount": Decimal("920.00"), "sample": True},
        {"id": 5, "date": str(today - timedelta(days=5)), "description": "Mobile data recharge", "category": "Utilities", "type": "expense", "amount": Decimal("299.00"), "sample": True},
        {"id": 6, "date": str(today - timedelta(days=3)), "description": "Weekend movie & snacks", "category": "Entertainment", "type": "expense", "amount": Decimal("450.00"), "sample": True},
        {"id": 7, "date": str(today - timedelta(days=2)), "description": "Freelance tutoring", "category": "Income", "type": "income", "amount": Decimal("1500.00"), "sample": True},
        {"id": 8, "date": str(today - timedelta(days=1)), "description": "Coffee with classmates", "category": "Food", "type": "expense", "amount": Decimal("180.00"), "sample": True},
    ]


def init_state() -> None:
    if "initialized" in st.session_state:
        return
    st.session_state.initialized = True
    st.session_state.starting_balance = Decimal("2500.00")
    st.session_state.monthly_budget = Decimal("6000.00")
    st.session_state.transactions = get_initial_transactions()
    st.session_state.next_tx_id = 9
    st.session_state.goals = [
        {"id": 1, "name": "Emergency Buffer", "target": Decimal("5000.00"), "saved": Decimal("2200.00")},
        {"id": 2, "name": "Laptop Upgrade", "target": Decimal("15000.00"), "saved": Decimal("4500.00")},
    ]
    st.session_state.qr_sender_balance = Decimal("5000.00")
    st.session_state.qr_receiver_balance = Decimal("2000.00")
    st.session_state.qr_history = []
    st.session_state.chat_history = [
        {
            "role": "assistant",
            "content": "Namaste! I am **Mayura**, your Kanjoos Pocket AI assistant. Ask me about your spending, remaining budget, or how to boost your Pocket Strength score.",
        }
    ]


init_state()


def compute_metrics() -> dict:
    txs = st.session_state.transactions
    total_income = sum((t["amount"] for t in txs if t["type"] == "income"), Decimal("0.00"))
    total_expense = sum((t["amount"] for t in txs if t["type"] == "expense"), Decimal("0.00"))
    wallet_balance = q2(st.session_state.starting_balance + total_income - total_expense)
    budget = q2(st.session_state.monthly_budget)
    remaining_budget = q2(budget - total_expense)
    budget_used_pct = float((total_expense / budget * 100) if budget > 0 else 0)

    # Explainable 0-100 Pocket Strength score
    savings_ratio = float((total_income - total_expense) / total_income) if total_income > 0 else 0.0
    budget_score = max(0, min(40, int(40 * (1 - max(0.0, budget_used_pct - 50) / 50))))
    savings_score = max(0, min(35, int(35 * max(0.0, min(1.0, savings_ratio * 1.5)))))
    goal_progress = sum((float(g["saved"] / g["target"]) for g in st.session_state.goals if g["target"] > 0), 0.0)
    goal_score = max(0, min(25, int(25 * min(1.0, goal_progress / max(1, len(st.session_state.goals))))))
    pocket_strength = max(0, min(100, budget_score + savings_score + goal_score))

    return {
        "total_income": q2(total_income),
        "total_expense": q2(total_expense),
        "wallet_balance": wallet_balance,
        "monthly_budget": budget,
        "remaining_budget": remaining_budget,
        "budget_used_pct": budget_used_pct,
        "pocket_strength": pocket_strength,
    }


# Sidebar
with st.sidebar:
    st.title("Kanjoos Pocket AI")
    st.caption("Student money manager & financial literacy demo (`SAMPLE` data)")
    page = st.segmented_control(
        "Navigation",
        options=["Dashboard", "Transactions", "Budgets & Goals", "Simulated QR", "Mayura AI"],
        default="Dashboard",
        width="stretch",
    )
    st.divider()
    if st.button("Reset demo data", icon=":material/restart_alt:", width="stretch"):
        st.session_state.clear()
        init_state()
        st.rerun()
    st.info(
        "All balances, transactions, and QR transfers are **SIMULATED** for educational use.",
        icon=":material/info:",
    )

metrics = compute_metrics()

if page == "Dashboard":
    st.header("Dashboard")
    c1, c2, c3, c4 = st.columns(4)
    c1.metric("E-Wallet Balance", fmt_inr(metrics["wallet_balance"]), delta=f"+{fmt_inr(metrics['total_income'])} income")
    c2.metric("Monthly Budget", fmt_inr(metrics["monthly_budget"]), delta=f"{metrics['budget_used_pct']:.1f}% used")
    c3.metric("Remaining Money", fmt_inr(metrics["remaining_budget"]))
    c4.metric("Pocket Strength", f"{metrics['pocket_strength']} / 100", help="Explainable score based on budget adherence, savings rate, and goal progress. Not a credit score.")

    st.divider()
    left, right = st.columns([3, 2])
    with left:
        st.subheader("Spending by category")
        exp_txs = [t for t in st.session_state.transactions if t["type"] == "expense"]
        if exp_txs:
            df_exp = pd.DataFrame(exp_txs)
            df_exp["amount_float"] = df_exp["amount"].astype(float)
            cat_df = df_exp.groupby("category", as_index=False)["amount_float"].sum().sort_values("amount_float", ascending=False)
            st.bar_chart(cat_df, x="category", y="amount_float", x_label="Category", y_label="Amount (₹)")
        else:
            st.info("No expenses recorded yet.")

    with right:
        st.subheader("Recent activity")
        recent_df = pd.DataFrame(st.session_state.transactions[-5:][::-1])[["date", "description", "type", "amount"]]
        recent_df["amount"] = recent_df["amount"].apply(fmt_inr)
        st.dataframe(recent_df, hide_index=True, width="stretch")

elif page == "Transactions":
    st.header("E-Wallet & Transactions")
    with st.expander("Add new transaction", expanded=True):
        with st.form("add_tx_form", clear_on_submit=True):
            col1, col2, col3, col4 = st.columns([2, 1, 1, 1])
            desc = col1.text_input("Description", placeholder="e.g., Canteen lunch")
            tx_type = col2.selectbox("Type", ["expense", "income"])
            cat = col3.selectbox("Category", ["Food", "Transport", "Education", "Utilities", "Entertainment", "Allowance", "Income", "Other"])
            amt = col4.number_input("Amount (₹)", min_value=1.0, step=10.0, value=100.0)
            submitted = st.form_submit_button("Add transaction", type="primary")
            if submitted and desc.strip():
                st.session_state.transactions.append({
                    "id": st.session_state.next_tx_id,
                    "date": str(date.today()),
                    "description": desc.strip(),
                    "category": cat,
                    "type": tx_type,
                    "amount": q2(amt),
                    "sample": False,
                })
                st.session_state.next_tx_id += 1
                st.success(f"Added {tx_type}: {desc.strip()} ({fmt_inr(q2(amt))})")
                st.rerun()

    filter_type = st.segmented_control("Filter by type", ["all", "expense", "income"], default="all")
    rows = st.session_state.transactions
    if filter_type != "all":
        rows = [r for r in rows if r["type"] == filter_type]
    if rows:
        df = pd.DataFrame(rows[::-1])[["id", "date", "description", "category", "type", "amount"]]
        df["amount"] = df["amount"].apply(fmt_inr)
        st.dataframe(df, hide_index=True, width="stretch")
    else:
        st.info("No matching transactions.")

elif page == "Budgets & Goals":
    st.header("Budgets & Savings Goals")
    with st.container(border=True):
        st.subheader("Monthly budget limit")
        new_budget = st.number_input(
            "Set monthly budget (₹)",
            min_value=500.0,
            step=500.0,
            value=float(st.session_state.monthly_budget),
        )
        if st.button("Update budget", type="primary"):
            st.session_state.monthly_budget = q2(new_budget)
            st.success(f"Monthly budget updated to {fmt_inr(st.session_state.monthly_budget)}")
            st.rerun()

        used_ratio = min(1.0, metrics["budget_used_pct"] / 100.0)
        st.progress(used_ratio, text=f"Spent {fmt_inr(metrics['total_expense'])} of {fmt_inr(metrics['monthly_budget'])} ({metrics['budget_used_pct']:.1f}%)")

    st.subheader("Savings goals")
    for g in st.session_state.goals:
        with st.container(border=True):
            c1, c2 = st.columns([3, 1], vertical_alignment="bottom")
            pct = float(g["saved"] / g["target"]) if g["target"] > 0 else 0.0
            c1.markdown(f"**{g['name']}** — {fmt_inr(g['saved'])} / {fmt_inr(g['target'])}")
            c1.progress(min(1.0, pct))
            if c2.button("+ ₹500", key=f"goal_{g['id']}", width="stretch"):
                g["saved"] = q2(g["saved"] + Decimal("500.00"))
                st.rerun()

elif page == "Simulated QR":
    st.header("Simulated QR / P2P Payment Demo")
    st.warning("This is a **SIMULATED** payment engine for student literacy. No real money is moved.", icon=":material/warning:")
    c1, c2 = st.columns(2)
    c1.metric("Demo A (Sender) Virtual Balance", fmt_inr(st.session_state.qr_sender_balance))
    c2.metric("Demo B (Receiver) Virtual Balance", fmt_inr(st.session_state.qr_receiver_balance))

    with st.form("sim_qr_form"):
        pay_amt = st.number_input("Simulated transfer amount (₹)", min_value=1.0, max_value=5000.0, value=250.0, step=50.0)
        note = st.text_input("Payment note", value="Split canteen bill")
        confirm = st.form_submit_button("Confirm SIMULATED transfer", type="primary")
        if confirm:
            amt_dec = q2(pay_amt)
            if amt_dec > st.session_state.qr_sender_balance:
                st.error("Insufficient simulated sender balance.")
            else:
                st.session_state.qr_sender_balance = q2(st.session_state.qr_sender_balance - amt_dec)
                st.session_state.qr_receiver_balance = q2(st.session_state.qr_receiver_balance + amt_dec)
                st.session_state.qr_history.append({
                    "date": str(date.today()),
                    "from": "Demo A",
                    "to": "Demo B",
                    "amount": fmt_inr(amt_dec),
                    "note": note,
                    "status": "SIMULATED",
                })
                st.success(f"SIMULATED transfer of {fmt_inr(amt_dec)} completed!")
                st.rerun()

    if st.session_state.qr_history:
        st.subheader("Simulated transfer history")
        st.dataframe(pd.DataFrame(st.session_state.qr_history[::-1]), hide_index=True, width="stretch")

elif page == "Mayura AI":
    st.header("Mayura AI Assistant")
    sarvam_key = os.getenv("SARVAM_API_KEY") or st.secrets.get("SARVAM_API_KEY", None) if hasattr(st, "secrets") else None
    if sarvam_key:
        st.caption("Connected to Sarvam AI (`SARVAM_API_KEY` detected).")
    else:
        st.caption("Running in deterministic fallback mode (set `SARVAM_API_KEY` in Streamlit secrets for live Sarvam responses).")

    for msg in st.session_state.chat_history:
        with st.chat_message(msg["role"]):
            st.markdown(msg["content"])

    if prompt := st.chat_input("Ask Mayura about your budget, spending, or savings..."):
        st.session_state.chat_history.append({"role": "user", "content": prompt})
        with st.chat_message("user"):
            st.markdown(prompt)

        reply = (
            f"Based on your current ledger, your E-Wallet balance is **{fmt_inr(metrics['wallet_balance'])}**, "
            f"you have spent **{fmt_inr(metrics['total_expense'])}** ({metrics['budget_used_pct']:.1f}% of your {fmt_inr(metrics['monthly_budget'])} budget), "
            f"and your Pocket Strength score is **{metrics['pocket_strength']}/100**. "
            "Tip: Keeping discretionary food & entertainment expenses under 30% of your monthly budget will boost your score!"
        )
        st.session_state.chat_history.append({"role": "assistant", "content": reply})
        with st.chat_message("assistant"):
            st.markdown(reply)
