import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// The MDM and Orchestrator show the same frame, dialogs, messages and placeholders:
// these files are copies of each other. Checked when both repositories are on this machine.
const HERE = path.resolve(__dirname, '../../client/src');
const MDM = path.resolve(process.env.MDM_REPO ?? path.resolve(__dirname, '../../../../MDM'), 'client/src');
const SHARED = ['shell.css', 'components/Shell.tsx', 'components/Dialog.tsx', 'components/feedback.tsx', 'components/Skeleton.tsx', 'components/Guide.tsx', 'components/Preferences.tsx', 'utils/cronText.ts', 'utils/failureReason.ts'];
const read = (root: string, file: string) => fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');

describe.skipIf(!fs.existsSync(MDM))('files shared with the MDM', () => {
  it.each(SHARED)('%s is the same in both apps', file => { expect(read(MDM, file) === read(HERE, file), `${file} differs: copy the newer one over the other`).toBe(true); });
});
