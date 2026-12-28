"""Learn Alchemy — 5-level progressive stock market curriculum.

Every lesson includes:
- Simple explanation
- Key takeaways
- Real-world / illustrative example
- Caution note (patterns never guarantee future prices)
- Quiz question for mastery tracking
Levels unlock progressively as earlier lessons are completed.
"""

from typing import Any

ALCHEMY_LEVELS: list[dict[str, Any]] = [
    {
        "level": 1,
        "id": "level-1",
        "title": "Stock Market Basics",
        "subtitle": "How shares, exchanges, and stock prices work in India.",
        "lessons": [
            {
                "id": "alchemy-1-stock",
                "title": "What is a stock?",
                "summary": "A share represents a tiny slice of ownership in a real company.",
                "content": (
                    "When you buy a stock (or share) of a company like TCS or HDFC Bank, "
                    "you become a partial owner (shareholder). Companies sell shares to raise "
                    "money for growth. As a shareholder, you benefit if the company grows in value "
                    "or distributes profits as dividends — and you also share the risk if the "
                    "company performs poorly."
                ),
                "takeaways": [
                    "1 share = partial ownership, not a loan or guaranteed deposit.",
                    "Returns come from price appreciation and/or dividends.",
                    "Prices can fall below what you paid.",
                ],
                "example": "Buying 1 share of an IT company means you own a tiny fraction of its business.",
                "chart_points": [100, 102, 101, 105, 108, 106, 112],
                "caution": "Stocks carry market risk and returns are never guaranteed.",
                "quiz": {
                    "question": "What does owning one share of a company represent?",
                    "options": ["A guaranteed bank deposit", "A small ownership stake", "A loan to the government", "A monthly salary"],
                    "correct_index": 1,
                    "explanation": "A share represents partial ownership in the company.",
                },
            },
            {
                "id": "alchemy-1-exchanges",
                "title": "NSE, BSE & Stock Exchanges",
                "summary": "Regulated marketplaces where buyers and sellers trade shares.",
                "content": (
                    "In India, the two primary stock exchanges are the National Stock Exchange (NSE) "
                    "and the Bombay Stock Exchange (BSE). Exchanges act like organized, regulated "
                    "supermarkets for shares — matching buyers and sellers transparently. "
                    "Indices like NIFTY 50 (NSE) and SENSEX (BSE) track baskets of top companies."
                ),
                "takeaways": [
                    "NSE and BSE are regulated by SEBI in India.",
                    "NIFTY 50 tracks 50 major NSE-listed companies.",
                    "SENSEX tracks 30 major BSE-listed companies.",
                ],
                "example": "RELIANCE trades on both NSE (RELIANCE.NS) and BSE.",
                "chart_points": [21000, 21250, 21100, 21450, 21700, 21600, 21950],
                "caution": "Indices represent historical averages, not guaranteed returns.",
                "quiz": {
                    "question": "Which two are India's primary stock exchanges?",
                    "options": ["NYSE and NASDAQ", "NSE and BSE", "RBI and SEBI", "UPI and IMPS"],
                    "correct_index": 1,
                    "explanation": "NSE (National Stock Exchange) and BSE (Bombay Stock Exchange) are India's main exchanges.",
                },
            },
            {
                "id": "alchemy-1-prices",
                "title": "Buyers, Sellers & Prices",
                "summary": "Stock prices move based on supply and demand.",
                "content": (
                    "Every trade needs a buyer and a seller. If more people want to buy a stock "
                    "than sell it at the current price, the price tends to rise. If more people "
                    "want to sell than buy, the price tends to fall. News, earnings, interest rates, "
                    "and market sentiment all influence buyers and sellers."
                ),
                "takeaways": [
                    "Demand > Supply pushes prices up.",
                    "Supply > Demand pushes prices down.",
                    "Prices update continuously during market hours.",
                ],
                "example": "Strong quarterly earnings can attract buyers, pushing the share price higher.",
                "chart_points": [500, 505, 512, 510, 520, 518, 528],
                "caution": "Short-term price moves can be driven by emotion and noise.",
                "quiz": {
                    "question": "When more people want to sell a stock than buy it, what typically happens?",
                    "options": ["Price tends to fall", "Price is guaranteed to double", "Trading stops forever", "Dividends double"],
                    "correct_index": 0,
                    "explanation": "Higher selling pressure (supply) than buying demand usually pushes the price down.",
                },
            },
        ],
    },
    {
        "level": 2,
        "id": "level-2",
        "title": "Understanding Candlesticks",
        "subtitle": "Read OHLC price action like a chart analyst.",
        "lessons": [
            {
                "id": "alchemy-2-ohlc",
                "title": "OHLC: Open, High, Low & Close",
                "summary": "Four key prices summarize every trading period.",
                "content": (
                    "A candlestick condenses an entire time period (1 minute, 1 day, or 1 week) "
                    "into four numbers:\n"
                    "• Open: First traded price of the period.\n"
                    "• High: Highest price reached.\n"
                    "• Low: Lowest price reached.\n"
                    "• Close: Final traded price of the period."
                ),
                "takeaways": [
                    "The thick rectangle (body) spans Open to Close.",
                    "The thin lines (wicks/shadows) show High and Low.",
                    "Green/bullish candle: Close > Open. Red/bearish candle: Close < Open.",
                ],
                "example": "Open ₹100, High ₹112, Low ₹98, Close ₹108 forms a green candle with a body from 100 to 108.",
                "chart_points": [100, 108, 104, 110, 106, 115, 112],
                "caution": "A single candle never guarantees what the next candle will do.",
                "quiz": {
                    "question": "When is a candlestick typically colored green (bullish)?",
                    "options": ["When Close is lower than Open", "When Close is higher than Open", "When Volume is zero", "When High equals Low"],
                    "correct_index": 1,
                    "explanation": "A candle is green when the closing price is higher than the opening price.",
                },
            },
            {
                "id": "alchemy-2-timeframes",
                "title": "Bodies, Wicks & Timeframes",
                "summary": "What candle size and chart timeframe reveal.",
                "content": (
                    "A long body shows strong conviction in one direction. Long wicks show "
                    "rejection — buyers or sellers pushed price to an extreme, but it snapped back. "
                    "Timeframes matter: a 1-day chart shows one candle per day (useful for swing "
                    "learning), while a 5-minute chart shows intraday noise."
                ),
                "takeaways": [
                    "Long body = strong buying or selling pressure.",
                    "Long lower wick = sellers pushed down, buyers pushed back up.",
                    "Always check the timeframe before interpreting a pattern.",
                ],
                "example": "On a 1y chart, each candle represents a full trading day.",
                "chart_points": [100, 103, 97, 106, 102, 109, 105],
                "caution": "Short timeframes contain more random noise than longer ones.",
                "quiz": {
                    "question": "What does a long lower wick on a candle suggest?",
                    "options": ["Price moved lower but buyers pushed it back up", "The stock was delisted", "No trades happened", "Guaranteed future uptrend"],
                    "correct_index": 0,
                    "explanation": "A long lower wick indicates rejection of lower prices during that period.",
                },
            },
        ],
    },
    {
        "level": 3,
        "id": "level-3",
        "title": "Candlestick Patterns",
        "subtitle": "Recognize classic single- and multi-candle setups.",
        "lessons": [
            {
                "id": "alchemy-3-doji-hammer",
                "title": "Doji, Hammer & Inverted Hammer",
                "summary": "Single-candle signals of indecision or potential reversal.",
                "content": (
                    "• Doji: Open and Close are nearly equal, showing indecision between buyers and sellers.\n"
                    "• Hammer: Small body near the top with a long lower wick — appears after a fall and hints buyers stepped in.\n"
                    "• Inverted Hammer: Small body near the bottom with a long upper wick — shows buyers tried to rally."
                ),
                "takeaways": [
                    "Doji signals indecision, not direction.",
                    "Hammer is only meaningful after a downtrend.",
                    "Wait for confirmation from subsequent candles.",
                ],
                "example": "A Hammer forming near historical support may draw traders' attention to a possible bounce.",
                "chart_points": [120, 115, 110, 106, 102, 104, 109, 113],
                "caution": "Single-candle patterns fail frequently without broader trend and volume context.",
                "quiz": {
                    "question": "Which candlestick has Open and Close prices nearly equal?",
                    "options": ["Marubozu", "Doji", "Morning Star", "Bullish Engulfing"],
                    "correct_index": 1,
                    "explanation": "A Doji has a very small or flat body, representing market indecision.",
                },
            },
            {
                "id": "alchemy-3-engulfing-stars",
                "title": "Engulfing, Morning Star & Evening Star",
                "summary": "Multi-candle patterns that show shifts in momentum.",
                "content": (
                    "• Bullish Engulfing: A large green candle completely covers the previous red candle's body.\n"
                    "• Bearish Engulfing: A large red candle completely covers the previous green candle's body.\n"
                    "• Morning Star (3 candles): Red candle → small indecision candle → strong green candle (potential bullish reversal).\n"
                    "• Evening Star (3 candles): Green candle → small candle → strong red candle (potential bearish reversal)."
                ),
                "takeaways": [
                    "Multi-candle patterns provide more context than single candles.",
                    "Bullish Engulfing and Morning Star appear near lows.",
                    "Bearish Engulfing and Evening Star appear near highs.",
                ],
                "example": "A Morning Star after a prolonged decline suggests selling momentum may be fading.",
                "chart_points": [130, 122, 115, 114, 121, 127, 132],
                "caution": "No candlestick pattern guarantees a reversal or future profit.",
                "quiz": {
                    "question": "Which 3-candle pattern is traditionally viewed as a potential bullish reversal?",
                    "options": ["Evening Star", "Bearish Engulfing", "Morning Star", "Doji"],
                    "correct_index": 2,
                    "explanation": "A Morning Star consists of a red candle, a small indecision candle, and a strong green candle.",
                },
            },
        ],
    },
    {
        "level": 4,
        "id": "level-4",
        "title": "Chart Analysis",
        "subtitle": "Support, resistance, trends, volume, and moving averages.",
        "lessons": [
            {
                "id": "alchemy-4-sr-trends",
                "title": "Support, Resistance & Trends",
                "summary": "Understand the broader market structure.",
                "content": (
                    "• Support: A price zone where falling prices previously found buyers and paused.\n"
                    "• Resistance: A price zone where rising prices previously faced selling pressure.\n"
                    "• Uptrend: Higher highs and higher lows.\n"
                    "• Downtrend: Lower highs and lower lows."
                ),
                "takeaways": [
                    "Trends describe the dominant direction over time.",
                    "Support and resistance are zones, not exact magic numbers.",
                    "Broken support can sometimes act as future resistance.",
                ],
                "example": "If a stock bounces off ₹950 three times, ₹950 is a historical support zone.",
                "chart_points": [95, 105, 96, 104, 97, 106, 98, 108],
                "caution": "Support and resistance levels can break at any time on new information.",
                "quiz": {
                    "question": "What defines an uptrend?",
                    "options": ["Lower highs and lower lows", "Higher highs and higher lows", "Flat horizontal price", "Falling volume only"],
                    "correct_index": 1,
                    "explanation": "An uptrend is characterized by a sequence of higher highs and higher lows.",
                },
            },
            {
                "id": "alchemy-4-volume-ma",
                "title": "Volume & Moving Averages",
                "summary": "Measure participation and smooth out price noise.",
                "content": (
                    "Volume counts how many shares traded during a period. High volume shows strong "
                    "participation behind a move. A Moving Average (e.g., 20-day or 50-day SMA) averages "
                    "recent closing prices to smooth out daily fluctuations and highlight the underlying trend."
                ),
                "takeaways": [
                    "Read volume together with price moves.",
                    "Moving averages lag behind current price because they use past data.",
                    "Crossovers can give false signals in sideways markets.",
                ],
                "example": "A breakout above resistance with double the average volume shows stronger interest.",
                "chart_points": [100, 101, 103, 102, 106, 108, 107, 111],
                "caution": "Indicators summarize the past; they cannot predict the future with certainty.",
                "quiz": {
                    "question": "Why do moving averages 'lag' behind current prices?",
                    "options": ["They are calculated from past closing prices", "Exchanges delay them by a year", "They ignore all price changes", "They only work for bonds"],
                    "correct_index": 0,
                    "explanation": "Moving averages average historical closing prices, so they react after price moves.",
                },
            },
        ],
    },
    {
        "level": 5,
        "id": "level-5",
        "title": "Practical Chart Reading",
        "subtitle": "Apply your knowledge to real delayed historical charts.",
        "lessons": [
            {
                "id": "alchemy-5-practice",
                "title": "Reading Real Historical Charts",
                "summary": "Inspect live/delayed NSE charts and identify trend & context.",
                "content": (
                    "Now switch to the Explore Stocks tab and inspect a real NSE stock chart (like "
                    "RELIANCE, TCS, or INFY). Ask yourself:\n"
                    "1. Is the overall 6-month trend up, down, or sideways?\n"
                    "2. Where are the visible support and resistance zones?\n"
                    "3. Did big moves happen on higher volume?\n"
                    "4. Remember: even a clear pattern is inconclusive without risk management."
                ),
                "takeaways": [
                    "Combine trend, support/resistance, and volume — never rely on one candle.",
                    "Patterns are probabilistic observations, not guarantees.",
                    "Always size simulated positions carefully.",
                ],
                "example": "Use the Explore Stocks chart viewer alongside this lesson to practice spotting highs and lows.",
                "chart_points": [100, 104, 102, 107, 105, 111, 108, 114, 112, 116],
                "caution": "Educational simulation only. Never make real investments based solely on chart patterns.",
                "quiz": {
                    "question": "What is the most important rule when identifying candlestick patterns?",
                    "options": [
                        "Patterns guarantee future profits",
                        "Patterns do not guarantee future price movements",
                        "Always buy every green candle",
                        "Ignore volume and overall trend",
                    ],
                    "correct_index": 1,
                    "explanation": "Chart patterns describe past price behavior and never guarantee future movements.",
                },
            },
        ],
    },
]


def get_all_alchemy_lesson_ids() -> set[str]:
    return {lesson["id"] for lvl in ALCHEMY_LEVELS for lesson in lvl["lessons"]}
