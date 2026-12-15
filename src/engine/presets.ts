export interface StrategyPreset {
  id: string;
  name: string;
  description: string;
  code: string;
}

export const USER_TEMPLATE_PINE = `// This source code is subject to the terms of the Mozilla Public License 2.0 at https://mozilla.org/MPL/2.0/
// © kevinmck100

//@version=5
INITIAL_CAPITAL = 1000
DEFAULT_COMMISSION = 0.02
MAX_DRAWINGS = 500
IS_OVERLAY = true

strategy("Risk Management Strategy Template", "Strategy Template", overlay = IS_OVERLAY, initial_capital = INITIAL_CAPITAL, currency = currency.NONE, max_labels_count = MAX_DRAWINGS, max_boxes_count = MAX_DRAWINGS, max_lines_count = MAX_DRAWINGS, default_qty_type = strategy.cash, commission_type = strategy.commission.percent, commission_value = DEFAULT_COMMISSION)

// =============================================================================
// INPUTS
// =============================================================================

emaLength           = input.int (200,   "EMA Length          ",             group = "Indicators: Settings",         inline = "IS1", minval = 1,                 tooltip = "EMA line to identify trend direction. Above EMA trend line is bullish. Below EMA trend line is bearish")
rsiLength           = input.int (10,    "RSI Length            ",           group = "Indicators: Settings",         inline = "IS2", minval = 1)

rsiOverbought       = input.int (60,    "RSI Overbought        ",           group = "Strategy: Conditions",         inline = "SC1", minval = 50, maxval = 100,  tooltip = "RSI overbought level used to identify pullbacks within the main trend.")
rsiOversold         = input.int (40,    "RSI Oversold          ",           group = "Strategy: Conditions",         inline = "SC2", minval = 0,  maxval = 50,   tooltip = "RSI oversold level used to identify pullbacks within the main trend.")

atrLength           = input.int  (14,   "Stop Loss ATR Length      ",       group = "Strategy: Exit Conditions",    inline = "EC1", minval = 0,                 tooltip = "Length of ATR used to calculate Stop Loss.")
slAtrMultiplier     = input.float(4,    "Stop Loss ATR Multiplier     ",    group = "Strategy: Exit Conditions",    inline = "EC2", minval = 0, step = 0.1,     tooltip = "Size of StopLoss is determined by multiplication of ATR value.")

riskReward          = input.float(1,    "Risk : Reward        1 :",         group = "Strategy: Risk Management",    inline = "RM1", minval = 0, step = 0.1)
accountRiskPercent  = input.float(1,    "Portfolio Risk %         ",        group = "Strategy: Risk Management",    inline = "RM1", minval = 0, step = 0.1)

startYear           = input.int (2022,  "Start Year",                       group = 'Strategy: Date Range',         inline = 'DR1', minval    = 1900, maxval = 2100)
startMonth          = input.int (1,     "Start Month",                      group = 'Strategy: Date Range',         inline = 'DR1', options   = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
startDate           = input.int (1,     "Start Day",                        group = 'Strategy: Date Range',         inline = 'DR1', options   = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31])
endYear             = input.int (2100,  "End Year",                         group = 'Strategy: Date Range',         inline = 'DR2', minval    = 1900, maxval = 2100)
endMonth            = input.int (1,     "End Month",                        group = 'Strategy: Date Range',         inline = 'DR2', options   = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
endDate             = input.int (1,     "End Day",                          group = 'Strategy: Date Range',         inline = 'DR2', options   = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31])

showTpSlBoxes       = input.bool(true,  "Show TP / SL Boxes",               group = "Strategy: Drawings",           inline = "D1")
showLabels          = input.bool(false, "Show Trade Exit Labels",           group = "Strategy: Drawings",           inline = "D2")

// =============================================================================
// INDICATORS
// =============================================================================

ema = ta.ema(close, emaLength)
plot(ema, "EMA Trend Line", color.white)

rsi = ta.rsi(close, rsiLength)

// =============================================================================
// STRATEGY LOGIC
// =============================================================================

percentAsPoints(pcnt) =>
    math.round(pcnt / 100 * close / syminfo.mintick)

calcStopLossPrice(pointsOffset, isLong) =>
    priceOffset = pointsOffset * syminfo.mintick
    if isLong
        close - priceOffset
    else
        close + priceOffset

calcProfitTrgtPrice(pointsOffset, isLong) =>
    calcStopLossPrice(-pointsOffset, isLong)

inDateRange         = time >= timestamp(syminfo.timezone, startYear, startMonth, startDate, 0, 0) and time < timestamp(syminfo.timezone, endYear, endMonth, endDate, 0, 0)

bullEma             = close > ema
bearEma             = close < ema

bullRsi             = ta.crossover  (rsi, rsiOversold)
bearRsi             = ta.crossunder (rsi, rsiOverbought)

// Invert entry signals: original buy condition triggers short, original sell condition triggers long
goLong              = inDateRange and bearEma and bearRsi
goShort             = inDateRange and bullEma and bullRsi

var tradeEntryBar   = bar_index
var profitPoints    = 0.
var lossPoints      = 0.
var slPrice         = 0.
var tpPrice         = 0.
var inLong          = false
var inShort         = false

openLong            = (goLong and not inLong)
openShort           = (goShort and not inShort)
enteringTrade       = openLong or openShort
inTrade             = inLong or inShort

atr                 = ta.atr(atrLength)
slAmount            = atr * slAtrMultiplier
slPercent           = math.abs((1 - (close - slAmount) / close) * 100)
tpPercent           = slPercent * riskReward

riskAmt             = strategy.equity * accountRiskPercent / 100
entryQty            = math.abs(riskAmt / slPercent * 100) / close

if openLong
    strategy.entry("Long", strategy.long, qty = entryQty, alert_message = "Long Entry")
    enteringTrade   := true
    inLong          := true
    inShort         := false

if openShort
    strategy.entry("Short", strategy.short, qty = entryQty, alert_message = "Short Entry")
    enteringTrade   := true
    inShort         := true
    inLong          := false

if enteringTrade
    profitPoints    := percentAsPoints(tpPercent)
    lossPoints      := percentAsPoints(slPercent)
    slPrice         := calcStopLossPrice(lossPoints, inLong)
    tpPrice         := calcProfitTrgtPrice(profitPoints, inLong)
    tradeEntryBar   := bar_index

strategy.exit("TP/SL", profit = profitPoints, loss = lossPoints)

slHit           = (inShort and high >= slPrice) or (inLong  and low <= slPrice)
tpHit           = (inLong  and high >= tpPrice) or (inShort and low <= tpPrice)
exitTriggered   = slHit or tpHit

if (inTrade and exitTriggered)
    inShort    := false
    inLong     := false
`;

export const STANDARD_PULLBACK_PINE = `//@version=5
strategy("EMA + RSI Trend Pullback", "Trend Pullback", overlay = true, initial_capital = 1000, commission_type = strategy.commission.percent, commission_value = 0.02)

emaLength           = input.int (100,   "EMA Length",               group = "Indicators", minval = 1)
rsiLength           = input.int (14,    "RSI Length",               group = "Indicators", minval = 1)
rsiOverbought       = input.int (65,    "RSI Overbought",           group = "Conditions", minval = 50, maxval = 100)
rsiOversold         = input.int (35,    "RSI Oversold",             group = "Conditions", minval = 0,  maxval = 50)
atrLength           = input.int (14,    "ATR Length",               group = "Exit Conditions", minval = 1)
slAtrMultiplier     = input.float(2.5,  "SL ATR Multiplier",        group = "Exit Conditions", minval = 0.5, step = 0.1)
riskReward          = input.float(2.0,  "Risk : Reward 1 :",        group = "Risk Management", minval = 0.5, step = 0.1)
accountRiskPercent  = input.float(1.5,  "Portfolio Risk %",         group = "Risk Management", minval = 0.1, step = 0.1)
showTpSlBoxes       = input.bool(true,  "Show TP / SL Boxes",       group = "Drawings")

ema = ta.ema(close, emaLength)
plot(ema, "EMA Trend Line", color.white)
rsi = ta.rsi(close, rsiLength)
atr = ta.atr(atrLength)

percentAsPoints(pcnt) =>
    math.round(pcnt / 100 * close / syminfo.mintick)

goLong  = close > ema and ta.crossover(rsi, rsiOversold)
goShort = close < ema and ta.crossunder(rsi, rsiOverbought)

slAmount  = atr * slAtrMultiplier
slPercent = math.abs((1 - (close - slAmount) / close) * 100)
tpPercent = slPercent * riskReward

riskAmt   = strategy.equity * accountRiskPercent / 100
entryQty  = math.abs(riskAmt / slPercent * 100) / close

var profitPoints = 0.
var lossPoints   = 0.

if goLong and strategy.position_size <= 0
    strategy.entry("Long", strategy.long, qty = entryQty)
    profitPoints := percentAsPoints(tpPercent)
    lossPoints   := percentAsPoints(slPercent)

if goShort and strategy.position_size >= 0
    strategy.entry("Short", strategy.short, qty = entryQty)
    profitPoints := percentAsPoints(tpPercent)
    lossPoints   := percentAsPoints(slPercent)

strategy.exit("TP/SL", profit = profitPoints, loss = lossPoints)
`;

export const EMA_CROSSOVER_PINE = `//@version=5
strategy("Dual EMA Crossover + ATR Risk", "EMA Cross", overlay = true, initial_capital = 1000, commission_type = strategy.commission.percent, commission_value = 0.02)

fastLength          = input.int (21,    "Fast EMA Length",          group = "Indicators", minval = 2)
slowLength          = input.int (55,    "Slow EMA Length",          group = "Indicators", minval = 5)
atrLength           = input.int (14,    "ATR Length",               group = "Exit Conditions", minval = 1)
slAtrMultiplier     = input.float(3.0,  "SL ATR Multiplier",        group = "Exit Conditions", minval = 0.5, step = 0.1)
riskReward          = input.float(1.8,  "Risk : Reward 1 :",        group = "Risk Management", minval = 0.5, step = 0.1)
accountRiskPercent  = input.float(1.0,  "Portfolio Risk %",         group = "Risk Management", minval = 0.1, step = 0.1)
showTpSlBoxes       = input.bool(true,  "Show TP / SL Boxes",       group = "Drawings")

fastEma = ta.ema(close, fastLength)
slowEma = ta.ema(close, slowLength)
plot(fastEma, "Fast EMA", color.blue)
plot(slowEma, "Slow EMA", color.white)

atr = ta.atr(atrLength)
percentAsPoints(pcnt) =>
    math.round(pcnt / 100 * close / syminfo.mintick)

goLong  = ta.crossover(fastEma, slowEma)
goShort = ta.crossunder(fastEma, slowEma)

slAmount  = atr * slAtrMultiplier
slPercent = math.abs((1 - (close - slAmount) / close) * 100)
tpPercent = slPercent * riskReward

riskAmt   = strategy.equity * accountRiskPercent / 100
entryQty  = math.abs(riskAmt / slPercent * 100) / close

var profitPoints = 0.
var lossPoints   = 0.

if goLong
    strategy.entry("Long", strategy.long, qty = entryQty)
    profitPoints := percentAsPoints(tpPercent)
    lossPoints   := percentAsPoints(slPercent)

if goShort
    strategy.entry("Short", strategy.short, qty = entryQty)
    profitPoints := percentAsPoints(tpPercent)
    lossPoints   := percentAsPoints(slPercent)

strategy.exit("TP/SL", profit = profitPoints, loss = lossPoints)
`;

export const STRATEGY_PRESETS: StrategyPreset[] = [
  {
    id: 'user-template',
    name: 'Risk Management Template',
    description: 'EMA 200 trend + RSI pullback + ATR SL/TP with R:R sizing',
    code: USER_TEMPLATE_PINE,
  },
  {
    id: 'standard-pullback',
    name: 'EMA + RSI Trend Pullback',
    description: 'Non-inverted trend pullback with 1:2 R:R',
    code: STANDARD_PULLBACK_PINE,
  },
  {
    id: 'ema-cross',
    name: 'Dual EMA Crossover',
    description: 'Fast/Slow EMA crossover with ATR stop & target',
    code: EMA_CROSSOVER_PINE,
  },
];
