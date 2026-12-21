import {
  FileCode,
  Server,
  Coffee,
  Terminal,
  TerminalSquare,
  Hash,
  MessageSquare,
  GitBranch,
  CornerRightDown,
  Code2,
  FileTerminal,
  Database,
  AppWindow
} from 'lucide-react';
import { LucideIcon } from 'lucide-react';

export interface NodeTypeDefinition {
  id: string;
  label: string;
  code?: string;
  value?: string;
  icon: LucideIcon;
  iconColor: string;
}

export const NODE_TYPES: NodeTypeDefinition[] = [
  {
    id: 'javascript',
    label: 'JavaScript',
    code: 'console.log(\'Hello\')\nreturn input;\n',
    icon: FileCode,
    iconColor: 'text-yellow-500'
  },
  {
    id: 'jsbackend',
    label: 'Backend JS',
    code: `console.log('Received input:', input);

    const result = Array.isArray(input)
      ? input.map(x => x * 2)    // Doubles each item
      : [];

    output = result;`,
    icon: Server,
    iconColor: 'text-blue-500'
  },
  {
    id: 'groovy',
    label: 'Groovy',
    code: 'println "beginning processing with $input"\noutput= input',
    icon: Coffee,
    iconColor: 'text-red-500'
  },
  {
    id: 'batch',
    label: 'Batch',
    code: 'echo Hello %INPUT% > %OUTPUT%',
    icon: Terminal,
    iconColor: 'text-gray-400'
  },
  {
    id: 'powershell',
    label: 'PowerShell',
    code: 'Write-Output "Hello $env:INPUT"\nSet-Content -Path $env:OUTPUT -Value $env:INPUT',
    icon: TerminalSquare,
    iconColor: 'text-blue-400'
  },
  {
    id: 'python',
    label: 'Python',
    code: '# input contains the data from connected nodes\noutput = input\nprint(output)',
    icon: Code2,
    iconColor: 'text-yellow-500'
  },
  {
    id: 'shell',
    label: 'Shell',
    code: '# $INPUT contains the input value, write result to $OUTPUT\necho "$INPUT" > "$OUTPUT"',
    icon: FileTerminal,
    iconColor: 'text-green-500'
  },
  {
    id: 'variable',
    label: 'Variable',
    value: '0',
    icon: Hash,
    iconColor: 'text-purple-500'
  },
  {
    id: 'comment',
    label: 'Comment',
    value: '',
    icon: MessageSquare,
    iconColor: 'text-gray-500'
  },
  {
    id: 'flow',
    label: 'Flow',
    code: '',
    icon: GitBranch,
    iconColor: 'text-emerald-500'
  },
  {
    // Guided brick: opens the MDM brick assistant, which creates a jsbackend or
    // javascript node carrying `data.mdm` (see utils/mdmBrick.ts).
    id: 'mdm',
    label: 'MDM',
    icon: Database,
    iconColor: 'text-teal-500'
  },
  {
    // Guided brick: opens the Playwright assistant, which creates a jsbackend
    // node carrying `data.playwright` (see utils/playwrightBrick.ts).
    id: 'playwright',
    label: 'Playwright',
    icon: AppWindow,
    iconColor: 'text-orange-500'
  },
  {
    id: 'goto',
    label: 'Goto',
    icon: CornerRightDown,
    iconColor: 'text-yellow-400',
  }
];

// Icon colour per node type: the editor's long-standing colour code
// (JS yellow, Backend JS blue, Groovy red, Python yellow, …). Used by the node
// header, the file tree and the add-node menu so the three always agree.
export const NODE_TYPE_ICON_CLASS: Record<string, string> = {
  variable: 'text-purple-500',
  flow: 'text-emerald-500',
  javascript: 'text-yellow-600',
  jsbackend: 'text-blue-500',
  groovy: 'text-red-500',
  batch: 'text-gray-400',
  powershell: 'text-blue-400',
  python: 'text-yellow-500',
  shell: 'text-green-500',
  goto: 'text-yellow-600',
  comment: 'text-gray-500',
  mdm: 'text-teal-500',
  playwright: 'text-orange-500',
};
export const nodeTypeIconClass = (type?: string): string => NODE_TYPE_ICON_CLASS[type || ''] || 'text-blue-500';
