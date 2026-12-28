import { describe, expect, it } from 'vitest';
import { eventStartsFlow } from '../src/domain/eventTriggers';
import { isOwnInboxFile } from '../src/infra/scheduler/eventBus';
import { triggerCounts } from '../src/domain/scheduleSummary';

const done = (flowId: string) => ({ event: 'flow.completed', flowId });

describe('event triggers', () => {
  it('starts on the chosen flow only, or on any flow when none is chosen', () => {
    expect(eventStartsFlow({ flowId: 'b', sourceFlowId: 'a' }, done('a'), ['a'])).toBe(true);
    expect(eventStartsFlow({ flowId: 'b', sourceFlowId: 'a' }, done('c'), ['c'])).toBe(false);
    expect(eventStartsFlow({ flowId: 'b' }, done('c'), ['c'])).toBe(true);
  });

  it('never lets a flow start itself, directly or through others', () => {
    expect(eventStartsFlow({ flowId: 'b' }, done('b'), ['b'])).toBe(false);
    // a started b, b started c: c ending must not start a again
    expect(eventStartsFlow({ flowId: 'a', sourceFlowId: 'c' }, done('c'), ['a', 'b', 'c'])).toBe(false);
  });

  it('matches files by name', () => {
    const file = (filename: string) => ({ event: 'file.arrived', filename });
    expect(eventStartsFlow({ flowId: 'a', filePattern: '*.csv' }, file('Parts.CSV'), [])).toBe(true);
    expect(eventStartsFlow({ flowId: 'a', filePattern: '*.csv' }, file('parts.csv.tmp'), [])).toBe(false);
    expect(eventStartsFlow({ flowId: 'a', filePattern: 'bom_??.(1).xml' }, file('bom_12.(1).xml'), [])).toBe(true);
    expect(eventStartsFlow({ flowId: 'a', filePattern: ' ' }, file('anything'), [])).toBe(true);
  });

  it('ignores the scripts the server itself writes in the inbox', () => {
    for (const f of ['node_jsbackend_20261228110917_24c89jwzo.mts', 'node_python_x.py', 'node_ps_x.variables.json', 'node_sh_x.input', 'node_batch_x.bat', 'node_groovy_x.groovy', 'abc.stop']) {
      expect(isOwnInboxFile(f), f).toBe(true);
    }
    for (const f of ['parts.csv', 'node_list.csv', 'my_node_python_x.py']) expect(isOwnInboxFile(f), f).toBe(false);
  });

  it('counts the active triggers of a flow besides its cron', () => {
    const counts = triggerCounts([
      { flowId: 'a', type: 'api', enabled: true }, { flowId: 'a', type: 'event', enabled: true },
      { flowId: 'a', type: 'event', enabled: false }, { flowId: 'a', type: 'cron', enabled: true },
    ]);
    expect(counts.get('a')).toEqual({ api: 1, event: 1 });
  });
});
