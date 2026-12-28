import { tr } from '../../i18n';
import React from 'react';
import { Handle, Position } from '@xyflow/react';
import { X, ChevronUp, ChevronDown } from 'lucide-react';
import { EdgeConnection } from '../../types/node';
import { useFlowStore } from '../../store/sessionFlowStore';

interface NodeFooterProps {
  nodeId: string;
  isEditing: boolean;
  setConnecting: React.Dispatch<React.SetStateAction<boolean>>;
  type: 'variable' | string;
  inputEdges: EdgeConnection[];
  outputEdges: EdgeConnection[];
  getNodeLabel: (id: string) => string;
}

export const NodeFooter: React.FC<NodeFooterProps> = ({
  nodeId,
  type,
  inputEdges,
  outputEdges,
  setConnecting,
  getNodeLabel
}) => {
  const { moveConnection,removeConnection,updateNodeDraggable } = useFlowStore();

  const ConnectionList = ({ 
    edges, 
    type, 
    align 
  }: { 
    edges: EdgeConnection[], 
    type: 'input' | 'output',
    align: 'left' | 'right'
  }) => (
    <div className="space-y-1">
      {edges.map((edge, index) => (
        <div 
          key={edge.id} 
          className={`flex items-center gap-1 py-0.5 ${
            align === 'right' ? 'justify-end' : ''
          }`}
          
        >
          {align === 'left' && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  removeConnection(edge.id);
                }}
                className="tc-node-btn danger"
                style={{ width: 20, height: 20 }}
                aria-label={tr('Remove connection from {0}', getNodeLabel(edge.source))}
                title={tr('Remove connection')}
              >
                <X className="w-3 h-3" />
              </button>
              <div className="flex flex-col">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    moveConnection(nodeId, type, edge.id, 'up');
                  }}
                  disabled={index === 0}
                  className="tc-node-btn"
                  style={{ width: 16, height: 12 }}
                  aria-label={tr('Move input up (runs earlier)')}
                  title={tr('Move input up')}
                >
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    moveConnection(nodeId, type, edge.id, 'down');
                  }}
                  disabled={index === edges.length - 1}
                  className="tc-node-btn"
                  style={{ width: 16, height: 12 }}
                  aria-label={tr('Move input down (runs later)')}
                  title={tr('Move input down')}
                >
                  <ChevronDown className="w-3 h-3" />
                </button>
              </div>
            </>
          )}
          <span className="text-[11.5px] truncate" style={{ color: 'var(--text-2)' }}>
            {type === 'input' ? '← ' : '→ '}
            {getNodeLabel(type === 'input' ? edge.source : edge.target)}
          </span>
          {align === 'right' && (
            <>
            
 
              <button type="button" style={{ zIndex: 10, position: "relative", pointerEvents: "auto" }}
                onClick={(e) => {
                  e.stopPropagation();
                  removeConnection(edge.id);
                }}
                className="tc-node-btn danger z-50 relative"
                aria-label={tr('Remove connection to {0}', getNodeLabel(edge.target))}
                title={tr('Remove connection')}
              >
                <X className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );

  return (

    <div className="px-3 py-2.5" 
    onMouseEnter={() => {
      updateNodeDraggable(nodeId, false);
      setConnecting(true)
    }} 
    onMouseLeave={() => {
      updateNodeDraggable(nodeId, true);
      setConnecting(false)
      }}>
      {type !== 'variable' && (
      <div className="flex justify-between">
        <div className="w-1/2 pr-2">
          
            <div className="relative">
              <Handle
                type="target"
                position={Position.Left}
                className="w-3 h-3"
                style={{ zIndex: 1 }}
              />
              <div className="ml-6"  >
                <span className="tc-node-caption">{tr('inputs')}</span>
                <ConnectionList 
                  edges={inputEdges} 
                  type="input" 
                  align="left"
                />
              </div>
            </div>
          
        </div>
        <div className="w-1/2 pl-2">
          <div className="relative">
            <Handle
              type="source"
              position={Position.Right}
              className="w-3 h-3"
              style={{ zIndex: 1 }}
            />
            <div className="mr-6 text-right">
              <span className="tc-node-caption">{tr('outputs')}</span>
              <ConnectionList 
                edges={outputEdges} 
                type="output" 
                align="right"
              />
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};