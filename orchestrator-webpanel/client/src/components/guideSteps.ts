/* The first steps of Orchestrator and the help of each page. Progress comes from the flows themselves. */
import { tr } from '../i18n';
import { useAuth } from '../hooks/useAuth';
import { useFlowLibraryStore } from '../store/flowLibraryStore';
import { useGuide, type GuideStep, type PageHelp } from './Guide';

const at = (...paths: string[]) => (p: string) => paths.some(x => p === x || p.startsWith(`${x}/`));

export function useGuideSteps(): GuideStep[] {
  const { canEdit, canManageSchedules } = useAuth();
  const { flows, executions } = useFlowLibraryStore();
  const seen = useGuide(s => s.seen);
  if (!canEdit) return []; // viewers get the help of each page, not a list of things they cannot do
  const filled = flows.find(f => f.nodes?.length);
  const flow = filled ?? flows[0];
  return [
    {
      id: 'flow', title: tr('Create a flow'), to: '/flows', here: at('/flows'), done: flows.length > 0,
      why: tr('A flow is a chain of steps that runs on demand, on a schedule or when an event arrives.'),
      spots: [
        { at: 'new-flow', text: tr('Create a flow. You can also import one from a .or file.') },
        { at: 'flow-name', text: tr('Name it after what it does. The other fields can wait.') },
        { at: 'flow-create', text: tr('Create it: the editor opens.') },
      ],
    },
    {
      id: 'node', title: tr('Add a first node'), to: flow ? `/flows/${flow.id}?tab=edit` : '/flows', here: at('/flows'), done: !!filled,
      why: tr('Each node does one thing: call a service, run a script, transform data. Its result goes to the next one.'),
      idle: tr('Open a flow and go to its Edit tab.'),
      spots: [
        { at: 'flow-tab-edit', text: tr('Open the editor of this flow.') },
        { at: 'add-node', text: tr('Add a node, then connect it to the next one by dragging from its edge.') },
        { at: 'node-menu', text: tr('Pick a type. JavaScript is a good start: it can call a service or transform data.') },
      ],
    },
    {
      id: 'run', title: tr('Run it'), to: flow ? `/flows/${flow.id}?tab=executions` : '/flows', here: at('/flows'), done: executions.length > 0,
      why: tr('A run executes the nodes in order, on the server or on a worker, and keeps the logs of each one.'),
      idle: tr('Open a flow: the button to run it is at the top right.'),
      spots: [{ at: 'flow-execute', text: tr('Run the flow now. Its progress shows in the list below.') }],
    },
    {
      id: 'result', title: tr('Read the result'), to: flow ? `/flows/${flow.id}?tab=executions` : '/flows', here: at('/flows', '/executions'), done: seen.includes('result'), manual: true,
      why: tr('Every run keeps its status, its duration, the output of each node and the files it produced.'),
      idle: tr('Select a run to see its logs and the output of each node.'),
      spots: [],
    },
    {
      id: 'schedule', title: tr('Make it run by itself'), to: flow ? `/flows/${flow.id}` : '/flows', here: at('/flows'), done: seen.includes('schedule') || flows.some(f => f.schedule), manual: true,
      blocked: canManageSchedules ? undefined : tr('An administrator sets the schedules.'),
      why: tr('Every night, every hour, or when another application calls: nobody has to press the button.'),
      idle: tr('Open a flow: "Triggers", under its name, opens its schedule.'),
      spots: [{ at: 'flow-schedule', text: tr('Open the triggers: a time table, an event, or an address that other applications can call.') }],
    },
  ];
}

const HELP: Array<[string, PageHelp]> = [
  ['/home', { title: tr('Home'), what: tr('What needs your attention, what is running, and the activity of the platform.'), can: [tr('Open a failed run to read its logs, or run it again.'), tr('Change the period of the statistics.'), tr('Go back to your latest flows.')] }],
  ['/flows/', { title: tr('Flow'), what: tr('One flow: its runs, and the editor where its nodes are connected.'), can: [tr('Add nodes and connect them in the Edit tab.'), tr('Run it, and select a run to read its logs.'), tr('Choose the worker, the git branch and the triggers under its name.'), tr('Right-click the canvas or a node for the available actions.')] }],
  ['/flows', { title: tr('Flows'), what: tr('Every flow, grouped by namespace, with its last run and its triggers.'), can: [tr('Create a flow or import a .or file.'), tr('Run or schedule a flow from its line.'), tr('Right-click a line, or use its "…" button, for every action.')] }],
  ['/executions', { title: tr('Executions'), what: tr('Every run of every flow, newest first.'), can: [tr('Filter by status, or on the heading of a column.'), tr('Open a run to read its logs and download its files.'), tr('Run it again on the same worker and branch.')] }],
  ['/workers', { title: tr('Workers'), what: tr('The machines that run flows. Without any, flows run on the server.'), can: [tr('See which ones are online.'), tr('Group them and choose who may use them.'), tr('Assign one to a flow from the page of the flow.')] }],
  ['/secrets', { title: tr('Secrets'), what: tr('Passwords and keys, encrypted. Flows read them by name.'), can: [tr('Copy the reference of a secret and paste it in the code of a node.'), tr('In the code editor, type "secrets" to choose one.'), tr('Limit a secret to one worker.')] }],
  ['/access', { title: tr('Access'), what: tr('Who may sign in, and with which role.'), can: [tr('Create an account and choose its role.'), tr('Create an API key for an application.')] }],
  ['/settings', { title: tr('Settings'), what: tr('Your preferences in this browser, and the connections of the platform for administrators.'), can: [tr('Change the language and the theme.'), tr('Connect an MDM and the AI assistant.'), tr('Press Ctrl+K on any page to go anywhere or run a flow.'), tr('Bring back the first steps.')] }],
];
export const pageHelp = (path: string): PageHelp | null => HELP.find(([p]) => (p.endsWith('/') ? path.startsWith(p) : path === p))?.[1] ?? null;
