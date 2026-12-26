"""Static educational content: categories, simulated game scenarios, lessons, quizzes."""

from typing import Any

EXPENSE_CATEGORIES = ["Food", "Travel", "Education", "Shopping", "Entertainment", "Other"]
INCOME_CATEGORIES = ["Allowance", "Salary", "Scholarship", "Freelance", "Gift", "Other Income"]
CATEGORY_ICONS = {
    "Food": "utensils", "Travel": "bus", "Education": "book-open",
    "Shopping": "shopping-bag", "Entertainment": "gamepad-2", "Other": "circle-ellipsis",
    "Allowance": "wallet", "Salary": "briefcase", "Scholarship": "graduation-cap",
    "Freelance": "laptop", "Gift": "gift", "Other Income": "coins",
}

# Simulated monthly allowance game scenarios — never real money.
GAME_SCENARIOS: dict[str, list[dict[str, Any]]] = {
    "beginner": [
        {"id": "b1", "title": "College canteen lunch (week 1)", "category": "Food", "amount": "600.00", "essential": True, "description": "Regular meals for 10 days at college."},
        {"id": "b2", "title": "Bus pass for the month", "category": "Travel", "amount": "800.00", "essential": True, "description": "Daily commute to classes."},
        {"id": "b3", "title": "Course textbook", "category": "Education", "amount": "900.00", "essential": True, "description": "Required semester textbook."},
        {"id": "b4", "title": "Weekend movie with friends", "category": "Entertainment", "amount": "350.00", "essential": False, "description": "Optional outing."},
        {"id": "b5", "title": "Trending sneakers sale", "category": "Shopping", "amount": "1500.00", "essential": False, "description": "Limited-time discount — decide if it fits your plan."},
        {"id": "b6", "title": "Unexpected phone repair", "category": "Other", "amount": "700.00", "essential": True, "description": "Emergency expense; plan for it rather than ignoring it."},
    ],
    "intermediate": [
        {"id": "i1", "title": "Groceries & hostel mess", "category": "Food", "amount": "1500.00", "essential": True, "description": "Monthly food essentials."},
        {"id": "i2", "title": "Metro + occasional cab", "category": "Travel", "amount": "950.00", "essential": True, "description": "Commute plus one late-night ride."},
        {"id": "i3", "title": "Online certification course", "category": "Education", "amount": "1200.00", "essential": False, "description": "Useful but optional skill course."},
        {"id": "i4", "title": "Streaming subscription bundle", "category": "Entertainment", "amount": "450.00", "essential": False, "description": "Recurring discretionary subscription."},
        {"id": "i5", "title": "Club event & dinner", "category": "Entertainment", "amount": "800.00", "essential": False, "description": "Social outing with optional spend."},
        {"id": "i6", "title": "Medical / emergency buffer", "category": "Other", "amount": "900.00", "essential": True, "description": "Unexpected but important expense."},
    ],
    "advanced": [
        {"id": "a1", "title": "Rent & utility share", "category": "Other", "amount": "2200.00", "essential": True, "description": "Fixed commitment due early in the month."},
        {"id": "a2", "title": "Food & supplies", "category": "Food", "amount": "1600.00", "essential": True, "description": "Essential monthly groceries."},
        {"id": "a3", "title": "Travel & weekend trip", "category": "Travel", "amount": "1100.00", "essential": False, "description": "Optional trip mixed with necessary commute."},
        {"id": "a4", "title": "Exam fees & books", "category": "Education", "amount": "1300.00", "essential": True, "description": "Non-negotiable academic fees."},
        {"id": "a5", "title": "Gadget upgrade instalment", "category": "Shopping", "amount": "1400.00", "essential": False, "description": "Discretionary EMI-like commitment."},
        {"id": "a6", "title": "Sudden laptop charger replacement", "category": "Other", "amount": "600.00", "essential": True, "description": "Emergency needed for study."},
    ],
}

LESSONS: list[dict[str, Any]] = [
    {
        "id": "uptrend", "title": "Uptrend", "topic": "Trends",
        "summary": "A series of generally higher highs and higher lows over a period.",
        "content": "In an uptrend, buyers have been willing to pay more over time, so the historical price curve slopes upward. Look at the overall sequence of highs and lows rather than a single green candle. An uptrend can reverse at any time.",
        "chart_points": [100, 103, 102, 107, 110, 108, 114, 118, 116, 122],
        "caution": "A historical uptrend does not predict that prices will keep rising.",
    },
    {
        "id": "downtrend", "title": "Downtrend", "topic": "Trends",
        "summary": "A series of generally lower highs and lower lows over a period.",
        "content": "In a downtrend, sellers have dominated and the historical price moves lower over time. Pullbacks can happen inside a downtrend, so focus on the broader direction rather than one day's bounce.",
        "chart_points": [125, 121, 123, 118, 115, 117, 111, 108, 109, 103],
        "caution": "A historical downtrend does not tell you where the price will bottom.",
    },
    {
        "id": "sideways", "title": "Sideways movement", "topic": "Trends",
        "summary": "Price stays within a roughly horizontal range.",
        "content": "When a price oscillates between a similar ceiling and floor, it is described as sideways or range-bound. This often reflects a balance between buyers and sellers.",
        "chart_points": [100, 102, 99, 101, 103, 98, 100, 102, 99, 101],
        "caution": "A range can break in either direction; the chart alone cannot tell you when.",
    },
    {
        "id": "candlestick", "title": "Candlestick basics", "topic": "Chart reading",
        "summary": "Each candle shows open, high, low and close for one period.",
        "content": "The thick body shows the distance between the opening and closing price. The thin wicks show the highest and lowest prices reached during the period. A body closing above its open is often shown green; below its open, red. One candle never tells the whole story.",
        "chart_points": [100, 104, 101, 106, 103, 108, 105],
        "caution": "Single-candle 'patterns' are not reliable signals on their own.",
    },
    {
        "id": "support-resistance", "title": "Support and resistance", "topic": "Chart reading",
        "summary": "Historical price zones where buying or selling previously paused.",
        "content": "Support is a level where prices previously stopped falling and turned up; resistance is where they previously stopped rising. These are observations about past behaviour, not locked barriers.",
        "chart_points": [95, 105, 96, 104, 97, 103, 96, 105, 97, 104],
        "caution": "Levels can be broken; treat them as descriptive zones, not guarantees.",
    },
    {
        "id": "volatility", "title": "Volatility", "topic": "Risk",
        "summary": "How much and how quickly a price has moved up and down.",
        "content": "Higher volatility means wider daily swings. Compare the size of price changes over time, not just the direction. Larger swings can mean larger gains AND larger losses.",
        "chart_points": [100, 101, 112, 98, 115, 93, 110, 96, 118, 101],
        "caution": "Past volatility is not a guarantee of future swings.",
    },
    {
        "id": "volume", "title": "Trading volume", "topic": "Chart reading",
        "summary": "The number of shares traded during a period.",
        "content": "Volume shows how active trading was. A price move on high volume indicates more participation than the same move on thin volume. Always read volume alongside price, not in isolation.",
        "chart_points": [100, 101, 103, 102, 105, 106, 104, 108],
        "caution": "High volume confirms participation; it does not confirm future direction.",
    },
    {
        "id": "moving-average", "title": "Moving averages", "topic": "Indicators",
        "summary": "The average of recent closing prices, updated as new periods arrive.",
        "content": "A moving average smooths out daily noise. A shorter average reacts faster; a longer average reacts more slowly. Some learners compare them, but crossovers can give false signals in sideways markets.",
        "chart_points": [100, 102, 101, 105, 107, 106, 111, 113, 112, 117],
        "caution": "Moving averages lag current prices and are not predictive rules.",
    },
]

QUIZZES: list[dict[str, Any]] = [
    {"topic": "Stocks", "question": "What does owning one share of a company represent?", "options": ["A loan to the company", "A small ownership stake", "A guaranteed annual profit", "A bank deposit"], "correct_index": 1, "explanation": "A share is a unit of ownership. Returns are not guaranteed."},
    {"topic": "Stocks", "question": "Which statement about stock prices is true?", "options": ["They always rise over time", "They can rise or fall and are never guaranteed", "They are fixed by the government daily", "They only change once a year"], "correct_index": 1, "explanation": "Stock prices fluctuate with many factors and can fall as well as rise."},
    {"topic": "Market indices", "question": "What is a market index such as NIFTY 50?", "options": ["A single company's share", "A basket of selected stocks used as a benchmark", "A guaranteed savings scheme", "A type of bank account"], "correct_index": 1, "explanation": "An index tracks a group of stocks to represent a segment of the market."},
    {"topic": "Diversification", "question": "Why do beginners often learn about diversification?", "options": ["It guarantees profits", "It spreads risk across different assets", "It removes all risk", "It avoids all fees"], "correct_index": 1, "explanation": "Diversification reduces concentration risk but cannot eliminate all risk."},
    {"topic": "Volatility", "question": "A stock's price swings sharply up and down each week. This describes:", "options": ["Low volatility", "High volatility", "A fixed deposit", "Zero risk"], "correct_index": 1, "explanation": "Large, frequent price swings indicate higher volatility."},
    {"topic": "Risk", "question": "Which is the most accurate statement about risk and return?", "options": ["Higher potential return usually comes with higher risk", "High return is always risk-free", "Risk only applies to stocks", "Risk can be eliminated completely"], "correct_index": 0, "explanation": "Potential reward and risk generally move together; nothing is risk-free."},
    {"topic": "Budgeting", "question": "Your monthly allowance is ₹8,000, expenses so far are ₹2,000, and unpaid planned payments are ₹1,500. What is left after planned commitments?", "options": ["₹6,000", "₹4,500", "₹8,000", "₹1,500"], "correct_index": 1, "explanation": "8,000 − 2,000 = 6,000 tracked balance; 6,000 − 1,500 = 4,500 available after commitments."},
    {"topic": "Saving", "question": "What is the main purpose of an emergency fund?", "options": ["To buy trendy gadgets", "To cover unexpected essential expenses", "To speculate on stocks", "To pay only entertainment bills"], "correct_index": 1, "explanation": "An emergency fund cushions sudden necessary costs like repairs or medical bills."},
    {"topic": "Financial planning", "question": "Before planning optional spending, what should you account for?", "options": ["Only yesterday's snacks", "Essential needs and upcoming planned payments", "Only what friends bought", "Nothing — spend first"], "correct_index": 1, "explanation": "Essentials and committed due dates must be reserved before discretionary spending."},
    {"topic": "Financial planning", "question": "A historical chart shows a steady uptrend. What can you validly conclude?", "options": ["The price is guaranteed to rise tomorrow", "The price rose over that past period", "It is a safe guaranteed investment", "Volatility was zero"], "correct_index": 1, "explanation": "Charts describe past prices only; they do not predict future prices."},
]


def seed_quizzes(db) -> None:
    """Idempotent seed of quiz bank (keyed by question text)."""
    import json
    from app.models.entities import Quiz

    for q in QUIZZES:
        if select_quiz_by_question(db, q["question"]) is None:
            db.add(
                Quiz(
                    topic=q["topic"],
                    question=q["question"],
                    options_json=json.dumps(q["options"]),
                    correct_index=q["correct_index"],
                    explanation=q["explanation"],
                )
            )
    db.commit()


def select_quiz_by_question(db, question: str):
    from sqlalchemy import select
    from app.models.entities import Quiz
    return db.scalar(select(Quiz).where(Quiz.question == question))
