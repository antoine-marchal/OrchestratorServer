import { describe, expect, it } from 'vitest';
import { describeCron } from '../../client/src/utils/cronText';
import { failureReason } from '../../client/src/utils/failureReason';

describe('describeCron', () => {
  it('puts the usual schedules in words', () => {
    expect(describeCron('* * * * *')).toBe('every minute');
    expect(describeCron('*/15 * * * *')).toBe('every 15 min');
    expect(describeCron('0 * * * *')).toBe('every hour');
    expect(describeCron('5 * * * *')).toBe('every hour at :05');
    expect(describeCron('0 */6 * * *')).toBe('every 6 hours');
    expect(describeCron('30 2 * * *')).toBe('every day 02:30');
    expect(describeCron('0 9 * * 1-5')).toBe('weekdays 09:00');
    expect(describeCron('0 9 * * 1')).toBe('every Monday 09:00');
    expect(describeCron('0 9 * * 0')).toBe(describeCron('0 9 * * 7'));
    expect(describeCron('0 0 1 * *')).toBe('day 1 of the month 00:00');
  });
  it('shows any other one as written rather than guess', () => {
    for (const e of ['0 9 * 1 *', '0 9 1 * 1', '0,30 9 * * *', '0 9-17 * * *', '61 9 * * *', '0 9 * * 1,3', 'nonsense']) expect(describeCron(e)).toBe(e);
  });
});

describe('failureReason', () => {
  it('finds the message among paths, excerpts and stack traces', () => {
    expect(failureReason([
      'file:///C:/work/inbox/node_jsbackend_1.mts:6', 'throw new Error("HTTP 422: revision is required");', '      ^', '',
      'Error: HTTP 422: revision is required', '    at file:///C:/work/inbox/node_jsbackend_1.mts:6:7', '    at node:internal/process/task_queues:105:5', '', 'Node.js v24.1.0',
    ].join('\n'))).toBe('HTTP 422: revision is required');
    expect(failureReason('Traceback (most recent call last):\n  File "node_python_1.py", line 3, in <module>\n    int("x")\nValueError: invalid literal for int()')).toBe('ValueError: invalid literal for int()');
    expect(failureReason('Caught: java.io.FileNotFoundException: /data/in.csv (No such file)\njava.io.FileNotFoundException: /data/in.csv (No such file)\n\tat node.run(node.groovy:4)')).toBe('FileNotFoundException: /data/in.csv (No such file)');
  });
  it('keeps the name of errors that say more than "Error"', () => {
    expect(failureReason('TypeError: x is not a function')).toBe('TypeError: x is not a function');
  });
  it('prefers a text that names an error over one that does not', () => {
    expect(failureReason('Process exited with code 1', 'RangeError: too many rows')).toBe('RangeError: too many rows');
  });
  it('falls back on the first line that says something, without colours', () => {
    expect(failureReason('\u001b[31m[ERROR] disk full\u001b[0m\n')).toBe('disk full');
    expect(failureReason(null, undefined, '')).toBe('');
  });
});
