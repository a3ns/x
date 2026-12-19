import {
  atrChunk,
  atrSeries,
  bbSeries,
  changeSeries,
  createAtrCursor,
  createCumCursor,
  createEmaRmaCursor,
  createMacdCursor,
  createRsiCursor,
  createSupertrendCursor,
  crossoverAt,
  crossunderAt,
  cumChunk,
  cumSeries,
  emaChunk,
  emaSeries,
  highestSeries,
  hmaSeries,
  lowestSeries,
  macdChunk,
  macdSeries,
  rmaChunk,
  rmaSeries,
  rocSeries,
  rsiChunk,
  rsiSeries,
  smaSeries,
  stdevSeries,
  stochSeries,
  sumSeries,
  supertrendChunk,
  supertrendSeries,
  trueRangeChunk,
  trueRangeSeries,
  vwmaSeries,
  wmaSeries,
  type AtrCursor,
  type CumCursor,
  type EmaRmaCursor,
  type MacdCursor,
  type RsiCursor,
  type SupertrendCursor,
} from './indicators';
import type {
  BacktestMetrics,
  BacktestResult,
  Candle,
  EquityPoint,
  HLineDef,
  InputOverrides,
  ParseDiagnostic,
  ParsedDataset,
  PineInputDef,
  PineInputType,
  PlotSeriesData,
  Trade,
  TradeBox,
} from './types';
import {
  computeTimeSessionAnalysis,
  createEmptyTimeAnalysis,
  StreamingTimeSessionAccumulator,
} from './timeAnalysis';

// =============================================================================
// TOKENIZER & AST
// =============================================================================

type TokenType =
  | 'number'
  | 'string'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'comma'
  | 'dot'
  | 'question'
  | 'colon'
  | 'arrow'
  | 'assign'
  | 'reassign';

interface Token {
  type: TokenType;
  value: string;
}

function tokenizeExpr(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let val = '';
      while (j < len && input[j] !== quote) {
        if (input[j] === '\\' && j + 1 < len) {
          const next = input[j + 1];
          val += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          j += 2;
        } else {
          val += input[j];
          j++;
        }
      }
      tokens.push({ type: 'string', value: val });
      i = j + 1;
      continue;
    }

    // Hex color literal (#RRGGBB or #RRGGBBAA or #RGB)
    if (ch === '#') {
      let j = i + 1;
      while (
        j < len &&
        ((input[j] >= '0' && input[j] <= '9') ||
          (input[j] >= 'a' && input[j] <= 'f') ||
          (input[j] >= 'A' && input[j] <= 'F'))
      ) {
        j++;
      }
      tokens.push({ type: 'string', value: input.slice(i, j) });
      i = j;
      continue;
    }

    // Number literal (including .5, 0., and 1e-5 / 2.5e+3)
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' && i + 1 < len && input[i + 1] >= '0' && input[i + 1] <= '9')
    ) {
      let j = i;
      while (j < len && ((input[j] >= '0' && input[j] <= '9') || input[j] === '.')) {
        j++;
      }
      if (j < len && (input[j] === 'e' || input[j] === 'E')) {
        let expPos = j + 1;
        if (expPos < len && (input[expPos] === '+' || input[expPos] === '-')) {
          expPos++;
        }
        if (expPos < len && input[expPos] >= '0' && input[expPos] <= '9') {
          j = expPos;
          while (j < len && input[j] >= '0' && input[j] <= '9') {
            j++;
          }
        }
      }
      tokens.push({ type: 'number', value: input.slice(i, j) });
      i = j;
      continue;
    }

    // Identifier / keyword
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let j = i;
      while (
        j < len &&
        ((input[j] >= 'a' && input[j] <= 'z') ||
          (input[j] >= 'A' && input[j] <= 'Z') ||
          (input[j] >= '0' && input[j] <= '9') ||
          input[j] === '_')
      ) {
        j++;
      }
      const word = input.slice(i, j);
      if (word === 'and' || word === 'or' || word === 'not') {
        tokens.push({ type: 'op', value: word });
      } else {
        tokens.push({ type: 'ident', value: word });
      }
      i = j;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (two === '=>') {
      tokens.push({ type: 'arrow', value: '=>' });
      i += 2;
      continue;
    }
    if (two === ':=') {
      tokens.push({ type: 'reassign', value: ':=' });
      i += 2;
      continue;
    }
    if (two === '==' || two === '!=' || two === '<=' || two === '>=') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    switch (ch) {
      case '(':
        tokens.push({ type: 'lparen', value: '(' });
        break;
      case ')':
        tokens.push({ type: 'rparen', value: ')' });
        break;
      case '[':
        tokens.push({ type: 'lbracket', value: '[' });
        break;
      case ']':
        tokens.push({ type: 'rbracket', value: ']' });
        break;
      case ',':
        tokens.push({ type: 'comma', value: ',' });
        break;
      case '.':
        tokens.push({ type: 'dot', value: '.' });
        break;
      case '?':
        tokens.push({ type: 'question', value: '?' });
        break;
      case ':':
        tokens.push({ type: 'colon', value: ':' });
        break;
      case '=':
        tokens.push({ type: 'assign', value: '=' });
        break;
      case '+':
      case '-':
      case '*':
      case '/':
      case '%':
      case '<':
      case '>':
        tokens.push({ type: 'op', value: ch });
        break;
    }
    i++;
  }
  return tokens;
}

interface ArgSpec {
  name?: string;
  expr: ExprNode;
}

enum MemberKind {
  Other = 0,
  SyminfoMintick,
  SyminfoPointvalue,
  SyminfoTimezone,
  SyminfoTicker,
  TimeframePeriod,
  StrategyLong,
  StrategyShort,
  StrategyCash,
  StrategyFixed,
  StrategyPercentOfEquity,
  StrategyCommissionPercent,
  CurrencyNone,
  BarstateIsLast,
  BarstateIsFirst,
  BarstateTrue,
  BarstateFalse,
  StrategyInitialCapital,
  StrategyPositionSize,
  StrategyPositionAvgPrice,
  StrategyOpenProfit,
  StrategyEquity,
  StrategyNetProfit,
  StrategyGrossProfit,
  StrategyGrossLoss,
  StrategyClosedTrades,
  StrategyOpenTrades,
  StrategyWinTrades,
  StrategyLossTrades,
  TaTr,
  DowSunday,
  DowMonday,
  DowTuesday,
  DowWednesday,
  DowThursday,
  DowFriday,
  DowSaturday,
}

enum CallKind {
  UserOrUnknown = 0,
  InputSource,
  InputGeneric,
  Noop,
  Plot,
  Hline,
  ColorFn,
  Timestamp,
  MathAbs,
  MathRound,
  MathRoundToMintick,
  MathFloor,
  MathCeil,
  MathSqrt,
  MathLog,
  MathLog10,
  MathExp,
  MathSin,
  MathCos,
  MathTan,
  MathSign,
  MathPow,
  MathAvg,
  MathMax,
  MathMin,
  StrToString,
  Nz,
  Na,
  TaMacd,
  TaBb,
  TaSupertrend,
  TaStoch,
  TaCum,
  TaBarsSince,
  TaValueWhen,
  TaAtr,
  TaEma,
  TaSma,
  TaRma,
  TaWma,
  TaVwma,
  TaHma,
  TaRsi,
  TaStdev,
  TaHighest,
  TaLowest,
  TaChangeOrMom,
  TaRoc,
  MathSum,
  TaCrossover,
  TaCrossunder,
  TaCross,
  TaRising,
  TaFalling,
  ClosedEntryPrice,
  ClosedExitPrice,
  ClosedProfit,
  ClosedSize,
  ClosedEntryBarIndex,
  ClosedExitBarIndex,
  ClosedEntryTime,
  ClosedExitTime,
  ClosedCommission,
  StrategyEntry,
  StrategyExit,
  StrategyClose,
}

const MEMBER_KIND_MAP: Record<string, MemberKind> = {
  'syminfo.mintick': MemberKind.SyminfoMintick,
  'syminfo.pointvalue': MemberKind.SyminfoPointvalue,
  'syminfo.timezone': MemberKind.SyminfoTimezone,
  'syminfo.ticker': MemberKind.SyminfoTicker,
  'syminfo.tickerid': MemberKind.SyminfoTicker,
  'timeframe.period': MemberKind.TimeframePeriod,
  'strategy.long': MemberKind.StrategyLong,
  'strategy.short': MemberKind.StrategyShort,
  'strategy.cash': MemberKind.StrategyCash,
  'strategy.fixed': MemberKind.StrategyFixed,
  'strategy.percent_of_equity': MemberKind.StrategyPercentOfEquity,
  'strategy.commission.percent': MemberKind.StrategyCommissionPercent,
  'currency.NONE': MemberKind.CurrencyNone,
  'barstate.islastconfirmedhistory': MemberKind.BarstateIsLast,
  'barstate.islast': MemberKind.BarstateIsLast,
  'barstate.isfirst': MemberKind.BarstateIsFirst,
  'barstate.isconfirmed': MemberKind.BarstateTrue,
  'barstate.ishistory': MemberKind.BarstateTrue,
  'barstate.isrealtime': MemberKind.BarstateFalse,
  'strategy.initial_capital': MemberKind.StrategyInitialCapital,
  'strategy.position_size': MemberKind.StrategyPositionSize,
  'strategy.position_avg_price': MemberKind.StrategyPositionAvgPrice,
  'strategy.openprofit': MemberKind.StrategyOpenProfit,
  'strategy.equity': MemberKind.StrategyEquity,
  'strategy.netprofit': MemberKind.StrategyNetProfit,
  'strategy.grossprofit': MemberKind.StrategyGrossProfit,
  'strategy.grossloss': MemberKind.StrategyGrossLoss,
  'strategy.closedtrades': MemberKind.StrategyClosedTrades,
  'strategy.opentrades': MemberKind.StrategyOpenTrades,
  'strategy.wintrades': MemberKind.StrategyWinTrades,
  'strategy.losstrades': MemberKind.StrategyLossTrades,
  'ta.tr': MemberKind.TaTr,
  'dayofweek.sunday': MemberKind.DowSunday,
  'dayofweek.monday': MemberKind.DowMonday,
  'dayofweek.tuesday': MemberKind.DowTuesday,
  'dayofweek.wednesday': MemberKind.DowWednesday,
  'dayofweek.thursday': MemberKind.DowThursday,
  'dayofweek.friday': MemberKind.DowFriday,
  'dayofweek.saturday': MemberKind.DowSaturday,
};

const CALL_KIND_MAP: Record<string, CallKind> = {
  'input.source': CallKind.InputSource,
  strategy: CallKind.Noop,
  indicator: CallKind.Noop,
  study: CallKind.Noop,
  bgcolor: CallKind.Noop,
  barcolor: CallKind.Noop,
  fill: CallKind.Noop,
  plotshape: CallKind.Noop,
  plotchar: CallKind.Noop,
  plotarrow: CallKind.Noop,
  plotcandle: CallKind.Noop,
  plotbar: CallKind.Noop,
  alert: CallKind.Noop,
  alertcondition: CallKind.Noop,
  plot: CallKind.Plot,
  hline: CallKind.Hline,
  'color.new': CallKind.ColorFn,
  'color.rgb': CallKind.ColorFn,
  'color.from_gradient': CallKind.ColorFn,
  timestamp: CallKind.Timestamp,
  'math.abs': CallKind.MathAbs,
  'math.round': CallKind.MathRound,
  'math.round_to_mintick': CallKind.MathRoundToMintick,
  'math.floor': CallKind.MathFloor,
  'math.ceil': CallKind.MathCeil,
  'math.sqrt': CallKind.MathSqrt,
  'math.log': CallKind.MathLog,
  'math.log10': CallKind.MathLog10,
  'math.exp': CallKind.MathExp,
  'math.sin': CallKind.MathSin,
  'math.cos': CallKind.MathCos,
  'math.tan': CallKind.MathTan,
  'math.sign': CallKind.MathSign,
  'math.pow': CallKind.MathPow,
  'math.avg': CallKind.MathAvg,
  'math.max': CallKind.MathMax,
  'math.min': CallKind.MathMin,
  'str.tostring': CallKind.StrToString,
  'str.format': CallKind.StrToString,
  nz: CallKind.Nz,
  na: CallKind.Na,
  'ta.macd': CallKind.TaMacd,
  'ta.bb': CallKind.TaBb,
  'ta.supertrend': CallKind.TaSupertrend,
  'ta.stoch': CallKind.TaStoch,
  'ta.cum': CallKind.TaCum,
  'ta.barssince': CallKind.TaBarsSince,
  'ta.valuewhen': CallKind.TaValueWhen,
  'ta.atr': CallKind.TaAtr,
  'ta.ema': CallKind.TaEma,
  'ta.sma': CallKind.TaSma,
  'ta.rma': CallKind.TaRma,
  'ta.wma': CallKind.TaWma,
  'ta.vwma': CallKind.TaVwma,
  'ta.hma': CallKind.TaHma,
  'ta.rsi': CallKind.TaRsi,
  'ta.stdev': CallKind.TaStdev,
  'ta.highest': CallKind.TaHighest,
  'ta.lowest': CallKind.TaLowest,
  'ta.change': CallKind.TaChangeOrMom,
  'ta.mom': CallKind.TaChangeOrMom,
  'ta.roc': CallKind.TaRoc,
  'math.sum': CallKind.MathSum,
  'ta.crossover': CallKind.TaCrossover,
  'ta.crossunder': CallKind.TaCrossunder,
  'ta.cross': CallKind.TaCross,
  'ta.rising': CallKind.TaRising,
  'ta.falling': CallKind.TaFalling,
  'strategy.closedtrades.entry_price': CallKind.ClosedEntryPrice,
  'strategy.closedtrades.exit_price': CallKind.ClosedExitPrice,
  'strategy.closedtrades.profit': CallKind.ClosedProfit,
  'strategy.closedtrades.size': CallKind.ClosedSize,
  'strategy.closedtrades.entry_bar_index': CallKind.ClosedEntryBarIndex,
  'strategy.closedtrades.exit_bar_index': CallKind.ClosedExitBarIndex,
  'strategy.closedtrades.entry_time': CallKind.ClosedEntryTime,
  'strategy.closedtrades.exit_time': CallKind.ClosedExitTime,
  'strategy.closedtrades.commission': CallKind.ClosedCommission,
  'strategy.entry': CallKind.StrategyEntry,
  'strategy.order': CallKind.StrategyEntry,
  'strategy.exit': CallKind.StrategyExit,
  'strategy.close': CallKind.StrategyClose,
  'strategy.close_all': CallKind.StrategyClose,
};

function resolveCallKind(path: string): CallKind {
  const direct = CALL_KIND_MAP[path];
  if (direct !== undefined) return direct;
  if (path.startsWith('input')) return CallKind.InputGeneric;
  if (
    path.startsWith('box.') ||
    path.startsWith('line.') ||
    path.startsWith('label.') ||
    path.startsWith('table.') ||
    path.startsWith('log.') ||
    path.startsWith('runtime.')
  ) {
    return CallKind.Noop;
  }
  return CallKind.UserOrUnknown;
}

type ExprNode =
  | { kind: 'literal'; value: number | boolean | string | null }
  | { kind: 'ident'; name: string; slot?: number; builtinId?: number }
  | { kind: 'member'; object: ExprNode; prop: string; path: string; memberKind?: MemberKind }
  | { kind: 'index'; target: ExprNode; index: ExprNode }
  | { kind: 'unary'; op: string; arg: ExprNode }
  | { kind: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { kind: 'ternary'; cond: ExprNode; thenExpr: ExprNode; elseExpr: ExprNode }
  | { kind: 'array'; items: ExprNode[] }
  | {
      kind: 'call';
      id: number;
      callee: ExprNode;
      calleePath: string;
      callKind?: CallKind;
      args: ArgSpec[];
      posArgs: ExprNode[];
      kwArgs: Record<string, ExprNode>;
    }
  | {
      kind: 'if_expr';
      branches: Array<{ cond: ExprNode | null; body: StmtNode[] }>;
    };

function getCalleePath(node: ExprNode): string {
  if (node.kind === 'ident') return node.name;
  if (node.kind === 'member') return node.path;
  return '';
}

let nextCallNodeId = 1;

class ExprParser {
  private tokens: Token[];
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  consume(): Token | undefined {
    return this.tokens[this.pos++];
  }

  parse(): ExprNode {
    return this.parseTernary();
  }

  private parseTernary(): ExprNode {
    const cond = this.parseOr();
    if (this.peek()?.type === 'question') {
      this.consume();
      const thenExpr = this.parseTernary();
      if (this.peek()?.type === 'colon') {
        this.consume();
      }
      const elseExpr = this.parseTernary();
      return { kind: 'ternary', cond, thenExpr, elseExpr };
    }
    return cond;
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.peek()?.type === 'op' && this.peek()?.value === 'or') {
      this.consume();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'or', left, right };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseEquality();
    while (this.peek()?.type === 'op' && this.peek()?.value === 'and') {
      this.consume();
      const right = this.parseEquality();
      left = { kind: 'binary', op: 'and', left, right };
    }
    return left;
  }

  private parseEquality(): ExprNode {
    let left = this.parseComparison();
    while (
      this.peek()?.type === 'op' &&
      (this.peek()?.value === '==' || this.peek()?.value === '!=')
    ) {
      const op = this.consume()!.value;
      const right = this.parseComparison();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (
      this.peek()?.type === 'op' &&
      ['<', '<=', '>', '>='].includes(this.peek()!.value)
    ) {
      const op = this.consume()!.value;
      const right = this.parseAdditive();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (
      this.peek()?.type === 'op' &&
      (this.peek()?.value === '+' || this.peek()?.value === '-')
    ) {
      const op = this.consume()!.value;
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while (
      this.peek()?.type === 'op' &&
      ['*', '/', '%'].includes(this.peek()!.value)
    ) {
      const op = this.consume()!.value;
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const tok = this.peek();
    if (tok?.type === 'op' && (tok.value === '-' || tok.value === '+' || tok.value === 'not')) {
      this.consume();
      return { kind: 'unary', op: tok.value, arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): ExprNode {
    let node = this.parsePrimary();
    while (true) {
      const next = this.peek();
      if (next?.type === 'dot') {
        this.consume();
        const propTok = this.consume();
        const prop = propTok?.value ?? '';
        const basePath = getCalleePath(node);
        node = {
          kind: 'member',
          object: node,
          prop,
          path: basePath ? `${basePath}.${prop}` : prop,
        };
      } else if (next?.type === 'lparen') {
        this.consume();
        const args: ArgSpec[] = [];
        const posArgs: ExprNode[] = [];
        const kwArgs: Record<string, ExprNode> = Object.create(null);

        while (this.peek() && this.peek()!.type !== 'rparen') {
          if (this.peek()?.type === 'ident' && this.peek(1)?.type === 'assign') {
            const name = this.consume()!.value;
            this.consume(); // =
            const expr = this.parseTernary();
            args.push({ name, expr });
            kwArgs[name] = expr;
          } else {
            const expr = this.parseTernary();
            args.push({ expr });
            posArgs.push(expr);
          }
          if (this.peek()?.type === 'comma') {
            this.consume();
          } else {
            break;
          }
        }
        if (this.peek()?.type === 'rparen') {
          this.consume();
        } else {
          throw new Error('Missing closing ")" in call');
        }
        node = {
          kind: 'call',
          id: nextCallNodeId++,
          callee: node,
          calleePath: getCalleePath(node),
          args,
          posArgs,
          kwArgs,
        };
      } else if (next?.type === 'lbracket') {
        this.consume();
        const index = this.parseTernary();
        if (this.peek()?.type === 'rbracket') {
          this.consume();
        } else {
          throw new Error('Missing closing "]"');
        }
        node = { kind: 'index', target: node, index };
      } else {
        break;
      }
    }
    return node;
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (!tok) {
      throw new Error('Unexpected end of expression');
    }

    if (tok.type === 'number') {
      this.consume();
      return { kind: 'literal', value: Number(tok.value) };
    }
    if (tok.type === 'string') {
      this.consume();
      return { kind: 'literal', value: tok.value };
    }
    if (tok.type === 'ident') {
      this.consume();
      if (tok.value === 'true') return { kind: 'literal', value: true };
      if (tok.value === 'false') return { kind: 'literal', value: false };
      if (tok.value === 'na') return { kind: 'literal', value: null };
      return { kind: 'ident', name: tok.value };
    }
    if (tok.type === 'lparen') {
      this.consume();
      const expr = this.parseTernary();
      if (this.peek()?.type === 'rparen') {
        this.consume();
      } else {
        throw new Error('Missing closing ")"');
      }
      return expr;
    }
    if (tok.type === 'lbracket') {
      this.consume();
      const items: ExprNode[] = [];
      while (this.peek() && this.peek()!.type !== 'rbracket') {
        items.push(this.parseTernary());
        if (this.peek()?.type === 'comma') this.consume();
        else break;
      }
      if (this.peek()?.type === 'rbracket') {
        this.consume();
      } else {
        throw new Error('Missing closing "]"');
      }
      return { kind: 'array', items };
    }
    this.consume();
    return { kind: 'literal', value: null };
  }
}

function parseExpr(src: string): ExprNode {
  return new ExprParser(tokenizeExpr(src)).parse();
}

// =============================================================================
// LINE PREPROCESSOR & STATEMENT PARSER
// =============================================================================

interface LogicalLine {
  lineNumber: number;
  indent: number;
  text: string;
}

/**
 * Strips both `//` single-line comments and `/* ... * /` block comments while
 * preserving line counts (replacing newline chars inside block comments) and string literals.
 */
function stripAllComments(code: string): string {
  const out: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let inBlock = false;
  let inLine = false;
  const normalized = code.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        i++;
      } else if (ch === '\n') {
        out.push('\n');
      }
      continue;
    }

    if (inLine) {
      if (ch === '\n') {
        inLine = false;
        out.push('\n');
      }
      continue;
    }

    if ((inSingle || inDouble) && ch === '\\' && i + 1 < normalized.length) {
      out.push(ch, next);
      i++;
      continue;
    }

    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      out.push(ch);
      continue;
    }

    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out.push(ch);
      continue;
    }

    if (!inSingle && !inDouble) {
      if (ch === '/' && next === '*') {
        inBlock = true;
        i++;
        continue;
      }
      if (ch === '/' && next === '/') {
        inLine = true;
        i++;
        continue;
      }
    }

    out.push(ch);
  }

  return out.join('');
}

function endsWithContinuationOp(text: string): boolean {
  const t = text.trimEnd();
  if (!t) return false;
  if (/[+\-*/%?:,=(]$/.test(t)) return true;
  if (/(?:==|!=|<=|>=|:=|\band|\bor)$/.test(t)) {
    // Make sure `and` / `or` is a whole word
    if (t.endsWith('and') || t.endsWith('or')) {
      const len = t.endsWith('and') ? 3 : 2;
      const before = t[t.length - len - 1];
      return !before || !/[a-zA-Z0-9_]/.test(before);
    }
    return true;
  }
  return false;
}

function startsWithContinuationOp(trimmed: string): boolean {
  if (/^[?:.,\])]/.test(trimmed)) return true;
  if (/^(?:and|or)(?:\s|$|\()/.test(trimmed)) return true;
  return false;
}

function preprocessLines(code: string): LogicalLine[] {
  const cleanCode = stripAllComments(code);
  const rawLines = cleanCode.split('\n');
  const logical: LogicalLine[] = [];

  let buffer = '';
  let bufferStartLine = 0;
  let bufferIndent = 0;
  let parenDepth = 0;

  const countParens = (s: string): number => {
    let delta = 0;
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\' && (inSingle || inDouble)) {
        i++;
        continue;
      }
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(' || ch === '[') delta++;
        else if (ch === ')' || ch === ']') delta--;
      }
    }
    return delta;
  };

  for (let idx = 0; idx < rawLines.length; idx++) {
    const expanded = rawLines[idx].replace(/\t/g, '    ');
    const trimmedRight = expanded.replace(/\s+$/, '');
    const trimmed = trimmedRight.trim();

    if (!trimmed) continue;

    const indent = trimmedRight.length - trimmedRight.trimStart().length;

    if (parenDepth > 0 || (buffer && (endsWithContinuationOp(buffer) || (indent > bufferIndent && startsWithContinuationOp(trimmed))))) {
      buffer += ' ' + trimmed;
      parenDepth = Math.max(0, parenDepth + countParens(trimmed));
      if (parenDepth === 0 && !endsWithContinuationOp(buffer)) {
        // Peek ahead: if next non-empty line continues with ? : and or, keep buffering
        let nextLineIdx = idx + 1;
        while (nextLineIdx < rawLines.length && !rawLines[nextLineIdx].trim()) nextLineIdx++;
        if (nextLineIdx < rawLines.length) {
          const nextExp = rawLines[nextLineIdx].replace(/\t/g, '    ');
          const nextTrim = nextExp.trim();
          const nextIndent = nextExp.length - nextExp.trimStart().length;
          if (nextIndent > bufferIndent && startsWithContinuationOp(nextTrim)) {
            continue;
          }
        }
        logical.push({ lineNumber: bufferStartLine, indent: bufferIndent, text: buffer });
        buffer = '';
      }
      continue;
    }

    const delta = countParens(trimmed);
    let nextContinues = false;
    if (delta <= 0 && !endsWithContinuationOp(trimmed)) {
      let nextLineIdx = idx + 1;
      while (nextLineIdx < rawLines.length && !rawLines[nextLineIdx].trim()) nextLineIdx++;
      if (nextLineIdx < rawLines.length) {
        const nextExp = rawLines[nextLineIdx].replace(/\t/g, '    ');
        const nextTrim = nextExp.trim();
        const nextIndent = nextExp.length - nextExp.trimStart().length;
        if (nextIndent > indent && startsWithContinuationOp(nextTrim)) {
          nextContinues = true;
        }
      }
    }

    if (delta > 0 || endsWithContinuationOp(trimmed) || nextContinues) {
      buffer = trimmed;
      bufferStartLine = idx + 1;
      bufferIndent = indent;
      parenDepth = Math.max(0, delta);
    } else {
      logical.push({ lineNumber: idx + 1, indent, text: trimmed });
    }
  }

  if (buffer) {
    logical.push({ lineNumber: bufferStartLine, indent: bufferIndent, text: buffer });
  }

  return logical;
}

interface FuncParam {
  name: string;
  defaultExpr?: ExprNode;
}

type StmtNode =
  | { kind: 'var_decl'; name: string; slot?: number; expr: ExprNode; isVar: boolean; line: number }
  | { kind: 'tuple_decl'; names: string[]; slots?: number[]; expr: ExprNode; line: number }
  | { kind: 'assign'; name: string; slot?: number; expr: ExprNode; isReassign: boolean; line: number }
  | { kind: 'func_def'; name: string; params: FuncParam[]; body: StmtNode[]; line: number }
  | {
      kind: 'if';
      branches: Array<{ cond: ExprNode | null; body: StmtNode[] }>;
      line: number;
    }
  | {
      kind: 'for';
      varName: string;
      startExpr: ExprNode;
      endExpr: ExprNode;
      stepExpr: ExprNode | null;
      body: StmtNode[];
      line: number;
    }
  | {
      kind: 'switch';
      subject: ExprNode | null;
      cases: Array<{ matchExpr: ExprNode | null; body: StmtNode[] }>;
      line: number;
    }
  | { kind: 'break'; line: number }
  | { kind: 'continue'; line: number }
  | { kind: 'expr'; expr: ExprNode; line: number };

function splitTopLevelAssignment(
  text: string
): { lhs: string; op: '=' | ':='; rhs: string } | null {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && (inSingle || inDouble)) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (depth === 0) {
        if (text.slice(i, i + 2) === ':=') {
          return {
            lhs: text.slice(0, i).trim(),
            op: ':=',
            rhs: text.slice(i + 2).trim(),
          };
        }
        if (
          ch === '=' &&
          text[i - 1] !== '!' &&
          text[i - 1] !== '<' &&
          text[i - 1] !== '>' &&
          text[i - 1] !== '=' &&
          text[i + 1] !== '=' &&
          text[i + 1] !== '>'
        ) {
          return {
            lhs: text.slice(0, i).trim(),
            op: '=',
            rhs: text.slice(i + 1).trim(),
          };
        }
      }
    }
  }
  return null;
}

function splitTopLevelArrow(text: string): { lhs: string; rhs: string } | null {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && (inSingle || inDouble)) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (depth === 0 && text.slice(i, i + 2) === '=>') {
        return {
          lhs: text.slice(0, i).trim(),
          rhs: text.slice(i + 2).trim(),
        };
      }
    }
  }
  return null;
}

function splitParams(raw: string): FuncParam[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (ch === ',' && depth === 0) {
        parts.push(raw.slice(start, i));
        start = i + 1;
      }
    }
  }
  parts.push(raw.slice(start));

  const params: FuncParam[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    let declPart = trimmed;
    let defaultExpr: ExprNode | undefined;
    if (eqIdx !== -1) {
      declPart = trimmed.slice(0, eqIdx).trim();
      const defRaw = trimmed.slice(eqIdx + 1).trim();
      if (defRaw) defaultExpr = parseExpr(defRaw);
    }
    const words = declPart.split(/\s+/);
    const name = words[words.length - 1];
    if (name) params.push({ name, defaultExpr });
  }
  return params;
}

function parseIfChain(
  lines: LogicalLine[],
  startIdx: number,
  baseIndent: number,
  firstCondText: string,
  diagnostics: ParseDiagnostic[]
): { branches: Array<{ cond: ExprNode | null; body: StmtNode[] }>; nextIdx: number } {
  const branches: Array<{ cond: ExprNode | null; body: StmtNode[] }> = [];
  const firstChildIndent = lines[startIdx + 1]?.indent ?? baseIndent + 4;
  const firstSub = parseBlock(
    lines,
    startIdx + 1,
    Math.max(baseIndent + 1, firstChildIndent),
    diagnostics
  );
  branches.push({ cond: parseExpr(firstCondText), body: firstSub.stmts });
  let i = firstSub.nextIdx;

  while (i < lines.length && lines[i].indent === baseIndent) {
    const nextText = lines[i].text;
    if (nextText.startsWith('else if ') || nextText.startsWith('else if(')) {
      const elifCond = nextText.slice(7).trim();
      const cIndent = lines[i + 1]?.indent ?? baseIndent + 4;
      const sub = parseBlock(lines, i + 1, Math.max(baseIndent + 1, cIndent), diagnostics);
      branches.push({ cond: parseExpr(elifCond), body: sub.stmts });
      i = sub.nextIdx;
    } else if (nextText === 'else' || nextText.startsWith('else ')) {
      const cIndent = lines[i + 1]?.indent ?? baseIndent + 4;
      const sub = parseBlock(lines, i + 1, Math.max(baseIndent + 1, cIndent), diagnostics);
      branches.push({ cond: null, body: sub.stmts });
      i = sub.nextIdx;
      break;
    } else {
      break;
    }
  }

  return { branches, nextIdx: i };
}

function parseBlock(
  lines: LogicalLine[],
  startIdx: number,
  minIndent: number,
  diagnostics: ParseDiagnostic[]
): { stmts: StmtNode[]; nextIdx: number } {
  const stmts: StmtNode[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (line.indent < minIndent) break;

    const text = line.text;

    if (text === 'break') {
      stmts.push({ kind: 'break', line: line.lineNumber });
      i++;
      continue;
    }
    if (text === 'continue') {
      stmts.push({ kind: 'continue', line: line.lineNumber });
      i++;
      continue;
    }

    // Ignore type / method / import declarations gracefully
    if (text.startsWith('import ') || text.startsWith('type ') || text.startsWith('export ')) {
      i++;
      continue;
    }

    // Function definition: name(a, b) => ...
    const arrow = splitTopLevelArrow(text);
    if (arrow && /^(?:method\s+)?[a-zA-Z_][a-zA-Z0-9_]*\s*\(/.test(arrow.lhs)) {
      const cleanLhs = arrow.lhs.replace(/^method\s+/, '');
      const fnMatch = cleanLhs.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\((.*)\)$/);
      if (fnMatch) {
        const name = fnMatch[1];
        const params = splitParams(fnMatch[2]);
        if (arrow.rhs.length > 0) {
          stmts.push({
            kind: 'func_def',
            name,
            params,
            body: [{ kind: 'expr', expr: parseExpr(arrow.rhs), line: line.lineNumber }],
            line: line.lineNumber,
          });
          i++;
        } else {
          const childIndent = lines[i + 1]?.indent ?? line.indent + 4;
          const sub = parseBlock(lines, i + 1, Math.max(line.indent + 1, childIndent), diagnostics);
          stmts.push({
            kind: 'func_def',
            name,
            params,
            body: sub.stmts,
            line: line.lineNumber,
          });
          i = sub.nextIdx;
        }
        continue;
      }
    }

    // for i = start to end [by step]
    const forMatch = text.match(/^for\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+?)\s+to\s+(.+?)(?:\s+by\s+(.+))?$/);
    if (forMatch) {
      const childIndent = lines[i + 1]?.indent ?? line.indent + 4;
      const sub = parseBlock(lines, i + 1, Math.max(line.indent + 1, childIndent), diagnostics);
      stmts.push({
        kind: 'for',
        varName: forMatch[1],
        startExpr: parseExpr(forMatch[2]),
        endExpr: parseExpr(forMatch[3]),
        stepExpr: forMatch[4] ? parseExpr(forMatch[4]) : null,
        body: sub.stmts,
        line: line.lineNumber,
      });
      i = sub.nextIdx;
      continue;
    }

    // switch [expr]
    if (text === 'switch' || text.startsWith('switch ')) {
      const subjRaw = text.slice(6).trim();
      const subject = subjRaw ? parseExpr(subjRaw) : null;
      const caseIndent = lines[i + 1]?.indent ?? line.indent + 4;
      const cases: Array<{ matchExpr: ExprNode | null; body: StmtNode[] }> = [];
      let j = i + 1;
      while (j < lines.length && lines[j].indent >= Math.max(line.indent + 1, caseIndent)) {
        const cArrow = splitTopLevelArrow(lines[j].text);
        if (cArrow) {
          const matchExpr = cArrow.lhs ? parseExpr(cArrow.lhs) : null;
          if (cArrow.rhs) {
            cases.push({
              matchExpr,
              body: [{ kind: 'expr', expr: parseExpr(cArrow.rhs), line: lines[j].lineNumber }],
            });
            j++;
          } else {
            const bIndent = lines[j + 1]?.indent ?? lines[j].indent + 4;
            const sub = parseBlock(lines, j + 1, Math.max(lines[j].indent + 1, bIndent), diagnostics);
            cases.push({ matchExpr, body: sub.stmts });
            j = sub.nextIdx;
          }
        } else {
          j++;
        }
      }
      stmts.push({ kind: 'switch', subject, cases, line: line.lineNumber });
      i = j;
      continue;
    }

    // if / else if / else
    if (text.startsWith('if ') || text.startsWith('if(')) {
      const condStr = text.slice(2).trim();
      const chain = parseIfChain(lines, i, line.indent, condStr, diagnostics);
      stmts.push({ kind: 'if', branches: chain.branches, line: line.lineNumber });
      i = chain.nextIdx;
      continue;
    }

    // Assignment or var declaration (including tuple destructuring [a, b, c] = ... and x = if cond ...)
    const assign = splitTopLevelAssignment(text);
    if (assign) {
      let lhs = assign.lhs;
      let isVar = false;
      if (lhs.startsWith('var ')) {
        isVar = true;
        lhs = lhs.slice(4).trim();
      } else if (lhs.startsWith('varip ')) {
        isVar = true;
        lhs = lhs.slice(6).trim();
      }

      // Tuple destructuring: [a, b, c] = ta.macd(...)
      if (lhs.startsWith('[') && lhs.endsWith(']')) {
        const inner = lhs.slice(1, -1);
        const names = inner
          .split(',')
          .map((n) => {
            const w = n.trim().split(/\s+/);
            return w[w.length - 1] ?? '';
          });
        try {
          const expr = parseExpr(assign.rhs);
          stmts.push({ kind: 'tuple_decl', names, expr, line: line.lineNumber });
        } catch (err) {
          diagnostics.push({
            line: line.lineNumber,
            message: `Failed to parse tuple assignment: ${err instanceof Error ? err.message : String(err)}`,
            severity: 'warning',
          });
        }
        i++;
        continue;
      }

      const parts = lhs.split(/\s+/);
      const varName = parts[parts.length - 1];

      // Handle `x = if cond \n a \n else \n b`
      if (assign.rhs.startsWith('if ') || assign.rhs.startsWith('if(')) {
        const condStr = assign.rhs.slice(2).trim();
        const chain = parseIfChain(lines, i, line.indent, condStr, diagnostics);
        const expr: ExprNode = { kind: 'if_expr', branches: chain.branches };
        if (assign.op === ':=') {
          stmts.push({ kind: 'assign', name: varName, expr, isReassign: true, line: line.lineNumber });
        } else {
          stmts.push({ kind: 'var_decl', name: varName, expr, isVar, line: line.lineNumber });
        }
        i = chain.nextIdx;
        continue;
      }

      try {
        const expr = parseExpr(assign.rhs);
        if (assign.op === ':=') {
          stmts.push({ kind: 'assign', name: varName, expr, isReassign: true, line: line.lineNumber });
        } else {
          stmts.push({ kind: 'var_decl', name: varName, expr, isVar, line: line.lineNumber });
        }
      } catch (err) {
        diagnostics.push({
          line: line.lineNumber,
          message: `Failed to parse assignment "${varName}": ${err instanceof Error ? err.message : String(err)}`,
          severity: 'warning',
        });
      }
      i++;
      continue;
    }

    // Bare expression statement
    try {
      stmts.push({ kind: 'expr', expr: parseExpr(text), line: line.lineNumber });
    } catch (err) {
      diagnostics.push({
        line: line.lineNumber,
        message: `Failed to parse expression: ${err instanceof Error ? err.message : String(err)}`,
        severity: 'warning',
      });
    }
    i++;
  }

  return { stmts, nextIdx: i };
}

// =============================================================================
// METADATA & INPUT EXTRACTOR
// =============================================================================

function evalConstLiteral(node: ExprNode, constScope: Map<string, unknown>): unknown {
  switch (node.kind) {
    case 'literal':
      return node.value;
    case 'ident':
      return constScope.has(node.name) ? constScope.get(node.name) : node.name;
    case 'unary': {
      const v = evalConstLiteral(node.arg, constScope);
      if (node.op === '-' && typeof v === 'number') return -v;
      if (node.op === 'not') return !v;
      return v;
    }
    case 'array':
      return node.items.map((item) => evalConstLiteral(item, constScope));
    case 'member':
      return node.path;
    default:
      return undefined;
  }
}

function readNodeArg(node: Extract<ExprNode, { kind: 'call' }>, posIdx: number | undefined, kwName?: string): ExprNode | undefined {
  if (kwName && node.kwArgs[kwName] !== undefined) {
    return node.kwArgs[kwName];
  }
  if (posIdx !== undefined) {
    return node.posArgs[posIdx];
  }
  return undefined;
}

function extractStrategyAndInputs(
  stmts: StmtNode[],
  overrides: InputOverrides
): {
  strategyTitle: string;
  shortTitle: string;
  overlay: boolean;
  initialCapital: number;
  commissionPercent: number;
  defaultQtyType: 'percent_of_equity' | 'cash' | 'fixed';
  defaultQtyValue: number;
  inputs: PineInputDef[];
  sourceInputVars: Map<string, string>;
} {
  let strategyTitle = 'Custom Pine Strategy';
  let shortTitle = 'Strategy';
  let overlay = true;
  let initialCapital = 1000;
  let commissionPercent = 0;
  let defaultQtyType: 'percent_of_equity' | 'cash' | 'fixed' = 'percent_of_equity';
  let defaultQtyValue = 10;
  const inputs: PineInputDef[] = [];
  const constScope = new Map<string, unknown>();
  const sourceInputVars = new Map<string, string>();

  const inputTypeMap: Record<string, PineInputType> = {
    'input.int': 'int',
    'input.float': 'float',
    'input.bool': 'bool',
    'input.string': 'string',
    'input.source': 'string',
    'input.timeframe': 'string',
    'input.session': 'string',
    'input.color': 'string',
    'input.price': 'float',
    input: 'float',
  };

  for (const stmt of stmts) {
    if (stmt.kind === 'var_decl' && stmt.expr.kind === 'literal') {
      constScope.set(stmt.name, stmt.expr.value);
    }

    if (stmt.kind === 'expr' && stmt.expr.kind === 'call') {
      const path = stmt.expr.calleePath;
      if (path === 'strategy' || path === 'indicator' || path === 'study') {
        const titleExpr = readNodeArg(stmt.expr, 0, 'title');
        const shortExpr = readNodeArg(stmt.expr, 1, 'shorttitle');
        const overlayExpr = readNodeArg(stmt.expr, 2, 'overlay');
        const capExpr = stmt.expr.kwArgs['initial_capital'];
        const commExpr = stmt.expr.kwArgs['commission_value'];
        const qtyTypeExpr = stmt.expr.kwArgs['default_qty_type'];
        const qtyValExpr = stmt.expr.kwArgs['default_qty_value'];

        const tVal = titleExpr ? evalConstLiteral(titleExpr, constScope) : undefined;
        const sVal = shortExpr ? evalConstLiteral(shortExpr, constScope) : undefined;
        const oVal = overlayExpr ? evalConstLiteral(overlayExpr, constScope) : undefined;
        const cVal = capExpr ? evalConstLiteral(capExpr, constScope) : undefined;
        const cmVal = commExpr ? evalConstLiteral(commExpr, constScope) : undefined;
        const qtVal = qtyTypeExpr ? evalConstLiteral(qtyTypeExpr, constScope) : undefined;
        const qvVal = qtyValExpr ? evalConstLiteral(qtyValExpr, constScope) : undefined;

        if (typeof tVal === 'string') strategyTitle = tVal;
        if (typeof sVal === 'string') shortTitle = sVal;
        if (typeof oVal === 'boolean') overlay = oVal;
        if (typeof cVal === 'number' && Number.isFinite(cVal)) initialCapital = cVal;
        if (typeof cmVal === 'number' && Number.isFinite(cmVal)) commissionPercent = cmVal;
        if (typeof qtVal === 'string') {
          if (qtVal === 'strategy.cash' || qtVal === 'cash') defaultQtyType = 'cash';
          else if (qtVal === 'strategy.fixed' || qtVal === 'fixed') defaultQtyType = 'fixed';
          else if (qtVal === 'strategy.percent_of_equity' || qtVal === 'percent_of_equity') defaultQtyType = 'percent_of_equity';
        }
        if (typeof qvVal === 'number' && Number.isFinite(qvVal) && qvVal > 0) defaultQtyValue = qvVal;
      }
    }

    if (stmt.kind === 'var_decl' && stmt.expr.kind === 'call') {
      const path = stmt.expr.calleePath;
      if (path.startsWith('input')) {
        const pType = inputTypeMap[path];
        if (!pType) continue;

        const defExpr = readNodeArg(stmt.expr, 0, 'defval');
        const titleExpr = readNodeArg(stmt.expr, 1, 'title');
        const groupExpr = stmt.expr.kwArgs['group'];
        const minExpr = stmt.expr.kwArgs['minval'];
        const maxExpr = stmt.expr.kwArgs['maxval'];
        const stepExpr = stmt.expr.kwArgs['step'];
        const optExpr = stmt.expr.kwArgs['options'];
        const tipExpr = stmt.expr.kwArgs['tooltip'];

        let defVal = defExpr ? evalConstLiteral(defExpr, constScope) : 0;
        if (path === 'input.source') {
          const srcName = defExpr?.kind === 'ident' ? defExpr.name : 'close';
          defVal = srcName;
          const activeSrc = String(overrides[stmt.name] ?? srcName);
          sourceInputVars.set(stmt.name, activeSrc);
        }

        const titleVal = titleExpr ? evalConstLiteral(titleExpr, constScope) : stmt.name;
        const groupVal = groupExpr ? evalConstLiteral(groupExpr, constScope) : undefined;
        const minVal = minExpr ? evalConstLiteral(minExpr, constScope) : undefined;
        const maxVal = maxExpr ? evalConstLiteral(maxExpr, constScope) : undefined;
        const stepVal = stepExpr ? evalConstLiteral(stepExpr, constScope) : undefined;
        const optVal = optExpr ? evalConstLiteral(optExpr, constScope) : undefined;
        const tipVal = tipExpr ? evalConstLiteral(tipExpr, constScope) : undefined;

        const inferredType: PineInputType =
          path === 'input'
            ? typeof defVal === 'boolean'
              ? 'bool'
              : typeof defVal === 'string'
                ? 'string'
                : Number.isInteger(defVal)
                  ? 'int'
                  : 'float'
            : pType;

        const cleanTitle =
          typeof titleVal === 'string' && titleVal.trim().length > 0
            ? titleVal.trim()
            : stmt.name;

        const normalizedDefault =
          defVal !== undefined && defVal !== null
            ? (defVal as number | boolean | string)
            : inferredType === 'bool'
              ? false
              : inferredType === 'string'
                ? ''
                : 0;

        const options =
          path === 'input.source'
            ? ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4']
            : Array.isArray(optVal)
              ? (optVal as Array<string | number>)
              : undefined;

        inputs.push({
          id: stmt.name,
          name: stmt.name,
          type: inferredType,
          defaultValue: normalizedDefault,
          title: cleanTitle,
          group: typeof groupVal === 'string' ? groupVal : undefined,
          minval: typeof minVal === 'number' ? minVal : undefined,
          maxval: typeof maxVal === 'number' ? maxVal : undefined,
          step: typeof stepVal === 'number' ? stepVal : undefined,
          options,
          tooltip: typeof tipVal === 'string' ? tipVal : undefined,
        });

        const activeVal = overrides[stmt.name] ?? normalizedDefault;
        constScope.set(stmt.name, activeVal);
      }
    }
  }

  return {
    strategyTitle,
    shortTitle,
    overlay,
    initialCapital,
    commissionPercent,
    defaultQtyType,
    defaultQtyValue,
    inputs,
    sourceInputVars,
  };
}

// =============================================================================
// AST STATIC ANALYSIS (IDENTIFY LOOKBACK VARIABLES FOR ZERO-OVERHEAD SLOTS)
// =============================================================================

function collectLookbackTargets(stmts: StmtNode[]): Set<string> {
  const lookbackVars = new Set<string>();

  const scanExpr = (node: ExprNode) => {
    switch (node.kind) {
      case 'index':
        if (node.target.kind === 'ident') {
          lookbackVars.add(node.target.name);
        } else if (node.target.kind === 'member') {
          lookbackVars.add(node.target.path);
        }
        scanExpr(node.target);
        scanExpr(node.index);
        break;
      case 'unary':
        scanExpr(node.arg);
        break;
      case 'binary':
        scanExpr(node.left);
        scanExpr(node.right);
        break;
      case 'ternary':
        scanExpr(node.cond);
        scanExpr(node.thenExpr);
        scanExpr(node.elseExpr);
        break;
      case 'array':
        for (const it of node.items) scanExpr(it);
        break;
      case 'member':
        scanExpr(node.object);
        break;
      case 'call':
        if (
          node.calleePath === 'ta.crossover' ||
          node.calleePath === 'ta.crossunder' ||
          node.calleePath === 'ta.cross' ||
          node.calleePath === 'ta.rising' ||
          node.calleePath === 'ta.falling'
        ) {
          for (const a of node.args) {
            if (a.expr.kind === 'ident') lookbackVars.add(a.expr.name);
            else if (a.expr.kind === 'member') lookbackVars.add(a.expr.path);
          }
        }
        for (const a of node.args) scanExpr(a.expr);
        break;
      case 'if_expr':
        for (const br of node.branches) {
          if (br.cond) scanExpr(br.cond);
          scanStmts(br.body);
        }
        break;
    }
  };

  const scanStmts = (list: StmtNode[]) => {
    for (const s of list) {
      switch (s.kind) {
        case 'var_decl':
        case 'tuple_decl':
        case 'assign':
        case 'expr':
          scanExpr(s.expr);
          break;
        case 'func_def':
          scanStmts(s.body);
          break;
        case 'if':
          for (const br of s.branches) {
            if (br.cond) scanExpr(br.cond);
            scanStmts(br.body);
          }
          break;
        case 'for':
          scanExpr(s.startExpr);
          scanExpr(s.endExpr);
          if (s.stepExpr) scanExpr(s.stepExpr);
          scanStmts(s.body);
          break;
        case 'switch':
          if (s.subject) scanExpr(s.subject);
          for (const c of s.cases) {
            if (c.matchExpr) scanExpr(c.matchExpr);
            scanStmts(c.body);
          }
          break;
      }
    }
  };

  scanStmts(stmts);
  return lookbackVars;
}

// =============================================================================
// INCREMENTAL TA STATE FOR DERIVED EXPRESSIONS
// =============================================================================

interface IncrementalTaState {
  kind: string;
  len: number;
  // EMA / RMA
  val: number;
  seedSum: number;
  seedCount: number;
  // Ring buffer for SMA/Highest/Lowest/Stdev/Change/RSI
  ring?: Float64Array;
  ringPos: number;
  ringCount: number;
  ringSum: number;
  // RSI helper
  prevInput: number;
  gainVal: number;
  gainSeedSum: number;
  gainSeedCount: number;
  lossVal: number;
  lossSeedSum: number;
  lossSeedCount: number;
  // barssince / valuewhen
  sinceCount: number;
  matchedVals?: number[];
}

function createIncState(kind: string, len: number): IncrementalTaState {
  const needRing =
    kind === 'ta.sma' ||
    kind === 'ta.highest' ||
    kind === 'ta.lowest' ||
    kind === 'ta.stdev' ||
    kind === 'ta.change' ||
    kind === 'ta.mom' ||
    kind === 'ta.roc' ||
    kind === 'math.sum';
  const bufLen = kind === 'ta.change' || kind === 'ta.mom' || kind === 'ta.roc' ? len + 1 : len;
  return {
    kind,
    len,
    val: NaN,
    seedSum: 0,
    seedCount: 0,
    ring: needRing ? new Float64Array(bufLen).fill(NaN) : undefined,
    ringPos: 0,
    ringCount: 0,
    ringSum: 0,
    prevInput: NaN,
    gainVal: NaN,
    gainSeedSum: 0,
    gainSeedCount: 0,
    lossVal: NaN,
    lossSeedSum: 0,
    lossSeedCount: 0,
    sinceCount: NaN,
  };
}

function stepIncrementalTa(st: IncrementalTaState, inputVal: number): number {
  const len = st.len;
  switch (st.kind) {
    case 'ta.ema':
    case 'ta.rma': {
      if (!Number.isFinite(inputVal)) return st.val;
      const alpha = st.kind === 'ta.ema' ? 2 / (len + 1) : 1 / len;
      if (Number.isNaN(st.val)) {
        st.seedSum += inputVal;
        st.seedCount++;
        if (st.seedCount === len) {
          st.val = st.seedSum / len;
        }
      } else {
        st.val = alpha * inputVal + (1 - alpha) * st.val;
      }
      return st.val;
    }

    case 'ta.sma':
    case 'math.sum': {
      const ring = st.ring!;
      const old = st.ringCount >= len ? ring[st.ringPos] : NaN;
      if (Number.isFinite(old)) {
        st.ringSum -= old;
        st.seedCount--;
      }
      ring[st.ringPos] = inputVal;
      if (Number.isFinite(inputVal)) {
        st.ringSum += inputVal;
        st.seedCount++;
      }
      st.ringPos = (st.ringPos + 1) % len;
      if (st.ringCount < len) st.ringCount++;
      if (st.ringCount === len && st.seedCount === len) {
        return st.kind === 'math.sum' ? st.ringSum : st.ringSum / len;
      }
      return NaN;
    }

    case 'ta.highest':
    case 'ta.lowest': {
      const ring = st.ring!;
      ring[st.ringPos] = inputVal;
      st.ringPos = (st.ringPos + 1) % len;
      if (st.ringCount < len) st.ringCount++;
      if (st.ringCount < len) return NaN;
      let best = st.kind === 'ta.highest' ? -Infinity : Infinity;
      for (let i = 0; i < len; i++) {
        const v = ring[i];
        if (!Number.isFinite(v)) return NaN;
        if (st.kind === 'ta.highest' ? v > best : v < best) best = v;
      }
      return best;
    }

    case 'ta.stdev': {
      const ring = st.ring!;
      const old = st.ringCount >= len ? ring[st.ringPos] : NaN;
      if (Number.isFinite(old)) {
        st.ringSum -= old;
        st.seedCount--;
      }
      ring[st.ringPos] = inputVal;
      if (Number.isFinite(inputVal)) {
        st.ringSum += inputVal;
        st.seedCount++;
      }
      st.ringPos = (st.ringPos + 1) % len;
      if (st.ringCount < len) st.ringCount++;
      if (st.ringCount < len || st.seedCount < len) return NaN;
      const mean = st.ringSum / len;
      let sumSq = 0;
      for (let i = 0; i < len; i++) {
        const d = ring[i] - mean;
        sumSq += d * d;
      }
      return Math.sqrt(sumSq / len);
    }

    case 'ta.change':
    case 'ta.mom':
    case 'ta.roc': {
      const ring = st.ring!;
      const cap = ring.length;
      ring[st.ringPos] = inputVal;
      const oldIdx = (st.ringPos + 1) % cap;
      st.ringPos = oldIdx;
      if (st.ringCount < cap) st.ringCount++;
      if (st.ringCount < cap) return NaN;
      const oldVal = ring[oldIdx];
      if (!Number.isFinite(inputVal) || !Number.isFinite(oldVal)) return NaN;
      if (st.kind === 'ta.roc') return oldVal === 0 ? NaN : ((inputVal - oldVal) / oldVal) * 100;
      return inputVal - oldVal;
    }

    case 'ta.rsi': {
      if (Number.isFinite(inputVal) && Number.isFinite(st.prevInput)) {
        const ch = inputVal - st.prevInput;
        const g = ch > 0 ? ch : 0;
        const l = ch < 0 ? -ch : 0;
        const alpha = 1 / len;
        if (Number.isNaN(st.gainVal)) {
          st.gainSeedSum += g;
          st.gainSeedCount++;
          if (st.gainSeedCount === len) st.gainVal = st.gainSeedSum / len;
        } else {
          st.gainVal = alpha * g + (1 - alpha) * st.gainVal;
        }
        if (Number.isNaN(st.lossVal)) {
          st.lossSeedSum += l;
          st.lossSeedCount++;
          if (st.lossSeedCount === len) st.lossVal = st.lossSeedSum / len;
        } else {
          st.lossVal = alpha * l + (1 - alpha) * st.lossVal;
        }
      }
      if (Number.isFinite(inputVal)) st.prevInput = inputVal;
      if (!Number.isFinite(st.gainVal) || !Number.isFinite(st.lossVal)) return NaN;
      if (st.lossVal === 0) return st.gainVal === 0 ? 50 : 100;
      if (st.gainVal === 0) return 0;
      return 100 - 100 / (1 + st.gainVal / st.lossVal);
    }

    default:
      return NaN;
  }
}

// =============================================================================
// RUNTIME BACKTEST ENGINE
// =============================================================================

interface ActivePosition {
  side: 'long' | 'short';
  entryBar: number;
  entryTime: number;
  signalTime: number;
  entryPrice: number;
  qty: number;
  slPrice: number | null;
  tpPrice: number | null;
  entryCommission: number;
  entryId?: string;
}

interface ClosedTradeRecord {
  entryPrice: number;
  exitPrice: number;
  profit: number;
  size: number;
  entryBar: number;
  exitBar: number;
  entryTime: number;
  exitTime: number;
  commission: number;
}

interface PendingExitOrder {
  profitPoints: number | null;
  lossPoints: number | null;
}

const PLOT_COLORS: Record<string, string> = {
  'color.white': '#ffffff',
  'color.blue': '#2962FF',
  'color.teal': '#26a69a',
  'color.green': '#26a69a',
  'color.red': '#ef5350',
  'color.yellow': '#f59e0b',
  'color.orange': '#fb923c',
  'color.gray': '#758696',
  'color.silver': '#d1d4dc',
  'color.aqua': '#26a69a',
  'color.lime': '#26a69a',
  'color.purple': '#a855f7',
  'color.maroon': '#ef5350',
  'color.navy': '#2962FF',
  'color.fuchsia': '#e879f9',
  'color.olive': '#a3e635',
};

const CONTROL_BREAK = Symbol('BREAK');
const CONTROL_CONTINUE = Symbol('CONTINUE');

export interface BacktestOptions {
  overrides?: InputOverrides;
  ignoreDateRange?: boolean;
  /** Optional underlying lower-timeframe candles (e.g. 1s) for exact intrabar SL/TP sequencing */
  baseCandles?: Candle[];
  aggStartSourceIdx?: Int32Array;
  aggEndSourceIdx?: Int32Array;
  /** Optional sparse per-bar low-TF candle slices (fetched on-demand from disk for multi-year files) */
  barBaseCandles?: Map<number, Candle[]>;
  /** Optional collector populated with bar indices needing low-TF slices for SL/TP or exact exit time */
  missingIntrabarBars?: number[];
  /** Optional bar duration in seconds for accurate close timestamp estimation when baseCandles aren't in RAM */
  timeframeSeconds?: number;
}

export function emptyErrorResult(
  dataset: ParsedDataset,
  diagnostics: ParseDiagnostic[],
  strategyTitle = 'Pine Script Error'
): BacktestResult {
  return {
    strategyTitle,
    shortTitle: 'Error',
    overlay: true,
    inputs: [],
    trades: [],
    tradeBoxes: [],
    plots: [],
    hlines: [],
    equityCurve: [],
    metrics: {
      initialCapital: 1000,
      finalEquity: 1000,
      netProfit: 0,
      netProfitPercent: 0,
      grossProfit: 0,
      grossLoss: 0,
      profitFactor: 0,
      totalTrades: 0,
      closedTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: 0,
      longTrades: 0,
      shortTrades: 0,
      longWinningTrades: 0,
      longLosingTrades: 0,
      shortWinningTrades: 0,
      shortLosingTrades: 0,
      longWinRate: 0,
      shortWinRate: 0,
      maxDrawdownAmount: 0,
      maxDrawdownPercent: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      avgWin: 0,
      avgLoss: 0,
      largestWin: 0,
      largestLoss: 0,
      expectancy: 0,
      maxConsecutiveWins: 0,
      maxConsecutiveLosses: 0,
      totalCommission: 0,
      barsInRange: 0,
      totalBars: dataset.candles.length,
    },
    diagnostics,
    showTpSlBoxes: true,
    showLabels: false,
    dateRangeBounds: { startMs: null, endMs: null },
    timeAnalysis: createEmptyTimeAnalysis(),
  };
}

export function runPineBacktest(
  dataset: ParsedDataset,
  pineCode: string,
  options: BacktestOptions = {}
): BacktestResult {
  const diagnostics: ParseDiagnostic[] = [];
  const overrides = options.overrides ?? {};

  let stmts: StmtNode[];
  let meta: ReturnType<typeof extractStrategyAndInputs>;

  try {
    const lines = preprocessLines(pineCode);
    stmts = parseBlock(lines, 0, 0, diagnostics).stmts;
    meta = extractStrategyAndInputs(stmts, overrides);
  } catch (err) {
    diagnostics.push({
      line: 1,
      message: err instanceof Error ? err.message : String(err),
      severity: 'error',
    });
    return emptyErrorResult(dataset, diagnostics);
  }

  try {
    const candles = dataset.candles;
    const n = candles.length;

    // Single-pass OHLCV typed array extraction
    const openArr = new Float64Array(n);
    const highArr = new Float64Array(n);
    const lowArr = new Float64Array(n);
    const closeArr = new Float64Array(n);
    const volArr = new Float64Array(n);
    const hl2Arr = new Float64Array(n);
    const hlc3Arr = new Float64Array(n);
    const ohlc4Arr = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const c = candles[i];
      openArr[i] = c.open;
      highArr[i] = c.high;
      lowArr[i] = c.low;
      closeArr[i] = c.close;
      volArr[i] = c.volume;
      hl2Arr[i] = (c.high + c.low) * 0.5;
      hlc3Arr[i] = (c.high + c.low + c.close) / 3;
      ohlc4Arr[i] = (c.open + c.high + c.low + c.close) * 0.25;
    }

    // Slot-based variable store for O(1) array indexing instead of per-bar Map allocations
    const varSlotIndex = new Map<string, number>();
    const varValues: unknown[] = [];
    const varPersistentFlag: boolean[] = [];
    const lookbackTargets = collectLookbackTargets(stmts);
    const varSeriesBySlot: Array<Float64Array | undefined> = [];
    const nonVarSlots: number[] = [];

    const assignedVarNames = new Set<string>();
    const collectAssignedNames = (list: StmtNode[]) => {
      for (const s of list) {
        if (s.kind === 'assign') {
          assignedVarNames.add(s.name);
        } else if (s.kind === 'if') {
          for (const br of s.branches) collectAssignedNames(br.body);
        } else if (s.kind === 'for') {
          collectAssignedNames(s.body);
        } else if (s.kind === 'switch') {
          for (const c of s.cases) collectAssignedNames(c.body);
        } else if (s.kind === 'func_def') {
          collectAssignedNames(s.body);
        }
      }
    };
    collectAssignedNames(stmts);

    const isConstTopLevelDecl = (s: Extract<StmtNode, { kind: 'var_decl' }>): boolean => {
      if (assignedVarNames.has(s.name)) return false;
      if (
        options.ignoreDateRange &&
        (s.name === 'inDateRange' ||
          s.name === 'in_date_range' ||
          s.name === 'inDateWindow' ||
          s.name === 'in_date_window' ||
          s.name === 'isInDateRange')
      ) {
        return true;
      }
      if (
        s.expr.kind === 'call' &&
        s.expr.calleePath.startsWith('input.') &&
        s.expr.calleePath !== 'input.source'
      ) {
        if (overrides[s.name] !== undefined) return true;
        const defNode = s.expr.kwArgs['defval'] ?? s.expr.posArgs[0];
        return !defNode || defNode.kind === 'literal';
      }
      return false;
    };

    const constOnceFlags: boolean[] = [];

    const getOrAssignSlot = (name: string, isVar: boolean, isConstOnce = false): number => {
      let idx = varSlotIndex.get(name);
      if (idx === undefined) {
        idx = varValues.length;
        varSlotIndex.set(name, idx);
        varValues.push(undefined);
        const persist = isVar || isConstOnce;
        varPersistentFlag.push(persist);
        constOnceFlags.push(isConstOnce);
        if (!persist) nonVarSlots.push(idx);
        if (lookbackTargets.has(name)) {
          varSeriesBySlot[idx] = new Float64Array(n).fill(NaN);
        }
      }
      return idx;
    };

    const userFunctions = new Map<string, { params: FuncParam[]; body: StmtNode[] }>();

    const preRegisterStmts = (list: StmtNode[], isTopLevel = false) => {
      for (const s of list) {
        if (s.kind === 'var_decl') {
          s.slot = getOrAssignSlot(s.name, s.isVar, isTopLevel && isConstTopLevelDecl(s));
        } else if (s.kind === 'tuple_decl') {
          s.slots = s.names.map((nm) => (nm && nm !== '_' ? getOrAssignSlot(nm, false) : -1));
        } else if (s.kind === 'assign') {
          // Top-level or var reassigns may target an existing slot
          const existing = varSlotIndex.get(s.name);
          if (existing !== undefined) s.slot = existing;
        } else if (s.kind === 'func_def') {
          userFunctions.set(s.name, { params: s.params, body: s.body });
        } else if (s.kind === 'if') {
          for (const br of s.branches) preRegisterStmts(br.body, false);
        } else if (s.kind === 'for') {
          getOrAssignSlot(s.varName, false);
          preRegisterStmts(s.body, false);
        } else if (s.kind === 'switch') {
          for (const c of s.cases) preRegisterStmts(c.body, false);
        }
      }
    };
    preRegisterStmts(stmts, true);

    const BUILTIN_IDENT_ID: Record<string, number> = {
      open: 1,
      high: 2,
      low: 3,
      close: 4,
      volume: 5,
      hl2: 6,
      hlc3: 7,
      ohlc4: 8,
      time: 9,
      time_close: 9,
      timenow: 10,
      bar_index: 11,
      last_bar_index: 12,
      year: 13,
      month: 14,
      dayofmonth: 15,
      dayofweek: 16,
      hour: 17,
      minute: 18,
      second: 19,
    };

    let localCallCount = 0;
    const bindAstExpr = (node: ExprNode) => {
      switch (node.kind) {
        case 'ident': {
          const bId = BUILTIN_IDENT_ID[node.name];
          if (bId !== undefined) {
            node.builtinId = bId;
          } else {
            const sl = varSlotIndex.get(node.name);
            if (sl !== undefined) node.slot = sl;
          }
          break;
        }
        case 'member':
          node.memberKind = MEMBER_KIND_MAP[node.path] ?? MemberKind.Other;
          bindAstExpr(node.object);
          break;
        case 'index':
          bindAstExpr(node.target);
          bindAstExpr(node.index);
          break;
        case 'unary':
          bindAstExpr(node.arg);
          break;
        case 'binary':
          bindAstExpr(node.left);
          bindAstExpr(node.right);
          break;
        case 'ternary':
          bindAstExpr(node.cond);
          bindAstExpr(node.thenExpr);
          bindAstExpr(node.elseExpr);
          break;
        case 'array':
          for (const it of node.items) bindAstExpr(it);
          break;
        case 'call':
          node.id = localCallCount++;
          node.callKind = resolveCallKind(node.calleePath);
          bindAstExpr(node.callee);
          for (const a of node.args) bindAstExpr(a.expr);
          break;
        case 'if_expr':
          for (const br of node.branches) {
            if (br.cond) bindAstExpr(br.cond);
            bindAstStmts(br.body);
          }
          break;
      }
    };
    const bindAstStmts = (list: StmtNode[]) => {
      for (const s of list) {
        switch (s.kind) {
          case 'var_decl':
          case 'tuple_decl':
          case 'assign':
            if (s.kind === 'assign' && s.slot === undefined) {
              const sl = varSlotIndex.get(s.name);
              if (sl !== undefined) s.slot = sl;
            }
            bindAstExpr(s.expr);
            break;
          case 'expr':
            bindAstExpr(s.expr);
            break;
          case 'func_def':
            for (const p of s.params) {
              if (p.defaultExpr) bindAstExpr(p.defaultExpr);
            }
            bindAstStmts(s.body);
            break;
          case 'if':
            for (const br of s.branches) {
              if (br.cond) bindAstExpr(br.cond);
              bindAstStmts(br.body);
            }
            break;
          case 'for':
            bindAstExpr(s.startExpr);
            bindAstExpr(s.endExpr);
            if (s.stepExpr) bindAstExpr(s.stepExpr);
            bindAstStmts(s.body);
            break;
          case 'switch':
            if (s.subject) bindAstExpr(s.subject);
            for (const c of s.cases) {
              if (c.matchExpr) bindAstExpr(c.matchExpr);
              bindAstStmts(c.body);
            }
            break;
        }
      }
    };
    bindAstStmts(stmts);

    const trackPosSizeHistory = lookbackTargets.has('strategy.position_size');
    const trackClosedTradesHistory = lookbackTargets.has('strategy.closedtrades');
    const trackEquityHistory = lookbackTargets.has('strategy.equity');
    const posSizeHistory = trackPosSizeHistory ? new Float64Array(n) : null;
    const closedTradesHistory = trackClosedTradesHistory ? new Float64Array(n) : null;
    const equityHistory = trackEquityHistory ? new Float64Array(n) : null;

    const inDateRangeSlot =
      varSlotIndex.get('inDateRange') ??
      varSlotIndex.get('in_date_range') ??
      varSlotIndex.get('inDateWindow') ??
      varSlotIndex.get('in_date_window') ??
      varSlotIndex.get('isInDateRange');

    // Dense array caches indexed by local call node ID (0..localCallCount-1)
    const taBuiltinCache = new Map<string, number[]>();
    const taTupleCache = new Map<string, number[][]>();
    const callFastCacheArr: Array<{ builtinName: string; len: number; series: number[] } | undefined> =
      new Array(localCallCount);
    const incTaStatesArr: Array<IncrementalTaState | undefined> = new Array(localCallCount);
    const tsMemoArr: Array<{ y: number; m: number; d: number; hh: number; mm: number; ms: number } | undefined> =
      new Array(localCallCount);
    const plotArr: Array<PlotSeriesData | undefined> = new Array(localCallCount);

    // Strategy execution state
    let cashEquity = meta.initialCapital;
    let grossProfitAcc = 0;
    let grossLossAcc = 0;
    let winTradesCount = 0;
    let lossTradesCount = 0;

    const execState: {
      activePos: ActivePosition | null;
      pendingExit: PendingExitOrder | null;
    } = {
      activePos: null,
      pendingExit: null,
    };
    const closedTradeRecords: ClosedTradeRecord[] = [];
    const trades: Trade[] = [];
    const tradeBoxes: TradeBox[] = [];

    // Sampled equity & plot curves if huge while computing 100% exact simulation & metrics
    const equityCurve: EquityPoint[] = [];
    const equityStride = n > 12000 ? Math.ceil(n / 8000) : 1;
    const plotStride = n > 120000 ? Math.ceil(n / 200000) : 1;

    const plotMap = new Map<number, PlotSeriesData>();
    const hlineList: HLineDef[] = [];
    const observedTimestamps: number[] = [];

    let peakEquity = meta.initialCapital;
    let maxDrawdownAmount = 0;
    let maxDrawdownPercent = 0;
    let totalCommission = 0;
    let barsInRangeCount = 0;
    const inRangeMask = inDateRangeSlot !== undefined ? new Uint8Array(n) : null;

    const commRate = meta.commissionPercent / 100;

    const toNum = (v: unknown): number => {
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return NaN;
    };

    const toBool = (v: unknown): boolean => {
      if (typeof v === 'boolean') return v;
      if (typeof v === 'number') return !Number.isNaN(v) && v !== 0;
      return Boolean(v);
    };

    const getBuiltinArrayByName = (name: string): ArrayLike<number> | null => {
      switch (name) {
        case 'close':
          return closeArr;
        case 'open':
          return openArr;
        case 'high':
          return highArr;
        case 'low':
          return lowArr;
        case 'volume':
          return volArr;
        case 'hl2':
          return hl2Arr;
        case 'hlc3':
          return hlc3Arr;
        case 'ohlc4':
          return ohlc4Arr;
        default: {
          const mappedSrc = meta.sourceInputVars.get(name);
          if (mappedSrc) return getBuiltinArrayByName(mappedSrc);
          return null;
        }
      }
    };

    const getSeriesArrayForExpr = (expr: ExprNode): ArrayLike<number> | null => {
      if (expr.kind === 'ident') {
        const builtin = getBuiltinArrayByName(expr.name);
        if (builtin) return builtin;
        const slot = expr.slot ?? varSlotIndex.get(expr.name);
        if (slot !== undefined) return varSeriesBySlot[slot] ?? null;
      } else if (expr.kind === 'member') {
        if (expr.path === 'strategy.position_size') return posSizeHistory;
        if (expr.path === 'strategy.closedtrades') return closedTradesHistory;
        if (expr.path === 'strategy.equity') return equityHistory;
      }
      return null;
    };

    const baseCandles = options.baseCandles;
    const aggStart = options.aggStartSourceIdx;
    const aggEnd = options.aggEndSourceIdx;
    const hasBaseCandles = Boolean(baseCandles && aggStart && aggEnd);
    const barBaseCandles = options.barBaseCandles;
    const missingIntrabarBars = options.missingIntrabarBars;
    const tfSeconds = options.timeframeSeconds ?? 0;
    const getBarCloseTime = (barIdx: number): number => {
      if (hasBaseCandles) {
        const endIdx = aggEnd![barIdx];
        if (endIdx !== undefined && baseCandles![endIdx]) {
          return baseCandles![endIdx].time;
        }
      }
      if (barBaseCandles) {
        const slice = barBaseCandles.get(barIdx);
        if (slice && slice.length > 0) {
          return slice[slice.length - 1].time;
        }
      }
      if (tfSeconds > 1 && candles[barIdx]) {
        return candles[barIdx].time + tfSeconds - 1;
      }
      return candles[barIdx].time;
    };

    const closeActivePosition = (
      exitBar: number,
      exitPrice: number,
      reason: Trade['exitReason'],
      exactExitTime?: number
    ) => {
      if (!execState.activePos) return;
      const pos = execState.activePos;
      const resolvedExitTime = exactExitTime ?? getBarCloseTime(exitBar);
      const dir = pos.side === 'long' ? 1 : -1;
      const grossPnl = (exitPrice - pos.entryPrice) * pos.qty * dir;
      const exitComm = Math.abs(exitPrice * pos.qty) * commRate;
      const netPnl = grossPnl - pos.entryCommission - exitComm;
      totalCommission += exitComm;
      cashEquity += grossPnl - exitComm;

      if (netPnl > 0) {
        winTradesCount++;
        grossProfitAcc += netPnl;
      } else {
        lossTradesCount++;
        grossLossAcc += Math.abs(netPnl);
      }

      const notional = Math.max(pos.entryPrice * pos.qty, 1e-9);
      const pnlPercent = (netPnl / notional) * 100;

      closedTradeRecords.push({
        entryPrice: pos.entryPrice,
        exitPrice,
        profit: netPnl,
        size: pos.side === 'long' ? pos.qty : -pos.qty,
        entryBar: pos.entryBar,
        exitBar,
        entryTime: pos.entryTime,
        exitTime: candles[exitBar].time,
        commission: pos.entryCommission + exitComm,
      });

      trades.push({
        id: trades.length + 1,
        side: pos.side,
        entryBar: pos.entryBar,
        exitBar,
        entryTime: pos.entryTime,
        exitTime: candles[exitBar].time,
        signalTime: pos.signalTime,
        exactExitTime: resolvedExitTime,
        entryPrice: pos.entryPrice,
        exitPrice,
        slPrice: pos.slPrice ?? exitPrice,
        tpPrice: pos.tpPrice ?? exitPrice,
        qty: pos.qty,
        pnl: netPnl,
        pnlPercent,
        commission: pos.entryCommission + exitComm,
        cumulativeEquity: cashEquity,
        exitReason: reason,
      });

      if (pos.slPrice !== null && pos.tpPrice !== null) {
        tradeBoxes.push({
          id: `box-${trades.length}`,
          side: pos.side,
          entryBar: pos.entryBar,
          exitBar,
          entryTime: pos.entryTime,
          exitTime: candles[exitBar].time,
          signalTime: pos.signalTime,
          exactExitTime: resolvedExitTime,
          entryPrice: pos.entryPrice,
          slPrice: pos.slPrice,
          tpPrice: pos.tpPrice,
          slHit: reason === 'SL Hit',
          tpHit: reason === 'TP Hit',
          isOpen: false,
        });
      }

      execState.activePos = null;
      execState.pendingExit = null;
    };

    const openPosition = (side: 'long' | 'short', qty: number, barIdx: number, entryId?: string) => {
      if (!Number.isFinite(qty) || qty <= 0) return;
      const entryPrice = closeArr[barIdx];
      const entryComm = Math.abs(entryPrice * qty) * commRate;
      totalCommission += entryComm;
      cashEquity -= entryComm;
      execState.activePos = {
        side,
        entryBar: barIdx,
        entryTime: candles[barIdx].time,
        signalTime: getBarCloseTime(barIdx),
        entryPrice,
        qty,
        slPrice: null,
        tpPrice: null,
        entryCommission: entryComm,
        entryId,
      };
    };

    const getOpenProfit = (barIdx: number): number => {
      if (!execState.activePos) return 0;
      const dir = execState.activePos.side === 'long' ? 1 : -1;
      return (closeArr[barIdx] - execState.activePos.entryPrice) * execState.activePos.qty * dir;
    };

    // Function-local scope stack (only used inside user function calls / for loop vars)
    type LocalScope = Record<string, unknown> | null;

    // Per-bar + per-UTC-day cached calendar decomposition to avoid allocating Date objects per bar
    let cachedDateBarIdx = -1;
    let cachedUtcDayIdx = -2147483648;
    let cachedYear = 0;
    let cachedMonth = 0;
    let cachedDay = 0;
    let cachedDow = 0;
    let cachedHour = 0;
    let cachedMinute = 0;
    let cachedSecond = 0;
    const ensureUtcDate = (barIdx: number) => {
      if (cachedDateBarIdx !== barIdx) {
        const unixSec = candles[barIdx].time;
        const dayIdx = Math.floor(unixSec / 86400);
        if (dayIdx !== cachedUtcDayIdx) {
          const d = new Date(dayIdx * 86400000);
          cachedYear = d.getUTCFullYear();
          cachedMonth = d.getUTCMonth() + 1;
          cachedDay = d.getUTCDate();
          cachedDow = d.getUTCDay() + 1;
          cachedUtcDayIdx = dayIdx;
        }
        const secInDay = unixSec - dayIdx * 86400;
        cachedHour = (secInDay / 3600) | 0;
        cachedMinute = ((secInDay - cachedHour * 3600) / 60) | 0;
        cachedSecond = (secInDay % 60) | 0;
        cachedDateBarIdx = barIdx;
      }
    };

    const evalExpr = (node: ExprNode, localScope: LocalScope, barIdx: number): unknown => {
      switch (node.kind) {
        case 'literal':
          return node.value;

        case 'array': {
          const out = new Array<unknown>(node.items.length);
          for (let i = 0; i < node.items.length; i++) {
            out[i] = evalExpr(node.items[i], localScope, barIdx);
          }
          return out;
        }

        case 'ident': {
          const name = node.name;
          if (localScope !== null && name in localScope) {
            return localScope[name];
          }
          if (node.slot !== undefined) {
            return varValues[node.slot];
          }
          switch (node.builtinId) {
            case 1:
              return openArr[barIdx];
            case 2:
              return highArr[barIdx];
            case 3:
              return lowArr[barIdx];
            case 4:
              return closeArr[barIdx];
            case 5:
              return volArr[barIdx];
            case 6:
              return hl2Arr[barIdx];
            case 7:
              return hlc3Arr[barIdx];
            case 8:
              return ohlc4Arr[barIdx];
            case 9:
              return candles[barIdx].time * 1000;
            case 10:
              // Strict causal live mode: timenow reflects current bar time, never future end-of-file time
              return candles[barIdx].time * 1000;
            case 11:
              return barIdx;
            case 12:
              // Strict causal live mode: last_bar_index never exposes future bar count
              return barIdx;
            case 13:
              ensureUtcDate(barIdx);
              return cachedYear;
            case 14:
              ensureUtcDate(barIdx);
              return cachedMonth;
            case 15:
              ensureUtcDate(barIdx);
              return cachedDay;
            case 16:
              ensureUtcDate(barIdx);
              return cachedDow;
            case 17:
              ensureUtcDate(barIdx);
              return cachedHour;
            case 18:
              ensureUtcDate(barIdx);
              return cachedMinute;
            case 19:
              ensureUtcDate(barIdx);
              return cachedSecond;
            default: {
              const slot = varSlotIndex.get(name);
              if (slot !== undefined) return varValues[slot];
              return undefined;
            }
          }
        }

        case 'index': {
          const offsetRaw = toNum(evalExpr(node.index, localScope, barIdx));
          const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
          const targetBar = barIdx - offset;
          if (targetBar < 0) return NaN;
          const arr = getSeriesArrayForExpr(node.target);
          if (arr) return arr[targetBar];
          return evalExpr(node.target, localScope, targetBar);
        }

        case 'member': {
          switch (node.memberKind) {
            case MemberKind.SyminfoMintick:
              return dataset.mintick;
            case MemberKind.SyminfoPointvalue:
              return 1;
            case MemberKind.SyminfoTimezone:
              return 'UTC';
            case MemberKind.SyminfoTicker:
              return dataset.name;
            case MemberKind.TimeframePeriod:
              return dataset.timeframeLabel;
            case MemberKind.StrategyLong:
              return 'long';
            case MemberKind.StrategyShort:
              return 'short';
            case MemberKind.StrategyCash:
              return 'cash';
            case MemberKind.StrategyFixed:
              return 'fixed';
            case MemberKind.StrategyPercentOfEquity:
              return 'percent_of_equity';
            case MemberKind.StrategyCommissionPercent:
              return 'commission.percent';
            case MemberKind.CurrencyNone:
              return 'NONE';
            case MemberKind.BarstateIsLast:
              return barIdx === n - 1;
            case MemberKind.BarstateIsFirst:
              return barIdx === 0;
            case MemberKind.BarstateTrue:
              return true;
            case MemberKind.BarstateFalse:
              return false;
            case MemberKind.StrategyInitialCapital:
              return meta.initialCapital;
            case MemberKind.StrategyPositionSize:
              if (!execState.activePos) return 0;
              return execState.activePos.side === 'long'
                ? execState.activePos.qty
                : -execState.activePos.qty;
            case MemberKind.StrategyPositionAvgPrice:
              return execState.activePos ? execState.activePos.entryPrice : NaN;
            case MemberKind.StrategyOpenProfit:
              return getOpenProfit(barIdx);
            case MemberKind.StrategyEquity:
              return cashEquity + getOpenProfit(barIdx);
            case MemberKind.StrategyNetProfit:
              return cashEquity - meta.initialCapital;
            case MemberKind.StrategyGrossProfit:
              return grossProfitAcc;
            case MemberKind.StrategyGrossLoss:
              return grossLossAcc;
            case MemberKind.StrategyClosedTrades:
              return closedTradeRecords.length;
            case MemberKind.StrategyOpenTrades:
              return execState.activePos ? 1 : 0;
            case MemberKind.StrategyWinTrades:
              return winTradesCount;
            case MemberKind.StrategyLossTrades:
              return lossTradesCount;
            case MemberKind.TaTr: {
              let tr = taBuiltinCache.get('__ta_tr');
              if (!tr) {
                tr = trueRangeSeries(candles);
                taBuiltinCache.set('__ta_tr', tr);
              }
              return tr[barIdx];
            }
            case MemberKind.DowSunday:
              return 1;
            case MemberKind.DowMonday:
              return 2;
            case MemberKind.DowTuesday:
              return 3;
            case MemberKind.DowWednesday:
              return 4;
            case MemberKind.DowThursday:
              return 5;
            case MemberKind.DowFriday:
              return 6;
            case MemberKind.DowSaturday:
              return 7;
            default:
              return PLOT_COLORS[node.path] ?? node.path;
          }
        }

        case 'unary': {
          const v = evalExpr(node.arg, localScope, barIdx);
          if (node.op === '-') return -toNum(v);
          if (node.op === '+') return +toNum(v);
          if (node.op === 'not') return !toBool(v);
          return v;
        }

        case 'binary': {
          if (node.op === 'and') {
            return toBool(evalExpr(node.left, localScope, barIdx))
              ? toBool(evalExpr(node.right, localScope, barIdx))
              : false;
          }
          if (node.op === 'or') {
            return toBool(evalExpr(node.left, localScope, barIdx))
              ? true
              : toBool(evalExpr(node.right, localScope, barIdx));
          }

          const lVal = evalExpr(node.left, localScope, barIdx);
          const rVal = evalExpr(node.right, localScope, barIdx);

          if (node.op === '+' && (typeof lVal === 'string' || typeof rVal === 'string')) {
            return `${lVal ?? ''}${rVal ?? ''}`;
          }

          const l = toNum(lVal);
          const r = toNum(rVal);

          switch (node.op) {
            case '+':
              return l + r;
            case '-':
              return l - r;
            case '*':
              return l * r;
            case '/':
              return r === 0 ? NaN : l / r;
            case '%':
              return r === 0 ? NaN : l % r;
            case '<':
              return l < r;
            case '<=':
              return l <= r;
            case '>':
              return l > r;
            case '>=':
              return l >= r;
            case '==':
              return typeof lVal === 'string' || typeof rVal === 'string'
                ? lVal === rVal
                : typeof lVal === 'boolean' && typeof rVal === 'boolean'
                  ? lVal === rVal
                  : l === r;
            case '!=':
              return typeof lVal === 'string' || typeof rVal === 'string'
                ? lVal !== rVal
                : typeof lVal === 'boolean' && typeof rVal === 'boolean'
                  ? lVal !== rVal
                  : l !== r;
          }
          return NaN;
        }

        case 'ternary': {
          const cond = toBool(evalExpr(node.cond, localScope, barIdx));
          return cond
            ? evalExpr(node.thenExpr, localScope, barIdx)
            : evalExpr(node.elseExpr, localScope, barIdx);
        }

        case 'if_expr': {
          for (const br of node.branches) {
            if (br.cond === null || toBool(evalExpr(br.cond, localScope, barIdx))) {
              let last: unknown = undefined;
              for (const sub of br.body) {
                last = execStmt(sub, localScope, barIdx);
              }
              return last;
            }
          }
          return NaN;
        }

        case 'call': {
          switch (node.callKind) {
            case CallKind.InputSource: {
              const defNode = node.kwArgs['defval'] ?? node.posArgs[0];
              if (defNode) return evalExpr(defNode, localScope, barIdx);
              return closeArr[barIdx];
            }

            case CallKind.InputGeneric: {
              const defNode = node.kwArgs['defval'] ?? node.posArgs[0];
              return defNode ? evalExpr(defNode, localScope, barIdx) : undefined;
            }

            case CallKind.Noop:
              return undefined;

            case CallKind.Plot: {
              const serNode = node.kwArgs['series'] ?? node.posArgs[0];
              const val = serNode ? toNum(evalExpr(serNode, localScope, barIdx)) : NaN;
              let series = plotArr[node.id];
              if (!series) {
                const tNode = node.kwArgs['title'] ?? node.posArgs[1];
                const cNode = node.kwArgs['color'] ?? node.posArgs[2];
                const titleArg = tNode ? evalExpr(tNode, localScope, barIdx) : undefined;
                const colorArg = cNode ? evalExpr(cNode, localScope, barIdx) : undefined;
                const title = typeof titleArg === 'string' && titleArg ? titleArg : `Plot ${node.id + 1}`;
                const color =
                  typeof colorArg === 'string' && colorArg.startsWith('#')
                    ? colorArg
                    : '#d1d4dc';
                series = {
                  id: `plot_${node.id}`,
                  title,
                  color,
                  overlay: meta.overlay,
                  data: [],
                };
                plotArr[node.id] = series;
                plotMap.set(node.id, series);
              }
              if (
                Number.isFinite(val) &&
                (plotStride === 1 || barIdx % plotStride === 0 || barIdx === n - 1)
              ) {
                series.data.push({ time: candles[barIdx].time, value: val });
              }
              return undefined;
            }

            case CallKind.Hline: {
              if (barIdx === 0) {
                const pNode = node.kwArgs['price'] ?? node.posArgs[0];
                const tNode = node.kwArgs['title'] ?? node.posArgs[1];
                const cNode = node.kwArgs['color'] ?? node.posArgs[2];
                const price = toNum(pNode ? evalExpr(pNode, localScope, barIdx) : NaN);
                const title = String((tNode ? evalExpr(tNode, localScope, barIdx) : undefined) ?? 'Level');
                const color = String((cNode ? evalExpr(cNode, localScope, barIdx) : undefined) ?? '#758696');
                if (Number.isFinite(price)) {
                  hlineList.push({ price, title, color });
                }
              }
              return undefined;
            }

            case CallKind.ColorFn: {
              const c0 = node.posArgs[0];
              const base = String((c0 ? evalExpr(c0, localScope, barIdx) : undefined) ?? '#2962FF');
              return PLOT_COLORS[base] ?? (base.startsWith('#') ? base : '#2962FF');
            }

            case CallKind.Timestamp: {
              const p0 = node.posArgs[0];
              const first = p0 ? evalExpr(p0, localScope, barIdx) : undefined;
              let y: number, m: number, d: number, hh = 0, mm = 0;
              if (typeof first === 'string') {
                y = toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN);
                m = toNum(node.posArgs[2] ? evalExpr(node.posArgs[2], localScope, barIdx) : NaN);
                d = toNum(node.posArgs[3] ? evalExpr(node.posArgs[3], localScope, barIdx) : NaN);
                hh = toNum(node.posArgs[4] ? evalExpr(node.posArgs[4], localScope, barIdx) : 0);
                mm = toNum(node.posArgs[5] ? evalExpr(node.posArgs[5], localScope, barIdx) : 0);
              } else {
                y = toNum(first);
                m = toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN);
                d = toNum(node.posArgs[2] ? evalExpr(node.posArgs[2], localScope, barIdx) : NaN);
                hh = toNum(node.posArgs[3] ? evalExpr(node.posArgs[3], localScope, barIdx) : 0);
                mm = toNum(node.posArgs[4] ? evalExpr(node.posArgs[4], localScope, barIdx) : 0);
              }
              const cached = tsMemoArr[node.id];
              let ms: number;
              if (cached && cached.y === y && cached.m === m && cached.d === d && cached.hh === hh && cached.mm === mm) {
                ms = cached.ms;
              } else {
                ms = Date.UTC(
                  Number.isFinite(y) ? y : 2000,
                  (Number.isFinite(m) ? m : 1) - 1,
                  Number.isFinite(d) ? d : 1,
                  Number.isFinite(hh) ? hh : 0,
                  Number.isFinite(mm) ? mm : 0,
                  0
                );
                tsMemoArr[node.id] = { y, m, d, hh, mm, ms };
              }
              if (barIdx === 0 && Number.isFinite(ms)) {
                observedTimestamps.push(ms);
              }
              return ms;
            }

            case CallKind.MathAbs:
              return Math.abs(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathRound:
              return Math.round(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathRoundToMintick: {
              const v = toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN);
              return Number.isFinite(v) ? Math.round(v / dataset.mintick) * dataset.mintick : NaN;
            }
            case CallKind.MathFloor:
              return Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathCeil:
              return Math.ceil(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathSqrt:
              return Math.sqrt(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathLog:
              return Math.log(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathLog10:
              return Math.log10(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathExp:
              return Math.exp(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathSin:
              return Math.sin(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathCos:
              return Math.cos(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathTan:
              return Math.tan(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathSign:
              return Math.sign(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathPow:
              return Math.pow(
                toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN),
                toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN)
              );
            case CallKind.MathAvg: {
              let sum = 0;
              for (let k = 0; k < node.args.length; k++) {
                sum += toNum(evalExpr(node.args[k].expr, localScope, barIdx));
              }
              return node.args.length > 0 ? sum / node.args.length : NaN;
            }
            case CallKind.MathMax: {
              let m = -Infinity;
              for (let k = 0; k < node.args.length; k++) {
                const v = toNum(evalExpr(node.args[k].expr, localScope, barIdx));
                if (Number.isNaN(v)) return NaN;
                if (v > m) m = v;
              }
              return m;
            }
            case CallKind.MathMin: {
              let m = Infinity;
              for (let k = 0; k < node.args.length; k++) {
                const v = toNum(evalExpr(node.args[k].expr, localScope, barIdx));
                if (Number.isNaN(v)) return NaN;
                if (v < m) m = v;
              }
              return m;
            }

            case CallKind.StrToString: {
              const val = node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : undefined;
              if (typeof val === 'number') {
                return Number.isFinite(val) ? val.toFixed(dataset.precision) : 'NaN';
              }
              return String(val ?? '');
            }
            case CallKind.Nz: {
              const val = node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : undefined;
              if (val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val))) {
                return node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : 0;
              }
              return val;
            }
            case CallKind.Na: {
              const val = node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : undefined;
              return val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val));
            }

            case CallKind.TaMacd: {
              const srcNode = node.kwArgs['source'] ?? node.posArgs[0];
              const fNode = node.kwArgs['fastlen'] ?? node.posArgs[1];
              const sNode = node.kwArgs['slowlen'] ?? node.posArgs[2];
              const gNode = node.kwArgs['siglen'] ?? node.posArgs[3];
              const fastLen = Math.max(1, Math.floor(toNum(fNode ? evalExpr(fNode, localScope, barIdx) : 12)));
              const slowLen = Math.max(1, Math.floor(toNum(sNode ? evalExpr(sNode, localScope, barIdx) : 26)));
              const sigLen = Math.max(1, Math.floor(toNum(gNode ? evalExpr(gNode, localScope, barIdx) : 9)));
              const srcArr = srcNode?.kind === 'ident' ? getBuiltinArrayByName(srcNode.name) : closeArr;
              const key = `macd_${srcNode?.kind === 'ident' ? srcNode.name : 'close'}_${fastLen}_${slowLen}_${sigLen}`;
              let tup = taTupleCache.get(key);
              if (!tup) {
                tup = macdSeries(srcArr ?? closeArr, fastLen, slowLen, sigLen);
                taTupleCache.set(key, tup);
              }
              return [tup[0][barIdx], tup[1][barIdx], tup[2][barIdx]];
            }

            case CallKind.TaBb: {
              const srcNode = node.kwArgs['series'] ?? node.posArgs[0];
              const lNode = node.kwArgs['length'] ?? node.posArgs[1];
              const mNode = node.kwArgs['mult'] ?? node.posArgs[2];
              const len = Math.max(1, Math.floor(toNum(lNode ? evalExpr(lNode, localScope, barIdx) : 20)));
              const mult = toNum(mNode ? evalExpr(mNode, localScope, barIdx) : 2);
              const srcArr = srcNode?.kind === 'ident' ? getBuiltinArrayByName(srcNode.name) : closeArr;
              const key = `bb_${srcNode?.kind === 'ident' ? srcNode.name : 'close'}_${len}_${mult}`;
              let tup = taTupleCache.get(key);
              if (!tup) {
                tup = bbSeries(srcArr ?? closeArr, len, mult);
                taTupleCache.set(key, tup);
              }
              return [tup[0][barIdx], tup[1][barIdx], tup[2][barIdx]];
            }

            case CallKind.TaSupertrend: {
              const fNode = node.kwArgs['factor'] ?? node.posArgs[0];
              const aNode = node.kwArgs['atrPeriod'] ?? node.posArgs[1];
              const factor = toNum(fNode ? evalExpr(fNode, localScope, barIdx) : 3);
              const atrPeriod = Math.max(1, Math.floor(toNum(aNode ? evalExpr(aNode, localScope, barIdx) : 10)));
              const key = `st_${factor}_${atrPeriod}`;
              let tup = taTupleCache.get(key);
              if (!tup) {
                tup = supertrendSeries(candles, factor, atrPeriod);
                taTupleCache.set(key, tup);
              }
              return [tup[0][barIdx], tup[1][barIdx]];
            }

            case CallKind.TaStoch: {
              const lNode = node.kwArgs['length'] ?? node.posArgs[3];
              const len = Math.max(1, Math.floor(toNum(lNode ? evalExpr(lNode, localScope, barIdx) : 14)));
              const key = `stoch_${len}`;
              let series = taBuiltinCache.get(key);
              if (!series) {
                series = stochSeries(closeArr, highArr, lowArr, len);
                taBuiltinCache.set(key, series);
              }
              return series[barIdx];
            }

            case CallKind.TaCum: {
              const srcNode = node.posArgs[0];
              const builtin = srcNode?.kind === 'ident' ? getBuiltinArrayByName(srcNode.name) : null;
              if (builtin && srcNode?.kind === 'ident') {
                const key = `cum_${srcNode.name}`;
                let s = taBuiltinCache.get(key);
                if (!s) {
                  s = cumSeries(builtin);
                  taBuiltinCache.set(key, s);
                }
                return s[barIdx];
              }
              let st = incTaStatesArr[node.id];
              if (!st) {
                st = createIncState('ta.cum', 1);
                st.val = 0;
                incTaStatesArr[node.id] = st;
              }
              const v = toNum(srcNode ? evalExpr(srcNode, localScope, barIdx) : NaN);
              if (Number.isFinite(v)) st.val += v;
              return st.val;
            }

            case CallKind.TaBarsSince: {
              let st = incTaStatesArr[node.id];
              if (!st) {
                st = createIncState('ta.barssince', 1);
                incTaStatesArr[node.id] = st;
              }
              const cond = toBool(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : false);
              if (cond) st.sinceCount = 0;
              else if (Number.isFinite(st.sinceCount)) st.sinceCount++;
              return st.sinceCount;
            }

            case CallKind.TaValueWhen: {
              let st = incTaStatesArr[node.id];
              if (!st) {
                st = createIncState('ta.valuewhen', 1);
                st.matchedVals = [];
                incTaStatesArr[node.id] = st;
              }
              const cond = toBool(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : false);
              const srcVal = toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN);
              const occ = Math.max(0, Math.floor(toNum(node.posArgs[2] ? evalExpr(node.posArgs[2], localScope, barIdx) : 0)));
              if (cond) {
                st.matchedVals!.unshift(srcVal);
                if (st.matchedVals!.length > 64) st.matchedVals!.pop();
              }
              return st.matchedVals![occ] ?? NaN;
            }

            case CallKind.TaAtr: {
              const lenNode = node.kwArgs['length'] ?? node.posArgs[0];
              const len = Math.max(1, Math.floor(toNum(lenNode ? evalExpr(lenNode, localScope, barIdx) : NaN)));
              const cached = callFastCacheArr[node.id];
              if (cached && cached.len === len) {
                return cached.series[barIdx];
              }
              const key = `atr_${len}`;
              let series = taBuiltinCache.get(key);
              if (!series) {
                series = atrSeries(candles, len);
                taBuiltinCache.set(key, series);
              }
              callFastCacheArr[node.id] = { builtinName: 'atr', len, series };
              return series[barIdx];
            }

            case CallKind.TaEma:
            case CallKind.TaSma:
            case CallKind.TaRma:
            case CallKind.TaWma:
            case CallKind.TaVwma:
            case CallKind.TaHma:
            case CallKind.TaRsi:
            case CallKind.TaStdev:
            case CallKind.TaHighest:
            case CallKind.TaLowest:
            case CallKind.TaChangeOrMom:
            case CallKind.TaRoc:
            case CallKind.MathSum: {
              const ck = node.callKind!;
              const isChangeLike = ck === CallKind.TaChangeOrMom || ck === CallKind.TaRoc;
              const srcNode = node.kwArgs['source'] ?? node.posArgs[0];
              const lenNode = node.kwArgs['length'] ?? node.posArgs[1];
              const len = Math.max(
                1,
                Math.floor(toNum(lenNode ? evalExpr(lenNode, localScope, barIdx) : isChangeLike ? 1 : 14))
              );

              const builtinName = srcNode?.kind === 'ident' ? (meta.sourceInputVars.get(srcNode.name) ?? srcNode.name) : null;
              const builtinArr = builtinName ? getBuiltinArrayByName(builtinName) : null;

              if (builtinArr && builtinName) {
                const fast = callFastCacheArr[node.id];
                if (fast && fast.len === len && fast.builtinName === builtinName) {
                  return fast.series[barIdx];
                }
                const globalKey = `${node.calleePath}_${builtinName}_${len}`;
                let series = taBuiltinCache.get(globalKey);
                if (!series) {
                  switch (ck) {
                    case CallKind.TaEma: series = emaSeries(builtinArr, len); break;
                    case CallKind.TaSma: series = smaSeries(builtinArr, len); break;
                    case CallKind.TaRma: series = rmaSeries(builtinArr, len); break;
                    case CallKind.TaWma: series = wmaSeries(builtinArr, len); break;
                    case CallKind.TaVwma: series = vwmaSeries(builtinArr, volArr, len); break;
                    case CallKind.TaHma: series = hmaSeries(builtinArr, len); break;
                    case CallKind.TaRsi: series = rsiSeries(builtinArr, len); break;
                    case CallKind.TaStdev: series = stdevSeries(builtinArr, len); break;
                    case CallKind.TaHighest: series = highestSeries(builtinArr, len); break;
                    case CallKind.TaLowest: series = lowestSeries(builtinArr, len); break;
                    case CallKind.TaChangeOrMom: series = changeSeries(builtinArr, len); break;
                    case CallKind.TaRoc: series = rocSeries(builtinArr, len); break;
                    case CallKind.MathSum: series = sumSeries(builtinArr, len); break;
                  }
                  if (series) taBuiltinCache.set(globalKey, series);
                }
                if (series) {
                  callFastCacheArr[node.id] = { builtinName, len, series };
                  return series[barIdx];
                }
              }

              const val = toNum(srcNode ? evalExpr(srcNode, localScope, barIdx) : NaN);
              let inc = incTaStatesArr[node.id];
              if (!inc || inc.len !== len) {
                inc = createIncState(node.calleePath, len);
                incTaStatesArr[node.id] = inc;
              }
              return stepIncrementalTa(inc, val);
            }

            case CallKind.TaCrossover:
            case CallKind.TaCrossunder:
            case CallKind.TaCross: {
              const ck = node.callKind!;
              const nodeA = node.posArgs[0];
              const nodeB = node.posArgs[1];
              const arrA = nodeA ? getSeriesArrayForExpr(nodeA) : null;
              const arrB = nodeB ? getSeriesArrayForExpr(nodeB) : null;
              if (arrA) {
                const valB = arrB ?? toNum(nodeB ? evalExpr(nodeB, localScope, barIdx) : NaN);
                if (ck === CallKind.TaCrossover) return crossoverAt(arrA, valB, barIdx);
                if (ck === CallKind.TaCrossunder) return crossunderAt(arrA, valB, barIdx);
                return crossoverAt(arrA, valB, barIdx) || crossunderAt(arrA, valB, barIdx);
              }
              if (barIdx <= 0 || !nodeA || !nodeB) return false;
              const curA = toNum(evalExpr(nodeA, localScope, barIdx));
              const prevA = toNum(evalExpr(nodeA, localScope, barIdx - 1));
              const curB = toNum(evalExpr(nodeB, localScope, barIdx));
              const prevB = toNum(evalExpr(nodeB, localScope, barIdx - 1));
              if (!Number.isFinite(curA) || !Number.isFinite(prevA) || !Number.isFinite(curB) || !Number.isFinite(prevB)) {
                return false;
              }
              if (ck === CallKind.TaCrossover) return prevA <= prevB && curA > curB;
              if (ck === CallKind.TaCrossunder) return prevA >= prevB && curA < curB;
              return (prevA <= prevB && curA > curB) || (prevA >= prevB && curA < curB);
            }

            case CallKind.TaRising:
            case CallKind.TaFalling: {
              const srcNode = node.posArgs[0];
              const len = Math.max(1, Math.floor(toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : 1)));
              const arr = srcNode ? getSeriesArrayForExpr(srcNode) : null;
              if (!arr || barIdx < len) return false;
              const cur = arr[barIdx];
              if (!Number.isFinite(cur)) return false;
              const isRising = node.callKind === CallKind.TaRising;
              for (let k = 1; k <= len; k++) {
                const prev = arr[barIdx - k];
                if (!Number.isFinite(prev)) return false;
                if (isRising ? cur <= prev : cur >= prev) return false;
              }
              return true;
            }

            case CallKind.ClosedEntryPrice: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.entryPrice ?? NaN;
            }
            case CallKind.ClosedExitPrice: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.exitPrice ?? NaN;
            }
            case CallKind.ClosedProfit: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.profit ?? NaN;
            }
            case CallKind.ClosedSize: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.size ?? NaN;
            }
            case CallKind.ClosedEntryBarIndex: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.entryBar ?? NaN;
            }
            case CallKind.ClosedExitBarIndex: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.exitBar ?? NaN;
            }
            case CallKind.ClosedEntryTime: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx] ? closedTradeRecords[idx].entryTime * 1000 : NaN;
            }
            case CallKind.ClosedExitTime: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx] ? closedTradeRecords[idx].exitTime * 1000 : NaN;
            }
            case CallKind.ClosedCommission: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.commission ?? NaN;
            }

            case CallKind.StrategyEntry: {
              const whenNode = node.kwArgs['when'];
              if (whenNode && !toBool(evalExpr(whenNode, localScope, barIdx))) {
                return undefined;
              }
              const idNode = node.kwArgs['id'] ?? node.posArgs[0];
              const entryId = idNode ? String(evalExpr(idNode, localScope, barIdx) ?? '') : undefined;
              const dNode = node.kwArgs['direction'] ?? node.posArgs[1];
              const dir = String((dNode ? evalExpr(dNode, localScope, barIdx) : undefined) ?? 'long');
              const qtyNode = node.kwArgs['qty'] ?? node.posArgs[2];
              const qtyPctNode = node.kwArgs['qty_percent'];
              const barClose = Math.max(closeArr[barIdx], 1e-9);
              let qty: number;
              if (qtyNode) {
                const qVal = toNum(evalExpr(qtyNode, localScope, barIdx));
                if (!Number.isFinite(qVal) || qVal <= 0) {
                  return undefined;
                }
                qty = qVal;
              } else if (qtyPctNode) {
                const qPct = toNum(evalExpr(qtyPctNode, localScope, barIdx));
                if (!Number.isFinite(qPct) || qPct <= 0) {
                  return undefined;
                }
                qty = Math.max(0.01, (cashEquity * (qPct / 100)) / barClose);
              } else if (meta.defaultQtyType === 'fixed') {
                qty = Math.max(0.0001, meta.defaultQtyValue);
              } else if (meta.defaultQtyType === 'cash') {
                qty = Math.max(0.01, meta.defaultQtyValue / barClose);
              } else {
                qty = Math.max(0.01, (cashEquity * (meta.defaultQtyValue / 100)) / barClose);
              }

              const side: 'long' | 'short' = dir === 'short' ? 'short' : 'long';
              if (execState.activePos && execState.activePos.side !== side) {
                closeActivePosition(barIdx, closeArr[barIdx], 'Reverse', getBarCloseTime(barIdx));
              }
              if (!execState.activePos) {
                openPosition(side, qty, barIdx, entryId);
              }
              return undefined;
            }

            case CallKind.StrategyExit: {
              const whenNode = node.kwArgs['when'];
              if (whenNode && !toBool(evalExpr(whenNode, localScope, barIdx))) {
                return undefined;
              }
              const fromEntryNode = node.kwArgs['from_entry'] ?? node.posArgs[1];
              const fromEntry = fromEntryNode
                ? String(evalExpr(fromEntryNode, localScope, barIdx) ?? '')
                : '';

              const pNode = node.kwArgs['profit'];
              const lNode = node.kwArgs['loss'];
              const limNode = node.kwArgs['limit'];
              const stpNode = node.kwArgs['stop'];
              const profitPts = pNode ? evalExpr(pNode, localScope, barIdx) : undefined;
              const lossPts = lNode ? evalExpr(lNode, localScope, barIdx) : undefined;
              const limitPrice = limNode ? evalExpr(limNode, localScope, barIdx) : undefined;
              const stopPrice = stpNode ? evalExpr(stpNode, localScope, barIdx) : undefined;

              const pPts = profitPts !== undefined ? toNum(profitPts) : NaN;
              const lPts = lossPts !== undefined ? toNum(lossPts) : NaN;
              const resolvedProfit = Number.isFinite(pPts) && pPts > 0 ? pPts : null;
              const resolvedLoss = Number.isFinite(lPts) && lPts > 0 ? lPts : null;
              if (execState.pendingExit) {
                if (resolvedProfit !== null) execState.pendingExit.profitPoints = resolvedProfit;
                if (resolvedLoss !== null) execState.pendingExit.lossPoints = resolvedLoss;
              } else {
                execState.pendingExit = {
                  profitPoints: resolvedProfit,
                  lossPoints: resolvedLoss,
                };
              }

              const matchesActive =
                !fromEntry ||
                !execState.activePos?.entryId ||
                execState.activePos.entryId === fromEntry;

              if (execState.activePos && matchesActive) {
                const isLong = execState.activePos.side === 'long';
                if (limitPrice !== undefined && Number.isFinite(toNum(limitPrice))) {
                  execState.activePos.tpPrice = toNum(limitPrice);
                } else if (
                  execState.pendingExit.profitPoints !== null &&
                  execState.activePos.tpPrice === null
                ) {
                  const offset = execState.pendingExit.profitPoints * dataset.mintick;
                  execState.activePos.tpPrice = isLong
                    ? execState.activePos.entryPrice + offset
                    : execState.activePos.entryPrice - offset;
                }

                if (stopPrice !== undefined && Number.isFinite(toNum(stopPrice))) {
                  execState.activePos.slPrice = toNum(stopPrice);
                } else if (
                  execState.pendingExit.lossPoints !== null &&
                  execState.activePos.slPrice === null
                ) {
                  const offset = execState.pendingExit.lossPoints * dataset.mintick;
                  execState.activePos.slPrice = isLong
                    ? execState.activePos.entryPrice - offset
                    : execState.activePos.entryPrice + offset;
                }
              }
              return undefined;
            }

            case CallKind.StrategyClose: {
              const whenNode = node.kwArgs['when'];
              if (whenNode && !toBool(evalExpr(whenNode, localScope, barIdx))) {
                return undefined;
              }
              const isCloseAll = node.calleePath === 'strategy.close_all';
              const idNode = !isCloseAll ? node.kwArgs['id'] ?? node.posArgs[0] : undefined;
              const targetId = idNode ? String(evalExpr(idNode, localScope, barIdx) ?? '') : '';
              const matchesActive =
                isCloseAll ||
                !targetId ||
                !execState.activePos?.entryId ||
                execState.activePos.entryId === targetId;
              if (execState.activePos && matchesActive) {
                closeActivePosition(barIdx, closeArr[barIdx], 'Close', getBarCloseTime(barIdx));
              }
              return undefined;
            }

            default: {
              const userFn = userFunctions.get(node.calleePath);
              if (userFn) {
                const fnScope: Record<string, unknown> = localScope ? { ...localScope } : Object.create(null);
                for (let idx = 0; idx < userFn.params.length; idx++) {
                  const param = userFn.params[idx];
                  const argNode = node.posArgs[idx];
                  const val = argNode !== undefined ? evalExpr(argNode, localScope, barIdx) : undefined;
                  fnScope[param.name] =
                    val !== undefined
                      ? val
                      : param.defaultExpr
                        ? evalExpr(param.defaultExpr, fnScope, barIdx)
                        : undefined;
                }
                let lastResult: unknown = undefined;
                for (let idx = 0; idx < userFn.body.length; idx++) {
                  lastResult = execStmt(userFn.body[idx], fnScope, barIdx);
                }
                return lastResult;
              }
              return undefined;
            }
          }
        }
      }
    };

    const storeSlotDirect = (slot: number, val: unknown, barIdx: number) => {
      varValues[slot] = val;
      const arr = varSeriesBySlot[slot];
      if (arr !== undefined) {
        arr[barIdx] = toNum(val);
      }
    };

    const storeSlot = (name: string, val: unknown, isVar: boolean, localScope: LocalScope, barIdx: number) => {
      if (localScope !== null) {
        localScope[name] = val;
        return;
      }
      const slot = getOrAssignSlot(name, isVar);
      varValues[slot] = val;
      const arr = varSeriesBySlot[slot];
      if (arr !== undefined) {
        arr[barIdx] = toNum(val);
      }
    };

    const execStmt = (stmt: StmtNode, scope: LocalScope, barIdx: number): unknown => {
      switch (stmt.kind) {
        case 'func_def':
          userFunctions.set(stmt.name, { params: stmt.params, body: stmt.body });
          return undefined;

        case 'break':
          return CONTROL_BREAK;

        case 'continue':
          return CONTROL_CONTINUE;

        case 'var_decl': {
          if (
            scope === null &&
            stmt.slot !== undefined &&
            (stmt.isVar || constOnceFlags[stmt.slot])
          ) {
            const existing = varValues[stmt.slot];
            if (existing !== undefined) {
              const arr = varSeriesBySlot[stmt.slot];
              if (arr !== undefined) arr[barIdx] = toNum(existing);
              return existing;
            }
          }

          let val: unknown;
          if (
            overrides[stmt.name] !== undefined &&
            stmt.expr.kind === 'call' &&
            stmt.expr.calleePath.startsWith('input')
          ) {
            val = overrides[stmt.name];
          } else if (
            options.ignoreDateRange &&
            (stmt.name === 'inDateRange' ||
              stmt.name === 'in_date_range' ||
              stmt.name === 'inDateWindow' ||
              stmt.name === 'in_date_window' ||
              stmt.name === 'isInDateRange')
          ) {
            val = true;
          } else {
            val = evalExpr(stmt.expr, scope, barIdx);
          }

          if (scope === null && stmt.slot !== undefined) {
            storeSlotDirect(stmt.slot, val, barIdx);
          } else {
            storeSlot(stmt.name, val, stmt.isVar, scope, barIdx);
          }
          return val;
        }

        case 'tuple_decl': {
          const res = evalExpr(stmt.expr, scope, barIdx);
          const arrVal = Array.isArray(res) ? res : [];
          for (let idx = 0; idx < stmt.names.length; idx++) {
            const nm = stmt.names[idx];
            if (!nm || nm === '_') continue;
            const slot = stmt.slots?.[idx];
            if (scope === null && slot !== undefined && slot >= 0) {
              storeSlotDirect(slot, arrVal[idx] ?? NaN, barIdx);
            } else {
              storeSlot(nm, arrVal[idx] ?? NaN, false, scope, barIdx);
            }
          }
          return res;
        }

        case 'assign': {
          const val = evalExpr(stmt.expr, scope, barIdx);
          if (scope !== null && stmt.name in scope) {
            scope[stmt.name] = val;
          } else if (stmt.slot !== undefined) {
            storeSlotDirect(stmt.slot, val, barIdx);
          } else {
            storeSlot(stmt.name, val, false, scope, barIdx);
          }
          return val;
        }

        case 'if': {
          for (let b = 0; b < stmt.branches.length; b++) {
            const br = stmt.branches[b];
            if (br.cond === null || toBool(evalExpr(br.cond, scope, barIdx))) {
              let last: unknown = undefined;
              for (let s = 0; s < br.body.length; s++) {
                last = execStmt(br.body[s], scope, barIdx);
                if (last === CONTROL_BREAK || last === CONTROL_CONTINUE) return last;
              }
              return last;
            }
          }
          return undefined;
        }

        case 'for': {
          const start = Math.floor(toNum(evalExpr(stmt.startExpr, scope, barIdx)));
          const end = Math.floor(toNum(evalExpr(stmt.endExpr, scope, barIdx)));
          const rawStep = stmt.stepExpr ? toNum(evalExpr(stmt.stepExpr, scope, barIdx)) : start <= end ? 1 : -1;
          if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(rawStep) || rawStep === 0) {
            return undefined;
          }
          const step = Math.trunc(rawStep) || (start <= end ? 1 : -1);
          const loopScope: Record<string, unknown> = scope ? { ...scope } : Object.create(null);
          let iters = 0;
          const MAX_ITERS = 10000;
          if (step > 0) {
            for (let v = start; v <= end && iters < MAX_ITERS; v += step, iters++) {
              loopScope[stmt.varName] = v;
              let brk = false;
              for (let s = 0; s < stmt.body.length; s++) {
                const res = execStmt(stmt.body[s], loopScope, barIdx);
                if (res === CONTROL_BREAK) {
                  brk = true;
                  break;
                }
                if (res === CONTROL_CONTINUE) break;
              }
              if (brk) break;
            }
          } else {
            for (let v = start; v >= end && iters < MAX_ITERS; v += step, iters++) {
              loopScope[stmt.varName] = v;
              let brk = false;
              for (let s = 0; s < stmt.body.length; s++) {
                const res = execStmt(stmt.body[s], loopScope, barIdx);
                if (res === CONTROL_BREAK) {
                  brk = true;
                  break;
                }
                if (res === CONTROL_CONTINUE) break;
              }
              if (brk) break;
            }
          }
          return undefined;
        }

        case 'switch': {
          const subjVal = stmt.subject ? evalExpr(stmt.subject, scope, barIdx) : true;
          for (let c = 0; c < stmt.cases.length; c++) {
            const cs = stmt.cases[c];
            const matched =
              cs.matchExpr === null ||
              (stmt.subject
                ? evalExpr(cs.matchExpr, scope, barIdx) === subjVal
                : toBool(evalExpr(cs.matchExpr, scope, barIdx)));
            if (matched) {
              let last: unknown = undefined;
              for (let s = 0; s < cs.body.length; s++) {
                last = execStmt(cs.body[s], scope, barIdx);
              }
              return last;
            }
          }
          return undefined;
        }

        case 'expr':
          return evalExpr(stmt.expr, scope, barIdx);
      }
    };

    // =========================================================================
    // MAIN BAR-BY-BAR SIMULATION LOOP
    // =========================================================================
    for (let i = 0; i < n; i++) {
      // Clear non-var top-level slots
      for (let s = 0; s < nonVarSlots.length; s++) {
        varValues[nonVarSlots[s]] = undefined;
      }

      // 1. Check intrabar TP/SL hits for existing position opened on an earlier bar
      if (execState.activePos && execState.activePos.entryBar < i) {
        const isLong = execState.activePos.side === 'long';
        const sl = execState.activePos.slPrice;
        const tp = execState.activePos.tpPrice;
        const barLow = lowArr[i];
        const barHigh = highArr[i];
        const slHit = sl !== null && (isLong ? barLow <= sl : barHigh >= sl);
        const tpHit = tp !== null && (isLong ? barHigh >= tp : barLow <= tp);

        if (slHit || tpHit) {
          const diskSlice = !hasBaseCandles && barBaseCandles ? barBaseCandles.get(i) : undefined;
          if (hasBaseCandles || (diskSlice && diskSlice.length > 0)) {
            // Resolve exact intrabar sequence & exact 1s hit timestamp inside bar i
            let resolved: 'sl' | 'tp' | null = null;
            let resolvedTime: number | undefined;
            if (hasBaseCandles) {
              const bStart = aggStart![i];
              const bEnd = aggEnd![i];
              for (let bi = bStart; bi <= bEnd; bi++) {
                const bc = baseCandles![bi];
                const bSl = sl !== null && (isLong ? bc.low <= sl : bc.high >= sl);
                const bTp = tp !== null && (isLong ? bc.high >= tp : bc.low <= tp);
                if (bSl) {
                  resolved = 'sl';
                  resolvedTime = bc.time;
                  break;
                }
                if (bTp) {
                  resolved = 'tp';
                  resolvedTime = bc.time;
                  break;
                }
              }
            } else if (diskSlice) {
              for (let bi = 0; bi < diskSlice.length; bi++) {
                const bc = diskSlice[bi];
                const bSl = sl !== null && (isLong ? bc.low <= sl : bc.high >= sl);
                const bTp = tp !== null && (isLong ? bc.high >= tp : bc.low <= tp);
                if (bSl) {
                  resolved = 'sl';
                  resolvedTime = bc.time;
                  break;
                }
                if (bTp) {
                  resolved = 'tp';
                  resolvedTime = bc.time;
                  break;
                }
              }
            }
            if (resolved === 'tp') {
              closeActivePosition(i, tp!, 'TP Hit', resolvedTime);
            } else if (resolved === 'sl') {
              closeActivePosition(i, sl!, 'SL Hit', resolvedTime);
            } else if (slHit) {
              closeActivePosition(i, sl!, 'SL Hit', getBarCloseTime(i));
            } else {
              closeActivePosition(i, tp!, 'TP Hit', getBarCloseTime(i));
            }
          } else {
            if (
              missingIntrabarBars &&
              diskSlice === undefined &&
              ((slHit && tpHit) || missingIntrabarBars.length < 4000)
            ) {
              missingIntrabarBars.push(i);
            }
            if (slHit) {
              closeActivePosition(i, sl!, 'SL Hit');
            } else if (tpHit) {
              closeActivePosition(i, tp!, 'TP Hit');
            }
          }
        }
      }

      // 2. Evaluate Pine Script statements for bar i
      for (let s = 0; s < stmts.length; s++) {
        execStmt(stmts[s], null, i);
      }

      if (posSizeHistory) {
        posSizeHistory[i] = execState.activePos
          ? execState.activePos.side === 'long'
            ? execState.activePos.qty
            : -execState.activePos.qty
          : 0;
      }
      if (closedTradesHistory) {
        closedTradesHistory[i] = closedTradeRecords.length;
      }

      // Check if bar was inside script's inDateRange variable if present
      if (inDateRangeSlot !== undefined) {
        if (toBool(varValues[inDateRangeSlot])) {
          barsInRangeCount++;
          if (inRangeMask) inRangeMask[i] = 1;
        }
      } else {
        barsInRangeCount++;
      }

      // 3. Record equity & drawdown curve (exact metrics every bar, sampled chart curve for huge datasets)
      const totalEquity = cashEquity + getOpenProfit(i);
      if (equityHistory) equityHistory[i] = totalEquity;

      let recordSample = i % equityStride === 0 || i === n - 1;
      if (totalEquity > peakEquity) {
        peakEquity = totalEquity;
        recordSample = true;
      }
      const ddAmount = peakEquity > totalEquity ? peakEquity - totalEquity : 0;
      const ddPct = peakEquity > 0 ? (ddAmount / peakEquity) * 100 : 0;
      if (ddAmount > maxDrawdownAmount) maxDrawdownAmount = ddAmount;
      if (ddPct > maxDrawdownPercent) {
        maxDrawdownPercent = ddPct;
        recordSample = true;
      }

      if (recordSample) {
        equityCurve.push({
          time: candles[i].time,
          equity: totalEquity,
          drawdownAmount: ddAmount,
          drawdownPercent: ddPct,
        });
      }
    }

    // Record any still-open trade for visibility
    if (execState.activePos && n > 0) {
      const pos = execState.activePos;
      const lastBar = n - 1;
      const lastClose = closeArr[lastBar];
      const dir = pos.side === 'long' ? 1 : -1;
      const unrealPnl = (lastClose - pos.entryPrice) * pos.qty * dir - pos.entryCommission;
      const notional = Math.max(pos.entryPrice * pos.qty, 1e-9);

      const endSignalTime = getBarCloseTime(lastBar);
      trades.push({
        id: trades.length + 1,
        side: pos.side,
        entryBar: pos.entryBar,
        exitBar: lastBar,
        entryTime: pos.entryTime,
        exitTime: candles[lastBar].time,
        signalTime: pos.signalTime,
        exactExitTime: endSignalTime,
        entryPrice: pos.entryPrice,
        exitPrice: lastClose,
        slPrice: pos.slPrice ?? lastClose,
        tpPrice: pos.tpPrice ?? lastClose,
        qty: pos.qty,
        pnl: unrealPnl,
        pnlPercent: (unrealPnl / notional) * 100,
        commission: pos.entryCommission,
        cumulativeEquity: cashEquity + unrealPnl + pos.entryCommission,
        exitReason: 'Open',
      });

      if (pos.slPrice !== null && pos.tpPrice !== null) {
        tradeBoxes.push({
          id: `box-${trades.length}`,
          side: pos.side,
          entryBar: pos.entryBar,
          exitBar: lastBar,
          entryTime: pos.entryTime,
          exitTime: candles[lastBar].time,
          signalTime: pos.signalTime,
          exactExitTime: endSignalTime,
          entryPrice: pos.entryPrice,
          slPrice: pos.slPrice,
          tpPrice: pos.tpPrice,
          slHit: false,
          tpHit: false,
          isOpen: true,
        });
      }
    }

    // =========================================================================
    // PERFORMANCE METRICS COMPUTATION (stack-safe for 100k+ trades)
    // =========================================================================
    let closedCount = 0;
    let winsCount = 0;
    let lossesCount = 0;
    let longTradesCount = 0;
    let shortTradesCount = 0;
    let longWinsCount = 0;
    let longLossesCount = 0;
    let shortWinsCount = 0;
    let shortLossesCount = 0;
    let grossProfit = 0;
    let grossLossAbs = 0;
    let closedNetSum = 0;
    let largestWin = 0;
    let largestLoss = 0;
    let curWinStreak = 0;
    let maxWinStreak = 0;
    let curLossStreak = 0;
    let maxLossStreak = 0;

    for (let t = 0; t < trades.length; t++) {
      const tr = trades[t];
      const isLong = tr.side === 'long';
      if (isLong) longTradesCount++;
      else shortTradesCount++;
      if (tr.exitReason === 'Open') continue;
      closedCount++;
      const pnl = tr.pnl;
      closedNetSum += pnl;
      if (pnl > 0) {
        winsCount++;
        if (isLong) longWinsCount++;
        else shortWinsCount++;
        grossProfit += pnl;
        if (pnl > largestWin) largestWin = pnl;
        curWinStreak++;
        curLossStreak = 0;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
      } else {
        lossesCount++;
        if (isLong) longLossesCount++;
        else shortLossesCount++;
        grossLossAbs += Math.abs(pnl);
        if (pnl < largestLoss) largestLoss = pnl;
        curLossStreak++;
        curWinStreak = 0;
        if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
      }
    }

    const grossLoss = grossLossAbs;
    const finalEquity = equityCurve[equityCurve.length - 1]?.equity ?? meta.initialCapital;
    const netProfit = finalEquity - meta.initialCapital;
    const netProfitPercent = meta.initialCapital > 0 ? (netProfit / meta.initialCapital) * 100 : 0;
    const profitFactor =
      grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.99 : 0;
    const winRate = closedCount > 0 ? (winsCount / closedCount) * 100 : 0;
    const longClosedCount = longWinsCount + longLossesCount;
    const shortClosedCount = shortWinsCount + shortLossesCount;
    const longWinRate = longClosedCount > 0 ? (longWinsCount / longClosedCount) * 100 : 0;
    const shortWinRate = shortClosedCount > 0 ? (shortWinsCount / shortClosedCount) * 100 : 0;
    const avgWin = winsCount > 0 ? grossProfit / winsCount : 0;
    const avgLoss = lossesCount > 0 ? -grossLoss / lossesCount : 0;
    const expectancy = closedCount > 0 ? closedNetSum / closedCount : 0;

    const capBase = Math.max(meta.initialCapital, 1);
    const meanRet = closedCount > 0 ? closedNetSum / capBase / closedCount : 0;
    let sqDiffSum = 0;
    let downsideSqSum = 0;
    let downsideCount = 0;
    if (closedCount > 0) {
      for (let t = 0; t < trades.length; t++) {
        const tr = trades[t];
        if (tr.exitReason === 'Open') continue;
        const r = tr.pnl / capBase;
        const diff = r - meanRet;
        sqDiffSum += diff * diff;
        if (r < 0) {
          downsideSqSum += r * r;
          downsideCount++;
        }
      }
    }
    const variance = closedCount > 1 ? sqDiffSum / (closedCount - 1) : 0;
    const stdDev = Math.sqrt(variance);
    const downsideDev = downsideCount > 0 ? Math.sqrt(downsideSqSum / downsideCount) : 0;
    const sharpeRatio = stdDev > 0 ? (meanRet / stdDev) * Math.sqrt(closedCount) : 0;
    const sortinoRatio =
      downsideDev > 0 ? (meanRet / downsideDev) * Math.sqrt(closedCount) : 0;

    const metrics: BacktestMetrics = {
      initialCapital: meta.initialCapital,
      finalEquity,
      netProfit,
      netProfitPercent,
      grossProfit,
      grossLoss,
      profitFactor,
      totalTrades: trades.length,
      closedTrades: closedCount,
      winningTrades: winsCount,
      losingTrades: lossesCount,
      winRate,
      longTrades: longTradesCount,
      shortTrades: shortTradesCount,
      longWinningTrades: longWinsCount,
      longLosingTrades: longLossesCount,
      shortWinningTrades: shortWinsCount,
      shortLosingTrades: shortLossesCount,
      longWinRate,
      shortWinRate,
      maxDrawdownAmount,
      maxDrawdownPercent,
      sharpeRatio,
      sortinoRatio,
      avgWin,
      avgLoss,
      largestWin,
      largestLoss,
      expectancy,
      maxConsecutiveWins: maxWinStreak,
      maxConsecutiveLosses: maxLossStreak,
      totalCommission,
      barsInRange: barsInRangeCount,
      totalBars: n,
    };

    const showBoxesInput = meta.inputs.find((inp) => inp.name === 'showTpSlBoxes');
    const showLabelsInput = meta.inputs.find((inp) => inp.name === 'showLabels');
    const showTpSlBoxes = showBoxesInput
      ? Boolean(overrides.showTpSlBoxes ?? showBoxesInput.defaultValue)
      : true;
    const showLabels = showLabelsInput
      ? Boolean(overrides.showLabels ?? showLabelsInput.defaultValue)
      : false;

    const sortedObs = [...observedTimestamps].sort((a, b) => a - b);
    const dateRangeBounds = {
      startMs: sortedObs.length >= 1 ? sortedObs[0] : null,
      endMs: sortedObs.length >= 2 ? sortedObs[sortedObs.length - 1] : null,
    };

    const timeAnalysis = computeTimeSessionAnalysis(candles, trades, inRangeMask);

    return {
      strategyTitle: meta.strategyTitle,
      shortTitle: meta.shortTitle,
      overlay: meta.overlay,
      inputs: meta.inputs,
      trades,
      tradeBoxes,
      plots: Array.from(plotMap.values()),
      hlines: hlineList,
      equityCurve,
      metrics,
      diagnostics,
      showTpSlBoxes,
      showLabels,
      dateRangeBounds,
      timeAnalysis,
    };
  } catch (err) {
    diagnostics.push({
      line: 1,
      message: `Runtime error: ${err instanceof Error ? err.message : String(err)}`,
      severity: 'error',
    });
    return emptyErrorResult(dataset, diagnostics, meta.strategyTitle);
  }
}

// =============================================================================
// CHUNK-BY-CHUNK RESUMABLE STREAMING BACKTEST SESSION
// =============================================================================

export interface StreamingSessionConfig {
  name: string;
  mintick: number;
  precision: number;
  timeframeLabel: string;
  overrides?: InputOverrides;
  ignoreDateRange?: boolean;
  timeframeSeconds?: number;
  tailCap?: number;
}

export interface StreamingChunkInput {
  candles: Candle[];
  isFinalChunk?: boolean;
  baseCandles?: Candle[];
  aggStartSourceIdx?: Int32Array;
  aggEndSourceIdx?: Int32Array;
  timeframeSeconds?: number;
}

export interface StreamingPineSession {
  readonly diagnostics: ParseDiagnostic[];
  readonly hasParseError: boolean;
  readonly strategyTitle: string;
  readonly inputs: PineInputDef[];
  processChunk(chunk: StreamingChunkInput): void;
  getSnapshot(includeOpenTrade?: boolean, includeTimeAnalysis?: boolean): BacktestResult;
  finalize(): BacktestResult;
  getTotalBarsProcessed(): number;
  getTradesCount(): number;
  getClosedTradesCount(): number;
}

interface StreamingIncTaState extends IncrementalTaState {
  lastGlobalBar: number;
  recentRing: Float64Array;
}

function createStreamingIncState(kind: string, len: number): StreamingIncTaState {
  return {
    ...createIncState(kind, len),
    lastGlobalBar: -1,
    recentRing: new Float64Array(64).fill(NaN),
  };
}

function tailSliceNumbers(arr: ArrayLike<number>, maxLen: number): number[] {
  const n = arr.length;
  const start = Math.max(0, n - maxLen);
  const out = new Array<number>(n - start);
  for (let i = start; i < n; i++) {
    out[i - start] = arr[i];
  }
  return out;
}

/**
 * Compiles the Pine strategy once and processes sequential candle chunks (or multi-file parts)
 * continuously without resetting Pine `var` state, indicator cursors, open positions,
 * equity/drawdown peaks, trades, or 30m session statistics.
 */
export function createStreamingPineSession(
  config: StreamingSessionConfig,
  pineCode: string
): StreamingPineSession {
  const diagnostics: ParseDiagnostic[] = [];
  const overrides = config.overrides ?? {};

  let stmts: StmtNode[] = [];
  let meta: ReturnType<typeof extractStrategyAndInputs>;
  let parseFailed = false;

  try {
    const lines = preprocessLines(pineCode);
    stmts = parseBlock(lines, 0, 0, diagnostics).stmts;
    meta = extractStrategyAndInputs(stmts, overrides);
  } catch (err) {
    diagnostics.push({
      line: 1,
      message: err instanceof Error ? err.message : String(err),
      severity: 'error',
    });
    parseFailed = true;
    meta = {
      strategyTitle: 'Pine Script Error',
      shortTitle: 'Error',
      overlay: true,
      initialCapital: 1000,
      commissionPercent: 0,
      defaultQtyType: 'percent_of_equity',
      defaultQtyValue: 10,
      inputs: [],
      sourceInputVars: new Map(),
    };
  }

  const tailCap = Math.max(256, config.tailCap ?? 2048);

  const varSlotIndex = new Map<string, number>();
  const varValues: unknown[] = [];
  const varPersistentFlag: boolean[] = [];
  const constOnceFlags: boolean[] = [];
  const nonVarSlots: number[] = [];
  const lookbackTargets = parseFailed ? new Set<string>() : collectLookbackTargets(stmts);
  const tailVarSeries: Array<number[] | undefined> = [];
  const userFunctions = new Map<string, { params: FuncParam[]; body: StmtNode[] }>();

  const assignedVarNames = new Set<string>();
  const collectAssignedNames = (list: StmtNode[]) => {
    for (const s of list) {
      if (s.kind === 'assign') {
        assignedVarNames.add(s.name);
      } else if (s.kind === 'if') {
        for (const br of s.branches) collectAssignedNames(br.body);
      } else if (s.kind === 'for') {
        collectAssignedNames(s.body);
      } else if (s.kind === 'switch') {
        for (const c of s.cases) collectAssignedNames(c.body);
      } else if (s.kind === 'func_def') {
        collectAssignedNames(s.body);
      }
    }
  };

  const isConstTopLevelDecl = (s: Extract<StmtNode, { kind: 'var_decl' }>): boolean => {
    if (assignedVarNames.has(s.name)) return false;
    if (
      config.ignoreDateRange &&
      (s.name === 'inDateRange' ||
        s.name === 'in_date_range' ||
        s.name === 'inDateWindow' ||
        s.name === 'in_date_window' ||
        s.name === 'isInDateRange')
    ) {
      return true;
    }
    if (
      s.expr.kind === 'call' &&
      s.expr.calleePath.startsWith('input.') &&
      s.expr.calleePath !== 'input.source'
    ) {
      if (overrides[s.name] !== undefined) return true;
      const defNode = s.expr.kwArgs['defval'] ?? s.expr.posArgs[0];
      return !defNode || defNode.kind === 'literal';
    }
    return false;
  };

  const getOrAssignSlot = (name: string, isVar: boolean, isConstOnce = false): number => {
    let idx = varSlotIndex.get(name);
    if (idx === undefined) {
      idx = varValues.length;
      varSlotIndex.set(name, idx);
      varValues.push(undefined);
      const persist = isVar || isConstOnce;
      varPersistentFlag.push(persist);
      constOnceFlags.push(isConstOnce);
      if (!persist) nonVarSlots.push(idx);
      if (lookbackTargets.has(name)) {
        tailVarSeries[idx] = [];
      }
    }
    return idx;
  };

  const preRegisterStmts = (list: StmtNode[], isTopLevel = false) => {
    for (const s of list) {
      if (s.kind === 'var_decl') {
        s.slot = getOrAssignSlot(s.name, s.isVar, isTopLevel && isConstTopLevelDecl(s));
      } else if (s.kind === 'tuple_decl') {
        s.slots = s.names.map((nm) => (nm && nm !== '_' ? getOrAssignSlot(nm, false) : -1));
      } else if (s.kind === 'assign') {
        const existing = varSlotIndex.get(s.name);
        if (existing !== undefined) s.slot = existing;
      } else if (s.kind === 'func_def') {
        userFunctions.set(s.name, { params: s.params, body: s.body });
      } else if (s.kind === 'if') {
        for (const br of s.branches) preRegisterStmts(br.body, false);
      } else if (s.kind === 'for') {
        getOrAssignSlot(s.varName, false);
        preRegisterStmts(s.body, false);
      } else if (s.kind === 'switch') {
        for (const c of s.cases) preRegisterStmts(c.body, false);
      }
    }
  };

  const BUILTIN_IDENT_ID: Record<string, number> = {
    open: 1,
    high: 2,
    low: 3,
    close: 4,
    volume: 5,
    hl2: 6,
    hlc3: 7,
    ohlc4: 8,
    time: 9,
    time_close: 9,
    timenow: 10,
    bar_index: 11,
    last_bar_index: 12,
    year: 13,
    month: 14,
    dayofmonth: 15,
    dayofweek: 16,
    hour: 17,
    minute: 18,
    second: 19,
  };

  let localCallCount = 0;
  const bindAstExpr = (node: ExprNode) => {
    switch (node.kind) {
      case 'ident': {
        const bId = BUILTIN_IDENT_ID[node.name];
        if (bId !== undefined) {
          node.builtinId = bId;
        } else {
          const sl = varSlotIndex.get(node.name);
          if (sl !== undefined) node.slot = sl;
        }
        break;
      }
      case 'member':
        node.memberKind = MEMBER_KIND_MAP[node.path] ?? MemberKind.Other;
        bindAstExpr(node.object);
        break;
      case 'index':
        bindAstExpr(node.target);
        bindAstExpr(node.index);
        break;
      case 'unary':
        bindAstExpr(node.arg);
        break;
      case 'binary':
        bindAstExpr(node.left);
        bindAstExpr(node.right);
        break;
      case 'ternary':
        bindAstExpr(node.cond);
        bindAstExpr(node.thenExpr);
        bindAstExpr(node.elseExpr);
        break;
      case 'array':
        for (const it of node.items) bindAstExpr(it);
        break;
      case 'call':
        node.id = localCallCount++;
        node.callKind = resolveCallKind(node.calleePath);
        bindAstExpr(node.callee);
        for (const a of node.args) bindAstExpr(a.expr);
        break;
      case 'if_expr':
        for (const br of node.branches) {
          if (br.cond) bindAstExpr(br.cond);
          bindAstStmts(br.body);
        }
        break;
    }
  };
  const bindAstStmts = (list: StmtNode[]) => {
    for (const s of list) {
      switch (s.kind) {
        case 'var_decl':
        case 'tuple_decl':
        case 'assign':
          if (s.kind === 'assign' && s.slot === undefined) {
            const sl = varSlotIndex.get(s.name);
            if (sl !== undefined) s.slot = sl;
          }
          bindAstExpr(s.expr);
          break;
        case 'expr':
          bindAstExpr(s.expr);
          break;
        case 'func_def':
          for (const p of s.params) {
            if (p.defaultExpr) bindAstExpr(p.defaultExpr);
          }
          bindAstStmts(s.body);
          break;
        case 'if':
          for (const br of s.branches) {
            if (br.cond) bindAstExpr(br.cond);
            bindAstStmts(br.body);
          }
          break;
        case 'for':
          bindAstExpr(s.startExpr);
          bindAstExpr(s.endExpr);
          if (s.stepExpr) bindAstExpr(s.stepExpr);
          bindAstStmts(s.body);
          break;
        case 'switch':
          if (s.subject) bindAstExpr(s.subject);
          for (const c of s.cases) {
            if (c.matchExpr) bindAstExpr(c.matchExpr);
            bindAstStmts(c.body);
          }
          break;
      }
    }
  };

  if (!parseFailed) {
    collectAssignedNames(stmts);
    preRegisterStmts(stmts, true);
    bindAstStmts(stmts);
  }

  const inDateRangeSlot =
    varSlotIndex.get('inDateRange') ??
    varSlotIndex.get('in_date_range') ??
    varSlotIndex.get('inDateWindow') ??
    varSlotIndex.get('in_date_window') ??
    varSlotIndex.get('isInDateRange');

  const trackPosSizeHistory = lookbackTargets.has('strategy.position_size');
  const trackClosedTradesHistory = lookbackTargets.has('strategy.closedtrades');
  const trackEquityHistory = lookbackTargets.has('strategy.equity');

  // Persistent lookback tail buffers
  let tailCandles: Candle[] = [];
  let tailPosSize: number[] = [];
  let tailClosedTrades: number[] = [];
  let tailEquity: number[] = [];

  // Persistent stateful IIR indicator cursors across chunks
  const trCursor = { hasPrev: false, prevClose: NaN, tail: [] as number[] };
  const emaCursors = new Map<string, { cursor: EmaRmaCursor; tail: number[] }>();
  const rmaCursors = new Map<string, { cursor: EmaRmaCursor; tail: number[] }>();
  const atrCursors = new Map<string, { cursor: AtrCursor; tail: number[] }>();
  const rsiCursors = new Map<string, { cursor: RsiCursor; tail: number[] }>();
  const cumCursors = new Map<string, { cursor: CumCursor; tail: number[] }>();
  const macdCursors = new Map<
    string,
    { cursor: MacdCursor; tails: [number[], number[], number[]] }
  >();
  const supertrendCursors = new Map<
    string,
    { cursor: SupertrendCursor; tails: [number[], number[]] }
  >();
  const longWindowCache = new Map<
    string,
    { raw: number[]; extraRaw?: number[]; extraRaw2?: number[]; outTails: number[][] }
  >();

  const incTaStatesArr: Array<StreamingIncTaState | undefined> = new Array(localCallCount);
  const tsMemoArr: Array<{ y: number; m: number; d: number; hh: number; mm: number; ms: number } | undefined> =
    new Array(localCallCount);
  const plotArr: Array<PlotSeriesData | undefined> = new Array(localCallCount);
  const plotMap = new Map<number, PlotSeriesData>();
  const hlineList: HLineDef[] = [];
  const observedTimestamps: number[] = [];

  // Persistent strategy state
  let globalBarCount = 0;
  let cashEquity = meta.initialCapital;
  let lastTotalEquity = meta.initialCapital;
  let grossProfitAcc = 0;
  let grossLossAcc = 0;
  let winTradesCount = 0;
  let lossTradesCount = 0;

  const execState: {
    activePos: ActivePosition | null;
    pendingExit: PendingExitOrder | null;
  } = {
    activePos: null,
    pendingExit: null,
  };
  const closedTradeRecords: ClosedTradeRecord[] = [];
  const trades: Trade[] = [];
  const tradeBoxes: TradeBox[] = [];
  const MAX_TRADE_BOXES = 50_000;

  // Bounded equity & plot series
  const equityCurve: EquityPoint[] = [];
  let equityStride = 1;
  let plotStride = 1;

  let peakEquity = meta.initialCapital;
  let maxDrawdownAmount = 0;
  let maxDrawdownPercent = 0;
  let totalCommission = 0;
  let barsInRangeCount = 0;
  const commRate = meta.commissionPercent / 100;

  // Online closed-trade metrics (exact even across 100k+ trades)
  let closedCount = 0;
  let winsCount = 0;
  let lossesCount = 0;
  let longClosedCount = 0;
  let shortClosedCount = 0;
  let longWinsCount = 0;
  let longLossesCount = 0;
  let shortWinsCount = 0;
  let shortLossesCount = 0;
  let closedNetSum = 0;
  let largestWin = 0;
  let largestLoss = 0;
  let curWinStreak = 0;
  let maxWinStreak = 0;
  let curLossStreak = 0;
  let maxLossStreak = 0;
  let retMean = 0;
  let retM2 = 0;
  let downsideSqSum = 0;
  let downsideCount = 0;
  const capBase = Math.max(meta.initialCapital, 1);

  const timeAcc = new StreamingTimeSessionAccumulator();
  let lastSeenCandle: Candle | null = null;
  let lastSeenCloseTime: number | null = null;
  let finalized = false;

  const toNum = (v: unknown): number => {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return NaN;
  };

  const toBool = (v: unknown): boolean => {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return !Number.isNaN(v) && v !== 0;
    return Boolean(v);
  };

  const compactEquityCurveIfNeeded = () => {
    if (equityCurve.length < 16000) return;
    const next: EquityPoint[] = [];
    for (let i = 0; i < equityCurve.length; i++) {
      if (i % 2 === 0 || i === equityCurve.length - 1) {
        next.push(equityCurve[i]);
      }
    }
    equityCurve.length = 0;
    for (let i = 0; i < next.length; i++) equityCurve.push(next[i]);
    equityStride *= 2;
  };

  const compactPlotsIfNeeded = () => {
    let anyCompacted = false;
    for (const s of plotMap.values()) {
      if (s.data.length >= 160_000) {
        const next: PlotSeriesData['data'] = [];
        for (let i = 0; i < s.data.length; i++) {
          if (i % 2 === 0 || i === s.data.length - 1) {
            next.push(s.data[i]);
          }
        }
        s.data = next;
        anyCompacted = true;
      }
    }
    if (anyCompacted) plotStride *= 2;
  };

  const processChunk = (chunk: StreamingChunkInput): void => {
    if (parseFailed || finalized) return;
    const chunkCandles = chunk.candles;
    const cLen = chunkCandles.length;
    if (cLen === 0) return;

    const tailLen = tailCandles.length;
    const wLen = tailLen + cLen;
    const windowCandles = tailLen > 0 ? tailCandles.concat(chunkCandles) : chunkCandles;
    const globalOffset = globalBarCount - tailLen;

    const openArr = new Float64Array(wLen);
    const highArr = new Float64Array(wLen);
    const lowArr = new Float64Array(wLen);
    const closeArr = new Float64Array(wLen);
    const volArr = new Float64Array(wLen);
    const hl2Arr = new Float64Array(wLen);
    const hlc3Arr = new Float64Array(wLen);
    const ohlc4Arr = new Float64Array(wLen);

    for (let i = 0; i < wLen; i++) {
      const c = windowCandles[i];
      openArr[i] = c.open;
      highArr[i] = c.high;
      lowArr[i] = c.low;
      closeArr[i] = c.close;
      volArr[i] = c.volume;
      hl2Arr[i] = (c.high + c.low) * 0.5;
      hlc3Arr[i] = (c.high + c.low + c.close) / 3;
      ohlc4Arr[i] = (c.open + c.high + c.low + c.close) * 0.25;
    }

    // Restore tail lookbacks into chunk-window arrays
    const varSeriesBySlot: Array<Float64Array | undefined> = new Array(tailVarSeries.length);
    for (let s = 0; s < tailVarSeries.length; s++) {
      const tArr = tailVarSeries[s];
      if (tArr) {
        const arr = new Float64Array(wLen).fill(NaN);
        for (let k = 0; k < tArr.length && k < tailLen; k++) {
          arr[k] = tArr[k];
        }
        varSeriesBySlot[s] = arr;
      }
    }

    const posSizeHistory = trackPosSizeHistory ? new Float64Array(wLen) : null;
    if (posSizeHistory) {
      for (let k = 0; k < tailPosSize.length && k < tailLen; k++) posSizeHistory[k] = tailPosSize[k];
    }
    const closedTradesHistory = trackClosedTradesHistory ? new Float64Array(wLen) : null;
    if (closedTradesHistory) {
      for (let k = 0; k < tailClosedTrades.length && k < tailLen; k++) {
        closedTradesHistory[k] = tailClosedTrades[k];
      }
    }
    const equityHistory = trackEquityHistory ? new Float64Array(wLen) : null;
    if (equityHistory) {
      for (let k = 0; k < tailEquity.length && k < tailLen; k++) equityHistory[k] = tailEquity[k];
    }

    // Per-chunk indicator caches seeded from persistent cursors
    const taBuiltinCache = new Map<string, number[]>();
    const taTupleCache = new Map<string, number[][]>();
    const callFastCacheArr: Array<{ builtinName: string; len: number; series: number[] } | undefined> =
      new Array(localCallCount);
    const updatedTailEntries: Array<{ series: number[]; save: (s: number[]) => void }> = [];
    const updatedTupleTailEntries: Array<{ tuple: number[][]; save: (t: number[][]) => void }> = [];

    const getBuiltinArrayByName = (name: string): ArrayLike<number> | null => {
      switch (name) {
        case 'close':
          return closeArr;
        case 'open':
          return openArr;
        case 'high':
          return highArr;
        case 'low':
          return lowArr;
        case 'volume':
          return volArr;
        case 'hl2':
          return hl2Arr;
        case 'hlc3':
          return hlc3Arr;
        case 'ohlc4':
          return ohlc4Arr;
        default: {
          const mappedSrc = meta.sourceInputVars.get(name);
          if (mappedSrc) return getBuiltinArrayByName(mappedSrc);
          return null;
        }
      }
    };

    const getSeriesArrayForExpr = (expr: ExprNode): ArrayLike<number> | null => {
      if (expr.kind === 'ident') {
        const builtin = getBuiltinArrayByName(expr.name);
        if (builtin) return builtin;
        const slot = expr.slot ?? varSlotIndex.get(expr.name);
        if (slot !== undefined) return varSeriesBySlot[slot] ?? null;
      } else if (expr.kind === 'member') {
        if (expr.path === 'strategy.position_size') return posSizeHistory;
        if (expr.path === 'strategy.closedtrades') return closedTradesHistory;
        if (expr.path === 'strategy.equity') return equityHistory;
      }
      return null;
    };

    const prepOutputFromTail = (prevTail: number[]): number[] => {
      const out = new Array<number>(wLen).fill(NaN);
      for (let k = 0; k < prevTail.length && k < tailLen; k++) {
        out[tailLen - prevTail.length + k] = prevTail[k];
      }
      return out;
    };

    const computeWindowSeriesWithFallback = (
      key: string,
      neededTail: number,
      builtinArr: ArrayLike<number>,
      fn: (arr: ArrayLike<number>) => number[],
      extraArr?: ArrayLike<number>,
      extraArr2?: ArrayLike<number>,
      fnMulti?: (
        a: ArrayLike<number>,
        b?: ArrayLike<number>,
        c?: ArrayLike<number>
      ) => number[][]
    ): { single?: number[]; tuple?: number[][] } => {
      if (neededTail <= tailLen || globalBarCount === 0) {
        // Tail already contains full lookback window
        if (fnMulti) {
          return { tuple: fnMulti(builtinArr, extraArr, extraArr2) };
        }
        return { single: fn(builtinArr) };
      }

      // Ultra-large lookback window (len > tailCap): keep per-key raw tail
      let entry = longWindowCache.get(key);
      if (!entry) {
        entry = { raw: [], outTails: [] };
        longWindowCache.set(key, entry);
      }
      const chunkRawLen = cLen;
      const prevRawLen = entry.raw.length;
      const combined = new Float64Array(prevRawLen + chunkRawLen);
      for (let k = 0; k < prevRawLen; k++) combined[k] = entry.raw[k];
      for (let k = 0; k < chunkRawLen; k++) combined[prevRawLen + k] = builtinArr[tailLen + k];

      let combExtra: Float64Array | undefined;
      if (extraArr) {
        const pr = entry.extraRaw ?? [];
        combExtra = new Float64Array(pr.length + chunkRawLen);
        for (let k = 0; k < pr.length; k++) combExtra[k] = pr[k];
        for (let k = 0; k < chunkRawLen; k++) combExtra[pr.length + k] = extraArr[tailLen + k];
      }
      let combExtra2: Float64Array | undefined;
      if (extraArr2) {
        const pr2 = entry.extraRaw2 ?? [];
        combExtra2 = new Float64Array(pr2.length + chunkRawLen);
        for (let k = 0; k < pr2.length; k++) combExtra2[k] = pr2[k];
        for (let k = 0; k < chunkRawLen; k++) combExtra2[pr2.length + k] = extraArr2[tailLen + k];
      }

      if (fnMulti) {
        const resTup = fnMulti(combined, combExtra, combExtra2);
        const mappedTup = resTup.map((arr, ti) => {
          const out = prepOutputFromTail(entry!.outTails[ti] ?? []);
          for (let k = 0; k < chunkRawLen; k++) out[tailLen + k] = arr[prevRawLen + k];
          return out;
        });
        updatedTupleTailEntries.push({
          tuple: mappedTup,
          save: (t) => {
            entry!.raw = tailSliceNumbers(combined, neededTail);
            if (combExtra) entry!.extraRaw = tailSliceNumbers(combExtra, neededTail);
            if (combExtra2) entry!.extraRaw2 = tailSliceNumbers(combExtra2, neededTail);
            entry!.outTails = t.map((x) => tailSliceNumbers(x, tailCap));
          },
        });
        return { tuple: mappedTup };
      } else {
        const resArr = fn(combined);
        const out = prepOutputFromTail(entry.outTails[0] ?? []);
        for (let k = 0; k < chunkRawLen; k++) out[tailLen + k] = resArr[prevRawLen + k];
        updatedTailEntries.push({
          series: out,
          save: (s) => {
            entry!.raw = tailSliceNumbers(combined, neededTail);
            entry!.outTails = [tailSliceNumbers(s, tailCap)];
          },
        });
        return { single: out };
      }
    };

    const baseCandles = chunk.baseCandles;
    const aggStart = chunk.aggStartSourceIdx;
    const aggEnd = chunk.aggEndSourceIdx;
    const hasBaseCandles = Boolean(baseCandles && aggStart && aggEnd);
    const tfSeconds = chunk.timeframeSeconds ?? config.timeframeSeconds ?? 0;

    const getBarCloseTime = (localIdx: number): number => {
      const cIdx = localIdx - tailLen;
      if (hasBaseCandles && cIdx >= 0) {
        const endIdx = aggEnd![cIdx];
        if (endIdx !== undefined && baseCandles![endIdx]) {
          return baseCandles![endIdx].time;
        }
      }
      if (tfSeconds > 1 && windowCandles[localIdx]) {
        return windowCandles[localIdx].time + tfSeconds - 1;
      }
      return windowCandles[localIdx].time;
    };

    const closeActivePosition = (
      localIdx: number,
      globalIdx: number,
      exitPrice: number,
      reason: Trade['exitReason'],
      exactExitTime?: number
    ) => {
      if (!execState.activePos) return;
      const pos = execState.activePos;
      const resolvedExitTime = exactExitTime ?? getBarCloseTime(localIdx);
      const dir = pos.side === 'long' ? 1 : -1;
      const grossPnl = (exitPrice - pos.entryPrice) * pos.qty * dir;
      const exitComm = Math.abs(exitPrice * pos.qty) * commRate;
      const netPnl = grossPnl - pos.entryCommission - exitComm;
      totalCommission += exitComm;
      cashEquity += grossPnl - exitComm;

      if (netPnl > 0) {
        winTradesCount++;
        grossProfitAcc += netPnl;
      } else {
        lossTradesCount++;
        grossLossAcc += Math.abs(netPnl);
      }

      // Online closed-trade statistics (Welford)
      closedCount++;
      const isLongClose = pos.side === 'long';
      if (isLongClose) longClosedCount++;
      else shortClosedCount++;
      closedNetSum += netPnl;
      if (netPnl > 0) {
        winsCount++;
        if (isLongClose) longWinsCount++;
        else shortWinsCount++;
        if (netPnl > largestWin) largestWin = netPnl;
        curWinStreak++;
        curLossStreak = 0;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
      } else {
        lossesCount++;
        if (isLongClose) longLossesCount++;
        else shortLossesCount++;
        if (netPnl < largestLoss) largestLoss = netPnl;
        curLossStreak++;
        curWinStreak = 0;
        if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
      }
      const r = netPnl / capBase;
      const delta = r - retMean;
      retMean += delta / closedCount;
      retM2 += delta * (r - retMean);
      if (r < 0) {
        downsideSqSum += r * r;
        downsideCount++;
      }

      const notional = Math.max(pos.entryPrice * pos.qty, 1e-9);
      const pnlPercent = (netPnl / notional) * 100;

      closedTradeRecords.push({
        entryPrice: pos.entryPrice,
        exitPrice,
        profit: netPnl,
        size: pos.side === 'long' ? pos.qty : -pos.qty,
        entryBar: pos.entryBar,
        exitBar: globalIdx,
        entryTime: pos.entryTime,
        exitTime: windowCandles[localIdx].time,
        commission: pos.entryCommission + exitComm,
      });

      const newTrade: Trade = {
        id: trades.length + 1,
        side: pos.side,
        entryBar: pos.entryBar,
        exitBar: globalIdx,
        entryTime: pos.entryTime,
        exitTime: windowCandles[localIdx].time,
        signalTime: pos.signalTime,
        exactExitTime: resolvedExitTime,
        entryPrice: pos.entryPrice,
        exitPrice,
        slPrice: pos.slPrice ?? exitPrice,
        tpPrice: pos.tpPrice ?? exitPrice,
        qty: pos.qty,
        pnl: netPnl,
        pnlPercent,
        commission: pos.entryCommission + exitComm,
        cumulativeEquity: cashEquity,
        exitReason: reason,
      };
      trades.push(newTrade);

      if (pos.slPrice !== null && pos.tpPrice !== null) {
        tradeBoxes.push({
          id: `box-${trades.length}`,
          side: pos.side,
          entryBar: pos.entryBar,
          exitBar: globalIdx,
          entryTime: pos.entryTime,
          exitTime: windowCandles[localIdx].time,
          signalTime: pos.signalTime,
          exactExitTime: resolvedExitTime,
          entryPrice: pos.entryPrice,
          slPrice: pos.slPrice,
          tpPrice: pos.tpPrice,
          slHit: reason === 'SL Hit',
          tpHit: reason === 'TP Hit',
          isOpen: false,
        });
        if (tradeBoxes.length > MAX_TRADE_BOXES) {
          tradeBoxes.splice(0, tradeBoxes.length - MAX_TRADE_BOXES);
        }
      }

      execState.activePos = null;
      execState.pendingExit = null;
    };

    const openPosition = (side: 'long' | 'short', qty: number, localIdx: number, globalIdx: number, entryId?: string) => {
      if (!Number.isFinite(qty) || qty <= 0) return;
      const entryPrice = closeArr[localIdx];
      const entryComm = Math.abs(entryPrice * qty) * commRate;
      totalCommission += entryComm;
      cashEquity -= entryComm;
      execState.activePos = {
        side,
        entryBar: globalIdx,
        entryTime: windowCandles[localIdx].time,
        signalTime: getBarCloseTime(localIdx),
        entryPrice,
        qty,
        slPrice: null,
        tpPrice: null,
        entryCommission: entryComm,
        entryId,
      };
    };

    const getOpenProfit = (localIdx: number): number => {
      if (!execState.activePos) return 0;
      const dir = execState.activePos.side === 'long' ? 1 : -1;
      return (closeArr[localIdx] - execState.activePos.entryPrice) * execState.activePos.qty * dir;
    };

    type LocalScope = Record<string, unknown> | null;

    let cachedDateBarIdx = -1;
    let cachedUtcDayIdx = -2147483648;
    let cachedYear = 0;
    let cachedMonth = 0;
    let cachedDay = 0;
    let cachedDow = 0;
    let cachedHour = 0;
    let cachedMinute = 0;
    let cachedSecond = 0;
    const ensureUtcDate = (barIdx: number) => {
      if (cachedDateBarIdx !== barIdx) {
        const unixSec = windowCandles[barIdx].time;
        const dayIdx = Math.floor(unixSec / 86400);
        if (dayIdx !== cachedUtcDayIdx) {
          const d = new Date(dayIdx * 86400000);
          cachedYear = d.getUTCFullYear();
          cachedMonth = d.getUTCMonth() + 1;
          cachedDay = d.getUTCDate();
          cachedDow = d.getUTCDay() + 1;
          cachedUtcDayIdx = dayIdx;
        }
        const secInDay = unixSec - dayIdx * 86400;
        cachedHour = (secInDay / 3600) | 0;
        cachedMinute = ((secInDay - cachedHour * 3600) / 60) | 0;
        cachedSecond = (secInDay % 60) | 0;
        cachedDateBarIdx = barIdx;
      }
    };

    const evalExpr = (node: ExprNode, localScope: LocalScope, barIdx: number): unknown => {
      switch (node.kind) {
        case 'literal':
          return node.value;

        case 'array': {
          const out = new Array<unknown>(node.items.length);
          for (let i = 0; i < node.items.length; i++) {
            out[i] = evalExpr(node.items[i], localScope, barIdx);
          }
          return out;
        }

        case 'ident': {
          const name = node.name;
          if (localScope !== null && name in localScope) {
            return localScope[name];
          }
          if (node.slot !== undefined) {
            return varValues[node.slot];
          }
          switch (node.builtinId) {
            case 1:
              return openArr[barIdx];
            case 2:
              return highArr[barIdx];
            case 3:
              return lowArr[barIdx];
            case 4:
              return closeArr[barIdx];
            case 5:
              return volArr[barIdx];
            case 6:
              return hl2Arr[barIdx];
            case 7:
              return hlc3Arr[barIdx];
            case 8:
              return ohlc4Arr[barIdx];
            case 9:
              return windowCandles[barIdx].time * 1000;
            case 10:
              return windowCandles[barIdx].time * 1000;
            case 11:
              return barIdx + globalOffset;
            case 12:
              return barIdx + globalOffset;
            case 13:
              ensureUtcDate(barIdx);
              return cachedYear;
            case 14:
              ensureUtcDate(barIdx);
              return cachedMonth;
            case 15:
              ensureUtcDate(barIdx);
              return cachedDay;
            case 16:
              ensureUtcDate(barIdx);
              return cachedDow;
            case 17:
              ensureUtcDate(barIdx);
              return cachedHour;
            case 18:
              ensureUtcDate(barIdx);
              return cachedMinute;
            case 19:
              ensureUtcDate(barIdx);
              return cachedSecond;
            default: {
              const slot = varSlotIndex.get(name);
              if (slot !== undefined) return varValues[slot];
              return undefined;
            }
          }
        }

        case 'index': {
          const offsetRaw = toNum(evalExpr(node.index, localScope, barIdx));
          const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
          const targetBar = barIdx - offset;
          if (targetBar < 0) return NaN;
          const arr = getSeriesArrayForExpr(node.target);
          if (arr) return arr[targetBar];
          return evalExpr(node.target, localScope, targetBar);
        }

        case 'member': {
          switch (node.memberKind) {
            case MemberKind.SyminfoMintick:
              return config.mintick;
            case MemberKind.SyminfoPointvalue:
              return 1;
            case MemberKind.SyminfoTimezone:
              return 'UTC';
            case MemberKind.SyminfoTicker:
              return config.name;
            case MemberKind.TimeframePeriod:
              return config.timeframeLabel;
            case MemberKind.StrategyLong:
              return 'long';
            case MemberKind.StrategyShort:
              return 'short';
            case MemberKind.StrategyCash:
              return 'cash';
            case MemberKind.StrategyFixed:
              return 'fixed';
            case MemberKind.StrategyPercentOfEquity:
              return 'percent_of_equity';
            case MemberKind.StrategyCommissionPercent:
              return 'commission.percent';
            case MemberKind.CurrencyNone:
              return 'NONE';
            case MemberKind.BarstateIsLast:
              return Boolean(chunk.isFinalChunk) && barIdx === wLen - 1;
            case MemberKind.BarstateIsFirst:
              return barIdx + globalOffset === 0;
            case MemberKind.BarstateTrue:
              return true;
            case MemberKind.BarstateFalse:
              return false;
            case MemberKind.StrategyInitialCapital:
              return meta.initialCapital;
            case MemberKind.StrategyPositionSize:
              if (!execState.activePos) return 0;
              return execState.activePos.side === 'long'
                ? execState.activePos.qty
                : -execState.activePos.qty;
            case MemberKind.StrategyPositionAvgPrice:
              return execState.activePos ? execState.activePos.entryPrice : NaN;
            case MemberKind.StrategyOpenProfit:
              return getOpenProfit(barIdx);
            case MemberKind.StrategyEquity:
              return cashEquity + getOpenProfit(barIdx);
            case MemberKind.StrategyNetProfit:
              return cashEquity - meta.initialCapital;
            case MemberKind.StrategyGrossProfit:
              return grossProfitAcc;
            case MemberKind.StrategyGrossLoss:
              return grossLossAcc;
            case MemberKind.StrategyClosedTrades:
              return closedTradeRecords.length;
            case MemberKind.StrategyOpenTrades:
              return execState.activePos ? 1 : 0;
            case MemberKind.StrategyWinTrades:
              return winTradesCount;
            case MemberKind.StrategyLossTrades:
              return lossTradesCount;
            case MemberKind.TaTr: {
              let tr = taBuiltinCache.get('__ta_tr');
              if (!tr) {
                tr = prepOutputFromTail(trCursor.tail);
                trueRangeChunk(windowCandles, tailLen, trCursor, tr);
                taBuiltinCache.set('__ta_tr', tr);
                updatedTailEntries.push({
                  series: tr,
                  save: (s) => {
                    trCursor.tail = tailSliceNumbers(s, tailCap);
                  },
                });
              }
              return tr[barIdx];
            }
            case MemberKind.DowSunday:
              return 1;
            case MemberKind.DowMonday:
              return 2;
            case MemberKind.DowTuesday:
              return 3;
            case MemberKind.DowWednesday:
              return 4;
            case MemberKind.DowThursday:
              return 5;
            case MemberKind.DowFriday:
              return 6;
            case MemberKind.DowSaturday:
              return 7;
            default:
              return PLOT_COLORS[node.path] ?? node.path;
          }
        }

        case 'unary': {
          const v = evalExpr(node.arg, localScope, barIdx);
          if (node.op === '-') return -toNum(v);
          if (node.op === '+') return +toNum(v);
          if (node.op === 'not') return !toBool(v);
          return v;
        }

        case 'binary': {
          if (node.op === 'and') {
            return toBool(evalExpr(node.left, localScope, barIdx))
              ? toBool(evalExpr(node.right, localScope, barIdx))
              : false;
          }
          if (node.op === 'or') {
            return toBool(evalExpr(node.left, localScope, barIdx))
              ? true
              : toBool(evalExpr(node.right, localScope, barIdx));
          }

          const lVal = evalExpr(node.left, localScope, barIdx);
          const rVal = evalExpr(node.right, localScope, barIdx);

          if (node.op === '+' && (typeof lVal === 'string' || typeof rVal === 'string')) {
            return `${lVal ?? ''}${rVal ?? ''}`;
          }

          const l = toNum(lVal);
          const r = toNum(rVal);

          switch (node.op) {
            case '+':
              return l + r;
            case '-':
              return l - r;
            case '*':
              return l * r;
            case '/':
              return r === 0 ? NaN : l / r;
            case '%':
              return r === 0 ? NaN : l % r;
            case '<':
              return l < r;
            case '<=':
              return l <= r;
            case '>':
              return l > r;
            case '>=':
              return l >= r;
            case '==':
              return typeof lVal === 'string' || typeof rVal === 'string'
                ? lVal === rVal
                : typeof lVal === 'boolean' && typeof rVal === 'boolean'
                  ? lVal === rVal
                  : l === r;
            case '!=':
              return typeof lVal === 'string' || typeof rVal === 'string'
                ? lVal !== rVal
                : typeof lVal === 'boolean' && typeof rVal === 'boolean'
                  ? lVal !== rVal
                  : l !== r;
          }
          return NaN;
        }

        case 'ternary': {
          const cond = toBool(evalExpr(node.cond, localScope, barIdx));
          return cond
            ? evalExpr(node.thenExpr, localScope, barIdx)
            : evalExpr(node.elseExpr, localScope, barIdx);
        }

        case 'if_expr': {
          for (const br of node.branches) {
            if (br.cond === null || toBool(evalExpr(br.cond, localScope, barIdx))) {
              let last: unknown = undefined;
              for (const sub of br.body) {
                last = execStmt(sub, localScope, barIdx);
              }
              return last;
            }
          }
          return NaN;
        }

        case 'call': {
          switch (node.callKind) {
            case CallKind.InputSource: {
              const defNode = node.kwArgs['defval'] ?? node.posArgs[0];
              if (defNode) return evalExpr(defNode, localScope, barIdx);
              return closeArr[barIdx];
            }

            case CallKind.InputGeneric: {
              const defNode = node.kwArgs['defval'] ?? node.posArgs[0];
              return defNode ? evalExpr(defNode, localScope, barIdx) : undefined;
            }

            case CallKind.Noop:
              return undefined;

            case CallKind.Plot: {
              const serNode = node.kwArgs['series'] ?? node.posArgs[0];
              const val = serNode ? toNum(evalExpr(serNode, localScope, barIdx)) : NaN;
              let series = plotArr[node.id];
              if (!series) {
                const tNode = node.kwArgs['title'] ?? node.posArgs[1];
                const cNode = node.kwArgs['color'] ?? node.posArgs[2];
                const titleArg = tNode ? evalExpr(tNode, localScope, barIdx) : undefined;
                const colorArg = cNode ? evalExpr(cNode, localScope, barIdx) : undefined;
                const title = typeof titleArg === 'string' && titleArg ? titleArg : `Plot ${node.id + 1}`;
                const color =
                  typeof colorArg === 'string' && colorArg.startsWith('#')
                    ? colorArg
                    : '#d1d4dc';
                series = {
                  id: `plot_${node.id}`,
                  title,
                  color,
                  overlay: meta.overlay,
                  data: [],
                };
                plotArr[node.id] = series;
                plotMap.set(node.id, series);
              }
              const globalBar = barIdx + globalOffset;
              if (
                Number.isFinite(val) &&
                (plotStride === 1 || globalBar % plotStride === 0 || (Boolean(chunk.isFinalChunk) && barIdx === wLen - 1))
              ) {
                series.data.push({ time: windowCandles[barIdx].time, value: val });
              }
              return undefined;
            }

            case CallKind.Hline: {
              if (barIdx + globalOffset === 0) {
                const pNode = node.kwArgs['price'] ?? node.posArgs[0];
                const tNode = node.kwArgs['title'] ?? node.posArgs[1];
                const cNode = node.kwArgs['color'] ?? node.posArgs[2];
                const price = toNum(pNode ? evalExpr(pNode, localScope, barIdx) : NaN);
                const title = String((tNode ? evalExpr(tNode, localScope, barIdx) : undefined) ?? 'Level');
                const color = String((cNode ? evalExpr(cNode, localScope, barIdx) : undefined) ?? '#758696');
                if (Number.isFinite(price)) {
                  hlineList.push({ price, title, color });
                }
              }
              return undefined;
            }

            case CallKind.ColorFn: {
              const c0 = node.posArgs[0];
              const base = String((c0 ? evalExpr(c0, localScope, barIdx) : undefined) ?? '#2962FF');
              return PLOT_COLORS[base] ?? (base.startsWith('#') ? base : '#2962FF');
            }

            case CallKind.Timestamp: {
              const p0 = node.posArgs[0];
              const first = p0 ? evalExpr(p0, localScope, barIdx) : undefined;
              let y: number, m: number, d: number, hh = 0, mm = 0;
              if (typeof first === 'string') {
                y = toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN);
                m = toNum(node.posArgs[2] ? evalExpr(node.posArgs[2], localScope, barIdx) : NaN);
                d = toNum(node.posArgs[3] ? evalExpr(node.posArgs[3], localScope, barIdx) : NaN);
                hh = toNum(node.posArgs[4] ? evalExpr(node.posArgs[4], localScope, barIdx) : 0);
                mm = toNum(node.posArgs[5] ? evalExpr(node.posArgs[5], localScope, barIdx) : 0);
              } else {
                y = toNum(first);
                m = toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN);
                d = toNum(node.posArgs[2] ? evalExpr(node.posArgs[2], localScope, barIdx) : NaN);
                hh = toNum(node.posArgs[3] ? evalExpr(node.posArgs[3], localScope, barIdx) : 0);
                mm = toNum(node.posArgs[4] ? evalExpr(node.posArgs[4], localScope, barIdx) : 0);
              }
              const cached = tsMemoArr[node.id];
              let ms: number;
              if (cached && cached.y === y && cached.m === m && cached.d === d && cached.hh === hh && cached.mm === mm) {
                ms = cached.ms;
              } else {
                ms = Date.UTC(
                  Number.isFinite(y) ? y : 2000,
                  (Number.isFinite(m) ? m : 1) - 1,
                  Number.isFinite(d) ? d : 1,
                  Number.isFinite(hh) ? hh : 0,
                  Number.isFinite(mm) ? mm : 0,
                  0
                );
                tsMemoArr[node.id] = { y, m, d, hh, mm, ms };
              }
              if (barIdx + globalOffset === 0 && Number.isFinite(ms)) {
                observedTimestamps.push(ms);
              }
              return ms;
            }

            case CallKind.MathAbs:
              return Math.abs(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathRound:
              return Math.round(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathRoundToMintick: {
              const v = toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN);
              return Number.isFinite(v) ? Math.round(v / config.mintick) * config.mintick : NaN;
            }
            case CallKind.MathFloor:
              return Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathCeil:
              return Math.ceil(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathSqrt:
              return Math.sqrt(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathLog:
              return Math.log(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathLog10:
              return Math.log10(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathExp:
              return Math.exp(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathSin:
              return Math.sin(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathCos:
              return Math.cos(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathTan:
              return Math.tan(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathSign:
              return Math.sign(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
            case CallKind.MathPow:
              return Math.pow(
                toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN),
                toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN)
              );
            case CallKind.MathAvg: {
              let sum = 0;
              for (let k = 0; k < node.args.length; k++) {
                sum += toNum(evalExpr(node.args[k].expr, localScope, barIdx));
              }
              return node.args.length > 0 ? sum / node.args.length : NaN;
            }
            case CallKind.MathMax: {
              let m = -Infinity;
              for (let k = 0; k < node.args.length; k++) {
                const v = toNum(evalExpr(node.args[k].expr, localScope, barIdx));
                if (Number.isNaN(v)) return NaN;
                if (v > m) m = v;
              }
              return m;
            }
            case CallKind.MathMin: {
              let m = Infinity;
              for (let k = 0; k < node.args.length; k++) {
                const v = toNum(evalExpr(node.args[k].expr, localScope, barIdx));
                if (Number.isNaN(v)) return NaN;
                if (v < m) m = v;
              }
              return m;
            }

            case CallKind.StrToString: {
              const val = node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : undefined;
              if (typeof val === 'number') {
                return Number.isFinite(val) ? val.toFixed(config.precision) : 'NaN';
              }
              return String(val ?? '');
            }
            case CallKind.Nz: {
              const val = node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : undefined;
              if (val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val))) {
                return node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : 0;
              }
              return val;
            }
            case CallKind.Na: {
              const val = node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : undefined;
              return val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val));
            }

            case CallKind.TaMacd: {
              const srcNode = node.kwArgs['source'] ?? node.posArgs[0];
              const fNode = node.kwArgs['fastlen'] ?? node.posArgs[1];
              const sNode = node.kwArgs['slowlen'] ?? node.posArgs[2];
              const gNode = node.kwArgs['siglen'] ?? node.posArgs[3];
              const fastLen = Math.max(1, Math.floor(toNum(fNode ? evalExpr(fNode, localScope, barIdx) : 12)));
              const slowLen = Math.max(1, Math.floor(toNum(sNode ? evalExpr(sNode, localScope, barIdx) : 26)));
              const sigLen = Math.max(1, Math.floor(toNum(gNode ? evalExpr(gNode, localScope, barIdx) : 9)));
              const srcName = srcNode?.kind === 'ident' ? (meta.sourceInputVars.get(srcNode.name) ?? srcNode.name) : 'close';
              const srcArr = getBuiltinArrayByName(srcName) ?? closeArr;
              const key = `macd_${srcName}_${fastLen}_${slowLen}_${sigLen}`;
              let tup = taTupleCache.get(key);
              if (!tup) {
                let entry = macdCursors.get(key);
                if (!entry) {
                  entry = { cursor: createMacdCursor(), tails: [[], [], []] };
                  macdCursors.set(key, entry);
                }
                const out0 = prepOutputFromTail(entry.tails[0]);
                const out1 = prepOutputFromTail(entry.tails[1]);
                const out2 = prepOutputFromTail(entry.tails[2]);
                tup = macdChunk(srcArr, tailLen, fastLen, slowLen, sigLen, entry.cursor, [out0, out1, out2]);
                taTupleCache.set(key, tup);
                updatedTupleTailEntries.push({
                  tuple: tup,
                  save: (t) => {
                    entry!.tails = [
                      tailSliceNumbers(t[0], tailCap),
                      tailSliceNumbers(t[1], tailCap),
                      tailSliceNumbers(t[2], tailCap),
                    ];
                  },
                });
              }
              return [tup[0][barIdx], tup[1][barIdx], tup[2][barIdx]];
            }

            case CallKind.TaBb: {
              const srcNode = node.kwArgs['series'] ?? node.posArgs[0];
              const lNode = node.kwArgs['length'] ?? node.posArgs[1];
              const mNode = node.kwArgs['mult'] ?? node.posArgs[2];
              const len = Math.max(1, Math.floor(toNum(lNode ? evalExpr(lNode, localScope, barIdx) : 20)));
              const mult = toNum(mNode ? evalExpr(mNode, localScope, barIdx) : 2);
              const srcName = srcNode?.kind === 'ident' ? (meta.sourceInputVars.get(srcNode.name) ?? srcNode.name) : 'close';
              const srcArr = getBuiltinArrayByName(srcName) ?? closeArr;
              const key = `bb_${srcName}_${len}_${mult}`;
              let tup = taTupleCache.get(key);
              if (!tup) {
                tup = computeWindowSeriesWithFallback(
                  key,
                  len + 2,
                  srcArr,
                  () => [],
                  undefined,
                  undefined,
                  (a) => bbSeries(a, len, mult)
                ).tuple!;
                taTupleCache.set(key, tup);
              }
              return [tup[0][barIdx], tup[1][barIdx], tup[2][barIdx]];
            }

            case CallKind.TaSupertrend: {
              const fNode = node.kwArgs['factor'] ?? node.posArgs[0];
              const aNode = node.kwArgs['atrPeriod'] ?? node.posArgs[1];
              const factor = toNum(fNode ? evalExpr(fNode, localScope, barIdx) : 3);
              const atrPeriod = Math.max(1, Math.floor(toNum(aNode ? evalExpr(aNode, localScope, barIdx) : 10)));
              const key = `st_${factor}_${atrPeriod}`;
              let tup = taTupleCache.get(key);
              if (!tup) {
                let entry = supertrendCursors.get(key);
                if (!entry) {
                  entry = { cursor: createSupertrendCursor(), tails: [[], []] };
                  supertrendCursors.set(key, entry);
                }
                const out0 = prepOutputFromTail(entry.tails[0]);
                const out1 = prepOutputFromTail(entry.tails[1]);
                tup = supertrendChunk(windowCandles, tailLen, factor, atrPeriod, entry.cursor, [out0, out1]);
                taTupleCache.set(key, tup);
                updatedTupleTailEntries.push({
                  tuple: tup,
                  save: (t) => {
                    entry!.tails = [
                      tailSliceNumbers(t[0], tailCap),
                      tailSliceNumbers(t[1], tailCap),
                    ];
                  },
                });
              }
              return [tup[0][barIdx], tup[1][barIdx]];
            }

            case CallKind.TaStoch: {
              const lNode = node.kwArgs['length'] ?? node.posArgs[3];
              const len = Math.max(1, Math.floor(toNum(lNode ? evalExpr(lNode, localScope, barIdx) : 14)));
              const key = `stoch_${len}`;
              let series = taBuiltinCache.get(key);
              if (!series) {
                series = computeWindowSeriesWithFallback(
                  key,
                  len + 2,
                  closeArr,
                  () => [],
                  highArr,
                  lowArr,
                  (cA, hA, lA) => [stochSeries(cA, hA!, lA!, len)]
                ).tuple![0];
                taBuiltinCache.set(key, series);
              }
              return series[barIdx];
            }

            case CallKind.TaCum: {
              const srcNode = node.posArgs[0];
              const builtinName = srcNode?.kind === 'ident' ? (meta.sourceInputVars.get(srcNode.name) ?? srcNode.name) : null;
              const builtin = builtinName ? getBuiltinArrayByName(builtinName) : null;
              if (builtin && builtinName) {
                const key = `cum_${builtinName}`;
                let s = taBuiltinCache.get(key);
                if (!s) {
                  let entry = cumCursors.get(key);
                  if (!entry) {
                    entry = { cursor: createCumCursor(), tail: [] };
                    cumCursors.set(key, entry);
                  }
                  const out = prepOutputFromTail(entry.tail);
                  s = cumChunk(builtin, tailLen, entry.cursor, out);
                  taBuiltinCache.set(key, s);
                  updatedTailEntries.push({
                    series: s,
                    save: (arr) => {
                      entry!.tail = tailSliceNumbers(arr, tailCap);
                    },
                  });
                }
                return s[barIdx];
              }
              const gBar = barIdx + globalOffset;
              let st = incTaStatesArr[node.id];
              if (!st) {
                st = createStreamingIncState('ta.cum', 1);
                st.val = 0;
                incTaStatesArr[node.id] = st;
              }
              if (st.lastGlobalBar >= gBar && st.lastGlobalBar - gBar < 64) {
                return st.recentRing[gBar & 63];
              }
              const v = toNum(srcNode ? evalExpr(srcNode, localScope, barIdx) : NaN);
              if (Number.isFinite(v)) st.val += v;
              st.lastGlobalBar = gBar;
              st.recentRing[gBar & 63] = st.val;
              return st.val;
            }

            case CallKind.TaBarsSince: {
              const gBar = barIdx + globalOffset;
              let st = incTaStatesArr[node.id];
              if (!st) {
                st = createStreamingIncState('ta.barssince', 1);
                incTaStatesArr[node.id] = st;
              }
              if (st.lastGlobalBar >= gBar && st.lastGlobalBar - gBar < 64) {
                return st.recentRing[gBar & 63];
              }
              const cond = toBool(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : false);
              if (cond) st.sinceCount = 0;
              else if (Number.isFinite(st.sinceCount)) st.sinceCount++;
              st.lastGlobalBar = gBar;
              st.recentRing[gBar & 63] = st.sinceCount;
              return st.sinceCount;
            }

            case CallKind.TaValueWhen: {
              const gBar = barIdx + globalOffset;
              let st = incTaStatesArr[node.id];
              if (!st) {
                st = createStreamingIncState('ta.valuewhen', 1);
                st.matchedVals = [];
                incTaStatesArr[node.id] = st;
              }
              const occ = Math.max(0, Math.floor(toNum(node.posArgs[2] ? evalExpr(node.posArgs[2], localScope, barIdx) : 0)));
              if (st.lastGlobalBar !== gBar) {
                const cond = toBool(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : false);
                const srcVal = toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : NaN);
                if (cond) {
                  st.matchedVals!.unshift(srcVal);
                  if (st.matchedVals!.length > 64) st.matchedVals!.pop();
                }
                st.lastGlobalBar = gBar;
              }
              return st.matchedVals![occ] ?? NaN;
            }

            case CallKind.TaAtr: {
              const lenNode = node.kwArgs['length'] ?? node.posArgs[0];
              const len = Math.max(1, Math.floor(toNum(lenNode ? evalExpr(lenNode, localScope, barIdx) : NaN)));
              const cached = callFastCacheArr[node.id];
              if (cached && cached.len === len) {
                return cached.series[barIdx];
              }
              const key = `atr_${len}`;
              let series = taBuiltinCache.get(key);
              if (!series) {
                let entry = atrCursors.get(key);
                if (!entry) {
                  entry = { cursor: createAtrCursor(), tail: [] };
                  atrCursors.set(key, entry);
                }
                const out = prepOutputFromTail(entry.tail);
                series = atrChunk(windowCandles, tailLen, len, entry.cursor, out);
                taBuiltinCache.set(key, series);
                updatedTailEntries.push({
                  series,
                  save: (arr) => {
                    entry!.tail = tailSliceNumbers(arr, tailCap);
                  },
                });
              }
              callFastCacheArr[node.id] = { builtinName: 'atr', len, series };
              return series[barIdx];
            }

            case CallKind.TaEma:
            case CallKind.TaSma:
            case CallKind.TaRma:
            case CallKind.TaWma:
            case CallKind.TaVwma:
            case CallKind.TaHma:
            case CallKind.TaRsi:
            case CallKind.TaStdev:
            case CallKind.TaHighest:
            case CallKind.TaLowest:
            case CallKind.TaChangeOrMom:
            case CallKind.TaRoc:
            case CallKind.MathSum: {
              const ck = node.callKind!;
              const isChangeLike = ck === CallKind.TaChangeOrMom || ck === CallKind.TaRoc;
              const srcNode = node.kwArgs['source'] ?? node.posArgs[0];
              const lenNode = node.kwArgs['length'] ?? node.posArgs[1];
              const len = Math.max(
                1,
                Math.floor(toNum(lenNode ? evalExpr(lenNode, localScope, barIdx) : isChangeLike ? 1 : 14))
              );

              const builtinName = srcNode?.kind === 'ident' ? (meta.sourceInputVars.get(srcNode.name) ?? srcNode.name) : null;
              const builtinArr = builtinName ? getBuiltinArrayByName(builtinName) : null;

              if (builtinArr && builtinName) {
                const fast = callFastCacheArr[node.id];
                if (fast && fast.len === len && fast.builtinName === builtinName) {
                  return fast.series[barIdx];
                }
                const globalKey = `${node.calleePath}_${builtinName}_${len}`;
                let series = taBuiltinCache.get(globalKey);
                if (!series) {
                  if (ck === CallKind.TaEma) {
                    let entry = emaCursors.get(globalKey);
                    if (!entry) {
                      entry = { cursor: createEmaRmaCursor(), tail: [] };
                      emaCursors.set(globalKey, entry);
                    }
                    const out = prepOutputFromTail(entry.tail);
                    series = emaChunk(builtinArr, tailLen, len, entry.cursor, out);
                    updatedTailEntries.push({
                      series,
                      save: (arr) => {
                        entry!.tail = tailSliceNumbers(arr, tailCap);
                      },
                    });
                  } else if (ck === CallKind.TaRma) {
                    let entry = rmaCursors.get(globalKey);
                    if (!entry) {
                      entry = { cursor: createEmaRmaCursor(), tail: [] };
                      rmaCursors.set(globalKey, entry);
                    }
                    const out = prepOutputFromTail(entry.tail);
                    series = rmaChunk(builtinArr, tailLen, len, entry.cursor, out);
                    updatedTailEntries.push({
                      series,
                      save: (arr) => {
                        entry!.tail = tailSliceNumbers(arr, tailCap);
                      },
                    });
                  } else if (ck === CallKind.TaRsi) {
                    let entry = rsiCursors.get(globalKey);
                    if (!entry) {
                      entry = { cursor: createRsiCursor(), tail: [] };
                      rsiCursors.set(globalKey, entry);
                    }
                    const out = prepOutputFromTail(entry.tail);
                    series = rsiChunk(builtinArr, tailLen, len, entry.cursor, out);
                    updatedTailEntries.push({
                      series,
                      save: (arr) => {
                        entry!.tail = tailSliceNumbers(arr, tailCap);
                      },
                    });
                  } else {
                    const neededTail =
                      ck === CallKind.TaHma
                        ? len + Math.max(1, Math.round(Math.sqrt(len))) + 4
                        : len + 2;
                    if (ck === CallKind.TaVwma) {
                      series = computeWindowSeriesWithFallback(
                        globalKey,
                        neededTail,
                        builtinArr,
                        () => [],
                        volArr,
                        undefined,
                        (a, vA) => [vwmaSeries(a, vA!, len)]
                      ).tuple![0];
                    } else {
                      series = computeWindowSeriesWithFallback(globalKey, neededTail, builtinArr, (a) => {
                        switch (ck) {
                          case CallKind.TaSma: return smaSeries(a, len);
                          case CallKind.TaWma: return wmaSeries(a, len);
                          case CallKind.TaHma: return hmaSeries(a, len);
                          case CallKind.TaStdev: return stdevSeries(a, len);
                          case CallKind.TaHighest: return highestSeries(a, len);
                          case CallKind.TaLowest: return lowestSeries(a, len);
                          case CallKind.TaChangeOrMom: return changeSeries(a, len);
                          case CallKind.TaRoc: return rocSeries(a, len);
                          case CallKind.MathSum: return sumSeries(a, len);
                          default: return [];
                        }
                      }).single;
                    }
                  }
                  if (series) taBuiltinCache.set(globalKey, series);
                }
                if (series) {
                  callFastCacheArr[node.id] = { builtinName, len, series };
                  return series[barIdx];
                }
              }

              const gBar = barIdx + globalOffset;
              let inc = incTaStatesArr[node.id];
              if (!inc || inc.len !== len) {
                inc = createStreamingIncState(node.calleePath, len);
                incTaStatesArr[node.id] = inc;
              }
              if (inc.lastGlobalBar >= gBar && inc.lastGlobalBar - gBar < 64) {
                return inc.recentRing[gBar & 63];
              }
              const val = toNum(srcNode ? evalExpr(srcNode, localScope, barIdx) : NaN);
              const outVal = stepIncrementalTa(inc, val);
              inc.lastGlobalBar = gBar;
              inc.recentRing[gBar & 63] = outVal;
              return outVal;
            }

            case CallKind.TaCrossover:
            case CallKind.TaCrossunder:
            case CallKind.TaCross: {
              const ck = node.callKind!;
              const nodeA = node.posArgs[0];
              const nodeB = node.posArgs[1];
              const arrA = nodeA ? getSeriesArrayForExpr(nodeA) : null;
              const arrB = nodeB ? getSeriesArrayForExpr(nodeB) : null;
              if (arrA) {
                const valB = arrB ?? toNum(nodeB ? evalExpr(nodeB, localScope, barIdx) : NaN);
                if (ck === CallKind.TaCrossover) return crossoverAt(arrA, valB, barIdx);
                if (ck === CallKind.TaCrossunder) return crossunderAt(arrA, valB, barIdx);
                return crossoverAt(arrA, valB, barIdx) || crossunderAt(arrA, valB, barIdx);
              }
              if (barIdx <= 0 || !nodeA || !nodeB) return false;
              const curA = toNum(evalExpr(nodeA, localScope, barIdx));
              const prevA = toNum(evalExpr(nodeA, localScope, barIdx - 1));
              const curB = toNum(evalExpr(nodeB, localScope, barIdx));
              const prevB = toNum(evalExpr(nodeB, localScope, barIdx - 1));
              if (!Number.isFinite(curA) || !Number.isFinite(prevA) || !Number.isFinite(curB) || !Number.isFinite(prevB)) {
                return false;
              }
              if (ck === CallKind.TaCrossover) return prevA <= prevB && curA > curB;
              if (ck === CallKind.TaCrossunder) return prevA >= prevB && curA < curB;
              return (prevA <= prevB && curA > curB) || (prevA >= prevB && curA < curB);
            }

            case CallKind.TaRising:
            case CallKind.TaFalling: {
              const srcNode = node.posArgs[0];
              const len = Math.max(1, Math.floor(toNum(node.posArgs[1] ? evalExpr(node.posArgs[1], localScope, barIdx) : 1)));
              const arr = srcNode ? getSeriesArrayForExpr(srcNode) : null;
              if (!arr || barIdx < len) return false;
              const cur = arr[barIdx];
              if (!Number.isFinite(cur)) return false;
              const isRising = node.callKind === CallKind.TaRising;
              for (let k = 1; k <= len; k++) {
                const prev = arr[barIdx - k];
                if (!Number.isFinite(prev)) return false;
                if (isRising ? cur <= prev : cur >= prev) return false;
              }
              return true;
            }

            case CallKind.ClosedEntryPrice: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.entryPrice ?? NaN;
            }
            case CallKind.ClosedExitPrice: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.exitPrice ?? NaN;
            }
            case CallKind.ClosedProfit: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.profit ?? NaN;
            }
            case CallKind.ClosedSize: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.size ?? NaN;
            }
            case CallKind.ClosedEntryBarIndex: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.entryBar ?? NaN;
            }
            case CallKind.ClosedExitBarIndex: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.exitBar ?? NaN;
            }
            case CallKind.ClosedEntryTime: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx] ? closedTradeRecords[idx].entryTime * 1000 : NaN;
            }
            case CallKind.ClosedExitTime: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx] ? closedTradeRecords[idx].exitTime * 1000 : NaN;
            }
            case CallKind.ClosedCommission: {
              const idx = Math.floor(toNum(node.posArgs[0] ? evalExpr(node.posArgs[0], localScope, barIdx) : NaN));
              return closedTradeRecords[idx]?.commission ?? NaN;
            }

            case CallKind.StrategyEntry: {
              const whenNode = node.kwArgs['when'];
              if (whenNode && !toBool(evalExpr(whenNode, localScope, barIdx))) {
                return undefined;
              }
              const idNode = node.kwArgs['id'] ?? node.posArgs[0];
              const entryId = idNode ? String(evalExpr(idNode, localScope, barIdx) ?? '') : undefined;
              const dNode = node.kwArgs['direction'] ?? node.posArgs[1];
              const dir = String((dNode ? evalExpr(dNode, localScope, barIdx) : undefined) ?? 'long');
              const qtyNode = node.kwArgs['qty'] ?? node.posArgs[2];
              const qtyPctNode = node.kwArgs['qty_percent'];
              const barClose = Math.max(closeArr[barIdx], 1e-9);
              let qty: number;
              if (qtyNode) {
                const qVal = toNum(evalExpr(qtyNode, localScope, barIdx));
                if (!Number.isFinite(qVal) || qVal <= 0) {
                  return undefined;
                }
                qty = qVal;
              } else if (qtyPctNode) {
                const qPct = toNum(evalExpr(qtyPctNode, localScope, barIdx));
                if (!Number.isFinite(qPct) || qPct <= 0) {
                  return undefined;
                }
                qty = Math.max(0.01, (cashEquity * (qPct / 100)) / barClose);
              } else if (meta.defaultQtyType === 'fixed') {
                qty = Math.max(0.0001, meta.defaultQtyValue);
              } else if (meta.defaultQtyType === 'cash') {
                qty = Math.max(0.01, meta.defaultQtyValue / barClose);
              } else {
                qty = Math.max(0.01, (cashEquity * (meta.defaultQtyValue / 100)) / barClose);
              }

              const side: 'long' | 'short' = dir === 'short' ? 'short' : 'long';
              const gBar = barIdx + globalOffset;
              if (execState.activePos && execState.activePos.side !== side) {
                closeActivePosition(barIdx, gBar, closeArr[barIdx], 'Reverse', getBarCloseTime(barIdx));
              }
              if (!execState.activePos) {
                openPosition(side, qty, barIdx, gBar, entryId);
              }
              return undefined;
            }

            case CallKind.StrategyExit: {
              const whenNode = node.kwArgs['when'];
              if (whenNode && !toBool(evalExpr(whenNode, localScope, barIdx))) {
                return undefined;
              }
              const fromEntryNode = node.kwArgs['from_entry'] ?? node.posArgs[1];
              const fromEntry = fromEntryNode
                ? String(evalExpr(fromEntryNode, localScope, barIdx) ?? '')
                : '';

              const pNode = node.kwArgs['profit'];
              const lNode = node.kwArgs['loss'];
              const limNode = node.kwArgs['limit'];
              const stpNode = node.kwArgs['stop'];
              const profitPts = pNode ? evalExpr(pNode, localScope, barIdx) : undefined;
              const lossPts = lNode ? evalExpr(lNode, localScope, barIdx) : undefined;
              const limitPrice = limNode ? evalExpr(limNode, localScope, barIdx) : undefined;
              const stopPrice = stpNode ? evalExpr(stpNode, localScope, barIdx) : undefined;

              const pPts = profitPts !== undefined ? toNum(profitPts) : NaN;
              const lPts = lossPts !== undefined ? toNum(lossPts) : NaN;
              const resolvedProfit = Number.isFinite(pPts) && pPts > 0 ? pPts : null;
              const resolvedLoss = Number.isFinite(lPts) && lPts > 0 ? lPts : null;
              if (execState.pendingExit) {
                if (resolvedProfit !== null) execState.pendingExit.profitPoints = resolvedProfit;
                if (resolvedLoss !== null) execState.pendingExit.lossPoints = resolvedLoss;
              } else {
                execState.pendingExit = {
                  profitPoints: resolvedProfit,
                  lossPoints: resolvedLoss,
                };
              }

              const matchesActive =
                !fromEntry ||
                !execState.activePos?.entryId ||
                execState.activePos.entryId === fromEntry;

              if (execState.activePos && matchesActive) {
                const isLong = execState.activePos.side === 'long';
                if (limitPrice !== undefined && Number.isFinite(toNum(limitPrice))) {
                  execState.activePos.tpPrice = toNum(limitPrice);
                } else if (
                  execState.pendingExit.profitPoints !== null &&
                  execState.activePos.tpPrice === null
                ) {
                  const offset = execState.pendingExit.profitPoints * config.mintick;
                  execState.activePos.tpPrice = isLong
                    ? execState.activePos.entryPrice + offset
                    : execState.activePos.entryPrice - offset;
                }

                if (stopPrice !== undefined && Number.isFinite(toNum(stopPrice))) {
                  execState.activePos.slPrice = toNum(stopPrice);
                } else if (
                  execState.pendingExit.lossPoints !== null &&
                  execState.activePos.slPrice === null
                ) {
                  const offset = execState.pendingExit.lossPoints * config.mintick;
                  execState.activePos.slPrice = isLong
                    ? execState.activePos.entryPrice - offset
                    : execState.activePos.entryPrice + offset;
                }
              }
              return undefined;
            }

            case CallKind.StrategyClose: {
              const whenNode = node.kwArgs['when'];
              if (whenNode && !toBool(evalExpr(whenNode, localScope, barIdx))) {
                return undefined;
              }
              const isCloseAll = node.calleePath === 'strategy.close_all';
              const idNode = !isCloseAll ? node.kwArgs['id'] ?? node.posArgs[0] : undefined;
              const targetId = idNode ? String(evalExpr(idNode, localScope, barIdx) ?? '') : '';
              const matchesActive =
                isCloseAll ||
                !targetId ||
                !execState.activePos?.entryId ||
                execState.activePos.entryId === targetId;
              if (execState.activePos && matchesActive) {
                closeActivePosition(
                  barIdx,
                  barIdx + globalOffset,
                  closeArr[barIdx],
                  'Close',
                  getBarCloseTime(barIdx)
                );
              }
              return undefined;
            }

            default: {
              const userFn = userFunctions.get(node.calleePath);
              if (userFn) {
                const fnScope: Record<string, unknown> = localScope ? { ...localScope } : Object.create(null);
                for (let idx = 0; idx < userFn.params.length; idx++) {
                  const param = userFn.params[idx];
                  const argNode = node.posArgs[idx];
                  const val = argNode !== undefined ? evalExpr(argNode, localScope, barIdx) : undefined;
                  fnScope[param.name] =
                    val !== undefined
                      ? val
                      : param.defaultExpr
                        ? evalExpr(param.defaultExpr, fnScope, barIdx)
                        : undefined;
                }
                let lastResult: unknown = undefined;
                for (let idx = 0; idx < userFn.body.length; idx++) {
                  lastResult = execStmt(userFn.body[idx], fnScope, barIdx);
                }
                return lastResult;
              }
              return undefined;
            }
          }
        }
      }
    };

    const storeSlotDirect = (slot: number, val: unknown, barIdx: number) => {
      varValues[slot] = val;
      const arr = varSeriesBySlot[slot];
      if (arr !== undefined) {
        arr[barIdx] = toNum(val);
      }
    };

    const storeSlot = (name: string, val: unknown, isVar: boolean, localScope: LocalScope, barIdx: number) => {
      if (localScope !== null) {
        localScope[name] = val;
        return;
      }
      const slot = getOrAssignSlot(name, isVar);
      varValues[slot] = val;
      const arr = varSeriesBySlot[slot];
      if (arr !== undefined) {
        arr[barIdx] = toNum(val);
      }
    };

    const execStmt = (stmt: StmtNode, scope: LocalScope, barIdx: number): unknown => {
      switch (stmt.kind) {
        case 'func_def':
          userFunctions.set(stmt.name, { params: stmt.params, body: stmt.body });
          return undefined;

        case 'break':
          return CONTROL_BREAK;

        case 'continue':
          return CONTROL_CONTINUE;

        case 'var_decl': {
          if (
            scope === null &&
            stmt.slot !== undefined &&
            (stmt.isVar || constOnceFlags[stmt.slot])
          ) {
            const existing = varValues[stmt.slot];
            if (existing !== undefined) {
              const arr = varSeriesBySlot[stmt.slot];
              if (arr !== undefined) arr[barIdx] = toNum(existing);
              return existing;
            }
          }

          let val: unknown;
          if (
            overrides[stmt.name] !== undefined &&
            stmt.expr.kind === 'call' &&
            stmt.expr.calleePath.startsWith('input')
          ) {
            val = overrides[stmt.name];
          } else if (
            config.ignoreDateRange &&
            (stmt.name === 'inDateRange' ||
              stmt.name === 'in_date_range' ||
              stmt.name === 'inDateWindow' ||
              stmt.name === 'in_date_window' ||
              stmt.name === 'isInDateRange')
          ) {
            val = true;
          } else {
            val = evalExpr(stmt.expr, scope, barIdx);
          }

          if (scope === null && stmt.slot !== undefined) {
            storeSlotDirect(stmt.slot, val, barIdx);
          } else {
            storeSlot(stmt.name, val, stmt.isVar, scope, barIdx);
          }
          return val;
        }

        case 'tuple_decl': {
          const res = evalExpr(stmt.expr, scope, barIdx);
          const arrVal = Array.isArray(res) ? res : [];
          for (let idx = 0; idx < stmt.names.length; idx++) {
            const nm = stmt.names[idx];
            if (!nm || nm === '_') continue;
            const slot = stmt.slots?.[idx];
            if (scope === null && slot !== undefined && slot >= 0) {
              storeSlotDirect(slot, arrVal[idx] ?? NaN, barIdx);
            } else {
              storeSlot(nm, arrVal[idx] ?? NaN, false, scope, barIdx);
            }
          }
          return res;
        }

        case 'assign': {
          const val = evalExpr(stmt.expr, scope, barIdx);
          if (scope !== null && stmt.name in scope) {
            scope[stmt.name] = val;
          } else if (stmt.slot !== undefined) {
            storeSlotDirect(stmt.slot, val, barIdx);
          } else {
            storeSlot(stmt.name, val, false, scope, barIdx);
          }
          return val;
        }

        case 'if': {
          for (let b = 0; b < stmt.branches.length; b++) {
            const br = stmt.branches[b];
            if (br.cond === null || toBool(evalExpr(br.cond, scope, barIdx))) {
              let last: unknown = undefined;
              for (let s = 0; s < br.body.length; s++) {
                last = execStmt(br.body[s], scope, barIdx);
                if (last === CONTROL_BREAK || last === CONTROL_CONTINUE) return last;
              }
              return last;
            }
          }
          return undefined;
        }

        case 'for': {
          const start = Math.floor(toNum(evalExpr(stmt.startExpr, scope, barIdx)));
          const end = Math.floor(toNum(evalExpr(stmt.endExpr, scope, barIdx)));
          const rawStep = stmt.stepExpr ? toNum(evalExpr(stmt.stepExpr, scope, barIdx)) : start <= end ? 1 : -1;
          if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(rawStep) || rawStep === 0) {
            return undefined;
          }
          const step = Math.trunc(rawStep) || (start <= end ? 1 : -1);
          const loopScope: Record<string, unknown> = scope ? { ...scope } : Object.create(null);
          let iters = 0;
          const MAX_ITERS = 10000;
          if (step > 0) {
            for (let v = start; v <= end && iters < MAX_ITERS; v += step, iters++) {
              loopScope[stmt.varName] = v;
              let brk = false;
              for (let s = 0; s < stmt.body.length; s++) {
                const res = execStmt(stmt.body[s], loopScope, barIdx);
                if (res === CONTROL_BREAK) {
                  brk = true;
                  break;
                }
                if (res === CONTROL_CONTINUE) break;
              }
              if (brk) break;
            }
          } else {
            for (let v = start; v >= end && iters < MAX_ITERS; v += step, iters++) {
              loopScope[stmt.varName] = v;
              let brk = false;
              for (let s = 0; s < stmt.body.length; s++) {
                const res = execStmt(stmt.body[s], loopScope, barIdx);
                if (res === CONTROL_BREAK) {
                  brk = true;
                  break;
                }
                if (res === CONTROL_CONTINUE) break;
              }
              if (brk) break;
            }
          }
          return undefined;
        }

        case 'switch': {
          const subjVal = stmt.subject ? evalExpr(stmt.subject, scope, barIdx) : true;
          for (let c = 0; c < stmt.cases.length; c++) {
            const cs = stmt.cases[c];
            const matched =
              cs.matchExpr === null ||
              (stmt.subject
                ? evalExpr(cs.matchExpr, scope, barIdx) === subjVal
                : toBool(evalExpr(cs.matchExpr, scope, barIdx)));
            if (matched) {
              let last: unknown = undefined;
              for (let s = 0; s < cs.body.length; s++) {
                last = execStmt(cs.body[s], scope, barIdx);
              }
              return last;
            }
          }
          return undefined;
        }

        case 'expr':
          return evalExpr(stmt.expr, scope, barIdx);
      }
    };

    const inRangeMask = inDateRangeSlot !== undefined ? new Uint8Array(cLen) : null;

    for (let i = tailLen; i < wLen; i++) {
      const cIdx = i - tailLen;
      const gBar = i + globalOffset;

      // Clear non-var top-level slots
      for (let s = 0; s < nonVarSlots.length; s++) {
        varValues[nonVarSlots[s]] = undefined;
      }

      // 1. Intrabar TP/SL check for open position from an earlier bar
      if (execState.activePos && execState.activePos.entryBar < gBar) {
        const isLong = execState.activePos.side === 'long';
        const sl = execState.activePos.slPrice;
        const tp = execState.activePos.tpPrice;
        const barLow = lowArr[i];
        const barHigh = highArr[i];
        const slHit = sl !== null && (isLong ? barLow <= sl : barHigh >= sl);
        const tpHit = tp !== null && (isLong ? barHigh >= tp : barLow <= tp);

        if (slHit || tpHit) {
          if (hasBaseCandles) {
            let resolved: 'sl' | 'tp' | null = null;
            let resolvedTime: number | undefined;
            const bStart = aggStart![cIdx];
            const bEnd = aggEnd![cIdx];
            for (let bi = bStart; bi <= bEnd; bi++) {
              const bc = baseCandles![bi];
              const bSl = sl !== null && (isLong ? bc.low <= sl : bc.high >= sl);
              const bTp = tp !== null && (isLong ? bc.high >= tp : bc.low <= tp);
              if (bSl) {
                resolved = 'sl';
                resolvedTime = bc.time;
                break;
              }
              if (bTp) {
                resolved = 'tp';
                resolvedTime = bc.time;
                break;
              }
            }
            if (resolved === 'tp') {
              closeActivePosition(i, gBar, tp!, 'TP Hit', resolvedTime);
            } else if (resolved === 'sl') {
              closeActivePosition(i, gBar, sl!, 'SL Hit', resolvedTime);
            } else if (slHit) {
              closeActivePosition(i, gBar, sl!, 'SL Hit', getBarCloseTime(i));
            } else {
              closeActivePosition(i, gBar, tp!, 'TP Hit', getBarCloseTime(i));
            }
          } else {
            if (slHit) {
              closeActivePosition(i, gBar, sl!, 'SL Hit');
            } else if (tpHit) {
              closeActivePosition(i, gBar, tp!, 'TP Hit');
            }
          }
        }
      }

      // 2. Evaluate Pine Script statements for bar i
      for (let s = 0; s < stmts.length; s++) {
        execStmt(stmts[s], null, i);
      }

      if (posSizeHistory) {
        posSizeHistory[i] = execState.activePos
          ? execState.activePos.side === 'long'
            ? execState.activePos.qty
            : -execState.activePos.qty
          : 0;
      }
      if (closedTradesHistory) {
        closedTradesHistory[i] = closedTradeRecords.length;
      }

      if (inDateRangeSlot !== undefined) {
        if (toBool(varValues[inDateRangeSlot])) {
          barsInRangeCount++;
          if (inRangeMask) inRangeMask[cIdx] = 1;
        }
      } else {
        barsInRangeCount++;
      }

      // 3. Record equity & drawdown continuously
      const totalEquity = cashEquity + getOpenProfit(i);
      lastTotalEquity = totalEquity;
      if (equityHistory) equityHistory[i] = totalEquity;

      let recordSample = gBar % equityStride === 0 || (Boolean(chunk.isFinalChunk) && i === wLen - 1);
      if (totalEquity > peakEquity) {
        peakEquity = totalEquity;
        recordSample = true;
      }
      const ddAmount = peakEquity > totalEquity ? peakEquity - totalEquity : 0;
      const ddPct = peakEquity > 0 ? (ddAmount / peakEquity) * 100 : 0;
      if (ddAmount > maxDrawdownAmount) maxDrawdownAmount = ddAmount;
      if (ddPct > maxDrawdownPercent) {
        maxDrawdownPercent = ddPct;
        recordSample = true;
      }

      if (recordSample) {
        equityCurve.push({
          time: windowCandles[i].time,
          equity: totalEquity,
          drawdownAmount: ddAmount,
          drawdownPercent: ddPct,
        });
        if (equityCurve.length >= 16000) compactEquityCurveIfNeeded();
      }
    }

    compactPlotsIfNeeded();

    // Feed session accumulator & closed trades
    timeAcc.ingestCandlesChunk(chunkCandles, inRangeMask);
    timeAcc.ingestTrades(trades);

    // Save trailing lookback tails for next chunk
    globalBarCount += cLen;
    lastSeenCandle = windowCandles[wLen - 1];
    lastSeenCloseTime = getBarCloseTime(wLen - 1);

    const nextTailStart = Math.max(0, wLen - tailCap);
    tailCandles = windowCandles.slice(nextTailStart);

    for (let s = 0; s < varSeriesBySlot.length; s++) {
      const arr = varSeriesBySlot[s];
      if (arr) tailVarSeries[s] = tailSliceNumbers(arr, tailCap);
    }
    if (posSizeHistory) tailPosSize = tailSliceNumbers(posSizeHistory, tailCap);
    if (closedTradesHistory) tailClosedTrades = tailSliceNumbers(closedTradesHistory, tailCap);
    if (equityHistory) tailEquity = tailSliceNumbers(equityHistory, tailCap);

    for (let k = 0; k < updatedTailEntries.length; k++) {
      const e = updatedTailEntries[k];
      e.save(e.series);
    }
    for (let k = 0; k < updatedTupleTailEntries.length; k++) {
      const e = updatedTupleTailEntries[k];
      e.save(e.tuple);
    }
  };

  const buildOpenTail = (): { trade: Trade; box: TradeBox | null } | null => {
    if (!execState.activePos || !lastSeenCandle || globalBarCount === 0) return null;
    const pos = execState.activePos;
    const lastBar = globalBarCount - 1;
    const lastClose = lastSeenCandle.close;
    const dir = pos.side === 'long' ? 1 : -1;
    const unrealPnl = (lastClose - pos.entryPrice) * pos.qty * dir - pos.entryCommission;
    const notional = Math.max(pos.entryPrice * pos.qty, 1e-9);
    const endSignalTime = lastSeenCloseTime ?? lastSeenCandle.time;

    const trade: Trade = {
      id: trades.length + 1,
      side: pos.side,
      entryBar: pos.entryBar,
      exitBar: lastBar,
      entryTime: pos.entryTime,
      exitTime: lastSeenCandle.time,
      signalTime: pos.signalTime,
      exactExitTime: endSignalTime,
      entryPrice: pos.entryPrice,
      exitPrice: lastClose,
      slPrice: pos.slPrice ?? lastClose,
      tpPrice: pos.tpPrice ?? lastClose,
      qty: pos.qty,
      pnl: unrealPnl,
      pnlPercent: (unrealPnl / notional) * 100,
      commission: pos.entryCommission,
      cumulativeEquity: cashEquity + unrealPnl + pos.entryCommission,
      exitReason: 'Open',
    };

    const box: TradeBox | null =
      pos.slPrice !== null && pos.tpPrice !== null
        ? {
            id: `box-${trades.length + 1}`,
            side: pos.side,
            entryBar: pos.entryBar,
            exitBar: lastBar,
            entryTime: pos.entryTime,
            exitTime: lastSeenCandle.time,
            signalTime: pos.signalTime,
            exactExitTime: endSignalTime,
            entryPrice: pos.entryPrice,
            slPrice: pos.slPrice,
            tpPrice: pos.tpPrice,
            slHit: false,
            tpHit: false,
            isOpen: true,
          }
        : null;

    return { trade, box };
  };

  const getSnapshot = (includeOpenTrade = true, includeTimeAnalysis = true): BacktestResult => {
    const openTail = includeOpenTrade ? buildOpenTail() : null;
    const finalEquity = globalBarCount > 0 ? lastTotalEquity : meta.initialCapital;
    const netProfit = finalEquity - meta.initialCapital;
    const netProfitPercent = meta.initialCapital > 0 ? (netProfit / meta.initialCapital) * 100 : 0;
    const grossLoss = grossLossAcc;
    const profitFactor =
      grossLoss > 0 ? grossProfitAcc / grossLoss : grossProfitAcc > 0 ? 99.99 : 0;
    const winRate = closedCount > 0 ? (winsCount / closedCount) * 100 : 0;
    const avgWin = winsCount > 0 ? grossProfitAcc / winsCount : 0;
    const avgLoss = lossesCount > 0 ? -grossLoss / lossesCount : 0;
    const expectancy = closedCount > 0 ? closedNetSum / closedCount : 0;

    const variance = closedCount > 1 ? Math.max(0, retM2 / (closedCount - 1)) : 0;
    const stdDev = Math.sqrt(variance);
    const downsideDev = downsideCount > 0 ? Math.sqrt(downsideSqSum / downsideCount) : 0;
    const sharpeRatio = stdDev > 0 ? (retMean / stdDev) * Math.sqrt(closedCount) : 0;
    const sortinoRatio =
      downsideDev > 0 ? (retMean / downsideDev) * Math.sqrt(closedCount) : 0;

    const totalTrades = trades.length + (openTail ? 1 : 0);
    const longTrades =
      longClosedCount + (openTail && openTail.trade.side === 'long' ? 1 : 0);
    const shortTrades =
      shortClosedCount + (openTail && openTail.trade.side === 'short' ? 1 : 0);
    const longWinRate =
      longClosedCount > 0 ? (longWinsCount / longClosedCount) * 100 : 0;
    const shortWinRate =
      shortClosedCount > 0 ? (shortWinsCount / shortClosedCount) * 100 : 0;

    const metrics: BacktestMetrics = {
      initialCapital: meta.initialCapital,
      finalEquity,
      netProfit,
      netProfitPercent,
      grossProfit: grossProfitAcc,
      grossLoss,
      profitFactor,
      totalTrades,
      closedTrades: closedCount,
      winningTrades: winsCount,
      losingTrades: lossesCount,
      winRate,
      longTrades,
      shortTrades,
      longWinningTrades: longWinsCount,
      longLosingTrades: longLossesCount,
      shortWinningTrades: shortWinsCount,
      shortLosingTrades: shortLossesCount,
      longWinRate,
      shortWinRate,
      maxDrawdownAmount,
      maxDrawdownPercent,
      sharpeRatio,
      sortinoRatio,
      avgWin,
      avgLoss,
      largestWin,
      largestLoss,
      expectancy,
      maxConsecutiveWins: maxWinStreak,
      maxConsecutiveLosses: maxLossStreak,
      totalCommission,
      barsInRange: barsInRangeCount,
      totalBars: globalBarCount,
    };

    const showBoxesInput = meta.inputs.find((inp) => inp.name === 'showTpSlBoxes');
    const showLabelsInput = meta.inputs.find((inp) => inp.name === 'showLabels');
    const showTpSlBoxes = showBoxesInput
      ? Boolean(overrides.showTpSlBoxes ?? showBoxesInput.defaultValue)
      : true;
    const showLabels = showLabelsInput
      ? Boolean(overrides.showLabels ?? showLabelsInput.defaultValue)
      : false;

    const sortedObs = [...observedTimestamps].sort((a, b) => a - b);
    const dateRangeBounds = {
      startMs: sortedObs.length >= 1 ? sortedObs[0] : null,
      endMs: sortedObs.length >= 2 ? sortedObs[sortedObs.length - 1] : null,
    };

    const outTrades = openTail ? [...trades, openTail.trade] : trades;
    const outBoxes =
      openTail && openTail.box ? [...tradeBoxes, openTail.box] : tradeBoxes;

    return {
      strategyTitle: meta.strategyTitle,
      shortTitle: meta.shortTitle,
      overlay: meta.overlay,
      inputs: meta.inputs,
      trades: outTrades,
      tradeBoxes: outBoxes,
      plots: Array.from(plotMap.values()),
      hlines: hlineList,
      equityCurve,
      metrics,
      diagnostics,
      showTpSlBoxes,
      showLabels,
      dateRangeBounds,
      timeAnalysis: includeTimeAnalysis
        ? timeAcc.snapshot(openTail?.trade ?? null)
        : createEmptyTimeAnalysis(),
    };
  };

  const finalize = (): BacktestResult => {
    if (!finalized) {
      // Ensure final bar is present on equityCurve
      if (lastSeenCandle && (equityCurve.length === 0 || equityCurve[equityCurve.length - 1].time !== lastSeenCandle.time)) {
        const ddAmount = peakEquity > lastTotalEquity ? peakEquity - lastTotalEquity : 0;
        const ddPct = peakEquity > 0 ? (ddAmount / peakEquity) * 100 : 0;
        equityCurve.push({
          time: lastSeenCandle.time,
          equity: lastTotalEquity,
          drawdownAmount: ddAmount,
          drawdownPercent: ddPct,
        });
      }
      finalized = true;
    }
    return getSnapshot(true, true);
  };

  return {
    diagnostics,
    hasParseError: parseFailed,
    strategyTitle: meta.strategyTitle,
    inputs: meta.inputs,
    processChunk,
    getSnapshot,
    finalize,
    getTotalBarsProcessed: () => globalBarCount,
    getTradesCount: () => trades.length,
    getClosedTradesCount: () => closedCount,
  };
}

