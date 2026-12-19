export interface Candle {
  /** Unix timestamp in seconds (UTC) */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ParsedDataset {
  name: string;
  candles: Candle[];
  mintick: number;
  precision: number;
  startTime: number;
  endTime: number;
  timeframeLabel: string;
}

export type PineInputType = 'int' | 'float' | 'bool' | 'string';

export interface PineInputDef {
  id: string;
  name: string;
  type: PineInputType;
  defaultValue: number | boolean | string;
  title: string;
  group?: string;
  minval?: number;
  maxval?: number;
  step?: number;
  options?: Array<string | number>;
  tooltip?: string;
}

export type InputOverrides = Record<string, number | boolean | string>;

export interface TradeBox {
  id: string;
  side: 'long' | 'short';
  entryBar: number;
  exitBar: number;
  entryTime: number;
  exitTime: number;
  /** Exact UTC unix seconds when entry bar closed and trade actually triggered */
  signalTime?: number;
  /** Exact UTC unix seconds when trade actually exited (intrabar 1s hit or bar close) */
  exactExitTime?: number;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  slHit: boolean;
  tpHit: boolean;
  isOpen: boolean;
}

export interface Trade {
  id: number;
  side: 'long' | 'short';
  entryBar: number;
  exitBar: number;
  entryTime: number;
  exitTime: number;
  /** Exact UTC unix seconds when entry bar closed and trade actually triggered */
  signalTime?: number;
  /** Exact UTC unix seconds when trade actually exited (intrabar 1s hit or bar close) */
  exactExitTime?: number;
  entryPrice: number;
  exitPrice: number;
  slPrice: number;
  tpPrice: number;
  qty: number;
  pnl: number;
  pnlPercent: number;
  commission: number;
  cumulativeEquity: number;
  exitReason: 'TP Hit' | 'SL Hit' | 'Reverse' | 'Close' | 'Open';
}

export interface PlotPoint {
  time: number;
  value: number;
}

export interface PlotSeriesData {
  id: string;
  title: string;
  color: string;
  overlay: boolean;
  data: PlotPoint[];
}

export interface HLineDef {
  title: string;
  price: number;
  color: string;
}

export interface EquityPoint {
  time: number;
  equity: number;
  drawdownPercent: number;
  drawdownAmount: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  netProfitPercent: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number;
  totalTrades: number;
  closedTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  longTrades: number;
  shortTrades: number;
  longWinningTrades: number;
  longLosingTrades: number;
  shortWinningTrades: number;
  shortLosingTrades: number;
  longWinRate: number;
  shortWinRate: number;
  maxDrawdownAmount: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
  sortinoRatio: number;
  avgWin: number;
  avgLoss: number;
  largestWin: number;
  largestLoss: number;
  expectancy: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  totalCommission: number;
  barsInRange: number;
  totalBars: number;
}

export interface ParseDiagnostic {
  line: number;
  message: string;
  severity: 'error' | 'warning';
}

export interface MinuteTimeStats {
  /** 0..1439 minute of UTC day */
  minuteOfDay: number;
  /** Formatted "HH:MM" e.g. "00:33" */
  label: string;
  /** 0..47 parent 30-min bucket index */
  bucketIndex: number;
  /** Distinct UTC trading days that had a candle at this exact HH:MM */
  daysWithCandles: number;
  /** Distinct UTC trading days with >= 1 trade entered at this exact HH:MM */
  daysWithTrades: number;
  /** Probability % of getting a trade at this HH:MM on a day with candles at this HH:MM */
  tradeProbability: number;
  totalTrades: number;
  closedTrades: number;
  winningTrades: number;
  losingTrades: number;
  openTrades: number;
  longTrades: number;
  shortTrades: number;
  winRate: number;
  longWinRate: number;
  shortWinRate: number;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  avgPnl: number;
}

export interface HalfHourBucketStats {
  /** 0..47 */
  bucketIndex: number;
  /** "00:00 - 00:29" .. "23:30 - 23:59" */
  label: string;
  /** "00:00" .. "23:30" */
  startLabel: string;
  /** "00:29" .. "23:59" */
  endLabel: string;
  /** Distinct UTC trading days with >= 1 candle in this 30-min window */
  daysWithCandles: number;
  /** Distinct UTC trading days with >= 1 trade in this 30-min window */
  daysWithTrades: number;
  /** Distinct UTC trading days with 0 trades in this 30-min window */
  daysWith0Trades: number;
  /** Distinct UTC trading days with exactly 1 trade in this 30-min window */
  daysWith1Trade: number;
  /** Distinct UTC trading days with exactly 2 trades in this 30-min window */
  daysWith2Trades: number;
  /** Distinct UTC trading days with 3+ trades in this 30-min window */
  daysWith3PlusTrades: number;
  /** Maximum trades entered in a single day inside this 30-min window */
  maxTradesInDay: number;
  /** Probability % of getting >= 1 trade in this 30-min window on a trading day */
  tradeProbability: number;
  /** Average trades per trading day with market data in this window */
  avgTradesPerDay: number;
  /** Average trades per day on days that had >= 1 trade in this window */
  avgTradesOnActiveDays: number;
  totalTrades: number;
  closedTrades: number;
  winningTrades: number;
  losingTrades: number;
  openTrades: number;
  longTrades: number;
  shortTrades: number;
  winRate: number;
  longWinRate: number;
  shortWinRate: number;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number;
  avgPnl: number;
  avgWin: number;
  avgLoss: number;
  minutes: MinuteTimeStats[];
}

export interface TimeSessionAnalysis {
  totalTradingDays: number;
  buckets: HalfHourBucketStats[];
}

export interface BacktestResult {
  strategyTitle: string;
  shortTitle: string;
  overlay: boolean;
  inputs: PineInputDef[];
  trades: Trade[];
  tradeBoxes: TradeBox[];
  plots: PlotSeriesData[];
  hlines: HLineDef[];
  equityCurve: EquityPoint[];
  metrics: BacktestMetrics;
  diagnostics: ParseDiagnostic[];
  showTpSlBoxes: boolean;
  showLabels: boolean;
  dateRangeBounds: {
    startMs: number | null;
    endMs: number | null;
  };
  timeAnalysis: TimeSessionAnalysis;
}
