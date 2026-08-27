/**
 * The ledger: every decision, allowed or refused, with the reason attached.
 *
 * A refused action is recorded as carefully as an executed one. An audit trail
 * that only holds what happened cannot answer the question anyone actually
 * asks after the fact, which is why the thing that should have happened did
 * not. Refusals are where the compliance story lives.
 *
 * This module sits on the agent side of the boundary and never sees the truth
 * about a record. It learns what a real merchant learns: the action went out,
 * and the rail said yes or no.
 */

import { gate } from './gates.js';
import {
  CONTACT_ACTIONS,
  MONEY_ACTIONS,
  type GateContext,
  type ProposedAction,
  type Refusal,
} from './policy.js';
import type { ActionKind, DeclineCode } from './types.js';

export type Executed = {
  status: 'executed';
  /** Filled in once the rail answers. Null while in flight. */
  railResult: 'succeeded' | 'declined' | 'delivered' | null;
  /** The code the rail returned, where it returned one. */
  declineCode: DeclineCode | null;
};

export type Refused = { status: 'refused'; refusals: Refusal[] };

export type LedgerEntry = {
  seq: number;
  recordId: string;
  day: number;
  istHour: number;
  kind: ActionKind;
  amountPaise: number;
  /** The agent's stated reason, recorded whether or not the action ran. */
  reason: string;
  /** The arithmetic behind it, where the policy had any. */
  expectedValuePaise?: number;
  stopValuePaise?: number;
  topCause?: string;
  topP?: number;
  /** The three heaviest hypotheses at the moment of the decision. */
  belief3?: { cause: string; p: number }[];
} & (Executed | Refused);

/**
 * Holds one record's gate context and its slice of the ledger. Constructed by
 * the run loop, never by the agent.
 */
export class Runner {
  private seq = 0;
  readonly entries: LedgerEntry[] = [];

  constructor(private context: GateContext) {}

  get state(): Readonly<GateContext> {
    return this.context;
  }

  /** Days on which a debit was actually re-presented. The money-moving set. */
  representmentDays(): number[] {
    return this.entries
      .filter((e) => e.status === 'executed' && MONEY_ACTIONS.has(e.kind))
      .map((e) => e.day);
  }

  /**
   * The one door. A proposal either becomes a ledger entry marked executed, or
   * a ledger entry marked refused. There is no third outcome and no way past.
   */
  propose(action: ProposedAction): LedgerEntry {
    const verdict = gate(action, this.context);
    const base = {
      seq: this.seq++,
      recordId: action.recordId,
      day: action.day,
      istHour: action.istHour,
      kind: action.kind,
      amountPaise: action.amountPaise,
      reason: action.reason,
      ...(action.expectedValuePaise === undefined
        ? {}
        : { expectedValuePaise: action.expectedValuePaise }),
      ...(action.stopValuePaise === undefined ? {} : { stopValuePaise: action.stopValuePaise }),
      ...(action.topCause === undefined ? {} : { topCause: action.topCause }),
      ...(action.topP === undefined ? {} : { topP: action.topP }),
      ...(action.belief3 === undefined ? {} : { belief3: action.belief3 }),
    };

    if (!verdict.allowed) {
      const entry: LedgerEntry = { ...base, status: 'refused', refusals: verdict.refusals };
      this.entries.push(entry);
      return entry;
    }

    const entry: LedgerEntry = {
      ...base,
      status: 'executed',
      railResult: null,
      declineCode: null,
    };
    this.entries.push(entry);
    this.applyEffects(action);
    return entry;
  }

  /**
   * Counters move when an action executes, not when it is proposed. A refused
   * debit spends no retry budget, which is the whole reason refusing early is
   * cheaper than being declined late.
   */
  private applyEffects(action: ProposedAction): void {
    if (MONEY_ACTIONS.has(action.kind)) {
      this.context = {
        ...this.context,
        representmentsUsed: this.context.representmentsUsed + 1,
      };
    }
    if (CONTACT_ACTIONS.has(action.kind)) {
      this.context = {
        ...this.context,
        contactsMade: this.context.contactsMade + 1,
        lastContactDay: action.day,
      };
      // A contact that asks for a fresh mandate or an instrument update is
      // also the pre-debit notice for whatever debit follows it.
      if (action.kind !== 'remind') {
        this.context = { ...this.context, preDebitNoticeDay: action.day };
      }
    }
    if (action.kind === 'give_up') {
      this.context = { ...this.context, stopped: true };
    }
    this.context = {
      ...this.context,
      executed: [...this.context.executed, { kind: action.kind, day: action.day }],
    };
  }

  /** Records what the rail said about an action already sent. */
  settle(seq: number, result: Executed['railResult'], code: DeclineCode | null): void {
    const entry = this.entries.find((e) => e.seq === seq);
    if (!entry || entry.status !== 'executed') {
      throw new Error(`cannot settle ${seq}: no executed entry with that sequence`);
    }
    entry.railResult = result;
    entry.declineCode = code;
  }
}
