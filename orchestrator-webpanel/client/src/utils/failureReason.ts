// "ValueError: x", "java.io.IOException: x", "Error: x", "[ERROR] x"
const TYPED = /^(?:Uncaught\s+)?(?:Exception in thread .*?\s)?((?:[\w$]+\.)*[\w$]*(?:Error|Exception|Failure)(?:\s*\[\w+\])?):\s*(\S.*)$/;
const NOISE = /^(at\s|File "|Traceback|\^|~|\+|Caused by|Node\.js v|file:\/\/|node:|During handling|\.\.\.|\{|\}|process exited|exit(ed)? (with )?code)/i;

/**
 * The line of an error that says what went wrong. Runtimes surround it with
 * script paths, source excerpts and stack traces: first or last according to the
 * language, so its position alone cannot tell.
 */
export function failureReason(...texts: Array<string | null | undefined>): string {
  let fallback = '';
  for (const text of texts) {
    // eslint-disable-next-line no-control-regex
    const lines = (text ?? '').replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    // Python and Java end on the final cause, Node starts with it: the last typed line suits all three.
    for (const line of [...lines].reverse()) {
      const typed = TYPED.exec(line);
      if (typed) return typed[1] === 'Error' ? typed[2] : `${typed[1].split('.').pop()}: ${typed[2]}`;
    }
    fallback ||= lines.find(l => !NOISE.test(l))?.replace(/^\[ERROR\]\s*/, '') ?? '';
  }
  return fallback;
}
