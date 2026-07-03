import React, { useEffect, useMemo, useState } from 'react';
import ReactFlow, { Background, Controls, MarkerType, ReactFlowProvider } from 'reactflow';
import 'reactflow/dist/style.css';
import dagre from '@dagrejs/dagre';
import SearchableSelect from './SearchableSelect.jsx';
import { api } from '../api';

function layout(nodes, edges) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 120, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  nodes.forEach((n) => g.setNode(n.id, { width: 190, height: 44 }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    return { ...n, position: { x: p.x - 95, y: p.y - 22 } };
  });
}

function Graph({ baseOrg }) {
  const [types, setTypes] = useState([]);
  const [type, setType] = useState('');
  const [components, setComponents] = useState([]);
  const [name, setName] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!baseOrg) return;
    api.metadataTypes().then((d) => setTypes(d.types)).catch((e) => setError(e.message));
  }, [baseOrg?.id]);

  useEffect(() => {
    if (!type) return;
    setComponents([]);
    setName('');
    api.components(type).then((d) => setComponents(d.components)).catch((e) => setError(e.message));
  }, [type]);

  async function analyze() {
    if (!type || !name) return;
    setLoading(true);
    setError(null);
    setData(null);
    try {
      setData(await api.dependencies(baseOrg.id, type, name));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const { nodes, edges } = useMemo(() => {
    if (!data) return { nodes: [], edges: [] };
    const ns = [
      {
        id: 'center',
        data: { label: `${type}: ${name}` },
        position: { x: 0, y: 0 },
        style: { background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 11, width: 190 },
      },
    ];
    const es = [];
    data.usedBy.forEach((u, i) => {
      const id = `u${i}`;
      ns.push({ id, data: { label: `${u.type}: ${u.name}` }, position: { x: 0, y: 0 }, style: { fontSize: 10, width: 190 } });
      es.push({ id: `e-${id}`, source: id, target: 'center', markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: 'var(--err)' } });
    });
    data.uses.forEach((u, i) => {
      const id = `d${i}`;
      ns.push({ id, data: { label: `${u.type}: ${u.name}` }, position: { x: 0, y: 0 }, style: { fontSize: 10, width: 190 } });
      es.push({ id: `e-${id}`, source: 'center', target: id, markerEnd: { type: MarkerType.ArrowClosed } });
    });
    return { nodes: layout(ns, es), edges: es };
  }, [data, type, name]);

  if (!baseOrg) {
    return (
      <section className="panel">
        <p className="muted">Add and select a base org first.</p>
      </section>
    );
  }

  return (
    <>
      <section className="panel">
        <h2>Dependencies &amp; impact</h2>
        <p className="muted">
          Shows what a component <strong>uses</strong> and what <strong>uses it</strong> (the impact / "what breaks
          if I delete this"). Uses the Dependency API on the base org.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Type
            <SearchableSelect options={types} value={type} onChange={setType} placeholder="Search a metadata type…" />
          </label>
          <label>
            Component
            <SearchableSelect options={components} value={name} onChange={setName} placeholder="Search a component…" disabled={!type} />
          </label>
          <button onClick={analyze} disabled={!type || !name || loading}>{loading ? 'Analyzing…' : 'Analyze'}</button>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      {data && (
        <section className="panel">
          <div className="matrix-summary">
            <span className="chip err">{data.usedBy.length} depend on this (impact)</span>
            <span className="chip">this references {data.uses.length}</span>
          </div>
          {data.usedBy.length > 0 && (
            <p className="missing-banner">
              ⚠️ Deleting/altering <code>{name}</code> affects {data.usedBy.length} other component(s).
            </p>
          )}
          <div className="schema-canvas" style={{ height: 460 }}>
            <ReactFlow nodes={nodes} edges={edges} fitView nodesConnectable={false} nodesDraggable>
              <Background />
              <Controls />
            </ReactFlow>
          </div>
          {data.errors.length > 0 && <p className="muted" style={{ marginTop: 8 }}>{data.errors.join(' · ')}</p>}
        </section>
      )}
    </>
  );
}

export default function DependencyGraph(props) {
  return (
    <ReactFlowProvider>
      <Graph {...props} />
    </ReactFlowProvider>
  );
}
